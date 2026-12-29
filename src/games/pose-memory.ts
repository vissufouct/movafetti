import type { Calibration } from '../core/calibration'
import { NEUTRAL } from '../core/body'
import { makeRng, shuffle } from '../core/rng'
import { AR_POSE_OPTS, ARM_IDS, describe, SEGMENT_IDS, similarity, type Descriptor } from '../core/similarity'
import type { Difficulty, FrameInput, Game, GameInput, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export const MEMORY_TUNING = {
  totalRounds: 3,
  posesPerCard: 6,
  memorizeMs: { easy: 8000, standard: 6000, expert: 4500 } as Record<Difficulty, number>,
  recallMs: 18_000,
  feedbackMs: 1800,
  threshold: { easy: 65, standard: 72, expert: 80 } as Record<Difficulty, number>,
  holdMs: 450,
  pointsPerPose: 100,
}

export type MemoryPose = { id: string; name: string; desc: Descriptor }

/** Round 1 (Simple arm poses) -> Round 2 (Asymmetric arms+torso) -> Round 3 (Full-body complex). */
export const MEMORY_TIERS: readonly (readonly MemoryPose[])[] = [
  // Round 1: Simple symmetric & clear upper-body poses
  [
    { id: 'r1-t', name: 'T-Pose', desc: { ...NEUTRAL, lUpperArm: 180, lForearm: 180, rUpperArm: 0, rForearm: 0 } },
    { id: 'r1-v', name: 'High V', desc: { ...NEUTRAL, lUpperArm: 125, lForearm: 125, rUpperArm: 55, rForearm: 55 } },
    { id: 'r1-hips', name: 'Hips', desc: { ...NEUTRAL, lUpperArm: 220, lForearm: 320, rUpperArm: 320, rForearm: 220 } },
    { id: 'r1-goal', name: 'Goalpost', desc: { ...NEUTRAL, lUpperArm: 180, lForearm: 90, rUpperArm: 0, rForearm: 90 } },
    { id: 'r1-left', name: 'Left Up', desc: { ...NEUTRAL, lUpperArm: 100, lForearm: 90 } },
    { id: 'r1-right', name: 'Right Up', desc: { ...NEUTRAL, rUpperArm: 80, rForearm: 90 } },
  ],
  // Round 2: Asymmetric arm & torso combinations
  [
    { id: 'r2-diag-l', name: 'Diag Left', desc: { ...NEUTRAL, lUpperArm: 135, lForearm: 135, rUpperArm: 315, rForearm: 315 } },
    { id: 'r2-diag-r', name: 'Diag Right', desc: { ...NEUTRAL, lUpperArm: 225, lForearm: 225, rUpperArm: 45, rForearm: 45 } },
    { id: 'r2-flex', name: 'Flex', desc: { ...NEUTRAL, lUpperArm: 170, lForearm: 75, rUpperArm: 10, rForearm: 105 } },
    { id: 'r2-reach-l', name: 'Reach Left', desc: { ...NEUTRAL, torso: 102, lUpperArm: 165, lForearm: 165, rUpperArm: 155, rForearm: 160 } },
    { id: 'r2-reach-r', name: 'Reach Right', desc: { ...NEUTRAL, torso: 78, lUpperArm: 25, lForearm: 20, rUpperArm: 15, rForearm: 15 } },
    { id: 'r2-arch', name: 'Arch', desc: { ...NEUTRAL, lUpperArm: 115, lForearm: 50, rUpperArm: 65, rForearm: 130 } },
  ],
  // Round 3: Full-body complex poses (Low Impact grades arms+torso)
  [
    { id: 'r3-star', name: 'Big Star', desc: { torso: 90, lUpperArm: 140, lForearm: 140, rUpperArm: 40, rForearm: 40, lThigh: 245, lShin: 245, rThigh: 295, rShin: 295 } },
    { id: 'r3-squat', name: 'Power Squat', desc: { torso: 90, lUpperArm: 190, lForearm: 170, rUpperArm: 350, rForearm: 10, lThigh: 225, lShin: 280, rThigh: 315, rShin: 260 } },
    { id: 'r3-lunge-l', name: 'Left Lunge', desc: { torso: 95, lUpperArm: 180, lForearm: 180, rUpperArm: 0, rForearm: 0, lThigh: 215, lShin: 270, rThigh: 310, rShin: 300 } },
    { id: 'r3-lunge-r', name: 'Right Lunge', desc: { torso: 85, lUpperArm: 180, lForearm: 180, rUpperArm: 0, rForearm: 0, lThigh: 230, lShin: 240, rThigh: 325, rShin: 270 } },
    { id: 'r3-crane-l', name: 'Crane Left', desc: { torso: 90, lUpperArm: 155, lForearm: 155, rUpperArm: 25, rForearm: 25, lThigh: 210, lShin: 270, rThigh: 272, rShin: 270 } },
    { id: 'r3-crane-r', name: 'Crane Right', desc: { torso: 90, lUpperArm: 155, lForearm: 155, rUpperArm: 25, rForearm: 25, lThigh: 268, lShin: 270, rThigh: 330, rShin: 270 } },
  ],
]

export type MemoryPhase = 'memorize' | 'recall' | 'feedback'

export type MemoryConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type MemoryEvent =
  | { type: 'round-start'; round: number }
  | { type: 'recall-start'; round: number }
  | { type: 'pose-recalled'; lane: Lane; slot: number; name: string }
  | { type: 'finish'; result: Result }

export type MemoryLaneState = {
  score: number
  recalledTotal: number
  /** Boolean array of length 6 for the current round's card slots. */
  matched: boolean[]
  /** Hold timer (ms) per slot to confirm deliberate match. */
  holdMs: number[]
  lastMatchedName: string | null
  lastMatchedAtMs: number
}

export type MemoryState = {
  config: MemoryConfig
  seed: number
  rngState: number
  round: number
  phase: MemoryPhase
  phaseStartMs: number
  timeMs: number
  card: MemoryPose[]
  lanes: Record<Lane, MemoryLaneState>
  finished: boolean
}

const freshLane = (): MemoryLaneState => ({
  score: 0,
  recalledTotal: 0,
  matched: Array<boolean>(MEMORY_TUNING.posesPerCard).fill(false),
  holdMs: Array<number>(MEMORY_TUNING.posesPerCard).fill(0),
  lastMatchedName: null,
  lastMatchedAtMs: -Infinity,
})

function buildCard(round: number, rng: ReturnType<typeof makeRng>): MemoryPose[] {
  const tier = MEMORY_TIERS[Math.min(round, MEMORY_TIERS.length - 1)]
  return shuffle(tier, rng).slice(0, MEMORY_TUNING.posesPerCard)
}

export function validateMemoryPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  const d = describe(frame.hold, 0.03 * cal.H).desc
  const s = similarity(MEMORY_TIERS[0][1].desc, d, { ...AR_POSE_OPTS, segments: ['torso', ...ARM_IDS], minLimbs: 3 })
  return s.valid && (s.score ?? 0) >= 65
}

