import type { Calibration } from './calibration'
import { dist } from './geometry'
import type { JointName, Lane, PJoint, PlayerFrame, RawPose, Track, Vec } from './types'
import { JOINTS } from './types'

// ---- 1. One-Euro Adaptive Filter (speed-adaptive smoothing: steady holds + snappy fast moves) ----

class OneEuroScalar {
  private xPrev: number | null = null
  private dxPrev = 0

  constructor(
    private minCutoff = 1.8,
    private beta = 0.008,
    private dCutoff = 1.0,
  ) {}

  reset() {
    this.xPrev = null
    this.dxPrev = 0
  }

  private alpha(cutoff: number, dtS: number): number {
    const tau = 1 / (2 * Math.PI * cutoff)
    return 1 / (1 + tau / Math.max(1e-4, dtS))
  }

  filter(x: number, dtS: number): number {
    if (this.xPrev === null || dtS <= 0) {
      this.xPrev = x
      this.dxPrev = 0
      return x
    }
    const dx = (x - this.xPrev) / Math.max(1e-3, dtS)
    const aD = this.alpha(this.dCutoff, dtS)
    const dxHat = aD * dx + (1 - aD) * this.dxPrev
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat)
    const aX = this.alpha(cutoff, dtS)
    const xHat = aX * x + (1 - aX) * this.xPrev
    this.xPrev = xHat
    this.dxPrev = dxHat
    return xHat
  }
}

type OEState = {
  fx: OneEuroScalar
  fy: OneEuroScalar
  hx: number
  hy: number
  x: number
  y: number
  init: boolean
  lastT: number
  lastReliableT: number
  hist: { t: number; x: number; y: number }[]
}

/**
 * Drop-in replacement for TrackFilter using a One-Euro Adaptive Filter per joint.
 * Low jitter when holding poses still, near-zero lag on rapid punches/jumps/dodges.
 */
export class OneEuroTrackFilter {
  private js: Record<JointName, OEState>
  private minConfidence = 0.52
  private holdTauMs = 90
  private velocityWindowMs = 100
  private displayBridgeMs = 240

  constructor(readonly lane: Lane) {
    this.js = Object.fromEntries(
      JOINTS.map((n) => {
        // Balanced low-lag One-Euro profile for hands & elbows (responsive without amplifying far-range jitter)
        const isArmDistal = n === 'lWrist' || n === 'rWrist' || n === 'lElbow' || n === 'rElbow'
        const minCutoff = isArmDistal ? 2.4 : 1.6
        const beta = isArmDistal ? 0.02 : 0.008
        const dCutoff = isArmDistal ? 1.2 : 1.0
        return [
          n,
          {
            fx: new OneEuroScalar(minCutoff, beta, dCutoff),
            fy: new OneEuroScalar(minCutoff, beta, dCutoff),
            hx: 0,
            hy: 0,
            x: 0,
            y: 0,
            init: false,
            lastT: 0,
            lastReliableT: -Infinity,
            hist: [],
          },
        ]
      }),
    ) as unknown as Record<JointName, OEState>
  }

  reset() {
    for (const n of JOINTS) {
      this.js[n].fx.reset()
      this.js[n].fy.reset()
      this.js[n].init = false
      this.js[n].lastReliableT = -Infinity
      this.js[n].hist = []
    }
  }

  update(track: Track | undefined, t: number): PlayerFrame {
    const j = {} as Record<JointName, PJoint>
    const hold = {} as Record<JointName, PJoint>
    const display = {} as Record<JointName, PJoint>
    const vel: Partial<Record<JointName, Vec>> = {}

    for (const n of JOINTS) {
      const s = this.js[n]
      const m = track?.joints[n]
      const reliable = !!track && track.valid && !!m && m.confidence >= this.minConfidence
      if (reliable && m) {
        if (!s.init || t - s.lastReliableT > this.displayBridgeMs) {
          s.fx.reset()
          s.fy.reset()
          s.x = s.hx = s.fx.filter(m.x, 0)
          s.y = s.hy = s.fy.filter(m.y, 0)
          s.hist = []
          s.init = true
        } else {
          const dtMs = Math.max(1, t - s.lastT)
          const dtS = dtMs / 1000
          s.x = s.fx.filter(m.x, dtS)
          s.y = s.fy.filter(m.y, dtS)
          const ah = 1 - Math.exp(-dtMs / this.holdTauMs)
          s.hx += (s.x - s.hx) * ah
          s.hy += (s.y - s.hy) * ah
        }
        s.lastReliableT = t
        s.hist.push({ t, x: s.x, y: s.y })
        while (s.hist.length > 2 && s.hist[1].t <= t - 400) s.hist.shift()
        let ref: { t: number; x: number; y: number } | null = null
        for (let i = s.hist.length - 1; i >= 0; i--) {
          if (s.hist[i].t <= t - this.velocityWindowMs) {
            ref = s.hist[i]
            break
          }
        }
        if (!ref && s.hist.length > 1 && t - s.hist[0].t >= this.velocityWindowMs * 0.6) ref = s.hist[0]
        if (ref && t > ref.t) {
          const dtS = (t - ref.t) / 1000
          vel[n] = { x: (s.x - ref.x) / dtS, y: (s.y - ref.y) / dtS }
        }
      } else {
        s.hist = []
      }
      s.lastT = t
      j[n] = { x: s.x, y: s.y, ok: reliable }
      hold[n] = { x: s.hx, y: s.hy, ok: reliable }
      display[n] = { x: s.x, y: s.y, ok: s.init && t - s.lastReliableT <= this.displayBridgeMs }
    }
    return { lane: this.lane, valid: !!track && track.valid, j, hold, vel, display }
  }
}

