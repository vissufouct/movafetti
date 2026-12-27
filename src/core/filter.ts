import type { JointName, Lane, PJoint, PlayerFrame, Track, Vec } from './types'
import { JOINTS } from './types'

export const FILTER_TUNING = {
  minConfidence: 0.6,
  motionTauMs: 55,
  holdTauMs: 100,
  velocityWindowMs: 100,
  displayBridgeMs: 150,
}

type JS = {
  init: boolean
  x: number
  y: number
  hx: number
  hy: number
  lastT: number
  lastReliableT: number
  hist: { t: number; x: number; y: number }[]
}

const freshJS = (): JS => ({ init: false, x: 0, y: 0, hx: 0, hy: 0, lastT: 0, lastReliableT: -Infinity, hist: [] })

/**
 * Time-based exponential filter per joint. Reliable = confidence ≥ 0.60 on a
 * valid track. Unreliable joints are flagged and never extrapolated for
 * adjudication; the display copy bridges gaps of up to 150 ms only.
 */
export class TrackFilter {
  private js: Record<JointName, JS>
  constructor(readonly lane: Lane, private cfg = FILTER_TUNING) {
    this.js = Object.fromEntries(JOINTS.map((n) => [n, freshJS()])) as Record<JointName, JS>
  }

  /** Clear filter state and stale velocities (e.g. after recovery). */
  reset() {
    for (const n of JOINTS) this.js[n] = freshJS()
  }

  update(track: Track | undefined, t: number): PlayerFrame {
    const c = this.cfg
    const j = {} as Record<JointName, PJoint>
    const hold = {} as Record<JointName, PJoint>
    const display = {} as Record<JointName, PJoint>
    const vel: Partial<Record<JointName, Vec>> = {}
    for (const n of JOINTS) {
      const s = this.js[n]
      const m = track?.joints[n]
      const reliable = !!track && track.valid && !!m && m.confidence >= c.minConfidence
      if (reliable && m) {
        if (!s.init || t - s.lastReliableT > c.displayBridgeMs) {
          s.x = s.hx = m.x
          s.y = s.hy = m.y
          s.hist = []
          s.init = true
        } else {
          const dt = Math.max(0, t - s.lastT)
          const a = 1 - Math.exp(-dt / c.motionTauMs)
          const ah = 1 - Math.exp(-dt / c.holdTauMs)
          s.x += (m.x - s.x) * a
          s.y += (m.y - s.y) * a
          s.hx += (m.x - s.hx) * ah
          s.hy += (m.y - s.hy) * ah
        }
        s.lastReliableT = t
        s.hist.push({ t, x: s.x, y: s.y })
        while (s.hist.length > 2 && s.hist[1].t <= t - 400) s.hist.shift()
        // velocity over ~100 ms of continuously reliable samples
        let ref: { t: number; x: number; y: number } | null = null
        for (let i = s.hist.length - 1; i >= 0; i--) {
          if (s.hist[i].t <= t - c.velocityWindowMs) {
            ref = s.hist[i]
            break
          }
        }
        if (!ref && s.hist.length > 1 && t - s.hist[0].t >= c.velocityWindowMs * 0.6) ref = s.hist[0]
        if (ref && t > ref.t) {
          const dt = (t - ref.t) / 1000
          vel[n] = { x: (s.x - ref.x) / dt, y: (s.y - ref.y) / dt }
        }
      } else {
        s.hist = []
      }
      s.lastT = t
      j[n] = { x: s.x, y: s.y, ok: reliable }
      hold[n] = { x: s.hx, y: s.hy, ok: reliable }
      display[n] = { x: s.x, y: s.y, ok: s.init && t - s.lastReliableT <= c.displayBridgeMs }
    }
    return { lane: this.lane, valid: !!track && track.valid, j, hold, vel, display }
  }
}
