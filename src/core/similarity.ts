import type { JointName, PJoint, Vec } from './types'
import { angleDiff, direction, dist, mid } from './geometry'

/** Segments of the pose descriptor (PRD 3.4). 'l'/'r' are screen sides. */
export type SegmentId =
  | 'lUpperArm' | 'lForearm' | 'rUpperArm' | 'rForearm'
  | 'lThigh' | 'lShin' | 'rThigh' | 'rShin'
  | 'torso'

type SegDef = { id: SegmentId; a: JointName | 'hipMid'; b: JointName | 'shoulderMid'; w: number }

export const SEGMENTS: readonly SegDef[] = [
  { id: 'lUpperArm', a: 'lShoulder', b: 'lElbow', w: 1 },
  { id: 'lForearm', a: 'lElbow', b: 'lWrist', w: 1 },
  { id: 'rUpperArm', a: 'rShoulder', b: 'rElbow', w: 1 },
  { id: 'rForearm', a: 'rElbow', b: 'rWrist', w: 1 },
  { id: 'lThigh', a: 'lHip', b: 'lKnee', w: 1 },
  { id: 'lShin', a: 'lKnee', b: 'lAnkle', w: 1 },
  { id: 'rThigh', a: 'rHip', b: 'rKnee', w: 1 },
  { id: 'rShin', a: 'rKnee', b: 'rAnkle', w: 1 },
  { id: 'torso', a: 'hipMid', b: 'shoulderMid', w: 2 },
]

export const SEGMENT_IDS = SEGMENTS.map((s) => s.id)
export const LIMB_IDS = SEGMENT_IDS.filter((s) => s !== 'torso')
export const ARM_IDS: SegmentId[] = ['lUpperArm', 'lForearm', 'rUpperArm', 'rForearm']
export const LEG_IDS: SegmentId[] = ['lThigh', 'lShin', 'rThigh', 'rShin']
export const WEIGHT: Record<SegmentId, number> = Object.fromEntries(SEGMENTS.map((s) => [s.id, s.w])) as Record<SegmentId, number>

/** Directed screen-space angles in degrees (up positive). Missing segments are absent. */
export type Descriptor = Partial<Record<SegmentId, number>>

export type Described = {
  desc: Descriptor
  /** joints unreliable for this segment */
  missing: SegmentId[]
  /** projected too short to orient reliably */
  short: SegmentId[]
}

type JointMap = Record<JointName, PJoint | (Vec & { ok?: boolean })>

const okJ = (p: PJoint | (Vec & { ok?: boolean })) => p.ok !== false

/**
 * Build a descriptor from joints. `minLen` (display px) rejects segments
 * whose projection is too short to orient reliably.
 */
export function describe(j: JointMap, minLen: number): Described {
  const desc: Descriptor = {}
  const missing: SegmentId[] = []
  const short: SegmentId[] = []
  const pt = (n: JointName | 'hipMid' | 'shoulderMid'): Vec | null => {
    if (n === 'hipMid') return okJ(j.lHip) && okJ(j.rHip) ? mid(j.lHip, j.rHip) : null
    if (n === 'shoulderMid') return okJ(j.lShoulder) && okJ(j.rShoulder) ? mid(j.lShoulder, j.rShoulder) : null
    return okJ(j[n]) ? j[n] : null
  }
  for (const s of SEGMENTS) {
    const a = pt(s.a)
    const b = pt(s.b)
    if (!a || !b) {
      missing.push(s.id)
      continue
    }
    if (dist(a, b) < minLen) {
      short.push(s.id)
      continue
    }
    desc[s.id] = direction(a, b)
  }
  return { desc, missing, short }
}

const SWAP: Record<SegmentId, SegmentId> = {
  lUpperArm: 'rUpperArm', rUpperArm: 'lUpperArm',
  lForearm: 'rForearm', rForearm: 'lForearm',
  lThigh: 'rThigh', rThigh: 'lThigh',
  lShin: 'rShin', rShin: 'lShin',
  torso: 'torso',
}

