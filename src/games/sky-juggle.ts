import type { Calibration } from '../core/calibration'
import { fromLocal } from '../core/calibration'
import { clamp, dist } from '../core/geometry'
import { makeRng } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameInput, JointName, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export const JUGGLE_TUNING = {
  durationMs: 45_000,
  spawnEveryMs: { easy: 9000, standard: 7000, expert: 5500 } as Record<Difficulty, number>,
  maxBalls: 6,
  ballRadiusH: 0.06,
  hitRadiusH: { easy: 0.14, standard: 0.11, expert: 0.095 } as Record<Difficulty, number>,
  /** Distinct ball speed profiles (gravity in H/s² and bounce impulse in H/s). */
  tiers: [
    { name: 'slow', color: '#34d399', gravity: 0.52, bounceVy: 0.84 },
    { name: 'medium', color: '#38bdf8', gravity: 0.78, bounceVy: 1.02 },
    { name: 'fast', color: '#ffd84d', gravity: 1.08, bounceVy: 1.2 },
  ] as const,
  bounceCooldownMs: 220,
}

export type JuggleBall = {
  id: string
  tier: 0 | 1 | 2
  u: number
  v: number
  vu: number
  vv: number
  cooldownUntilMs: number
  alive: boolean
}

export type JuggleConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type JuggleEvent =
  | { type: 'bounce'; lane: Lane; ballId: string }
  | { type: 'pop'; lane: Lane; ballId: string }
  | { type: 'spawn'; lane: Lane; ballId: string }
  | { type: 'finish'; result: Result }

export type JuggleLaneState = {
  balls: JuggleBall[]
  totalBounces: number
  ballsLost: number
}

export type JuggleState = {
  config: JuggleConfig
  seed: number
  rngState: number
  timeMs: number
  nextSpawnMs: number
  spawnIndex: number
  lanes: Record<Lane, JuggleLaneState>
  finished: boolean
}

function makeBall(lane: Lane, idx: number, u: number, tier: 0 | 1 | 2): JuggleBall {
  return {
    id: `${lane}-b-${idx}`,
    tier,
    u: lane === 'P1' ? u : -u,
    v: 1.08,
    vu: (idx % 2 === 0 ? 1 : -1) * 0.06,
    vv: 0,
    cooldownUntilMs: -Infinity,
    alive: true,
  }
}

export function validateJugglePractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  const shY = frame.j.lShoulder.ok && frame.j.rShoulder.ok ? (frame.j.lShoulder.y + frame.j.rShoulder.y) / 2 : cal.neutralHipY - cal.limbs.torso
  return (frame.j.lWrist.ok && frame.j.lWrist.y < shY) || (frame.j.rWrist.ok && frame.j.rWrist.y < shY)
}

