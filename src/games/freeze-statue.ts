import type { Calibration } from '../core/calibration'
import { clamp, dist } from '../core/geometry'
import { makeRng } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameInput, JointName, Lane, PlayerFrame, Result, Vec } from '../core/types'
import { LANES } from '../core/types'

export const FREEZE_STATUE_TUNING = {
  durationMs: 60_000,
  greenMinMs: 2600,
  greenMaxMs: 4400,
  warnMs: 650,
  redMinMs: 1800,
  redMaxMs: 3100,
  /** Grace window right after Red Light starts so players have human reaction time. */
  redGraceMs: 220,
  /** Normalized motion speed (fraction of H per second) that counts as running/pumping on Green. */
  runSpeedScale: 22,
  /** Max progress per second while actively pumping (% of 100). */
  maxRunRatePerSec: 12.5,
  /** Rigorous peak single-joint motion threshold during Red Light (normalized H/s). */
  freezeMotionThresh: { easy: 0.22, standard: 0.14, expert: 0.09 } as Record<Difficulty, number>,
  /** Sustained twitch ms required before zapping (catches real twitches fast while ignoring 1-frame jitter). */
  twitchAccumMs: 90,
  caughtPenaltyPct: 12,
  caughtCooldownMs: 1100,
}

export type LightPhase = 'green' | 'warn' | 'red'

export type FreezeStatueConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
  soloPure?: boolean
}

export type FreezeStatueEvent =
  | { type: 'light-change'; phase: LightPhase }
  | { type: 'caught'; lane: Lane; progress: number }
  | { type: 'finish'; result: Result }

export type FreezeLaneState = {
  /** Race progress 0..100 (100 = crossed finish line!). */
  progress: number
  /** Smoothed instantaneous motion energy (normalized H/s). */
  motionEnergy: number
  /** Accumulated twitch duration during current Red Light (ms). */
  twitchMs: number
  caughtCount: number
  lastCaughtMs: number
  frozenCleanlyCount: number
  /** Last frame's joint positions used to measure frame-to-frame movement. */
  prevJoints: Partial<Record<JointName, Vec>>
  /** Tracks whether this player was caught during the current red phase. */
  caughtThisRed: boolean
}

export type FreezeStatueState = {
  config: FreezeStatueConfig
  seed: number
  rngState: number
  timeMs: number
  phase: LightPhase
  phaseStartMs: number
  phaseDurationMs: number
  lanes: Record<Lane, FreezeLaneState>
  finished: boolean
}

const TRACKED_JOINTS_FULL: readonly JointName[] = ['lWrist', 'rWrist', 'lElbow', 'rElbow', 'lKnee', 'rKnee', 'nose']
const TRACKED_JOINTS_LOW: readonly JointName[] = ['lWrist', 'rWrist', 'lElbow', 'rElbow', 'nose']

const freshLane = (): FreezeLaneState => ({
  progress: 0,
  motionEnergy: 0,
  twitchMs: 0,
  caughtCount: 0,
  lastCaughtMs: -Infinity,
  frozenCleanlyCount: 0,
  prevJoints: {},
  caughtThisRed: false,
})

function samplePhaseMs(rng: ReturnType<typeof makeRng>, minMs: number, maxMs: number): number {
  return Math.round(minMs + rng.next() * (maxMs - minMs))
}

function measureMotion(
  pf: PlayerFrame | null,
  prevJoints: Partial<Record<JointName, Vec>>,
  cal: Calibration,
  joints: readonly JointName[],
  dtS: number,
): { avgSpeedH: number; peakSpeedH: number; nextJoints: Partial<Record<JointName, Vec>> } {
  const nextJoints: Partial<Record<JointName, Vec>> = { ...prevJoints }
  if (!pf || !pf.valid || dtS <= 0 || cal.H <= 1) return { avgSpeedH: 0, peakSpeedH: 0, nextJoints }
  let sum = 0
  let peak = 0
  let count = 0
  for (const k of joints) {
    const j = pf.j[k]
    if (!j.ok) continue
    const prev = prevJoints[k]
    if (prev) {
      const d = dist(prev, j) / cal.H / dtS
      const clean = d > 0.035 ? d : 0
      sum += clean
      if (clean > peak) peak = clean
      count += 1
    }
    nextJoints[k] = { x: j.x, y: j.y }
  }
  return { avgSpeedH: count > 0 ? sum / count : 0, peakSpeedH: peak, nextJoints }
}