// ---- 2. Anatomical Outlier / Anti-Teleport Guard ----

export class AntiTeleportGuard {
  private prev: Partial<Record<JointName, { x: number; y: number; t: number; streak: number }>> = {}
  public glitchesBlocked = 0

  reset() {
    this.prev = {}
    this.glitchesBlocked = 0
  }

  /**
   * Rejects single-frame impossible teleports (> 0.48 H in one frame) or
   * anatomically impossible limb stretches (> 2.5× max of calibrated or live-estimated arm length).
   * Uses live torso scale as a floor so an outdated/placeholder calibration never falsely freezes motion.
   */
  apply(pf: PlayerFrame, cal: Calibration | undefined, nowMs: number): PlayerFrame {
    if (!pf.valid || !cal) return pf
    const shOk = pf.j.lShoulder.ok && pf.j.rShoulder.ok
    const hipOk = pf.j.lHip.ok && pf.j.rHip.ok
    const liveTorso =
      shOk && hipOk
        ? Math.hypot(
            (pf.j.lHip.x + pf.j.rHip.x) / 2 - (pf.j.lShoulder.x + pf.j.rShoulder.x) / 2,
            (pf.j.lHip.y + pf.j.rHip.y) / 2 - (pf.j.lShoulder.y + pf.j.rShoulder.y) / 2,
          )
        : 0
    const liveShW = shOk ? dist(pf.j.lShoulder, pf.j.rShoulder) : 0
    const safeH = Math.max(cal.H, liveTorso * 2.3, liveShW * 3.0)
    const maxJumpPx = safeH * 0.40
    const j: Record<JointName, PJoint> = { ...pf.j }
    const display: Record<JointName, PJoint> = { ...pf.display }

    for (const n of JOINTS) {
      const cur = j[n]
      if (!cur.ok) continue
      const p = this.prev[n]
      if (p && nowMs - p.t < 120) {
        const d = Math.hypot(cur.x - p.x, cur.y - p.y)
        if (d > maxJumpPx && p.streak < 2) {
          // Reject 1–2 frame teleport glitch
          const held: PJoint = { x: p.x, y: p.y, ok: true }
          j[n] = held
          display[n] = held
          p.streak += 1
          this.glitchesBlocked += 1
          continue
        }
      }
      this.prev[n] = { x: cur.x, y: cur.y, t: nowMs, streak: 0 }
    }

    // Only clamp extreme impossible limb teleports (> 2.5× safe arm length)
    const clampLimb = (parent: JointName, child: JointName, calLen: number) => {
      if (!j[parent].ok || !j[child].ok) return
      const safeLen = Math.max(calLen, safeH * 0.2)
      const d = dist(j[parent], j[child])
      if (d > safeLen * 2.5 && d > 1) {
        const s = (safeLen * 1.8) / d
        const clamped: PJoint = {
          x: j[parent].x + (j[child].x - j[parent].x) * s,
          y: j[parent].y + (j[child].y - j[parent].y) * s,
          ok: true,
        }
        j[child] = clamped
        display[child] = clamped
        this.glitchesBlocked += 1
      }
    }
    clampLimb('lShoulder', 'lElbow', cal.limbs.upperArm)
    clampLimb('rShoulder', 'rElbow', cal.limbs.upperArm)
    clampLimb('lElbow', 'lWrist', cal.limbs.forearm)
    clampLimb('rElbow', 'rWrist', cal.limbs.forearm)

    return { ...pf, j, display }
  }
}

// ---- 3. Live Auto-Scale & Standing-Baseline Drift Adaptation ----

export class AutoScaleAdapter {
  private baseH = 0
  private baseW = 0
  private curH = 0
  private curW = 0
  private curHipY = 0
  private curF = 0
  private calmMs = 0
  private lastT = 0
  private initialized = false

  reset() {
    this.initialized = false
    this.calmMs = 0
    this.lastT = 0
  }

