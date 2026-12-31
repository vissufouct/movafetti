import type { Calibration } from '../core/calibration'
import { toLocal } from '../core/calibration'
import { clamp, mid } from '../core/geometry'
import { makeRng } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameId, GameInput, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export type DepthRushVariant = 'v3-hover'

export function depthRushVariantOf(_id?: GameId): DepthRushVariant {
  return 'v3-hover'
}

export const DEPTH_RUSH_TUNING = {
  durationMs: 60_000,
  lives: 3,
  /** Depth travel speed (z-units per second, where z = 1.0 horizon -> 0.0 player). */
  baseSpeed: { easy: 0.48, standard: 0.62, expert: 0.78 } as Record<Difficulty, number>,
  maxSpeedBoost: 0.32,
  spawnEveryMs: { easy: 1450, standard: 1120, expert: 860 } as Record<Difficulty, number>,
  /** Small-room friendly lane switch thresholds in calibrated H units. */
  laneSwitchU: 0.13,
  laneHysteresisU: 0.03,
  jumpAnkleV: 0.085,
  jumpHipDeltaV: 0.065,
  crouchNoseV: 0.76,
  jumpDurationMs: 620,
  rampJumpDurationMs: 920,
  invulnMs: 1200,
  boostMs: 2800,
  coinPoints: 15,
  boostPoints: 30,
  rampPoints: 25,
}

export type RushLaneIdx = -1 | 0 | 1
export type RushObstacleKind = 'low-barrier' | 'wide-jump' | 'high-gate' | 'full-pillar' | 'ramp' | 'coin' | 'boost'

export type RushEntity = {
  id: string
  laneIdx: RushLaneIdx
  kind: RushObstacleKind
  /** Depth: 1.0 = far horizon, 0.0 = player plane, < 0 = passed behind player. */
  z: number
  /** Whether already collided / collected. */
  resolved: boolean
}

export type DepthRushConfig = {
  variant: DepthRushVariant
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
  soloPure?: boolean
}

export type DepthRushEvent =
  | { type: 'coin'; lane: Lane; points: number }
  | { type: 'boost'; lane: Lane; points: number }
  | { type: 'ramp'; lane: Lane; points: number }
  | { type: 'hit'; lane: Lane; livesLeft: number }
  | { type: 'finish'; result: Result }

export type DepthRushLaneState = {
  laneIdx: RushLaneIdx
  /** Smoothly interpolated lane position (-1..1) for fluid avatar/hoverboard motion. */
  visualLane: number
  /** Live lean (-1..1) from player torso/hip offset for hoverboard tilt and runner banking. */
  lean: number
  /** Jump state: 0 = grounded, > 0 = airborne height (0..1.35). */
  jumpHeight: number
  jumpStartMs: number
  jumpDurMs: number
  jumpArmed: boolean
  crouching: boolean
  lives: number
  invulnUntilMs: number
  boostUntilMs: number
  lastHitMs: number
  lastPickup: { text: string; color: string; atMs: number } | null
  distanceM: number
  coins: number
  dodges: number
  score: number
  entities: RushEntity[]
}

export type DepthRushState = {
  config: DepthRushConfig
  seed: number
  rngState: number
  timeMs: number
  scrollPhase: number
  nextSpawnMs: number
  spawnCounter: number
  lanes: Record<Lane, DepthRushLaneState>
  finished: boolean
}

const freshLane = (): DepthRushLaneState => ({
  laneIdx: 0,
  visualLane: 0,
  lean: 0,
  jumpHeight: 0,
  jumpStartMs: -Infinity,
  jumpDurMs: DEPTH_RUSH_TUNING.jumpDurationMs,
  jumpArmed: true,
  crouching: false,
  lives: DEPTH_RUSH_TUNING.lives,
  invulnUntilMs: -Infinity,
  boostUntilMs: -Infinity,
  lastHitMs: -Infinity,
  lastPickup: null,
  distanceM: 0,
  coins: 0,
  dodges: 0,
  score: 0,
  entities: [],
})

export function validateDepthRushPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  if (frame.j.lHip.ok && frame.j.rHip.ok) {
    const hipU = toLocal(cal, mid(frame.j.lHip, frame.j.rHip)).u
    if (Math.abs(hipU) >= DEPTH_RUSH_TUNING.laneSwitchU) return true
    if (frame.j.lShoulder.ok && frame.j.rShoulder.ok) {
      const shU = toLocal(cal, mid(frame.j.lShoulder, frame.j.rShoulder)).u
      // Upper-body lean in place (no need to step sideways!)
      if (Math.abs(shU - hipU) >= 0.055) return true
    }
  }
  if (frame.j.nose.ok && toLocal(cal, frame.j.nose).v <= DEPTH_RUSH_TUNING.crouchNoseV) return true
  if (frame.j.lAnkle.ok && frame.j.rAnkle.ok) {
    if (
      toLocal(cal, frame.j.lAnkle).v >= DEPTH_RUSH_TUNING.jumpAnkleV &&
      toLocal(cal, frame.j.rAnkle).v >= DEPTH_RUSH_TUNING.jumpAnkleV
    ) {
      return true
    }
  }
  return false
}

