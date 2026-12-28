import type { DepthTiltMetrics } from './accuracy-lab'
import type { Calibration } from './calibration'
import type { GameId, PlayerFrame } from './types'

export type RehearsalMoveId =
  | 'jump'
  | 'duck'
  | 'step-left'
  | 'step-right'
  | 'punch'
  | 'kick'
  | 'block'
  | 'decoy'

export type RehearsalMoveDef = {
  id: RehearsalMoveId
  label: string
  cue: string
  voice: string
  isDecoy?: boolean
}

export type RehearsalGameDef = {
  gameId: GameId
  title: string
  moves: readonly RehearsalMoveDef[]
}

export const REHEARSAL_GAMES: readonly RehearsalGameDef[] = [
  {
    gameId: 'jump-tug',
    title: 'Jump Tug',
    moves: [
      { id: 'jump', label: 'Jump', cue: 'Jump up off the floor!', voice: 'Jump!' },
      { id: 'decoy', label: 'Decoy (No Jump)', cue: 'Wave arms or stand up — do NOT jump', voice: 'Decoy: wave arms, do not jump', isDecoy: true },
    ],
  },
  {
    gameId: 'laser-dodge',
    title: 'Laser Dodge',
    moves: [
      { id: 'duck', label: 'Duck', cue: 'Drop head low under beam', voice: 'Duck low!' },
      { id: 'jump', label: 'Jump', cue: 'Jump over low beam', voice: 'Jump!' },
      { id: 'step-left', label: 'Step Left', cue: 'Step clear to your left', voice: 'Step left!' },
      { id: 'step-right', label: 'Step Right', cue: 'Step clear to your right', voice: 'Step right!' },
      { id: 'decoy', label: 'Decoy (Idle Sway)', cue: 'Stand & shift weight slightly', voice: 'Decoy: stand still', isDecoy: true },
    ],
  },
  {
    gameId: 'avatar-brawl',
    title: 'Avatar Brawl',
    moves: [
      { id: 'punch', label: 'Punch', cue: 'Throw a fast punch!', voice: 'Punch!' },
      { id: 'kick', label: 'Kick', cue: 'Lift knee / throw a kick!', voice: 'Kick!' },
      { id: 'block', label: 'Block', cue: 'Raise both hands to guard face', voice: 'Block!' },
      { id: 'decoy', label: 'Decoy (Rest / Walk)', cue: 'Relax arms or bounce gently', voice: 'Decoy: relax', isDecoy: true },
    ],
  },
]

/**
 * 16 height-invariant normalized pose features per frame (zero raw video/pixels).
 * Designed so a 1.55 m player and a 1.95 m player produce identical feature distributions.
 */
export type PoseFeatureRow = {
  tMs: number
  noseDropH: number
  hipDropH: number
  hipLiftH: number
  hipVelYH: number
  hipShiftH: number
  lWristSpeedH: number
  rWristSpeedH: number
  lWristZ: number
  rWristZ: number
  lWristAboveSh: number
  rWristAboveSh: number
  lKneeLiftH: number
  rKneeLiftH: number
  torsoDeg: number
  inferredCount: number
}

export type ClipSummary = {
  frameCount: number
  durationMs: number
  maxNoseDropH: number
  maxHipDropH: number
  maxHipLiftH: number
  minHipVelYH: number
  minHipShiftH: number
  maxHipShiftH: number
  maxWristSpeedH: number
  maxWristZ: number
  maxBothWristsAboveSh: number
  maxKneeLiftH: number
  maxInferredCount: number
}

const r3 = (n: number) => Math.round(n * 1000) / 1000

/**
 * Extracts a single 16-number height-invariant feature row from a live filtered PlayerFrame.
 */
