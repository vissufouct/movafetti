import type { Calibration } from '../core/calibration'
import { toLocal } from '../core/calibration'
import { mid } from '../core/geometry'
import { makeRng } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameInput, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export const LAVA_TUNING = {
  totalRounds: 8,
  winScore: 5,
  readyPauseMs: 900,
  warnMs: { easy: 1200, standard: 850, expert: 600 } as Record<Difficulty, number>,
  eruptMs: 1800,
  feedbackMs: 1100,
  /** Three equal floor zones (Left, Center, Right) in local u units of calibrated height H. */
  floorZones: [-0.28, 0, 0.28] as readonly [number, number, number],
  /** Lava circle horizontal radius sized to 1/3 of the player's floor. */
  radiusH: 0.15,
  /** Margin outside circle to count as safely escaped. */
  escapeMarginH: 0.03,
  /** In standard mode, jumping high enough while moving clear also counts. */
  jumpClearV: 0.1,
}

export type LavaPhase = 'wait' | 'warn' | 'erupt' | 'feedback'

export type LavaConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type LavaEvent =
  | { type: 'warn'; round: number }
  | { type: 'erupt'; round: number }
  | { type: 'escape'; lane: Lane; round: number; reactionMs: number; first: boolean }
  | { type: 'round-result'; round: number; winner: Lane | 'both' | 'none' }
  | { type: 'finish'; result: Result }

export type LavaLaneState = {
  score: number
  escapes: number
  bestReactionMs: number | null
  /** Active random floor zone index (0 = Left, 1 = Center, 2 = Right). */
  circleZone: 0 | 1 | 2
  /** Circle centre in local u units corresponding to `circleZone`. */
  circleU: number
  escapedAtMs: number | null
  scorched: boolean
}

export type LavaState = {
  config: LavaConfig
  seed: number
  rngState: number
  round: number
  phase: LavaPhase
  phaseStartMs: number
  timeMs: number
  roundWinner: Lane | 'both' | 'none' | null
  lanes: Record<Lane, LavaLaneState>
  finished: boolean
}

const freshLane = (): LavaLaneState => ({
  score: 0,
  escapes: 0,
  bestReactionMs: null,
  circleZone: 1,
  circleU: 0,
  escapedAtMs: null,
  scorched: false,
})

/** True when the player has jumped or stepped cleanly outside their lava circle. */
export function isOutsideLava(
  pf: PlayerFrame | null,
  cal: Calibration,
  circleU: number,
  lowImpact: boolean,
): boolean | null {
  if (!pf || !pf.valid) return null
  const j = pf.j
  const needDist = LAVA_TUNING.radiusH + LAVA_TUNING.escapeMarginH

  // Check both ankles outside the lava circle horizontally
  if (j.lAnkle.ok && j.rAnkle.ok) {
    const lu = toLocal(cal, j.lAnkle).u
    const ru = toLocal(cal, j.rAnkle).u
    const lv = toLocal(cal, j.lAnkle).v
    const rv = toLocal(cal, j.rAnkle).v
    const bothOutsideX = Math.abs(lu - circleU) >= needDist && Math.abs(ru - circleU) >= needDist
    if (bothOutsideX) return true
    if (!lowImpact && lv >= LAVA_TUNING.jumpClearV && rv >= LAVA_TUNING.jumpClearV) return true
  }

  // Fallback: hip midpoint clearly outside the circle
  if (j.lHip.ok && j.rHip.ok) {
    const hu = toLocal(cal, mid(j.lHip, j.rHip)).u
    if (Math.abs(hu - circleU) >= needDist) return true
  }
  return false
}

export function validateLavaPractice(frame: PlayerFrame | null, cal: Calibration, lowImpact: boolean): boolean {
  return isOutsideLava(frame, cal, 0, lowImpact) === true
}

