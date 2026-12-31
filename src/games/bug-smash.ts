import type { Calibration } from '../core/calibration'
import { fromLocal } from '../core/calibration'
import { clamp, dist } from '../core/geometry'
import { makeRng } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameInput, JointName, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export const BUG_TUNING = {
  durationMs: 45_000,
  waveIntervalMs: { easy: 8200, standard: 7200, expert: 6200 } as Record<Difficulty, number>,
  waveLifetimeMs: { easy: 7400, standard: 6400, expert: 5400 } as Record<Difficulty, number>,
  butterflyRate: { easy: 0.2, standard: 0.28, expert: 0.34 } as Record<Difficulty, number>,
  speedScale: { easy: 0.72, standard: 0.98, expert: 1.32 } as Record<Difficulty, number>,
  maxActive: 14,
  hitRadiusH: 0.11,
  limbCooldownMs: 130,
  pointsBug: 10,
  pointsGold: 25,
  penaltyButterfly: 15,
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
  wave: number
  waveStartMs: number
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
      wave: 0,
      waveStartMs: -Infinity,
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
    let wave = prev.wave
    let waveStartMs = prev.waveStartMs
    let nextSpawnMs = prev.nextSpawnMs
    let spawnCounter = prev.spawnCounter

    // If all bugs in the current wave are cleared early, trigger the next wave quickly!
    const p1BugsLeft = lanes.P1.critters.some((c) => c.alive && c.kind !== 'butterfly')
    const p2BugsLeft = lanes.P2.critters.some((c) => c.alive && c.kind !== 'butterfly')
    if (wave > 0 && !p1BugsLeft && !p2BugsLeft && timeMs + 900 < nextSpawnMs) {
      nextSpawnMs = timeMs + 900
    }

    // Full-blown mirrored wave spawn (swarm of bugs + gold bugs + butterfly traps!)
    if (timeMs >= nextSpawnMs && timeMs + 1500 < durationMs) {
      wave += 1
      waveStartMs = timeMs
      nextSpawnMs = timeMs + BUG_TUNING.waveIntervalMs[diff]
      const lifeMs = BUG_TUNING.waveLifetimeMs[diff]

      // Escalate swarm size each wave: Wave 1 = 8 critters -> Wave 4+ = up to 14 critters
      const bugCount = Math.min(8, 4 + wave)
      const goldCount = wave >= 3 ? 2 : 1
      const trapCount = Math.min(4, Math.max(1, Math.round((bugCount + goldCount) * BUG_TUNING.butterflyRate[diff])))
      const waveKinds: CritterKind[] = [
        ...Array<CritterKind>(bugCount).fill('bug'),
        ...Array<CritterKind>(goldCount).fill('gold-bug'),
        ...Array<CritterKind>(trapCount).fill('butterfly'),
      ]

      // Clear lingering traps from previous wave so each new wave pops cleanly
      for (const lane of LANES) lanes[lane].critters = []

      // Spread critters across the full lane width (or full wide canvas in Pure Solo!)
      const p1Cal = prev.config.calibrations.P1
      const isWideSolo = Math.abs(p1Cal.neutralHipX - p1Cal.frameW * 0.5) < p1Cal.frameW * 0.1
      const maxU = isWideSolo
        ? clamp((p1Cal.frameW * 0.43) / Math.max(120, p1Cal.H), 0.72, 1.25)
        : clamp((p1Cal.frameW * 0.225) / Math.max(120, p1Cal.H), 0.48, 0.72)

      const vMin = prev.config.lowImpact ? 0.42 : 0.14
      const vMax = 0.93
      const wavePattern = wave % 3 // 0 = scatter swarm, 1 = sweeping rain, 2 = cross-fly
      const cols = Math.min(5, Math.max(3, Math.ceil(Math.sqrt(waveKinds.length * 1.4))))
      const rows = Math.max(2, Math.ceil(waveKinds.length / cols))
      // Shuffle grid slots so traps and gold bugs distribute unpredictably across the whole space
      const slots: { c: number; r: number }[] = []
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) slots.push({ c, r })
      }
      for (let i = slots.length - 1; i > 0; i--) {
        const j = Math.floor(rng.next() * (i + 1))
        const tmp = slots[i]
        slots[i] = slots[j]
        slots[j] = tmp
      }

      for (let i = 0; i < waveKinds.length; i++) {
        spawnCounter += 1
        const kind = waveKinds[i]
        const slot = slots[i % slots.length]
        const cellU = (2 * maxU) / cols
        const cellV = (vMax - vMin) / rows
        const u = clamp(-maxU + (slot.c + 0.5) * cellU + (rng.next() - 0.5) * cellU * 0.55, -maxU, maxU)
        const v = clamp(vMin + (slot.r + 0.5) * cellV + (rng.next() - 0.5) * cellV * 0.55, vMin, vMax)
        const sp =
          BUG_TUNING.speedScale[diff] *
          (kind === 'gold-bug' ? 0.42 : kind === 'butterfly' ? 0.26 : 0.3) *
          (1 + Math.min(0.35, (wave - 1) * 0.08))
        let vu: number
        let vv: number
        if (wavePattern === 1) {
          vu = (rng.next() - 0.5) * sp * 0.9
          vv = -sp * (0.65 + rng.next() * 0.35)
        } else if (wavePattern === 2) {
          vu = (i % 2 === 0 ? 1 : -1) * sp * 0.95
          vv = (rng.next() - 0.5) * sp * 0.65
        } else {
          const ang = rng.next() * Math.PI * 2
          vu = Math.cos(ang) * sp
          vv = Math.sin(ang) * sp * 0.7
        }

        for (const lane of LANES) {
          if (lanes[lane].critters.length < BUG_TUNING.maxActive) {
            lanes[lane].critters.push({
              id: `${lane}-w${wave}-c-${spawnCounter}`,
              kind,
              u: lane === 'P1' ? u : -u,
              v,
              vu: lane === 'P1' ? vu : -vu,
              vv,
              spawnMs: timeMs,
              expireMs: timeMs + lifeMs,
              alive: true,
            })
          }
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
      const wideSolo = lane === 'P1' && Math.abs(cal.neutralHipX - cal.frameW * 0.5) < cal.frameW * 0.1
      const laneOk = (x: number) => (wideSolo ? true : lane === 'P1' ? x < cal.frameW * 0.5 : x > cal.frameW * 0.5)
      const hitR = BUG_TUNING.hitRadiusH * cal.H
      const boundU = wideSolo
        ? clamp((cal.frameW * 0.44) / Math.max(120, cal.H), 0.74, 1.28)
        : clamp((cal.frameW * 0.23) / Math.max(120, cal.H), 0.5, 0.74)

      // Move critters softly across the full spread bounds
      for (const c of ls.critters) {
        c.u += c.vu * dtS
        c.v += c.vv * dtS
        if (c.u < -boundU || c.u > boundU) {
          c.u = clamp(c.u, -boundU, boundU)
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
          const pt = pf.j[limb].ok ? pf.j[limb] : pf.display[limb]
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
      state: { ...prev, rngState: rng.state(), timeMs, wave, waveStartMs, nextSpawnMs, spawnCounter, lanes, finished: timeUp },
      events,
      result,
    }
  },
}