  get scaleDriftPct(): number {
    if (!this.initialized || this.baseH <= 0) return 0
    return Math.round(((this.curH - this.baseH) / this.baseH) * 100)
  }

  /**
   * Quietly adapts H, W, neutralHipY, and floor F ONLY after >= 1.0 s of continuous
   * calm upright standing (hands down, low velocity) with drift clamped to ±12%.
   */
  update(pf: PlayerFrame, cal: Calibration, smallRoom: boolean, nowMs?: number): Calibration {
    if (!this.initialized || (Math.abs(this.baseH - cal.H) > 0.5 && this.curH === 0)) {
      this.baseH = cal.H
      this.baseW = cal.W
      this.curH = cal.H
      this.curW = cal.W
      this.curHipY = cal.neutralHipY
      this.curF = cal.F
      this.calmMs = 0
      this.lastT = nowMs ?? 0
      this.initialized = true
    }
    if (!pf.valid) {
      this.calmMs = 0
      return this.toCal(cal)
    }

    const j = pf.j
    if (!j.nose.ok || !j.lShoulder.ok || !j.rShoulder.ok || !j.lHip.ok || !j.rHip.ok) {
      this.calmMs = 0
      return this.toCal(cal)
    }

    const dtMs = nowMs !== undefined && this.lastT > 0 ? Math.min(100, Math.max(0, nowMs - this.lastT)) : 33
    if (nowMs !== undefined) this.lastT = nowMs

    // Require calm, upright standing (hands down, low velocity, hips near standing baseline)
    const shY = (j.lShoulder.y + j.rShoulder.y) / 2
    const hipY = (j.lHip.y + j.rHip.y) / 2
    const handsDown = (!j.lWrist.ok || j.lWrist.y > shY) && (!j.rWrist.ok || j.rWrist.y > shY)
    const noseSpeed = pf.vel.nose ? Math.hypot(pf.vel.nose.x, pf.vel.nose.y) : 0
    const hipSpeed = pf.vel.lHip ? Math.hypot(pf.vel.lHip.x, pf.vel.lHip.y) : 0
    const upright = Math.abs(hipY - this.curHipY) < this.curH * 0.06
    const calm = handsDown && upright && noseSpeed < cal.H * 0.16 && hipSpeed < cal.H * 0.14

    if (calm) {
      this.calmMs += dtMs
      if (this.calmMs >= 1000) {
        const noseToHip = Math.max(40, hipY - j.nose.y)
        const hasAnkles = !smallRoom && j.lAnkle.ok && j.rAnkle.ok
        const obsF = hasAnkles ? (j.lAnkle.y + j.rAnkle.y) / 2 : hipY + (noseToHip / 0.46) * 0.54
        const obsH = hasAnkles ? Math.max(80, obsF - j.nose.y) : noseToHip / 0.46
        const obsW = dist(j.lShoulder, j.rShoulder)

        // Slow convergence + strict ±12% clamp so squats or shoulder shrugs never corrupt baseline
        const clampedH = Math.max(this.baseH * 0.88, Math.min(this.baseH * 1.12, obsH))
        const clampedW = Math.max(this.baseW * 0.88, Math.min(this.baseW * 1.12, obsW))
        const alpha = 0.008
        this.curH += (clampedH - this.curH) * alpha
        this.curW += (clampedW - this.curW) * alpha
        this.curHipY += (hipY - this.curHipY) * alpha
        this.curF += (obsF - this.curF) * alpha
      }
    } else {
      this.calmMs = 0
    }

    return this.toCal(cal)
  }

  private toCal(cal: Calibration): Calibration {
    const ratio = this.curH / Math.max(1, cal.H)
    return {
      ...cal,
      H: this.curH,
      W: this.curW,
      neutralHipY: this.curHipY,
      F: this.curF,
      hipWidth: cal.hipWidth * ratio,
      limbs: {
        upperArm: cal.limbs.upperArm * ratio,
        forearm: cal.limbs.forearm * ratio,
        thigh: cal.limbs.thigh * ratio,
        shin: cal.limbs.shin * ratio,
        torso: cal.limbs.torso * ratio,
        neck: cal.limbs.neck * ratio,
      },
    }
  }
}

// ---- 4. MediaPipe 3D World Depth & Camera Tilt (Pitch) Analysis ----

export type DepthTiltMetrics = {
  /** Forward wrist extension toward camera in meters (max of left/right wrist). */
  forwardReachM: number
  /** 0–100% forward Z-punch score (100% at >= 0.42 m forward thrust). */
  zPunchPct: number
  /** Estimated camera pitch in degrees (+ = camera tilted upward from low desk/floor). */
  pitchDeg: number
  /** Vertical threshold compensation multiplier (1.0 when level, > 1.0 when tilted). */
  verticalComp: number
  hasWorld: boolean
}

