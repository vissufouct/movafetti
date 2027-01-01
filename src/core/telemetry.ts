import type { Calibration } from './calibration'
import type { Difficulty, GameId, Lane, Result } from './types'
import type { PlayerCount, SoloMode } from './session'

export type LoopMatchTelemetry = {
  matchIndex: number
  gameId: GameId
  startedAtIso: string
  endedAtIso: string | null
  durationSec: number
  introDurationSec: number
  manualStartUsed: boolean
  completed: boolean
  abortedByEndSession: boolean
  winner: Result['winner'] | null
  reason: string | null
  scores: Record<Lane, number> | null
  stats: Result['stats'] | null
  tracking: {
    samples: number
    avgRenderFps: number
    minRenderFps: number
    avgPoseHz: number
    avgInferenceMs: number
    maxPoseAgeMs: number
    p1ValidPct: number
    p2ValidPct: number
    droppedSamples: number
    maxQualityTier: number
    pauseCount: number
    pauseReasons: string[]
  }
  calibrationSnapshot: Partial<Record<Lane, { H: number; torso: number; upperArm: number; hipYFrac: number }>>
}

export type LoopTelemetryReport = {
  schemaVersion: '1.0'
  app: 'MOVAFETTI'
  mode: 'random-loop'
  sessionId: string
  startedAtIso: string
  endedAtIso: string
  totalDurationSec: number
  config: {
    playerCount: PlayerCount
    soloMode: SoloMode
    difficulty: Difficulty
    lowImpact: boolean
    practiceBeforeGame: boolean
    language: string
    modelVariant: string
    perGameSec: number
    gamesInPool: GameId[]
    viewport: { w: number; h: number; dpr: number }
    cameraFrame: { w: number; h: number }
  }
  summary: {
    gamesStarted: number
    gamesCompleted: number
    gamesAbortedMidMatch: number
    standings: Record<Lane, number>
    overallAvgFps: number
    overallAvgPoseHz: number
    totalPauses: number
    flaggedGames: Array<{ gameId: GameId; matchIndex: number; flags: string[] }>
  }
  matches: LoopMatchTelemetry[]
}

type ActiveMatchAccum = {
  matchIndex: number
  gameId: GameId
  startedAtMs: number
  startedAtIso: string
  introDurationSec: number
  manualStartUsed: boolean
  fpsSum: number
  fpsMin: number
  poseHzSum: number
  inferMsSum: number
  maxPoseAgeMs: number
  samples: number
  p1ValidSamples: number
  p2ValidSamples: number
  droppedSamples: number
  maxQualityTier: number
  pauseReasons: string[]
  calSnap: LoopMatchTelemetry['calibrationSnapshot']
  lastSampleAtMs: number
}

/**
 * Silent, 100% on-device telemetry collector for Random Loop sessions.
 * Captures zero video/image/PII data — only gameplay, timing, and pose-tracking metrics
 * exported as a local JSON download when the user ends the session.
 */
export class RandomLoopTelemetry {
  readonly sessionId: string
  readonly startedAtMs: number
  readonly startedAtIso: string
  readonly config: LoopTelemetryReport['config']
  private matches: LoopMatchTelemetry[] = []
  private active: ActiveMatchAccum | null = null
  private standings: Record<Lane, number> = { P1: 0, P2: 0 }

  constructor(config: LoopTelemetryReport['config']) {
    this.startedAtMs = Date.now()
    this.startedAtIso = new Date(this.startedAtMs).toISOString()
    this.sessionId = `loop-${this.startedAtMs.toString(36)}`
    this.config = config
  }

  updateCameraFrame(w: number, h: number) {
    if (w > 0 && h > 0) this.config.cameraFrame = { w, h }
  }

