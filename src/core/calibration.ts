import type { JointName, Lane, PJoint, PlayerFrame, Vec } from './types'
import { dist, median, mid } from './geometry'
import { describe, type Descriptor } from './similarity'
import { LANE_TUNING } from './lanes'

export type Limbs = { upperArm: number; forearm: number; thigh: number; shin: number; torso: number; neck: number }

export type Calibration = {
  lane: Lane
  frameW: number
  frameH: number
  /** Neutral hip centre (display px). */
  neutralHipX: number
  neutralHipY: number
  /** Floor: mean ankle height (display px y). */
  F: number
  /** Standing height: nose to floor (display px). */
  H: number
  /** Shoulder width (display px). */
  W: number
  hipWidth: number
  limbs: Limbs
  /** Reachable wrist envelope in local (u, v) units. */
  envelope: { uMin: number; uMax: number; vMin: number; vMax: number }
  /** Elbows-bent fallback was used because arms did not fit. */
  reduced: boolean
  neutralDesc: Descriptor
}

/** Local coordinates: u = (x − neutralHipX)/H, v = (F − y)/H. Up positive. */
export const toLocal = (c: Calibration, p: Vec) => ({ u: (p.x - c.neutralHipX) / c.H, v: (c.F - p.y) / c.H })
export const fromLocal = (c: Calibration, u: number, v: number): Vec => ({ x: c.neutralHipX + u * c.H, y: c.F - v * c.H })

export const CAL_TUNING = {
  relaxedMs: 1500,
  wideMs: 1000,
  overheadMs: 1000,
  margin: 0.03,
  reducedAfterMs: 800,
  driftLimit: 0.15,
  driftMs: 2000,
}

export type CalPhase = 'relaxed' | 'wide' | 'overhead' | 'done'
export type CalPrompt =
  | 'step-in'
  | 'step-back'
  | 'move-left'
  | 'move-right'
  | 'improve-lighting'
  | 'bend-elbows'
  | 'relax'
  | 'arms-wide'
  | 'hands-up'
  | null

export type CalStatus = { phase: CalPhase; progress: number; prompt: CalPrompt; reduced: boolean }

type Snap = Record<JointName, Vec>

const FRAMING: JointName[] = ['nose', 'lWrist', 'rWrist', 'lAnkle', 'rAnkle', 'lShoulder', 'rShoulder', 'lHip', 'rHip']
const FRAMING_SMALL_ROOM: JointName[] = ['nose', 'lWrist', 'rWrist', 'lShoulder', 'rShoulder', 'lHip', 'rHip']

/** Framing / lane checks shared by calibration and validation. Returns a prompt or null. */
export function framingIssue(
  lane: Lane,
  j: Record<JointName, PJoint>,
  frameW: number,
  frameH: number,
  margin = CAL_TUNING.margin,
  solo = false,
  smallRoom = false,
): CalPrompt {
  const required = smallRoom ? FRAMING_SMALL_ROOM : FRAMING
  const missing = required.filter((n) => !j[n].ok)
  if (missing.length >= (smallRoom ? 5 : 6)) return 'improve-lighting'
  if (!j.lHip.ok || !j.rHip.ok || !j.lShoulder.ok || !j.rShoulder.ok) return 'step-in'
  if (!solo) {
    const hip = mid(j.lHip, j.rHip)
    const hx = hip.x / frameW
    if (lane === 'P1' && hx >= LANE_TUNING.p1Max) return 'move-left'
    if (lane === 'P2' && hx <= LANE_TUNING.p2Min) return 'move-right'
  }
  if (!j.nose.ok) return 'step-back'
  if (!smallRoom && (!j.lAnkle.ok || !j.rAnkle.ok)) return 'step-back'
  const mx = margin * frameW
  const my = margin * frameH
  if (j.nose.y < my) return 'step-back'
  if (!smallRoom && (j.lAnkle.y > frameH - my || j.rAnkle.y > frameH - my)) return 'step-back'
  for (const n of ['lWrist', 'rWrist'] as JointName[]) {
    if (!j[n].ok) return 'step-back'
    if (j[n].y < my) return 'step-back'
    if (j[n].x < mx) return 'move-right'
    if (j[n].x > frameW - mx) return 'move-left'
  }
  return null
}

const snap = (j: Record<JointName, PJoint>): Snap =>
  Object.fromEntries(Object.entries(j).map(([k, v]) => [k, { x: v.x, y: v.y }])) as Snap

/**
 * Individual calibration (PRD 3.2): relaxed stance 1.5 s, arms wide 1 s,
 * hands overhead 1 s. Uses medians of reliable samples.
 */
