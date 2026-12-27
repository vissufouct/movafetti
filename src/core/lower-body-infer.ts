import type { Calibration } from './calibration'
import type { JointName, PJoint, PlayerFrame, Vec } from './types'

export type InferredPosture = 'standing' | 'squat' | 'bow' | 'jump' | 'kick-left' | 'kick-right'

export type LowerBodyState = {
  posture: InferredPosture
  /** Positive when hips rise above calibrated standing height (% of H). */
  hipLiftPct: number
  /** Positive when hips drop below calibrated standing height (% of H). */
  hipDropPct: number
  /** Horizontal shift from calibrated centre (% of H; negative = player left). */
  stanceShiftPct: number
  /** Upper-body anchor confidence (0–100%). */
  anchorConfidencePct: number
  /** Which lower-body joints were synthesized instead of directly observed. */
  inferredJoints: JointName[]
}

export type LowerBodyInferResult = {
  frame: PlayerFrame
  state: LowerBodyState
}

/**
 * Analytical 2-bone leg IK in 2D display space.
 * Places the knee bending slightly outward (`outSign`: -1 screen-left, +1 screen-right)
 * when the hip-to-foot distance compresses during a squat or jump.
 */
function solveLegIK(hip: Vec, foot: Vec, thighLen: number, shinLen: number, outSign: -1 | 1): Vec {
  const dx = foot.x - hip.x
  const dy = foot.y - hip.y
  const rawDist = Math.hypot(dx, dy)
  const maxReach = Math.max(10, thighLen + shinLen - 1)
  const minReach = Math.max(8, Math.abs(thighLen - shinLen) + 2)
  const d = Math.max(minReach, Math.min(maxReach, rawDist))

  const ux = rawDist > 1e-4 ? dx / rawDist : 0
  const uy = rawDist > 1e-4 ? dy / rawDist : 1

  // Law of cosines for distance along hip->foot axis and perpendicular knee bend
  const along = (thighLen * thighLen - shinLen * shinLen + d * d) / (2 * d)
  const perp = Math.sqrt(Math.max(0, thighLen * thighLen - along * along))

  // Outward perpendicular vector (pointing left for left leg, right for right leg)
  const px = outSign * Math.abs(uy)
  const py = -outSign * ux * 0.25

  return {
    x: hip.x + ux * along + px * perp * 0.85,
    y: hip.y + uy * along + py * perp,
  }
}

function isVisiblyTracked(p: PJoint, frameH: number): boolean {
  return p.ok && p.y <= frameH * 0.985 && p.y >= 0
}

/**
 * Infers lower-body kinematics (knees, ankles, squat, jump, waist-duck, high-knee kick)
 * from head + shoulders + hips (+ any visible upper thighs) when below-the-knee
 * landmarks are clipped or unreliable in Small Room Mode.
 */
