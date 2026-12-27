import type { Calibration } from '../core/calibration'
import { toLocal } from '../core/calibration'
import { dist, mid } from '../core/geometry'
import { makeRng, shuffle } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameInput, Lane, PlayerFrame, Result } from '../core/types'
import { LANES, other } from '../core/types'

export const LASER_TUNING = {
  durationMs: 60_000,
  lives: 3,
  warnMs: { easy: 1600, standard: 1200, expert: 900 } as Record<Difficulty, number>,
  activeMs: 300,
  recoveryMs: 900,
  /** Offset between P1 and P2 cue schedules so both players move differently. */
  laneOffsetMs: 650,
  hitAccumMs: 80,
  invulnMs: 1000,
  duckBeamV: 0.78,
  duckHeadAllowance: 0.1,
  jumpSweepV: 0.06,
  stepMargin: 0.05,
  stepStripLeft: [-0.35, 0.05] as readonly [number, number],
  stepStripRight: [-0.05, 0.35] as readonly [number, number],
  orbTimesMs: [12_000, 27_000, 42_000] as readonly number[],
  orbDurationMs: 2000,
  orbRadiusH: 0.09,
}

export type HazardKind = 'duck' | 'jump' | 'step'
export type SafeSide = 'left' | 'right'

export type LaserCue = {
  id: string
  lane: Lane
  kind: HazardKind
  /** For 'step', which side of neutral is safe. */
  safeSide: SafeSide
  /** Strip [uMin, uMax] in local u units (for 'step'). */
  strip: readonly [number, number]
  warnStartMs: number
  activeStartMs: number
  activeEndMs: number
  isCounterattack: boolean
  /** Accumulated reliable unsafe time during active phase (ms). */
  unsafeMs: number
  /** Reliable time observed during active phase (ms) for gap detection. */
  reliableMs: number
  hitApplied: boolean
  settled: boolean
  /** Snapshot of lane stats before this cue became active, for fair replay (A15). */
  preSnapshot?: { lives: number; dodges: number; invulnUntilMs: number }
}

export type GoldOrb = {
  id: string
  lane: Lane
  u: number
  v: number
  spawnMs: number
  expireMs: number
  consumed: boolean
  /** Track whether each wrist was outside before entering (fresh entry rule). */
  lWasOutside: boolean
  rWasOutside: boolean
}

export type LaserConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
  soloPure?: boolean
}

export type LaserEvent =
  | { type: 'warn'; lane: Lane; cueId: string; kind: HazardKind }
  | { type: 'active'; lane: Lane; cueId: string; kind: HazardKind }
  | { type: 'hit'; lane: Lane; cueId: string; livesLeft: number }
  | { type: 'dodge'; lane: Lane; cueId: string }
  | { type: 'orb-spawn'; lane: Lane; orbId: string }
  | { type: 'orb-collect'; lane: Lane; orbId: string; targetLane: Lane }
  | { type: 'cue-replay'; lane: Lane; cueId: string }
  | { type: 'finish'; result: Result }

export type LaserLaneState = {
  lives: number
  invulnUntilMs: number
  lastHitMs: number
  dodges: number
  counterattacksSent: number
  counterattacksLanded: number
  pendingCounterattack: boolean
  nextCueStartMs: number
  bag: HazardKind[]
  cueIndex: number
  activeCue: LaserCue | null
  orb: GoldOrb | null
  nextOrbIdx: number
}

export type LaserState = {
  config: LaserConfig
  seed: number
  rngState: number
  timeMs: number
  lanes: Record<Lane, LaserLaneState>
  finished: boolean
}

function nextBag(rng: ReturnType<typeof makeRng>, lowImpact: boolean): HazardKind[] {
  const kinds: HazardKind[] = lowImpact ? ['duck', 'step', 'step'] : ['duck', 'jump', 'step']
  return shuffle(kinds, rng)
}

function pickSafeSide(lane: Lane, cal: Calibration, rng: ReturnType<typeof makeRng>): SafeSide {
  // Confirm room to escape inside the player's lane half (PRD §4 G2).
  const laneMinX = lane === 'P1' ? 0.04 * cal.frameW : 0.54 * cal.frameW
  const laneMaxX = lane === 'P1' ? 0.46 * cal.frameW : 0.96 * cal.frameW
  const roomLeft = (cal.neutralHipX - laneMinX) / cal.H
  const roomRight = (laneMaxX - cal.neutralHipX) / cal.H
  if (roomLeft >= 0.22 && roomRight >= 0.22) return rng.next() < 0.5 ? 'left' : 'right'
  return roomRight >= roomLeft ? 'right' : 'left'
}

