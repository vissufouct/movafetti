import type { JointName, Lane, RawFrame, Vec } from '../core/types'
import { fromDisplayPose } from '../core/landmarks'
import { buildSkeleton, NEUTRAL, type BodyDims } from '../core/body'
import type { Descriptor } from '../core/similarity'
import type { PoseProvider, ProviderStatus } from './types'

export type SyntheticAction =
  | 'relaxed'
  | 'wide'
  | 'overhead'
  | 'ready'
  | 'duck'
  | 'jump'
  | 'step-left'
  | 'step-right'
  | 'star'
  | 'overhead-v'
  | 'hands-hips'
  | 'squat'
  | 'reach-left'
  | 'reach-right'
  | 'lunge-left'
  | 'lunge-right'
  | 'punch-high'
  | 'punch-low'
  | 'kick'
  | 'clap'
  | 'sumo-charge-open'
  | 'sumo-push-cock'
  | 'sumo-push-extend'
  | 'sumo-brace'
  | 'cross-hands'
  | 'centre'
  | 'missing'

export type SyntheticPlayerState = {
  action: SyntheticAction
  /** Custom joint overrides in display px (for exact test scripting). */
  override?: Partial<Record<JointName, Vec & { confidence?: number }>>
  /** Custom descriptor override (for Pose Wall / Copycat testing). */
  descriptor?: Descriptor
  /** Height scale (1.0 = default ~420px tall in 1280×720 frame). */
  scale: number
  /** Confidence override (default 0.95). */
  confidence: number
}

export const SYNTH_W = 1280
export const SYNTH_H = 720

export function defaultDims(scale = 1): BodyDims {
  return {
    W: 112 * scale,
    hipWidth: 76 * scale,
    limbs: {
      upperArm: 96 * scale,
      forearm: 88 * scale,
      thigh: 120 * scale,
      shin: 118 * scale,
      torso: 150 * scale,
      neck: 52 * scale,
    },
  }
}

export function neutralHip(lane: Lane, scale = 1, centerX?: number): Vec {
  const floorY = 640
  const hipY = floorY - (120 + 118) * scale
  return { x: centerX ?? (lane === 'P1' ? 320 : 960), y: hipY }
}

const ACTION_DESC: Partial<Record<SyntheticAction, Descriptor>> = {
  relaxed: NEUTRAL,
  wide: { ...NEUTRAL, lUpperArm: 180, lForearm: 180, rUpperArm: 0, rForearm: 0 },
  overhead: { ...NEUTRAL, lUpperArm: 105, lForearm: 95, rUpperArm: 75, rForearm: 85 },
  ready: { ...NEUTRAL, lUpperArm: 110, lForearm: 95, rUpperArm: 278, rForearm: 275 },
  star: {
    torso: 90,
    lUpperArm: 140, lForearm: 140,
    rUpperArm: 40, rForearm: 40,
    lThigh: 245, lShin: 245,
    rThigh: 295, rShin: 295,
  },
  'overhead-v': {
    ...NEUTRAL,
    lUpperArm: 125, lForearm: 125,
    rUpperArm: 55, rForearm: 55,
  },
  'hands-hips': {
    ...NEUTRAL,
    lUpperArm: 220, lForearm: 320,
    rUpperArm: 320, rForearm: 220,
  },
  squat: {
    torso: 90,
    lUpperArm: 190, lForearm: 170,
    rUpperArm: 350, rForearm: 10,
    lThigh: 225, lShin: 280,
    rThigh: 315, rShin: 260,
  },
  'reach-left': {
    ...NEUTRAL,
    lUpperArm: 165, lForearm: 165,
    rUpperArm: 155, rForearm: 160,
  },
  'reach-right': {
    ...NEUTRAL,
    lUpperArm: 25, lForearm: 20,
    rUpperArm: 15, rForearm: 15,
  },
  'lunge-left': {
    torso: 95,
    lUpperArm: 180, lForearm: 180,
    rUpperArm: 0, rForearm: 0,
    lThigh: 215, lShin: 270,
    rThigh: 310, rShin: 300,
  },
  'lunge-right': {
    torso: 85,
    lUpperArm: 180, lForearm: 180,
    rUpperArm: 0, rForearm: 0,
    lThigh: 230, lShin: 240,
    rThigh: 325, rShin: 270,
  },
  'sumo-charge-open': {
    torso: 90,
    lUpperArm: 120, lForearm: 105,
    rUpperArm: 60, rForearm: 75,
    lThigh: 235, lShin: 240,
    rThigh: 305, rShin: 300,
  },
  'sumo-brace': {
    torso: 90,
    lUpperArm: 250, lForearm: 350,
    rUpperArm: 290, rForearm: 190,
    lThigh: 225, lShin: 275,
    rThigh: 315, rShin: 265,
  },
}

