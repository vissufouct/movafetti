import type { Calibration } from '../core/calibration'
import { fromLocal, toLocal } from '../core/calibration'
import { dist, roundHalfUp } from '../core/geometry'
import { makeRng, shuffle } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameInput, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'
import { LASER_TUNING } from './laser-dodge'

export const RHYTHM_TUNING = {
  countInBeats: 4,
  playableBeats: 96,
  totalCues: 48,
  bpm: { easy: 84, standard: 100, expert: 120 } as Record<Difficulty, number>,
  perfectMs: 80,
  goodMs: { easy: 230, standard: 180, expert: 140 } as Record<Difficulty, number>,
  spawnAheadBeats: 2,
  targetRadiusH: 0.1,
  clapOpenH: 0.35,
  clapCloseH: 0.15,
  lowTouchV: 0.42,
  lowTouchResetV: 0.5,
  coopMinPct: 75,
  coopMinStreak: 8,
}

export type RhythmCueKind = 'punch' | 'kick' | 'clap' | 'duck' | 'low-touch'
export type RhythmGrade = 'perfect' | 'good' | 'miss'

export type ChartCue = {
  id: string
  index: number
  beat: number
  beatMs: number
  spawnMs: number
  kind: RhythmCueKind
  /** Side of wrist/ankle for punch/kick (for P1; reflected for P2). */
  side: 'l' | 'r'
  /** Target position in P1 local (u, v) coordinates; P2 mirrors u -> -u. */
  u: number
  v: number
}

export type RhythmConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  coop: boolean
  /** Positive offset adds time to measured onset (PRD §4 G3). */
  timingOffsetMs: number
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type RhythmEvent =
  | { type: 'judge'; lane: Lane; cueId: string; grade: RhythmGrade; points: number; timing: 'early' | 'late' | 'on-time' }
  | { type: 'finish'; result: Result }

export type RhythmLaneState = {
  points: number
  perfects: number
  goods: number
  misses: number
  streak: number
  longestStreak: number
  settled: Record<string, { grade: RhythmGrade; points: number; timing: 'early' | 'late' | 'on-time'; atMs: number }>
  /** Edge-trigger trackers so held limbs cannot retrigger. */
  wasOutsideTarget: Record<string, boolean>
  clapArmed: boolean
  duckArmed: boolean
  lowTouchArmed: boolean
  lastFeedback: { grade: RhythmGrade; timing: 'early' | 'late' | 'on-time'; atMs: number } | null
}

export type RhythmState = {
  config: RhythmConfig
  seed: number
  bpm: number
  beatMs: number
  chart: ChartCue[]
  timeMs: number
  lanes: Record<Lane, RhythmLaneState>
  sharedStreak: number
  bestSharedStreak: number
  coopSettledIdx: number
  finished: boolean
}

/**
 * Build the 48-judgement chart (24 wrist strikes, 12 ankle taps, 6 claps, 6 ducks)
 * spaced every 2 beats across 96 playable beats after a 4-beat count-in.
 */
export function buildRhythmChart(difficulty: Difficulty, lowImpact: boolean, seed: number): ChartCue[] {
  const rng = makeRng(seed)
  const bpm = RHYTHM_TUNING.bpm[difficulty]
  const beatDur = 60_000 / bpm

  const rawKinds: RhythmCueKind[] = [
    ...Array<RhythmCueKind>(24).fill('punch'),
    ...Array<RhythmCueKind>(12).fill(lowImpact ? 'punch' : 'kick'),
    ...Array<RhythmCueKind>(6).fill('clap'),
    ...Array<RhythmCueKind>(6).fill(lowImpact ? 'low-touch' : 'duck'),
  ]
  const kinds = shuffle(rawKinds, rng)

  return kinds.map((kind, i) => {
    const beat = RHYTHM_TUNING.countInBeats + i * 2
    const beatMs = beat * beatDur
    const spawnMs = (beat - RHYTHM_TUNING.spawnAheadBeats) * beatDur
    const side: 'l' | 'r' = i % 2 === 0 ? 'r' : 'l'
    let u = side === 'r' ? 0.24 : -0.24
    let v = 0.72
    if (kind === 'punch') {
      v = i % 3 === 0 ? 0.84 : i % 3 === 1 ? 0.68 : 0.56
    } else if (kind === 'kick') {
      u = side === 'r' ? 0.2 : -0.2
      v = 0.22
    } else if (kind === 'clap') {
      u = 0
      v = 0.72
    } else if (kind === 'duck') {
      u = 0
      v = LASER_TUNING.duckBeamV
    } else {
      u = 0
      v = RHYTHM_TUNING.lowTouchV
    }
    return { id: `cue-${i}`, index: i, beat, beatMs, spawnMs, kind, side, u, v }
  })
}

