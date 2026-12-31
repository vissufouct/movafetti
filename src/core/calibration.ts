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

export type SpotLockIssue = 'need-players' | 'too-close' | 'shift-left' | 'shift-right' | 'step-back' | null

export type SpotLockState = {
  ok: boolean
  issue: SpotLockIssue
  message: string
  p1X: number | null
  p2X: number | null
  dividerX: number
  separationRatio: number
  narrowRoom: boolean
}

/**
 * Step 0 ("Lock Your Spots") evaluator before posture calibration.
 * Ensures players are centered, have safe spacing between them in 2P, and fit cleanly in frame.
 */
export function evaluateSpotLock(
  players: Record<Lane, PlayerFrame | null>,
  frameW: number,
  frameH: number,
  solo: boolean,
  smallRoom: boolean,
): SpotLockState {
  const p1 = players.P1
  const p2 = players.P2
  const hasTorso = (f: PlayerFrame | null) =>
    Boolean(f && f.valid && f.j.lHip.ok && f.j.rHip.ok && f.j.lShoulder.ok && f.j.rShoulder.ok)

  if (solo) {
    if (!hasTorso(p1) || !p1) {
      return {
        ok: false,
        issue: 'need-players',
        message: 'Step into the center circle',
        p1X: null,
        p2X: null,
        dividerX: 0.5,
        separationRatio: 0,
        narrowRoom: false,
      }
    }
    const hipX = (p1.j.lHip.x + p1.j.rHip.x) / 2
    const p1X = hipX / Math.max(1, frameW)
    if (p1X < 0.34) {
      return { ok: false, issue: 'shift-right', message: 'Move slightly right toward center', p1X, p2X: null, dividerX: 0.5, separationRatio: 0, narrowRoom: false }
    }
    if (p1X > 0.66) {
      return { ok: false, issue: 'shift-left', message: 'Move slightly left toward center', p1X, p2X: null, dividerX: 0.5, separationRatio: 0, narrowRoom: false }
    }
    if (!p1.j.nose.ok || p1.j.nose.y < frameH * 0.03 || (!smallRoom && (!p1.j.lAnkle.ok || !p1.j.rAnkle.ok))) {
      return { ok: false, issue: 'step-back', message: 'Step back slightly so you fit cleanly', p1X, p2X: null, dividerX: 0.5, separationRatio: 0, narrowRoom: false }
    }
    return { ok: true, issue: null, message: 'Great spot! Raise your hand to confirm', p1X, p2X: null, dividerX: 0.5, separationRatio: 0, narrowRoom: false }
  }

  // 2P mode: both players stand in view together first
  const p1Ok = hasTorso(p1)
  const p2Ok = hasTorso(p2)
  const p1HipX = p1Ok && p1 ? (p1.j.lHip.x + p1.j.rHip.x) / 2 : null
  const p2HipX = p2Ok && p2 ? (p2.j.lHip.x + p2.j.rHip.x) / 2 : null
  const p1X = p1HipX !== null ? p1HipX / Math.max(1, frameW) : null
  const p2X = p2HipX !== null ? p2HipX / Math.max(1, frameW) : null

  if (!p1Ok || !p2Ok || !p1 || !p2 || p1HipX === null || p2HipX === null || p1X === null || p2X === null) {
    return {
      ok: false,
      issue: 'need-players',
      message: 'Both players step onto your left & right spots',
      p1X,
      p2X,
      dividerX: 0.5,
      separationRatio: 0,
      narrowRoom: false,
    }
  }

  const w1 = dist(p1.j.lShoulder, p1.j.rShoulder)
  const w2 = dist(p2.j.lShoulder, p2.j.rShoulder)
  const avgW = Math.max(40, (w1 + w2) / 2)
  const sepPx = Math.abs(p2HipX - p1HipX)
  const separationRatio = sepPx / avgW
  const midX = (p1X + p2X) / 2
  const dividerX = Math.max(0.38, Math.min(0.62, midX))
  const narrowRoom = separationRatio < 3.0

  if (separationRatio < 2.2 || sepPx < frameW * 0.24) {
    return {
      ok: false,
      issue: 'too-close',
      message: 'Too close! Step apart so arms do not bump',
      p1X,
      p2X,
      dividerX,
      separationRatio,
      narrowRoom: true,
    }
  }
  if (Math.min(p1X, p2X) < 0.13 || midX < 0.36) {
    return { ok: false, issue: 'shift-right', message: 'Both players shift slightly right', p1X, p2X, dividerX, separationRatio, narrowRoom }
  }
  if (Math.max(p1X, p2X) > 0.87 || midX > 0.64) {
    return { ok: false, issue: 'shift-left', message: 'Both players shift slightly left', p1X, p2X, dividerX, separationRatio, narrowRoom }
  }
  if (!p1.j.nose.ok || !p2.j.nose.ok || p1.j.nose.y < frameH * 0.03 || p2.j.nose.y < frameH * 0.03) {
    return { ok: false, issue: 'step-back', message: 'Step back slightly for headroom', p1X, p2X, dividerX, separationRatio, narrowRoom }
  }
  return {
    ok: true,
    issue: null,
    message: 'Great spacing! Both raise a hand to lock spots',
    p1X,
    p2X,
    dividerX,
    separationRatio,
    narrowRoom,
  }
}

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

