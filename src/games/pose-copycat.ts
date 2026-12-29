import type { Calibration } from '../core/calibration'
import { toLocal } from '../core/calibration'
import { buildSkeleton, correctionFor, dimsOf, SEGMENT_JOINTS } from '../core/body'
import { circularMean, roundHalfUp } from '../core/geometry'
import { makeRng } from '../core/rng'
import { AR_POSE_OPTS, ARM_IDS, describe, limbsAwayFrom, SEGMENT_IDS, similarity, type Descriptor, type SegmentId } from '../core/similarity'
import type { Difficulty, FrameInput, Game, GameInput, Lane, PlayerFrame, Result } from '../core/types'
import { other } from '../core/types'
import { WALL_POSES } from './pose-wall'

export const COPYCAT_TUNING = {
  totalTurns: 6, // 3 scoring attempts each
  leaderTimeoutMs: 8000,
  leaderHoldMs: 2000,
  leaderStabilityMin: 90,
  leaderDistinctLimbs: 2,
  leaderDistinctDeg: 25,
  lockMeanWindowMs: 500,
  copyWindowMs: { easy: 6000, standard: 4000, expert: 3000 } as Record<Difficulty, number>,
  bestMeanWindowMs: 500,
  minCoverage: 0.8,
  feedbackMs: 2000,
  groundedAnkleMaxV: 0.12,
}

export type CopycatPhase = 'leader-hold' | 'follower-copy' | 'feedback'

export type CopycatConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  /** Reverse starting order on rematch (PRD §4 G4). */
  swapStarter?: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type CopycatEvent =
  | { type: 'turn-start'; turn: number; leader: Lane; follower: Lane }
  | { type: 'pose-locked'; turn: number; leader: Lane; fallback: boolean }
  | { type: 'turn-score'; turn: number; follower: Lane; points: number; correction: string | null }
  | { type: 'finish'; result: Result }

type LeaderSample = { t: number; desc: Descriptor }
type CopySample = { t: number; dt: number; sim: number | null; weakest: SegmentId | null }

export type CopycatState = {
  config: CopycatConfig
  seed: number
  rngState: number
  turn: number
  leader: Lane
  follower: Lane
  phase: CopycatPhase
  phaseStartMs: number
  timeMs: number
  /** Leader hold tracking. */
  holdStartMs: number | null
  holdAnchorDesc: Descriptor | null
  leaderSamples: LeaderSample[]
  /** Locked target descriptor (memory-only, discarded after the turn). */
  lockedTarget: Descriptor | null
  usedFallback: boolean
  /** Follower grading window samples. */
  copySamples: CopySample[]
  liveSim: number | null
  liveWeakest: SegmentId | null
  lastTurnPoints: number
  lastCorrection: string | null
  scores: Record<Lane, number>
  bestMatch: Record<Lane, number>
  finished: boolean
}

function gradedSegments(lowImpact: boolean): readonly SegmentId[] {
  return lowImpact ? (['torso', ...ARM_IDS] as const) : SEGMENT_IDS
}

/** Circular mean descriptor over samples in the last 500 ms. */
function meanDescriptor(samples: LeaderSample[], sinceMs: number, allowed: readonly SegmentId[]): Descriptor {
  const recent = samples.filter((s) => s.t >= sinceMs)
  const src = recent.length > 0 ? recent : samples
  const out: Descriptor = {}
  for (const id of allowed) {
    const vals = src.map((s) => s.desc[id]).filter((v): v is number => v !== undefined)
    if (vals.length > 0) out[id] = circularMean(vals)
  }
  return out
}

/**
 * Best continuous 500 ms time-weighted mean similarity within the follower's
 * copy window, requiring at least 80% reliable temporal coverage.
 */
export function bestCopyMean(samples: CopySample[], windowMs = COPYCAT_TUNING.bestMeanWindowMs): number {
  if (samples.length === 0) return 0
  let best = 0
  for (let i = 0; i < samples.length; i++) {
    const endT = samples[i].t
    const startT = endT - windowMs
    let wSum = 0
    let relMs = 0
    for (let j = i; j >= 0; j--) {
      if (samples[j].t < startT) break
      if (samples[j].sim !== null) {
        wSum += samples[j].sim! * samples[j].dt
        relMs += samples[j].dt
      }
    }
    if (relMs >= windowMs * COPYCAT_TUNING.minCoverage && relMs > 0) {
      const mean = wSum / relMs
      if (mean > best) best = mean
    }
  }
  return best
}

export function validateCopycatPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  const desc = describe(frame.hold, 0.03 * cal.H).desc
  return limbsAwayFrom(desc, cal.neutralDesc, COPYCAT_TUNING.leaderDistinctDeg) >= 2
}

