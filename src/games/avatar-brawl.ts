import type { Calibration } from '../core/calibration'
import { toLocal } from '../core/calibration'
import { clamp, dist, mid } from '../core/geometry'
import type { Difficulty, FrameInput, Game, GameInput, Lane, PlayerFrame, Result } from '../core/types'
import { LANES, other } from '../core/types'

export const BRAWL_TUNING = {
  durationMs: 60_000,
  maxHp: 100,
  arenaMinX: 2.2,
  arenaMaxX: 13.8,
  arenaCenterX: 8.0,
  startP1X: 5.8,
  startP2X: 10.2,
  minSpacing: 1.6,
  /** Target close-combat spacing: avatars continuously walk toward each other until within this gap. */
  engageSpacing: 2.1,
  /** Movement sensitivity: horizontal hip offset u maps to avatar velocity (arena units/s). */
  moveDeadzoneU: 0.14,
  moveSpeed: 2.6,
  /** Continuous walk-in speed toward opponent + attack-driven forward surge (arena units/s). */
  approachSpeed: 2.1,
  advanceSpeed: 2.4,
  /** Gentle elastic centering force so the brawl stays mostly in the middle area while still allowing terrain push. */
  centerPullPerS: 0.28,
  aggressionDecayPerS: 0.42,
  strikeSurgePunch: 0.28,
  strikeSurgeKick: 0.38,
  strikeSurgeSpecial: 0.55,
  punchDmg: { easy: 8, standard: 10, expert: 13 } as Record<Difficulty, number>,
  kickDmg: { easy: 11, standard: 14, expert: 18 } as Record<Difficulty, number>,
  specialDmg: 22,
  punchRange: 3.0,
  kickRange: 3.5,
  specialRange: 5.2,
  punchCooldownMs: 250,
  kickCooldownMs: 400,
  specialCooldownMs: 950,
  attackAnimMs: 220,
  blockReduction: 0.75,
  knockbackPunch: 0.85,
  knockbackKick: 1.25,
  knockbackSpecial: 1.9,
  /** Small forward follow-up step for the attacker on a landed unblocked hit to claim terrain. */
  terrainClaimOnHit: 0.25,
  specialCost: 50,
}

export type BrawlMove = 'idle' | 'punch' | 'kick' | 'special' | 'block' | 'hitstun'

export type BrawlConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type BrawlEvent =
  | { type: 'attack'; lane: Lane; move: 'punch' | 'kick' | 'special' }
  | { type: 'hit'; attacker: Lane; defender: Lane; move: 'punch' | 'kick' | 'special'; damage: number; blocked: boolean; x: number }
  | { type: 'finish'; result: Result }

export type FighterState = {
  /** Logical arena X in [1, 15]. P1 starts left, P2 starts right. */
  x: number
  facing: 1 | -1
  hp: number
  meter: number
  move: BrawlMove
  moveUntilMs: number
  cooldownUntilMs: number
  blocking: boolean
  hitsLanded: number
  blocks: number
  combo: number
  bestCombo: number
  /** Independent edge triggers per hand/foot so rapid 1-2 jabs fire cleanly left-right-left-right. */
  lPunchArmed: boolean
  rPunchArmed: boolean
  kickArmed: boolean
  specialArmed: boolean
  punchHand: 'left' | 'right'
  /** Attack momentum (0..1): increases with punches/kicks -> advances forward; decays -> retreats backward. */
  aggression: number
  lastStrikeMs: number
  /** Live body-driven posture offsets for rendering the articulated fighter avatar. */
  pose: {
    lean: number // -1..1
    lHandX: number
    lHandY: number
    rHandX: number
    rHandY: number
    lFootY: number
    rFootY: number
    crouch: number // 0..1
  }
}

export type BrawlState = {
  config: BrawlConfig
  timeMs: number
  fighters: Record<Lane, FighterState>
  lastSpark: { x: number; y: number; color: string; atMs: number; blocked: boolean } | null
  finished: boolean
}