function pickOrbPos(cal: Calibration, rng: ReturnType<typeof makeRng>): { u: number; v: number } {
  // Inside measured wrist envelope and safely inside the player's lane
  const uLo = Math.max(cal.envelope.uMin * 0.75, -0.32)
  const uHi = Math.min(cal.envelope.uMax * 0.75, 0.32)
  const vLo = Math.max(0.55, cal.envelope.vMin + 0.15)
  const vHi = Math.min(0.92, cal.envelope.vMax * 0.85)
  const u = uLo + rng.next() * Math.max(0.05, uHi - uLo)
  const v = vLo + rng.next() * Math.max(0.05, vHi - vLo)
  return { u, v }
}

/**
 * Evaluate whether a player is currently unsafe for a given active laser cue.
 * Returns null if a required joint is missing/unreliable (suspend judgement!).
 */
export function evaluateLaserSafety(
  cue: LaserCue,
  frame: PlayerFrame | null,
  cal: Calibration,
): 'safe' | 'unsafe' | null {
  if (!frame || !frame.valid) return null
  const j = frame.j
  if (cue.kind === 'duck') {
    if (!j.nose.ok) return null
    const { v } = toLocal(cal, j.nose)
    return v + LASER_TUNING.duckHeadAllowance > LASER_TUNING.duckBeamV ? 'unsafe' : 'safe'
  }
  if (cue.kind === 'jump') {
    if (!j.lAnkle.ok || !j.rAnkle.ok) return null
    const lv = toLocal(cal, j.lAnkle).v
    const rv = toLocal(cal, j.rAnkle).v
    return lv > LASER_TUNING.jumpSweepV && rv > LASER_TUNING.jumpSweepV ? 'safe' : 'unsafe'
  }
  // step
  if (!j.lHip.ok || !j.rHip.ok) return null
  const hip = mid(j.lHip, j.rHip)
  const { u } = toLocal(cal, hip)
  const [lo, hi] = cue.strip
  const m = LASER_TUNING.stepMargin
  // Safe when hip midpoint is outside the marked strip by 0.05 H
  return u >= lo - m && u <= hi + m ? 'unsafe' : 'safe'
}

/** Replay an interrupted cue from its warning, restoring pre-cue state (A15). */
export function replayInterruptedCues(state: LaserState, nowMs: number): { state: LaserState; replayed: Lane[] } {
  const warnMs = LASER_TUNING.warnMs[state.config.difficulty]
  const replayed: Lane[] = []
  const lanes = { ...state.lanes }
  for (const lane of LANES) {
    const ls = { ...lanes[lane] }
    const cue = ls.activeCue
    if (cue && !cue.settled && nowMs >= cue.activeStartMs) {
      if (cue.preSnapshot) {
        ls.lives = cue.preSnapshot.lives
        ls.dodges = cue.preSnapshot.dodges
        ls.invulnUntilMs = cue.preSnapshot.invulnUntilMs
      }
      ls.activeCue = {
        ...cue,
        warnStartMs: nowMs,
        activeStartMs: nowMs + warnMs,
        activeEndMs: nowMs + warnMs + LASER_TUNING.activeMs,
        unsafeMs: 0,
        reliableMs: 0,
        hitApplied: false,
        settled: false,
      }
      replayed.push(lane)
    }
    lanes[lane] = ls
  }
  return { state: { ...state, lanes }, replayed }
}

/** Practice validator for Laser Dodge: succeed when player ducks below beam or steps clear. */
export function validateLaserPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  if (frame.j.nose.ok) {
    const { v } = toLocal(cal, frame.j.nose)
    if (v + LASER_TUNING.duckHeadAllowance <= LASER_TUNING.duckBeamV) return true
  }
  if (frame.j.lHip.ok && frame.j.rHip.ok) {
    const { u } = toLocal(cal, mid(frame.j.lHip, frame.j.rHip))
    if (Math.abs(u) >= 0.18) return true
  }
  return false
}