/**
 * Standard human anatomical limb ratios relative to standing height H (nose-to-ankle).
 * Used both for clean reference silhouettes (Pose Memory, demos) and as a soft guardrail
 * so tilted cameras or Small Room calibration never produce distorted limb proportions.
 */
export const STANDARD_PROPORTIONS = {
  W: 0.255,
  hipWidth: 0.175,
  upperArm: 0.215,
  forearm: 0.195,
  thigh: 0.255,
  shin: 0.25,
  torso: 0.34,
  neck: 0.12,
} as const

/**
 * Hybrid proportion safeguard: preserves real player-specific proportions within
 * realistic anatomical bounds (±25%) while gently clamping camera-angle or
 * partial-body outliers toward standard human ratios.
 */
export function safeguardProportion(measured: number, H: number, stdRatio: number): number {
  const std = H * stdRatio
  if (!Number.isFinite(measured) || measured <= 0) return std
  const clamped = Math.max(std * 0.75, Math.min(std * 1.28, measured))
  return clamped * 0.8 + std * 0.2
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
  const rawW = m((s) => dist(s.lShoulder, s.rShoulder))
  const rawHipWidth = m((s) => dist(s.lHip, s.rHip))
  const avg2 = (s: Snap, a1: JointName, b1: JointName, a2: JointName, b2: JointName) => (dist(s[a1], s[b1]) + dist(s[a2], s[b2])) / 2
  const rawUpper = Math.max(
    m((s) => avg2(s, 'lShoulder', 'lElbow', 'rShoulder', 'rElbow')),
    samples.wide.length ? m((s) => avg2(s, 'lShoulder', 'lElbow', 'rShoulder', 'rElbow'), samples.wide) : 0,
  )
  const rawFore = Math.max(
    m((s) => avg2(s, 'lElbow', 'lWrist', 'rElbow', 'rWrist')),
    samples.wide.length ? m((s) => avg2(s, 'lElbow', 'lWrist', 'rElbow', 'rWrist'), samples.wide) : 0,
  )
  const rawThigh = smallRoom ? H * STANDARD_PROPORTIONS.thigh : m((s) => avg2(s, 'lHip', 'lKnee', 'rHip', 'rKnee'))
  const rawShin = smallRoom ? H * STANDARD_PROPORTIONS.shin : m((s) => avg2(s, 'lKnee', 'lAnkle', 'rKnee', 'rAnkle'))
  const rawTorso = m((s) => dist(mid(s.lHip, s.rHip), mid(s.lShoulder, s.rShoulder)))
  const rawNeck = m((s) => dist(mid(s.lShoulder, s.rShoulder), s.nose))

  // Hybrid proportion safeguard: keeps player-specific alignment while preventing webcam distortion
  const W = safeguardProportion(rawW, H, STANDARD_PROPORTIONS.W)
  const hipWidth = safeguardProportion(rawHipWidth, H, STANDARD_PROPORTIONS.hipWidth)
  const upper = safeguardProportion(rawUpper, H, STANDARD_PROPORTIONS.upperArm)
  const fore = safeguardProportion(rawFore, H, STANDARD_PROPORTIONS.forearm)
  const thigh = safeguardProportion(rawThigh, H, STANDARD_PROPORTIONS.thigh)
  const shin = safeguardProportion(rawShin, H, STANDARD_PROPORTIONS.shin)
  const torso = safeguardProportion(rawTorso, H, STANDARD_PROPORTIONS.torso)
  const neck = safeguardProportion(rawNeck, H, STANDARD_PROPORTIONS.neck)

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
 * Instant zero-friction Auto-Calibration from a single live frame (or safe proportional defaults
 * when no frame has arrived yet). Refined automatically during play by `adaptCalibrationDepth`.
 */
export function makeAutoCalibration(
  lane: Lane,
  frameW: number,
  frameH: number,
  pf: PlayerFrame | null,
  soloPure = false,
  smallRoom = true,
): Calibration {
  const defaultHipX = soloPure ? frameW * 0.5 : lane === 'P1' ? frameW * 0.25 : frameW * 0.75
  let hipX = defaultHipX
  let hipY = frameH * 0.56
  let H = Math.max(180, frameH * 0.56)
  let F = frameH * 0.89

  if (pf && pf.valid && pf.j.lHip.ok && pf.j.rHip.ok) {
    const hm = mid(pf.j.lHip, pf.j.rHip)
    hipX = hm.x
    hipY = hm.y
    const hasSh = pf.j.lShoulder.ok && pf.j.rShoulder.ok
    const hasAnkles = pf.j.lAnkle.ok && pf.j.rAnkle.ok
    if (!smallRoom && pf.j.nose.ok && hasAnkles) {
      const ankleY = (pf.j.lAnkle.y + pf.j.rAnkle.y) / 2
      H = Math.max(140, Math.min(frameH * 0.92, ankleY - pf.j.nose.y))
      F = ankleY
    } else if (hasSh) {
      const sm = mid(pf.j.lShoulder, pf.j.rShoulder)
      const torsoPx = dist(sm, hm)
      if (torsoPx > 35) {
        H = Math.max(140, Math.min(frameH * 0.92, torsoPx / STANDARD_PROPORTIONS.torso))
      }
      F = hipY + H * (STANDARD_PROPORTIONS.thigh + STANDARD_PROPORTIONS.shin)
    }
  }

  const W = H * STANDARD_PROPORTIONS.W
  const hipWidth = H * STANDARD_PROPORTIONS.hipWidth
  const limbs = {
    upperArm: H * STANDARD_PROPORTIONS.upperArm,
    forearm: H * STANDARD_PROPORTIONS.forearm,
    thigh: H * STANDARD_PROPORTIONS.thigh,
    shin: H * STANDARD_PROPORTIONS.shin,
    torso: H * STANDARD_PROPORTIONS.torso,
    neck: H * STANDARD_PROPORTIONS.neck,
  }

  const halfW = W / 2
  const halfHip = hipWidth / 2
  const shY = hipY - limbs.torso
  const medPose: Record<JointName, PJoint> = {
    nose: { x: hipX, y: shY - limbs.neck, ok: true },
    lShoulder: { x: hipX - halfW, y: shY, ok: true },
    rShoulder: { x: hipX + halfW, y: shY, ok: true },
    lElbow: { x: hipX - halfW - 6, y: shY + limbs.upperArm, ok: true },
    rElbow: { x: hipX + halfW + 6, y: shY + limbs.upperArm, ok: true },
    lWrist: { x: hipX - halfW - 10, y: shY + limbs.upperArm + limbs.forearm, ok: true },
    rWrist: { x: hipX + halfW + 10, y: shY + limbs.upperArm + limbs.forearm, ok: true },
    lHip: { x: hipX - halfHip, y: hipY, ok: true },
    rHip: { x: hipX + halfHip, y: hipY, ok: true },
    lKnee: { x: hipX - halfHip, y: hipY + limbs.thigh, ok: true },
    rKnee: { x: hipX + halfHip, y: hipY + limbs.thigh, ok: true },
    lAnkle: { x: hipX - halfHip, y: F, ok: true },
    rAnkle: { x: hipX + halfHip, y: F, ok: true },
  }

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
    limbs,
    envelope: { uMin: -0.58, uMax: 0.58, vMin: 0, vMax: 1.18 },
    reduced: smallRoom,
    neutralDesc: describe(medPose, 0.02 * H).desc,
  }
}

