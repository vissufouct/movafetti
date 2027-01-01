import type { Calibration } from './calibration'
import type { Difficulty, FrameInput, GameId, Lane, PlayerFrame, Result } from './types'
import { GAME_ORDER } from './types'
import type { PlayerCount, SoloMode } from './session'

export const TELEMETRY_STORAGE_KEY = 'movafetti_app_telemetry_v2'
const MAX_SESSIONS = 100
const MAX_MATCHES = 300
const MAX_CHOICES = 600

export type TelemetryPlayMode = 'quick' | 'random-loop' | 'circuit' | 'tournament' | 'online'

export type TelemetryChoiceType =
  | 'game_select'
  | 'mode_select'
  | 'impact_filter'
  | 'difficulty_change'
  | 'duration_change'
  | 'player_count_change'
  | 'language_change'
  | 'vr_browse_nav'
  | 'low_impact_toggle'

export type TelemetryChoiceEvent = {
  atIso: string
  sessionId: string
  type: TelemetryChoiceType
  value: string
  meta?: Record<string, string | number | boolean>
}

/**
 * Privacy-safe per-lane movement kinematics measured in body-heights (H).
 * Contains ZERO video, ZERO images, and ZERO raw pixel coordinates.
 */
export type LaneMovementStats = {
  samples: number
  validSamples: number
  handDistanceH: number
  footDistanceH: number
  torsoDistanceH: number
  totalDistanceH: number
  avgSpeedHPerSec: number
  peakSpeedHPerSec: number
  activeMovementPct: number
  handsRaisedPct: number
  jumpsDetected: number
  ducksDetected: number
  estimatedActiveKcal: number
}

export type MovementTimelinePoint = {
  tSec: number
  p1SpeedH: number
  p2SpeedH: number
  p1Valid: boolean
  p2Valid: boolean
}

export type AppMatchTelemetry = {
  matchId: string
  sessionId: string
  mode: TelemetryPlayMode
  gameId: GameId
  difficulty: Difficulty
  playerCount: PlayerCount
  soloMode: SoloMode
  lowImpact: boolean
  startedAtIso: string
  endedAtIso: string
  durationSec: number
  introDurationSec: number
  manualStartUsed: boolean
  completed: boolean
  aborted: boolean
  winner: Result['winner'] | null
  reason: string | null
  scores: Record<Lane, number> | null
  accuracyPct: Record<Lane, number | null>
  stats: Result['stats'] | null
  movement: Record<Lane, LaneMovementStats>
  timeline: MovementTimelinePoint[]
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

export type TelemetrySessionRecord = {
  sessionId: string
  startedAtIso: string
  lastActiveAtIso: string
  totalActiveSec: number
  matchesStarted: number
  matchesCompleted: number
  modesUsed: string[]
  gamesPlayed: GameId[]
  language: string
  viewport: { w: number; h: number; dpr: number }
}

export type GameCumulativeStats = {
  choices: number
  starts: number
  completions: number
  aborts: number
  totalPlaySec: number
  totalIntroSec: number
  manualStarts: number
  p1Wins: number
  p2Wins: number
  draws: number
  scoreSumP1: number
  scoreCountP1: number
  bestScoreP1: number
  scoreSumP2: number
  scoreCountP2: number
  bestScoreP2: number
  accuracySum: number
  accuracySamples: number
  handDistanceH: number
  footDistanceH: number
  torsoDistanceH: number
  jumpsDetected: number
  ducksDetected: number
  estimatedActiveKcal: number
  activeSec: number
  fpsSum: number
  poseHzSum: number
  p1ValidSum: number
  p2ValidSum: number
  trackingMatches: number
  totalPauses: number
}

export type AppTelemetryStore = {
  schemaVersion: '2.0'
  app: 'MOVAFETTI'
  privacy: {
    videoRecorded: false
    imagesCaptured: false
    piiCollected: false
    storage: 'local-browser-only'
  }
  createdAtIso: string
  updatedAtIso: string
  lifetime: {
    totalSessions: number
    totalAppTimeSec: number
    totalPlayTimeSec: number
    totalMatchesStarted: number
    totalMatchesCompleted: number
    totalMatchesAborted: number
    totalHandDistanceH: number
    totalFootDistanceH: number
    totalTorsoDistanceH: number
    totalJumps: number
    totalDucks: number
    totalEstimatedKcal: number
    screenTimeSec: Record<string, number>
    screenVisits: Record<string, number>
    modeCounts: Record<string, number>
    difficultyCounts: Record<string, number>
    playerCountCounts: Record<string, number>
    filterCounts: Record<string, number>
    languageCounts: Record<string, number>
  }
  perGame: Partial<Record<GameId, GameCumulativeStats>>
  sessions: TelemetrySessionRecord[]
  matches: AppMatchTelemetry[]
  choices: TelemetryChoiceEvent[]
}

export function emptyLaneMovement(): LaneMovementStats {
  return {
    samples: 0,
    validSamples: 0,
    handDistanceH: 0,
    footDistanceH: 0,
    torsoDistanceH: 0,
    totalDistanceH: 0,
    avgSpeedHPerSec: 0,
    peakSpeedHPerSec: 0,
    activeMovementPct: 0,
    handsRaisedPct: 0,
    jumpsDetected: 0,
    ducksDetected: 0,
    estimatedActiveKcal: 0,
  }
}

export function emptyGameStats(): GameCumulativeStats {
  return {
    choices: 0,
    starts: 0,
    completions: 0,
    aborts: 0,
    totalPlaySec: 0,
    totalIntroSec: 0,
    manualStarts: 0,
    p1Wins: 0,
    p2Wins: 0,
    draws: 0,
    scoreSumP1: 0,
    scoreCountP1: 0,
    bestScoreP1: 0,
    scoreSumP2: 0,
    scoreCountP2: 0,
    bestScoreP2: 0,
    accuracySum: 0,
    accuracySamples: 0,
    handDistanceH: 0,
    footDistanceH: 0,
    torsoDistanceH: 0,
    jumpsDetected: 0,
    ducksDetected: 0,
    estimatedActiveKcal: 0,
    activeSec: 0,
    fpsSum: 0,
    poseHzSum: 0,
    p1ValidSum: 0,
    p2ValidSum: 0,
    trackingMatches: 0,
    totalPauses: 0,
  }
}

export function createEmptyStore(nowIso = new Date().toISOString()): AppTelemetryStore {
  return {
    schemaVersion: '2.0',
    app: 'MOVAFETTI',
    privacy: {
      videoRecorded: false,
      imagesCaptured: false,
      piiCollected: false,
      storage: 'local-browser-only',
    },
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    lifetime: {
      totalSessions: 0,
      totalAppTimeSec: 0,
      totalPlayTimeSec: 0,
      totalMatchesStarted: 0,
      totalMatchesCompleted: 0,
      totalMatchesAborted: 0,
      totalHandDistanceH: 0,
      totalFootDistanceH: 0,
      totalTorsoDistanceH: 0,
      totalJumps: 0,
      totalDucks: 0,
      totalEstimatedKcal: 0,
      screenTimeSec: {},
      screenVisits: {},
      modeCounts: {},
      difficultyCounts: {},
      playerCountCounts: {},
      filterCounts: {},
      languageCounts: {},
    },
    perGame: {},
    sessions: [],
    matches: [],
    choices: [],
  }
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage
  } catch {
    /* ignore */
  }
  return null
}

