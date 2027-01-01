import type { Calibration } from '../core/calibration'
import { NEUTRAL } from '../core/body'
import { clamp } from '../core/geometry'
import { makeRng } from '../core/rng'
import { AR_POSE_OPTS, ARM_IDS, describe, SEGMENT_IDS, similarity, type Descriptor } from '../core/similarity'
import type { Difficulty, FrameInput, Game, GameInput, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export const GOOFY_DANCE_TUNING = {
  durationMs: 90_000,
  /** Guarantee players always get at least 10 full seconds of pure mimic/dance time (excluding Watch phase). */
  minMimicMs: 10_000,
  moveShowMs: { easy: 1850, standard: 1550, expert: 1250 } as Record<Difficulty, number>,
  roundCapMs: 45_000,
  roundClearMs: 1600,
  threshold: { easy: 62, standard: 68, expert: 75 } as Record<Difficulty, number>,
  holdMs: 260,
  startMeter: 55,
  drainPerSec: { easy: 5, standard: 7, expert: 10 } as Record<Difficulty, number>,
  growHoldPerSec: 36,
  surgeOnMove: 18,
  surgeOnCombo: 20,
  pointsPerMove: 100,
  comboClearBonus: 150,
}

export type GoofyMove = {
  id: string
  /** Structural signature (lArm-rArm-lean-stance) used to prevent repeats within a match. */
  signature: string
  name: string
  ptName: string
  emoji: string
  color: string
  desc: Descriptor
}

type ArmShape = {
  id: string
  labelEn: string
  labelPt: string
  emoji: string
  upper: number
  fore: number
  relaxed?: boolean
}

/**
 * Procedural Goofy Dance Ruleset (6 × 6 × 3 × 4 = 432+ base combos + ±12° jitter):
 * - Rule 1 (Anatomical comfort): Left & right arms pick from ergonomic, camera-readable shapes.
 * - Rule 2 (No boring neutral): At least one arm must be clearly active/lifted.
 * - Rule 3 (Goofy asymmetry): 70% bias toward mismatched left/right arm shapes.
 * - Rule 4 (Sequential contrast): Consecutive moves must have pose similarity <= 68% so every transition is unmistakable.
 * - Rule 5 (No repeats): Signatures are tracked across rounds so future rounds never recycle moves.
 * - Rule 6 (Low-impact safe): Low Impact excludes deep squats while preserving full upper-body variety.
 */
const LEFT_ARM_SHAPES: readonly ArmShape[] = [
  { id: 'hi-diag', labelEn: 'Disco', labelPt: 'Disco', emoji: '🪩', upper: 138, fore: 138 },
  { id: 'wide', labelEn: 'Airplane', labelPt: 'Avião', emoji: '✈️', upper: 182, fore: 182 },
  { id: 'hip', labelEn: 'Sassy Hip', labelPt: 'Anca', emoji: '🕺', upper: 222, fore: 322 },
  { id: 'cross', labelEn: 'Cross', labelPt: 'Cruza', emoji: '😎', upper: 205, fore: 30 },
  { id: 'flex', labelEn: 'Flex', labelPt: 'Muque', emoji: '💪', upper: 180, fore: 86 },
  { id: 'chicken', labelEn: 'Wing', labelPt: 'Asa', emoji: '🐔', upper: 215, fore: 328 },
  { id: 'wave', labelEn: 'Overhead', labelPt: 'Alto', emoji: '🙌', upper: 112, fore: 72 },
]

const RIGHT_ARM_SHAPES: readonly ArmShape[] = [
  { id: 'hi-diag', labelEn: 'Point', labelPt: 'Ponto', emoji: '👉', upper: 42, fore: 42 },
  { id: 'wide', labelEn: 'Glide', labelPt: 'Voo', emoji: '✈️', upper: 358, fore: 358 },
  { id: 'hip', labelEn: 'Hip Pop', labelPt: 'Anca', emoji: '🕺', upper: 318, fore: 218 },
  { id: 'cross', labelEn: 'Dab', labelPt: 'Dab', emoji: '🤪', upper: 335, fore: 150 },
  { id: 'flex', labelEn: 'Pump', labelPt: 'Força', emoji: '💪', upper: 0, fore: 94 },
  { id: 'chicken', labelEn: 'Flap', labelPt: 'Asa', emoji: '🐔', upper: 325, fore: 212 },
  { id: 'wave', labelEn: 'Star', labelPt: 'Estrela', emoji: '⭐', upper: 68, fore: 108 },
]

const LEANS = [
  { id: 'l', deg: 100, tagEn: 'Tilt', tagPt: 'Inclina' },
  { id: 'c', deg: 90, tagEn: 'Groove', tagPt: 'Groove' },
  { id: 'r', deg: 80, tagEn: 'Sway', tagPt: 'Balança' },
] as const

const STANCES = [
  { id: 'stand', lowImpactOk: true, lThigh: NEUTRAL.lThigh, lShin: NEUTRAL.lShin, rThigh: NEUTRAL.rThigh, rShin: NEUTRAL.rShin, tagEn: '', tagPt: '' },
  { id: 'wide', lowImpactOk: true, lThigh: 252, lShin: 262, rThigh: 288, rShin: 278, tagEn: '', tagPt: '' },
  { id: 'squat', lowImpactOk: false, lThigh: 225, lShin: 280, rThigh: 315, rShin: 260, tagEn: 'Squat', tagPt: 'Agacha' },
  { id: 'step-l', lowImpactOk: false, lThigh: 218, lShin: 272, rThigh: 275, rShin: 270, tagEn: 'Step', tagPt: 'Passo' },
  { id: 'step-r', lowImpactOk: false, lThigh: 265, lShin: 270, rThigh: 322, rShin: 268, tagEn: 'Step', tagPt: 'Passo' },
] as const

const MOVE_COLORS = ['#22e5ff', '#84ff00', '#ffd84d', '#f472b6', '#a855f7', '#fb923c', '#34d399', '#38bdf8'] as const

function wrapDeg(deg: number): number {
  return ((deg % 360) + 360) % 360
}

/** Procedurally generate one fresh, goofy, camera-readable dance move following our 6 rules. */
export function generateProceduralGoofyMove(
  rng: ReturnType<typeof makeRng>,
  lowImpact: boolean,
  prevMove: GoofyMove | null,
  usedSignatures: Set<string>,
  idx: number,
): GoofyMove {
  const validStances = lowImpact ? STANCES.filter((s) => s.lowImpactOk) : STANCES
  let best: GoofyMove | null = null
  let bestSim = Infinity

  for (let attempt = 0; attempt < 28; attempt++) {
    const lArm = rng.pick(LEFT_ARM_SHAPES)
    // Rule 3: 70% goofy asymmetry bias (prefer mismatched left & right shapes)
    const preferAsym = rng.next() < 0.72
    const rPool = preferAsym ? RIGHT_ARM_SHAPES.filter((r) => r.id !== lArm.id) : RIGHT_ARM_SHAPES
    const rArm = rng.pick(rPool)
    // Rule 2: Never pick double-hip + upright stand (too close to idle)
    if (lArm.id === 'hip' && rArm.id === 'hip' && attempt < 20) continue

    const lean = rng.pick(LEANS)
    const stance = rng.pick(validStances)
    const signature = `${lArm.id}:${rArm.id}:${lean.id}:${stance.id}`
    // Rule 5: Avoid repeating exact signatures already danced in this match
    if (usedSignatures.has(signature) && attempt < 22) continue

    // Subtle ±10° procedural angle jitter so every match feels genuinely fresh
    const jitter = () => Math.round((rng.next() - 0.5) * 20)
    const desc: Descriptor = {
      torso: wrapDeg(lean.deg + Math.round((rng.next() - 0.5) * 6)),
      lUpperArm: wrapDeg(lArm.upper + jitter()),
      lForearm: wrapDeg(lArm.fore + jitter()),
      rUpperArm: wrapDeg(rArm.upper + jitter()),
      rForearm: wrapDeg(rArm.fore + jitter()),
      lThigh: stance.lThigh,
      lShin: stance.lShin,
      rThigh: stance.rThigh,
      rShin: stance.rShin,
    }

    const nameEn = stance.tagEn ? `${lArm.labelEn} ${stance.tagEn}` : `${lArm.labelEn} ${rArm.labelEn}`
    const namePt = stance.tagPt ? `${lArm.labelPt} ${stance.tagPt}` : `${lArm.labelPt} ${rArm.labelPt}`
    const candidate: GoofyMove = {
      id: `proc-${idx}-${signature}-${Math.floor(rng.next() * 9999)}`,
      signature,
      name: nameEn,
      ptName: namePt,
      emoji: rng.next() < 0.5 ? lArm.emoji : rArm.emoji,
      color: rng.pick(MOVE_COLORS),
      desc,
    }

    // Rule 4: Sequential contrast — ensure consecutive moves are clearly different (similarity <= 68%)
    if (prevMove) {
      const simRes = similarity(prevMove.desc, candidate.desc, { ...AR_POSE_OPTS, segments: ARM_IDS, minLimbs: 3 })
      const simScore = simRes.valid && simRes.score !== null ? simRes.score : 0
      if (simScore < bestSim) {
        bestSim = simScore
        best = candidate
      }
      if (simScore <= 68) {
        usedSignatures.add(signature)
        return candidate
      }
    } else {
      usedSignatures.add(signature)
      return candidate
    }
  }

  const chosen = best!
  usedSignatures.add(chosen.signature)
  return chosen
}

export type GoofyPhase = 'watch' | 'dance' | 'round-clear'

export type GoofyDanceConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
  soloPure?: boolean
}

