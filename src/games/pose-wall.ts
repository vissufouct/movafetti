import type { Calibration } from '../core/calibration'
import { NEUTRAL } from '../core/body'
import { roundHalfUp } from '../core/geometry'
import { makeRng, shuffle } from '../core/rng'
import { AR_POSE_OPTS, describe, reflect, similarity, type Descriptor, type SegmentId } from '../core/similarity'
import type { Difficulty, FrameInput, Game, GameInput, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export const POSE_WALL_TUNING = {
  totalWalls: 8,
  lives: 3,
  approachMs: { easy: 5000, standard: 4000, expert: 3000 } as Record<Difficulty, number>,
  threshold: { easy: 65, standard: 75, expert: 85 } as Record<Difficulty, number>,
  holdMs: 500,
  feedbackMs: 1000,
  minCoverage: 0.8,
  finalSampleMaxAgeMs: 100,
}

export type WallPoseDef = {
  id: string
  name: string
  desc: Descriptor
  critical: readonly SegmentId[]
  asymmetric?: boolean
  lowImpactDesc?: Descriptor
  lowImpactName?: string
}

/** Eight authored skeletons (PRD §4 G1), with critical joints and Low Impact variants. */
export const WALL_POSES: readonly WallPoseDef[] = [
  {
    id: 'star',
    name: 'Star',
    desc: {
      torso: 90,
      lUpperArm: 140, lForearm: 140,
      rUpperArm: 40, rForearm: 40,
      lThigh: 245, lShin: 245,
      rThigh: 295, rShin: 295,
    },
    critical: ['lUpperArm', 'rUpperArm', 'lThigh', 'rThigh'],
    lowImpactName: 'Standing Star',
    lowImpactDesc: {
      ...NEUTRAL,
      lUpperArm: 145, lForearm: 135,
      rUpperArm: 35, rForearm: 45,
    },
  },
  {
    id: 'overhead-v',
    name: 'Overhead V',
    desc: {
      ...NEUTRAL,
      lUpperArm: 125, lForearm: 125,
      rUpperArm: 55, rForearm: 55,
    },
    critical: ['lUpperArm', 'lForearm', 'rUpperArm', 'rForearm'],
  },
  {
    id: 'hands-hips',
    name: 'Hands on Hips',
    desc: {
      ...NEUTRAL,
      lUpperArm: 220, lForearm: 320,
      rUpperArm: 320, rForearm: 220,
    },
    critical: ['lUpperArm', 'lForearm', 'rUpperArm', 'rForearm'],
  },
  {
    id: 'shallow-squat',
    name: 'Shallow Squat',
    desc: {
      torso: 90,
      lUpperArm: 190, lForearm: 170,
      rUpperArm: 350, rForearm: 10,
      lThigh: 225, lShin: 280,
      rThigh: 315, rShin: 260,
    },
    critical: ['lThigh', 'rThigh', 'lUpperArm', 'rUpperArm'],
    lowImpactName: 'Wide Arms',
    lowImpactDesc: {
      ...NEUTRAL,
      lUpperArm: 180, lForearm: 180,
      rUpperArm: 0, rForearm: 0,
    },
  },
  {
    id: 'left-reach',
    name: 'Left Reach',
    desc: {
      ...NEUTRAL,
      lUpperArm: 165, lForearm: 165,
      rUpperArm: 155, rForearm: 160,
    },
    critical: ['lUpperArm', 'lForearm', 'rUpperArm'],
    asymmetric: true,
  },
  {
    id: 'right-reach',
    name: 'Right Reach',
    desc: {
      ...NEUTRAL,
      lUpperArm: 25, lForearm: 20,
      rUpperArm: 15, rForearm: 15,
    },
    critical: ['rUpperArm', 'rForearm', 'lUpperArm'],
    asymmetric: true,
  },
  {
    id: 'left-lunge',
    name: 'Left Lunge',
    desc: {
      torso: 95,
      lUpperArm: 180, lForearm: 180,
      rUpperArm: 0, rForearm: 0,
      lThigh: 215, lShin: 270,
      rThigh: 310, rShin: 300,
    },
    critical: ['lThigh', 'rThigh', 'lUpperArm', 'rUpperArm'],
    asymmetric: true,
    lowImpactName: 'Left Bent Reach',
    lowImpactDesc: {
      ...NEUTRAL,
      lUpperArm: 165, lForearm: 100,
      rUpperArm: 20, rForearm: 80,
    },
  },
  {
    id: 'right-lunge',
    name: 'Right Lunge',
    desc: {
      torso: 85,
      lUpperArm: 180, lForearm: 180,
      rUpperArm: 0, rForearm: 0,
      lThigh: 230, lShin: 240,
      rThigh: 325, rShin: 270,
    },
    critical: ['lThigh', 'rThigh', 'lUpperArm', 'rUpperArm'],
    asymmetric: true,
    lowImpactName: 'Right Bent Reach',
    lowImpactDesc: {
      ...NEUTRAL,
      lUpperArm: 160, lForearm: 100,
      rUpperArm: 15, rForearm: 80,
    },
  },
]

export type PoseWallConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
  soloPure?: boolean
}