export class Calibrator {
  phase: CalPhase = 'relaxed'
  progress = 0
  reduced = false
  prompt: CalPrompt = 'step-in'
  private lastT: number | null = null
  private outMs = 0
  private samples: Record<'relaxed' | 'wide' | 'overhead', Snap[]> = { relaxed: [], wide: [], overhead: [] }
  private h0 = 0
  private w0 = 0

  constructor(readonly lane: Lane, private cfg = CAL_TUNING) {}

  private duration() {
    return this.phase === 'relaxed' ? this.cfg.relaxedMs : this.phase === 'wide' ? this.cfg.wideMs : this.cfg.overheadMs
  }

  status(): CalStatus {
    return { phase: this.phase, progress: this.phase === 'done' ? 1 : this.progress / this.duration(), prompt: this.prompt, reduced: this.reduced }
  }

  update(f: PlayerFrame | null, t: number, frameW: number, frameH: number, solo = false, smallRoom = false): CalStatus {
    const dt = this.lastT === null ? 0 : Math.min(100, Math.max(0, t - this.lastT))
    this.lastT = t
    if (this.phase === 'done') return this.status()
    const bad = (p: CalPrompt) => {
      this.prompt = p
      this.progress = Math.max(0, this.progress - dt * 2)
      return this.status()
    }
    if (!f || !f.valid) return bad('step-in')
    const j = f.j
    let issue = framingIssue(this.lane, j, frameW, frameH, this.cfg.margin, solo, smallRoom)

    if (this.phase === 'wide' && !this.reduced && issue !== null && issue !== 'step-in' && issue !== 'improve-lighting') {
      // wrists leaving the image while spreading arms → elbows-bent fallback
      const wristOut = ['lWrist', 'rWrist'].some((n) => {
        const p = j[n as JointName]
        return !p.ok || p.x < this.cfg.margin * frameW || p.x > frameW * (1 - this.cfg.margin) || p.y < this.cfg.margin * frameH
      })
      if (wristOut) {
        this.outMs += dt
        if (this.outMs > this.cfg.reducedAfterMs) {
          this.reduced = true
          this.samples.wide = []
          this.progress = 0
        }
        return bad(this.reduced ? 'bend-elbows' : 'step-back')
      }
    }
    if (issue) return bad(issue)

    const shY = (j.lShoulder.y + j.rShoulder.y) / 2
    let poseOk = false
    let want: CalPrompt = null
    if (this.phase === 'relaxed') {
      want = 'relax'
      poseOk = j.lWrist.y > shY && j.rWrist.y > shY
    } else if (this.phase === 'wide') {
      want = this.reduced ? 'bend-elbows' : 'arms-wide'
      const sep = Math.abs(j.lWrist.x - j.rWrist.x)
      const dyL = j.lWrist.y - shY
      const dyR = j.rWrist.y - shY
      if (this.reduced) poseOk = sep > 1.8 * this.w0 && dyL < 0.1 * this.h0 && dyR < 0.1 * this.h0 && dyL > -0.35 * this.h0 && dyR > -0.35 * this.h0
      else poseOk = sep > 2.8 * this.w0 && Math.abs(dyL) < 0.2 * this.h0 && Math.abs(dyR) < 0.2 * this.h0
    } else {
      want = 'hands-up'
      poseOk = j.lWrist.y < j.nose.y && j.rWrist.y < j.nose.y
    }
    this.prompt = want
    if (!poseOk) {
      this.progress = Math.max(0, this.progress - dt * 2)
      return this.status()
    }
    this.progress += dt
    this.samples[this.phase].push(snap(j))
    if (this.progress >= this.duration()) {
      if (this.phase === 'relaxed') {
        const r = this.samples.relaxed
        const noseY = median(r.map((s) => s.nose.y))
        const hipY = median(r.map((s) => (s.lHip.y + s.rHip.y) / 2))
        if (smallRoom) {
          const noseToHip = Math.max(40, hipY - noseY)
          this.h0 = noseToHip / 0.46
        } else {
          const F = median(r.map((s) => (s.lAnkle.y + s.rAnkle.y) / 2))
          this.h0 = F - noseY
        }
        this.w0 = median(r.map((s) => dist(s.lShoulder, s.rShoulder)))
        this.phase = 'wide'
      } else if (this.phase === 'wide') this.phase = 'overhead'
      else this.phase = 'done'
      this.progress = 0
      this.outMs = 0
    }
    return this.status()
  }

  result(frameW: number, frameH: number, smallRoom = false): Calibration | null {
    if (this.phase !== 'done') return null
    return computeCalibration(this.lane, this.samples, this.reduced, frameW, frameH, smallRoom)
  }
}