  beginMatch(
    gameId: GameId,
    introDurationSec: number,
    manualStartUsed: boolean,
    cals: Partial<Record<Lane, Calibration>>,
  ) {
    // Finalize any dangling active match cleanly
    if (this.active) this.finalizeActiveMatch(null, true)
    const calSnap: LoopMatchTelemetry['calibrationSnapshot'] = {}
    for (const lane of ['P1', 'P2'] as const) {
      const c = cals[lane]
      if (!c) continue
      calSnap[lane] = {
        H: Math.round(c.H),
        torso: Math.round(c.limbs.torso),
        upperArm: Math.round(c.limbs.upperArm),
        hipYFrac: Number((c.neutralHipY / Math.max(1, c.frameH)).toFixed(3)),
      }
    }
    const now = Date.now()
    this.active = {
      matchIndex: this.matches.length + 1,
      gameId,
      startedAtMs: now,
      startedAtIso: new Date(now).toISOString(),
      introDurationSec: Number(introDurationSec.toFixed(1)),
      manualStartUsed,
      fpsSum: 0,
      fpsMin: Infinity,
      poseHzSum: 0,
      inferMsSum: 0,
      maxPoseAgeMs: 0,
      samples: 0,
      p1ValidSamples: 0,
      p2ValidSamples: 0,
      droppedSamples: 0,
      maxQualityTier: 0,
      pauseReasons: [],
      calSnap,
      lastSampleAtMs: 0,
    }
  }

  /** Sample live tracking metrics at most once every 500 ms (silent, zero overhead). */
  sampleTick(sample: {
    nowMs: number
    renderFps: number
    poseHz: number
    inferenceMs: number
    poseAgeMs: number
    p1Valid: boolean
    p2Valid: boolean
    droppedSamples: number
    qualityTier: number
    pauseReasons: readonly string[]
  }) {
    const a = this.active
    if (!a) return
    if (sample.nowMs - a.lastSampleAtMs < 500) return
    a.lastSampleAtMs = sample.nowMs
    a.samples += 1
    if (sample.renderFps > 0) {
      a.fpsSum += sample.renderFps
      if (sample.renderFps < a.fpsMin) a.fpsMin = sample.renderFps
    }
    a.poseHzSum += Math.max(0, sample.poseHz)
    a.inferMsSum += Math.max(0, sample.inferenceMs)
    if (sample.poseAgeMs > a.maxPoseAgeMs) a.maxPoseAgeMs = Math.round(sample.poseAgeMs)
    if (sample.p1Valid) a.p1ValidSamples += 1
    if (sample.p2Valid) a.p2ValidSamples += 1
    a.droppedSamples = Math.max(a.droppedSamples, sample.droppedSamples)
    a.maxQualityTier = Math.max(a.maxQualityTier, sample.qualityTier)
    a.pauseReasons = [...sample.pauseReasons]
  }

  recordMatchResult(result: Result, standings: Record<Lane, number>) {
    this.standings = { ...standings }
    this.finalizeActiveMatch(result, false)
  }

  private finalizeActiveMatch(result: Result | null, aborted: boolean) {
    const a = this.active
    if (!a) return
    const endMs = Date.now()
    const n = Math.max(1, a.samples)
    this.matches.push({
      matchIndex: a.matchIndex,
      gameId: a.gameId,
      startedAtIso: a.startedAtIso,
      endedAtIso: new Date(endMs).toISOString(),
      durationSec: Number(((endMs - a.startedAtMs) / 1000).toFixed(1)),
      introDurationSec: a.introDurationSec,
      manualStartUsed: a.manualStartUsed,
      completed: result !== null,
      abortedByEndSession: aborted,
      winner: result?.winner ?? null,
      reason: result?.reason ?? null,
      scores: result ? { ...result.scores } : null,
      stats: result ? result.stats : null,
      tracking: {
        samples: a.samples,
        avgRenderFps: a.samples > 0 ? Number((a.fpsSum / n).toFixed(1)) : 0,
        minRenderFps: a.fpsMin < Infinity ? Number(a.fpsMin.toFixed(1)) : 0,
        avgPoseHz: a.samples > 0 ? Number((a.poseHzSum / n).toFixed(1)) : 0,
        avgInferenceMs: a.samples > 0 ? Number((a.inferMsSum / n).toFixed(1)) : 0,
        maxPoseAgeMs: a.maxPoseAgeMs,
        p1ValidPct: a.samples > 0 ? Math.round((a.p1ValidSamples / n) * 100) : 0,
        p2ValidPct: a.samples > 0 ? Math.round((a.p2ValidSamples / n) * 100) : 0,
        droppedSamples: a.droppedSamples,
        maxQualityTier: a.maxQualityTier,
        pauseCount: a.pauseReasons.length,
        pauseReasons: a.pauseReasons,
      },
      calibrationSnapshot: a.calSnap,
    })
    this.active = null
  }