export const poseCopycatGame: Game<CopycatState, GameInput, CopycatConfig, CopycatEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    const leader: Lane = config.swapStarter ? 'P2' : 'P1'
    return {
      config,
      seed,
      rngState: rng.state(),
      turn: 0,
      leader,
      follower: other(leader),
      phase: 'leader-hold',
      phaseStartMs: 0,
      timeMs: 0,
      holdStartMs: null,
      holdAnchorDesc: null,
      leaderSamples: [],
      lockedTarget: null,
      usedFallback: false,
      copySamples: [],
      liveSim: null,
      liveWeakest: null,
      lastTurnPoints: 0,
      lastCorrection: null,
      scores: { P1: 0, P2: 0 },
      bestMatch: { P1: 0, P2: 0 },
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const rng = makeRng(prev.rngState)
    const events: CopycatEvent[] = []
    const allowed = gradedSegments(prev.config.lowImpact)
    const minLimbs = prev.config.lowImpact ? 3 : 7
    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null

    if (prev.timeMs === 0 && prev.turn === 0 && prev.phase === 'leader-hold') {
      events.push({ type: 'turn-start', turn: 0, leader: prev.leader, follower: prev.follower })
    }

    if (prev.phase === 'leader-hold') {
      let holdStartMs = prev.holdStartMs
      let holdAnchorDesc = prev.holdAnchorDesc
      let leaderSamples = [...prev.leaderSamples]
      const pf = latestFrame?.players[prev.leader] ?? null
      const cal = prev.config.calibrations[prev.leader]

      if (pf && pf.valid) {
        const groundedOk =
          !prev.config.lowImpact ||
          (pf.j.lAnkle.ok &&
            pf.j.rAnkle.ok &&
            toLocal(cal, pf.j.lAnkle).v <= COPYCAT_TUNING.groundedAnkleMaxV &&
            toLocal(cal, pf.j.rAnkle).v <= COPYCAT_TUNING.groundedAnkleMaxV)

        const desc = describe(pf.hold, 0.03 * cal.H).desc
        const limbPool = prev.config.lowImpact ? ARM_IDS : undefined
        const distinct = limbsAwayFrom(desc, cal.neutralDesc, COPYCAT_TUNING.leaderDistinctDeg, limbPool)
        const selfCheck = similarity(desc, desc, { segments: allowed, minLimbs })

        if (groundedOk && selfCheck.valid && distinct >= COPYCAT_TUNING.leaderDistinctLimbs) {
          if (holdStartMs === null || !holdAnchorDesc) {
            holdStartMs = timeMs
            holdAnchorDesc = desc
            leaderSamples = [{ t: timeMs, desc }]
          } else {
            const stab = similarity(holdAnchorDesc, desc, { segments: allowed, minLimbs })
            if (!stab.valid || (stab.score ?? 0) < COPYCAT_TUNING.leaderStabilityMin) {
              // Restart hold if similarity to first sample falls below 90
              holdStartMs = timeMs
              holdAnchorDesc = desc
              leaderSamples = [{ t: timeMs, desc }]
            } else {
              leaderSamples.push({ t: timeMs, desc })
              while (leaderSamples.length > 0 && timeMs - leaderSamples[0].t > COPYCAT_TUNING.lockMeanWindowMs + 200) {
                leaderSamples.shift()
              }
            }
          }
        } else {
          holdStartMs = null
          holdAnchorDesc = null
          leaderSamples = []
        }
      }

      const heldEnough = holdStartMs !== null && timeMs - holdStartMs >= COPYCAT_TUNING.leaderHoldMs
      const timedOut = timeMs - prev.phaseStartMs >= COPYCAT_TUNING.leaderTimeoutMs

      if (heldEnough || timedOut) {
        let locked: Descriptor
        let fallback = false
        if (heldEnough) {
          locked = meanDescriptor(leaderSamples, timeMs - COPYCAT_TUNING.lockMeanWindowMs, allowed)
        } else {
          // Timeout fallback: authored G1 target so stalling gives no advantage
          fallback = true
          const pick = WALL_POSES[rng.int(WALL_POSES.length)]
          locked = prev.config.lowImpact && pick.lowImpactDesc ? pick.lowImpactDesc : pick.desc
        }
        events.push({ type: 'pose-locked', turn: prev.turn, leader: prev.leader, fallback })
        return {
          state: {
            ...prev,
            rngState: rng.state(),
            phase: 'follower-copy',
            phaseStartMs: timeMs,
            timeMs,
            holdStartMs: null,
            holdAnchorDesc: null,
            leaderSamples: [],
            lockedTarget: locked,
            usedFallback: fallback,
            copySamples: [],
            liveSim: null,
            liveWeakest: null,
          },
          events,
        }
      }

      return {
        state: {
          ...prev,
          rngState: rng.state(),
          timeMs,
          holdStartMs,
          holdAnchorDesc,
          leaderSamples,
        },
        events,
      }
    }

    if (prev.phase === 'follower-copy') {
      // Leader motion is completely ignored after lock (A09).
      const copyWindowMs = COPYCAT_TUNING.copyWindowMs[prev.config.difficulty]
      const copySamples = [...prev.copySamples]
      const pf = latestFrame?.players[prev.follower] ?? null
      const cal = prev.config.calibrations[prev.follower]
      let liveSim: number | null = prev.liveSim
      let liveWeakest: SegmentId | null = prev.liveWeakest

      if (pf && pf.valid && prev.lockedTarget) {
        const desc = describe(pf.hold, 0.03 * cal.H).desc
        const sim = similarity(prev.lockedTarget, desc, {
          ...AR_POSE_OPTS,
          segments: allowed,
          minLimbs: Math.min(minLimbs, AR_POSE_OPTS.minLimbs),
        })
        if (sim.score !== null) liveSim = sim.score
        if (sim.weakest !== null) liveWeakest = sim.weakest
        copySamples.push({ t: timeMs, dt: dtMs, sim: sim.score, weakest: sim.weakest })
      } else {
        copySamples.push({ t: timeMs, dt: dtMs, sim: null, weakest: null })
      }

      if (timeMs - prev.phaseStartMs >= copyWindowMs) {
        const best = bestCopyMean(copySamples)
        const points = roundHalfUp(best)
        const scores = { ...prev.scores, [prev.follower]: prev.scores[prev.follower] + points }
        const bestMatch = { ...prev.bestMatch, [prev.follower]: Math.max(prev.bestMatch[prev.follower], points) }

        let correction: string | null = null
        if (liveWeakest && prev.lockedTarget && pf && pf.valid) {
          const targetSkel = buildSkeleton(prev.lockedTarget, dimsOf(cal), { x: cal.neutralHipX, y: cal.neutralHipY })
          const endJoint = SEGMENT_JOINTS[liveWeakest][1]
          correction = correctionFor(liveWeakest, targetSkel[endJoint], pf.j[endJoint])
        }

        events.push({ type: 'turn-score', turn: prev.turn, follower: prev.follower, points, correction })
        return {
          state: {
            ...prev,
            rngState: rng.state(),
            phase: 'feedback',
            phaseStartMs: timeMs,
            timeMs,
            copySamples: [],
            liveSim,
            liveWeakest,
            lastTurnPoints: points,
            lastCorrection: correction,
            scores,
            bestMatch,
          },
          events,
        }
      }

      return {
        state: { ...prev, rngState: rng.state(), timeMs, copySamples, liveSim, liveWeakest },
        events,
      }
    }

    // Feedback phase (2 s) -> discard target and swap roles or finish
    if (timeMs - prev.phaseStartMs >= COPYCAT_TUNING.feedbackMs) {
      const nextTurn = prev.turn + 1
      const timeUp = prev.config.timeLimitMs !== undefined && timeMs >= prev.config.timeLimitMs
      if (nextTurn >= COPYCAT_TUNING.totalTurns || timeUp) {
        let winner: Result['winner'] = 'draw'
        let reason = ''
        if (prev.scores.P1 > prev.scores.P2) {
          winner = 'P1'
          reason = `P1 won Pose Copycat (${prev.scores.P1}–${prev.scores.P2} out of 300).`
        } else if (prev.scores.P2 > prev.scores.P1) {
          winner = 'P2'
          reason = `P2 won Pose Copycat (${prev.scores.P2}–${prev.scores.P1} out of 300).`
        } else {
          winner = 'draw'
          reason = `Tied at ${prev.scores.P1} points each.`
        }
        const result: Result = {
          winner,
          reason,
          scores: { ...prev.scores },
          stats: {
            P1: { bestMatch: prev.bestMatch.P1 },
            P2: { bestMatch: prev.bestMatch.P2 },
          },
        }
        events.push({ type: 'finish', result })
        return {
          state: { ...prev, timeMs, lockedTarget: null, finished: true },
          events,
          result,
        }
      }

      const nextLeader = prev.follower
      const nextFollower = prev.leader
      events.push({ type: 'turn-start', turn: nextTurn, leader: nextLeader, follower: nextFollower })
      return {
        state: {
          ...prev,
          rngState: rng.state(),
          turn: nextTurn,
          leader: nextLeader,
          follower: nextFollower,
          phase: 'leader-hold',
          phaseStartMs: timeMs,
          timeMs,
          holdStartMs: null,
          holdAnchorDesc: null,
          leaderSamples: [],
          lockedTarget: null, // Discard target after the turn
          usedFallback: false,
          copySamples: [],
          liveSim: null,
          liveWeakest: null,
          lastCorrection: null,
        },
        events,
      }
    }

    return { state: { ...prev, timeMs }, events }
  },
}