export type PoseWallEvent =
  | { type: 'wall-start'; wallIndex: number; poseId: string; name: string }
  | { type: 'wall-pass'; lane: Lane; wallIndex: number; points: number }
  | { type: 'wall-fail'; lane: Lane; wallIndex: number; livesLeft: number; weakest: SegmentId | null }
  | { type: 'finish'; result: Result }

export type WallLaneState = {
  score: number
  lives: number
  wallsPassed: number
  bestPose: number
  /** Live unrounded similarity on the latest reliable sample. */
  liveSim: number | null
  weakest: SegmentId | null
  /** Accumulation during the 500 ms hold window. */
  holdWeightedSum: number
  holdReliableMs: number
  lastReliableT: number
  lastReliableSim: number | null
  lastOutcome: { passed: boolean; points: number; weakest: SegmentId | null } | null
}

export type PoseWallState = {
  config: PoseWallConfig
  seed: number
  order: WallPoseDef[]
  wallIndex: number
  phase: 'approach' | 'feedback'
  phaseStartMs: number
  timeMs: number
  /** Whether P2 uses the reflected version of an asymmetric pose. */
  p2Reflected: boolean
  lanes: Record<Lane, WallLaneState>
  /** Pre-wall snapshot for fair cue replay on tracking loss (A15). */
  preWallSnapshot: Record<Lane, { score: number; lives: number; wallsPassed: number; bestPose: number }>
  finished: boolean
}

export function targetForLane(state: PoseWallState, lane: Lane): { desc: Descriptor; name: string; critical: readonly SegmentId[]; reflected: boolean } {
  const def = state.order[Math.min(state.wallIndex, state.order.length - 1)]
  const useLow = state.config.lowImpact && Boolean(def.lowImpactDesc)
  const base = useLow ? def.lowImpactDesc! : def.desc
  const name = useLow && def.lowImpactName ? def.lowImpactName : def.name
  const isRef = lane === 'P2' && state.p2Reflected && Boolean(def.asymmetric)
  return {
    desc: isRef ? reflect(base) : base,
    name,
    critical: useLow ? ['lUpperArm', 'rUpperArm'] : def.critical,
    reflected: isRef,
  }
}

/** Pure pass/fail evaluator for a completed wall hold (PRD §4 G1 & A06). */
export function evaluateWallHold(
  holdWeightedSum: number,
  holdReliableMs: number,
  lastReliableT: number,
  lastReliableSim: number | null,
  impactMs: number,
  threshold: number,
): { passed: boolean; mean: number; points: number; adequateCoverage: boolean } {
  const coverage = holdReliableMs / POSE_WALL_TUNING.holdMs
  const adequateCoverage = coverage >= POSE_WALL_TUNING.minCoverage
  if (!adequateCoverage || holdReliableMs <= 0 || lastReliableSim === null) {
    return { passed: false, mean: 0, points: 0, adequateCoverage }
  }
  const mean = holdWeightedSum / holdReliableMs
  const finalFresh = impactMs - lastReliableT <= POSE_WALL_TUNING.finalSampleMaxAgeMs
  // Compare BEFORE rounding (A06: 74.9 fails, 75.0 passes on Standard).
  const passed = mean >= threshold && finalFresh && lastReliableSim >= threshold
  return { passed, mean, points: passed ? roundHalfUp(mean) : 0, adequateCoverage }
}