export const laserDodgeGame: Game<LaserState, GameInput, LaserConfig, LaserEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    const mkLane = (lane: Lane, offsetMs: number): LaserLaneState => ({
      lives: LASER_TUNING.lives,
      invulnUntilMs: -Infinity,
      lastHitMs: -Infinity,
      dodges: 0,
      counterattacksSent: 0,
      counterattacksLanded: 0,
      pendingCounterattack: false,
      nextCueStartMs: 400 + offsetMs,
      bag: nextBag(rng, config.lowImpact),
      cueIndex: 0,
      activeCue: null,
      orb: null,
      nextOrbIdx: 0,
    })
    const lanes: Record<Lane, LaserLaneState> = {
      P1: mkLane('P1', 0),
      P2: mkLane('P2', LASER_TUNING.laneOffsetMs),
    }
    return {
      config,
      seed,
      rngState: rng.state(),
      timeMs: 0,
      lanes,
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }

    const rng = makeRng(prev.rngState)
    const events: LaserEvent[] = []
    const durationMs = prev.config.timeLimitMs ?? LASER_TUNING.durationMs
    const warnMs = LASER_TUNING.warnMs[prev.config.difficulty]
    const lanes: Record<Lane, LaserLaneState> = {
      P1: { ...prev.lanes.P1, bag: [...prev.lanes.P1.bag] },
      P2: { ...prev.lanes.P2, bag: [...prev.lanes.P2.bag] },
    }

    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null

    // 1. Spawn new cues when legal and enough time remains before 60 s
    for (const lane of LANES) {
      const ls = lanes[lane]
      if (!ls.activeCue && timeMs >= ls.nextCueStartMs) {
        const totalCueMs = warnMs + LASER_TUNING.activeMs
        if (timeMs + totalCueMs <= durationMs) {
          let kind: HazardKind
          let isCounterattack = false
          if (ls.pendingCounterattack) {
            kind = 'step'
            isCounterattack = true
            ls.pendingCounterattack = false
          } else {
            if (ls.bag.length === 0) ls.bag = nextBag(rng, prev.config.lowImpact)
            kind = ls.bag.shift()!
          }
          const safeSide = pickSafeSide(lane, prev.config.calibrations[lane], rng)
          const strip = safeSide === 'right' ? LASER_TUNING.stepStripLeft : LASER_TUNING.stepStripRight
          ls.cueIndex += 1
          const cue: LaserCue = {
            id: `${lane}-cue-${ls.cueIndex}`,
            lane,
            kind,
            safeSide,
            strip,
            warnStartMs: timeMs,
            activeStartMs: timeMs + warnMs,
            activeEndMs: timeMs + totalCueMs,
            isCounterattack,
            unsafeMs: 0,
            reliableMs: 0,
            hitApplied: false,
            settled: false,
          }
          ls.activeCue = cue
          events.push({ type: 'warn', lane, cueId: cue.id, kind })
        }
      }
    }

    // 2. Gold counterattack orbs (Standard & Expert only; at 12, 27, 42 s during a safe gap)
    if (prev.config.difficulty !== 'easy') {
      for (const lane of LANES) {
        const ls = lanes[lane]
        const cal = prev.config.calibrations[lane]
        const inActiveHazard = Boolean(ls.activeCue && timeMs >= ls.activeCue.activeStartMs && timeMs <= ls.activeCue.activeEndMs)
        if (!ls.orb && ls.nextOrbIdx < LASER_TUNING.orbTimesMs.length) {
          const targetT = LASER_TUNING.orbTimesMs[ls.nextOrbIdx]
          if (timeMs >= targetT && !inActiveHazard && timeMs + LASER_TUNING.orbDurationMs <= durationMs) {
            const pos = pickOrbPos(cal, rng)
            const orbId = `${lane}-orb-${ls.nextOrbIdx + 1}`
            ls.orb = {
              id: orbId,
              lane,
              u: pos.u,
              v: pos.v,
              spawnMs: timeMs,
              expireMs: timeMs + LASER_TUNING.orbDurationMs,
              consumed: false,
              lWasOutside: true,
              rWasOutside: true,
            }
            ls.nextOrbIdx += 1
            events.push({ type: 'orb-spawn', lane, orbId })
          }
        }
        if (ls.orb) {
          if (timeMs > ls.orb.expireMs) {
            ls.orb = null
          } else if (!ls.orb.consumed && latestFrame) {
            const pf = latestFrame.players[lane]
            if (pf && pf.valid) {
              const orbPx = { x: cal.neutralHipX + ls.orb.u * cal.H, y: cal.F - ls.orb.v * cal.H }
              const rPx = LASER_TUNING.orbRadiusH * cal.H
              const laneOk = (x: number) => (lane === 'P1' ? x < cal.frameW * 0.5 : x > cal.frameW * 0.5)

              for (const side of ['l', 'r'] as const) {
                const wrist = side === 'l' ? pf.j.lWrist : pf.j.rWrist
                if (!wrist.ok || !laneOk(wrist.x)) continue
                const inside = dist(wrist, orbPx) <= rPx
                const wasOut = side === 'l' ? ls.orb.lWasOutside : ls.orb.rWasOutside
                if (inside && wasOut) {
                  ls.orb.consumed = true
                  ls.counterattacksSent += 1
                  const opp = other(lane)
                  // At most one pending counterattack per lane
                  if (!lanes[opp].pendingCounterattack) {
                    lanes[opp].pendingCounterattack = true
                  }
                  events.push({ type: 'orb-collect', lane, orbId: ls.orb.id, targetLane: opp })
                  ls.orb = null
                  break
                }
                if (!inside) {
                  if (side === 'l') ls.orb.lWasOutside = true
                  else ls.orb.rWasOutside = true
                }
              }
            }
          }
        }
      }
    }

    // 3. Evaluate active cues for both lanes before checking elimination
    for (const lane of LANES) {
      const ls = lanes[lane]
      const cue = ls.activeCue
      if (!cue) continue

      const prevTime = prev.timeMs
      if (prevTime < cue.activeStartMs && timeMs >= cue.activeStartMs) {
        cue.preSnapshot = { lives: ls.lives, dodges: ls.dodges, invulnUntilMs: ls.invulnUntilMs }
        events.push({ type: 'active', lane, cueId: cue.id, kind: cue.kind })
      }

      if (timeMs >= cue.activeStartMs && timeMs <= cue.activeEndMs) {
        const pf = latestFrame?.players[lane] ?? null
        const verdict = evaluateLaserSafety(cue, pf, prev.config.calibrations[lane])
        if (verdict !== null) {
          cue.reliableMs += dtMs
          if (verdict === 'unsafe') {
            cue.unsafeMs += dtMs
          }
          if (!cue.hitApplied && cue.unsafeMs >= LASER_TUNING.hitAccumMs && timeMs >= ls.invulnUntilMs) {
            cue.hitApplied = true
            ls.lives = Math.max(0, ls.lives - 1)
            ls.invulnUntilMs = timeMs + LASER_TUNING.invulnMs
            ls.lastHitMs = timeMs
            if (cue.isCounterattack) {
              lanes[other(lane)].counterattacksLanded += 1
            }
            events.push({ type: 'hit', lane, cueId: cue.id, livesLeft: ls.lives })
          }
        }
      }

      if (timeMs >= cue.activeEndMs && !cue.settled) {
        cue.settled = true
        if (!cue.hitApplied) {
          ls.dodges += 1
          events.push({ type: 'dodge', lane, cueId: cue.id })
        }
        ls.activeCue = null
        ls.nextCueStartMs = timeMs + LASER_TUNING.recoveryMs
      }
    }

    // 4. Resolve end condition after BOTH lanes are updated on this tick
    const p1Dead = lanes.P1.lives <= 0
    const p2Dead = prev.config.soloPure ? false : lanes.P2.lives <= 0
    const timeUp = timeMs >= durationMs

    let result: Result | undefined
    let finished = false
    if (p1Dead || p2Dead || timeUp) {
      finished = true
      let winner: Result['winner'] = 'draw'
      let reason = ''
      if (p1Dead && p2Dead) {
        winner = 'draw'
        reason = 'Both players lost their final heart on the same beat.'
      } else if (p1Dead) {
        winner = 'P2'
        reason = 'P2 survived after P1 ran out of hearts.'
      } else if (p2Dead) {
        winner = 'P1'
        reason = 'P1 survived after P2 ran out of hearts.'
      } else if (lanes.P1.lives > lanes.P2.lives) {
        winner = 'P1'
        reason = `Time up — P1 finished with more hearts (${lanes.P1.lives}–${lanes.P2.lives}).`
      } else if (lanes.P2.lives > lanes.P1.lives) {
        winner = 'P2'
        reason = `Time up — P2 finished with more hearts (${lanes.P2.lives}–${lanes.P1.lives}).`
      } else {
        winner = 'draw'
        reason = `Time up — tied at ${lanes.P1.lives} hearts each.`
      }
      result = {
        winner,
        reason,
        scores: { P1: lanes.P1.lives, P2: lanes.P2.lives },
        stats: {
          P1: { dodges: lanes.P1.dodges, counterattacks: lanes.P1.counterattacksLanded },
          P2: { dodges: lanes.P2.dodges, counterattacks: lanes.P2.counterattacksLanded },
        },
      }
      events.push({ type: 'finish', result })
    }

    return {
      state: {
        ...prev,
        rngState: rng.state(),
        timeMs,
        lanes,
        finished,
      },
      events,
      result,
    }
  },
}