function scoreOf(ls: FreezeLaneState): number {
  return Math.max(0, Math.round(ls.progress * 10 + ls.frozenCleanlyCount * 25 - ls.caughtCount * 20))
}

function makeResult(st: FreezeStatueState): Result {
  const p1 = st.lanes.P1
  const p2 = st.lanes.P2
  const s1 = scoreOf(p1)
  const s2 = scoreOf(p2)
  let winner: Result['winner'] = 'draw'
  if (p1.progress >= 100 && p2.progress < 100) winner = 'P1'
  else if (p2.progress >= 100 && p1.progress < 100) winner = 'P2'
  else if (p1.progress > p2.progress + 0.5) winner = 'P1'
  else if (p2.progress > p1.progress + 0.5) winner = 'P2'
  else if (s1 > s2) winner = 'P1'
  else if (s2 > s1) winner = 'P2'

  return {
    winner,
    reason:
      winner === 'draw'
        ? `Photo finish at ${Math.round(p1.progress)}%–${Math.round(p2.progress)}%!`
        : `${winner} won the Freeze Statue race (${Math.round(p1.progress)}%–${Math.round(p2.progress)}%)!`,
    scores: { P1: s1, P2: s2 },
    stats: {
      P1: {
        distancePct: Math.round(p1.progress),
        caught: p1.caughtCount,
        cleanFreezes: p1.frozenCleanlyCount,
      },
      P2: {
        distancePct: Math.round(p2.progress),
        caught: p2.caughtCount,
        cleanFreezes: p2.frozenCleanlyCount,
      },
    },
  }
}

export function validateFreezeStatuePractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  // Any active arm velocity or raised hand passes the quick practice check
  const lv = frame.vel.lWrist ? Math.hypot(frame.vel.lWrist.x, frame.vel.lWrist.y) : 0
  const rv = frame.vel.rWrist ? Math.hypot(frame.vel.rWrist.x, frame.vel.rWrist.y) : 0
  if (Math.max(lv, rv) > cal.H * 0.45) return true
  const shY =
    frame.j.lShoulder.ok && frame.j.rShoulder.ok
      ? (frame.j.lShoulder.y + frame.j.rShoulder.y) / 2
      : cal.neutralHipY - cal.limbs.torso
  return (frame.j.lWrist.ok && frame.j.lWrist.y < shY) || (frame.j.rWrist.ok && frame.j.rWrist.y < shY)
}