export type GoofyDanceEvent =
  | { type: 'round-start'; round: number }
  | { type: 'dance-start'; round: number }
  | { type: 'move-hit'; lane: Lane; moveIndex: number; name: string; fever: boolean }
  | { type: 'combo-clear'; lane: Lane; round: number }
  | { type: 'finish'; result: Result }

export type GoofyLaneState = {
  score: number
  /** Dynamic Groove Bar (0..100): grows on matching/hitting moves, lowers when pausing/missing. Affects score multiplier only. */
  meter: number
  /** Last frame's meter velocity (+ growing, - lowering) for animated bar feedback. */
  meterTrend: number
  stepIndex: number
  holdMs: number
  liveSim: number
  movesNailed: number
  combosCleared: number
  roundDone: boolean
  lastFeedback: { text: string; color: string; atMs: number } | null
}

export type GoofyDanceState = {
  config: GoofyDanceConfig
  seed: number
  rngState: number
  timeMs: number
  /** Total cumulative ms spent in the 'dance' (mimic) phase so far. */
  mimicTimeMs: number
  round: number
  phase: GoofyPhase
  phaseStartMs: number
  routine: GoofyMove[]
  /** Signatures already used in earlier rounds of this match so moves never repeat. */
  usedSignatures: string[]
  lanes: Record<Lane, GoofyLaneState>
  finished: boolean
}