/**
 * Pure judgement function for A08:
 * Standard: |err| <= 80 -> 100 (perfect), <= 180 -> 60 (good), > 180 -> 0 (miss).
 */
export function judgeRhythmError(
  errorMs: number,
  difficulty: Difficulty,
): { grade: RhythmGrade; points: number; timing: 'early' | 'late' | 'on-time' } {
  const abs = Math.abs(errorMs)
  const goodWindow = RHYTHM_TUNING.goodMs[difficulty]
  const timing: 'early' | 'late' | 'on-time' = abs <= 25 ? 'on-time' : errorMs < 0 ? 'early' : 'late'
  if (abs <= RHYTHM_TUNING.perfectMs) return { grade: 'perfect', points: 100, timing }
  if (abs <= goodWindow) return { grade: 'good', points: 60, timing }
  return { grade: 'miss', points: 0, timing }
}

/** Target centre in display pixels for a given lane (reflected for P2). */
export function cueTargetPx(cue: ChartCue, lane: Lane, cal: Calibration) {
  const u = lane === 'P1' ? cue.u : -cue.u
  // Clamp to safe margin inside the lane and away from HUD/centre divider
  const raw = fromLocal(cal, u, cue.v)
  const minX = lane === 'P1' ? cal.frameW * 0.06 : cal.frameW * 0.56
  const maxX = lane === 'P1' ? cal.frameW * 0.44 : cal.frameW * 0.94
  const minY = cal.frameH * 0.16
  const maxY = cal.frameH * 0.86
  return {
    x: Math.min(maxX, Math.max(minX, raw.x)),
    y: Math.min(maxY, Math.max(minY, raw.y)),
  }
}

export function cueSideForLane(cue: ChartCue, lane: Lane): 'l' | 'r' {
  if (lane === 'P1') return cue.side
  return cue.side === 'l' ? 'r' : 'l'
}

/** Bar-boundary resume helper (PRD §4 G3): rewind match time to start of current 4-beat bar. */
export function barBoundaryBefore(timeMs: number, bpm: number): number {
  const barMs = (60_000 / bpm) * 4
  return Math.max(0, Math.floor(timeMs / barMs) * barMs)
}

export function validateRhythmPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  const target = fromLocal(cal, cal.lane === 'P1' ? 0.24 : -0.24, 0.72)
  const r = RHYTHM_TUNING.targetRadiusH * cal.H * 1.4
  if (frame.j.lWrist.ok && dist(frame.j.lWrist, target) <= r) return true
  if (frame.j.rWrist.ok && dist(frame.j.rWrist, target) <= r) return true
  return false
}

const freshLane = (): RhythmLaneState => ({
  points: 0,
  perfects: 0,
  goods: 0,
  misses: 0,
  streak: 0,
  longestStreak: 0,
  settled: {},
  wasOutsideTarget: {},
  clapArmed: true,
  duckArmed: true,
  lowTouchArmed: true,
  lastFeedback: null,
})