export function extractFeatureRow(
  pf: PlayerFrame,
  cal: Calibration,
  depthTilt: DepthTiltMetrics,
  inferredCount: number,
  tMs: number,
): PoseFeatureRow {
  const j = pf.j
  const H = Math.max(80, cal.H)
  const standNoseY = cal.F - H

  const hipX = j.lHip.ok && j.rHip.ok ? (j.lHip.x + j.rHip.x) / 2 : cal.neutralHipX
  const hipY = j.lHip.ok && j.rHip.ok ? (j.lHip.y + j.rHip.y) / 2 : cal.neutralHipY
  const shX = j.lShoulder.ok && j.rShoulder.ok ? (j.lShoulder.x + j.rShoulder.x) / 2 : hipX
  const shY = j.lShoulder.ok && j.rShoulder.ok ? (j.lShoulder.y + j.rShoulder.y) / 2 : cal.neutralHipY - cal.limbs.torso

  const noseDropH = j.nose.ok ? (j.nose.y - standNoseY) / H : 0
  const hipDropH = (hipY - cal.neutralHipY) / H
  const hipLiftH = (cal.neutralHipY - hipY) / H
  const hipVelY = pf.vel.lHip && pf.vel.rHip ? (pf.vel.lHip.y + pf.vel.rHip.y) / 2 : 0
  const hipVelYH = hipVelY / H
  const hipShiftH = (hipX - cal.neutralHipX) / H

  const lWristSpeedH = pf.vel.lWrist ? Math.hypot(pf.vel.lWrist.x, pf.vel.lWrist.y) / H : 0
  const rWristSpeedH = pf.vel.rWrist ? Math.hypot(pf.vel.rWrist.x, pf.vel.rWrist.y) / H : 0
  const lWristZ = depthTilt.hasWorld ? depthTilt.forwardReachM : 0
  const rWristZ = depthTilt.hasWorld ? depthTilt.forwardReachM : 0

  const lWristAboveSh = j.lWrist.ok ? (shY - j.lWrist.y) / H : -0.5
  const rWristAboveSh = j.rWrist.ok ? (shY - j.rWrist.y) / H : -0.5

  const neutralKneeY = cal.neutralHipY + cal.limbs.thigh
  const lKneeLiftH = j.lKnee.ok ? Math.max(0, (neutralKneeY - j.lKnee.y) / H) : 0
  const rKneeLiftH = j.rKnee.ok ? Math.max(0, (neutralKneeY - j.rKnee.y) / H) : 0

  const torsoDeg = Math.round((Math.atan2(shX - hipX, Math.max(10, hipY - shY)) * 180) / Math.PI)

  return {
    tMs: Math.round(tMs),
    noseDropH: r3(noseDropH),
    hipDropH: r3(hipDropH),
    hipLiftH: r3(hipLiftH),
    hipVelYH: r3(hipVelYH),
    hipShiftH: r3(hipShiftH),
    lWristSpeedH: r3(lWristSpeedH),
    rWristSpeedH: r3(rWristSpeedH),
    lWristZ: r3(lWristZ),
    rWristZ: r3(rWristZ),
    lWristAboveSh: r3(lWristAboveSh),
    rWristAboveSh: r3(rWristAboveSh),
    lKneeLiftH: r3(lKneeLiftH),
    rKneeLiftH: r3(rKneeLiftH),
    torsoDeg,
    inferredCount,
  }
}

/**
 * Evaluates the current baseline move detector on a feature row so the Rehearsal Lab
 * can show live DETECTED / NOT DETECTED feedback for every rep.
 */
export function evaluateMoveDetector(moveId: RehearsalMoveId, row: PoseFeatureRow): { pct: number; fired: boolean } {
  let pct = 0
  switch (moveId) {
    case 'jump': {
      const liftPct = (row.hipLiftH / 0.055) * 100
      const velBoost = row.hipVelYH < -0.25 ? 1 : 0.85
      pct = Math.max(0, Math.min(100, Math.round(liftPct * velBoost)))
      break
    }
    case 'duck': {
      pct = Math.max(0, Math.min(100, Math.round((row.noseDropH / 0.16) * 100)))
      break
    }
    case 'step-left': {
      pct = Math.max(0, Math.min(100, Math.round((-row.hipShiftH / 0.18) * 100)))
      break
    }
    case 'step-right': {
      pct = Math.max(0, Math.min(100, Math.round((row.hipShiftH / 0.18) * 100)))
      break
    }
    case 'punch': {
      const speedPct = (Math.max(row.lWristSpeedH, row.rWristSpeedH) / 1.35) * 100
      const zPct = (Math.max(row.lWristZ, row.rWristZ) / 0.42) * 100
      pct = Math.max(0, Math.min(100, Math.round(Math.max(speedPct, zPct))))
      break
    }
    case 'kick': {
      const kneePct = (Math.max(row.lKneeLiftH, row.rKneeLiftH) / 0.14) * 100
      pct = Math.max(0, Math.min(100, Math.round(kneePct)))
      break
    }
    case 'block': {
      const bothUp = Math.min(row.lWristAboveSh, row.rWristAboveSh)
      pct = Math.max(0, Math.min(100, Math.round(((bothUp + 0.05) / 0.12) * 100)))
      break
    }
    case 'decoy': {
      // For decoys, check if ANY primary trigger would false-fire
      const j = evaluateMoveDetector('jump', row).pct
      const p = evaluateMoveDetector('punch', row).pct
      const d = evaluateMoveDetector('duck', row).pct
      pct = Math.max(j, p, d)
      break
    }
  }
  return { pct, fired: pct >= 100 }
}