const freshFighter = (lane: Lane): FighterState => ({
  x: lane === 'P1' ? BRAWL_TUNING.startP1X : BRAWL_TUNING.startP2X,
  facing: lane === 'P1' ? 1 : -1,
  hp: BRAWL_TUNING.maxHp,
  meter: 20,
  move: 'idle',
  moveUntilMs: -Infinity,
  cooldownUntilMs: -Infinity,
  blocking: false,
  hitsLanded: 0,
  blocks: 0,
  combo: 0,
  bestCombo: 0,
  lPunchArmed: true,
  rPunchArmed: true,
  kickArmed: true,
  specialArmed: true,
  punchHand: 'right',
  aggression: 0.3,
  lastStrikeMs: -Infinity,
  pose: { lean: 0, lHandX: -0.2, lHandY: 0.62, rHandX: 0.2, rHandY: 0.62, lFootY: 0, rFootY: 0, crouch: 0 },
})

function isBlockingPose(pf: PlayerFrame, cal: Calibration): boolean {
  const j = pf.j
  if (!j.lWrist.ok || !j.rWrist.ok || !j.lShoulder.ok || !j.rShoulder.ok) return false
  const shMid = mid(j.lShoulder, j.rShoulder)
  const sep = dist(j.lWrist, j.rWrist) / cal.H
  const lv = toLocal(cal, j.lWrist).v
  const rv = toLocal(cal, j.rWrist).v
  const shV = toLocal(cal, shMid).v
  // Both hands up near chest/face guard
  return sep <= 0.28 && lv >= shV - 0.14 && rv >= shV - 0.14 && lv <= shV + 0.22 && rv <= shV + 0.22
}

export function validateBrawlPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  if (isBlockingPose(frame, cal)) return true
  const j = frame.j
  const dir = cal.lane === 'P1' ? 1 : -1
  if (j.lWrist.ok && toLocal(cal, j.lWrist).u * dir >= 0.26) return true
  if (j.rWrist.ok && toLocal(cal, j.rWrist).u * dir >= 0.26) return true
  return false
}