function spawnWave(
  rng: ReturnType<typeof makeRng>,
  variant: DepthRushVariant,
  lowImpact: boolean,
  counter: number,
): Omit<RushEntity, 'id'>[] {
  const out: Omit<RushEntity, 'id'>[] = []
  const lanes: RushLaneIdx[] = [-1, 0, 1]
  // Always keep at least one lane completely clear or jump/duck passable
  const openLane = lanes[rng.int(3)]
  const roll = rng.next()

  if (roll < 0.22) {
    // Golden jump ramp in one lane + floating coins right behind it, hazards in other lanes
    const rampLane = lanes[rng.int(3)]
    out.push({ laneIdx: rampLane, kind: 'ramp', z: 1.0, resolved: false })
    out.push({ laneIdx: rampLane, kind: 'coin', z: 1.09, resolved: false })
    out.push({ laneIdx: rampLane, kind: 'coin', z: 1.18, resolved: false })
    for (const l of lanes) {
      if (l !== rampLane && rng.next() < 0.6) {
        out.push({ laneIdx: l, kind: 'full-pillar', z: 1.0, resolved: false })
      }
    }
    return out
  }

  // Full-track jump hurdle spanning ALL 3 lanes — forces players to jump!
  if (!lowImpact && (counter % 4 === 0 || roll > 0.78)) {
    out.push({ laneIdx: 0, kind: 'wide-jump', z: 1.0, resolved: false })
    const coinLane = lanes[rng.int(3)]
    out.push({ laneIdx: coinLane, kind: 'coin', z: 1.02, resolved: false })
    return out
  }

  for (const l of lanes) {
    if (l === openLane) {
      // Place a trail of 2 coins or an occasional lightning boost in the safe lane
      if (counter % 5 === 0) {
        out.push({ laneIdx: l, kind: 'boost', z: 1.02, resolved: false })
      } else if (rng.next() < 0.85) {
        out.push({ laneIdx: l, kind: 'coin', z: 1.0, resolved: false })
        out.push({ laneIdx: l, kind: 'coin', z: 1.12, resolved: false })
      }
      continue
    }
    const obsRoll = rng.next()
    if (obsRoll < 0.36) {
      out.push({ laneIdx: l, kind: 'full-pillar', z: 1.0, resolved: false })
    } else if (obsRoll < 0.68) {
      out.push({ laneIdx: l, kind: lowImpact ? 'high-gate' : 'low-barrier', z: 1.0, resolved: false })
    } else {
      out.push({ laneIdx: l, kind: 'high-gate', z: 1.0, resolved: false })
    }
  }
  return out
}

