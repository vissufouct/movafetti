import type { Calibration } from '../core/calibration'
import { fromLocal } from '../core/calibration'
import { clamp, dist } from '../core/geometry'
import { makeRng } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameInput, Lane, PlayerFrame, Result, Vec } from '../core/types'
import { LANES } from '../core/types'

export const FRUIT_TUNING = {
  durationMs: 45_000,
  waveEveryMs: { easy: 1700, standard: 1350, expert: 1080 } as Record<Difficulty, number>,
  gravityH: 0.88,
  fruitRadiusH: 0.072,
  /** Generous swipe radius (in calibrated H units) for joyful slicing. */
  sliceRadiusH: { easy: 0.14, standard: 0.115, expert: 0.095 } as Record<Difficulty, number>,
  /** Minimum wrist movement speed (H/s) to count as an active katana slash. */
  minSwipeSpeedH: 0.32,
  bombPenalty: 25,
  comboWindowMs: 320,
  comboBonusPerExtra: 10,
}

export type FruitKind = 'watermelon' | 'orange' | 'apple' | 'pineapple' | 'strawberry' | 'starfruit' | 'bomb'

export const FRUIT_SPECS: Record<FruitKind, { emoji: string; color: string; flesh: string; points: number; radiusScale: number }> = {
  watermelon: { emoji: '🍉', color: '#22c55e', flesh: '#ef4444', points: 10, radiusScale: 1.18 },
  orange: { emoji: '🍊', color: '#fb923c', flesh: '#f97316', points: 10, radiusScale: 1.0 },
  apple: { emoji: '🍎', color: '#ef4444', flesh: '#fef2f2', points: 10, radiusScale: 0.96 },
  pineapple: { emoji: '🍍', color: '#facc15', flesh: '#fde047', points: 15, radiusScale: 1.12 },
  strawberry: { emoji: '🍓', color: '#f43f5e', flesh: '#fb7185', points: 10, radiusScale: 0.9 },
  starfruit: { emoji: '⭐', color: '#ffd84d', flesh: '#fef08a', points: 30, radiusScale: 1.08 },
  bomb: { emoji: '💣', color: '#1e293b', flesh: '#ff3355', points: -25, radiusScale: 1.06 },
}

export type FruitItem = {
  id: string
  kind: FruitKind
  u: number
  v: number
  vu: number
  vv: number
  rot: number
  vrot: number
  sliced: boolean
}

export type SlicedHalf = {
  kind: FruitKind
  u: number
  v: number
  vu: number
  vv: number
  rot: number
  vrot: number
  side: -1 | 1
  bornMs: number
}

export type JuiceSplash = {
  u: number
  v: number
  color: string
  atMs: number
}

export type BladePoint = {
  x: number
  y: number
  atMs: number
}

export type FruitConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type FruitEvent =
  | { type: 'slice'; lane: Lane; kind: FruitKind; points: number; combo: number }
  | { type: 'bomb'; lane: Lane; penalty: number }
  | { type: 'finish'; result: Result }

export type FruitLaneState = {
  score: number
  fruitsSliced: number
  bombsHit: number
  bestCombo: number
  items: FruitItem[]
  halves: SlicedHalf[]
  splashes: JuiceSplash[]
  /** Recent wrist positions in display px for glowing katana ribbon rendering + segment intersection. */
  lTrail: BladePoint[]
  rTrail: BladePoint[]
  comboCount: number
  comboUntilMs: number
  lastBombMs: number
  lastBombPos: { u: number; v: number } | null
  lastPopup: { text: string; color: string; u: number; v: number; atMs: number } | null
}

export type FruitState = {
  config: FruitConfig
  seed: number
  rngState: number
  timeMs: number
  nextWaveMs: number
  waveCounter: number
  lanes: Record<Lane, FruitLaneState>
  finished: boolean
}

const freshLane = (): FruitLaneState => ({
  score: 0,
  fruitsSliced: 0,
  bombsHit: 0,
  bestCombo: 0,
  items: [],
  halves: [],
  splashes: [],
  lTrail: [],
  rTrail: [],
  comboCount: 0,
  comboUntilMs: -Infinity,
  lastBombMs: -Infinity,
  lastBombPos: null,
  lastPopup: null,
})

/** Shortest distance from point `p` to line segment `a->b` (prevents fast swipes tunneling through fruits). */
function distPointToSeg(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq < 1e-4) return dist(p, a)
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1)
  return dist(p, { x: a.x + dx * t, y: a.y + dy * t })
}