export function replayCurrentWall(state: PoseWallState, nowMs: number): PoseWallState {
  const lanes: Record<Lane, WallLaneState> = {
    P1: {
      ...state.lanes.P1,
      ...state.preWallSnapshot.P1,
      holdWeightedSum: 0,
      holdReliableMs: 0,
      lastReliableT: -Infinity,
      lastReliableSim: null,
      lastOutcome: null,
    },
    P2: {
      ...state.lanes.P2,
      ...state.preWallSnapshot.P2,
      holdWeightedSum: 0,
      holdReliableMs: 0,
      lastReliableT: -Infinity,
      lastReliableSim: null,
      lastOutcome: null,
    },
  }
  return { ...state, phase: 'approach', phaseStartMs: nowMs, lanes }
}

export function validatePoseWallPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  const d = describe(frame.hold, 0.03 * cal.H).desc
  const res = similarity(WALL_POSES[0].desc, d, { ...AR_POSE_OPTS, critical: ['lUpperArm', 'rUpperArm'] })
  return res.valid && (res.score ?? 0) >= 65
}

const freshLane = (): WallLaneState => ({
  score: 0,
  lives: POSE_WALL_TUNING.lives,
  wallsPassed: 0,
  bestPose: 0,
  liveSim: null,
  weakest: null,
  holdWeightedSum: 0,
  holdReliableMs: 0,
  lastReliableT: -Infinity,
  lastReliableSim: null,
  lastOutcome: null,
})

function snapshotOf(lanes: Record<Lane, WallLaneState>) {
  return {
    P1: { score: lanes.P1.score, lives: lanes.P1.lives, wallsPassed: lanes.P1.wallsPassed, bestPose: lanes.P1.bestPose },
    P2: { score: lanes.P2.score, lives: lanes.P2.lives, wallsPassed: lanes.P2.wallsPassed, bestPose: lanes.P2.bestPose },
  }
}