export const depthRushGame: Game<DepthRushState, GameInput, DepthRushConfig, DepthRushEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    return {
      config,
      seed,
      rngState: rng.state(),
      timeMs: 0,
      scrollPhase: 0,
      nextSpawnMs: 700,
      spawnCounter: 0,
      lanes: { P1: freshLane(), P2: freshLane() },
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const dtS = dtMs / 1000
    const rng = makeRng(prev.rngState)
    const events: DepthRushEvent[] = []
    const diff = prev.config.difficulty
    const durationMs = prev.config.timeLimitMs ?? DEPTH_RUSH_TUNING.durationMs
    const rampProg = clamp(timeMs / durationMs, 0, 1)
    const baseSpeed = DEPTH_RUSH_TUNING.baseSpeed[diff] + rampProg * DEPTH_RUSH_TUNING.maxSpeedBoost

    const lanes: Record<Lane, DepthRushLaneState> = {
      P1: { ...prev.lanes.P1, entities: prev.lanes.P1.entities.map((e) => ({ ...e })) },
      P2: { ...prev.lanes.P2, entities: prev.lanes.P2.entities.map((e) => ({ ...e })) },
    }
    let nextSpawnMs = prev.nextSpawnMs
    let spawnCounter = prev.spawnCounter

    // Spawn identical fair waves for both lanes
    if (timeMs >= nextSpawnMs && timeMs + 1500 < durationMs) {
      spawnCounter += 1
      const interval = Math.max(580, DEPTH_RUSH_TUNING.spawnEveryMs[diff] * (1 - rampProg * 0.28))
      nextSpawnMs = timeMs + interval
      const wave = spawnWave(rng, prev.config.variant, prev.config.lowImpact, spawnCounter)
      for (const lane of LANES) {
        if (lanes[lane].lives <= 0) continue
        wave.forEach((w, idx) => {
          lanes[lane].entities.push({ ...w, id: `${lane}-r-${spawnCounter}-${idx}` })
        })
      }
    }

    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null

    for (const lane of LANES) {
      const ls = lanes[lane]
      if (ls.lives <= 0) continue
      const cal = prev.config.calibrations[lane]
      const pf = latestFrame?.players[lane] ?? null

      // 1. Update player lane, lean, jump, and crouch from live pose
      if (pf && pf.valid) {
        const j = pf.j
        if (j.lHip.ok && j.rHip.ok) {
          const hipMid = mid(j.lHip, j.rHip)
          const loc = toLocal(cal, hipMid)
          // Pure relative torso lean (shoulders minus hips) across all 3 Depth Rush versions,
          // completely independent of where your feet are standing:
          // lean left -> Left lane (-1), centered/upright -> Center lane (0), lean right -> Right lane (+1).
          const hasShoulders = j.lShoulder.ok && j.rShoulder.ok
          const steerU = hasShoulders ? toLocal(cal, mid(j.lShoulder, j.rShoulder)).u - loc.u : loc.u
          const th = hasShoulders ? 0.042 : DEPTH_RUSH_TUNING.laneSwitchU
          const hyst = hasShoulders ? 0.012 : DEPTH_RUSH_TUNING.laneHysteresisU
          ls.lean = clamp(steerU / (hasShoulders ? 0.09 : 0.24), -1, 1)

          if (steerU <= -(th + (ls.laneIdx === -1 ? -hyst : 0))) {
            ls.laneIdx = -1
          } else if (steerU >= th + (ls.laneIdx === 1 ? -hyst : 0)) {
            ls.laneIdx = 1
          } else if (Math.abs(steerU) <= th - hyst) {
            ls.laneIdx = 0
          }
        }

        // Crouch detection
        ls.crouching = j.nose.ok ? toLocal(cal, j.nose).v <= DEPTH_RUSH_TUNING.crouchNoseV : false

        // Jump trigger (ankles lifted, or hips popped upward, or both hands raised in Low Impact)
        const anklesUp =
          j.lAnkle.ok &&
          j.rAnkle.ok &&
          toLocal(cal, j.lAnkle).v >= DEPTH_RUSH_TUNING.jumpAnkleV &&
          toLocal(cal, j.rAnkle).v >= DEPTH_RUSH_TUNING.jumpAnkleV
        const hipsUp =
          j.lHip.ok &&
          j.rHip.ok &&
          (cal.neutralHipY - (j.lHip.y + j.rHip.y) / 2) / cal.H >= DEPTH_RUSH_TUNING.jumpHipDeltaV
        const handsUpLowImpact =
          prev.config.lowImpact &&
          j.lWrist.ok &&
          j.rWrist.ok &&
          toLocal(cal, j.lWrist).v >= 0.96 &&
          toLocal(cal, j.rWrist).v >= 0.96

        const wantJump = prev.config.lowImpact ? handsUpLowImpact : anklesUp || hipsUp
        if (!wantJump) ls.jumpArmed = true
        if (wantJump && ls.jumpArmed && ls.jumpHeight <= 0.02) {
          ls.jumpArmed = false
          ls.jumpStartMs = timeMs
          ls.jumpDurMs = DEPTH_RUSH_TUNING.jumpDurationMs
        }
      }

      // Smooth visual lane glide
      ls.visualLane += (ls.laneIdx - ls.visualLane) * Math.min(1, dtS * 14)

      // Update parabolic jump height (instant liftoff on launch frame so last-moment reflex jumps clear hurdles)
      if (timeMs >= ls.jumpStartMs && timeMs < ls.jumpStartMs + ls.jumpDurMs) {
        const p = (timeMs - ls.jumpStartMs) / ls.jumpDurMs
        const peak = ls.jumpDurMs > DEPTH_RUSH_TUNING.jumpDurationMs ? 1.35 : 1.0
        const arc = Math.sin(p * Math.PI) * peak
        ls.jumpHeight = p < 0.25 ? Math.max(0.34, arc) : arc
      } else {
        ls.jumpHeight = 0
      }

      const boosted = timeMs < ls.boostUntilMs
      const laneSpeed = baseSpeed * (boosted ? 1.32 : 1.0)
      ls.distanceM += laneSpeed * dtS * 28
      ls.score = Math.round(ls.distanceM) + ls.coins * DEPTH_RUSH_TUNING.coinPoints + ls.dodges * 8

      // 2. Advance entities toward player and resolve collisions at z ≈ 0
      for (const e of ls.entities) {
        e.z -= laneSpeed * dtS
        if (!e.resolved && e.z <= 0.09 && e.z >= -0.07) {
          const sameLane =
            e.kind === 'wide-jump' || e.laneIdx === ls.laneIdx || Math.abs(e.laneIdx - ls.visualLane) < 0.42
          if (!sameLane) continue

          if (e.kind === 'coin') {
            e.resolved = true
            ls.coins += 1
            ls.lastPickup = { text: `+${DEPTH_RUSH_TUNING.coinPoints} 🪙`, color: '#ffd84d', atMs: timeMs }
            events.push({ type: 'coin', lane, points: DEPTH_RUSH_TUNING.coinPoints })
          } else if (e.kind === 'boost') {
            e.resolved = true
            ls.boostUntilMs = timeMs + DEPTH_RUSH_TUNING.boostMs
            ls.coins += 2
            ls.lastPickup = { text: '⚡ BOOST!', color: '#22e5ff', atMs: timeMs }
            events.push({ type: 'boost', lane, points: DEPTH_RUSH_TUNING.boostPoints })
          } else if (e.kind === 'ramp') {
            e.resolved = true
            ls.jumpStartMs = timeMs
            ls.jumpDurMs = DEPTH_RUSH_TUNING.rampJumpDurationMs
            ls.jumpHeight = 0.25
            ls.dodges += 2
            ls.lastPickup = { text: '🚀 AIR RAMP!', color: '#ffd84d', atMs: timeMs }
            events.push({ type: 'ramp', lane, points: DEPTH_RUSH_TUNING.rampPoints })
          } else {
            // Hazard check: low-barrier & wide-jump cleared by jump, high-gate cleared by crouch, full-pillar by lane switch
            const cleared =
              boosted ||
              ((e.kind === 'low-barrier' || e.kind === 'wide-jump') && ls.jumpHeight >= 0.28) ||
              (e.kind === 'high-gate' && ls.crouching) ||
              (e.kind === 'full-pillar' && ls.jumpHeight >= 0.95)
            e.resolved = true
            if (cleared) {
              ls.dodges += 1
            } else if (timeMs >= ls.invulnUntilMs) {
              ls.lives = Math.max(0, ls.lives - 1)
              ls.invulnUntilMs = timeMs + DEPTH_RUSH_TUNING.invulnMs
              ls.lastHitMs = timeMs
              events.push({ type: 'hit', lane, livesLeft: ls.lives })
            }
          }
        }
      }
      ls.entities = ls.entities.filter((e) => e.z > -0.18 && !(e.resolved && (e.kind === 'coin' || e.kind === 'boost')))
    }

    const p1Dead = lanes.P1.lives <= 0
    const p2Dead = prev.config.soloPure ? false : lanes.P2.lives <= 0
    const timeUp = timeMs >= durationMs
    const finished = p1Dead || p2Dead || timeUp

    let result: Result | undefined
    if (finished) {
      let winner: Result['winner'] = 'draw'
      let reason = ''
      if (p1Dead && !p2Dead) {
        winner = 'P2'
        reason = 'P2 survived the run!'
      } else if (p2Dead && !p1Dead) {
        winner = 'P1'
        reason = 'P1 survived the run!'
      } else if (lanes.P1.score > lanes.P2.score) {
        winner = 'P1'
        reason = `P1 led the rush (${lanes.P1.score}–${lanes.P2.score}).`
      } else if (lanes.P2.score > lanes.P1.score) {
        winner = 'P2'
        reason = `P2 led the rush (${lanes.P2.score}–${lanes.P1.score}).`
      } else {
        winner = 'draw'
        reason = `Dead heat at ${lanes.P1.score} points!`
      }
      result = {
        winner,
        reason,
        scores: { P1: lanes.P1.score, P2: lanes.P2.score },
        stats: {
          P1: { distanceM: Math.round(lanes.P1.distanceM), coins: lanes.P1.coins },
          P2: { distanceM: Math.round(lanes.P2.distanceM), coins: lanes.P2.coins },
        },
      }
      events.push({ type: 'finish', result })
    }

    return {
      state: {
        ...prev,
        rngState: rng.state(),
        timeMs,
        scrollPhase: (prev.scrollPhase + baseSpeed * dtS * 4.5) % 1,
        nextSpawnMs,
        spawnCounter,
        lanes,
        finished,
      },
      events,
      result,
    }
  },
}
