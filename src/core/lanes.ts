import type { DisplayPose } from './landmarks'
import type { JointName, Lane, Track, Vec } from './types'
import { LANES } from './types'
import { mid } from './geometry'

export const LANE_TUNING = {
  p1Max: 0.46,
  p2Min: 0.54,
  acquireMs: 750,
  centreMs: 250,
  /** Max torso movement between samples (fraction of frame width) to keep identity. */
  maxJump: 0.2,
  /** After this long without a matching torso the lane must be re-acquired. */
  lostMs: 1000,
  torsoConfidence: 0.5,
  /** Torsos closer than this (fraction of width) are treated as one duplicate detection. */
  duplicate: 0.04,
}

export type LaneIssue = 'acquiring' | 'return-to-side' | 'two-in-lane' | 'missing'

export type LaneState = {
  acquired: boolean
  present: boolean
  progress: number
  inCentre: boolean
  issue: LaneIssue | null
  /** Torso in display px (or null). */
  torso: Vec | null
}

export type LaneReport = {
  /** Both lanes acquired, present and unambiguous. */
  ok: boolean
  /** Ambiguity: freeze play and show “Return to your side”. */
  frozen: boolean
  lanes: Record<Lane, LaneState>
}

export type LaneOutput = { tracks: Partial<Record<Lane, Track>>; report: LaneReport }

type Internal = {
  acquired: boolean
  last: Vec | null // normalised torso
  lastSeen: number
  candidateSince: number | null
  candidate: Vec | null
  centreSince: number | null
}

const fresh = (): Internal => ({
  acquired: false,
  last: null,
  lastSeen: -Infinity,
  candidateSince: null,
  candidate: null,
  centreSince: null,
})

function torsoOf(p: DisplayPose, minConf: number): Vec | null {
  const ok = (n: JointName) => p[n].confidence >= minConf
  const hips = ok('lHip') && ok('rHip') ? mid(p.lHip, p.rHip) : null
  const sh = ok('lShoulder') && ok('rShoulder') ? mid(p.lShoulder, p.rShoulder) : null
  // Hip midpoint is primary; the shoulder midpoint corroborates it. If they
  // disagree wildly (detector glitch) prefer the shoulders only when hips are absent.
  if (hips && sh) {
    const dx = Math.abs(hips.x - sh.x)
    const dy = Math.abs(hips.y - sh.y)
    if (dx > dy * 1.5 + 1) return sh // implausible torso (horizontal): trust shoulders
    return hips
  }
  return hips ?? sh
}

/**
 * Assigns detections to fixed lanes. P1 always owns screen-left, P2
 * screen-right. Identity is decided by torso position and proximity to the
 * previous torso, never by detector array order; hands may cross the divider
 * freely.
 */
export class LaneTracker {
  private s: Record<Lane, Internal> = { P1: fresh(), P2: fresh() }
  private lastReport: LaneReport | null = null
  constructor(private cfg = LANE_TUNING) {}

  reset() {
    this.s = { P1: fresh(), P2: fresh() }
    this.lastReport = null
  }

  get report() {
    return this.lastReport
  }

  isAcquired(lane: Lane) {
    return this.s[lane].acquired
  }

