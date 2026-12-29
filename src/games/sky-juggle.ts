import type { Calibration } from '../core/calibration'
import { fromLocal } from '../core/calibration'
import { clamp, dist } from '../core/geometry'
import { makeRng } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameInput, JointName, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export const JUGGLE_TUNING = {
  durationMs: 45_000,
  spawnEveryMs: { easy: 4800, standard: 3400, expert: 2500 } as Record<Difficulty, number>,
  maxBalls: 10,
  ballRadiusH: 0.068,
  hitRadiusH: { easy: 0.15, standard: 0.12, expert: 0.10 } as Record<Difficulty, number>,
  /** Distinct balloon size & weight profiles: big floaty, medium classic, and small lively balloons. */
  tiers: [
    { name: 'floaty', color: '#34d399', sizeScale: 1.34, gravity: 0.24, maxFall: 0.24, bounceVy: 0.74 },
    { name: 'medium', color: '#38bdf8', sizeScale: 1.0, gravity: 0.34, maxFall: 0.32, bounceVy: 0.86 },
    { name: 'lively', color: '#f472b6', sizeScale: 0.74, gravity: 0.46, maxFall: 0.40, bounceVy: 0.98 },
  ] as const,
  /** Air drag coefficients (s^-1): strong vertical drag for apex hover, slightly gentler horizontal drag so angled taps visibly arc. */
  airDragX: 1.25,
  airDragY: 1.9,
  bounceCooldownMs: 220,
}

export type JuggleBall = {
  id: string
  tier: 0 | 1 | 2
  u: number
  v: number
  vu: number
  vv: number
  wobblePhase: number
  lastTapMs: number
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
    v: 1.05,
    vu: (idx % 2 === 0 ? 1 : -1) * 0.05,
    vv: 0,
    wobblePhase: idx * 1.9 + (lane === 'P1' ? 0 : 0.8),
    lastTapMs: -Infinity,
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
        const dragX = Math.exp(-JUGGLE_TUNING.airDragX * dtS)
        const dragY = Math.exp(-JUGGLE_TUNING.airDragY * dtS)
        // Balloon physics: gentle downward drift capped at soft terminal velocity, anisotropic air drag, subtle sway
        b.vv = Math.max(-tier.maxFall, (b.vv - tier.gravity * dtS) * (b.vv > 0 ? dragY : 1))
        const swayAccel = Math.sin(timeMs * 0.0026 + b.wobblePhase) * 0.16
        b.vu = (b.vu + swayAccel * dtS) * dragX
        b.u += b.vu * dtS
        b.v += b.vv * dtS

        // Keep balloon softly cushioned inside player's lane walls & ceiling
        if (b.u < -0.38) {
          b.u = -0.38
          b.vu = Math.abs(b.vu) * 0.65
        } else if (b.u > 0.38) {
          b.u = 0.38
          b.vu = -Math.abs(b.vu) * 0.65
        }
        if (b.v > 1.12) {
          b.v = 1.12
          b.vv = -Math.abs(b.vv) * 0.35
        }

        // Check buoyant tap against player joints (contact angle + joint type shape the upward balloon arc)
        if (pf && pf.valid && timeMs >= b.cooldownUntilMs) {
          const bp = fromLocal(cal, b.u, b.v)
          const bHitR = hitR * (0.75 + 0.25 * tier.sizeScale)
          for (const jn of joints) {
            const pt = pf.j[jn]
            if (!pt.ok) continue
            const d = dist(pt, bp)
            if (d <= bHitR) {
              // Contact normal from joint -> balloon center (upward in screen coords is negative Y)
              const nx = d > 1 ? (bp.x - pt.x) / d : 0
              const isLowerLimb = jn === 'lKnee' || jn === 'rKnee' || jn === 'lAnkle' || jn === 'rAnkle'
              // Center hits underneath pop higher; glancing side hits arc wider sideways
              const centerFactor = 1 - Math.min(0.65, Math.abs(nx) * 0.55)
              const limbBoost = isLowerLimb ? 1.14 : 1.0
              const jitter = (rng.next() - 0.5) * 0.14
              b.vv = tier.bounceVy * (0.82 + 0.32 * centerFactor) * limbBoost
              const lateralKick = nx * (isLowerLimb ? 0.72 : 0.92) + jitter
              b.vu = clamp(b.vu * 0.25 + lateralKick, -0.95, 0.95)
              b.wobblePhase += 0.9 + Math.abs(nx) * 1.1
              b.lastTapMs = timeMs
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
        reason = `P1 kept more balloons in the air (${a1}–${a2}).`
      } else if (a2 > a1) {
        winner = 'P2'
        reason = `P2 kept more balloons in the air (${a2}–${a1}).`
      } else if (lanes.P1.totalBounces > lanes.P2.totalBounces) {
        winner = 'P1'
        reason = `Both kept ${a1} balloons up — P1 had more taps (${lanes.P1.totalBounces}–${lanes.P2.totalBounces}).`
      } else if (lanes.P2.totalBounces > lanes.P1.totalBounces) {
        winner = 'P2'
        reason = `Both kept ${a1} balloons up — P2 had more taps (${lanes.P2.totalBounces}–${lanes.P1.totalBounces}).`
      } else {
        winner = 'draw'
        reason = `Tied with ${a1} balloons in the air and ${lanes.P1.totalBounces} taps each.`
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