/** Build a display-space pose for a given synthetic action. */
export function buildSyntheticPose(
  lane: Lane,
  st: SyntheticPlayerState,
  centerX?: number,
): Record<JointName, { x: number; y: number; confidence: number }> | null {
  if (st.action === 'missing') return null
  const dims = defaultDims(st.scale)
  const hip = neutralHip(lane, st.scale, centerX)
  const H = (dims.limbs.thigh + dims.limbs.shin + dims.limbs.torso + dims.limbs.neck)
  const dir = lane === 'P1' ? 1 : -1

  let desc: Descriptor = st.descriptor ?? ACTION_DESC[st.action] ?? NEUTRAL
  if (st.action === 'duck') {
    hip.y += 0.34 * H
    desc = { ...NEUTRAL, torso: 90, lThigh: 220, lShin: 280, rThigh: 320, rShin: 260 }
  } else if (st.action === 'jump') {
    hip.y -= 0.16 * H
  } else if (st.action === 'step-left') {
    hip.x -= 0.28 * H
  } else if (st.action === 'step-right') {
    hip.x += 0.28 * H
  } else if (st.action === 'centre') {
    hip.x = SYNTH_W * 0.5
  } else if (st.action === 'sumo-brace') {
    hip.y += 0.16 * H
  } else if (st.action === 'sumo-push-cock') {
    desc =
      dir > 0
        ? { ...NEUTRAL, rUpperArm: 255, rForearm: 25, lUpperArm: 255, lForearm: 25 }
        : { ...NEUTRAL, lUpperArm: 285, lForearm: 155, rUpperArm: 285, rForearm: 155 }
  } else if (st.action === 'sumo-push-extend') {
    desc =
      dir > 0
        ? { ...NEUTRAL, rUpperArm: 5, rForearm: 2, lUpperArm: 262, lForearm: 265 }
        : { ...NEUTRAL, lUpperArm: 175, lForearm: 178, rUpperArm: 278, rForearm: 275 }
  } else if (st.action === 'clap') {
    desc = { ...NEUTRAL, lUpperArm: 315, lForearm: 40, rUpperArm: 225, rForearm: 140 }
  } else if (st.action === 'punch-high') {
    desc = dir > 0 ? { ...NEUTRAL, rUpperArm: 35, rForearm: 35 } : { ...NEUTRAL, lUpperArm: 145, lForearm: 145 }
  } else if (st.action === 'punch-low') {
    desc = dir > 0 ? { ...NEUTRAL, rUpperArm: 330, rForearm: 330 } : { ...NEUTRAL, lUpperArm: 210, lForearm: 210 }
  } else if (st.action === 'kick') {
    desc = dir > 0 ? { ...NEUTRAL, rThigh: 325, rShin: 330 } : { ...NEUTRAL, lThigh: 215, lShin: 210 }
  } else if (st.action === 'cross-hands') {
    desc = dir > 0 ? { ...NEUTRAL, rUpperArm: 0, rForearm: 0 } : { ...NEUTRAL, lUpperArm: 180, lForearm: 180 }
  }

  const skel = buildSkeleton(desc, dims, hip)
  const out = {} as Record<JointName, { x: number; y: number; confidence: number }>
  for (const k of Object.keys(skel) as JointName[]) {
    out[k] = { x: skel[k].x, y: skel[k].y, confidence: st.confidence }
  }
  if (st.action === 'cross-hands') {
    if (lane === 'P1') out.rWrist.x = SYNTH_W * 0.58
    else out.lWrist.x = SYNTH_W * 0.42
  }
  if (st.override) {
    for (const [k, v] of Object.entries(st.override) as [JointName, Vec & { confidence?: number }][]) {
      if (v) out[k] = { x: v.x, y: v.y, confidence: v.confidence ?? st.confidence }
    }
  }
  return out
}