export function inferLowerBody(
  pf: PlayerFrame,
  cal: Calibration,
  frameW: number,
  frameH: number,
): LowerBodyInferResult {
  const inferred: JointName[] = []
  const j: Record<JointName, PJoint> = { ...pf.j }
  const display: Record<JointName, PJoint> = { ...pf.display }

  const anchorKeys: JointName[] = ['nose', 'lShoulder', 'rShoulder', 'lHip', 'rHip']
  const anchorOk = anchorKeys.filter((k) => j[k].ok).length
  const anchorConfidencePct = Math.round((anchorOk / anchorKeys.length) * 100)

  if (!pf.valid || !j.lHip.ok || !j.rHip.ok) {
    return {
      frame: pf,
      state: {
        posture: 'standing',
        hipLiftPct: 0,
        hipDropPct: 0,
        stanceShiftPct: 0,
        anchorConfidencePct,
        inferredJoints: [],
      },
    }
  }

  const hipX = (j.lHip.x + j.rHip.x) / 2
  const hipY = (j.lHip.y + j.rHip.y) / 2
  const shY =
    j.lShoulder.ok && j.rShoulder.ok
      ? (j.lShoulder.y + j.rShoulder.y) / 2
      : cal.neutralHipY - cal.limbs.torso

  const standShY = cal.neutralHipY - cal.limbs.torso
  const hipDropFrac = Math.max(0, (hipY - cal.neutralHipY) / cal.H)
  const hipLiftFrac = Math.max(0, (cal.neutralHipY - hipY) / cal.H)
  const shDropFrac = Math.max(0, (shY - standShY) / cal.H)
  const stanceShiftFrac = (hipX - cal.neutralHipX) / cal.H

  const lKneeVis = isVisiblyTracked(j.lKnee, frameH)
  const rKneeVis = isVisiblyTracked(j.rKnee, frameH)
  const lAnkleVis = isVisiblyTracked(j.lAnkle, frameH)
  const rAnkleVis = isVisiblyTracked(j.rAnkle, frameH)

  // Detect high-knee / kick proxy from asymmetric knee lift or strong standing hip tilt
  let kickSide: 'left' | 'right' | null = null
  if (lKneeVis && rKneeVis && Math.abs(j.lKnee.y - j.rKnee.y) > cal.H * 0.1) {
    kickSide = j.lKnee.y < j.rKnee.y ? 'left' : 'right'
  } else if (hipDropFrac < 0.06 && hipLiftFrac < 0.04 && Math.abs(j.lHip.y - j.rHip.y) > cal.H * 0.048) {
    kickSide = j.lHip.y < j.rHip.y ? 'left' : 'right'
  }

  // Classify inferred posture
  let posture: InferredPosture = 'standing'
  if (hipLiftFrac >= 0.045) {
    posture = 'jump'
  } else if (hipDropFrac >= 0.075) {
    posture = 'squat'
  } else if (shDropFrac >= 0.11 && hipDropFrac < 0.065) {
    posture = 'bow'
  } else if (kickSide === 'left') {
    posture = 'kick-left'
  } else if (kickSide === 'right') {
    posture = 'kick-right'
  }

  // Synthesize missing/clipped knees and ankles per side
  const sides: Array<{
    side: 'left' | 'right'
    hipKey: JointName
    kneeKey: JointName
    ankleKey: JointName
    kneeVis: boolean
    ankleVis: boolean
    outSign: -1 | 1
  }> = [
    { side: 'left', hipKey: 'lHip', kneeKey: 'lKnee', ankleKey: 'lAnkle', kneeVis: lKneeVis, ankleVis: lAnkleVis, outSign: -1 },
    { side: 'right', hipKey: 'rHip', kneeKey: 'rKnee', ankleKey: 'rAnkle', kneeVis: rKneeVis, ankleVis: rAnkleVis, outSign: 1 },
  ]

  const squatSpread = hipDropFrac * cal.H * 0.35
  const jumpLiftPx = hipLiftFrac >= 0.03 ? hipLiftFrac * cal.H * 1.15 : 0
  const footBaseY = cal.F - jumpLiftPx

  for (const s of sides) {
    if (s.kneeVis && s.ankleVis) continue

    const hip = j[s.hipKey]
    const isKicking = kickSide === s.side
    let footX = hip.x + s.outSign * (cal.hipWidth * 0.16 + squatSpread)
    let footY = footBaseY
    if (isKicking) {
      footX = hip.x + s.outSign * cal.W * 0.55
      footY = hip.y + cal.limbs.thigh * 0.72
    }
    footX = Math.max(frameW * 0.04, Math.min(frameW * 0.96, footX))

    let kneePos: Vec
    if (s.kneeVis) {
      kneePos = { x: j[s.kneeKey].x, y: j[s.kneeKey].y }
    } else {
      kneePos = solveLegIK(hip, { x: footX, y: footY }, cal.limbs.thigh, cal.limbs.shin, s.outSign)
      const synKnee: PJoint = { x: kneePos.x, y: kneePos.y, ok: true }
      j[s.kneeKey] = synKnee
      display[s.kneeKey] = synKnee
      inferred.push(s.kneeKey)
    }

    if (!s.ankleVis) {
      // Extend shin from (real or inferred) knee toward virtual foot
      const dx = footX - kneePos.x
      const dy = footY - kneePos.y
      const d = Math.hypot(dx, dy)
      const anklePos: Vec =
        d > 1e-4
          ? { x: kneePos.x + (dx / d) * cal.limbs.shin, y: kneePos.y + (dy / d) * cal.limbs.shin }
          : { x: kneePos.x, y: kneePos.y + cal.limbs.shin }
      const synAnkle: PJoint = { x: anklePos.x, y: anklePos.y, ok: true }
      j[s.ankleKey] = synAnkle
      display[s.ankleKey] = synAnkle
      inferred.push(s.ankleKey)
    }
  }

  return {
    frame: { ...pf, j, display },
    state: {
      posture,
      hipLiftPct: Math.round(hipLiftFrac * 100),
      hipDropPct: Math.round(hipDropFrac * 100),
      stanceShiftPct: Math.round(stanceShiftFrac * 100),
      anchorConfidencePct,
      inferredJoints: inferred,
    },
  }
}