export function loadAppTelemetryStore(): AppTelemetryStore {
  const storage = getStorage()
  if (!storage) return createEmptyStore()
  try {
    const raw = storage.getItem(TELEMETRY_STORAGE_KEY)
    if (!raw) return createEmptyStore()
    const parsed = JSON.parse(raw) as Partial<AppTelemetryStore>
    if (parsed.schemaVersion !== '2.0' || !parsed.lifetime) return createEmptyStore()
    const base = createEmptyStore(parsed.createdAtIso ?? new Date().toISOString())
    return {
      ...base,
      ...parsed,
      privacy: base.privacy,
      lifetime: { ...base.lifetime, ...parsed.lifetime },
      perGame: parsed.perGame ?? {},
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      matches: Array.isArray(parsed.matches) ? parsed.matches : [],
      choices: Array.isArray(parsed.choices) ? parsed.choices : [],
    }
  } catch {
    return createEmptyStore()
  }
}

export function saveAppTelemetryStore(store: AppTelemetryStore): void {
  const storage = getStorage()
  if (!storage) return
  store.updatedAtIso = new Date().toISOString()
  if (store.sessions.length > MAX_SESSIONS) store.sessions = store.sessions.slice(-MAX_SESSIONS)
  if (store.matches.length > MAX_MATCHES) store.matches = store.matches.slice(-MAX_MATCHES)
  if (store.choices.length > MAX_CHOICES) store.choices = store.choices.slice(-MAX_CHOICES)
  try {
    storage.setItem(TELEMETRY_STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Storage quota guard: prune oldest raw timelines/choices while keeping lifetime & perGame intact
    store.choices = store.choices.slice(-150)
    store.matches = store.matches.slice(-100).map((m) => ({ ...m, timeline: m.timeline.slice(0, 60) }))
    try {
      storage.setItem(TELEMETRY_STORAGE_KEY, JSON.stringify(store))
    } catch {
      /* ignore if storage disabled */
    }
  }
}

export function clearAppTelemetryStore(): AppTelemetryStore {
  const fresh = createEmptyStore()
  saveAppTelemetryStore(fresh)
  return fresh
}

/**
 * Extracts a genuine 0–100% accuracy metric from game-specific result stats.
 * Returns null when a game does not track an explicit accuracy or hit/miss ratio
 * (never fabricates numbers).
 */
export function extractAccuracyPct(gameId: GameId, laneStats: Record<string, number> | undefined): number | null {
  if (!laneStats) return null
  const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)))
  switch (gameId) {
    case 'rhythm-strike':
      return typeof laneStats.accuracy === 'number' ? clamp(laneStats.accuracy) : null
    case 'pose-wall':
      return typeof laneStats.bestPose === 'number' ? clamp(laneStats.bestPose) : null
    case 'goofy-dance':
      return typeof laneStats.grooveBarPct === 'number' ? clamp(laneStats.grooveBarPct) : null
    case 'fruit-slice': {
      const ok = laneStats.fruitsSliced ?? 0
      const bad = laneStats.bombsHit ?? 0
      return ok + bad > 0 ? clamp((ok / (ok + bad)) * 100) : null
    }
    case 'bug-smash': {
      const ok = laneStats.bugsSmashed ?? 0
      const bad = laneStats.butterfliesHit ?? 0
      return ok + bad > 0 ? clamp((ok / (ok + bad)) * 100) : null
    }
    case 'punch-lines': {
      const ok = laneStats.dodges ?? 0
      const bad = laneStats.punchesTaken ?? 0
      return ok + bad > 0 ? clamp((ok / (ok + bad)) * 100) : null
    }
    case 'freeze-statue': {
      const ok = laneStats.cleanFreezes ?? 0
      const bad = laneStats.caught ?? 0
      return ok + bad > 0 ? clamp((ok / (ok + bad)) * 100) : null
    }
    default:
      return null
  }
}