/**
 * Development-only synthetic pose provider (PRD §2 / START-HERE step 2).
 * Emits standard RawFrames through the exact same pipeline as MediaPipe.
 * Never silently substituted for live camera input.
 */
export class SyntheticPoseProvider implements PoseProvider {
  readonly kind = 'synthetic' as const
  readonly isTestMode = true

  players: Record<Lane, SyntheticPlayerState> = {
    P1: { action: 'relaxed', scale: 1, confidence: 0.95 },
    P2: { action: 'relaxed', scale: 1, confidence: 0.95 },
  }
  /** Optional detector order swap (for A02 testing). */
  reverseOrder = false
  /** When true (Pure Solo wide arena), P1 stands centered at x = 0.5 * SYNTH_W and P2 is omitted. */
  centerSolo = false
  /**
   * When true (default in /simulator), applies organic human motion: smooth limb
   * transitions, breathing/weight-shift sway, erratic hand fidgeting, and micro-jitter.
   * Kept false by default for deterministic unit/E2E tests.
   */
  humanMotion = false
  /** Simulated slow tracking interval in ms (0 = normal 30 Hz). */
  throttleMs = 0
  private lastEmitMs = -Infinity
  private sampleTimes: number[] = []
  private ready = false
  private smoothed: Partial<Record<Lane, Record<JointName, { x: number; y: number; confidence: number }>>> = {}

  async init(): Promise<void> {
    this.ready = true
  }

  setAction(lane: Lane, action: SyntheticAction) {
    this.players[lane].action = action
    this.players[lane].descriptor = undefined
    this.players[lane].override = undefined
  }

  setDescriptor(lane: Lane, desc: Descriptor | undefined) {
    this.players[lane].descriptor = desc
  }

  setOverride(lane: Lane, override: Partial<Record<JointName, Vec & { confidence?: number }>> | undefined) {
    this.players[lane].override = override
  }

  private applyHumanMotion(
    lane: Lane,
    target: Record<JointName, { x: number; y: number; confidence: number }> | null,
    nowMs: number,
    dtS: number,
  ): Record<JointName, { x: number; y: number; confidence: number }> | null {
    if (!target || !this.humanMotion) {
      if (target) this.smoothed[lane] = target
      else delete this.smoothed[lane]
      return target
    }

    const t = nowMs / 1000
    const phase = lane === 'P1' ? 0 : 2.71
    // Whole-body roaming & stepping around the play area (wider roam in Pure Solo!)
    const maxRoam = this.centerSolo ? 175 : 92
    const roamRaw =
      Math.sin(t * 0.42 + phase) * 0.55 +
      Math.sin(t * 0.97 + phase * 1.6) * 0.3 +
      Math.sin(t * 1.63 + phase * 0.8) * 0.15
    const roamX = roamRaw * maxRoam
    // Approximate horizontal walking velocity to drive subtle alternating foot steps
    const roamVel =
      (Math.cos(t * 0.42 + phase) * 0.42 * 0.55 +
        Math.cos(t * 0.97 + phase * 1.6) * 0.97 * 0.3 +
        Math.cos(t * 1.63 + phase * 0.8) * 1.63 * 0.15) *
      maxRoam
    const movingAmt = Math.min(1, Math.abs(roamVel) / 45)
    const stepCycle = Math.sin(t * 6.5 + phase)

    // Upper-body weight shift + bounce + occasional erratic twitch
    const swayX =
      Math.sin(t * 1.25 + phase) * 16 +
      Math.sin(t * 2.95 + phase * 1.7) * 8 +
      Math.sin(t * 5.9 + phase * 0.6) * 4
    const breatheY =
      Math.sin(t * 2.1 + phase) * 5 +
      Math.sin(t * 4.7 + phase * 1.3) * 3 -
      movingAmt * Math.abs(stepCycle) * 7
    // Occasional brief erratic twitch impulse (shifting footing or waving)
    const twitchGate = Math.sin(t * 0.73 + phase * 2.1) > 0.88 ? Math.sin(t * 13.5 + phase) : 0

    // Keep whole-body roam safely inside the player's lane
    const laneMinX = this.centerSolo ? 90 : lane === 'P1' ? 75 : SYNTH_W * 0.54 + 45
    const laneMaxX = this.centerSolo ? SYNTH_W - 90 : lane === 'P1' ? SYNTH_W * 0.46 - 45 : SYNTH_W - 75

    const prev = this.smoothed[lane]
    // Exponential smoothing so limbs glide organically instead of teleporting
    const baseAlpha = 1 - Math.exp(-Math.max(0.008, dtS) * 14)
    const out = {} as Record<JointName, { x: number; y: number; confidence: number }>
    const keys = Object.keys(target) as JointName[]
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]
      const dst = target[k]
      const isExtremity = k === 'lWrist' || k === 'rWrist' || k === 'lElbow' || k === 'rElbow'
      const isFoot = k === 'lAnkle' || k === 'rAnkle'
      const isKnee = k === 'lKnee' || k === 'rKnee'
      const jPhase = phase + i * 1.37
      // Extremities fidget more erratically than hips/feet
      const jitterX = isExtremity
        ? Math.sin(t * 3.9 + jPhase) * 14 + Math.sin(t * 8.3 + jPhase * 1.4) * 6 + twitchGate * 16
        : isFoot
          ? (k === 'lAnkle' ? stepCycle : -stepCycle) * movingAmt * 18
          : Math.sin(t * 2.4 + jPhase) * 5
      const jitterY = isExtremity
        ? Math.cos(t * 3.3 + jPhase) * 12 + Math.sin(t * 7.6 + jPhase) * 5 + twitchGate * 12
        : isFoot
          ? -Math.max(0, k === 'lAnkle' ? stepCycle : -stepCycle) * movingAmt * 16
          : isKnee
            ? -Math.max(0, k === 'lKnee' ? stepCycle : -stepCycle) * movingAmt * 10
            : Math.cos(t * 2.2 + jPhase) * 4