export const poseWallGame: Game<PoseWallState, GameInput, PoseWallConfig, PoseWallEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    const order = shuffle(WALL_POSES, rng)
    const lanes: Record<Lane, WallLaneState> = { P1: freshLane(), P2: freshLane() }
    return {
      config,
      seed,
      order,
      wallIndex: 0,
      phase: 'approach',
      phaseStartMs: 0,
      timeMs: 0,
      p2Reflected: false,
      lanes,
      preWallSnapshot: snapshotOf(lanes),
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const events: PoseWallEvent[] = []
    const approachMs = POSE_WALL_TUNING.approachMs[prev.config.difficulty]
    const threshold = POSE_WALL_TUNING.threshold[prev.config.difficulty]
    const impactMs = prev.phaseStartMs + approachMs
    const holdStartMs = impactMs - POSE_WALL_TUNING.holdMs

    const lanes: Record<Lane, WallLaneState> = {
      P1: { ...prev.lanes.P1 },
      P2: { ...prev.lanes.P2 },
    }
    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null

    if (prev.timeMs === 0 && prev.wallIndex === 0 && prev.phase === 'approach') {
      const def = prev.order[0]
      events.push({ type: 'wall-start', wallIndex: 0, poseId: def.id, name: def.name })
    }

    if (prev.phase === 'approach') {
      // Evaluate live similarity for preview and hold accumulation
      for (const lane of LANES) {
        const ls = lanes[lane]
        const cal = prev.config.calibrations[lane]
        const target = targetForLane(prev, lane)
        const pf = latestFrame?.players[lane] ?? null
        if (pf && pf.valid) {
          const desc = describe(pf.hold, 0.03 * cal.H).desc
          const sim = similarity(target.desc, desc, { ...AR_POSE_OPTS, critical: target.critical })
          if (sim.score !== null) ls.liveSim = sim.score
          if (sim.weakest !== null) ls.weakest = sim.weakest
          if (sim.valid && sim.score !== null) {
            ls.lastReliableT = timeMs
            ls.lastReliableSim = sim.score
            if (timeMs >= holdStartMs && timeMs <= impactMs) {
              ls.holdWeightedSum += sim.score * dtMs
              ls.holdReliableMs += dtMs
            }
          }
        } else if (
          latestFrame === null &&
          timeMs >= holdStartMs &&
          timeMs <= impactMs &&
          ls.lastReliableSim !== null &&
          timeMs - ls.lastReliableT <= POSE_WALL_TUNING.finalSampleMaxAgeMs
        ) {
          // Engine ticks at 60 Hz while webcams/simulators deliver pose frames at 15–30 Hz.
          // Carry forward the most recent fresh sample between camera frames without advancing lastReliableT.
          ls.holdWeightedSum += ls.lastReliableSim * dtMs
          ls.holdReliableMs += dtMs
        }
      }

      if (timeMs >= impactMs) {
        // Settle both lanes simultaneously before checking end state
        for (const lane of LANES) {
          const ls = lanes[lane]
          const evalRes = evaluateWallHold(
            ls.holdWeightedSum,
            ls.holdReliableMs,
            ls.lastReliableT,
            ls.lastReliableSim,
            impactMs,
            threshold,
          )
          if (evalRes.passed) {
            ls.score += evalRes.points
            ls.wallsPassed += 1
            ls.bestPose = Math.max(ls.bestPose, evalRes.points)
            ls.lastOutcome = { passed: true, points: evalRes.points, weakest: null }
            events.push({ type: 'wall-pass', lane, wallIndex: prev.wallIndex, points: evalRes.points })
          } else {
            ls.lives = Math.max(0, ls.lives - 1)
            ls.lastOutcome = { passed: false, points: 0, weakest: ls.weakest }
            events.push({ type: 'wall-fail', lane, wallIndex: prev.wallIndex, livesLeft: ls.lives, weakest: ls.weakest })
          }
        }

        return {
          state: { ...prev, phase: 'feedback', phaseStartMs: timeMs, timeMs, lanes },
          events,
        }
      }

      return { state: { ...prev, timeMs, lanes }, events }
    }

    // Feedback phase (1 s)
    if (timeMs >= prev.phaseStartMs + POSE_WALL_TUNING.feedbackMs) {
      const p1Dead = lanes.P1.lives <= 0
      const p2Dead = prev.config.soloPure ? false : lanes.P2.lives <= 0
      const timeUp = prev.config.timeLimitMs !== undefined && timeMs >= prev.config.timeLimitMs
      const lastWall = prev.wallIndex + 1 >= prev.order.length

      if (p1Dead || p2Dead || lastWall || timeUp) {
        let winner: Result['winner'] = 'draw'
        let reason = ''
        if (p1Dead && !p2Dead) {
          winner = 'P2'
          reason = 'P2 survived as the sole survivor.'
        } else if (p2Dead && !p1Dead) {
          winner = 'P1'
          reason = 'P1 survived as the sole survivor.'
        } else {
          if (lanes.P1.score > lanes.P2.score) {
            winner = 'P1'
            reason = `P1 won on points (${lanes.P1.score}–${lanes.P2.score}).`
          } else if (lanes.P2.score > lanes.P1.score) {
            winner = 'P2'
            reason = `P2 won on points (${lanes.P2.score}–${lanes.P1.score}).`
          } else if (lanes.P1.lives > lanes.P2.lives) {
            winner = 'P1'
            reason = `Points tied (${lanes.P1.score}); P1 won on remaining lives.`
          } else if (lanes.P2.lives > lanes.P1.lives) {
            winner = 'P2'
            reason = `Points tied (${lanes.P2.score}); P2 won on remaining lives.`
          } else {
            winner = 'draw'
            reason = `Tied on points (${lanes.P1.score}) and lives.`
          }
        }
        const result: Result = {
          winner,
          reason,
          scores: { P1: lanes.P1.score, P2: lanes.P2.score },
          stats: {
            P1: { bestPose: lanes.P1.bestPose, wallsPassed: lanes.P1.wallsPassed },
            P2: { bestPose: lanes.P2.bestPose, wallsPassed: lanes.P2.wallsPassed },
          },
        }
        events.push({ type: 'finish', result })
        return { state: { ...prev, timeMs, lanes, finished: true }, events, result }
      }

      // Advance to next wall
      const nextWall = prev.wallIndex + 1
      for (const lane of LANES) {
        lanes[lane].holdWeightedSum = 0
        lanes[lane].holdReliableMs = 0
        lanes[lane].lastReliableT = -Infinity
        lanes[lane].lastReliableSim = null
        lanes[lane].lastOutcome = null
      }
      const def = prev.order[nextWall]
      events.push({ type: 'wall-start', wallIndex: nextWall, poseId: def.id, name: def.name })
      return {
        state: {
          ...prev,
          wallIndex: nextWall,
          phase: 'approach',
          phaseStartMs: timeMs,
          timeMs,
          lanes,
          preWallSnapshot: snapshotOf(lanes),
        },
        events,
      }
    }

    return { state: { ...prev, timeMs, lanes }, events }
  },
}