/** Computes aggregate peak/min statistics for a recorded rep clip. */
export function summarizeClip(frames: readonly PoseFeatureRow[]): ClipSummary {
  if (frames.length === 0) {
    return {
      frameCount: 0,
      durationMs: 0,
      maxNoseDropH: 0,
      maxHipDropH: 0,
      maxHipLiftH: 0,
      minHipVelYH: 0,
      minHipShiftH: 0,
      maxHipShiftH: 0,
      maxWristSpeedH: 0,
      maxWristZ: 0,
      maxBothWristsAboveSh: -1,
      maxKneeLiftH: 0,
      maxInferredCount: 0,
    }
  }
  let maxNoseDropH = -Infinity
  let maxHipDropH = -Infinity
  let maxHipLiftH = -Infinity
  let minHipVelYH = Infinity
  let minHipShiftH = Infinity
  let maxHipShiftH = -Infinity
  let maxWristSpeedH = 0
  let maxWristZ = 0
  let maxBothWristsAboveSh = -Infinity
  let maxKneeLiftH = 0
  let maxInferredCount = 0

  for (const f of frames) {
    if (f.noseDropH > maxNoseDropH) maxNoseDropH = f.noseDropH
    if (f.hipDropH > maxHipDropH) maxHipDropH = f.hipDropH
    if (f.hipLiftH > maxHipLiftH) maxHipLiftH = f.hipLiftH
    if (f.hipVelYH < minHipVelYH) minHipVelYH = f.hipVelYH
    if (f.hipShiftH < minHipShiftH) minHipShiftH = f.hipShiftH
    if (f.hipShiftH > maxHipShiftH) maxHipShiftH = f.hipShiftH
    const ws = Math.max(f.lWristSpeedH, f.rWristSpeedH)
    if (ws > maxWristSpeedH) maxWristSpeedH = ws
    const wz = Math.max(f.lWristZ, f.rWristZ)
    if (wz > maxWristZ) maxWristZ = wz
    const bothUp = Math.min(f.lWristAboveSh, f.rWristAboveSh)
    if (bothUp > maxBothWristsAboveSh) maxBothWristsAboveSh = bothUp
    const kl = Math.max(f.lKneeLiftH, f.rKneeLiftH)
    if (kl > maxKneeLiftH) maxKneeLiftH = kl
    if (f.inferredCount > maxInferredCount) maxInferredCount = f.inferredCount
  }

  return {
    frameCount: frames.length,
    durationMs: frames[frames.length - 1].tMs - frames[0].tMs,
    maxNoseDropH: r3(maxNoseDropH),
    maxHipDropH: r3(maxHipDropH),
    maxHipLiftH: r3(maxHipLiftH),
    minHipVelYH: r3(minHipVelYH),
    minHipShiftH: r3(minHipShiftH),
    maxHipShiftH: r3(maxHipShiftH),
    maxWristSpeedH: r3(maxWristSpeedH),
    maxWristZ: r3(maxWristZ),
    maxBothWristsAboveSh: r3(maxBothWristsAboveSh),
    maxKneeLiftH: r3(maxKneeLiftH),
    maxInferredCount,
  }
}