  update(poses: DisplayPose[], t: number, frameW: number, frameH: number, solo = false): LaneOutput {
    const c = this.cfg
    // torsos in normalised coordinates, de-duplicated
    const cands: { pose: DisplayPose; n: Vec }[] = []
    for (const pose of poses) {
      const tor = torsoOf(pose, c.torsoConfidence)
      if (!tor) continue
      const n = { x: tor.x / frameW, y: tor.y / frameH }
      if (cands.some((o) => Math.abs(o.n.x - n.x) < c.duplicate && Math.abs(o.n.y - n.y) < c.duplicate * 2)) continue
      cands.push({ pose, n })
    }

    if (solo) {
      const st = this.s.P1
      // Pick candidate closest to previous P1 torso, or closest to centre
      let chosen: { pose: DisplayPose; n: Vec } | undefined
      let bestDist = Infinity
      for (const k of cands) {
        const ref = st.last ?? { x: 0.5, y: 0.5 }
        const d = Math.hypot(k.n.x - ref.x, k.n.y - ref.y)
        if (d < bestDist) {
          bestDist = d
          chosen = k
        }
      }
      let issue: LaneIssue | null = null
      let progress = st.acquired ? 1 : 0
      if (chosen) {
        if (!st.acquired) {
          const stable = st.candidate && Math.hypot(chosen.n.x - st.candidate.x, chosen.n.y - st.candidate.y) < c.maxJump / 2
          if (st.candidateSince === null || !stable) st.candidateSince = t
          st.candidate = chosen.n
          progress = Math.min(1, (t - st.candidateSince) / c.acquireMs)
          if (t - st.candidateSince >= c.acquireMs) {
            st.acquired = true
            progress = 1
          } else issue = 'acquiring'
        }
        st.last = chosen.n
        st.lastSeen = t
      } else {
        issue = st.acquired ? 'missing' : 'acquiring'
        st.candidateSince = null
        if (st.acquired && t - st.lastSeen > c.lostMs) st.acquired = false
      }
      const p1State: LaneState = {
        acquired: st.acquired,
        present: Boolean(chosen),
        progress,
        inCentre: false,
        issue,
        torso: chosen ? { x: chosen.n.x * frameW, y: chosen.n.y * frameH } : null,
      }
      const p2State: LaneState = { acquired: true, present: false, progress: 1, inCentre: false, issue: null, torso: null }
      const tracks: Partial<Record<Lane, Track>> = chosen ? { P1: { lane: 'P1', valid: st.acquired, joints: chosen.pose } } : {}
      const ok = p1State.acquired && p1State.present
      this.lastReport = { ok, frozen: false, lanes: { P1: p1State, P2: p2State } }
      return { tracks, report: this.lastReport }
    }

    const inP1 = cands.filter((k) => k.n.x < c.p1Max)
    const inP2 = cands.filter((k) => k.n.x > c.p2Min)
    const twoInLane = inP1.length >= 2 || inP2.length >= 2

    const assigned: Partial<Record<Lane, { pose: DisplayPose; n: Vec }>> = {}

    if (!twoInLane) {
      // Evaluate every injective assignment; choose most lanes, then least movement.
      const eligible = (lane: Lane, k: { n: Vec }) => {
        const st = this.s[lane]
        if (lane === 'P1' && k.n.x >= c.p2Min) return false
        if (lane === 'P2' && k.n.x <= c.p1Max) return false
        if (!st.acquired) {
          // acquisition only from the clear lane region
          return lane === 'P1' ? k.n.x < c.p1Max : k.n.x > c.p2Min
        }
        if (st.last && t - st.lastSeen < c.lostMs) {
          const jump = Math.hypot(k.n.x - st.last.x, k.n.y - st.last.y)
          const tol = t - st.lastSeen < 200 ? c.maxJump : c.maxJump * 1.5
          if (jump > tol) return false
        }
        return true
      }
      const cost = (lane: Lane, k: { n: Vec }) => {
        const st = this.s[lane]
        return st.last ? Math.hypot(k.n.x - st.last.x, k.n.y - st.last.y) : 0
      }
      let best: { a: Partial<Record<Lane, number>>; count: number; cost: number } = { a: {}, count: 0, cost: 0 }
      const n = cands.length
      const opts: (number | -1)[] = [-1, ...Array.from({ length: n }, (_, i) => i)]
      for (const i1 of opts) {
        for (const i2 of opts) {
          if (i1 !== -1 && i1 === i2) continue
          let ok = true
          let count = 0
          let total = 0
          if (i1 !== -1) {
            if (!eligible('P1', cands[i1])) ok = false
            else {
              count++
              total += cost('P1', cands[i1])
            }
          }
          if (i2 !== -1) {
            if (!eligible('P2', cands[i2])) ok = false
            else {
              count++
              total += cost('P2', cands[i2])
            }
          }
          if (!ok) continue
          if (count > best.count || (count === best.count && total < best.cost)) {
            best = { a: { P1: i1 === -1 ? undefined : i1, P2: i2 === -1 ? undefined : i2 }, count, cost: total }
          }
        }
      }
      for (const lane of LANES) {
        const idx = best.a[lane]
        if (idx !== undefined) assigned[lane] = cands[idx]
      }
    }

    const lanes = {} as Record<Lane, LaneState>
    let frozen = twoInLane
    for (const lane of LANES) {
      const st = this.s[lane]
      const k = assigned[lane]
      let issue: LaneIssue | null = null
      let progress = st.acquired ? 1 : 0
      let inCentre = false
      if (twoInLane) {
        // identities can no longer be trusted: require fresh acquisition
        if ((lane === 'P1' && inP1.length >= 2) || (lane === 'P2' && inP2.length >= 2)) issue = 'two-in-lane'
        st.acquired = false
        st.candidateSince = null
        st.centreSince = null
      } else if (k) {
        inCentre = k.n.x >= c.p1Max && k.n.x <= c.p2Min
        if (!st.acquired) {
          const stable = st.candidate && Math.hypot(k.n.x - st.candidate.x, k.n.y - st.candidate.y) < c.maxJump / 2
          if (st.candidateSince === null || !stable) st.candidateSince = t
          st.candidate = k.n
          progress = Math.min(1, (t - st.candidateSince) / c.acquireMs)
          if (t - st.candidateSince >= c.acquireMs) {
            st.acquired = true
            progress = 1
          } else issue = 'acquiring'
        }
        st.last = k.n
        st.lastSeen = t
        if (inCentre) {
          if (st.centreSince === null) st.centreSince = t
          if (t - st.centreSince >= c.centreMs) {
            issue = 'return-to-side'
            frozen = true
          }
        } else st.centreSince = null
      } else {
        issue = st.acquired ? 'missing' : 'acquiring'
        st.candidateSince = null
        st.centreSince = null
        if (st.acquired && t - st.lastSeen > c.lostMs) st.acquired = false
      }
      lanes[lane] = {
        acquired: st.acquired,
        present: !!k,
        progress,
        inCentre,
        issue,
        torso: k ? { x: k.n.x * frameW, y: k.n.y * frameH } : null,
      }
    }

    const tracks: Partial<Record<Lane, Track>> = {}
    for (const lane of LANES) {
      const k = assigned[lane]
      if (!k) continue
      tracks[lane] = { lane, valid: !frozen && this.s[lane].acquired, joints: k.pose }
    }
    const ok = !frozen && LANES.every((l) => lanes[l].acquired && lanes[l].present)
    this.lastReport = { ok, frozen, lanes }
    return { tracks, report: this.lastReport }
  }
}