export const avatarBrawlGame: Game<BrawlState, GameInput, BrawlConfig, BrawlEvent> = {
  start(config, _seed) {
    return {
      config,
      timeMs: 0,
      fighters: { P1: freshFighter('P1'), P2: freshFighter('P2') },
      lastSpark: null,
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const dtS = dtMs / 1000
    const events: BrawlEvent[] = []
    const fighters: Record<Lane, FighterState> = {
      P1: { ...prev.fighters.P1, pose: { ...prev.fighters.P1.pose } },
      P2: { ...prev.fighters.P2, pose: { ...prev.fighters.P2.pose } },
    }
    let lastSpark = prev.lastSpark
    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null

    // Always face each other
    fighters.P1.facing = fighters.P1.x <= fighters.P2.x ? 1 : -1
    fighters.P2.facing = fighters.P2.x >= fighters.P1.x ? -1 : 1

    const triggeredAttacks: { lane: Lane; move: 'punch' | 'kick' | 'special' }[] = []

    for (const lane of LANES) {
      const f = fighters[lane]
      const cal = prev.config.calibrations[lane]
      const pf = latestFrame?.players[lane] ?? null

      // Expire temporary move animations
      if (f.move !== 'idle' && f.move !== 'block' && timeMs > f.moveUntilMs) {
        f.move = 'idle'
      }

      // Smoothly decay attack momentum while continuously closing distance toward the opponent
      f.aggression = Math.max(0, f.aggression - BRAWL_TUNING.aggressionDecayPerS * dtS)
      const opp = fighters[other(lane)]
      const curGap = Math.abs(opp.x - f.x)
      if (f.move !== 'hitstun' && !f.blocking) {
        // Always walk toward each other until in close-combat spacing
        if (curGap > BRAWL_TUNING.engageSpacing) {
          const closeStep = Math.min((curGap - BRAWL_TUNING.engageSpacing) * 0.5 + 0.05, BRAWL_TUNING.approachSpeed * dtS)
          f.x = clamp(f.x + f.facing * closeStep, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX)
        }
        // Extra forward pressure when actively landing/throwing punches & kicks
        if (f.aggression > 0.32) {
          const pushFrac = clamp((f.aggression - 0.32) / 0.68, 0, 1)
          f.x = clamp(f.x + f.facing * pushFrac * BRAWL_TUNING.advanceSpeed * dtS, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX)
        }
      }

      if (!pf || !pf.valid) {
        f.blocking = false
        continue
      }

      const j = pf.j
      // Update body-driven avatar posture from live pose
      if (j.lHip.ok && j.rHip.ok) {
        const hip = mid(j.lHip, j.rHip)
        const loc = toLocal(cal, hip)
        f.pose.lean = clamp(loc.u * 2.2, -1, 1)
        f.pose.crouch = clamp((cal.neutralHipY - hip.y) / (-0.25 * cal.H), 0, 1)
        // Drive fighter horizontal position from player's lateral step/lean
        if (Math.abs(loc.u) > BRAWL_TUNING.moveDeadzoneU && f.move !== 'hitstun') {
          const sign = Math.sign(loc.u)
          const mag = clamp((Math.abs(loc.u) - BRAWL_TUNING.moveDeadzoneU) / 0.25, 0, 1)
          f.x = clamp(f.x + sign * mag * BRAWL_TUNING.moveSpeed * dtS, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX)
        }
      }
      if (j.lWrist.ok) {
        const lw = toLocal(cal, j.lWrist)
        f.pose.lHandX = clamp(lw.u, -0.65, 0.65)
        f.pose.lHandY = clamp(lw.v, 0.1, 1.25)
      }
      if (j.rWrist.ok) {
        const rw = toLocal(cal, j.rWrist)
        f.pose.rHandX = clamp(rw.u, -0.65, 0.65)
        f.pose.rHandY = clamp(rw.v, 0.1, 1.25)
      }
      if (j.lAnkle.ok) f.pose.lFootY = clamp(toLocal(cal, j.lAnkle).v, 0, 0.65)
      if (j.rAnkle.ok) f.pose.rFootY = clamp(toLocal(cal, j.rAnkle).v, 0, 0.65)

      // Block check
      const blocking = isBlockingPose(pf, cal)
      f.blocking = blocking
      if (blocking && f.move === 'idle') f.move = 'block'
      else if (!blocking && f.move === 'block') f.move = 'idle'

      if (blocking || f.move === 'hitstun') continue

      // Attack triggers (edge-triggered toward opponent)
      const dir = f.facing
      const lReach = j.lWrist.ok ? toLocal(cal, j.lWrist).u * dir : 0
      const rReach = j.rWrist.ok ? toLocal(cal, j.rWrist).u * dir : 0
      const bothHandsForward = lReach >= 0.24 && rReach >= 0.24

      const lFootLift = j.lAnkle.ok ? toLocal(cal, j.lAnkle).v : 0
      const rFootLift = j.rAnkle.ok ? toLocal(cal, j.rAnkle).v : 0
      const maxFootLift = Math.max(lFootLift, rFootLift)
      const highHands =
        j.lWrist.ok && j.rWrist.ok && toLocal(cal, j.lWrist).v > 1.0 && toLocal(cal, j.rWrist).v > 1.0

      // Independent rearm per hand so frantic 1-2 boxing combos never get swallowed
      if (lReach < 0.19) f.lPunchArmed = true
      if (rReach < 0.19) f.rPunchArmed = true
      if (!bothHandsForward) f.specialArmed = true
      if (prev.config.lowImpact ? !highHands : maxFootLift < 0.12) f.kickArmed = true

      if (timeMs >= f.cooldownUntilMs) {
        if (bothHandsForward && f.specialArmed && f.meter >= BRAWL_TUNING.specialCost) {
          f.specialArmed = false
          f.meter = Math.max(0, f.meter - BRAWL_TUNING.specialCost)
          f.move = 'special'
          f.moveUntilMs = timeMs + BRAWL_TUNING.attackAnimMs + 100
          f.cooldownUntilMs = timeMs + BRAWL_TUNING.specialCooldownMs
          f.aggression = Math.min(1, f.aggression + 0.55)
          f.lastStrikeMs = timeMs
          f.x = clamp(f.x + f.facing * BRAWL_TUNING.strikeSurgeSpecial, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX)
          triggeredAttacks.push({ lane, move: 'special' })
          events.push({ type: 'attack', lane, move: 'special' })
        } else if ((prev.config.lowImpact ? highHands : maxFootLift >= 0.19) && f.kickArmed) {
          f.kickArmed = false
          f.move = 'kick'
          f.moveUntilMs = timeMs + BRAWL_TUNING.attackAnimMs
          f.cooldownUntilMs = timeMs + BRAWL_TUNING.kickCooldownMs
          f.aggression = Math.min(1, f.aggression + 0.45)
          f.lastStrikeMs = timeMs
          f.x = clamp(f.x + f.facing * BRAWL_TUNING.strikeSurgeKick, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX)
          triggeredAttacks.push({ lane, move: 'kick' })
          events.push({ type: 'attack', lane, move: 'kick' })
        } else if ((lReach >= 0.24 && f.lPunchArmed) || (rReach >= 0.24 && f.rPunchArmed)) {
          const useLeft = lReach >= 0.24 && f.lPunchArmed && (!(rReach >= 0.24 && f.rPunchArmed) || lReach >= rReach)
          if (useLeft) f.lPunchArmed = false
          else f.rPunchArmed = false
          f.punchHand = useLeft ? 'left' : 'right'
          f.move = 'punch'
          f.moveUntilMs = timeMs + BRAWL_TUNING.attackAnimMs
          f.cooldownUntilMs = timeMs + BRAWL_TUNING.punchCooldownMs
          f.aggression = Math.min(1, f.aggression + 0.36)
          f.lastStrikeMs = timeMs
          f.x = clamp(f.x + f.facing * BRAWL_TUNING.strikeSurgePunch, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX)
          triggeredAttacks.push({ lane, move: 'punch' })
          events.push({ type: 'attack', lane, move: 'punch' })
        }
      }
    }

    // Keep minimum spacing so avatars never overlap completely
    const gap = Math.abs(fighters.P2.x - fighters.P1.x)
    if (gap < BRAWL_TUNING.minSpacing) {
      const midX = (fighters.P1.x + fighters.P2.x) / 2
      const half = BRAWL_TUNING.minSpacing / 2
      if (fighters.P1.x <= fighters.P2.x) {
        fighters.P1.x = clamp(midX - half, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX - BRAWL_TUNING.minSpacing)
        fighters.P2.x = fighters.P1.x + BRAWL_TUNING.minSpacing
      } else {
        fighters.P2.x = clamp(midX - half, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX - BRAWL_TUNING.minSpacing)
        fighters.P1.x = fighters.P2.x + BRAWL_TUNING.minSpacing
      }
    }

    // Resolve triggered attacks simultaneously
    for (const atk of triggeredAttacks) {
      const a = fighters[atk.lane]
      const defLane = other(atk.lane)
      const d = fighters[defLane]
      const distX = Math.abs(d.x - a.x)
      const range =
        atk.move === 'special'
          ? BRAWL_TUNING.specialRange
          : atk.move === 'kick'
            ? BRAWL_TUNING.kickRange
            : BRAWL_TUNING.punchRange

      if (distX <= range) {
        const baseDmg =
          atk.move === 'special'
            ? BRAWL_TUNING.specialDmg
            : atk.move === 'kick'
              ? BRAWL_TUNING.kickDmg[prev.config.difficulty]
              : BRAWL_TUNING.punchDmg[prev.config.difficulty]
        const blocked = d.blocking
        const dmg = blocked ? Math.max(1, Math.round(baseDmg * (1 - BRAWL_TUNING.blockReduction))) : baseDmg
        d.hp = Math.max(0, d.hp - dmg)
        a.meter = Math.min(100, a.meter + (blocked ? 8 : 16))
        d.meter = Math.min(100, d.meter + (blocked ? 14 : 10))
        a.hitsLanded += 1
        if (blocked) {
          d.blocks += 1
          a.combo = 0
        } else {
          a.combo += 1
          a.bestCombo = Math.max(a.bestCombo, a.combo)
          d.combo = 0
          d.move = 'hitstun'
          d.moveUntilMs = timeMs + 220
        }
        const kb =
          (atk.move === 'special'
            ? BRAWL_TUNING.knockbackSpecial
            : atk.move === 'kick'
              ? BRAWL_TUNING.knockbackKick
              : BRAWL_TUNING.knockbackPunch) * (blocked ? 0.35 : 1)
        d.x = clamp(d.x + a.facing * kb, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX)
        if (!blocked) {
          // Attacker claims a bit of terrain on each clean hit while knocking defender back
          a.x = clamp(a.x + a.facing * BRAWL_TUNING.terrainClaimOnHit, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX)
        }
        const sparkX = (a.x + d.x) / 2
        lastSpark = { x: sparkX, y: 3.4, color: atk.lane === 'P1' ? '#22e5ff' : '#ff8a1f', atMs: timeMs, blocked }
        events.push({ type: 'hit', attacker: atk.lane, defender: defLane, move: atk.move, damage: dmg, blocked, x: sparkX })
      }
    }

    // Gentle elastic pull toward the middle of the arena so the fight stays mostly in the center
    // while still letting the player who lands more hits push the clash onto the opponent's side.
    const clashMid = (fighters.P1.x + fighters.P2.x) / 2
    const driftFromCenter = clashMid - BRAWL_TUNING.arenaCenterX
    if (Math.abs(driftFromCenter) > 0.35) {
      const pull = -driftFromCenter * BRAWL_TUNING.centerPullPerS * dtS
      fighters.P1.x = clamp(fighters.P1.x + pull, BRAWL_TUNING.arenaMinX, BRAWL_TUNING.arenaMaxX - BRAWL_TUNING.minSpacing)
      fighters.P2.x = clamp(fighters.P2.x + pull, BRAWL_TUNING.arenaMinX + BRAWL_TUNING.minSpacing, BRAWL_TUNING.arenaMaxX)
    }

    // Check K.O. or 60 s timer
    const p1KO = fighters.P1.hp <= 0
    const p2KO = fighters.P2.hp <= 0
    const timeUp = timeMs >= (prev.config.timeLimitMs ?? BRAWL_TUNING.durationMs)
    let result: Result | undefined
    let finished = false

    if (p1KO || p2KO || timeUp) {
      finished = true
      let winner: Result['winner'] = 'draw'
      let reason = ''
      if (p1KO && p2KO) {
        winner = 'draw'
        reason = 'Double K.O.!'
      } else if (p1KO) {
        winner = 'P2'
        reason = 'P2 scored a K.O.!'
      } else if (p2KO) {
        winner = 'P1'
        reason = 'P1 scored a K.O.!'
      } else if (fighters.P1.hp > fighters.P2.hp) {
        winner = 'P1'
        reason = `Time up — P1 won on health (${fighters.P1.hp}–${fighters.P2.hp} HP).`
      } else if (fighters.P2.hp > fighters.P1.hp) {
        winner = 'P2'
        reason = `Time up — P2 won on health (${fighters.P2.hp}–${fighters.P1.hp} HP).`
      } else {
        winner = 'draw'
        reason = `Time up — tied at ${fighters.P1.hp} HP each.`
      }
      result = {
        winner,
        reason,
        scores: { P1: fighters.P1.hp, P2: fighters.P2.hp },
        stats: {
          P1: { hits: fighters.P1.hitsLanded, blocks: fighters.P1.blocks, bestCombo: fighters.P1.bestCombo },
          P2: { hits: fighters.P2.hitsLanded, blocks: fighters.P2.blocks, bestCombo: fighters.P2.bestCombo },
        },
      }
      events.push({ type: 'finish', result })
    }

    return { state: { ...prev, timeMs, fighters, lastSpark, finished }, events, result }
  },
}