export function validateFruitPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  const shY =
    frame.j.lShoulder.ok && frame.j.rShoulder.ok
      ? (frame.j.lShoulder.y + frame.j.rShoulder.y) / 2
      : cal.neutralHipY - cal.limbs.torso
  const lOut = frame.j.lWrist.ok && (frame.j.lWrist.y < shY + 0.08 * cal.H || Math.abs(frame.j.lWrist.x - cal.neutralHipX) > 0.25 * cal.H)
  const rOut = frame.j.rWrist.ok && (frame.j.rWrist.y < shY + 0.08 * cal.H || Math.abs(frame.j.rWrist.x - cal.neutralHipX) > 0.25 * cal.H)
  return Boolean(lOut || rOut)
}

const REGULAR_FRUITS: readonly FruitKind[] = ['watermelon', 'orange', 'apple', 'pineapple', 'strawberry']

function spawnFruitWave(
  rng: ReturnType<typeof makeRng>,
  diff: Difficulty,
  waveIdx: number,
): Omit<FruitItem, 'id'>[] {
  const baseCount = diff === 'easy' ? 2 : diff === 'expert' ? 4 : 3
  const count = Math.min(5, baseCount + (waveIdx % 3 === 0 ? 1 : 0))
  const out: Omit<FruitItem, 'id'>[] = []
  const bombChance = diff === 'easy' ? 0.14 : diff === 'expert' ? 0.24 : 0.18
  let bombsInWave = 0

  for (let i = 0; i < count; i++) {
    let kind: FruitKind
    const r = rng.next()
    if (waveIdx >= 2 && bombsInWave === 0 && r < bombChance) {
      kind = 'bomb'
      bombsInWave += 1
    } else if (r > 0.91) {
      kind = 'starfruit'
    } else {
      kind = REGULAR_FRUITS[rng.int(REGULAR_FRUITS.length)]
    }
    // Launch from ALL 4 directions (top drop, bottom toss-up, left lob, right lob)
    const dirRoll = rng.int(4)
    let u = 0
    let v = 0
    let vu = 0
    let vv = 0
    if (dirRoll === 0) {
      // From top
      u = -0.34 + rng.next() * 0.68
      v = 1.12 + i * 0.1
      const targetU = -0.24 + rng.next() * 0.48
      vu = clamp((targetU - u) * 0.42, -0.26, 0.26)
      vv = -(0.12 + rng.next() * 0.14)
    } else if (dirRoll === 1) {
      // From bottom (classic Fruit Ninja arc)
      u = -0.32 + rng.next() * 0.64
      v = -0.05 - i * 0.04
      const targetU = -0.2 + rng.next() * 0.4
      const apexV = 0.86 + rng.next() * 0.26
      vv = Math.sqrt(2 * FRUIT_TUNING.gravityH * apexV)
      const flightS = (2 * vv) / FRUIT_TUNING.gravityH
      vu = clamp((targetU - u) / Math.max(0.8, flightS * 0.65), -0.38, 0.38)
    } else if (dirRoll === 2) {
      // From left side lobbing across
      u = -0.44 - i * 0.04
      v = 0.45 + rng.next() * 0.36
      vu = 0.44 + rng.next() * 0.22
      vv = 0.38 + rng.next() * 0.26
    } else {
      // From right side lobbing across
      u = 0.44 + i * 0.04
      v = 0.45 + rng.next() * 0.36
      vu = -(0.44 + rng.next() * 0.22)
      vv = 0.38 + rng.next() * 0.26
    }
    out.push({
      kind,
      u,
      v,
      vu,
      vv,
      rot: rng.next() * Math.PI * 2,
      vrot: (rng.next() < 0.5 ? -1 : 1) * (2.2 + rng.next() * 3.2),
      sliced: false,
    })
  }
  return out
}

