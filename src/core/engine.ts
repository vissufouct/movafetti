import type { FrameInput, Game, GameInput, Lane, Result } from './types'

export const ENGINE_TUNING = {
  fixedStepMs: 1000 / 60,
  gapPauseMs: 250,
  recoveryGoodMs: 1000,
  resumeCountdownMs: 3000,
  longPauseOfferMs: 10_000,
  /** Sustained reliable pose rate below 12 Hz for 3 s triggers adaptation, then another 3 s pauses. */
  minPoseHz: 12,
  slowAdaptMs: 3000,
  slowPauseMs: 3000,
}

export type PauseReason =
  | 'manual'
  | 'tracking-gap'
  | 'lane-ambiguous'
  | 'tab-hidden'
  | 'rotated'
  | 'slow-tracking'
  | 'stream-ended'

export type RecoveryPhase = 'playing' | 'paused' | 'recovering-track' | 'countdown' | 'finished'

export type Diagnostics = {
  renderFps: number
  poseHz: number
  poseAgeMs: number
  droppedSamples: number
  pauseReasons: PauseReason[]
  qualityTier: 0 | 1 | 2 | 3
}

/**
 * Pure simulation runner that decouples fixed-step game logic from render FPS
 * (A04), pauses/resumes cleanly without consuming match time (A03, A05), and
 * handles tracking gaps & cue replays (A15).
 */
export class MatchEngine<State, Config, Event> {
  state: State
  timeMs = 0
  phase: RecoveryPhase = 'playing'
  pauseReason: PauseReason | null = null
  pauseDetail: string | null = null
  result: Result | null = null
  countdownMs = 0
  pausedElapsedMs = 0
  recoveryGoodMs = 0

  private accumulator = 0
  private pendingFrames: FrameInput[] = []
  private lastFreshFrame: FrameInput | null = null
  private lastFreshAtMs = -Infinity
  private lastCaptureMs = -Infinity
  private eventsLog: Event[] = []
  private seenEventKeys = new Set<string>()
  private pauseHistory: PauseReason[] = []
  private droppedSamples = 0

  constructor(
    private readonly game: Game<State, GameInput, Config, Event>,
    readonly config: Config,
    readonly seed: number,
    private readonly stepMs = ENGINE_TUNING.fixedStepMs,
  ) {
    this.state = game.start(config, seed)
  }

  /** Push a timestamped sample (captureMs is monotonic real/provider time). Rejects stale/out-of-order. */
  pushSample(captureMs: number, frame: Omit<FrameInput, 't'>): boolean {
    if (captureMs <= this.lastCaptureMs) {
      this.droppedSamples += 1
      return false
    }
    this.lastCaptureMs = captureMs
    if (this.phase !== 'playing') return true
    this.pendingFrames.push({ ...frame, t: this.timeMs })
    // Keep a short in-memory buffer only
    if (this.pendingFrames.length > 60) this.pendingFrames.shift()
    return true
  }

  pause(reason: PauseReason, detail?: string) {
    if (this.phase === 'finished') return
    if (this.phase !== 'paused') {
      this.pauseHistory.push(reason)
      if (this.pauseHistory.length > 20) this.pauseHistory.shift()
    }
    this.phase = 'paused'
    this.pauseReason = reason
    this.pauseDetail = detail ?? null
    this.pausedElapsedMs = 0
    this.recoveryGoodMs = 0
    this.pendingFrames = []
    this.lastFreshFrame = null
    this.lastFreshAtMs = -Infinity
    this.accumulator = 0
  }

  /** Begin resume (3-second countdown). */
  requestResume(requireTrackingFirst = false) {
    if (this.phase === 'finished') return
    if (requireTrackingFirst) {
      this.phase = 'recovering-track'
      this.recoveryGoodMs = 0
    } else {
      this.phase = 'countdown'
      this.countdownMs = ENGINE_TUNING.resumeCountdownMs
    }
  }