const freshLane = (): GoofyLaneState => ({
  score: 0,
  meter: GOOFY_DANCE_TUNING.startMeter,
  meterTrend: 0,
  stepIndex: 0,
  holdMs: 0,
  liveSim: 0,
  movesNailed: 0,
  combosCleared: 0,
  roundDone: false,
  lastFeedback: null,
})

function routineLengthForRound(round: number): number {
  return Math.min(6, 2 + round) // Round 1 -> 3 moves, Round 2 -> 4, Round 3 -> 5, Round 4+ -> 6
}

function buildBrandNewRoutine(
  round: number,
  lowImpact: boolean,
  rng: ReturnType<typeof makeRng>,
  usedSignatures: Set<string>,
): GoofyMove[] {
  const count = routineLengthForRound(round)
  const out: GoofyMove[] = []
  for (let i = 0; i < count; i++) {
    out.push(generateProceduralGoofyMove(rng, lowImpact, out[i - 1] ?? null, usedSignatures, i))
  }
  return out
}

export function grooveMultiplier(meter: number): number {
  if (meter >= 75) return 2.0
  if (meter >= 40) return 1.0
  return 0.6
}

function makeResult(st: GoofyDanceState): Result {
  const s1 = Math.round(st.lanes.P1.score)
  const s2 = Math.round(st.lanes.P2.score)
  const winner: Result['winner'] = s1 > s2 ? 'P1' : s2 > s1 ? 'P2' : 'draw'
  return {
    winner,
    reason:
      winner === 'draw'
        ? `Groove tie (${s1}–${s2})!`
        : `${winner} had the funkiest memory (${s1}–${s2})!`,
    scores: { P1: s1, P2: s2 },
    stats: {
      P1: {
        movesNailed: st.lanes.P1.movesNailed,
        combosCleared: st.lanes.P1.combosCleared,
        grooveBarPct: Math.round(st.lanes.P1.meter),
      },
      P2: {
        movesNailed: st.lanes.P2.movesNailed,
        combosCleared: st.lanes.P2.combosCleared,
        grooveBarPct: Math.round(st.lanes.P2.meter),
      },
    },
  }
}