export const rhythmStrikeGame: Game<RhythmState, GameInput, RhythmConfig, RhythmEvent> = {
  start(config, seed) {
    const bpm = RHYTHM_TUNING.bpm[config.difficulty]
    const fullChart = buildRhythmChart(config.difficulty, config.lowImpact, seed)
    const chart =
      config.timeLimitMs !== undefined
        ? fullChart.filter((c) => c.beatMs <= config.timeLimitMs! - 400)
        : fullChart
    const safeChart = chart.length > 0 ? chart : fullChart.slice(0, 1)
    return {
      config,
      seed,
      bpm,
      beatMs: 60_000 / bpm,
      chart: safeChart,
      timeMs: 0,
      lanes: { P1: freshLane(), P2: freshLane() },
      sharedStreak: 0,
      bestSharedStreak: 0,
      coopSettledIdx: 0,
      finished: false,
    }
  },

  tick(prev, input, timeMs, _dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const events: RhythmEvent[] = []
    const goodWindow = RHYTHM_TUNING.goodMs[prev.config.difficulty]
    const lanes: Record<Lane, RhythmLaneState> = {
      P1: {
        ...prev.lanes.P1,
        settled: { ...prev.lanes.P1.settled },
        wasOutsideTarget: { ...prev.lanes.P1.wasOutsideTarget },
      },
      P2: {
        ...prev.lanes.P2,
        settled: { ...prev.lanes.P2.settled },
        wasOutsideTarget: { ...prev.lanes.P2.wasOutsideTarget },
      },
    }

    const frames: FrameInput[] = input.frames

    for (const lane of LANES) {
      const ls = lanes[lane]
      const cal = prev.config.calibrations[lane]
      const wideSolo = lane === 'P1' && Math.abs(cal.neutralHipX - cal.frameW * 0.5) < cal.frameW * 0.1
      const laneOk = (x: number) => (wideSolo ? true : lane === 'P1' ? x < cal.frameW * 0.5 : x > cal.frameW * 0.5)

      for (const fr of frames) {
        const pf = fr.players[lane]
        if (!pf || !pf.valid) continue
        const j = pf.j
        const effT = fr.t + prev.config.timingOffsetMs

        // Update edge-trigger arming for clap, duck, low-touch
        let clapTriggered = false
        if (j.lWrist.ok && j.rWrist.ok) {
          const sep = dist(j.lWrist, j.rWrist) / cal.H
          if (sep > RHYTHM_TUNING.clapOpenH) ls.clapArmed = true
          else if (ls.clapArmed && sep < RHYTHM_TUNING.clapCloseH) {
            clapTriggered = true
            ls.clapArmed = false
          }
        }

        let duckTriggered = false
        if (j.nose.ok) {
          const v = toLocal(cal, j.nose).v
          if (v + LASER_TUNING.duckHeadAllowance > LASER_TUNING.duckBeamV) ls.duckArmed = true
          else if (ls.duckArmed && v + LASER_TUNING.duckHeadAllowance <= LASER_TUNING.duckBeamV) {
            duckTriggered = true
            ls.duckArmed = false
          }
        }

        let lowTouchTriggered = false
        if (j.lWrist.ok && j.rWrist.ok) {
          const lv = toLocal(cal, j.lWrist).v
          const rv = toLocal(cal, j.rWrist).v
          if (lv >= RHYTHM_TUNING.lowTouchResetV && rv >= RHYTHM_TUNING.lowTouchResetV) ls.lowTouchArmed = true
          else if (ls.lowTouchArmed && lv <= RHYTHM_TUNING.lowTouchV && rv <= RHYTHM_TUNING.lowTouchV) {
            lowTouchTriggered = true
            ls.lowTouchArmed = false
          }
        }

        // One physical action can satisfy only one event per sample
        let consumedThisFrame = false
        for (const cue of prev.chart) {
          if (ls.settled[cue.id]) continue
          if (effT < cue.beatMs - goodWindow || effT > cue.beatMs + goodWindow) {
            // Still update outside-target state for spawned cues so held limbs don't retrigger
            if (fr.t >= cue.spawnMs && (cue.kind === 'punch' || cue.kind === 'kick')) {
              const side = cueSideForLane(cue, lane)
              const limb = cue.kind === 'punch' ? (side === 'l' ? j.lWrist : j.rWrist) : (side === 'l' ? j.lAnkle : j.rAnkle)
              if (limb.ok && laneOk(limb.x)) {
                const target = cueTargetPx(cue, lane, cal)
                if (dist(limb, target) > RHYTHM_TUNING.targetRadiusH * cal.H) {
                  ls.wasOutsideTarget[cue.id] = true
                }
              }
            }
            continue
          }
          if (consumedThisFrame) continue

          let hit = false
          if (cue.kind === 'punch' || cue.kind === 'kick') {
            const side = cueSideForLane(cue, lane)
            const limb = cue.kind === 'punch' ? (side === 'l' ? j.lWrist : j.rWrist) : (side === 'l' ? j.lAnkle : j.rAnkle)
            if (limb.ok && laneOk(limb.x)) {
              const target = cueTargetPx(cue, lane, cal)
              const inside = dist(limb, target) <= RHYTHM_TUNING.targetRadiusH * cal.H
              const wasOut = ls.wasOutsideTarget[cue.id] ?? true
              if (inside && wasOut) {
                hit = true
                ls.wasOutsideTarget[cue.id] = false
              } else if (!inside) {
                ls.wasOutsideTarget[cue.id] = true
              }
            }
          } else if (cue.kind === 'clap') {
            hit = clapTriggered
          } else if (cue.kind === 'duck') {
            hit = duckTriggered
          } else if (cue.kind === 'low-touch') {
            hit = lowTouchTriggered
          }

          if (hit) {
            consumedThisFrame = true
            const res = judgeRhythmError(effT - cue.beatMs, prev.config.difficulty)
            ls.settled[cue.id] = { ...res, atMs: timeMs }
            ls.points += res.points
            if (res.grade === 'perfect') ls.perfects += 1
            else if (res.grade === 'good') ls.goods += 1
            ls.streak += 1
            ls.longestStreak = Math.max(ls.longestStreak, ls.streak)
            ls.lastFeedback = { grade: res.grade, timing: res.timing, atMs: timeMs }
            events.push({ type: 'judge', lane, cueId: cue.id, ...res })
          }
        }
      }

      // Expire missed cues whose window has closed
      for (const cue of prev.chart) {
        if (ls.settled[cue.id]) continue
        if (timeMs + prev.config.timingOffsetMs > cue.beatMs + goodWindow) {
          ls.settled[cue.id] = { grade: 'miss', points: 0, timing: 'late', atMs: timeMs }
          ls.misses += 1
          ls.streak = 0
          ls.lastFeedback = { grade: 'miss', timing: 'late', atMs: timeMs }
          events.push({ type: 'judge', lane, cueId: cue.id, grade: 'miss', points: 0, timing: 'late' })
        }
      }
    }

    // Update Co-op shared combo in strict cue order
    let sharedStreak = prev.sharedStreak
    let bestSharedStreak = prev.bestSharedStreak
    let coopSettledIdx = prev.coopSettledIdx
    while (coopSettledIdx < prev.chart.length) {
      const cue = prev.chart[coopSettledIdx]
      const s1 = lanes.P1.settled[cue.id]
      const s2 = lanes.P2.settled[cue.id]
      if (!s1 || !s2) break
      if (s1.grade !== 'miss' && s2.grade !== 'miss') {
        sharedStreak += 1
        bestSharedStreak = Math.max(bestSharedStreak, sharedStreak)
      } else {
        sharedStreak = 0
      }
      coopSettledIdx += 1
    }

    // Check end of chart (all 48 cues settled for both lanes) OR circuit time limit
    const timeUp = prev.config.timeLimitMs !== undefined && timeMs >= prev.config.timeLimitMs
    const allDone =
      timeUp ||
      (prev.chart.length > 0 &&
        Object.keys(lanes.P1.settled).length >= prev.chart.length &&
        Object.keys(lanes.P2.settled).length >= prev.chart.length)

    let result: Result | undefined
    if (allDone) {
      const maxPts = prev.chart.length * 100
      const acc1 = roundHalfUp((lanes.P1.points / maxPts) * 100)
      const acc2 = roundHalfUp((lanes.P2.points / maxPts) * 100)

      if (prev.config.coop) {
        const combinedPct = ((lanes.P1.points + lanes.P2.points) / (maxPts * 2)) * 100
        const ok = combinedPct >= RHYTHM_TUNING.coopMinPct && bestSharedStreak >= RHYTHM_TUNING.coopMinStreak
        result = {
          winner: ok ? 'team-success' : 'team-retry',
          reason: ok
            ? `Team cleared! ${roundHalfUp(combinedPct)}% combined accuracy and ${bestSharedStreak}× shared streak.`
            : `Need ≥75% combined (${roundHalfUp(combinedPct)}%) and ≥8 shared streak (${bestSharedStreak}×).`,
          scores: { P1: lanes.P1.points, P2: lanes.P2.points },
          stats: {
            P1: { accuracy: acc1, longestStreak: lanes.P1.longestStreak, perfects: lanes.P1.perfects },
            P2: { accuracy: acc2, longestStreak: lanes.P2.longestStreak, perfects: lanes.P2.perfects },
          },
        }
      } else {
        let winner: Result['winner'] = 'draw'
        let reason = ''
        if (lanes.P1.points > lanes.P2.points) {
          winner = 'P1'
          reason = `P1 scored higher (${lanes.P1.points}–${lanes.P2.points}).`
        } else if (lanes.P2.points > lanes.P1.points) {
          winner = 'P2'
          reason = `P2 scored higher (${lanes.P2.points}–${lanes.P1.points}).`
        } else if (lanes.P1.perfects > lanes.P2.perfects) {
          winner = 'P1'
          reason = `Points tied (${lanes.P1.points}); P1 had more Perfect hits (${lanes.P1.perfects}–${lanes.P2.perfects}).`
        } else if (lanes.P2.perfects > lanes.P1.perfects) {
          winner = 'P2'
          reason = `Points tied (${lanes.P2.points}); P2 had more Perfect hits (${lanes.P2.perfects}–${lanes.P1.perfects}).`
        } else {
          winner = 'draw'
          reason = `Tied at ${lanes.P1.points} points and ${lanes.P1.perfects} Perfects.`
        }
        result = {
          winner,
          reason,
          scores: { P1: lanes.P1.points, P2: lanes.P2.points },
          stats: {
            P1: { accuracy: acc1, longestStreak: lanes.P1.longestStreak, perfects: lanes.P1.perfects },
            P2: { accuracy: acc2, longestStreak: lanes.P2.longestStreak, perfects: lanes.P2.perfects },
          },
        }
      }
      events.push({ type: 'finish', result })
    }

    return {
      state: {
        ...prev,
        timeMs,
        lanes,
        sharedStreak,
        bestSharedStreak,
        coopSettledIdx,
        finished: allDone,
      },
      events,
      result,
    }
  },
}