/**
 * Compensates smoothly when a player drifts forward (closer to camera -> larger apparent H)
 * or backward (farther -> smaller apparent H) during frantic gameplay.
 * Only adapts while upright & grounded (ignoring jumps, crouches, and wide leans) so hitboxes
 * and jump/duck thresholds stay accurate without false triggers.
 */
export function adaptCalibrationDepth(
  cal: Calibration,
  pf: PlayerFrame | null,
  dtS: number,
  anchorH = cal.H,
): Calibration {
  if (!pf || !pf.valid || dtS <= 0) return cal
  const { lShoulder, rShoulder, lHip, rHip, nose } = pf.j
  if (!lShoulder.ok || !rShoulder.ok || !lHip.ok || !rHip.ok) return cal

  const sm = mid(lShoulder, rShoulder)
  const hm = mid(lHip, rHip)
  // Ignore when leaning heavily, crouching deeply, or mid-jump
  const dx = Math.abs(sm.x - hm.x)
  const dy = hm.y - sm.y
  if (dy < 40 || dx > dy * 0.25) return cal
  if (nose.ok && nose.y >= sm.y) return cal
  const torsoPx = dist(sm, hm)
  // Skip during active deep squats (legs compressed) or jumps (ankles lifted well off floor)
  if (pf.j.lAnkle.ok && pf.j.rAnkle.ok) {
    const ankleY = (pf.j.lAnkle.y + pf.j.rAnkle.y) / 2
    if (ankleY < cal.F - 0.16 * cal.H) return cal
    if ((ankleY - hm.y) / Math.max(1, torsoPx) < 1.1) return cal
  } else {
    const hipDelta = (cal.neutralHipY - hm.y) / cal.H
    if (Math.abs(hipDelta) > 0.22) return cal
  }

  const estH = torsoPx / STANDARD_PROPORTIONS.torso
  const clampedTargetH = Math.max(anchorH * 0.6, Math.min(anchorH * 1.45, estH))
  const alpha = Math.min(0.18, dtS * 1.35)
  const nextH = cal.H + (clampedTargetH - cal.H) * alpha
  const nextHipY = cal.neutralHipY + (hm.y - cal.neutralHipY) * alpha
  if (Math.abs(nextH - cal.H) < 0.25 && Math.abs(nextHipY - cal.neutralHipY) < 0.25) return cal

  const scale = nextH / cal.H
  const nextF =
    pf.j.lAnkle.ok && pf.j.rAnkle.ok
      ? cal.F + ((pf.j.lAnkle.y + pf.j.rAnkle.y) / 2 - cal.F) * alpha
      : nextHipY + nextH * (STANDARD_PROPORTIONS.thigh + STANDARD_PROPORTIONS.shin)

  return {
    ...cal,
    H: nextH,
    W: cal.W * scale,
    hipWidth: cal.hipWidth * scale,
    neutralHipY: nextHipY,
    F: nextF,
    limbs: {
      upperArm: cal.limbs.upperArm * scale,
      forearm: cal.limbs.forearm * scale,
      thigh: cal.limbs.thigh * scale,
      shin: cal.limbs.shin * scale,
      torso: cal.limbs.torso * scale,
      neck: cal.limbs.neck * scale,
    },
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