export const lavaCircleGame: Game<LavaState, GameInput, LavaConfig, LavaEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    return {
      config,
      seed,
      rngState: rng.state(),
      round: 0,
      phase: 'wait',
      phaseStartMs: 0,
      timeMs: 0,
      roundWinner: null,
      lanes: { P1: freshLane(), P2: freshLane() },
      finished: false,
    }
  },

  tick(prev, input, timeMs, _dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const rng = makeRng(prev.rngState)
    const events: LavaEvent[] = []
    const warnMs = LAVA_TUNING.warnMs[prev.config.difficulty]
    const lanes: Record<Lane, LavaLaneState> = {
      P1: { ...prev.lanes.P1 },
      P2: { ...prev.lanes.P2 },
    }
    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null

    const finishMatch = (reasonOverride?: string): { state: LavaState; events: LavaEvent[]; result: Result } => {
      let winner: Result['winner'] = 'draw'
      let reason = reasonOverride ?? ''
      if (lanes.P1.score > lanes.P2.score) {
        winner = 'P1'
        reason = reason || `P1 escaped the lava first more often (${lanes.P1.score}–${lanes.P2.score}).`
      } else if (lanes.P2.score > lanes.P1.score) {
        winner = 'P2'
        reason = reason || `P2 escaped the lava first more often (${lanes.P2.score}–${lanes.P1.score}).`
      } else {
        winner = 'draw'
        reason = reason || `Tied at ${lanes.P1.score} points each.`
      }
      const result: Result = {
        winner,
        reason,
        scores: { P1: lanes.P1.score, P2: lanes.P2.score },
        stats: {
          P1: { escapes: lanes.P1.escapes, fastestMs: lanes.P1.bestReactionMs ?? 0 },
          P2: { escapes: lanes.P2.escapes, fastestMs: lanes.P2.bestReactionMs ?? 0 },
        },
      }
      events.push({ type: 'finish', result })
      return { state: { ...prev, rngState: rng.state(), timeMs, lanes, finished: true }, events, result }
    }

    if (prev.config.timeLimitMs !== undefined && timeMs >= prev.config.timeLimitMs) {
      return finishMatch(`Time up — final score ${lanes.P1.score}–${lanes.P2.score}.`)
    }

    if (prev.phase === 'wait') {
      if (timeMs - prev.phaseStartMs >= LAVA_TUNING.readyPauseMs) {
        // Spawn lava circle randomly in one of the 3 floor zones (Left / Center / Right)
        for (const lane of LANES) {
          let zone = rng.int(3) as 0 | 1 | 2
          if (prev.round > 0 && zone === prev.lanes[lane].circleZone) {
            zone = ((zone + 1 + rng.int(2)) % 3) as 0 | 1 | 2
          }
          lanes[lane].circleZone = zone
          lanes[lane].circleU = LAVA_TUNING.floorZones[zone]
          lanes[lane].escapedAtMs = null
          lanes[lane].scorched = false
        }
        events.push({ type: 'warn', round: prev.round })
        return {
          state: { ...prev, rngState: rng.state(), phase: 'warn', phaseStartMs: timeMs, timeMs, roundWinner: null, lanes },
          events,
        }
      }
      return { state: { ...prev, timeMs, lanes }, events }
    }

    // Both 'warn' and 'erupt' let players jump out immediately — first player outside earns the point!
    if (prev.phase === 'warn' || prev.phase === 'erupt') {
      let nextPhase: LavaPhase = prev.phase
      let phaseStartMs = prev.phaseStartMs
      const warnStartMs = prev.phase === 'warn' ? prev.phaseStartMs : prev.phaseStartMs - warnMs

      if (prev.phase === 'warn' && timeMs - prev.phaseStartMs >= warnMs) {
        nextPhase = 'erupt'
        phaseStartMs = timeMs
        events.push({ type: 'erupt', round: prev.round })
      }

      // Check both lanes simultaneously so exact same-tick escapes tie fairly
      const newlyEscaped: Lane[] = []
      for (const lane of LANES) {
        const ls = lanes[lane]
        if (ls.escapedAtMs !== null) continue
        const pf = latestFrame?.players[lane] ?? null
        const out = isOutsideLava(pf, prev.config.calibrations[lane], ls.circleU, prev.config.lowImpact)
        if (out === true) {
          ls.escapedAtMs = timeMs
          ls.escapes += 1
          const reaction = Math.max(0, Math.round(timeMs - warnStartMs))
          ls.bestReactionMs = ls.bestReactionMs === null ? reaction : Math.min(ls.bestReactionMs, reaction)
          newlyEscaped.push(lane)
        }
      }

      let roundWinner = prev.roundWinner
      if (roundWinner === null && newlyEscaped.length > 0) {
        if (newlyEscaped.length === 2) {
          roundWinner = 'both'
          lanes.P1.score += 1
          lanes.P2.score += 1
        } else {
          roundWinner = newlyEscaped[0]
          lanes[roundWinner].score += 1
        }
        for (const l of newlyEscaped) {
          events.push({
            type: 'escape',
            lane: l,
            round: prev.round,
            reactionMs: Math.max(0, Math.round(timeMs - warnStartMs)),
            first: true,
          })
        }
      } else {
        for (const l of newlyEscaped) {
          events.push({
            type: 'escape',
            lane: l,
            round: prev.round,
            reactionMs: Math.max(0, Math.round(timeMs - warnStartMs)),
            first: false,
          })
        }
      }

      const bothEscaped = lanes.P1.escapedAtMs !== null && lanes.P2.escapedAtMs !== null
      const eruptOver = nextPhase === 'erupt' && timeMs - phaseStartMs >= LAVA_TUNING.eruptMs
      if (bothEscaped || eruptOver) {
        for (const lane of LANES) {
          if (lanes[lane].escapedAtMs === null) lanes[lane].scorched = true
        }
        const rw = roundWinner ?? 'none'
        events.push({ type: 'round-result', round: prev.round, winner: rw })
        return {
          state: {
            ...prev,
            rngState: rng.state(),
            phase: 'feedback',
            phaseStartMs: timeMs,
            timeMs,
            roundWinner: rw,
            lanes,
          },
          events,
        }
      }

      return {
        state: { ...prev, rngState: rng.state(), phase: nextPhase, phaseStartMs, timeMs, roundWinner, lanes },
        events,
      }
    }

    // Feedback phase
    if (timeMs - prev.phaseStartMs >= LAVA_TUNING.feedbackMs) {
      const nextRound = prev.round + 1
      const reachedWin = lanes.P1.score >= LAVA_TUNING.winScore || lanes.P2.score >= LAVA_TUNING.winScore
      if (reachedWin || nextRound >= LAVA_TUNING.totalRounds) {
        return finishMatch()
      }
      return {
        state: {
          ...prev,
          rngState: rng.state(),
          round: nextRound,
          phase: 'wait',
          phaseStartMs: timeMs,
          timeMs,
          roundWinner: null,
          lanes,
        },
        events,
      }
    }

    return { state: { ...prev, timeMs, lanes }, events }
  },
}