type LaneMoveAccum = {
  samples: number
  validSamples: number
  handDistanceH: number
  footDistanceH: number
  torsoDistanceH: number
  speedSumH: number
  peakSpeedH: number
  activeSamples: number
  handsRaisedSamples: number
  jumpsDetected: number
  ducksDetected: number
  inJump: boolean
  inDuck: boolean
  prevTsMs: number
  prevLWrist: { x: number; y: number } | null
  prevRWrist: { x: number; y: number } | null
  prevLAnkle: { x: number; y: number } | null
  prevRAnkle: { x: number; y: number } | null
  prevTorso: { x: number; y: number } | null
  lastInstantSpeedH: number
}

function createLaneMoveAccum(): LaneMoveAccum {
  return {
    samples: 0,
    validSamples: 0,
    handDistanceH: 0,
    footDistanceH: 0,
    torsoDistanceH: 0,
    speedSumH: 0,
    peakSpeedH: 0,
    activeSamples: 0,
    handsRaisedSamples: 0,
    jumpsDetected: 0,
    ducksDetected: 0,
    inJump: false,
    inDuck: false,
    prevTsMs: 0,
    prevLWrist: null,
    prevRWrist: null,
    prevLAnkle: null,
    prevRAnkle: null,
    prevTorso: null,
    lastInstantSpeedH: 0,
  }
}

function distH(a: { x: number; y: number } | null, b: { x: number; y: number } | null, H: number): number {
  if (!a || !b || H <= 1) return 0
  const d = Math.hypot(b.x - a.x, b.y - a.y) / H
  // Reject single-frame tracker teleports (>0.65 body-heights in 250ms)
  return d > 0.65 ? 0 : d
}

function finalizeLaneMovement(a: LaneMoveAccum, durationSec: number): LaneMovementStats {
  const valid = Math.max(1, a.validSamples)
  const hand = Number(a.handDistanceH.toFixed(2))
  const foot = Number(a.footDistanceH.toFixed(2))
  const torso = Number(a.torsoDistanceH.toFixed(2))
  const total = Number((hand + foot + torso).toFixed(2))
  const activePct = a.validSamples > 0 ? Math.round((a.activeSamples / valid) * 100) : 0
  const activeSec = (activePct / 100) * Math.max(0, durationSec)
  // Rough fun fitness estimate (~0.11 kcal/sec of active full-body motion + 0.08 kcal/jump/duck)
  const estKcal = Number((activeSec * 0.11 + (a.jumpsDetected + a.ducksDetected) * 0.08).toFixed(2))
  return {
    samples: a.samples,
    validSamples: a.validSamples,
    handDistanceH: hand,
    footDistanceH: foot,
    torsoDistanceH: torso,
    totalDistanceH: total,
    avgSpeedHPerSec: a.validSamples > 0 ? Number((a.speedSumH / valid).toFixed(2)) : 0,
    peakSpeedHPerSec: Number(a.peakSpeedH.toFixed(2)),
    activeMovementPct: activePct,
    handsRaisedPct: a.validSamples > 0 ? Math.round((a.handsRaisedSamples / valid) * 100) : 0,
    jumpsDetected: a.jumpsDetected,
    ducksDetected: a.ducksDetected,
    estimatedActiveKcal: estKcal,
  }
}

type ActiveMatchState = {
  matchId: string
  mode: TelemetryPlayMode
  gameId: GameId
  difficulty: Difficulty
  playerCount: PlayerCount
  soloMode: SoloMode
  lowImpact: boolean
  startedAtMs: number
  startedAtIso: string
  introDurationSec: number
  manualStartUsed: boolean
  move: Record<Lane, LaneMoveAccum>
  timeline: MovementTimelinePoint[]
  lastMoveSampleMs: number
  lastTimelineBucketSec: number
  fpsSum: number
  fpsMin: number
  poseHzSum: number
  inferMsSum: number
  maxPoseAgeMs: number
  perfSamples: number
  p1ValidSamples: number
  p2ValidSamples: number
  droppedSamples: number
  maxQualityTier: number
  pauseReasons: string[]
  calSnap: AppMatchTelemetry['calibrationSnapshot']
}

/**
 * App-wide, 100% on-device telemetry & statistics collector.
 * Records screen time, game/mode/filter choices, normalized movement kinematics,
 * scores, accuracy, and pose-tracking health across ALL modes.
 * Never records video, camera frames, images, or personal data.
 */
export class AppTelemetryCollector {
  private store: AppTelemetryStore
  readonly sessionId: string
  private sessionStartedMs: number
  private currentScreen: string | null = null
  private screenEnteredMs = 0
  private activeMatch: ActiveMatchState | null = null
  private sessionRecord: TelemetrySessionRecord