  hasData(): boolean {
    return this.matches.length > 0 || this.active !== null
  }

  buildReport(): LoopTelemetryReport {
    if (this.active) this.finalizeActiveMatch(null, true)
    const endMs = Date.now()
    const completed = this.matches.filter((m) => m.completed)
    const aborted = this.matches.filter((m) => m.abortedByEndSession)
    const withSamples = this.matches.filter((m) => m.tracking.samples > 0)
    const overallAvgFps =
      withSamples.length > 0
        ? Number((withSamples.reduce((acc, m) => acc + m.tracking.avgRenderFps, 0) / withSamples.length).toFixed(1))
        : 0
    const overallAvgPoseHz =
      withSamples.length > 0
        ? Number((withSamples.reduce((acc, m) => acc + m.tracking.avgPoseHz, 0) / withSamples.length).toFixed(1))
        : 0
    const totalPauses = this.matches.reduce((acc, m) => acc + m.tracking.pauseCount, 0)

    const flaggedGames: LoopTelemetryReport['summary']['flaggedGames'] = []
    for (const m of this.matches) {
      const flags: string[] = []
      if (m.abortedByEndSession) flags.push('aborted-mid-match')
      if (m.tracking.samples >= 3 && m.tracking.p1ValidPct < 80) flags.push(`p1-low-tracking:${m.tracking.p1ValidPct}%`)
      if (this.config.playerCount === 2 && m.tracking.samples >= 3 && m.tracking.p2ValidPct < 80) {
        flags.push(`p2-low-tracking:${m.tracking.p2ValidPct}%`)
      }
      if (m.tracking.samples >= 3 && m.tracking.avgRenderFps > 0 && m.tracking.avgRenderFps < 24) {
        flags.push(`low-fps:${m.tracking.avgRenderFps}`)
      }
      if (m.tracking.pauseCount > 0) flags.push(`pauses:${m.tracking.pauseCount}`)
      if (m.manualStartUsed) flags.push('manual-start-used')
      if (flags.length > 0) flaggedGames.push({ gameId: m.gameId, matchIndex: m.matchIndex, flags })
    }

    return {
      schemaVersion: '1.0',
      app: 'MOVAFETTI',
      mode: 'random-loop',
      sessionId: this.sessionId,
      startedAtIso: this.startedAtIso,
      endedAtIso: new Date(endMs).toISOString(),
      totalDurationSec: Number(((endMs - this.startedAtMs) / 1000).toFixed(1)),
      config: this.config,
      summary: {
        gamesStarted: this.matches.length,
        gamesCompleted: completed.length,
        gamesAbortedMidMatch: aborted.length,
        standings: { ...this.standings },
        overallAvgFps,
        overallAvgPoseHz,
        totalPauses,
        flaggedGames,
      },
      matches: this.matches,
    }
  }
}

/** Triggers a clean local JSON file download in the browser (no-op in headless/node tests). */
export function downloadTelemetryJson(report: LoopTelemetryReport): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') return
  const stamp = report.endedAtIso.replace(/[:.]/g, '-').slice(0, 19)
  const filename = `movafetti-loop-telemetry-${stamp}.json`
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.append(a)
  a.click()
  window.setTimeout(() => {
    a.remove()
    URL.revokeObjectURL(url)
  }, 1500)
}