  /** Advance wall time by realDtMs. Only advances match simulation time when playing. */
  stepWall(
    realDtMs: number,
    trackingOk: boolean,
    opts?: { onEvent?: (e: Event) => void; eventKey?: (e: Event) => string | null },
  ): Event[] {
    const dt = Math.max(0, Math.min(200, realDtMs))
    if (this.phase === 'finished') return []

    if (this.phase === 'paused') {
      this.pausedElapsedMs += dt
      return []
    }

    if (this.phase === 'recovering-track') {
      this.pausedElapsedMs += dt
      if (trackingOk) {
        this.recoveryGoodMs += dt
        if (this.recoveryGoodMs >= ENGINE_TUNING.recoveryGoodMs) {
          this.phase = 'countdown'
          this.countdownMs = ENGINE_TUNING.resumeCountdownMs
        }
      } else {
        this.recoveryGoodMs = 0
      }
      return []
    }

    if (this.phase === 'countdown') {
      if (!trackingOk) {
        this.phase = 'recovering-track'
        this.recoveryGoodMs = 0
        return []
      }
      this.countdownMs = Math.max(0, this.countdownMs - dt)
      if (this.countdownMs <= 0) {
        this.phase = 'playing'
        this.pauseReason = null
        this.pauseDetail = null
        this.pendingFrames = []
        this.accumulator = 0
      }
      return []
    }

    // Playing: fixed simulation steps so 30 FPS and 60 FPS produce identical results.
    this.accumulator += dt
    const emitted: Event[] = []
    while (this.accumulator >= this.stepMs && this.phase === 'playing') {
      const nextTime = this.timeMs + this.stepMs
      const batch: FrameInput[] = []
      while (this.pendingFrames.length > 0 && this.pendingFrames[0].t <= nextTime) {
        batch.push(this.pendingFrames.shift()!)
      }
      // Carry forward the latest fresh camera frame (<= 100 ms) on intermediate 60 Hz ticks
      // between 20-30 FPS camera samples so holds, swats, slashes, and collisions never drop on empty ticks.
      if (batch.length > 0) {
        this.lastFreshFrame = batch[batch.length - 1]
        this.lastFreshAtMs = nextTime
      } else if (this.lastFreshFrame && nextTime - this.lastFreshAtMs <= 100) {
        batch.push({ ...this.lastFreshFrame, t: nextTime })
      }
      const out = this.game.tick(this.state, { frames: batch }, nextTime, this.stepMs)
      this.state = out.state
      this.timeMs = nextTime
      this.accumulator -= this.stepMs

      for (const ev of out.events) {
        const key = opts?.eventKey ? opts.eventKey(ev) : null
        if (key && this.seenEventKeys.has(key)) continue
        if (key) this.seenEventKeys.add(key)
        emitted.push(ev)
        this.eventsLog.push(ev)
        opts?.onEvent?.(ev)
      }

      if (out.result) {
        this.result = Object.freeze({ ...out.result })
        this.phase = 'finished'
        break
      }
    }
    return emitted
  }

  /**
   * Direct deterministic replay of timestamped frames (at any render FPS) for
   * tests such as A04. `frames` carry match timestamps `t` in ms.
   */
  replayTrace(frames: FrameInput[], renderFps: number, totalMs: number): { result: Result | null; events: Event[] } {
    const renderDt = 1000 / renderFps
    let idx = 0
    let wall = 0
    const allEvents: Event[] = []
    while (wall < totalMs && this.phase !== 'finished') {
      const nextWall = Math.min(totalMs, wall + renderDt)
      while (idx < frames.length && frames[idx].t <= nextWall) {
        this.pendingFrames.push(frames[idx])
        idx += 1
      }
      const evs = this.stepWall(nextWall - wall, true)
      allEvents.push(...evs)
      wall = nextWall
    }
    return { result: this.result, events: allEvents }
  }

  get offerSetupOrExit(): boolean {
    return (this.phase === 'paused' || this.phase === 'recovering-track') && this.pausedElapsedMs >= ENGINE_TUNING.longPauseOfferMs
  }

  get diagnosticsSnapshot() {
    return {
      droppedSamples: this.droppedSamples,
      pauseReasons: [...this.pauseHistory],
    }
  }

  clearBuffers() {
    this.pendingFrames = []
    this.eventsLog = []
  }
}

/**
 * Helper to check if a lane's required joints are reliable in a FrameInput.
 */
export function missingJoints(frame: FrameInput | null, lane: Lane, joints: readonly (keyof NonNullable<FrameInput['players']['P1']>['j'])[]): string[] {
  const p = frame?.players[lane]
  if (!p || !p.valid) return ['full body']
  const out: string[] = []
  for (const j of joints) {
    if (!p.j[j].ok) out.push(j)
  }
  return out
}