  constructor(meta: { language: string; viewport: { w: number; h: number; dpr: number } }) {
    this.store = loadAppTelemetryStore()
    this.sessionStartedMs = Date.now()
    const nowIso = new Date(this.sessionStartedMs).toISOString()
    this.sessionId = `sess-${this.sessionStartedMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    this.store.lifetime.totalSessions += 1
    this.store.lifetime.languageCounts[meta.language] = (this.store.lifetime.languageCounts[meta.language] ?? 0) + 1
    this.sessionRecord = {
      sessionId: this.sessionId,
      startedAtIso: nowIso,
      lastActiveAtIso: nowIso,
      totalActiveSec: 0,
      matchesStarted: 0,
      matchesCompleted: 0,
      modesUsed: [],
      gamesPlayed: [],
      language: meta.language,
      viewport: meta.viewport,
    }
    this.store.sessions.push(this.sessionRecord)
    saveAppTelemetryStore(this.store)
  }

  enterScreen(screen: string, nowMs = Date.now()): void {
    this.flushCurrentScreenTime(nowMs)
    this.currentScreen = screen
    this.screenEnteredMs = nowMs
    this.store.lifetime.screenVisits[screen] = (this.store.lifetime.screenVisits[screen] ?? 0) + 1
    this.touchSession(nowMs)
    saveAppTelemetryStore(this.store)
  }

  private flushCurrentScreenTime(nowMs = Date.now()): void {
    if (!this.currentScreen || this.screenEnteredMs <= 0) return
    const deltaSec = Math.max(0, Math.min(3600, (nowMs - this.screenEnteredMs) / 1000))
    if (deltaSec >= 0.1) {
      const prev = this.store.lifetime.screenTimeSec[this.currentScreen] ?? 0
      this.store.lifetime.screenTimeSec[this.currentScreen] = Number((prev + deltaSec).toFixed(1))
      this.store.lifetime.totalAppTimeSec = Number((this.store.lifetime.totalAppTimeSec + deltaSec).toFixed(1))
      this.sessionRecord.totalActiveSec = Number((this.sessionRecord.totalActiveSec + deltaSec).toFixed(1))
    }
    this.screenEnteredMs = nowMs
  }

  private touchSession(nowMs = Date.now()): void {
    this.sessionRecord.lastActiveAtIso = new Date(nowMs).toISOString()
  }

  private ensureGameStats(gameId: GameId): GameCumulativeStats {
    if (!this.store.perGame[gameId]) this.store.perGame[gameId] = emptyGameStats()
    return this.store.perGame[gameId]!
  }

  recordChoice(type: TelemetryChoiceType, value: string, meta?: Record<string, string | number | boolean>): void {
    const nowIso = new Date().toISOString()
    this.store.choices.push({ atIso: nowIso, sessionId: this.sessionId, type, value, meta })
    if (type === 'game_select' && (GAME_ORDER as readonly string[]).includes(value)) {
      this.ensureGameStats(value as GameId).choices += 1
    } else if (type === 'mode_select') {
      this.store.lifetime.modeCounts[value] = (this.store.lifetime.modeCounts[value] ?? 0) + 1
      if (!this.sessionRecord.modesUsed.includes(value)) this.sessionRecord.modesUsed.push(value)
    } else if (type === 'impact_filter') {
      this.store.lifetime.filterCounts[value] = (this.store.lifetime.filterCounts[value] ?? 0) + 1
    } else if (type === 'difficulty_change') {
      this.store.lifetime.difficultyCounts[value] = (this.store.lifetime.difficultyCounts[value] ?? 0) + 1
    } else if (type === 'player_count_change') {
      this.store.lifetime.playerCountCounts[value] = (this.store.lifetime.playerCountCounts[value] ?? 0) + 1
    } else if (type === 'language_change') {
      this.store.lifetime.languageCounts[value] = (this.store.lifetime.languageCounts[value] ?? 0) + 1
      this.sessionRecord.language = value
    }
    this.touchSession()
    saveAppTelemetryStore(this.store)
  }

  beginMatch(params: {
    matchId: string
    mode: TelemetryPlayMode
    gameId: GameId
    difficulty: Difficulty
    playerCount: PlayerCount
    soloMode: SoloMode
    lowImpact: boolean
    introDurationSec: number
    manualStartUsed: boolean
    calibrations: Partial<Record<Lane, Calibration>>
  }): void {
    if (this.activeMatch) this.finalizeMatch(null, true)
    const now = Date.now()
    const calSnap: AppMatchTelemetry['calibrationSnapshot'] = {}
    for (const lane of ['P1', 'P2'] as const) {
      const c = params.calibrations[lane]
      if (!c) continue
      calSnap[lane] = {
        H: Math.round(c.H),
        torso: Math.round(c.limbs.torso),
        upperArm: Math.round(c.limbs.upperArm),
        hipYFrac: Number((c.neutralHipY / Math.max(1, c.frameH)).toFixed(3)),
      }
    }
    this.activeMatch = {
      matchId: params.matchId,
      mode: params.mode,
      gameId: params.gameId,
      difficulty: params.difficulty,
      playerCount: params.playerCount,
      soloMode: params.soloMode,
      lowImpact: params.lowImpact,
      startedAtMs: now,
      startedAtIso: new Date(now).toISOString(),
      introDurationSec: Number(Math.max(0, params.introDurationSec).toFixed(1)),
      manualStartUsed: params.manualStartUsed,
      move: { P1: createLaneMoveAccum(), P2: createLaneMoveAccum() },
      timeline: [],
      lastMoveSampleMs: 0,
      lastTimelineBucketSec: -1,
      fpsSum: 0,
      fpsMin: Infinity,
      poseHzSum: 0,
      inferMsSum: 0,
      maxPoseAgeMs: 0,
      perfSamples: 0,
      p1ValidSamples: 0,
      p2ValidSamples: 0,
      droppedSamples: 0,
      maxQualityTier: 0,
      pauseReasons: [],
      calSnap,
    }
    this.sessionRecord.matchesStarted += 1
    if (!this.sessionRecord.modesUsed.includes(params.mode)) this.sessionRecord.modesUsed.push(params.mode)
    if (!this.sessionRecord.gamesPlayed.includes(params.gameId)) this.sessionRecord.gamesPlayed.push(params.gameId)
    this.store.lifetime.totalMatchesStarted += 1
    this.store.lifetime.modeCounts[params.mode] = (this.store.lifetime.modeCounts[params.mode] ?? 0) + 1
    this.store.lifetime.difficultyCounts[params.difficulty] = (this.store.lifetime.difficultyCounts[params.difficulty] ?? 0) + 1
    const pKey = params.playerCount === 2 ? '2p' : params.soloMode === 'cpu' ? '1p-cpu' : '1p-solo'
    this.store.lifetime.playerCountCounts[pKey] = (this.store.lifetime.playerCountCounts[pKey] ?? 0) + 1
    const gs = this.ensureGameStats(params.gameId)
    gs.starts += 1
    gs.totalIntroSec = Number((gs.totalIntroSec + this.activeMatch.introDurationSec).toFixed(1))
    if (params.manualStartUsed) gs.manualStarts += 1
    this.touchSession(now)
    saveAppTelemetryStore(this.store)
  }

  /**
   * Samples normalized joint movement & tracking health at ~4 Hz (every 250 ms).
   * Zero video, zero images, zero raw pixels persisted.
   */
  samplePlayFrame(
    nowMs: number,
    frame: FrameInput | null,
    cals: Partial<Record<Lane, Calibration>>,
    perf: {
      renderFps: number
      poseHz: number
      inferenceMs: number
      poseAgeMs: number
      droppedSamples: number
      qualityTier: number
      pauseReasons: readonly string[]
    },
  ): void {
    const a = this.activeMatch
    if (!a) return
    if (nowMs - a.lastMoveSampleMs < 250) return
    a.lastMoveSampleMs = nowMs

    a.perfSamples += 1
    if (perf.renderFps > 0) {
      a.fpsSum += perf.renderFps
      if (perf.renderFps < a.fpsMin) a.fpsMin = perf.renderFps
    }
    a.poseHzSum += Math.max(0, perf.poseHz)
    a.inferMsSum += Math.max(0, perf.inferenceMs)
    if (perf.poseAgeMs > a.maxPoseAgeMs) a.maxPoseAgeMs = Math.round(perf.poseAgeMs)
    a.droppedSamples = Math.max(a.droppedSamples, perf.droppedSamples)
    a.maxQualityTier = Math.max(a.maxQualityTier, perf.qualityTier)
    a.pauseReasons = [...perf.pauseReasons]

    const p1 = frame?.players.P1 ?? null
    const p2 = frame?.players.P2 ?? null
    if (p1?.valid) a.p1ValidSamples += 1
    if (p2?.valid) a.p2ValidSamples += 1

    this.sampleLaneKinematics(a.move.P1, p1, cals.P1, nowMs)
    this.sampleLaneKinematics(a.move.P2, p2, cals.P2, nowMs)

    const elapsedSec = Math.floor((nowMs - a.startedAtMs) / 2000) * 2
    if (elapsedSec > a.lastTimelineBucketSec && a.timeline.length < 180) {
      a.lastTimelineBucketSec = elapsedSec
      a.timeline.push({
        tSec: elapsedSec,
        p1SpeedH: Number(a.move.P1.lastInstantSpeedH.toFixed(2)),
        p2SpeedH: Number(a.move.P2.lastInstantSpeedH.toFixed(2)),
        p1Valid: Boolean(p1?.valid),
        p2Valid: Boolean(p2?.valid),
      })
    }
  }

  private sampleLaneKinematics(acc: LaneMoveAccum, pf: PlayerFrame | null, cal: Calibration | undefined, nowMs: number): void {
    acc.samples += 1
    acc.lastInstantSpeedH = 0
    if (!pf || !pf.valid || !cal || cal.H <= 1) {
      acc.prevLWrist = null
      acc.prevRWrist = null
      acc.prevLAnkle = null
      acc.prevRAnkle = null
      acc.prevTorso = null
      acc.prevTsMs = nowMs
      return
    }
    acc.validSamples += 1
    const H = cal.H
    const dtSec = acc.prevTsMs > 0 ? Math.max(0.05, Math.min(1.5, (nowMs - acc.prevTsMs) / 1000)) : 0.25
    acc.prevTsMs = nowMs

    const lw = pf.j.lWrist?.ok ? { x: pf.j.lWrist.x, y: pf.j.lWrist.y } : null
    const rw = pf.j.rWrist?.ok ? { x: pf.j.rWrist.x, y: pf.j.rWrist.y } : null
    const la = pf.j.lAnkle?.ok ? { x: pf.j.lAnkle.x, y: pf.j.lAnkle.y } : null
    const ra = pf.j.rAnkle?.ok ? { x: pf.j.rAnkle.x, y: pf.j.rAnkle.y } : null
    const hipOk = pf.j.lHip?.ok && pf.j.rHip?.ok
    const shOk = pf.j.lShoulder?.ok && pf.j.rShoulder?.ok
    const torso = hipOk
      ? { x: (pf.j.lHip.x + pf.j.rHip.x) / 2, y: (pf.j.lHip.y + pf.j.rHip.y) / 2 }
      : shOk
        ? { x: (pf.j.lShoulder.x + pf.j.rShoulder.x) / 2, y: (pf.j.lShoulder.y + pf.j.rShoulder.y) / 2 }
        : null

    const dHands = distH(acc.prevLWrist, lw, H) + distH(acc.prevRWrist, rw, H)
    const dFeet = distH(acc.prevLAnkle, la, H) + distH(acc.prevRAnkle, ra, H)
    const dTorso = distH(acc.prevTorso, torso, H)

    acc.handDistanceH += dHands
    acc.footDistanceH += dFeet
    acc.torsoDistanceH += dTorso

    acc.prevLWrist = lw
    acc.prevRWrist = rw
    acc.prevLAnkle = la
    acc.prevRAnkle = ra
    acc.prevTorso = torso

    // Combined body velocity in body-heights / sec (clamped to sane human max 12 H/s)
    const instantSpeedH = Math.min(12, (dHands + dFeet + dTorso) / dtSec)
    acc.lastInstantSpeedH = instantSpeedH
    acc.speedSumH += instantSpeedH
    if (instantSpeedH > acc.peakSpeedH) acc.peakSpeedH = instantSpeedH
    if (instantSpeedH >= 0.35) acc.activeSamples += 1

    // Hands raised above shoulders
    const shY = shOk ? (pf.j.lShoulder.y + pf.j.rShoulder.y) / 2 : null
    if (shY !== null && ((lw && lw.y < shY - 0.04 * H) || (rw && rw.y < shY - 0.04 * H))) {
      acc.handsRaisedSamples += 1
    }

    // Jump & duck edge detection relative to calibrated neutral hip height
    if (hipOk) {
      const hipY = (pf.j.lHip.y + pf.j.rHip.y) / 2
      const riseH = (cal.neutralHipY - hipY) / H
      if (!acc.inJump && riseH > 0.11) {
        acc.inJump = true
        acc.jumpsDetected += 1
      } else if (acc.inJump && riseH < 0.05) {
        acc.inJump = false
      }
      const dropH = (hipY - cal.neutralHipY) / H
      if (!acc.inDuck && dropH > 0.12) {
        acc.inDuck = true
        acc.ducksDetected += 1
      } else if (acc.inDuck && dropH < 0.06) {
        acc.inDuck = false
      }
    }
  }

  recordMatchResult(result: Result): void {
    this.finalizeMatch(result, false)
  }

  abortActiveMatch(): void {
    if (this.activeMatch) this.finalizeMatch(null, true)
  }

  private finalizeMatch(result: Result | null, aborted: boolean): void {
    const a = this.activeMatch
    if (!a) return
    const endMs = Date.now()
    const durationSec = Number(Math.max(0, (endMs - a.startedAtMs) / 1000).toFixed(1))
    const p1Move = finalizeLaneMovement(a.move.P1, durationSec)
    const p2Move = a.playerCount === 2 ? finalizeLaneMovement(a.move.P2, durationSec) : emptyLaneMovement()
    const p1Acc = result ? extractAccuracyPct(a.gameId, result.stats?.P1) : null
    const p2Acc = result && a.playerCount === 2 ? extractAccuracyPct(a.gameId, result.stats?.P2) : null
    const n = Math.max(1, a.perfSamples)
    const avgFps = a.perfSamples > 0 ? Number((a.fpsSum / n).toFixed(1)) : 0
    const avgPoseHz = a.perfSamples > 0 ? Number((a.poseHzSum / n).toFixed(1)) : 0
    const p1ValidPct = a.perfSamples > 0 ? Math.round((a.p1ValidSamples / n) * 100) : 0
    const p2ValidPct = a.perfSamples > 0 ? Math.round((a.p2ValidSamples / n) * 100) : 0

    const record: AppMatchTelemetry = {
      matchId: a.matchId,
      sessionId: this.sessionId,
      mode: a.mode,
      gameId: a.gameId,
      difficulty: a.difficulty,
      playerCount: a.playerCount,
      soloMode: a.soloMode,
      lowImpact: a.lowImpact,
      startedAtIso: a.startedAtIso,
      endedAtIso: new Date(endMs).toISOString(),
      durationSec,
      introDurationSec: a.introDurationSec,
      manualStartUsed: a.manualStartUsed,
      completed: result !== null,
      aborted,
      winner: result?.winner ?? null,
      reason: result?.reason ?? null,
      scores: result ? { ...result.scores } : null,
      accuracyPct: { P1: p1Acc, P2: p2Acc },
      stats: result ? result.stats : null,
      movement: { P1: p1Move, P2: p2Move },
      timeline: a.timeline,
      tracking: {
        samples: a.perfSamples,
        avgRenderFps: avgFps,
        minRenderFps: a.fpsMin < Infinity ? Number(a.fpsMin.toFixed(1)) : 0,
        avgPoseHz,
        avgInferenceMs: a.perfSamples > 0 ? Number((a.inferMsSum / n).toFixed(1)) : 0,
        maxPoseAgeMs: a.maxPoseAgeMs,
        p1ValidPct,
        p2ValidPct,
        droppedSamples: a.droppedSamples,
        maxQualityTier: a.maxQualityTier,
        pauseCount: a.pauseReasons.length,
        pauseReasons: a.pauseReasons,
      },
      calibrationSnapshot: a.calSnap,
    }

    // Update cumulative lifetime & per-game statistics
    const lt = this.store.lifetime
    lt.totalPlayTimeSec = Number((lt.totalPlayTimeSec + durationSec).toFixed(1))
    if (result) {
      lt.totalMatchesCompleted += 1
      this.sessionRecord.matchesCompleted += 1
    } else if (aborted) {
      lt.totalMatchesAborted += 1
    }
    const handAdd = p1Move.handDistanceH + p2Move.handDistanceH
    const footAdd = p1Move.footDistanceH + p2Move.footDistanceH
    const torsoAdd = p1Move.torsoDistanceH + p2Move.torsoDistanceH
    const jumpsAdd = p1Move.jumpsDetected + p2Move.jumpsDetected
    const ducksAdd = p1Move.ducksDetected + p2Move.ducksDetected
    const kcalAdd = p1Move.estimatedActiveKcal + p2Move.estimatedActiveKcal

    lt.totalHandDistanceH = Number((lt.totalHandDistanceH + handAdd).toFixed(2))
    lt.totalFootDistanceH = Number((lt.totalFootDistanceH + footAdd).toFixed(2))
    lt.totalTorsoDistanceH = Number((lt.totalTorsoDistanceH + torsoAdd).toFixed(2))
    lt.totalJumps += jumpsAdd
    lt.totalDucks += ducksAdd
    lt.totalEstimatedKcal = Number((lt.totalEstimatedKcal + kcalAdd).toFixed(2))

    const gs = this.ensureGameStats(a.gameId)
    gs.totalPlaySec = Number((gs.totalPlaySec + durationSec).toFixed(1))
    if (result) {
      gs.completions += 1
      if (result.winner === 'P1') gs.p1Wins += 1
      else if (result.winner === 'P2') gs.p2Wins += 1
      else gs.draws += 1
      gs.scoreSumP1 += result.scores.P1
      gs.scoreCountP1 += 1
      if (result.scores.P1 > gs.bestScoreP1) gs.bestScoreP1 = result.scores.P1
      if (a.playerCount === 2 || a.soloMode === 'cpu') {
        gs.scoreSumP2 += result.scores.P2
        gs.scoreCountP2 += 1
        if (result.scores.P2 > gs.bestScoreP2) gs.bestScoreP2 = result.scores.P2
      }
      if (p1Acc !== null) {
        gs.accuracySum += p1Acc
        gs.accuracySamples += 1
      }
      if (p2Acc !== null) {
        gs.accuracySum += p2Acc
        gs.accuracySamples += 1
      }
    } else if (aborted) {
      gs.aborts += 1
    }

    gs.handDistanceH = Number((gs.handDistanceH + handAdd).toFixed(2))
    gs.footDistanceH = Number((gs.footDistanceH + footAdd).toFixed(2))
    gs.torsoDistanceH = Number((gs.torsoDistanceH + torsoAdd).toFixed(2))
    gs.jumpsDetected += jumpsAdd
    gs.ducksDetected += ducksAdd
    gs.estimatedActiveKcal = Number((gs.estimatedActiveKcal + kcalAdd).toFixed(2))
    gs.activeSec = Number((gs.activeSec + (p1Move.activeMovementPct / 100) * durationSec).toFixed(1))
    if (a.perfSamples > 0) {
      gs.fpsSum = Number((gs.fpsSum + avgFps).toFixed(1))
      gs.poseHzSum = Number((gs.poseHzSum + avgPoseHz).toFixed(1))
      gs.p1ValidSum += p1ValidPct
      gs.p2ValidSum += p2ValidPct
      gs.trackingMatches += 1
      gs.totalPauses += a.pauseReasons.length
    }

    this.store.matches.push(record)
    this.activeMatch = null
    this.touchSession(endMs)
    saveAppTelemetryStore(this.store)
  }

  flush(): void {
    this.flushCurrentScreenTime()
    this.touchSession()
    saveAppTelemetryStore(this.store)
  }

  dispose(): void {
    if (this.activeMatch) this.finalizeMatch(null, true)
    this.flushCurrentScreenTime()
    this.touchSession()
    saveAppTelemetryStore(this.store)
  }
}

export function buildSummaryExport(store: AppTelemetryStore) {
  const games = Object.entries(store.perGame).map(([gameId, g]) => {
    const stats = g!
    return {
      gameId,
      choices: stats.choices,
      starts: stats.starts,
      completions: stats.completions,
      completionPct: stats.starts > 0 ? Math.round((stats.completions / stats.starts) * 100) : 0,
      totalPlaySec: stats.totalPlaySec,
      avgScoreP1: stats.scoreCountP1 > 0 ? Math.round(stats.scoreSumP1 / stats.scoreCountP1) : null,
      bestScoreP1: stats.bestScoreP1,
      avgAccuracyPct: stats.accuracySamples > 0 ? Math.round(stats.accuracySum / stats.accuracySamples) : null,
      totalMovementH: Number((stats.handDistanceH + stats.footDistanceH + stats.torsoDistanceH).toFixed(2)),
      jumpsDetected: stats.jumpsDetected,
      ducksDetected: stats.ducksDetected,
      avgFps: stats.trackingMatches > 0 ? Number((stats.fpsSum / stats.trackingMatches).toFixed(1)) : null,
      avgPoseHz: stats.trackingMatches > 0 ? Number((stats.poseHzSum / stats.trackingMatches).toFixed(1)) : null,
      avgP1ValidPct: stats.trackingMatches > 0 ? Math.round(stats.p1ValidSum / stats.trackingMatches) : null,
    }
  })
  return {
    schemaVersion: store.schemaVersion,
    exportType: 'cumulative-summary',
    exportedAtIso: new Date().toISOString(),
    privacy: store.privacy,
    createdAtIso: store.createdAtIso,
    updatedAtIso: store.updatedAtIso,
    lifetime: store.lifetime,
    games,
  }
}

export function buildMovementAccuracyExport(store: AppTelemetryStore) {
  return {
    schemaVersion: store.schemaVersion,
    exportType: 'movement-and-accuracy',
    exportedAtIso: new Date().toISOString(),
    privacy: store.privacy,
    totalMatches: store.matches.length,
    matches: store.matches.map((m) => ({
      matchId: m.matchId,
      sessionId: m.sessionId,
      mode: m.mode,
      gameId: m.gameId,
      difficulty: m.difficulty,
      playerCount: m.playerCount,
      startedAtIso: m.startedAtIso,
      durationSec: m.durationSec,
      completed: m.completed,
      scores: m.scores,
      accuracyPct: m.accuracyPct,
      stats: m.stats,
      movement: m.movement,
      timeline: m.timeline,
      tracking: m.tracking,
    })),
  }
}

export function importAndMergeTelemetryStore(incomingRaw: unknown): { ok: boolean; error?: string; store?: AppTelemetryStore } {
  if (!incomingRaw || typeof incomingRaw !== 'object') {
    return { ok: false, error: 'Invalid JSON file.' }
  }
  const inc = incomingRaw as Partial<AppTelemetryStore>
  if (inc.schemaVersion !== '2.0' || !inc.lifetime) {
    return { ok: false, error: 'Unsupported telemetry schema (expected MOVAFETTI schemaVersion 2.0).' }
  }
  const cur = loadAppTelemetryStore()
  const knownSessions = new Set(cur.sessions.map((s) => s.sessionId))
  const knownMatches = new Set(cur.matches.map((m) => m.matchId))

  const newSessions = (inc.sessions ?? []).filter((s) => !knownSessions.has(s.sessionId))
  const newMatches = (inc.matches ?? []).filter((m) => !knownMatches.has(m.matchId))

  for (const s of newSessions) {
    cur.sessions.push(s)
    cur.lifetime.totalSessions += 1
    cur.lifetime.totalAppTimeSec = Number((cur.lifetime.totalAppTimeSec + (s.totalActiveSec || 0)).toFixed(1))
  }

  for (const m of newMatches) {
    cur.matches.push(m)
    cur.lifetime.totalMatchesStarted += 1
    if (m.completed) cur.lifetime.totalMatchesCompleted += 1
    if (m.aborted) cur.lifetime.totalMatchesAborted += 1
    cur.lifetime.totalPlayTimeSec = Number((cur.lifetime.totalPlayTimeSec + m.durationSec).toFixed(1))
    const hAdd = (m.movement?.P1?.handDistanceH ?? 0) + (m.movement?.P2?.handDistanceH ?? 0)
    const fAdd = (m.movement?.P1?.footDistanceH ?? 0) + (m.movement?.P2?.footDistanceH ?? 0)
    const tAdd = (m.movement?.P1?.torsoDistanceH ?? 0) + (m.movement?.P2?.torsoDistanceH ?? 0)
    const jAdd = (m.movement?.P1?.jumpsDetected ?? 0) + (m.movement?.P2?.jumpsDetected ?? 0)
    const dAdd = (m.movement?.P1?.ducksDetected ?? 0) + (m.movement?.P2?.ducksDetected ?? 0)
    const kAdd = (m.movement?.P1?.estimatedActiveKcal ?? 0) + (m.movement?.P2?.estimatedActiveKcal ?? 0)
    cur.lifetime.totalHandDistanceH = Number((cur.lifetime.totalHandDistanceH + hAdd).toFixed(2))
    cur.lifetime.totalFootDistanceH = Number((cur.lifetime.totalFootDistanceH + fAdd).toFixed(2))
    cur.lifetime.totalTorsoDistanceH = Number((cur.lifetime.totalTorsoDistanceH + tAdd).toFixed(2))
    cur.lifetime.totalJumps += jAdd
    cur.lifetime.totalDucks += dAdd
    cur.lifetime.totalEstimatedKcal = Number((cur.lifetime.totalEstimatedKcal + kAdd).toFixed(2))

    if (!cur.perGame[m.gameId]) cur.perGame[m.gameId] = emptyGameStats()
    const gs = cur.perGame[m.gameId]!
    gs.starts += 1
    if (m.completed) gs.completions += 1
    if (m.aborted) gs.aborts += 1
    gs.totalPlaySec = Number((gs.totalPlaySec + m.durationSec).toFixed(1))
    if (m.scores) {
      gs.scoreSumP1 += m.scores.P1
      gs.scoreCountP1 += 1
      if (m.scores.P1 > gs.bestScoreP1) gs.bestScoreP1 = m.scores.P1
    }
    if (m.accuracyPct?.P1 !== null && m.accuracyPct?.P1 !== undefined) {
      gs.accuracySum += m.accuracyPct.P1
      gs.accuracySamples += 1
    }
    if (m.accuracyPct?.P2 !== null && m.accuracyPct?.P2 !== undefined) {
      gs.accuracySum += m.accuracyPct.P2
      gs.accuracySamples += 1
    }
    gs.handDistanceH = Number((gs.handDistanceH + hAdd).toFixed(2))
    gs.footDistanceH = Number((gs.footDistanceH + fAdd).toFixed(2))
    gs.torsoDistanceH = Number((gs.torsoDistanceH + tAdd).toFixed(2))
    gs.jumpsDetected += jAdd
    gs.ducksDetected += dAdd
    gs.estimatedActiveKcal = Number((gs.estimatedActiveKcal + kAdd).toFixed(2))
  }

  saveAppTelemetryStore(cur)
  return { ok: true, store: cur }
}

export function downloadJsonFile(filename: string, data: unknown): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') return
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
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