export const fruitSliceGame: Game<FruitState, GameInput, FruitConfig, FruitEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    return {
      config,
      seed,
      rngState: rng.state(),
      timeMs: 0,
      nextWaveMs: 550,
      waveCounter: 0,
      lanes: { P1: freshLane(), P2: freshLane() },
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const dtS = dtMs / 1000
    const rng = makeRng(prev.rngState)
    const events: FruitEvent[] = []
    const diff = prev.config.difficulty
    const durationMs = prev.config.timeLimitMs ?? FRUIT_TUNING.durationMs

    const lanes: Record<Lane, FruitLaneState> = {
      P1: {
        ...prev.lanes.P1,
        items: prev.lanes.P1.items.map((x) => ({ ...x })),
        halves: prev.lanes.P1.halves.map((x) => ({ ...x })),
        splashes: [...prev.lanes.P1.splashes],
        lTrail: [...prev.lanes.P1.lTrail],
        rTrail: [...prev.lanes.P1.rTrail],
      },
      P2: {
        ...prev.lanes.P2,
        items: prev.lanes.P2.items.map((x) => ({ ...x })),
        halves: prev.lanes.P2.halves.map((x) => ({ ...x })),
        splashes: [...prev.lanes.P2.splashes],
        lTrail: [...prev.lanes.P2.lTrail],
        rTrail: [...prev.lanes.P2.rTrail],
      },
    }

    let nextWaveMs = prev.nextWaveMs
    let waveCounter = prev.waveCounter

    if (timeMs >= nextWaveMs && timeMs + 1600 < durationMs) {
      waveCounter += 1
      nextWaveMs = timeMs + FRUIT_TUNING.waveEveryMs[diff]
      const wave = spawnFruitWave(rng, diff, waveCounter)
      for (const lane of LANES) {
        wave.forEach((w, idx) => {
          lanes[lane].items.push({
            ...w,
            id: `${lane}-fr-${waveCounter}-${idx}`,
            u: lane === 'P1' ? w.u : -w.u,
            vu: lane === 'P1' ? w.vu : -w.vu,
          })
        })
      }
    }

    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null

    for (const lane of LANES) {
      const ls = lanes[lane]
      const cal = prev.config.calibrations[lane]
      const pf = latestFrame?.players[lane] ?? null

      // Reset expired combo window
      if (timeMs > ls.comboUntilMs) ls.comboCount = 0

      // 1. Update katana trails on both wrists and collect active slash segments
      const slashes: { a: Vec; b: Vec; angle: number }[] = []
      const pushWrist = (trail: BladePoint[], pt: { x: number; y: number; ok: boolean } | undefined) => {
        if (pt && pt.ok) {
          const prevPt = trail.length > 0 ? trail[trail.length - 1] : null
          trail.push({ x: pt.x, y: pt.y, atMs: timeMs })
          if (prevPt) {
            const segDt = Math.max(0.016, (timeMs - prevPt.atMs) / 1000)
            const speedH = dist(prevPt, pt) / (cal.H * segDt)
            if (speedH >= FRUIT_TUNING.minSwipeSpeedH || prev.config.lowImpact) {
              slashes.push({ a: prevPt, b: pt, angle: Math.atan2(pt.y - prevPt.y, pt.x - prevPt.x) })
            }
          }
        }
        // Keep a crisp ~200 ms neon ribbon
        while (trail.length > 0 && timeMs - trail[0].atMs > 200) trail.shift()
        if (trail.length > 10) trail.splice(0, trail.length - 10)
      }

      if (pf && pf.valid) {
        pushWrist(ls.lTrail, pf.j.lWrist.ok ? pf.j.lWrist : pf.display.lWrist)
        pushWrist(ls.rTrail, pf.j.rWrist.ok ? pf.j.rWrist : pf.display.rWrist)
      } else {
        while (ls.lTrail.length > 0 && timeMs - ls.lTrail[0].atMs > 200) ls.lTrail.shift()
        while (ls.rTrail.length > 0 && timeMs - ls.rTrail[0].atMs > 200) ls.rTrail.shift()
      }

      // 2. Step fruit parabolic physics & test katana slashes
      const baseSliceR = FRUIT_TUNING.sliceRadiusH[diff] * cal.H
      for (const it of ls.items) {
        it.vv -= FRUIT_TUNING.gravityH * dtS
        it.u += it.vu * dtS
        it.v += it.vv * dtS
        it.rot += it.vrot * dtS

        if (!it.sliced && slashes.length > 0 && it.v >= 0.05) {
          const spec = FRUIT_SPECS[it.kind]
          const pos = fromLocal(cal, it.u, it.v)
          const r = baseSliceR * spec.radiusScale
          for (const sl of slashes) {
            if (distPointToSeg(pos, sl.a, sl.b) <= r) {
              it.sliced = true
              if (it.kind === 'bomb') {
                ls.score = Math.max(0, ls.score - FRUIT_TUNING.bombPenalty)
                ls.bombsHit += 1
                ls.comboCount = 0
                ls.lastBombMs = timeMs
                ls.lastBombPos = { u: it.u, v: it.v }
                ls.lastPopup = { text: `💣 -${FRUIT_TUNING.bombPenalty}`, color: '#ff3355', u: it.u, v: it.v, atMs: timeMs }
                events.push({ type: 'bomb', lane, penalty: FRUIT_TUNING.bombPenalty })
              } else {
                ls.fruitsSliced += 1
                ls.comboCount = timeMs <= ls.comboUntilMs ? ls.comboCount + 1 : 1
                ls.comboUntilMs = timeMs + FRUIT_TUNING.comboWindowMs
                ls.bestCombo = Math.max(ls.bestCombo, ls.comboCount)
                const comboBonus = ls.comboCount >= 3 ? FRUIT_TUNING.comboBonusPerExtra : 0
                const pts = spec.points + comboBonus
                ls.score += pts
                ls.splashes.push({ u: it.u, v: it.v, color: spec.flesh, atMs: timeMs })
                // Spawn two tumbling fruit halves flying apart perpendicular to slash
                for (const side of [-1, 1] as const) {
                  ls.halves.push({
                    kind: it.kind,
                    u: it.u,
                    v: it.v,
                    vu: it.vu + side * (0.22 + rng.next() * 0.14),
                    vv: Math.max(0.18, it.vv * 0.6 + 0.15),
                    rot: it.rot,
                    vrot: side * (5 + rng.next() * 3),
                    side,
                    bornMs: timeMs,
                  })
                }
                ls.lastPopup = {
                  text: ls.comboCount >= 3 ? `🔥 ${ls.comboCount}× COMBO! +${pts}` : `+${pts}`,
                  color: ls.comboCount >= 3 || it.kind === 'starfruit' ? '#ffd84d' : '#34d399',
                  u: it.u,
                  v: it.v,
                  atMs: timeMs,
                }
                events.push({ type: 'slice', lane, kind: it.kind, points: pts, combo: ls.comboCount })
              }
              break
            }
          }
        }
      }

      // 3. Step tumbling sliced halves & prune old splashes/items
      for (const h of ls.halves) {
        h.vv -= FRUIT_TUNING.gravityH * 1.15 * dtS
        h.u += h.vu * dtS
        h.v += h.vv * dtS
        h.rot += h.vrot * dtS
      }
      ls.items = ls.items.filter((it) => !it.sliced && Math.abs(it.u) < 0.7 && (it.v > -0.25 || it.vv > 0))
      ls.halves = ls.halves.filter((h) => h.v > -0.25 && timeMs - h.bornMs < 1400)
      ls.splashes = ls.splashes.filter((s) => timeMs - s.atMs < 900)
    }

    const timeUp = timeMs >= durationMs
    let result: Result | undefined
    if (timeUp) {
      let winner: Result['winner'] = 'draw'
      let reason = ''
      if (lanes.P1.score > lanes.P2.score) {
        winner = 'P1'
        reason = `P1 out-sliced P2 (${lanes.P1.score}–${lanes.P2.score}).`
      } else if (lanes.P2.score > lanes.P1.score) {
        winner = 'P2'
        reason = `P2 out-sliced P1 (${lanes.P2.score}–${lanes.P1.score}).`
      } else if (lanes.P1.fruitsSliced > lanes.P2.fruitsSliced) {
        winner = 'P1'
        reason = `Tied on score (${lanes.P1.score}) — P1 sliced more fruit!`
      } else if (lanes.P2.fruitsSliced > lanes.P1.fruitsSliced) {
        winner = 'P2'
        reason = `Tied on score (${lanes.P2.score}) — P2 sliced more fruit!`
      } else {
        winner = 'draw'
        reason = `Tied at ${lanes.P1.score} points each!`
      }
      result = {
        winner,
        reason,
        scores: { P1: lanes.P1.score, P2: lanes.P2.score },
        stats: {
          P1: { fruitsSliced: lanes.P1.fruitsSliced, bestCombo: lanes.P1.bestCombo, bombsHit: lanes.P1.bombsHit },
          P2: { fruitsSliced: lanes.P2.fruitsSliced, bestCombo: lanes.P2.bestCombo, bombsHit: lanes.P2.bombsHit },
        },
      }
      events.push({ type: 'finish', result })
    }

    return {
      state: { ...prev, rngState: rng.state(), timeMs, nextWaveMs, waveCounter, lanes, finished: timeUp },
      events,
      result,
    }
  },
}