      const rawTx = dst.x + roamX + (isFoot ? swayX * 0.25 : swayX) + jitterX
      const tx = Math.max(laneMinX, Math.min(laneMaxX, rawTx))
      const ty = dst.y + (isFoot ? 0 : breatheY) + jitterY

      if (prev && prev[k]) {
        // Slightly varied per-joint responsiveness gives natural follow-through
        const alpha = Math.min(1, baseAlpha * (isExtremity ? 0.82 : 1.05))
        out[k] = {
          x: prev[k].x + (tx - prev[k].x) * alpha,
          y: prev[k].y + (ty - prev[k].y) * alpha,
          confidence: dst.confidence,
        }
      } else {
        out[k] = { x: tx, y: ty, confidence: dst.confidence }
      }
    }
    this.smoothed[lane] = out
    return out
  }

  process(_video: HTMLVideoElement | null, nowMs: number): RawFrame | null {
    if (!this.ready) return null
    const minStep = this.throttleMs > 0 ? this.throttleMs : 1000 / 30
    if (nowMs - this.lastEmitMs < minStep) return null
    const dtS = Number.isFinite(this.lastEmitMs) ? Math.min(0.1, (nowMs - this.lastEmitMs) / 1000) : 1 / 30
    this.lastEmitMs = nowMs

    const rawP1 = buildSyntheticPose('P1', this.players.P1, this.centerSolo ? SYNTH_W * 0.5 : undefined)
    const rawP2 = this.centerSolo ? null : buildSyntheticPose('P2', this.players.P2)
    const p1 = this.applyHumanMotion('P1', rawP1, nowMs, dtS)
    const p2 = this.applyHumanMotion('P2', rawP2, nowMs, dtS)
    const poses = []
    if (this.reverseOrder) {
      if (p2) poses.push(fromDisplayPose(p2, SYNTH_W, SYNTH_H))
      if (p1) poses.push(fromDisplayPose(p1, SYNTH_W, SYNTH_H))
    } else {
      if (p1) poses.push(fromDisplayPose(p1, SYNTH_W, SYNTH_H))
      if (p2) poses.push(fromDisplayPose(p2, SYNTH_W, SYNTH_H))
    }

    this.sampleTimes.push(nowMs)
    while (this.sampleTimes.length > 0 && nowMs - this.sampleTimes[0] > 1000) this.sampleTimes.shift()

    return { captureMs: nowMs, width: SYNTH_W, height: SYNTH_H, poses }
  }

  status(): ProviderStatus {
    return {
      kind: 'synthetic',
      ready: this.ready,
      busy: false,
      error: null,
      inferenceMs: 0.4,
      poseHz: this.sampleTimes.length,
      isTestMode: true,
    }
  }

  dispose() {
    this.ready = false
    this.sampleTimes = []
  }
}
