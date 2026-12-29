import type { JointName, Vec } from './types'
import type { Descriptor, SegmentId } from './similarity'
import { STANDARD_PROPORTIONS, type Calibration, type Limbs } from './calibration'

/** Neutral standing directions (screen degrees, up positive). */
export const NEUTRAL: Record<SegmentId, number> = {
  torso: 90,
  lUpperArm: 262, lForearm: 265,
  rUpperArm: 278, rForearm: 275,
  lThigh: 268, lShin: 270,
  rThigh: 272, rShin: 270,
}

const dirv = (deg: number): Vec => ({ x: Math.cos((deg * Math.PI) / 180), y: -Math.sin((deg * Math.PI) / 180) })
const at = (p: Vec, deg: number, l: number): Vec => {
  const d = dirv(deg)
  return { x: p.x + d.x * l, y: p.y + d.y * l }
}

export type BodyDims = { limbs: Limbs; W: number; hipWidth: number }

export const dimsOf = (c: Calibration): BodyDims => ({ limbs: c.limbs, W: c.W, hipWidth: c.hipWidth })

/** Standardized fair silhouette dimensions for any display height H (for reference cards & previews). */
export function standardDimsForHeight(H: number): BodyDims {
  return {
    W: H * STANDARD_PROPORTIONS.W,
    hipWidth: H * STANDARD_PROPORTIONS.hipWidth,
    limbs: {
      upperArm: H * STANDARD_PROPORTIONS.upperArm,
      forearm: H * STANDARD_PROPORTIONS.forearm,
      thigh: H * STANDARD_PROPORTIONS.thigh,
      shin: H * STANDARD_PROPORTIONS.shin,
      torso: H * STANDARD_PROPORTIONS.torso,
      neck: H * STANDARD_PROPORTIONS.neck,
    },
  }
}

/**
 * Build a skeleton from directions and the player's own limb lengths,
 * anchored at a hip centre. Missing directions fall back to neutral.
 */
export function buildSkeleton(desc: Descriptor, dims: BodyDims, hip: Vec): Record<JointName, Vec> {
  const a = (id: SegmentId) => desc[id] ?? NEUTRAL[id]
  const L = dims.limbs
  const t = a('torso')
  const sc = at(hip, t, L.torso)
  const right = t - 90
  const left = t + 90
  const lShoulder = at(sc, left, dims.W / 2)
  const rShoulder = at(sc, right, dims.W / 2)
  const lHip = at(hip, left, dims.hipWidth / 2)
  const rHip = at(hip, right, dims.hipWidth / 2)
  const lElbow = at(lShoulder, a('lUpperArm'), L.upperArm)
  const rElbow = at(rShoulder, a('rUpperArm'), L.upperArm)
  const lWrist = at(lElbow, a('lForearm'), L.forearm)
  const rWrist = at(rElbow, a('rForearm'), L.forearm)
  const lKnee = at(lHip, a('lThigh'), L.thigh)
  const rKnee = at(rHip, a('rThigh'), L.thigh)
  const lAnkle = at(lKnee, a('lShin'), L.shin)
  const rAnkle = at(rKnee, a('rShin'), L.shin)
  const nose = at(sc, t, L.neck)
  return { nose, lShoulder, rShoulder, lElbow, rElbow, lWrist, rWrist, lHip, rHip, lKnee, rKnee, lAnkle, rAnkle }
}

/** Skeleton connections used for outlines and markers. */
export const BONES: [JointName, JointName][] = [
  ['lShoulder', 'rShoulder'],
  ['lHip', 'rHip'],
  ['lShoulder', 'lHip'],
  ['rShoulder', 'rHip'],
  ['lShoulder', 'lElbow'],
  ['lElbow', 'lWrist'],
  ['rShoulder', 'rElbow'],
  ['rElbow', 'rWrist'],
  ['lHip', 'lKnee'],
  ['lKnee', 'lAnkle'],
  ['rHip', 'rKnee'],
  ['rKnee', 'rAnkle'],
]

export const SEGMENT_JOINTS: Record<SegmentId, [JointName, JointName]> = {
  lUpperArm: ['lShoulder', 'lElbow'],
  lForearm: ['lElbow', 'lWrist'],
  rUpperArm: ['rShoulder', 'rElbow'],
  rForearm: ['rElbow', 'rWrist'],
  lThigh: ['lHip', 'lKnee'],
  lShin: ['lKnee', 'lAnkle'],
  rThigh: ['rHip', 'rKnee'],
  rShin: ['rKnee', 'rAnkle'],
  torso: ['lHip', 'lShoulder'],
}

const JOINT_WORD: Record<SegmentId, string> = {
  lUpperArm: 'left elbow', rUpperArm: 'right elbow',
  lForearm: 'left hand', rForearm: 'right hand',
  lThigh: 'left knee', rThigh: 'right knee',
  lShin: 'left foot', rShin: 'right foot',
  torso: 'chest',
}

/**
 * A short correction for the weakest segment, e.g. “Lift your left elbow”.
 * Screen-left is the player's own left in the mirrored view.
 */
export function correctionFor(seg: SegmentId, targetEnd: Vec, liveEnd: Vec): string {
  const dx = targetEnd.x - liveEnd.x
  const dy = targetEnd.y - liveEnd.y
  if (seg === 'torso') return dx < 0 ? 'Lean to your left' : 'Lean to your right'
  const word = JOINT_WORD[seg]
  if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? `Lift your ${word}` : `Lower your ${word}`
  return dx < 0 ? `Move your ${word} to your left` : `Move your ${word} to your right`
}