export const freezeStatueGame: Game<FreezeStatueState, GameInput, FreezeStatueConfig, FreezeStatueEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    return {
      config,
      seed,
      rngState: rng.state(),
      timeMs: 0,
      phase: 'green',
      phaseStartMs: 0,
      phaseDurationMs: samplePhaseMs(rng, FREEZE_STATUE_TUNING.greenMinMs, FREEZE_STATUE_TUNING.greenMaxMs),
      lanes: { P1: freshLane(), P2: freshLane() },
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const dtS = dtMs / 1000
    const durMs = prev.config.timeLimitMs ?? FREEZE_STATUE_TUNING.durationMs
    const events: FreezeStatueEvent[] = []
    const rng = makeRng(prev.rngState)
    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null
    const joints = prev.config.lowImpact ? TRACKED_JOINTS_LOW : TRACKED_JOINTS_FULL
    const activeLanes: readonly Lane[] = prev.config.soloPure ? ['P1'] : LANES

    const lanes: Record<Lane, FreezeLaneState> = {
      P1: { ...prev.lanes.P1, prevJoints: { ...prev.lanes.P1.prevJoints } },
      P2: { ...prev.lanes.P2, prevJoints: { ...prev.lanes.P2.prevJoints } },
    }

    let { phase, phaseStartMs, phaseDurationMs } = prev
    const phaseElapsed = timeMs - phaseStartMs

    // Advance light cycle: GREEN -> WARN (0.65s) -> RED -> GREEN
    if (phaseElapsed >= phaseDurationMs) {
      if (phase === 'green') {
        phase = 'warn'
        phaseStartMs = timeMs
        phaseDurationMs = FREEZE_STATUE_TUNING.warnMs
        events.push({ type: 'light-change', phase })
      } else if (phase === 'warn') {
        phase = 'red'
        phaseStartMs = timeMs
        phaseDurationMs = samplePhaseMs(rng, FREEZE_STATUE_TUNING.redMinMs, FREEZE_STATUE_TUNING.redMaxMs)
        for (const l of LANES) {
          lanes[l].twitchMs = 0
          lanes[l].motionEnergy = 0
          lanes[l].caughtThisRed = false
        }
        events.push({ type: 'light-change', phase })
      } else {
        // Survived Red Light cleanly!
        for (const l of activeLanes) {
          if (!lanes[l].caughtThisRed) lanes[l].frozenCleanlyCount += 1
        }
        phase = 'green'
        phaseStartMs = timeMs
        phaseDurationMs = samplePhaseMs(rng, FREEZE_STATUE_TUNING.greenMinMs, FREEZE_STATUE_TUNING.greenMaxMs)
        for (const l of LANES) {
          lanes[l].twitchMs = 0
          lanes[l].motionEnergy = 0
          lanes[l].caughtThisRed = false
        }
        events.push({ type: 'light-change', phase })
      }
    }

    const freezeThresh = FREEZE_STATUE_TUNING.freezeMotionThresh[prev.config.difficulty]
    const redActive = phase === 'red' && timeMs - phaseStartMs >= FREEZE_STATUE_TUNING.redGraceMs

    for (const lane of activeLanes) {
      const ls = lanes[lane]
      const cal = prev.config.calibrations[lane]
      const pf = latestFrame?.players[lane] ?? null
      const { avgSpeedH, peakSpeedH, nextJoints } = measureMotion(pf, ls.prevJoints, cal, joints, dtS)
      ls.prevJoints = nextJoints
      // Smooth average motion energy for Green running; rigorous peak single-joint motion for Red freeze!
      ls.motionEnergy = ls.motionEnergy * 0.65 + avgSpeedH * 0.35

      if (phase === 'green' || phase === 'warn') {
        const gainRate = Math.min(FREEZE_STATUE_TUNING.maxRunRatePerSec, ls.motionEnergy * FREEZE_STATUE_TUNING.runSpeedScale)
        if (gainRate > 0.6) {
          ls.progress = clamp(ls.progress + gainRate * dtS, 0, 100)
        }
      } else if (redActive) {
        const onCooldown = timeMs - ls.lastCaughtMs < FREEZE_STATUE_TUNING.caughtCooldownMs
        if (!onCooldown && peakSpeedH > freezeThresh) {
          ls.twitchMs += dtMs
          if (ls.twitchMs >= FREEZE_STATUE_TUNING.twitchAccumMs) {
            ls.twitchMs = 0
            ls.caughtCount += 1
            ls.caughtThisRed = true
            ls.lastCaughtMs = timeMs
            ls.progress = clamp(ls.progress - FREEZE_STATUE_TUNING.caughtPenaltyPct, 0, 100)
            events.push({ type: 'caught', lane, progress: ls.progress })
          }
        } else {
          ls.twitchMs = Math.max(0, ls.twitchMs - dtMs * 1.2)
        }
      }
    }

    const someoneWon = activeLanes.some((l) => lanes[l].progress >= 100)
    const finished = someoneWon || timeMs >= durMs
    const next: FreezeStatueState = {
      ...prev,
      rngState: rng.state(),
      timeMs,
      phase,
      phaseStartMs,
      phaseDurationMs,
      lanes,
      finished,
    }
    if (finished) {
      const result = makeResult(next)
      events.push({ type: 'finish', result })
      return { state: next, events, result }
    }
    return { state: next, events }
  },
}