export function computeCalibration(
  lane: Lane,
  samples: Record<'relaxed' | 'wide' | 'overhead', Snap[]>,
  reduced: boolean,
  frameW: number,
  frameH: number,
  smallRoom = false,
): Calibration {
  const r = samples.relaxed
  const m = (f: (s: Snap) => number, set: Snap[] = r) => median(set.map(f))
  const hipX = m((s) => (s.lHip.x + s.rHip.x) / 2)
  const hipY = m((s) => (s.lHip.y + s.rHip.y) / 2)
  const noseY = m((s) => s.nose.y)
  const rawF = m((s) => (s.lAnkle.y + s.rAnkle.y) / 2)
  const noseToHip = Math.max(40, hipY - noseY)
  const H = smallRoom ? noseToHip / 0.46 : Math.max(60, rawF - noseY)
  const F = smallRoom ? hipY + H * 0.54 : rawF
  const W = m((s) => dist(s.lShoulder, s.rShoulder))
  const hipWidth = m((s) => dist(s.lHip, s.rHip))
  const avg2 = (s: Snap, a1: JointName, b1: JointName, a2: JointName, b2: JointName) => (dist(s[a1], s[b1]) + dist(s[a2], s[b2])) / 2
  const upper = Math.max(
    m((s) => avg2(s, 'lShoulder', 'lElbow', 'rShoulder', 'rElbow')),
    samples.wide.length ? m((s) => avg2(s, 'lShoulder', 'lElbow', 'rShoulder', 'rElbow'), samples.wide) : 0,
  )
  const fore = Math.max(
    m((s) => avg2(s, 'lElbow', 'lWrist', 'rElbow', 'rWrist')),
    samples.wide.length ? m((s) => avg2(s, 'lElbow', 'lWrist', 'rElbow', 'rWrist'), samples.wide) : 0,
  )
  const thigh = smallRoom ? H * 0.24 : m((s) => avg2(s, 'lHip', 'lKnee', 'rHip', 'rKnee'))
  const shin = smallRoom ? H * 0.24 : m((s) => avg2(s, 'lKnee', 'lAnkle', 'rKnee', 'rAnkle'))
  const torso = m((s) => dist(mid(s.lHip, s.rHip), mid(s.lShoulder, s.rShoulder)))
  const neck = m((s) => dist(mid(s.lShoulder, s.rShoulder), s.nose))

  const u = (x: number) => (x - hipX) / H
  const v = (y: number) => (F - y) / H
  const w = samples.wide.length ? samples.wide : r
  const o = samples.overhead.length ? samples.overhead : r
  const uMin = median(w.map((s) => u(Math.min(s.lWrist.x, s.rWrist.x))))
  const uMax = median(w.map((s) => u(Math.max(s.lWrist.x, s.rWrist.x))))
  const vMax = median(o.map((s) => v(Math.min(s.lWrist.y, s.rWrist.y))))
  const vMin = median(r.map((s) => v(Math.max(s.lWrist.y, s.rWrist.y))))

  // neutral descriptor from the median relaxed pose
  const medPose = {} as Record<JointName, PJoint>
  for (const n of Object.keys(r[0]) as JointName[]) medPose[n] = { x: m((s) => s[n].x), y: m((s) => s[n].y), ok: true }
  if (smallRoom) {
    // Synthesize lower-body neutral joints for clean pose-similarity baselines
    const halfHip = hipWidth / 2
    medPose.lKnee = { x: hipX - halfHip, y: hipY + thigh, ok: true }
    medPose.rKnee = { x: hipX + halfHip, y: hipY + thigh, ok: true }
    medPose.lAnkle = { x: hipX - halfHip, y: F, ok: true }
    medPose.rAnkle = { x: hipX + halfHip, y: F, ok: true }
  }
  const neutralDesc = describe(medPose, 0.02 * H).desc

  return {
    lane,
    frameW,
    frameH,
    neutralHipX: hipX,
    neutralHipY: hipY,
    F,
    H,
    W,
    hipWidth,
    limbs: { upperArm: upper, forearm: fore, thigh, shin, torso, neck },
    envelope: { uMin, uMax, vMin, vMax },
    reduced,
    neutralDesc,
  }
}

/**
 * Readiness drift monitor: standing height deviating more than 15% from H
 * for 2 s means the calibration no longer fits (e.g. a different player).
 */
export class DriftMonitor {
  private since: number | null = null
  constructor(private cfg = CAL_TUNING) {}
  reset() {
    this.since = null
  }
  update(c: Calibration, f: PlayerFrame | null, t: number): boolean {
    if (!f || !f.valid || !f.j.nose.ok || !f.j.lAnkle.ok || !f.j.rAnkle.ok) return false
    const h = (f.j.lAnkle.y + f.j.rAnkle.y) / 2 - f.j.nose.y
    const drift = Math.abs(h - c.H) / c.H
    if (drift > this.cfg.driftLimit) {
      if (this.since === null) this.since = t
      return t - this.since >= this.cfg.driftMs
    }
    this.since = null
    return false
  }
}
