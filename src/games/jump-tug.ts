import type { Calibration } from '../core/calibration'
import { clamp, mid } from '../core/geometry'
import type { Difficulty, FrameInput, Game, GameInput, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export const TUG_TUNING = {
  durationMs: 30_000,
  /** Proportional jump lift (fraction of each player's own calibrated height H — fair for short & tall players). */
  jumpLiftV: 0.06,
  jumpLandV: 0.03,
  hipLiftH: 0.06,
  debounceMs: 160,
  basePull: { easy: 10, standard: 9, expert: 8 } as Record<Difficulty, number>,
  hypeWindowMs: 650,
  maxHypeMult: 1.5,
}

export type TugConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type TugEvent =
  | { type: 'jump'; lane: Lane; pull: number; flag: number }
  | { type: 'finish'; result: Result }

export type TugLaneState = {
  jumps: number
  airborne: boolean
  lastJumpMs: number
  hypeStreak: number
  /** Low Impact alternating arm-pump tracker. */
  armsHigh: boolean
  /** Adaptive standing hip/ankle baseline so stepping closer/farther or player height never gives an advantage. */
  baseHipY: number | null
  baseAnkleY: number | null
}

export type TugState = {
  config: TugConfig
  timeMs: number
  /** Flag position on top rope in [-100, +100]. Positive = pushed into P2's field (good for P1). */
  flag: number
  lanes: Record<Lane, TugLaneState>
  finished: boolean
}

const freshLane = (): TugLaneState => ({
  jumps: 0,
  airborne: false,
  lastJumpMs: -Infinity,
  hypeStreak: 0,
  armsHigh: false,
  baseHipY: null,
  baseAnkleY: null,
})

function isJumpUp(pf: PlayerFrame, cal: Calibration, lowImpact: boolean, ls?: TugLaneState): boolean {
  const j = pf.j
  if (lowImpact) {
    if (!j.lShoulder.ok || !j.rShoulder.ok || !j.lWrist.ok || !j.rWrist.ok) return false
    const shY = (j.lShoulder.y + j.rShoulder.y) / 2
    return j.lWrist.y < shY - 0.05 * cal.H || j.rWrist.y < shY - 0.05 * cal.H
  }
  const refAnkleY = ls?.baseAnkleY ?? cal.F
  if (j.lAnkle.ok && j.rAnkle.ok) {
    const lLift = (refAnkleY - j.lAnkle.y) / cal.H
    const rLift = (refAnkleY - j.rAnkle.y) / cal.H
    if (lLift >= TUG_TUNING.jumpLiftV && rLift >= TUG_TUNING.jumpLiftV) return true
  }
  const refHipY = ls?.baseHipY ?? cal.neutralHipY
  if (j.lHip.ok && j.rHip.ok) {
    const hipLift = (refHipY - mid(j.lHip, j.rHip).y) / cal.H
    if (hipLift >= TUG_TUNING.hipLiftH) return true
  }
  return false
}

function isLanded(pf: PlayerFrame, cal: Calibration, lowImpact: boolean, ls?: TugLaneState): boolean {
  const j = pf.j
  if (lowImpact) {
    if (!j.lShoulder.ok || !j.rShoulder.ok || !j.lWrist.ok || !j.rWrist.ok) return false
    const shY = (j.lShoulder.y + j.rShoulder.y) / 2
    return j.lWrist.y > shY && j.rWrist.y > shY
  }
  const refAnkleY = ls?.baseAnkleY ?? cal.F
  if (j.lAnkle.ok && j.rAnkle.ok) {
    const lLift = (refAnkleY - j.lAnkle.y) / cal.H
    const rLift = (refAnkleY - j.rAnkle.y) / cal.H
    if (lLift <= TUG_TUNING.jumpLandV && rLift <= TUG_TUNING.jumpLandV) return true
  }
  const refHipY = ls?.baseHipY ?? cal.neutralHipY
  if (j.lHip.ok && j.rHip.ok) {
    const hipLift = (refHipY - mid(j.lHip, j.rHip).y) / cal.H
    if (hipLift <= 0.03) return true
  }
  return false
}

export function validateTugPractice(frame: PlayerFrame | null, cal: Calibration, lowImpact: boolean): boolean {
  if (!frame || !frame.valid) return false
  return isJumpUp(frame, cal, lowImpact)
}

export const jumpTugGame: Game<TugState, GameInput, TugConfig, TugEvent> = {
  start(config, _seed) {
    return {
      config,
      timeMs: 0,
      flag: 0,
      lanes: { P1: freshLane(), P2: freshLane() },
      finished: false,
    }
  },

  tick(prev, input, timeMs, _dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const events: TugEvent[] = []
    const durationMs = prev.config.timeLimitMs ?? TUG_TUNING.durationMs
    const basePull = TUG_TUNING.basePull[prev.config.difficulty]
    const lanes: Record<Lane, TugLaneState> = {
      P1: { ...prev.lanes.P1 },
      P2: { ...prev.lanes.P2 },
    }
    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null
    let deltaFlag = 0

    for (const lane of LANES) {
      const ls = lanes[lane]
      const pf = latestFrame?.players[lane] ?? null
      const cal = prev.config.calibrations[lane]
      if (!pf || !pf.valid) continue

      const up = isJumpUp(pf, cal, prev.config.lowImpact, ls)
      const down = isLanded(pf, cal, prev.config.lowImpact, ls)

      // Gently adapt standing baseline when grounded so moving closer/farther never skews jump height
      if (!ls.airborne && down && !up) {
        if (pf.j.lHip.ok && pf.j.rHip.ok) {
          const hy = mid(pf.j.lHip, pf.j.rHip).y
          ls.baseHipY = ls.baseHipY === null ? hy : ls.baseHipY * 0.96 + hy * 0.04
        }
        if (pf.j.lAnkle.ok && pf.j.rAnkle.ok) {
          const ay = (pf.j.lAnkle.y + pf.j.rAnkle.y) / 2
          ls.baseAnkleY = ls.baseAnkleY === null ? ay : ls.baseAnkleY * 0.96 + ay * 0.04
        }
      }

      if (!ls.airborne && up && timeMs - ls.lastJumpMs >= TUG_TUNING.debounceMs) {
        ls.airborne = true
        ls.jumps += 1
        ls.hypeStreak = timeMs - ls.lastJumpMs <= TUG_TUNING.hypeWindowMs ? Math.min(5, ls.hypeStreak + 1) : 0
        ls.lastJumpMs = timeMs
        const mult = Math.min(TUG_TUNING.maxHypeMult, 1 + ls.hypeStreak * 0.1)
        const pull = basePull * mult
        deltaFlag += lane === 'P1' ? pull : -pull
        events.push({ type: 'jump', lane, pull, flag: clamp(prev.flag + deltaFlag, -100, 100) })
      } else if (ls.airborne && down) {
        ls.airborne = false
      }
    }

    const flag = clamp(prev.flag + deltaFlag, -100, 100)
    const p1Win = flag >= 100
    const p2Win = flag <= -100
    const timeUp = timeMs >= durationMs

    let result: Result | undefined
    let finished = false
    if (p1Win || p2Win || timeUp) {
      finished = true
      let winner: Result['winner'] = 'draw'
      let reason = ''
      if (p1Win) {
        winner = 'P1'
        reason = 'P1 pushed the flag all the way across P2’s side!'
      } else if (p2Win) {
        winner = 'P2'
        reason = 'P2 pushed the flag all the way across P1’s side!'
      } else if (flag > 0) {
        winner = 'P1'
        reason = `Time up — flag finished on P2’s side (+${Math.round(flag)})!`
      } else if (flag < 0) {
        winner = 'P2'
        reason = `Time up — flag finished on P1’s side (+${Math.round(-flag)})!`
      } else {
        winner = 'draw'
        reason = 'Time up — flag finished dead centre at 0.'
      }
      result = {
        winner,
        reason,
        scores: { P1: Math.round(Math.max(0, flag)), P2: Math.round(Math.max(0, -flag)) },
        stats: {
          P1: { jumps: lanes.P1.jumps },
          P2: { jumps: lanes.P2.jumps },
        },
      }
      events.push({ type: 'finish', result })
    }

    return { state: { ...prev, timeMs, flag, lanes, finished }, events, result }
  },
}