/**
 * Extracts free 3D depth (forward Z-punches) and camera pitch angle from MediaPipe's
 * metric 3D `worldLandmarks` (indices: 11/12 shoulders, 15/16 wrists, 23/24 hips).
 */
export function analyzeWorldDepthAndTilt(worldPose: RawPose | undefined, baselinePitchDeg = 0): DepthTiltMetrics {
  if (!worldPose || worldPose.length < 25) {
    return { forwardReachM: 0, zPunchPct: 0, pitchDeg: 0, verticalComp: 1, hasWorld: false }
  }
  const lSh = worldPose[11]
  const rSh = worldPose[12]
  const lWr = worldPose[15]
  const rWr = worldPose[16]
  const lHip = worldPose[23]
  const rHip = worldPose[24]

  // Forward punch: negative Z is toward the camera in MediaPipe world coordinates
  const shZ = ((lSh?.z ?? 0) + (rSh?.z ?? 0)) / 2
  const lReach = lWr?.z !== undefined ? Math.max(0, shZ - lWr.z) : 0
  const rReach = rWr?.z !== undefined ? Math.max(0, shZ - rWr.z) : 0
  const forwardReachM = Math.max(lReach, rReach)
  const zPunchPct = Math.max(0, Math.min(100, Math.round((forwardReachM / 0.42) * 100)))

  // Camera pitch from torso 3D vector relative to relaxed standing baseline (avoids raw Z-offset bias)
  const hipY = ((lHip?.y ?? 0) + (rHip?.y ?? 0)) / 2
  const shY = ((lSh?.y ?? 0) + (rSh?.y ?? 0)) / 2
  const hipZ = ((lHip?.z ?? 0) + (rHip?.z ?? 0)) / 2
  const dy = Math.max(0.15, hipY - shY)
  const dz = shZ - hipZ
  const rawPitchDeg = Math.round((Math.atan2(dz, dy) * 180) / Math.PI)
  const pitchDeg = Math.max(-35, Math.min(35, rawPitchDeg - baselinePitchDeg))
  const cosPitch = Math.max(0.82, Math.cos((pitchDeg * Math.PI) / 180))
  const verticalComp = Math.round((1 / cosPitch) * 100) / 100

  return { forwardReachM, zPunchPct, pitchDeg, verticalComp, hasWorld: true }
}

// ---- 5. Dynamic Player ROI Crop Calculator ----

/**
 * Computes a padded normalized ROI box in raw (unmirrored) video coordinates [0..1]
 * around the active player(s) so MediaPipe gets higher effective pixel resolution at distance.
 * Returns null if the player already fills > 78% of the frame (no crop needed).
 */
export function computeDynamicRoi(
  pf: PlayerFrame | null,
  frameW: number,
  frameH: number,
  prevRoi: { x: number; y: number; w: number; h: number } | null,
): { x: number; y: number; w: number; h: number } | null {
  if (!pf || !pf.valid) return null
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let count = 0
  for (const n of JOINTS) {
    if (!pf.j[n].ok) continue
    // Convert display mirrored x back to raw unmirrored normalized x
    const rawX = 1 - pf.j[n].x / frameW
    const rawY = pf.j[n].y / frameH
    if (rawX < minX) minX = rawX
    if (rawX > maxX) maxX = rawX
    if (rawY < minY) minY = rawY
    if (rawY > maxY) maxY = rawY
    count += 1
  }
  if (count < 5) return null

  const bw = maxX - minX
  const bh = maxY - minY
  if (bh > 0.65 || bw > 0.65) return null // Already close enough — full frame avoids clipping during ducks

  const padX = Math.max(0.14, bw * 0.45)
  const padY = Math.max(0.14, bh * 0.35)
  const target = {
    x: Math.max(0, minX - padX),
    y: Math.max(0, minY - padY),
    w: Math.min(1, maxX + padX) - Math.max(0, minX - padX),
    h: Math.min(1, maxY + padY) - Math.max(0, minY - padY),
  }
  if (target.w < 0.25) {
    const cx = target.x + target.w / 2
    target.w = 0.25
    target.x = Math.max(0, Math.min(0.75, cx - 0.125))
  }
  if (target.h < 0.3) {
    const cy = target.y + target.h / 2
    target.h = 0.3
    target.y = Math.max(0, Math.min(0.7, cy - 0.15))
  }

  // Smooth ROI transitions so the crop box doesn't jitter frame-to-frame
  if (!prevRoi) return target
  const a = 0.18
  return {
    x: prevRoi.x + (target.x - prevRoi.x) * a,
    y: prevRoi.y + (target.y - prevRoi.y) * a,
    w: prevRoi.w + (target.w - prevRoi.w) * a,
    h: prevRoi.h + (target.h - prevRoi.h) * a,
  }
}
