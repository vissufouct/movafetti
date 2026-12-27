import type { Calibration } from '../core/calibration'
import { fromLocal } from '../core/calibration'
import { clamp, dist } from '../core/geometry'
import { makeRng } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameInput, JointName, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export const BUG_TUNING = {
  durationMs: 45_000,
  spawnEveryMs: { easy: 1150, standard: 850, expert: 620 } as Record<Difficulty, number>,
  butterflyRate: { easy: 0.16, standard: 0.25, expert: 0.34 } as Record<Difficulty, number>,
  speedScale: { easy: 0.75, standard: 1.0, expert: 1.35 } as Record<Difficulty, number>,
  maxActive: 6,
  hitRadiusH: 0.11,
  limbCooldownMs: 150,
  pointsBug: 10,
  pointsGold: 25,
  penaltyButterfly: 15,
  critterLifetimeMs: 4800,
}

export type CritterKind = 'bug' | 'gold-bug' | 'butterfly'

export type Critter = {
  id: string
  kind: CritterKind
  /** Position in local (u, v) units (P2 mirrors u). */
  u: number
  v: number
  vu: number
  vv: number
  spawnMs: number
  expireMs: number
  alive: boolean
}

export type BugConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type BugEvent =
  | { type: 'smash'; lane: Lane; kind: CritterKind; delta: number; u: number; v: number }
  | { type: 'finish'; result: Result }

export type BugLaneState = {
  score: number
  bugsSmashed: number
  butterfliesHit: number
  critters: Critter[]
  limbCooldownUntil: Record<string, number>
  lastPopup: { text: string; color: string; u: number; v: number; atMs: number } | null
}

export type BugState = {
  config: BugConfig
  seed: number
  rngState: number
  timeMs: number
  nextSpawnMs: number
  spawnCounter: number
  lanes: Record<Lane, BugLaneState>
  finished: boolean
}

const freshLane = (): BugLaneState => ({
  score: 0,
  bugsSmashed: 0,
  butterfliesHit: 0,
  critters: [],
  limbCooldownUntil: {},
  lastPopup: null,
})

export function validateBugPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  const target = fromLocal(cal, 0, 0.72)
  const r = 0.18 * cal.H
  return (frame.j.lWrist.ok && dist(frame.j.lWrist, target) <= r) || (frame.j.rWrist.ok && dist(frame.j.rWrist, target) <= r)
}