export const skyJuggleGame: Game<JuggleState, GameInput, JuggleConfig, JuggleEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    return {
      config,
      seed,
      rngState: rng.state(),
      timeMs: 0,
      nextSpawnMs: JUGGLE_TUNING.spawnEveryMs[config.difficulty],
      spawnIndex: 1,
      lanes: {
        P1: { balls: [makeBall('P1', 1, 0, 0)], totalBounces: 0, ballsLost: 0 },
        P2: { balls: [makeBall('P2', 1, 0, 0)], totalBounces: 0, ballsLost: 0 },
      },
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const dtS = dtMs / 1000
    const rng = makeRng(prev.rngState)
    const events: JuggleEvent[] = []
    const diff = prev.config.difficulty
    const durationMs = prev.config.timeLimitMs ?? JUGGLE_TUNING.durationMs
    const lanes: Record<Lane, JuggleLaneState> = {
      P1: { ...prev.lanes.P1, balls: prev.lanes.P1.balls.map((b) => ({ ...b })) },
      P2: { ...prev.lanes.P2, balls: prev.lanes.P2.balls.map((b) => ({ ...b })) },
    }
    let nextSpawnMs = prev.nextSpawnMs
    let spawnIndex = prev.spawnIndex

    // Spawn additional balls at different falling speeds
    if (timeMs >= nextSpawnMs && timeMs + 3000 < durationMs) {
      nextSpawnMs = timeMs + JUGGLE_TUNING.spawnEveryMs[diff]
      spawnIndex += 1
      const tier = ((spawnIndex - 1) % 3) as 0 | 1 | 2
      const u = -0.22 + rng.next() * 0.44
      for (const lane of LANES) {
        if (lanes[lane].balls.length < JUGGLE_TUNING.maxBalls) {
          const b = makeBall(lane, spawnIndex, u, tier)
          lanes[lane].balls.push(b)
          events.push({ type: 'spawn', lane, ballId: b.id })
        }
      }
    }

    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null
    // Head and shoulders excluded — wrists, knees, and ankles only (wrists only in Low Impact)
    const joints: JointName[] = prev.config.lowImpact
      ? ['lWrist', 'rWrist']
      : ['lWrist', 'rWrist', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle']

    for (const lane of LANES) {
      const ls = lanes[lane]
      const cal = prev.config.calibrations[lane]
      const pf = latestFrame?.players[lane] ?? null
      const hitR = JUGGLE_TUNING.hitRadiusH[diff] * cal.H * (prev.config.lowImpact ? 1.25 : 1)

      for (const b of ls.balls) {
        const tier = JUGGLE_TUNING.tiers[b.tier]
        b.vv -= tier.gravity * dtS
        b.u += b.vu * dtS
        b.v += b.vv * dtS

        // Keep ball inside player's lane walls & ceiling
        if (b.u < -0.38) {
          b.u = -0.38
          b.vu = Math.abs(b.vu) * 0.85
        } else if (b.u > 0.38) {
          b.u = 0.38
          b.vu = -Math.abs(b.vu) * 0.85
        }
        if (b.v > 1.15) {
          b.v = 1.15
          b.vv = -Math.abs(b.vv) * 0.5
        }

        // Check bounce against player joints
        if (pf && pf.valid && timeMs >= b.cooldownUntilMs) {
          const bp = fromLocal(cal, b.u, b.v)
          for (const jn of joints) {
            const pt = pf.j[jn]
            if (!pt.ok) continue
            if (dist(pt, bp) <= hitR) {
              b.vv = tier.bounceVy
              b.vu = clamp((bp.x - pt.x) / (cal.H * 0.45), -0.32, 0.32)
              b.cooldownUntilMs = timeMs + JUGGLE_TUNING.bounceCooldownMs
              ls.totalBounces += 1
              events.push({ type: 'bounce', lane, ballId: b.id })
              break
            }
          }
        }

        // Floor pop
        if (b.v <= 0.04) {
          b.alive = false
          ls.ballsLost += 1
          events.push({ type: 'pop', lane, ballId: b.id })
        }
      }
      ls.balls = ls.balls.filter((b) => b.alive)
    }

    const timeUp = timeMs >= durationMs
    let result: Result | undefined
    if (timeUp) {
      const a1 = lanes.P1.balls.length
      const a2 = lanes.P2.balls.length
      let winner: Result['winner'] = 'draw'
      let reason = ''
      if (a1 > a2) {
        winner = 'P1'
        reason = `P1 kept more balls in the air (${a1}–${a2}).`
      } else if (a2 > a1) {
        winner = 'P2'
        reason = `P2 kept more balls in the air (${a2}–${a1}).`
      } else if (lanes.P1.totalBounces > lanes.P2.totalBounces) {
        winner = 'P1'
        reason = `Both kept ${a1} balls up — P1 had more bounces (${lanes.P1.totalBounces}–${lanes.P2.totalBounces}).`
      } else if (lanes.P2.totalBounces > lanes.P1.totalBounces) {
        winner = 'P2'
        reason = `Both kept ${a1} balls up — P2 had more bounces (${lanes.P2.totalBounces}–${lanes.P1.totalBounces}).`
      } else {
        winner = 'draw'
        reason = `Tied with ${a1} balls in the air and ${lanes.P1.totalBounces} bounces each.`
      }
      result = {
        winner,
        reason,
        scores: { P1: a1, P2: a2 },
        stats: {
          P1: { ballsAlive: a1, totalBounces: lanes.P1.totalBounces },
          P2: { ballsAlive: a2, totalBounces: lanes.P2.totalBounces },
        },
      }
      events.push({ type: 'finish', result })
    }

    return {
      state: { ...prev, rngState: rng.state(), timeMs, nextSpawnMs, spawnIndex, lanes, finished: timeUp },
      events,
      result,
    }
  },
}