export const poseMemoryGame: Game<MemoryState, GameInput, MemoryConfig, MemoryEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    const card = buildCard(0, rng)
    return {
      config,
      seed,
      rngState: rng.state(),
      round: 0,
      phase: 'memorize',
      phaseStartMs: 0,
      timeMs: 0,
      card,
      lanes: { P1: freshLane(), P2: freshLane() },
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const rng = makeRng(prev.rngState)
    const events: MemoryEvent[] = []
    const diff = prev.config.difficulty
    const lanes: Record<Lane, MemoryLaneState> = {
      P1: { ...prev.lanes.P1, matched: [...prev.lanes.P1.matched], holdMs: [...prev.lanes.P1.holdMs] },
      P2: { ...prev.lanes.P2, matched: [...prev.lanes.P2.matched], holdMs: [...prev.lanes.P2.holdMs] },
    }

    const finishMatch = (): { state: MemoryState; events: MemoryEvent[]; result: Result } => {
      let winner: Result['winner'] = 'draw'
      let reason = ''
      if (lanes.P1.recalledTotal > lanes.P2.recalledTotal) {
        winner = 'P1'
        reason = `P1 recalled more poses (${lanes.P1.recalledTotal}–${lanes.P2.recalledTotal} out of 18).`
      } else if (lanes.P2.recalledTotal > lanes.P1.recalledTotal) {
        winner = 'P2'
        reason = `P2 recalled more poses (${lanes.P2.recalledTotal}–${lanes.P1.recalledTotal} out of 18).`
      } else {
        winner = 'draw'
        reason = `Tied at ${lanes.P1.recalledTotal} poses recalled each.`
      }
      const result: Result = {
        winner,
        reason,
        scores: { P1: lanes.P1.score, P2: lanes.P2.score },
        stats: {
          P1: { posesRecalled: lanes.P1.recalledTotal },
          P2: { posesRecalled: lanes.P2.recalledTotal },
        },
      }
      events.push({ type: 'finish', result })
      return { state: { ...prev, rngState: rng.state(), timeMs, lanes, finished: true }, events, result }
    }

    if (prev.config.timeLimitMs !== undefined && timeMs >= prev.config.timeLimitMs) {
      return finishMatch()
    }

    if (prev.phase === 'memorize') {
      if (timeMs - prev.phaseStartMs >= MEMORY_TUNING.memorizeMs[diff]) {
        events.push({ type: 'recall-start', round: prev.round })
        return { state: { ...prev, rngState: rng.state(), phase: 'recall', phaseStartMs: timeMs, timeMs, lanes }, events }
      }
      return { state: { ...prev, timeMs, lanes }, events }
    }

    if (prev.phase === 'recall') {
      const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null
      const threshold = MEMORY_TUNING.threshold[diff]
      const useUpperOnly = prev.config.lowImpact || prev.round < 2
      const segments = useUpperOnly ? (['torso', ...ARM_IDS] as const) : SEGMENT_IDS
      const minLimbs = useUpperOnly ? 3 : 7

      for (const lane of LANES) {
        const ls = lanes[lane]
        const pf = latestFrame?.players[lane] ?? null
        const cal = prev.config.calibrations[lane]
        if (pf && pf.valid) {
          const desc = describe(pf.hold, 0.03 * cal.H).desc
          // Pick the best unmatched pose slot currently being matched
          let bestIdx = -1
          let bestScore = -1
          for (let i = 0; i < prev.card.length; i++) {
            if (ls.matched[i]) continue
            const sim = similarity(prev.card[i].desc, desc, {
              ...AR_POSE_OPTS,
              segments,
              minLimbs: Math.min(minLimbs, AR_POSE_OPTS.minLimbs),
            })
            if (sim.valid && sim.score !== null && sim.score >= threshold && sim.score > bestScore) {
              bestScore = sim.score
              bestIdx = i
            }
          }
          for (let i = 0; i < prev.card.length; i++) {
            if (ls.matched[i]) continue
            if (i === bestIdx) {
              ls.holdMs[i] += dtMs
              if (ls.holdMs[i] >= MEMORY_TUNING.holdMs) {
                ls.matched[i] = true
                ls.recalledTotal += 1
                ls.score += MEMORY_TUNING.pointsPerPose
                ls.lastMatchedName = prev.card[i].name
                ls.lastMatchedAtMs = timeMs
                events.push({ type: 'pose-recalled', lane, slot: i, name: prev.card[i].name })
              }
            } else {
              ls.holdMs[i] = Math.max(0, ls.holdMs[i] - dtMs * 2)
            }
          }
        }
      }

      const allFound = LANES.every((l) => lanes[l].matched.every(Boolean))
      if (allFound || timeMs - prev.phaseStartMs >= MEMORY_TUNING.recallMs) {
        return { state: { ...prev, rngState: rng.state(), phase: 'feedback', phaseStartMs: timeMs, timeMs, lanes }, events }
      }
      return { state: { ...prev, rngState: rng.state(), timeMs, lanes }, events }
    }

    // Feedback phase
    if (timeMs - prev.phaseStartMs >= MEMORY_TUNING.feedbackMs) {
      const nextRound = prev.round + 1
      if (nextRound >= MEMORY_TUNING.totalRounds) {
        return finishMatch()
      }
      const nextCard = buildCard(nextRound, rng)
      for (const lane of LANES) {
        lanes[lane].matched = Array<boolean>(MEMORY_TUNING.posesPerCard).fill(false)
        lanes[lane].holdMs = Array<number>(MEMORY_TUNING.posesPerCard).fill(0)
      }
      events.push({ type: 'round-start', round: nextRound })
      return {
        state: {
          ...prev,
          rngState: rng.state(),
          round: nextRound,
          phase: 'memorize',
          phaseStartMs: timeMs,
          timeMs,
          card: nextCard,
          lanes,
        },
        events,
      }
    }

    return { state: { ...prev, timeMs, lanes }, events }
  },
}