/** Reflected equivalent: swap sides and reflect horizontal components once (θ → 180° − θ). */
export function reflect(d: Descriptor): Descriptor {
  const out: Descriptor = {}
  for (const id of SEGMENT_IDS) {
    const v = d[id]
    if (v === undefined) continue
    out[SWAP[id]] = (((180 - v) % 360) + 360) % 360
  }
  return out
}

export type SimilarityOpts = {
  /** Segments that must be present on both sides. */
  critical?: readonly SegmentId[]
  /** Restrict grading to these segments (e.g. Low Impact: arms and torso). */
  segments?: readonly SegmentId[]
  /** Minimum limb segments required (default 7 of 8). */
  minLimbs?: number
  /** AR grace deadzone in degrees: errors <= graceDeg score 100% (default 0 for strict PRD math). */
  graceDeg?: number
  /** When true, lower legs (lShin/rShin) use half weight (0.5) so noisy/clipped AR feet don't tank scores. */
  softFeet?: boolean
}

/** Shared AR-friendly pose scoring options for live camera gameplay. */
export const AR_POSE_OPTS = {
  graceDeg: 14,
  softFeet: true,
  minLimbs: 5,
} as const

export type SimilarityResult = {
  /** 0–100 unrounded, or null when the comparison is invalid. */
  score: number | null
  valid: boolean
  /** Per-segment absolute angular error in degrees. */
  errors: Partial<Record<SegmentId, number>>
  /** Segment contributing the largest weighted loss. */
  weakest: SegmentId | null
}

/**
 * Common pose comparison (PRD 3.4): 100 × weighted mean of max(0, 1 − d_eff/90).
 * Limb weight 1 (or 0.5 for shins when `softFeet: true`), torso weight 2.
 * Missing non-critical segments are excluded from both sums.
 */
export function similarity(target: Descriptor, live: Descriptor, opts: SimilarityOpts = {}): SimilarityResult {
  const allowed = opts.segments ?? SEGMENT_IDS
  const limbsAllowed = allowed.filter((s) => s !== 'torso')
  const minLimbs = opts.minLimbs ?? Math.min(7, limbsAllowed.length)
  const graceDeg = Math.max(0, opts.graceDeg ?? 0)
  const softFeet = Boolean(opts.softFeet)
  const errors: Partial<Record<SegmentId, number>> = {}
  let num = 0
  let den = 0
  let limbs = 0
  let weakest: SegmentId | null = null
  let worst = -1
  for (const id of allowed) {
    const a = target[id]
    const b = live[id]
    if (a === undefined || b === undefined) continue
    const d = angleDiff(a, b)
    errors[id] = d
    const dEff = Math.max(0, d - graceDeg)
    const w = softFeet && (id === 'lShin' || id === 'rShin') ? 0.5 : WEIGHT[id]
    const s = Math.max(0, 1 - dEff / 90)
    num += w * s
    den += w
    if (id !== 'torso') limbs++
    const loss = w * (1 - s)
    if (loss > worst) {
      worst = loss
      weakest = id
    }
  }
  const torsoOk = !allowed.includes('torso') || errors.torso !== undefined
  const criticalOk = (opts.critical ?? []).every((id) => !allowed.includes(id) || errors[id] !== undefined)
  const valid = torsoOk && criticalOk && limbs >= minLimbs && den > 0
  return { score: valid ? (100 * num) / den : null, valid, errors, weakest: valid ? weakest : weakest }
}

/** Number of limb directions at least `deg` away from a reference descriptor. */
export function limbsAwayFrom(d: Descriptor, ref: Descriptor, deg: number, segments: readonly SegmentId[] = LIMB_IDS) {
  let n = 0
  for (const id of segments) {
    const a = d[id]
    const b = ref[id]
    if (a !== undefined && b !== undefined && angleDiff(a, b) >= deg) n++
  }
  return n
}