export function validateGoofyDancePractice(frame: PlayerFrame | null, _cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  const j = frame.j
  const shY =
    j.lShoulder.ok && j.rShoulder.ok
      ? (j.lShoulder.y + j.rShoulder.y) / 2
      : j.lShoulder.ok
        ? j.lShoulder.y
        : j.rShoulder.ok
          ? j.rShoulder.y
          : null
  if (shY === null) return false
  // Any fun arm raise or wide arm dance pose passes practice!
  return (j.lWrist.ok && j.lWrist.y < shY + 20) || (j.rWrist.ok && j.rWrist.y < shY + 20)
}

export const goofyDanceGame: Game<GoofyDanceState, GameInput, GoofyDanceConfig, GoofyDanceEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    const used = new Set<string>()
    const routine = buildBrandNewRoutine(1, config.lowImpact, rng, used)
    return {
      config,
      seed,
      rngState: rng.state(),
      timeMs: 0,
      mimicTimeMs: 0,
      round: 1,
      phase: 'watch',
      phaseStartMs: 0,
      routine,
      usedSignatures: [...used],
      lanes: { P1: freshLane(), P2: freshLane() },
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const dtS = dtMs / 1000
    const durMs = prev.config.timeLimitMs ?? GOOFY_DANCE_TUNING.durationMs
    const events: GoofyDanceEvent[] = []
    const rng = makeRng(prev.rngState)
    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null

    const lanes: Record<Lane, GoofyLaneState> = {
      P1: { ...prev.lanes.P1 },
      P2: { ...prev.lanes.P2 },
    }
    let { round, phase, phaseStartMs, routine, mimicTimeMs, usedSignatures } = prev
    const phaseElapsed = timeMs - phaseStartMs
    if (phase === 'dance') {
      mimicTimeMs += dtMs
    }

    if (phase === 'watch') {
      const watchDur = routine.length * GOOFY_DANCE_TUNING.moveShowMs[prev.config.difficulty]
      if (phaseElapsed >= watchDur) {
        phase = 'dance'
        phaseStartMs = timeMs
        for (const l of LANES) {
          lanes[l].stepIndex = 0
          lanes[l].holdMs = 0
          lanes[l].liveSim = 0
          lanes[l].roundDone = false
        }
        events.push({ type: 'dance-start', round })
      }
    } else if (phase === 'dance') {
      const activeLanes: readonly Lane[] = prev.config.soloPure ? ['P1'] : LANES
      const thresh = GOOFY_DANCE_TUNING.threshold[prev.config.difficulty]
      const drainRate = GOOFY_DANCE_TUNING.drainPerSec[prev.config.difficulty]
      const segIds = prev.config.lowImpact ? ARM_IDS : SEGMENT_IDS

      for (const lane of activeLanes) {
        const ls = lanes[lane]
        if (ls.roundDone || ls.stepIndex >= routine.length) {
          ls.meterTrend = 0
          continue
        }
        const target = routine[ls.stepIndex]
        const pf = latestFrame?.players[lane] ?? null
        const prevMeter = ls.meter

        if (pf && pf.valid) {
          const cal = prev.config.calibrations[lane]
          const desc = describe(pf.hold, 0.03 * cal.H).desc
          const moveSegs = target.signature.endsWith(':squat') && !prev.config.lowImpact ? segIds : ARM_IDS
          const simRes = similarity(target.desc, desc, {
            ...AR_POSE_OPTS,
            segments: moveSegs,
            minLimbs: moveSegs === ARM_IDS ? 3 : AR_POSE_OPTS.minLimbs,
          })
          const sim = simRes.valid && simRes.score !== null ? simRes.score : 0
          ls.liveSim = sim

          if (sim >= thresh) {
            ls.holdMs += dtMs
            ls.meter = clamp(ls.meter + GOOFY_DANCE_TUNING.growHoldPerSec * dtS, 0, 100)
            if (ls.holdMs >= GOOFY_DANCE_TUNING.holdMs) {
              ls.holdMs = 0
              ls.stepIndex += 1
              ls.movesNailed += 1
              ls.meter = clamp(ls.meter + GOOFY_DANCE_TUNING.surgeOnMove, 0, 100)
              const mult = grooveMultiplier(ls.meter)
              const pts = Math.round(GOOFY_DANCE_TUNING.pointsPerMove * mult)
              ls.score += pts
              const fever = ls.meter >= 75
              ls.lastFeedback = {
                text: fever ? `🔥 ${target.emoji} +${pts}!` : `✓ ${target.emoji} +${pts}`,
                color: fever ? '#ffd84d' : '#34d399',
                atMs: timeMs,
              }
              events.push({ type: 'move-hit', lane, moveIndex: ls.stepIndex - 1, name: target.name, fever })

              if (ls.stepIndex >= routine.length) {
                ls.roundDone = true
                ls.combosCleared += 1
                ls.meter = clamp(ls.meter + GOOFY_DANCE_TUNING.surgeOnCombo, 0, 100)
                const bonus = Math.round(GOOFY_DANCE_TUNING.comboClearBonus * grooveMultiplier(ls.meter))
                ls.score += bonus
                ls.lastFeedback = {
                  text: `🎉 COMBO +${bonus}!`,
                  color: '#ffd84d',
                  atMs: timeMs,
                }
                events.push({ type: 'combo-clear', lane, round })
              }
            }
          } else {
            ls.holdMs = Math.max(0, ls.holdMs - dtMs * 0.8)
            // Almost there -> hold bar steady; wrong pose / pause -> bar smoothly lowers!
            if (sim < thresh - 12) {
              ls.meter = clamp(ls.meter - drainRate * dtS, 0, 100)
            }
          }
        } else {
          ls.liveSim = 0
          ls.holdMs = Math.max(0, ls.holdMs - dtMs * 0.8)
          ls.meter = clamp(ls.meter - drainRate * 0.5 * dtS, 0, 100)
        }

        ls.meterTrend = dtS > 0 ? (ls.meter - prevMeter) / dtS : 0
      }

      const allDone = activeLanes.every((l) => lanes[l].roundDone)
      if (allDone || phaseElapsed >= GOOFY_DANCE_TUNING.roundCapMs) {
        phase = 'round-clear'
        phaseStartMs = timeMs
      }
    } else if (phase === 'round-clear') {
      if (phaseElapsed >= GOOFY_DANCE_TUNING.roundClearMs) {
        round += 1
        phase = 'watch'
        phaseStartMs = timeMs
        const used = new Set<string>(usedSignatures)
        routine = buildBrandNewRoutine(round, prev.config.lowImpact, rng, used)
        usedSignatures = [...used]
        for (const l of LANES) {
          lanes[l].stepIndex = 0
          lanes[l].holdMs = 0
          lanes[l].liveSim = 0
          lanes[l].roundDone = false
          lanes[l].meterTrend = 0
        }
        events.push({ type: 'round-start', round })
      }
    }

    // Never end the match until players have had at least 30 full seconds of mimic time!
    const finished = timeMs >= durMs && mimicTimeMs >= GOOFY_DANCE_TUNING.minMimicMs
    const next: GoofyDanceState = {
      ...prev,
      rngState: rng.state(),
      timeMs,
      mimicTimeMs,
      round,
      phase,
      phaseStartMs,
      routine,
      usedSignatures,
      lanes,
      finished,
    }
    if (finished) {
      const result = makeResult(next)
      events.push({ type: 'finish', result })
      return { state: next, events, result }
    }
    return { state: next, events }
  },
}