export const bugSmashGame: Game<BugState, GameInput, BugConfig, BugEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    return {
      config,
      seed,
      rngState: rng.state(),
      timeMs: 0,
      nextSpawnMs: 350,
      spawnCounter: 0,
      lanes: { P1: freshLane(), P2: freshLane() },
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const dtS = dtMs / 1000
    const rng = makeRng(prev.rngState)
    const events: BugEvent[] = []
    const diff = prev.config.difficulty
    const durationMs = prev.config.timeLimitMs ?? BUG_TUNING.durationMs
    const lanes: Record<Lane, BugLaneState> = {
      P1: { ...prev.lanes.P1, critters: prev.lanes.P1.critters.map((c) => ({ ...c })), limbCooldownUntil: { ...prev.lanes.P1.limbCooldownUntil } },
      P2: { ...prev.lanes.P2, critters: prev.lanes.P2.critters.map((c) => ({ ...c })), limbCooldownUntil: { ...prev.lanes.P2.limbCooldownUntil } },
    }
    let nextSpawnMs = prev.nextSpawnMs
    let spawnCounter = prev.spawnCounter

    // Mirrored fair spawn for both lanes
    if (timeMs >= nextSpawnMs && timeMs + 1200 < durationMs) {
      nextSpawnMs = timeMs + BUG_TUNING.spawnEveryMs[diff]
      spawnCounter += 1
      const r = rng.next()
      const bRate = BUG_TUNING.butterflyRate[diff]
      const kind: CritterKind = r < bRate ? 'butterfly' : r < bRate + 0.16 ? 'gold-bug' : 'bug'
      const u = -0.34 + rng.next() * 0.68
      const vMin = prev.config.lowImpact ? 0.45 : 0.16
      const v = vMin + rng.next() * (0.9 - vMin)
      const sp = BUG_TUNING.speedScale[diff] * (kind === 'gold-bug' ? 0.36 : kind === 'butterfly' ? 0.22 : 0.24)
      const ang = rng.next() * Math.PI * 2
      const vu = Math.cos(ang) * sp
      const vv = Math.sin(ang) * sp * 0.7

      for (const lane of LANES) {
        if (lanes[lane].critters.length < BUG_TUNING.maxActive) {
          lanes[lane].critters.push({
            id: `${lane}-c-${spawnCounter}`,
            kind,
            u: lane === 'P1' ? u : -u,
            v,
            vu: lane === 'P1' ? vu : -vu,
            vv,
            spawnMs: timeMs,
            expireMs: timeMs + BUG_TUNING.critterLifetimeMs,
            alive: true,
          })
        }
      }
    }

    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null
    const hitLimbs: JointName[] = prev.config.lowImpact
      ? ['lWrist', 'rWrist']
      : ['lWrist', 'rWrist', 'lAnkle', 'rAnkle']

    for (const lane of LANES) {
      const ls = lanes[lane]
      const cal = prev.config.calibrations[lane]
      const pf = latestFrame?.players[lane] ?? null
      const laneOk = (x: number) => (lane === 'P1' ? x < cal.frameW * 0.5 : x > cal.frameW * 0.5)
      const hitR = BUG_TUNING.hitRadiusH * cal.H

      // Move critters softly within lane bounds
      for (const c of ls.critters) {
        c.u += c.vu * dtS
        c.v += c.vv * dtS
        if (c.u < -0.38 || c.u > 0.38) {
          c.u = clamp(c.u, -0.38, 0.38)
          c.vu = -c.vu
        }
        const vLo = prev.config.lowImpact ? 0.4 : 0.12
        if (c.v < vLo || c.v > 0.94) {
          c.v = clamp(c.v, vLo, 0.94)
          c.vv = -c.vv
        }
        if (timeMs >= c.expireMs) c.alive = false
      }

      // Check swatting / stomping
      if (pf && pf.valid) {
        for (const limb of hitLimbs) {
          const pt = pf.j[limb]
          if (!pt.ok || !laneOk(pt.x)) continue
          if (timeMs < (ls.limbCooldownUntil[limb] ?? -Infinity)) continue
          // Prefer bugs over butterflies if overlapping
          const hit = ls.critters.find((c) => c.alive && dist(pt, fromLocal(cal, c.u, c.v)) <= hitR)
          if (hit) {
            hit.alive = false
            ls.limbCooldownUntil[limb] = timeMs + BUG_TUNING.limbCooldownMs
            let delta = 0
            if (hit.kind === 'butterfly') {
              delta = -BUG_TUNING.penaltyButterfly
              ls.score = Math.max(0, ls.score + delta)
              ls.butterfliesHit += 1
              ls.lastPopup = { text: `−${BUG_TUNING.penaltyButterfly} 🦋`, color: '#ff3355', u: hit.u, v: hit.v, atMs: timeMs }
            } else {
              delta = hit.kind === 'gold-bug' ? BUG_TUNING.pointsGold : BUG_TUNING.pointsBug
              ls.score += delta
              ls.bugsSmashed += 1
              ls.lastPopup = {
                text: `+${delta}`,
                color: hit.kind === 'gold-bug' ? '#ffd84d' : '#34d399',
                u: hit.u,
                v: hit.v,
                atMs: timeMs,
              }
            }
            events.push({ type: 'smash', lane, kind: hit.kind, delta, u: hit.u, v: hit.v })
          }
        }
      }

      ls.critters = ls.critters.filter((c) => c.alive)
    }

    const timeUp = timeMs >= durationMs
    let result: Result | undefined
    if (timeUp) {
      let winner: Result['winner'] = 'draw'
      let reason = ''
      if (lanes.P1.score > lanes.P2.score) {
        winner = 'P1'
        reason = `P1 smashed more points (${lanes.P1.score}–${lanes.P2.score}).`
      } else if (lanes.P2.score > lanes.P1.score) {
        winner = 'P2'
        reason = `P2 smashed more points (${lanes.P2.score}–${lanes.P1.score}).`
      } else if (lanes.P1.butterfliesHit < lanes.P2.butterfliesHit) {
        winner = 'P1'
        reason = `Score tied (${lanes.P1.score}); P1 spared more butterflies.`
      } else if (lanes.P2.butterfliesHit < lanes.P1.butterfliesHit) {
        winner = 'P2'
        reason = `Score tied (${lanes.P1.score}); P2 spared more butterflies.`
      } else {
        winner = 'draw'
        reason = `Tied at ${lanes.P1.score} points each.`
      }
      result = {
        winner,
        reason,
        scores: { P1: lanes.P1.score, P2: lanes.P2.score },
        stats: {
          P1: { bugsSmashed: lanes.P1.bugsSmashed, butterfliesHit: lanes.P1.butterfliesHit },
          P2: { bugsSmashed: lanes.P2.bugsSmashed, butterfliesHit: lanes.P2.butterfliesHit },
        },
      }
      events.push({ type: 'finish', result })
    }

    return {
      state: { ...prev, rngState: rng.state(), timeMs, nextSpawnMs, spawnCounter, lanes, finished: timeUp },
      events,
      result,
    }
  },
}
