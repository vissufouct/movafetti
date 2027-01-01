import { AudioEngine } from '../audio/engine'
import { AntiTeleportGuard, AutoScaleAdapter, OneEuroTrackFilter } from '../core/accuracy-lab'
import {
  Calibrator,
  DriftMonitor,
  evaluateSpotLock,
  makeAutoCalibration,
  type Calibration,
  type SpotLockIssue,
  type SpotLockState,
} from '../core/calibration'
import { clock } from '../core/clock'
import { ENGINE_TUNING, MatchEngine, type PauseReason } from '../core/engine'
import { TrackFilter } from '../core/filter'
import { toDisplayPose } from '../core/landmarks'
import { LaneTracker } from '../core/lanes'
import { inferLowerBody } from '../core/lower-body-infer'
import { ReadinessController, type ReadyState } from '../core/readiness'
import { VrSwipeDetector, type VrNavUpdate } from '../core/vr-nav'
import { containRect } from '../core/transform'
import { makeRng, newSeed, shuffle } from '../core/rng'
import {
  advanceCircuit,
  CIRCUIT_MIN_PER_GAME_S,
  circuitChampion,
  commitCircuitMatch,
  createCircuit,
  isCircuitFinished,
  minCircuitMinutes,
  nextMatchId,
  type CircuitState,
  type PlayerCount,
  type PlayMode,
  type RhythmMode,
  type SoloMode,
} from '../core/session'
import { HighScoreStore, isLowerScoreBetter, requiresOpponent } from '../core/highscores'
import { downloadTelemetryJson, RandomLoopTelemetry } from '../core/telemetry'
import { AppTelemetryCollector, type TelemetryPlayMode } from '../core/app-telemetry'
import {
  createTournament,
  getActiveMatch,
  recordTournamentGame,
  TOURNAMENT_MAX_PLAYERS,
  TOURNAMENT_MIN_PLAYERS,
  type TournamentState,
} from '../core/tournament'
import { SoloCpuPartner } from '../core/cpu'
import { SettingsStore, CAMERA_PROFILES, profileToSettingsPatch, type CameraProfile, type Settings } from '../core/settings'
import { getDifficultyLabel, getGameMeta, getHowToPlayVoice, getPromptText, getSpotLockMessage, getUiStrings, t, type Language } from '../core/i18n'
import { GAMES, UI } from '../core/strings'
import {
  DIFFICULTIES,
  GAME_ORDER,
  LANES,
  other,
  type Difficulty,
  type FrameInput,
  type Game,
  type GameId,
  type GameInput,
  type Lane,
  type Result,
  type Track,
} from '../core/types'
import {
  decodeTrackPacket,
  deserializeCalibration,
  encodeTrackPacket,
  formatRoomCode,
  generateNickname,
  normalizeRoomCode,
  remapTrackToLane,
  resolveNickname,
  serializeCalibration,
  type OnlineControlMessage,
} from '../online/codec'
import { OnlinePeerSession, type OnlineConnectionState, type OnlineMetrics, type OnlineRole } from '../online/peer'
import { laserDodgeGame, replayInterruptedCues, validateLaserPractice, type LaserState } from '../games/laser-dodge'
import { poseWallGame, replayCurrentWall, validatePoseWallPractice, type PoseWallState } from '../games/pose-wall'
import { puppetVolleyGame, validateVolleyPractice } from '../games/puppet-volley'
import { barBoundaryBefore, rhythmStrikeGame, RHYTHM_TUNING, validateRhythmPractice, type RhythmEvent, type RhythmState } from '../games/rhythm-strike'
import { avatarBrawlGame, validateBrawlPractice, type BrawlEvent } from '../games/avatar-brawl'
import { lavaCircleGame, validateLavaPractice, type LavaEvent } from '../games/lava-circle'
import { punchLinesGame, validatePunchPractice } from '../games/punch-lines'
import { bugSmashGame, validateBugPractice, type BugEvent } from '../games/bug-smash'
import { skyJuggleGame, validateJugglePractice } from '../games/sky-juggle'
import { poseMemoryGame, validateMemoryPractice } from '../games/pose-memory'
import { jumpTugGame, validateTugPractice } from '../games/jump-tug'
import { depthRushGame, depthRushVariantOf, validateDepthRushPractice } from '../games/depth-rush'
import { fruitSliceGame, validateFruitPractice } from '../games/fruit-slice'
import { goofyDanceGame, validateGoofyDancePractice } from '../games/goofy-dance'
import { freezeStatueGame, validateFreezeStatuePractice } from '../games/freeze-statue'
import { drawGameIntro, drawGamePreview } from '../render/intro'
import { launchWinnerConfetti } from '../render/confetti'
import { CameraManager, type CameraDevice, type CameraError } from '../providers/camera'
import { MediaPipePoseProvider } from '../providers/mediapipe'
import { buildSyntheticPose, SyntheticPoseProvider, SYNTH_H, SYNTH_W, type SyntheticAction } from '../providers/synthetic'
import type { PoseProvider } from '../providers/types'
import {
  drawArenaWinnerBanner,
  drawCalibrationOverlay,
  drawGameOverlay,
  drawLiveSkeleton,
  drawVrHandArrows,
  drawVrSwitchSilhouette,
  drawReadyOverlay,
  drawRemoteNeonAvatar,
  drawSetupGuides,
  drawStageBackground,
  ParticleSystem,
} from '../render/canvas'
import { gameDiagramSvg } from '../ui/diagrams'

export type ScreenId =
  | 'home'
  | 'choose'
  | 'random-loop-setup'
  | 'vr-browse'
  | 'online-lobby'
  | 'tournament-setup'
  | 'tournament-bracket'
  | 'tournament-call'
  | 'setup'
  | 'calibrate'
  | 'practice'
  | 'intro'
  | 'ready'
  | 'play'
  | 'result'
  | 'circuit-done'
  | 'how-to-play'
  | 'settings'

const IDLE_RELEASE_MS = 90_000
const IDLE_WARN_MS = 80_000
/** Temporary seasonal theme flag — flip to false anytime to restore the standard theme. */
const HAPPY_NEW_YEAR_THEME = true

export class MotionPartyApp {
  private root: HTMLElement
  private settingsStore = new SettingsStore()
  private settings: Settings = this.settingsStore.get()
  private audio = new AudioEngine()
  private camera = new CameraManager()
  private provider: PoseProvider | null = null
  private providerModelVariant: 'full' | 'lite' | null = null
  private synthetic: SyntheticPoseProvider | null = null

  private laneTracker = new LaneTracker()
  private filters: Record<Lane, OneEuroTrackFilter> = { P1: new OneEuroTrackFilter('P1'), P2: new OneEuroTrackFilter('P2') }
  private antiTeleport: Record<Lane, AntiTeleportGuard> = { P1: new AntiTeleportGuard(), P2: new AntiTeleportGuard() }
  private autoScale: Record<Lane, AutoScaleAdapter> = { P1: new AutoScaleAdapter(), P2: new AutoScaleAdapter() }
  private activeRoi: { x: number; y: number; w: number; h: number } | null = null
  private calibrators: Record<Lane, Calibrator> = { P1: new Calibrator('P1'), P2: new Calibrator('P2') }
  private calibrations: Partial<Record<Lane, Calibration>> = {}
  /** Per-player calibration cache for Tournament / 3+ players (cleared on End Session / New Tournament). */
  private calibratedByName = new Map<string, Calibration>()
  private calQueue: Lane[] = []
  private calStage: 'spot-lock' | 'calibrating' | 'wait-hand' = 'spot-lock'
  private calWaitHandMs = 0
  private spotLockState: SpotLockState | null = null
  private spotLockLastIssue: SpotLockIssue | 'ok' | null = null
  private spotLockSpokenAtMs = 0
  private lockedHomeX: Partial<Record<Lane, number>> = {}
  private lockedDividerX = 0.5
  private calLastPhase: 'relaxed' | 'wide' | 'overhead' | 'done' = 'relaxed'
  private calSpokeHold = false
  private calBipCount = 0
  private driftMonitors: Record<Lane, DriftMonitor> = { P1: new DriftMonitor(), P2: new DriftMonitor() }
  private readiness = new ReadinessController()
  private vrSwipe = new VrSwipeDetector()
  private vrLastNav: VrNavUpdate | null = null
  private vrLastValidFrame: { frame: FrameInput; atMs: number } | null = null
  private vrTwoPoseStreak = 0
  private vrUse2pTracking = false
  private vrSwipeFlash: { dir: 'prev' | 'next'; untilMs: number } | null = null
  private particles = new ParticleSystem()
  private cpuPartner = new SoloCpuPartner()

  // Navigation & session state
  private screen: ScreenId = 'home'
  private prevScreen: ScreenId = 'home'
  private playMode: PlayMode | 'tournament' = 'quick'
  private playerCount: PlayerCount = 2
  private soloMode: SoloMode = 'pure'
  private highScores = new HighScoreStore()
  private lastSoloBest: { isNewBest: boolean; best: number; previousBest: number | null } | null = null
  private lastSoloRecordedMatchId = ''
  private selectedGame: GameId = 'laser-dodge'
  private introStartMs = 0
  private rhythmMode: RhythmMode = 'versus'
  private circuit: CircuitState | null = null
  private circuitDurationMin = minCircuitMinutes(GAME_ORDER.length)
  private circuitShuffle = false
  private circuitSelected = new Set<GameId>(GAME_ORDER)
  private chooseFocusedSingle = false
  private gameImpactFilter: 'all' | 'high' | 'moderate' = 'all'
  private quickDurationSec = 60
  private endlessLoop = false
  private endlessPerGameSec = 60
  private endlessSelected = new Set<GameId>(GAME_ORDER)
  private endlessQueue: GameId[] = []
  private endlessGamesPlayed = 0
  private endlessStandings: Record<Lane, number> = { P1: 0, P2: 0 }
  private endlessRecordedMatchId: string | null = null
  private endlessTelemetry: RandomLoopTelemetry | null = null
  private appTelemetry: AppTelemetryCollector
  private appTelemetryFlushTimer: number | null = null
  private lastManualStartUsed = false
  private tournament: TournamentState | null = null
  private tournamentNames: string[] = []
  private tournamentPerGameSec = 30
  private tournamentGamesPerMatch = 3
  private tournamentRecordedMatchId = ''
  private lastTournamentMatchId: string | null = null
  private currentMatchId = ''
  private copycatSwapStarter = false
  private lastResult: Result | null = null
  private practiceDone: Record<Lane, boolean> = { P1: false, P2: false }
  private practiceEnteredMs = 0
  private practiceSpokeReady = false
  private practicedGameKey: string | null = null

  // Active match
  private engine: MatchEngine<unknown, unknown, unknown> | null = null
  private confirmAction: 'restart' | 'leave' | null = null

  // Online Mode (PeerJS P2P Pose-Only — no login, numeric-only room codes)
  private onlineActive = false
  private onlinePeer: OnlinePeerSession | null = null
  private onlineRole: OnlineRole = 'host'
  private onlineState: OnlineConnectionState = 'idle'
  private onlineStatusMsg = ''
  private onlineNickname = ''
  private onlinePlaceholderName = generateNickname()
  private onlineRemoteName = ''
  private onlineRoomInput = ''
  private onlineRemoteTrack: Track | null = null
  private onlineRemoteTrackAtMs = -Infinity
  private onlineMetrics: OnlineMetrics = { rttMs: null, kbPerSec: 0 }
  private onlineCopied = false
  private onlineRoomMode: 'quick' | 'circuit' = 'quick'
  private onlineModeSummary = ''
  private cameraDevices: CameraDevice[] = []
  private cameraError: CameraError | null = null
  private providerError: string | null = null
  private loadingModel = false
  private driftWarning = false

  // Live stage DOM refs
  private stageVideo: HTMLVideoElement
  private stageCanvas: HTMLCanvasElement
  private stageCtx: CanvasRenderingContext2D
  private uiLayer: HTMLElement
  private topStrip: HTMLElement
  private idleBanner: HTMLElement
  private portraitBanner: HTMLElement
  private diagBox: HTMLElement
  private testDock: HTMLElement

  // Loop & timing telemetry
  private rafId: number | null = null
  private lastRafMs = 0
  private lastFrame: FrameInput | null = null
  private lastSampleMs = -Infinity
  private frameW = SYNTH_W
  private frameH = SYNTH_H
  private lastGoodTrackingMs = -Infinity
  private lowRateSinceMs: number | null = null
  private qualityTier: 0 | 1 | 2 | 3 = 0
  private renderFps = 60
  private lastCountdownDigit: number | null = null
  private lastActivityMs = Date.now()
  private idleCheckTimer: number | null = null
  private circuitAutoNextTimer: number | null = null
  private circuitAutoNextSec = 0
  private circuitGestureHoldMs = 0
  private circuitScreenEnteredMs = 0
  private circuitAdvanceFn: (() => void) | null = null
  private lastOrientation = ''
  private hoverPreviewRaf: number | null = null
  private hoverPreviewCanvas: HTMLCanvasElement | null = null
  private hoverPopover: HTMLElement | null = null
  private homeCardsRaf: number | null = null
  private nyFireworksCanvas: HTMLCanvasElement | null = null
  private nyFireworksRaf: number | null = null
  private stopConfetti: (() => void) | null = null
  private arenaCelebrateUntilMs: number | null = null
  private arenaCelebrateResult: Result | null = null
  private recalRestartMatch = false
  private baseCalH: Partial<Record<Lane, number>> = {}

  constructor(root: HTMLElement) {
    this.root = root
    this.root.innerHTML = ''
    this.root.className = 'app-shell'

    // Persistent stage container (video + canvas)
    const stageWrap = document.createElement('div')
    stageWrap.className = 'stage-wrap'
    this.stageVideo = document.createElement('video')
    this.stageVideo.className = 'stage-video'
    this.stageVideo.muted = true
    this.stageVideo.playsInline = true
    this.stageCanvas = document.createElement('canvas')
    this.stageCanvas.className = 'stage-canvas'
    this.stageCtx = this.stageCanvas.getContext('2d')!
    stageWrap.append(this.stageVideo, this.stageCanvas)

    this.uiLayer = document.createElement('div')
    this.uiLayer.style.cssText = 'position:relative;z-index:25;width:100%;height:100%;pointer-events:none;'

    this.topStrip = document.createElement('div')
    this.topStrip.className = 'top-strip'

    this.idleBanner = document.createElement('div')
    this.idleBanner.className = 'idle-warning'
    this.idleBanner.hidden = true

    this.portraitBanner = document.createElement('div')
    this.portraitBanner.className = 'portrait-banner'
    this.portraitBanner.hidden = true

    this.diagBox = document.createElement('div')
    this.diagBox.className = 'diag-box'
    this.diagBox.hidden = true

    this.testDock = document.createElement('div')
    this.testDock.className = 'test-dock'
    this.testDock.hidden = true

    this.root.append(stageWrap, this.uiLayer, this.topStrip, this.idleBanner, this.portraitBanner, this.diagBox, this.testDock)

    this.applySettingsClasses()
    this.audio.setLanguage(this.settings.language)
    this.audio.setVolumes(this.settings.musicVolume, this.settings.sfxVolume, this.settings.muted)
    this.settingsStore.subscribe((s) => {
      const langChanged = s.language !== this.settings.language
      this.settings = s
      this.applySettingsClasses()
      this.audio.setLanguage(s.language)
      this.audio.setVolumes(s.musicVolume, s.sfxVolume, s.muted)
      this.renderTopStrip()
      if (langChanged) this.renderUI()
    })

    this.camera.onStreamEnded(() => {
      if (this.screen === 'play' && this.engine) {
        this.engine.pause('stream-ended', 'Camera disconnected. Reconnect and resume.')
        this.audio.stopMusic()
      }
      this.renderUI()
      this.renderTopStrip()
    })

    this.bindGlobalEvents()
    this.lastOrientation = this.orientationKey()
    this.updatePortraitBanner()

    // Load optional saved online nickname (non-sensitive local preference)
    try {
      this.onlineNickname = window.localStorage.getItem('mp_online_nickname') ?? ''
    } catch {
      /* ignore */
    }

    // Support 1-click numeric invite links (?room=482915)
    if (typeof window !== 'undefined') {
      const roomParam = new URLSearchParams(window.location.search).get('room')
      const validCode = roomParam ? normalizeRoomCode(roomParam) : null
      if (validCode) {
        this.onlineRoomInput = validCode
        this.screen = 'online-lobby'
      }
    }

    // Optional dev/e2e query activation for automated tests (never silently substituted)
    if (__TEST_MODE_ALLOWED__ && typeof window !== 'undefined') {
      this.installDevHook()
      const params = new URLSearchParams(window.location.search)
      if (params.get('testmode') === '1') {
        void this.enableSyntheticTestMode()
      }
    }

    this.renderTopStrip()
    this.renderUI()
    this.appTelemetry = new AppTelemetryCollector({
      language: this.settings.language,
      viewport: {
        w: typeof window !== 'undefined' ? window.innerWidth : SYNTH_W,
        h: typeof window !== 'undefined' ? window.innerHeight : SYNTH_H,
        dpr: typeof window !== 'undefined' ? Number((window.devicePixelRatio || 1).toFixed(2)) : 1,
      },
    })
    this.appTelemetry.enterScreen(this.screen)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onTelemetryVisibility)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.onTelemetryPageHide)
      this.appTelemetryFlushTimer = window.setInterval(() => this.appTelemetry.flush(), 15_000)
    }
    this.startLoop()
    this.idleCheckTimer = window.setInterval(() => this.checkIdleCamera(), 1000)
  }

  private onTelemetryVisibility = () => {
    if (document.visibilityState === 'hidden') this.appTelemetry.flush()
  }

  private onTelemetryPageHide = () => {
    this.appTelemetry.flush()
  }

  private currentTelemetryMode(): TelemetryPlayMode {
    if (this.isOnline) return 'online'
    if (this.endlessLoop) return 'random-loop'
    if (this.playMode === 'circuit') return 'circuit'
    if (this.playMode === 'tournament') return 'tournament'
    return 'quick'
  }

  private applySettingsClasses() {
    this.root.classList.toggle('high-contrast', this.settings.highContrast)
    this.root.classList.toggle('reduced-motion', this.settings.reducedMotion)
    this.root.classList.toggle('theme-new-year', HAPPY_NEW_YEAR_THEME)
    this.diagBox.hidden = !this.settings.diagnostics
    this.syncNewYearFireworks()
  }

  private syncNewYearFireworks() {
    const isMenuScreen =
      this.screen === 'home' ||
      this.screen === 'choose' ||
      this.screen === 'random-loop-setup' ||
      this.screen === 'result' ||
      this.screen === 'circuit-done'
    const shouldRun = HAPPY_NEW_YEAR_THEME && isMenuScreen && !this.settings.reducedMotion
    if (!shouldRun) {
      if (this.nyFireworksRaf !== null) {
        cancelAnimationFrame(this.nyFireworksRaf)
        this.nyFireworksRaf = null
      }
      if (this.nyFireworksCanvas) {
        this.nyFireworksCanvas.remove()
        this.nyFireworksCanvas = null
      }
      return
    }
    if (this.nyFireworksCanvas) return
    const canvas = document.createElement('canvas')
    canvas.className = 'ny-fireworks-canvas'
    canvas.setAttribute('aria-hidden', 'true')
    this.root.prepend(canvas)
    this.nyFireworksCanvas = canvas
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const colors = ['#ffd84d', '#fef08a', '#22e5ff', '#f472b6', '#84ff00']
    type Spark = { x: number; y: number; vx: number; vy: number; col: string; life: number; maxLife: number }
    const sparks: Spark[] = []
    let nextBurstMs = 0
    let lastT = performance.now()

    const spawnBurst = (w: number, h: number) => {
      const bx = w * (0.12 + Math.random() * 0.76)
      const by = h * (0.1 + Math.random() * 0.34)
      const col = colors[Math.floor(Math.random() * colors.length)]
      const count = 18
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.2
        const spd = 45 + Math.random() * 85
        sparks.push({ x: bx, y: by, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, col, life: 0, maxLife: 0.95 + Math.random() * 0.45 })
      }
    }

    const tick = (now: number) => {
      if (this.nyFireworksCanvas !== canvas || !canvas.isConnected) {
        this.nyFireworksRaf = null
        return
      }
      const w = window.innerWidth || 1280
      const h = window.innerHeight || 800
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      const dt = Math.min(0.05, Math.max(0.008, (now - lastT) / 1000))
      lastT = now
      ctx.clearRect(0, 0, w, h)

      if (now >= nextBurstMs) {
        spawnBurst(w, h)
        nextBurstMs = now + 950 + Math.random() * 900
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i]
        s.life += dt
        if (s.life >= s.maxLife) {
          sparks.splice(i, 1)
          continue
        }
        s.vy += 42 * dt
        s.vx *= 0.985
        s.x += s.vx * dt
        s.y += s.vy * dt
        const a = 1 - s.life / s.maxLife
        ctx.save()
        ctx.globalAlpha = a * 0.85
        ctx.fillStyle = s.col
        ctx.shadowColor = s.col
        ctx.shadowBlur = 8
        ctx.beginPath()
        ctx.arc(s.x, s.y, 2.2 * a + 0.8, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
      this.nyFireworksRaf = requestAnimationFrame(tick)
    }
    this.nyFireworksRaf = requestAnimationFrame(tick)
  }

  private orientationKey() {
    return window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait'
  }

  private updatePortraitBanner() {
    const portrait = window.innerHeight > window.innerWidth
    this.portraitBanner.hidden = !portrait
    if (portrait) {
      this.portraitBanner.innerHTML = `<span>${UI.portraitHint}</span><button class="btn" data-act="open-settings">Settings</button>`
      this.portraitBanner.querySelector('[data-act="open-settings"]')?.addEventListener('click', () => this.openSettings())
    }
  }

  private bindGlobalEvents() {
    const touchActivity = () => {
      this.lastActivityMs = Date.now()
      if (!this.idleBanner.hidden) this.idleBanner.hidden = true
    }
    window.addEventListener('pointerdown', touchActivity, { passive: true })
    window.addEventListener('keydown', (e) => {
      touchActivity()
      if (e.key === 'Escape' || (e.key === ' ' && this.screen === 'play')) {
        if (this.screen === 'play' && this.engine) {
          e.preventDefault()
          if (this.engine.phase === 'playing') {
            this.pauseMatch('manual')
          } else if (this.engine.phase === 'paused' && this.engine.pauseReason === 'manual') {
            this.resumeMatch()
          }
        }
      } else if (e.key === 'Enter' && this.screen === 'ready') {
        e.preventDefault()
        this.manualStartReady()
      }
    })

    window.addEventListener('resize', () => {
      this.resizeCanvas()
      this.updatePortraitBanner()
      const orient = this.orientationKey()
      if (orient !== this.lastOrientation) {
        this.lastOrientation = orient
        if (this.screen === 'play' && this.engine && this.engine.phase === 'playing') {
          // PRD A03: pause immediately on rotation, realign coordinates, countdown before play
          this.pauseMatch('rotated', 'Orientation changed. Return to landscape and resume.')
        }
      }
    })

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (this.screen === 'play' && this.engine) {
          this.pauseMatch('tab-hidden', 'Paused while tab was hidden.')
        }
        this.audio.stopMusic()
        // PRD §6: release camera on hidden page
        if (this.camera.isActive) {
          this.camera.stop()
          this.renderTopStrip()
        }
      }
    })
  }

  private resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.qualityTier >= 2 ? 1 : 2)
    const w = Math.max(1, Math.floor(window.innerWidth * dpr))
    const h = Math.max(1, Math.floor(window.innerHeight * dpr))
    if (this.stageCanvas.width !== w || this.stageCanvas.height !== h) {
      this.stageCanvas.width = w
      this.stageCanvas.height = h
    }
  }

  private checkIdleCamera() {
    const inMenu = this.screen === 'home' || this.screen === 'choose' || this.screen === 'how-to-play' || this.screen === 'settings'
    if (!inMenu || (!this.camera.isActive && !this.synthetic)) {
      this.idleBanner.hidden = true
      return
    }
    const idleMs = Date.now() - this.lastActivityMs
    if (idleMs >= IDLE_RELEASE_MS) {
      this.stopCameraOnly()
      this.idleBanner.hidden = true
    } else if (idleMs >= IDLE_WARN_MS) {
      this.idleBanner.hidden = false
      this.idleBanner.innerHTML = `<span>${UI.idleCameraWarning}</span><button class="btn" data-act="keep-cam">Keep camera on</button>`
      this.idleBanner.querySelector('[data-act="keep-cam"]')?.addEventListener('click', () => {
        this.lastActivityMs = Date.now()
        this.idleBanner.hidden = true
      })
    }
  }

  // ---- Camera & Provider lifecycle ----

  private async startLiveCamera(deviceId?: string) {
    this.cameraError = null
    this.providerError = null
    this.synthetic = null
    this.testDock.hidden = true
    this.renderUI()

    try {
      await this.camera.start(this.stageVideo, deviceId, { tallFrame: this.settings.tallFrame })
      this.cameraDevices = await this.camera.listDevices()
      this.frameW = this.stageVideo.videoWidth || SYNTH_W
      this.frameH = this.stageVideo.videoHeight || SYNTH_H
    } catch (err) {
      this.cameraError = (err as CameraError)?.kind ? (err as CameraError) : { kind: 'unknown', message: 'Camera error', hint: 'Try again.' }
      this.renderTopStrip()
      this.renderUI()
      return
    }

    await this.ensureLiveProvider()
    this.renderTopStrip()
    // Stay on Camera Setup when switching devices or returning from Calibration;
    // only auto-advance to calibration on the initial hands-free Enable Camera click from a game flow.
    if (
      !deviceId &&
      this.screen === 'setup' &&
      this.camera.isActive &&
      this.provider?.status().ready &&
      this.prevScreen !== 'home' &&
      this.prevScreen !== 'calibrate' &&
      this.prevScreen !== 'settings'
    ) {
      // Decision #1: auto-calibrate silently on camera start so players jump straight into fun!
      this.ensureAutoCalibrations()
      this.enterReady()
      return
    }
    this.renderUI()
  }

  private async ensureLiveProvider() {
    const wantKind = this.settings.providerMode === 'split-crop' ? 'mediapipe-split' : 'mediapipe-full'
    if (
      this.provider &&
      this.provider.kind === wantKind &&
      this.providerModelVariant === this.settings.modelVariant &&
      this.provider.status().ready
    ) {
      return
    }
    this.provider?.dispose()
    this.provider = null
    this.providerModelVariant = null
    this.loadingModel = true
    this.providerError = null
    this.renderUI()
    try {
      const mp = new MediaPipePoseProvider({
        modelVariant: this.settings.modelVariant,
        mode: this.settings.providerMode,
      })
      await mp.init()
      this.provider = mp
      this.providerModelVariant = this.settings.modelVariant
    } catch (err) {
      this.providerError = err instanceof Error ? err.message : 'Failed to load local pose model.'
    } finally {
      this.loadingModel = false
      this.renderUI()
    }
  }

  async enableSyntheticTestMode() {
    if (!__TEST_MODE_ALLOWED__) return
    this.camera.stop()
    this.provider?.dispose()
    this.cameraError = null
    this.providerError = null
    const synth = new SyntheticPoseProvider()
    await synth.init()
    this.synthetic = synth
    this.provider = synth
    this.frameW = SYNTH_W
    this.frameH = SYNTH_H
    this.renderTopStrip()
    this.renderTestDock()
    this.renderUI()
  }

  stopCameraOnly() {
    this.camera.stop()
    this.provider?.dispose()
    this.provider = null
    this.synthetic = null
    this.testDock.hidden = true
    this.lastFrame = null
    this.laneTracker.reset()
    this.renderTopStrip()
    this.renderUI()
  }

  endSession() {
    if (this.endlessTelemetry && this.endlessTelemetry.hasData()) {
      downloadTelemetryJson(this.endlessTelemetry.buildReport())
    }
    this.endlessTelemetry = null
    this.appTelemetry.abortActiveMatch()
    this.audio.stopMusic()
    this.stopCameraOnly()
    this.engine?.clearBuffers()
    this.engine = null
    this.calibrations = {}
    this.calibratedByName.clear()
    this.circuit = null
    this.endlessLoop = false
    this.endlessQueue = []
    this.endlessGamesPlayed = 0
    this.endlessStandings = { P1: 0, P2: 0 }
    this.endlessRecordedMatchId = null
    this.lastResult = null
    this.confirmAction = null
    this.screen = 'home'
    this.renderTopStrip()
    this.renderUI()
  }

  private refillEndlessQueue(avoid?: GameId) {
    const pool = GAME_ORDER.filter((id) => this.endlessSelected.has(id))
    const source = pool.length > 0 ? pool : [...GAME_ORDER]
    const bag = shuffle([...source], makeRng(newSeed()))
    if (avoid && bag.length > 1 && bag[0] === avoid) {
      const last = bag.length - 1
      ;[bag[0], bag[last]] = [bag[last], bag[0]]
    }
    this.endlessQueue = bag
  }

  private peekNextEndlessGame(avoid?: GameId): GameId {
    if (this.endlessQueue.length === 0) this.refillEndlessQueue(avoid)
    return this.endlessQueue[0]
  }

  private popNextEndlessGame(avoid?: GameId): GameId {
    if (this.endlessQueue.length === 0) this.refillEndlessQueue(avoid)
    return this.endlessQueue.shift()!
  }

  private startEndlessRandomLoop() {
    this.playMode = 'quick'
    this.circuit = null
    this.tournament = null
    this.endlessLoop = true
    this.endlessQueue = []
    this.endlessGamesPlayed = 0
    this.endlessStandings = { P1: 0, P2: 0 }
    this.endlessRecordedMatchId = null
    this.endlessTelemetry = new RandomLoopTelemetry({
      playerCount: this.playerCount,
      soloMode: this.soloMode,
      difficulty: this.settings.difficulty,
      lowImpact: this.settings.lowImpact,
      practiceBeforeGame: this.settings.practiceBeforeGame,
      language: this.settings.language,
      modelVariant: this.settings.modelVariant,
      perGameSec: this.endlessPerGameSec,
      gamesInPool: GAME_ORDER.filter((id) => this.endlessSelected.has(id)),
      viewport: {
        w: typeof window !== 'undefined' ? window.innerWidth : 0,
        h: typeof window !== 'undefined' ? window.innerHeight : 0,
        dpr: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      },
      cameraFrame: { w: this.frameW, h: this.frameH },
    })
    this.selectedGame = this.popNextEndlessGame()
    this.renderTopStrip()
    this.enterIntro('auto')
  }

  newPlayers() {
    this.calibrations = {}
    this.calibratedByName.clear()
    this.circuit = null
    this.lastResult = null
    this.laneTracker.reset()
    this.filters.P1.reset()
    this.filters.P2.reset()
    this.antiTeleport.P1.reset()
    this.antiTeleport.P2.reset()
    this.autoScale.P1.reset()
    this.autoScale.P2.reset()
    this.activeRoi = null
    if (this.provider instanceof MediaPipePoseProvider) this.provider.setDynamicRoi(null)
    this.renderUI()
  }

  // ---- Navigation helpers ----

  private clearCircuitAutoNext() {
    if (this.circuitAutoNextTimer !== null) {
      clearInterval(this.circuitAutoNextTimer)
      this.circuitAutoNextTimer = null
    }
    this.circuitAutoNextSec = 0
    this.circuitGestureHoldMs = 0
    this.circuitAdvanceFn = null
  }

  private go(next: ScreenId) {
    if ((this.screen === 'calibrate' || this.screen === 'intro') && next !== this.screen) {
      this.audio.stopSpeaking()
    }
    if (this.screen === 'play' && next !== 'play') {
      if (this.engine && this.engine.phase !== 'finished') {
        this.appTelemetry.abortActiveMatch()
      }
      this.arenaCelebrateUntilMs = null
      this.arenaCelebrateResult = null
    }
    this.clearCircuitAutoNext()
    if (next === 'home') this.endlessLoop = false
    if (next !== 'settings' && next !== 'how-to-play') this.prevScreen = this.screen
    this.screen = next
    this.appTelemetry.enterScreen(next)
    this.confirmAction = null
    this.lastActivityMs = Date.now()
    this.renderTopStrip()
    this.renderUI()
  }

  private openSettings() {
    this.prevScreen = this.screen
    this.screen = 'settings'
    this.appTelemetry.enterScreen('settings')
    this.renderTopStrip()
    this.renderUI()
  }

  private get isOnline(): boolean {
    return this.onlineActive && this.onlinePeer !== null
  }

  private get onlineLocalLane(): Lane {
    return this.onlineRole === 'host' ? 'P1' : 'P2'
  }

  private get onlineRemoteLane(): Lane {
    return other(this.onlineLocalLane)
  }

  private get isSolo(): boolean {
    return !this.isOnline && this.playerCount === 1
  }

  /** True when playing 1P Pure Solo (wide arena, no center divider, High Score chase). */
  private get isPureSolo(): boolean {
    return this.isSolo && this.soloMode === 'pure' && !requiresOpponent(this.selectedGame)
  }

  /** True when playing 1P against the Computer (CPU) opponent. */
  private get isVsCpu(): boolean {
    return this.isSolo && !this.isPureSolo
  }

  private get hasCalibrations(): boolean {
    return this.isSolo ? Boolean(this.calibrations.P1) : Boolean(this.calibrations.P1 && this.calibrations.P2)
  }

  private setPlayerCount(count: PlayerCount) {
    if (this.playerCount === count) return
    this.playerCount = count
    this.appTelemetry.recordChoice('player_count_change', count === 2 ? '2p' : this.soloMode === 'cpu' ? '1p-cpu' : '1p-solo')
    this.calibrations = {}
    this.laneTracker.reset()
    this.filters.P1.reset()
    this.filters.P2.reset()
    this.antiTeleport.P1.reset()
    this.antiTeleport.P2.reset()
    this.autoScale.P1.reset()
    this.autoScale.P2.reset()
    this.activeRoi = null
    if (this.provider instanceof MediaPipePoseProvider) this.provider.setDynamicRoi(null)
    this.renderUI()
  }

  private get effectiveDifficulty(): Difficulty {
    if (this.playMode === 'tournament' && this.tournament) return this.tournament.difficulty
    return this.playMode === 'circuit' && this.circuit ? this.circuit.lockedDifficulty : this.settings.difficulty
  }

  private get effectiveLowImpact(): boolean {
    if (this.playMode === 'tournament' && this.tournament) return this.tournament.lowImpact
    return this.playMode === 'circuit' && this.circuit ? this.circuit.lockedLowImpact : this.settings.lowImpact
  }

  private playerNameForLane(lane: Lane): string {
    if (this.isOnline) {
      const me = this.onlineNickname || this.onlinePlaceholderName
      const remote = this.onlineRemoteName || (this.onlineRemoteLane === 'P1' ? 'Host' : 'Guest')
      return lane === this.onlineLocalLane ? me : remote
    }
    if (this.playMode === 'tournament' && this.tournament) {
      const m = getActiveMatch(this.tournament)
      if (m) return lane === 'P1' ? (m.p1 ?? 'P1') : (m.p2 ?? 'P2')
    }
    return lane === 'P1' ? 'Player 1' : 'Player 2'
  }

  private adaptCalibrationForLane(base: Calibration, lane: Lane): Calibration {
    if (base.lane === lane) return base
    return {
      ...base,
      lane,
      neutralHipX: Math.max(base.frameW * 0.15, Math.min(base.frameW * 0.85, base.frameW - base.neutralHipX)),
    }
  }

  /**
   * Prepare per-player calibration queue:
   * - Calibrates one player at a time (P1, then hand-up to P2).
   * - In Tournament mode, reuses cached calibrations for players already calibrated
   *   earlier so each new player is calibrated ONCE the first time they are called!
   */
  /**
   * Silently build or refresh calibrations from the current live frame (or safe proportional defaults)
   * so players never face mandatory calibration friction unless they manually choose Recalibrate.
   */
  private ensureAutoCalibrations() {
    const smallRoom = this.settings.smallRoom
    if (!this.calibrations.P1) {
      this.calibrations.P1 = makeAutoCalibration(
        'P1',
        this.frameW,
        this.frameH,
        this.lastFrame?.players.P1 ?? null,
        this.isPureSolo,
        smallRoom,
      )
      this.baseCalH.P1 = this.calibrations.P1.H
    }
    if (!this.isSolo && !this.calibrations.P2) {
      this.calibrations.P2 = makeAutoCalibration(
        'P2',
        this.frameW,
        this.frameH,
        this.lastFrame?.players.P2 ?? null,
        false,
        smallRoom,
      )
      this.baseCalH.P2 = this.calibrations.P2.H
    }
  }

  private startCalibration(forceAll = false) {
    this.audio.ensure()
    this.driftWarning = false
    this.calibrators = { P1: new Calibrator('P1'), P2: new Calibrator('P2') }
    this.calLastPhase = 'relaxed'
    this.calSpokeHold = false
    this.calBipCount = 0
    this.calWaitHandMs = 0
    this.spotLockState = null
    this.spotLockLastIssue = null
    this.spotLockSpokenAtMs = 0
    this.lockedHomeX = {}
    this.lockedDividerX = 0.5

    if (this.isOnline) {
      const myLane = this.onlineLocalLane
      if (forceAll) delete this.calibrations[myLane]
      this.calQueue = [myLane]
      this.calStage = 'spot-lock'
      this.go('calibrate')
      this.audio.speak(t('voiceSpotLockSolo'))
      return
    }

    if (this.isSolo) {
      if (forceAll) this.calibrations = {}
      this.calQueue = ['P1']
      this.calStage = 'spot-lock'
      this.go('calibrate')
      this.audio.speak(t('voiceSpotLockSolo'))
      return
    }

    if (this.playMode === 'tournament' && this.tournament && !forceAll) {
      const m = getActiveMatch(this.tournament)
      const p1Name = m?.p1 ?? null
      const p2Name = m?.p2 ?? null
      const q: Lane[] = []
      if (p1Name && this.calibratedByName.has(p1Name)) {
        this.calibrations.P1 = this.adaptCalibrationForLane(this.calibratedByName.get(p1Name)!, 'P1')
      } else {
        delete this.calibrations.P1
        q.push('P1')
      }
      if (p2Name && this.calibratedByName.has(p2Name)) {
        this.calibrations.P2 = this.adaptCalibrationForLane(this.calibratedByName.get(p2Name)!, 'P2')
      } else {
        delete this.calibrations.P2
        q.push('P2')
      }
      if (q.length === 0) {
        // Both tournament players already calibrated earlier -> skip straight to arena!
        this.enterReady()
        this.audio.speak('Both players calibrated. Hand up to start!')
        return
      }
      this.calQueue = q
      this.calStage = 'spot-lock'
      this.go('calibrate')
      this.audio.speak(t('voiceSpotLock2p'))
      return
    }

    this.calibrations = {}
    this.calQueue = ['P1', 'P2']
    this.calStage = 'spot-lock'
    this.go('calibrate')
    this.audio.speak(t('voiceSpotLock2p'))
  }

  private confirmSpotLockAndBeginCalibration() {
    const spot = this.spotLockState
    if (spot) {
      if (spot.p1X !== null) this.lockedHomeX.P1 = spot.p1X
      if (spot.p2X !== null) this.lockedHomeX.P2 = spot.p2X
      this.lockedDividerX = spot.dividerX
      if (spot.narrowRoom) {
        this.calibrators.P1.reduced = true
        this.calibrators.P2.reduced = true
      }
    }
    this.calStage = 'calibrating'
    this.calWaitHandMs = 0
    this.calLastPhase = 'relaxed'
    this.calSpokeHold = false
    this.calBipCount = 0
    this.audio.playSfx('ready')
    const firstLane = this.calQueue[0] ?? 'P1'
    this.audio.speak(t('voiceSpotsLocked', { name: this.playerNameForLane(firstLane) }))
    this.renderUI()
  }

  private enterPracticeOrReady() {
    this.practiceDone = { P1: false, P2: false }
    this.practiceEnteredMs = clock.now()
    this.practiceSpokeReady = false
    this.practicedGameKey = `${this.selectedGame}:${this.circuit?.index ?? 0}:${this.tournament?.activeMatchId ?? 'q'}:${this.endlessGamesPlayed}`
    this.readiness.reset()
    this.lastCountdownDigit = null
    this.go('practice')
    const g = getGameMeta(this.selectedGame)
    this.audio.speak(
      t('voicePracticeStart', {
        game: g.title,
        prompt: g.practicePrompt,
        hand: this.isSolo ? t('voiceHandSolo') : t('voiceHand2p'),
      }),
    )
  }

  private introNext: 'auto' | 'ready' | 'home' | 'choose' = 'auto'

  private introAutoCalibrated = false

  private get introWaitForHand(): boolean {
    return (
      (this.introNext === 'ready' || this.introNext === 'auto') &&
      (this.camera.isActive || Boolean(this.synthetic))
    )
  }

  private anyHandRaised(): boolean {
    if (!this.lastFrame) return false
    const lanes: readonly Lane[] = this.isSolo ? ['P1'] : LANES
    for (const lane of lanes) {
      const pf = this.lastFrame.players[lane]
      if (!pf || !pf.valid) continue
      const j = pf.j
      const shY =
        j.lShoulder.ok && j.rShoulder.ok
          ? (j.lShoulder.y + j.rShoulder.y) / 2
          : j.lShoulder.ok
            ? j.lShoulder.y
            : j.rShoulder.ok
              ? j.rShoulder.y
              : null
      if (shY !== null && ((j.lWrist.ok && j.lWrist.y < shY) || (j.rWrist.ok && j.rWrist.y < shY))) {
        return true
      }
    }
    return false
  }

  private speakCircuitGamePrompt(prefix = '') {
    if (this.playMode !== 'circuit' || !this.circuit) return
    const g = getGameMeta(this.selectedGame)
    const num = this.circuit.index + 1
    const total = this.circuit.games.length
    this.audio.speak(
      t('voiceCircuitGame', {
        prefix,
        num,
        total,
        game: g.title,
        action: g.action,
        hand: this.isSolo ? t('voiceHandSolo') : t('voiceHand2p'),
      }),
    )
  }

  private enterIntro(next: 'auto' | 'ready' | 'home' | 'choose' = 'auto') {
    this.introStartMs = clock.now()
    this.introNext = next
    this.introAutoCalibrated = false
    if (this.synthetic) {
      this.synthetic.centerSolo = this.isPureSolo
    }
    this.readiness.reset()
    this.lastCountdownDigit = null
    if (next === 'auto' || next === 'ready') {
      this.ensureAutoCalibrations()
      // Silently enable live camera in the background while game instructions show
      if (!this.camera.isActive && !this.synthetic) {
        void this.startLiveCamera()
      }
    }
    this.go('intro')
    const howToVoice = getHowToPlayVoice(this.selectedGame)
    if (this.playMode === 'circuit' && this.circuit && (next === 'ready' || this.introWaitForHand)) {
      const num = this.circuit.index + 1
      const total = this.circuit.games.length
      const handCue = this.isSolo ? t('voiceHandSolo') : t('voiceHand2p')
      this.audio.speak(`${t('voiceCircuitGame', { prefix: '', num, total, game: getGameMeta(this.selectedGame).title, action: howToVoice, hand: handCue })}`)
    } else {
      this.audio.speak(howToVoice)
    }
  }

  private finishIntro() {
    if (this.introNext === 'ready') {
      this.enterReady()
      return
    }
    if (this.introNext === 'home') {
      this.go('home')
      return
    }
    if (this.introNext === 'choose') {
      this.go('choose')
      return
    }
    if (!this.camera.isActive && !this.synthetic) {
      this.go('setup')
    } else {
      // Auto-calibrate silently if needed and go straight to arena / warm-up hands-free
      this.ensureAutoCalibrations()
      this.enterReady()
    }
  }

  private enterReady(fromCalibration = false) {
    const key = `${this.selectedGame}:${this.circuit?.index ?? 0}:${this.tournament?.activeMatchId ?? 'q'}:${this.endlessGamesPlayed}`
    if (this.settings.practiceBeforeGame && !this.isOnline && this.practicedGameKey !== key) {
      this.enterPracticeOrReady()
      return
    }
    if (this.synthetic) {
      this.synthetic.centerSolo = this.isPureSolo
    }
    this.readiness.reset()
    this.driftMonitors.P1.reset()
    this.driftMonitors.P2.reset()
    this.driftWarning = false
    this.lastCountdownDigit = null
    this.go('ready')
    if (this.playMode === 'circuit' && this.circuit) {
      this.speakCircuitGamePrompt(fromCalibration ? t('voiceCalCompletePrefix') : '')
    } else if (fromCalibration) {
      this.audio.speak(t('voiceCalComplete'))
    }
  }

  private manualStartReady() {
    this.lastManualStartUsed = true
    // Explicit manual Start click should always trigger the countdown (never silently fail if P2 isn't in frame yet)
    if (this.readiness.triggerStart(true, clock.now())) {
      this.audio.playSfx('ready')
    } else if (this.screen === 'intro' || this.screen === 'ready') {
      this.ensureAutoCalibrations()
      this.startMatch()
    }
  }

  private startMatch(
    _swapCopycat = false,
    onlineOverride?: { seed: number; matchId: string; difficulty: Difficulty; lowImpact: boolean; rhythmMode: RhythmMode; timeLimitMs?: number },
  ) {
    this.recalRestartMatch = false
    this.ensureAutoCalibrations()
    if (!this.calibrations.P1) {
      this.startCalibration()
      return
    }
    this.baseCalH.P1 = this.calibrations.P1.H
    if (this.calibrations.P2) this.baseCalH.P2 = this.calibrations.P2.H
    const baseP1 = this.calibrations.P1
    const adaptedP1: Calibration =
      this.synthetic && this.isSolo
        ? { ...baseP1, neutralHipX: this.isPureSolo ? baseP1.frameW * 0.5 : baseP1.frameW * 0.25 }
        : baseP1
    const cals: Record<Lane, Calibration> = {
      P1: adaptedP1,
      P2: this.isSolo ? this.cpuPartner.calibration : this.calibrations.P2!,
    }
    if (this.synthetic) {
      this.synthetic.centerSolo = this.isPureSolo
    }
    this.cpuPartner.reset()
    const diff = onlineOverride?.difficulty ?? this.effectiveDifficulty
    const lowImpact = onlineOverride?.lowImpact ?? this.effectiveLowImpact
    const seed = onlineOverride?.seed ?? newSeed()
    this.currentMatchId = onlineOverride?.matchId ?? nextMatchId(this.selectedGame)
    this.lastResult = null
    this.particles.clear()
    this.lastGoodTrackingMs = clock.now()
    this.lowRateSinceMs = null
    this.qualityTier = 0

    let eng: MatchEngine<unknown, unknown, unknown>
    const timeLimitMs =
      onlineOverride?.timeLimitMs ??
      (this.playMode === 'circuit' && this.circuit
        ? this.circuit.perGameMs
        : this.playMode === 'tournament' && this.tournament
          ? this.tournament.perGameMs
          : this.endlessLoop
            ? this.endlessPerGameSec * 1000
            : this.playMode === 'quick'
              ? this.quickDurationSec * 1000
              : undefined)
    switch (this.selectedGame) {
      case 'pose-wall':
        eng = new MatchEngine(poseWallGame as Game<unknown, GameInput, unknown, unknown>, { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs, soloPure: this.isPureSolo }, seed)
        break
      case 'laser-dodge':
        eng = new MatchEngine(laserDodgeGame as Game<unknown, GameInput, unknown, unknown>, { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs, soloPure: this.isPureSolo }, seed)
        break
      case 'rhythm-strike': {
        const coop = this.playMode === 'quick' && this.rhythmMode === 'coop'
        eng = new MatchEngine(
          rhythmStrikeGame as Game<unknown, GameInput, unknown, unknown>,
          { difficulty: diff, lowImpact, coop, timingOffsetMs: this.settings.timingOffsetMs, calibrations: cals, timeLimitMs },
          seed,
        )
        const bpm = RHYTHM_TUNING.bpm[diff]
        this.audio.startPercussion(bpm, RHYTHM_TUNING.countInBeats + RHYTHM_TUNING.playableBeats, 0)
        break
      }
      case 'puppet-volley':
        eng = new MatchEngine(puppetVolleyGame as Game<unknown, GameInput, unknown, unknown>, { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs }, seed)
        break
      case 'avatar-brawl':
        eng = new MatchEngine(avatarBrawlGame as Game<unknown, GameInput, unknown, unknown>, { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs }, seed)
        break
      case 'lava-circle':
        eng = new MatchEngine(lavaCircleGame as Game<unknown, GameInput, unknown, unknown>, { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs }, seed)
        break
      case 'punch-lines':
        eng = new MatchEngine(punchLinesGame as Game<unknown, GameInput, unknown, unknown>, { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs }, seed)
        break
      case 'bug-smash':
        eng = new MatchEngine(bugSmashGame as Game<unknown, GameInput, unknown, unknown>, { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs }, seed)
        break
      case 'sky-juggle':
        eng = new MatchEngine(skyJuggleGame as Game<unknown, GameInput, unknown, unknown>, { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs }, seed)
        break
      case 'pose-memory':
        eng = new MatchEngine(poseMemoryGame as Game<unknown, GameInput, unknown, unknown>, { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs }, seed)
        break
      case 'jump-tug':
        eng = new MatchEngine(jumpTugGame as Game<unknown, GameInput, unknown, unknown>, { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs }, seed)
        break
      case 'cyber-hoverboard':
        eng = new MatchEngine(
          depthRushGame as Game<unknown, GameInput, unknown, unknown>,
          {
            variant: depthRushVariantOf(this.selectedGame),
            difficulty: diff,
            lowImpact,
            calibrations: cals,
            timeLimitMs,
            soloPure: this.isPureSolo,
          },
          seed,
        )
        break
      case 'fruit-slice':
        eng = new MatchEngine(
          fruitSliceGame as Game<unknown, GameInput, unknown, unknown>,
          { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs },
          seed,
        )
        break
      case 'goofy-dance':
        eng = new MatchEngine(
          goofyDanceGame as Game<unknown, GameInput, unknown, unknown>,
          { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs, soloPure: this.isPureSolo },
          seed,
        )
        break
      case 'freeze-statue':
        eng = new MatchEngine(
          freezeStatueGame as Game<unknown, GameInput, unknown, unknown>,
          { difficulty: diff, lowImpact, calibrations: cals, timeLimitMs, soloPure: this.isPureSolo },
          seed,
        )
        break
    }

    this.engine = eng
    const introDurSec = Math.max(0, (clock.now() - this.introStartMs) / 1000)
    if (this.endlessLoop && this.endlessTelemetry) {
      this.endlessTelemetry.updateCameraFrame(this.frameW, this.frameH)
      this.endlessTelemetry.beginMatch(
        this.selectedGame,
        introDurSec,
        this.lastManualStartUsed,
        this.calibrations,
      )
    }
    this.appTelemetry.beginMatch({
      matchId: this.currentMatchId,
      mode: this.currentTelemetryMode(),
      gameId: this.selectedGame,
      difficulty: diff,
      playerCount: this.playerCount,
      soloMode: this.soloMode,
      lowImpact,
      introDurationSec: introDurSec,
      manualStartUsed: this.lastManualStartUsed,
      calibrations: cals,
    })
    this.lastManualStartUsed = false
    this.audio.playSfx('go')
    if (this.selectedGame !== 'rhythm-strike') {
      this.audio.startGameMusic(this.selectedGame)
    }
    this.go('play')
  }

  private pauseMatch(reason: PauseReason, detail?: string) {
    if (!this.engine || this.engine.phase === 'finished') return
    this.engine.pause(reason, detail)
    this.audio.stopMusic()
    this.confirmAction = null
    this.renderUI()
  }

  private resumeMatch(requireTrackingFirst = false) {
    if (!this.engine) return
    // Re-sync Rhythm Strike to bar boundary on resume (PRD §4 G3)
    if (this.selectedGame === 'rhythm-strike') {
      const st = this.engine.state as RhythmState
      const barMs = barBoundaryBefore(this.engine.timeMs, st.bpm)
      this.engine.timeMs = barMs
      this.engine.state = { ...st, timeMs: barMs }
    }
    this.filters.P1.reset()
    this.filters.P2.reset()
    this.antiTeleport.P1.reset()
    this.antiTeleport.P2.reset()
    this.autoScale.P1.reset()
    this.autoScale.P2.reset()
    this.activeRoi = null
    if (this.provider instanceof MediaPipePoseProvider) this.provider.setDynamicRoi(null)
    this.engine.requestResume(requireTrackingFirst)
    this.confirmAction = null
    this.renderUI()
  }

  private handleGameEvent(ev: unknown) {
    const e = ev as { type?: string }
    if (!e?.type) return
    switch (e.type) {
      case 'hit': {
        const be = ev as BrawlEvent
        if (be.type === 'hit' && 'blocked' in be) {
          this.audio.playSfx(be.blocked ? 'shield' : 'hit')
        } else {
          this.audio.playSfx('hit')
        }
        break
      }
      case 'attack':
      case 'punch':
        this.audio.playSfx('push')
        break
      case 'erupt':
        this.audio.playSfx('warn')
        break
      case 'escape': {
        const le = ev as LavaEvent
        if (le.type === 'escape') this.audio.playSfx(le.first ? 'point' : 'good')
        break
      }
      case 'smash': {
        const be = ev as BugEvent
        if (be.type === 'smash') this.audio.playSfx(be.delta >= 0 ? 'perfect' : 'miss')
        break
      }
      case 'bounce':
      case 'jump':
        this.audio.playSfx('good')
        break
      case 'pop':
        this.audio.playSfx('miss')
        break
      case 'pose-recalled':
        this.audio.playSfx('point')
        break
      case 'warn':
        this.audio.playSfx('warn')
        break
      case 'orb-collect':
      case 'coin':
      case 'boost':
      case 'ramp':
        this.audio.playSfx('orb')
        break
      case 'slice':
        this.audio.playSfx('perfect')
        break
      case 'bomb':
        this.audio.playSfx('hit')
        break
      case 'wall-pass':
      case 'point':
        this.audio.playSfx('point')
        break
      case 'wall-fail':
        this.audio.playSfx('miss')
        break
      case 'judge': {
        const je = ev as RhythmEvent
        if (je.type === 'judge') {
          this.audio.playSfx(je.grade === 'perfect' ? 'perfect' : je.grade === 'good' ? 'good' : 'miss')
        }
        break
      }
      case 'brace-start':
        this.audio.playSfx('shield')
        break
      case 'push-windup':
        this.audio.playSfx('push')
        break
      case 'charge':
        this.audio.playSfx('charge')
        break
      case 'pose-locked':
        this.audio.playSfx('ready')
        break
      case 'finish':
        this.audio.playSfx('finish')
        this.audio.stopMusic()
        break
      case 'dodge':
      case 'feed':
      case 'spawn':
      case 'round-start':
      case 'recall-start':
      case 'wall-start':
      case 'turn-score':
        this.audio.playSfx('ready')
        break
    }
  }

  // ---- Main animation & inference loop ----

  private startLoop() {
    this.resizeCanvas()
    this.lastRafMs = clock.now()
    const step = () => {
      this.rafId = requestAnimationFrame(step)
      const now = clock.now()
      const dtMs = Math.max(0, Math.min(100, now - this.lastRafMs))
      this.lastRafMs = now
      if (dtMs > 0) this.renderFps = this.renderFps * 0.9 + (1000 / dtMs) * 0.1

      this.resizeCanvas()
      this.pollProvider(now)
      this.tickStage(now, dtMs)
      this.renderCanvas(dtMs / 1000)
      if (this.settings.diagnostics) this.renderDiagnostics(now)
    }
    this.rafId = requestAnimationFrame(step)
  }

  private pollProvider(now: number) {
    const activeStage =
      this.screen === 'setup' ||
      this.screen === 'vr-browse' ||
      this.screen === 'calibrate' ||
      this.screen === 'practice' ||
      this.screen === 'intro' ||
      this.screen === 'ready' ||
      this.screen === 'play' ||
      (this.playMode === 'circuit' && (this.screen === 'result' || this.screen === 'circuit-done')) ||
      (this.endlessLoop && this.screen === 'result')
    if (!activeStage || !this.provider || !this.provider.status().ready) return

    const raw = this.provider.process(this.camera.videoElement, now)
    if (!raw) return

    this.frameW = raw.width
    this.frameH = raw.height
    this.lastSampleMs = raw.captureMs
    const displayPoses = raw.poses.map((p) => toDisplayPose(p, raw.width, raw.height))

    if (this.isOnline) {
      const localLane = this.onlineLocalLane
      const remoteLane = this.onlineRemoteLane
      const { tracks } = this.laneTracker.update(displayPoses, raw.captureMs, raw.width, raw.height, true)
      const localTrack = tracks.P1 ? remapTrackToLane(tracks.P1, localLane, raw.width) : null
      if (localTrack && this.onlinePeer?.isConnected()) {
        this.onlinePeer.sendPosePacket(encodeTrackPacket(localTrack, raw.width, raw.height, raw.captureMs), raw.captureMs)
      }
      const remoteFresh =
        this.onlineRemoteTrack && now - this.onlineRemoteTrackAtMs <= 450 ? this.onlineRemoteTrack : null
      let localFiltered = this.filters[localLane].update(localTrack ?? undefined, raw.captureMs)
      if (!this.synthetic && this.screen !== 'calibrate') {
        const cal = this.calibrations[localLane]
        if (cal) {
          localFiltered = this.antiTeleport[localLane].apply(localFiltered, cal, raw.captureMs)
          if (this.settings.smallRoom) {
            localFiltered = inferLowerBody(localFiltered, cal, raw.width, raw.height).frame
          }
        }
      }
      const remoteFiltered = this.filters[remoteLane].update(remoteFresh ?? undefined, raw.captureMs)
      const players: Record<Lane, typeof localFiltered> =
        localLane === 'P1' ? { P1: localFiltered, P2: remoteFiltered } : { P1: remoteFiltered, P2: localFiltered }
      this.lastFrame = { t: raw.captureMs, frameW: raw.width, frameH: raw.height, players }
      if (this.screen === 'play' && this.engine) {
        this.engine.pushSample(raw.captureMs, { frameW: raw.width, frameH: raw.height, players })
      }
      return
    }

    // On VR Browse, use hysteresis (15 consecutive 2-pose frames) before switching LaneTracker into 2P split mode,
    // so a 1-frame phantom background detection NEVER teleports or drops a centered player!
    if (this.screen === 'vr-browse' && !this.isSolo) {
      if (displayPoses.length >= 2) {
        this.vrTwoPoseStreak = Math.min(20, this.vrTwoPoseStreak + 1)
        if (this.vrTwoPoseStreak >= 15) this.vrUse2pTracking = true
      } else {
        this.vrTwoPoseStreak = Math.max(0, this.vrTwoPoseStreak - 1)
        if (this.vrTwoPoseStreak === 0) this.vrUse2pTracking = false
      }
    } else {
      this.vrTwoPoseStreak = 0
      this.vrUse2pTracking = !this.isSolo
    }
    const effectiveSolo = this.isSolo || (this.screen === 'vr-browse' && !this.vrUse2pTracking)
    const { tracks } = this.laneTracker.update(displayPoses, raw.captureMs, raw.width, raw.height, effectiveSolo)
    // On VR Browse, show P1 immediately on frame 1 (never hide silhouette during 750ms lane-acquire while walking back!)
    const p1Track =
      this.screen === 'vr-browse' && tracks.P1 ? { ...tracks.P1, valid: true } : tracks.P1
    let p1 = this.filters.P1.update(p1Track, raw.captureMs)
    let p2 = this.isPureSolo
      ? null
      : this.isSolo
        ? this.cpuPartner.sample(this.selectedGame, this.engine?.state ?? null, raw.captureMs, this.effectiveDifficulty)
        : this.filters.P2.update(tracks.P2, raw.captureMs)

    // On VR Browse, ALWAYS use native full-frame video (no Dynamic ROI ping-pong, no AntiTeleport limb-freezing mid-walk).
    if (this.screen === 'vr-browse') {
      if (this.activeRoi && this.provider instanceof MediaPipePoseProvider) {
        this.activeRoi = null
        this.provider.setDynamicRoi(null)
      }
    } else if (this.activeRoi && this.screen !== 'play' && this.provider instanceof MediaPipePoseProvider) {
      this.activeRoi = null
      this.provider.setDynamicRoi(null)
    }

    // Stable Pipeline: Anti-Teleport + Small Room Lower-Body Inference with frozen, steady calibration.
    // (Forward/backward runtime depth adaptation is isolated in calibration.ts and disabled for now.)
    const useCalGuards = !this.synthetic && this.screen !== 'calibrate' && this.screen !== 'setup' && this.screen !== 'vr-browse'
    if (useCalGuards) {
      if (this.calibrations.P1) {
        p1 = this.antiTeleport.P1.apply(p1, this.calibrations.P1, raw.captureMs)
        if (this.settings.smallRoom) {
          p1 = inferLowerBody(p1, this.calibrations.P1, raw.width, raw.height).frame
        }
      }
      if (p2 && !this.isSolo && this.calibrations.P2) {
        p2 = this.antiTeleport.P2.apply(p2, this.calibrations.P2, raw.captureMs)
        if (this.settings.smallRoom) {
          p2 = inferLowerBody(p2, this.calibrations.P2, raw.width, raw.height).frame
        }
      }
      if (this.activeRoi && this.provider instanceof MediaPipePoseProvider) {
        this.activeRoi = null
        this.provider.setDynamicRoi(null)
      }
    }

    this.lastFrame = { t: raw.captureMs, frameW: raw.width, frameH: raw.height, players: { P1: p1, P2: p2 } }

    if (this.screen === 'play' && this.engine) {
      this.engine.pushSample(raw.captureMs, { frameW: raw.width, frameH: raw.height, players: { P1: p1, P2: p2 } })
    }
  }

  private tickStage(now: number, dtMs: number) {
    if (this.screen === 'vr-browse') {
      const players = this.lastFrame?.players ?? { P1: null, P2: null }
      const sw = this.vrSwipe.update(this.lastFrame, now, this.isSolo)
      this.vrLastNav = sw

      // Update 2-stage Switch Mode badge, live card-slide animation, and side arrow fills at 60 FPS
      const heroCard = this.uiLayer.querySelector<HTMLElement>('[data-vr-card]')
      const badge = this.uiLayer.querySelector<HTMLElement>('[data-vr-switch-badge]')
      const prevBtn = this.uiLayer.querySelector<HTMLElement>('[data-act="vr-prev"]')
      const nextBtn = this.uiLayer.querySelector<HTMLElement>('[data-act="vr-next"]')
      const prevFill = this.uiLayer.querySelector<HTMLElement>('[data-vr-zone-fill="prev"]')
      const nextFill = this.uiLayer.querySelector<HTMLElement>('[data-vr-zone-fill="next"]')

      if (heroCard) {
        heroCard.classList.toggle('switch-engaged', sw.mode === 'engaged')
        heroCard.classList.toggle('switch-locked', sw.mode === 'locked')
        if (sw.mode === 'engaged' && Math.abs(sw.slideProgress) > 0.01) {
          const tx = Math.round(sw.slideProgress * 190)
          const rot = (sw.slideProgress * 3.5).toFixed(2)
          const op = (1 - Math.abs(sw.slideProgress) * 0.35).toFixed(2)
          heroCard.style.transform = `translateX(${tx}px) rotate(${rot}deg)`
          heroCard.style.opacity = op
        } else {
          heroCard.style.transform = ''
          heroCard.style.opacity = ''
        }
      }
      if (badge) {
        const isPt = this.settings.language === 'pt'
        badge.classList.toggle('engaged', sw.mode === 'engaged')
        badge.classList.toggle('locked', sw.mode === 'locked')
        badge.classList.toggle('warn', sw.warning === 'both-elbows')
        if (sw.warning === 'both-elbows') {
          badge.textContent = isPt
            ? '⚠ Ambos os cotovelos em cima — baixa um braço para trocar'
            : '⚠ Both elbows up — lower one arm to switch'
        } else if (sw.mode === 'engaged') {
          const pct = Math.round(sw.zoneProgress * 100)
          badge.textContent =
            sw.clutchHand === 'right'
              ? isPt
                ? `⇄ MÃO DIR. → SEGUINTE ▶ (${pct}%) · Abre a mão para fora ▶`
                : `⇄ RIGHT ARM → NEXT ▶ (${pct}%) · Sweep hand outward ▶`
              : isPt
                ? `⇄ MÃO ESQ. → ANTERIOR ◀ (${pct}%) · Abre a mão para fora ◀`
                : `⇄ LEFT ARM → PREV ◀ (${pct}%) · Sweep hand outward ◀`
        } else if (sw.mode === 'locked') {
          badge.textContent = isPt ? '✓ TROCADO · Recolhe a mão para trocar de novo' : '✓ SWITCHED · Pull hand back to switch again'
        } else {
          badge.textContent = isPt ? 'Levanta o cotovelo ao peito para iniciar troca' : 'Lift either elbow to chest level to enter Switch Mode'
        }
      }

      prevBtn?.classList.toggle('hovered', sw.activeZone === 'prev')
      nextBtn?.classList.toggle('hovered', sw.activeZone === 'next')
      if (prevFill) prevFill.style.height = `${sw.activeZone === 'prev' ? Math.round(sw.zoneProgress * 100) : 0}%`
      if (nextFill) nextFill.style.height = `${sw.activeZone === 'next' ? Math.round(sw.zoneProgress * 100) : 0}%`

      // Render unobstructed, auto-framed Live Switch-Mode Silhouette PIP Mirror in bottom-right corner
      if (this.lastFrame?.players.P1?.valid) {
        this.vrLastValidFrame = { frame: this.lastFrame, atMs: now }
      }
      const pipFrame =
        this.lastFrame?.players.P1?.valid
          ? this.lastFrame
          : this.vrLastValidFrame && now - this.vrLastValidFrame.atMs <= 400
            ? this.vrLastValidFrame.frame
            : null
      const pipCanvas = this.uiLayer.querySelector<HTMLCanvasElement>('[data-vr-pip]')
      if (pipCanvas) {
        const pctx = pipCanvas.getContext('2d')
        if (pctx) {
          const pw = pipCanvas.width
          const ph = pipCanvas.height
          pctx.clearRect(0, 0, pw, ph)
          pctx.fillStyle = '#060c1a'
          pctx.fillRect(0, 0, pw, ph)
          if (pipFrame?.players.P1?.valid) {
            // Fixed, rock-steady framing inside the PIP box (no dynamic zooming/panning on shoulder shrugs!)
            const prect = containRect(pw, ph, pipFrame.frameW, pipFrame.frameH)
            drawVrSwitchSilhouette(pctx, prect, pipFrame, sw)
          }
        }
      }

      if (sw.swipe) {
        this.audio.playSfx('good')
        this.vrSwipeFlash = { dir: sw.swipe, untilMs: now + 380 }
        this.stepVrGame(sw.swipe === 'next' ? 1 : -1)
        return
      }
      if (this.camera.isActive || this.synthetic) {
        // While Switch Mode is actively sliding a card, pause P1's Enter bar so side slides never misfire Enter Game
        const readyPlayers = sw.mode === 'engaged' && sw.zoneProgress > 0.1 ? { P1: null, P2: players.P2 } : players
        const rs = this.readiness.update(readyPlayers, now, this.isSolo)
        const p1Bar = this.uiLayer.querySelector<HTMLElement>('[data-vr-bar="P1"]')
        const p2Bar = this.uiLayer.querySelector<HTMLElement>('[data-vr-bar="P2"]')
        if (p1Bar) p1Bar.style.width = `${Math.round(rs.lanes.P1.progress * 100)}%`
        if (p2Bar) p2Bar.style.width = `${Math.round(rs.lanes.P2.progress * 100)}%`
        if (rs.lanes.P1.latched && (this.isSolo || rs.lanes.P2.latched)) {
          this.audio.playSfx('ready')
          this.playMode = 'quick'
          this.circuit = null
          this.enterIntro('auto')
        }
      }
      return
    }

    if (this.screen === 'intro') {
      // Silently calibrate from live frames while the game instructions are playing!
      if (this.lastFrame && (this.introNext === 'auto' || this.introNext === 'ready')) {
        const p1f = this.lastFrame.players.P1
        const p2f = this.lastFrame.players.P2
        if (!this.introAutoCalibrated && p1f?.valid && (this.isSolo || p2f?.valid)) {
          this.calibrations.P1 = makeAutoCalibration('P1', this.frameW, this.frameH, p1f, this.isPureSolo, this.settings.smallRoom)
          this.baseCalH.P1 = this.calibrations.P1.H
          if (!this.isSolo) {
            this.calibrations.P2 = makeAutoCalibration('P2', this.frameW, this.frameH, p2f, false, this.settings.smallRoom)
            this.baseCalH.P2 = this.calibrations.P2.H
          }
          this.introAutoCalibrated = true
        }
      }
      const key = `${this.selectedGame}:${this.circuit?.index ?? 0}:${this.tournament?.activeMatchId ?? 'q'}:${this.endlessGamesPlayed}`
      const willPractice = this.settings.practiceBeforeGame && !this.isOnline && this.practicedGameKey !== key
      if (this.introWaitForHand) {
        const players = this.lastFrame?.players ?? { P1: null, P2: null }
        const rs = this.readiness.update(players, now, this.isSolo)
        if (willPractice) {
          // Go straight into Warm-Up Practice on hand-raise (avoid double 3-2-1 countdown)
          if (rs.lanes.P1.latched && (this.isSolo || rs.lanes.P2.latched)) {
            this.enterPracticeOrReady()
          }
          return
        }
        if (rs.countdownDigit !== this.lastCountdownDigit) {
          if (rs.countdownDigit !== null) this.audio.playSfx('countdown')
          this.lastCountdownDigit = rs.countdownDigit
        }
        if (rs.started) {
          this.startMatch(this.copycatSwapStarter)
        }
        return
      }
      // Keep How-to-Play animation looping continuously until the player raises a hand (if camera active) or clicks Continue
      if ((this.camera.isActive || this.synthetic) && (this.introNext === 'auto' || this.introNext === 'ready')) {
        const players = this.lastFrame?.players ?? { P1: null, P2: null }
        const rs = this.readiness.update(players, now, this.isSolo)
        if (rs.lanes.P1.latched && (this.isSolo || rs.lanes.P2.latched)) {
          this.finishIntro()
        }
      }
      return
    }

    if (this.screen === 'calibrate' && this.lastFrame) {
      const activeLane = this.calQueue[0]
      if (!activeLane) {
        this.enterReady()
        return
      }

      if (this.calStage === 'spot-lock') {
        const soloSpot = this.isSolo || this.isOnline
        const spot = evaluateSpotLock(this.lastFrame.players, this.frameW, this.frameH, soloSpot, this.settings.smallRoom)
        this.spotLockState = spot

        // Throttled voice coaching when spacing/centering status changes
        const issueKey = spot.ok ? 'ok' : spot.issue
        if (issueKey !== this.spotLockLastIssue && now - this.spotLockSpokenAtMs >= 2600) {
          this.spotLockLastIssue = issueKey
          this.spotLockSpokenAtMs = now
          if (spot.ok) {
            this.audio.speak(soloSpot ? t('voiceSpotOkSolo') : t('voiceSpotOk2p'))
          } else if (spot.issue === 'too-close') {
            this.audio.speak(t('voiceTooClose'))
          } else if (spot.issue === 'shift-left') {
            this.audio.speak(t('voiceShiftLeft'))
          } else if (spot.issue === 'shift-right') {
            this.audio.speak(t('voiceShiftRight'))
          } else if (spot.issue === 'step-back') {
            this.audio.speak(t('voiceStepBack'))
          }
        }

        // Check hand-up confirmation when spots are valid
        const isRaised = (lane: Lane) => {
          const pf = this.lastFrame?.players[lane]
          if (!pf || !pf.valid) return false
          const j = pf.j
          const shY =
            j.lShoulder.ok && j.rShoulder.ok
              ? (j.lShoulder.y + j.rShoulder.y) / 2
              : j.lShoulder.ok
                ? j.lShoulder.y
                : j.rShoulder.ok
                  ? j.rShoulder.y
                  : null
          return shY !== null && ((j.lWrist.ok && j.lWrist.y < shY) || (j.rWrist.ok && j.rWrist.y < shY))
        }
        const confirmedHand = spot.ok && (soloSpot ? isRaised(activeLane) : isRaised('P1') && isRaised('P2'))
        if (confirmedHand) {
          this.calWaitHandMs += dtMs
          if (this.calWaitHandMs >= 600) {
            this.confirmSpotLockAndBeginCalibration()
            return
          }
        } else {
          this.calWaitHandMs = Math.max(0, this.calWaitHandMs - dtMs * 2)
        }
        this.updateLiveOverlayText()
        return
      }

      if (this.calStage === 'wait-hand') {
        const pf = this.lastFrame.players[activeLane]
        let raised = false
        if (pf && pf.valid) {
          const j = pf.j
          const shY =
            j.lShoulder.ok && j.rShoulder.ok
              ? (j.lShoulder.y + j.rShoulder.y) / 2
              : j.lShoulder.ok
                ? j.lShoulder.y
                : j.rShoulder.ok
                  ? j.rShoulder.y
                  : null
          if (shY !== null) {
            raised = (j.lWrist.ok && j.lWrist.y < shY) || (j.rWrist.ok && j.rWrist.y < shY)
          }
        }
        if (raised) {
          this.calWaitHandMs += dtMs
          if (this.calWaitHandMs >= 500) {
            this.calWaitHandMs = 0
            this.calStage = 'calibrating'
            this.calLastPhase = 'relaxed'
            this.calSpokeHold = false
            this.calBipCount = 0
            this.audio.playSfx('ready')
            this.audio.speak(t('voiceStandRelaxed', { name: this.playerNameForLane(activeLane) }))
            this.renderUI()
          }
        } else {
          this.calWaitHandMs = Math.max(0, this.calWaitHandMs - dtMs * 2)
        }
        this.updateLiveOverlayText()
        return
      }

      const cal = this.calibrators[activeLane]
      const st = cal.update(this.lastFrame.players[activeLane], now, this.frameW, this.frameH, this.isSolo || this.isOnline, this.settings.smallRoom)

      // Voice cue ("Hold still") + rhythmic bips (bip, bip, bip...) as progress climbs
      if (st.phase !== 'done') {
        if (st.progress > 0.05 && !this.calSpokeHold) {
          this.calSpokeHold = true
          this.audio.speak(t('voiceHoldStill'))
        }
        const expectedBips = st.progress >= 0.75 ? 3 : st.progress >= 0.5 ? 2 : st.progress >= 0.25 ? 1 : 0
        if (expectedBips > this.calBipCount) {
          this.calBipCount = expectedBips
          this.audio.playSfx('cal-bip')
        }
        if (st.progress === 0) {
          this.calBipCount = 0
        }
      }

      // Phase transition -> long "beeeep!" + announce next posture
      if (st.phase !== this.calLastPhase) {
        this.audio.playSfx('cal-beep')
        this.calLastPhase = st.phase
        this.calSpokeHold = false
        this.calBipCount = 0
        if (st.phase === 'wide') {
          this.audio.speak(st.reduced ? t('voiceBendElbows') : t('voiceArmsWide'))
        } else if (st.phase === 'overhead') {
          this.audio.speak(t('voiceHandsOverhead'))
        }
      }

      if (st.phase === 'done') {
        const res = cal.result(this.frameW, this.frameH, this.settings.smallRoom)
        if (res) {
          this.calibrations[activeLane] = res
          if (this.isOnline && activeLane === this.onlineLocalLane) {
            this.onlinePeer?.sendControl({ type: 'cal', cal: serializeCalibration(res) })
          }
          if (this.playMode === 'tournament' && this.tournament) {
            const name = this.playerNameForLane(activeLane)
            this.calibratedByName.set(name, res)
          }
          if (this.isSolo) {
            this.calibrations.P2 = this.cpuPartner.calibration
          }
        }
        this.calQueue.shift()
        if (this.calQueue.length > 0) {
          const nextLane = this.calQueue[0]
          this.calStage = 'wait-hand'
          this.calWaitHandMs = 0
          this.audio.speak(
            t('voiceNextPlayerCal', {
              prev: this.playerNameForLane(activeLane),
              next: this.playerNameForLane(nextLane),
            }),
          )
          this.renderUI()
        } else if (this.isOnline) {
          this.audio.speak('Calibration complete!')
          this.go('online-lobby')
        } else if (this.recalRestartMatch) {
          this.recalRestartMatch = false
          this.audio.speak('Calibration complete! Restarting match.')
          this.startMatch()
        } else {
          this.enterReady(true)
        }
      }
      this.updateLiveOverlayText()
      return
    }

    if (this.screen === 'practice' && this.lastFrame && this.calibrations.P1) {
      const check = (lane: Lane) => {
        const pf = this.lastFrame!.players[lane]
        const cal = lane === 'P1' ? this.calibrations.P1! : (this.calibrations.P2 ?? this.cpuPartner.calibration)
        switch (this.selectedGame) {
          case 'pose-wall':
            return validatePoseWallPractice(pf, cal)
          case 'laser-dodge':
            return validateLaserPractice(pf, cal)
          case 'rhythm-strike':
            return validateRhythmPractice(pf, cal)
          case 'puppet-volley':
            return validateVolleyPractice(pf, cal)
          case 'avatar-brawl':
            return validateBrawlPractice(pf, cal)
          case 'lava-circle':
            return validateLavaPractice(pf, cal, this.effectiveLowImpact)
          case 'punch-lines':
            return validatePunchPractice(pf, cal)
          case 'bug-smash':
            return validateBugPractice(pf, cal)
          case 'sky-juggle':
            return validateJugglePractice(pf, cal)
          case 'pose-memory':
            return validateMemoryPractice(pf, cal)
          case 'jump-tug':
            return validateTugPractice(pf, cal, this.effectiveLowImpact)
          case 'cyber-hoverboard':
            return validateDepthRushPractice(pf, cal)
          case 'fruit-slice':
            return validateFruitPractice(pf, cal)
          case 'goofy-dance':
            return validateGoofyDancePractice(pf, cal)
          case 'freeze-statue':
            return validateFreezeStatuePractice(pf, cal)
        }
      }
      const lanesToCheck: readonly Lane[] = this.isSolo ? ['P1'] : LANES
      for (const lane of lanesToCheck) {
        if (!this.practiceDone[lane] && check(lane)) {
          this.practiceDone[lane] = true
          this.audio.playSfx('ready')
          this.renderUI()
        }
      }
      const allPracticed = this.isSolo ? this.practiceDone.P1 : this.practiceDone.P1 && this.practiceDone.P2
      if (allPracticed && !this.practiceSpokeReady) {
        this.practiceSpokeReady = true
        this.audio.speak(this.isSolo ? t('voicePracticeDoneSolo') : t('voicePracticeDone2p'))
      }
      // Hands-free start from Practice: after 1.5 s grace window, both players raise a hand to trigger 3-2-1 countdown!
      if (now - this.practiceEnteredMs >= 1500) {
        const players = this.lastFrame?.players ?? { P1: null, P2: null }
        const rs = this.readiness.update(players, now, this.isSolo)
        if (rs.countdownDigit !== this.lastCountdownDigit) {
          if (rs.countdownDigit !== null) this.audio.playSfx('countdown')
          this.lastCountdownDigit = rs.countdownDigit
        }
        if (rs.started) {
          this.startMatch(this.copycatSwapStarter)
        }
      }
      return
    }

    if (this.screen === 'ready') {
      const players = this.lastFrame?.players ?? { P1: null, P2: null }
      const rs = this.readiness.update(players, now, this.isSolo)
      if (rs.countdownDigit !== this.lastCountdownDigit) {
        if (rs.countdownDigit !== null) this.audio.playSfx('countdown')
        this.lastCountdownDigit = rs.countdownDigit
      }
      if (this.calibrations.P1) {
        const d1 = this.driftMonitors.P1.update(this.calibrations.P1, players.P1, now)
        const d2 = !this.isSolo && this.calibrations.P2 ? this.driftMonitors.P2.update(this.calibrations.P2, players.P2, now) : false
        if ((d1 || d2) && !this.driftWarning) {
          this.driftWarning = true
          this.renderUI()
        }
      }
      if (rs.started) {
        this.startMatch(this.copycatSwapStarter)
      }
      return
    }

    // Hands-free Party Circuit / Endless Random Loop raise-hand gesture on Result & Final Champion screens
    if (
      ((this.playMode === 'circuit' && (this.screen === 'result' || this.screen === 'circuit-done')) ||
        (this.endlessLoop && this.screen === 'result')) &&
      this.circuitAdvanceFn &&
      (!this.isOnline || this.onlineRole === 'host')
    ) {
      const cooldownMs = 1400
      const holdTargetMs = this.screen === 'circuit-done' ? 1100 : 700
      if (now - this.circuitScreenEnteredMs >= cooldownMs && this.anyHandRaised()) {
        this.circuitGestureHoldMs += dtMs
        if (this.circuitGestureHoldMs >= holdTargetMs) {
          const fn = this.circuitAdvanceFn
          this.circuitAdvanceFn = null
          this.circuitGestureHoldMs = 0
          this.audio.playSfx('ready')
          fn()
          return
        }
      } else {
        this.circuitGestureHoldMs = Math.max(0, this.circuitGestureHoldMs - dtMs * 2)
      }
      const bar = this.uiLayer.querySelector<HTMLElement>('[data-circuit-hand-bar]')
      if (bar) {
        bar.style.width = `${Math.round(Math.min(1, this.circuitGestureHoldMs / holdTargetMs) * 100)}%`
      }
      return
    }

    if (this.screen === 'play' && this.engine) {
      // Hold on the live arena briefly while confetti & rising positive emojis celebrate the winner
      if (this.arenaCelebrateUntilMs !== null) {
        if (now >= this.arenaCelebrateUntilMs) {
          this.arenaCelebrateUntilMs = null
          this.arenaCelebrateResult = null
          this.go('result')
        }
        return
      }

      const rep = this.laneTracker.report
      const trackingOk = this.isOnline
        ? Boolean(this.lastFrame?.players[this.onlineLocalLane]?.valid && now - this.lastSampleMs <= ENGINE_TUNING.gapPauseMs)
        : Boolean(rep?.ok && now - this.lastSampleMs <= ENGINE_TUNING.gapPauseMs)
      if (trackingOk) this.lastGoodTrackingMs = now

      // Check sustained tracking gap (>250 ms) or lane ambiguity while playing
      if (this.engine.phase === 'playing') {
        if (!this.isOnline && rep?.frozen) {
          this.replayActiveGameCues()
          this.engine.pause('lane-ambiguous', UI.returnToSide)
          this.engine.requestResume(true)
          this.audio.stopMusic()
          if (this.playMode === 'circuit') this.audio.speak(t('voicePausedLane'))
          this.renderUI()
        } else if (now - this.lastGoodTrackingMs > ENGINE_TUNING.gapPauseMs) {
          const who = this.isOnline
            ? this.playerNameForLane(this.onlineLocalLane)
            : !rep?.lanes.P1.present
              ? 'P1'
              : !rep?.lanes.P2.present
                ? 'P2'
                : 'Both players'
          this.replayActiveGameCues()
          this.engine.pause('tracking-gap', `${who}: step clearly into your lane.`)
          this.engine.requestResume(true)
          this.audio.stopMusic()
          if (this.playMode === 'circuit') this.audio.speak(t('voicePausedGap'))
          this.renderUI()
        }

        // Sustained slowdown monitoring (< 12 Hz pose updates for 3 s -> adapt, then another 3 s -> pause)
        const hz = this.provider?.status().poseHz ?? 30
        if (hz < ENGINE_TUNING.minPoseHz && this.engine.timeMs > 2000) {
          if (this.lowRateSinceMs === null) this.lowRateSinceMs = now
          const slowFor = now - this.lowRateSinceMs
          if (slowFor >= ENGINE_TUNING.slowAdaptMs && this.qualityTier < 3) {
            this.qualityTier = (this.qualityTier + 1) as 1 | 2 | 3
            this.provider?.setQualityTier?.(this.qualityTier)
            this.lowRateSinceMs = now
          } else if (slowFor >= ENGINE_TUNING.slowPauseMs && this.qualityTier >= 3) {
            this.pauseMatch('slow-tracking', 'Pose tracking is running below 12 updates/s. Try Lite model in Settings or close other tabs.')
          }
        } else {
          this.lowRateSinceMs = null
        }
      }

      const prevPhase = this.engine.phase
      // Sync unified depth-adapted calibrations into the active match engine
      if (this.engine.phase === 'playing') {
        const engCals = (this.engine.config as { calibrations?: Record<Lane, Calibration> } | null)?.calibrations
        if (engCals) {
          if (this.calibrations.P1) engCals.P1 = this.calibrations.P1
          if (!this.isSolo && this.calibrations.P2) engCals.P2 = this.calibrations.P2
        }
      }

      this.engine.stepWall(dtMs, trackingOk, {
        onEvent: (ev) => this.handleGameEvent(ev),
      })

      if (this.engine.phase === 'playing') {
        const pst = this.provider?.status()
        const diag = this.engine.diagnosticsSnapshot
        const poseAgeMs = this.lastSampleMs > 0 ? Math.max(0, now - this.lastSampleMs) : 0
        this.appTelemetry.samplePlayFrame(now, this.lastFrame, this.calibrations, {
          renderFps: this.renderFps,
          poseHz: pst?.poseHz ?? 0,
          inferenceMs: pst?.inferenceMs ?? 0,
          poseAgeMs,
          droppedSamples: diag.droppedSamples,
          qualityTier: this.qualityTier,
          pauseReasons: diag.pauseReasons,
        })
        if (this.endlessLoop && this.endlessTelemetry) {
          this.endlessTelemetry.sampleTick({
            nowMs: now,
            renderFps: this.renderFps,
            poseHz: pst?.poseHz ?? 0,
            inferenceMs: pst?.inferenceMs ?? 0,
            poseAgeMs,
            p1Valid: Boolean(this.lastFrame?.players.P1?.valid),
            p2Valid: Boolean(this.lastFrame?.players.P2?.valid),
            droppedSamples: diag.droppedSamples,
            qualityTier: this.qualityTier,
            pauseReasons: diag.pauseReasons,
          })
        }
      }

      // Resume music / percussion track when countdown finishes
      if (prevPhase === 'countdown' && this.engine.phase === 'playing') {
        this.audio.playSfx('go')
        if (this.selectedGame === 'rhythm-strike') {
          const st = this.engine.state as RhythmState
          this.audio.startPercussion(st.bpm, RHYTHM_TUNING.countInBeats + RHYTHM_TUNING.playableBeats, this.engine.timeMs)
        } else {
          this.audio.startGameMusic(this.selectedGame)
        }
        this.renderUI()
      }

      if (this.engine.phase === 'finished' && this.engine.result) {
        this.lastResult = this.engine.result
        this.appTelemetry.recordMatchResult(this.engine.result)
        if (this.isPureSolo && this.lastSoloRecordedMatchId !== this.currentMatchId) {
          this.lastSoloRecordedMatchId = this.currentMatchId
          this.lastSoloBest = this.highScores.record(this.selectedGame, this.engine.result.scores.P1)
        } else if (!this.isPureSolo) {
          this.lastSoloBest = null
        }
        if (this.playMode === 'circuit' && this.circuit) {
          this.circuit = commitCircuitMatch(this.circuit, this.currentMatchId, this.selectedGame, this.engine.result)
        } else if (this.playMode === 'tournament' && this.tournament && this.tournamentRecordedMatchId !== this.currentMatchId) {
          this.tournamentRecordedMatchId = this.currentMatchId
          this.lastTournamentMatchId = this.tournament.activeMatchId
          this.tournament = recordTournamentGame(this.tournament, this.engine.result)
        } else if (this.endlessLoop && this.endlessRecordedMatchId !== this.currentMatchId) {
          this.endlessRecordedMatchId = this.currentMatchId
          this.endlessGamesPlayed += 1
          if (this.engine.result.winner === 'P1') {
            this.endlessStandings.P1 += 2
          } else if (this.engine.result.winner === 'P2') {
            this.endlessStandings.P2 += 2
          } else {
            this.endlessStandings.P1 += 1
            this.endlessStandings.P2 += 1
          }
          this.endlessTelemetry?.recordMatchResult(this.engine.result, this.endlessStandings)
        }
        if (this.isOnline && this.onlineRole === 'host') {
          this.onlinePeer?.sendControl({
            type: 'result',
            result: this.engine.result,
            standings: this.circuit ? { ...this.circuit.standings } : undefined,
          })
        }
        this.startArenaCelebration(this.engine.result, now)
      } else if (this.engine.phase !== 'playing') {
        this.updateLiveOverlayText()
      }
    }
  }

  private arenaWinnerTarget(res: Result): 'left' | 'right' | 'both' {
    if (this.isPureSolo) return 'both'
    if (res.winner === 'P1') return 'left'
    if (res.winner === 'P2') return 'right'
    return 'both'
  }

  private startArenaCelebration(res: Result, nowMs: number) {
    this.audio.stopMusic()
    this.stopConfetti?.()
    const target = this.arenaWinnerTarget(res)
    this.stopConfetti = launchWinnerConfetti(this.root, target, this.settings.reducedMotion, {
      emojis: true,
      secondBurst: true,
    })
    this.arenaCelebrateResult = res
    this.arenaCelebrateUntilMs = nowMs + (this.settings.reducedMotion ? 900 : 2600)
  }

  private replayActiveGameCues() {
    if (!this.engine) return
    if (this.selectedGame === 'laser-dodge') {
      const rep = replayInterruptedCues(this.engine.state as LaserState, this.engine.timeMs)
      this.engine.state = rep.state
    } else if (this.selectedGame === 'pose-wall') {
      this.engine.state = replayCurrentWall(this.engine.state as PoseWallState, this.engine.timeMs)
    }
  }

  private renderCanvas(dtS: number) {
    const showStage =
      this.screen === 'setup' ||
      this.screen === 'vr-browse' ||
      this.screen === 'calibrate' ||
      this.screen === 'practice' ||
      this.screen === 'intro' ||
      this.screen === 'ready' ||
      this.screen === 'play'
    if (!showStage) return

    const onlineRender =
      this.isOnline && (this.screen === 'play' || this.screen === 'ready')
        ? {
            localLane: this.onlineLocalLane,
            remoteName: this.playerNameForLane(this.onlineRemoteLane),
            kbPerSec: this.onlineMetrics.kbPerSec,
            rttMs: this.onlineMetrics.rttMs,
          }
        : undefined
    const soloHud = this.isPureSolo
      ? { pureSolo: true, bestScore: this.highScores.get(this.selectedGame) }
      : this.isVsCpu
        ? { pureSolo: false, bestScore: null, p1Label: 'YOU', p2Label: 'CPU' }
        : undefined
    const rc = {
      ctx: this.stageCtx,
      viewW: this.stageCanvas.width,
      viewH: this.stageCanvas.height,
      video: this.camera.videoElement,
      isTestMode: Boolean(this.synthetic),
      frameW: this.frameW,
      frameH: this.frameH,
      frame: this.lastFrame,
      reducedMotion: this.settings.reducedMotion || this.qualityTier >= 1,
      highContrast: this.settings.highContrast,
      particles: this.particles,
      dtS,
      online: onlineRender,
      soloHud,
    }
    const rect = drawStageBackground(rc)
    if (onlineRender) {
      drawRemoteNeonAvatar(
        rc.ctx,
        rect,
        this.lastFrame,
        this.onlineRemoteLane,
        onlineRender.remoteName,
        onlineRender.kbPerSec,
        onlineRender.rttMs,
      )
    }

    if (this.screen === 'setup') {
      drawSetupGuides(rc.ctx, rect, undefined, this.isSolo)
      if (this.synthetic) {
        drawLiveSkeleton(rc.ctx, rect, this.lastFrame, 'P1', '#22e5ff', 0.85)
        if (!this.isSolo) drawLiveSkeleton(rc.ctx, rect, this.lastFrame, 'P2', '#84ff00', 0.85)
      }
    } else if (this.screen === 'vr-browse') {
      // Keep the background clean on VR Browse — the dedicated bottom-right PIP mirror renders the crisp P1 silhouette.
      if (this.vrLastNav) {
        const flashActive = Boolean(this.vrSwipeFlash && clock.now() < this.vrSwipeFlash.untilMs)
        drawVrHandArrows(
          rc.ctx,
          rect,
          this.vrLastNav,
          this.vrSwipeFlash ? { dir: this.vrSwipeFlash.dir, active: flashActive } : null,
        )
      }
    } else if (this.screen === 'calibrate') {
      const activeLane = this.calQueue[0] ?? 'P1'
      const st = this.calibrators[activeLane].status()
      drawCalibrationOverlay(rc.ctx, rect, {
        activeLane,
        activeName: this.playerNameForLane(activeLane),
        stage: this.calStage,
        phase: st.phase,
        progress: st.progress,
        reduced: st.reduced,
        handProgress: Math.min(1, this.calWaitHandMs / (this.calStage === 'spot-lock' ? 600 : 500)),
        solo: this.isSolo || this.isOnline,
        spotLock: this.spotLockState ?? undefined,
        lockedHomeX: this.lockedHomeX,
        lockedDividerX: this.lockedDividerX,
      })
      if (this.calStage === 'spot-lock' && !this.isSolo && !this.isOnline) {
        drawLiveSkeleton(rc.ctx, rect, this.lastFrame, 'P1', '#22e5ff', 0.9)
        drawLiveSkeleton(rc.ctx, rect, this.lastFrame, 'P2', '#84ff00', 0.9)
      } else {
        drawLiveSkeleton(rc.ctx, rect, this.lastFrame, activeLane, activeLane === 'P1' ? '#22e5ff' : '#84ff00', 0.9)
      }
    } else if (this.screen === 'practice') {
      drawSetupGuides(rc.ctx, rect, undefined, this.isSolo)
      drawLiveSkeleton(rc.ctx, rect, this.lastFrame, 'P1', '#22e5ff', 0.85)
      if (!this.isSolo) drawLiveSkeleton(rc.ctx, rect, this.lastFrame, 'P2', '#84ff00', 0.85)
      if (clock.now() - this.practiceEnteredMs >= 1500) {
        const rs = this.readiness.update(this.lastFrame?.players ?? { P1: null, P2: null }, clock.now(), this.isSolo)
        drawReadyOverlay(rc.ctx, rect, rs, `${GAMES[this.selectedGame].title} · PRACTICE`, this.isSolo)
      }
    } else if (this.screen === 'intro') {
      const rs = this.introWaitForHand
        ? this.readiness.update(this.lastFrame?.players ?? { P1: null, P2: null }, clock.now(), this.isSolo)
        : undefined
      drawGameIntro(rc.ctx, rect, this.selectedGame, clock.now() - this.introStartMs, this.isSolo, rs)
    } else if (this.screen === 'ready') {
      const rs: ReadyState = this.readiness.update(this.lastFrame?.players ?? { P1: null, P2: null }, clock.now(), this.isSolo)
      if (this.synthetic) {
        drawLiveSkeleton(rc.ctx, rect, this.lastFrame, 'P1', '#22e5ff', 0.75)
        if (!this.isSolo) drawLiveSkeleton(rc.ctx, rect, this.lastFrame, 'P2', '#84ff00', 0.75)
      }
      drawReadyOverlay(rc.ctx, rect, rs, GAMES[this.selectedGame].title, this.isSolo)
    } else if (this.screen === 'play' && this.engine && this.calibrations.P1) {
      drawGameOverlay(rc, rect, this.selectedGame, this.engine.state, {
        P1: this.calibrations.P1,
        P2: this.isSolo ? this.cpuPartner.calibration : this.calibrations.P2!,
      })
      if (this.arenaCelebrateUntilMs !== null && this.arenaCelebrateResult) {
        const res = this.arenaCelebrateResult
        const target = this.arenaWinnerTarget(res)
        const isPt = this.settings.language === 'pt'
        const accent = target === 'left' ? '#22e5ff' : target === 'right' ? '#84ff00' : '#ffd84d'
        const banner = this.isPureSolo
          ? `🏆 ${isPt ? 'GRANDE JOGADA!' : 'GREAT RUN!'}`
          : res.winner === 'P1'
            ? `🏆 ${this.playerNameForLane('P1')} ${isPt ? 'VENCEU!' : 'WINS!'}`
            : res.winner === 'P2'
              ? `🏆 ${this.playerNameForLane('P2')} ${isPt ? 'VENCEU!' : 'WINS!'}`
              : res.winner === 'team-success'
                ? `🏆 ${isPt ? 'VITÓRIA EM EQUIPA!' : 'TEAM VICTORY!'}`
                : `🤝 ${isPt ? 'EMPATE!' : 'DRAW!'}`
        drawArenaWinnerBanner(rc.ctx, rect, target, banner, accent)
      }
    }
  }

  private renderDiagnostics(now: number) {
    const st = this.provider?.status()
    const age = Number.isFinite(this.lastSampleMs) ? Math.round(now - this.lastSampleMs) : -1
    const d = this.engine?.diagnosticsSnapshot
    this.diagBox.innerHTML = [
      `FPS: ${Math.round(this.renderFps)} | Pose: ${st?.poseHz ?? 0} Hz (${(st?.inferenceMs ?? 0).toFixed(1)} ms)`,
      `Pose age: ${age} ms | Tier: ${this.qualityTier} | Dropped: ${d?.droppedSamples ?? 0}`,
      `Provider: ${st?.kind ?? 'none'} | Pauses: ${d?.pauseReasons.slice(-3).join(', ') || 'none'}`,
    ].join('<br/>')
  }

  // ---- Top status strip (Camera badge, Test Mode badge, Mute, Pause) ----

  private renderTopStrip() {
    const camOn = this.camera.isActive
    const testOn = Boolean(this.synthetic)
    const parts: string[] = []
    if (testOn) {
      parts.push(`<span class="badge badge-test" data-testid="test-mode-badge">TEST MODE · SYNTHETIC POSES</span>`)
    } else if (camOn) {
      parts.push(`<span class="badge badge-camera" data-testid="camera-on-badge"><span class="dot"></span>${t('cameraOn')}</span>`)
      parts.push(`<button class="icon-btn" data-top="stop-cam" aria-label="${t('stopCamera')}">${t('stopCamera')}</button>`)
    }
    const isPt = this.settings.language === 'pt'
    if (this.screen === 'home') {
      const camLabel = camOn ? t('cameraSetup') : t('enableCamera')
      const camTip = isPt
        ? 'Abrir configuração da câmara e testar enquadramento'
        : 'Open camera setup and check room framing'
      parts.push(
        `<button class="icon-btn" data-top="camera-setup" aria-label="${camLabel}" title="${camTip}" data-tooltip="${camTip}" style="opacity:0.85;">📷 ${camLabel}</button>`,
      )
    }
    if (this.endlessLoop) {
      const lbl = isPt ? `🔀 CICLO #${this.endlessGamesPlayed + 1}` : `🔀 LOOP #${this.endlessGamesPlayed + 1}`
      parts.push(`<span class="badge" style="border-color:#10b981;color:#6ee7b7;background:rgba(16,185,129,0.16);">${lbl}</span>`)
    }
    const langTip = isPt ? 'Mudar idioma (English / Português)' : 'Switch language (English / Português)'
    parts.push(
      `<button class="icon-btn" data-top="lang" aria-label="${langTip}" title="${langTip}" data-tooltip="${langTip}">🌐 ${this.settings.language.toUpperCase()}</button>`,
    )
    const muteTip = this.settings.muted
      ? isPt ? 'Reativar som e música' : 'Unmute sound effects & music'
      : isPt ? 'Silenciar som e música' : 'Mute sound effects & music'
    parts.push(
      `<button class="icon-btn" data-top="mute" aria-pressed="${this.settings.muted}" aria-label="${muteTip}" title="${muteTip}" data-tooltip="${muteTip}">${this.settings.muted ? t('soundMuted') : t('soundOn')}</button>`,
    )
    if (this.screen === 'home') {
      const setTip = isPt ? 'Dificuldade, áudio, câmara e acessibilidade' : 'Difficulty, audio, camera & accessibility settings'
      parts.push(
        `<button class="icon-btn" data-top="settings" aria-label="${t('settings')}" title="${setTip}" data-tooltip="${setTip}">⚙ ${t('settings')}</button>`,
      )
    }
    if (this.screen === 'play') {
      parts.push(`<button class="icon-btn" data-top="pause" aria-label="Pause match">⏸ Pause</button>`)
    }
    this.topStrip.innerHTML = parts.join('')
    this.topStrip.querySelector('[data-top="stop-cam"]')?.addEventListener('click', () => this.stopCameraOnly())
    this.topStrip.querySelector('[data-top="camera-setup"]')?.addEventListener('click', () => this.go('setup'))
    this.topStrip.querySelector('[data-top="settings"]')?.addEventListener('click', () => this.openSettings())
    this.topStrip.querySelector('[data-top="lang"]')?.addEventListener('click', () => {
      this.settingsStore.update({ language: this.settings.language === 'en' ? 'pt' : 'en' })
    })
    this.topStrip.querySelector('[data-top="mute"]')?.addEventListener('click', () => {
      this.settingsStore.update({ muted: !this.settings.muted })
    })
    this.topStrip.querySelector('[data-top="pause"]')?.addEventListener('click', () => {
      if (this.engine?.phase === 'playing') this.pauseMatch('manual')
      else if (this.engine?.phase === 'paused') this.resumeMatch()
    })
  }

  // ---- Dev-only synthetic pose control dock ----

  private renderTestDock() {
    const onSimRoute = typeof window !== 'undefined' && window.location.pathname.replace(/\/+$/, '').endsWith('/simulator')
    if (!__TEST_MODE_ALLOWED__ || !this.synthetic || onSimRoute) {
      this.testDock.hidden = true
      return
    }
    this.testDock.hidden = false
    const actions: SyntheticAction[] = [
      'relaxed', 'wide', 'overhead', 'ready', 'duck', 'jump', 'step-left', 'step-right',
      'star', 'overhead-v', 'sumo-charge-open', 'sumo-push-cock', 'sumo-push-extend', 'sumo-brace',
      'cross-hands', 'centre', 'missing',
    ]
    const optHtml = (cur: SyntheticAction) =>
      actions.map((a) => `<option value="${a}" ${a === cur ? 'selected' : ''}>${a}</option>`).join('')
    this.testDock.innerHTML = `
      <strong>TEST MODE CONTROLS (dev/e2e only)</strong>
      <div class="test-dock-row">
        <label>P1 <select data-syn="P1">${optHtml(this.synthetic.players.P1.action)}</select></label>
        <label>P2 <select data-syn="P2">${optHtml(this.synthetic.players.P2.action)}</select></label>
        <button data-syn-btn="auto-cal">Auto-Calibrate</button>
        <button data-syn-btn="exit-test">Exit Test Mode</button>
      </div>
    `
    this.testDock.querySelector<HTMLSelectElement>('[data-syn="P1"]')?.addEventListener('change', (e) => {
      this.synthetic?.setAction('P1', (e.target as HTMLSelectElement).value as SyntheticAction)
    })
    this.testDock.querySelector<HTMLSelectElement>('[data-syn="P2"]')?.addEventListener('change', (e) => {
      this.synthetic?.setAction('P2', (e.target as HTMLSelectElement).value as SyntheticAction)
    })
    this.testDock.querySelector('[data-syn-btn="auto-cal"]')?.addEventListener('click', () => this.autoCalibrateSynthetic())
    this.testDock.querySelector('[data-syn-btn="exit-test"]')?.addEventListener('click', () => this.stopCameraOnly())
  }

  /** Fast synthetic calibration helper for dev/e2e testing. */
  autoCalibrateSynthetic() {
    if (!this.synthetic) return
    const pureSolo = this.isPureSolo
    this.synthetic.centerSolo = pureSolo
    const run = (lane: Lane, centerX?: number, solo = false): Calibration => {
      const cal = new Calibrator(lane)
      const f = new TrackFilter(lane)
      let t = 0
      const step = (a: SyntheticAction, n: number) => {
        for (let i = 0; i < n; i++, t += 33) {
          const pose = buildSyntheticPose(lane, { action: a, scale: 1, confidence: 0.95 }, centerX)
          if (!pose) continue
          const pf = f.update({ lane, valid: true, joints: pose }, t)
          cal.update(pf, t, SYNTH_W, SYNTH_H, solo)
        }
      }
      step('relaxed', 55)
      step('wide', 40)
      step('overhead', 40)
      return cal.result(SYNTH_W, SYNTH_H)!
    }
    this.calibrations = {
      P1: run('P1', pureSolo ? SYNTH_W * 0.5 : undefined, pureSolo),
      P2: pureSolo ? this.cpuPartner.calibration : run('P2'),
    }
    this.enterReady()
  }

  // ---- Dynamic lightweight text update during Calibrate/Play ----

  private updateLiveOverlayText() {
    if (this.screen === 'calibrate') {
      const activeLane = this.calQueue[0]
      const el = this.uiLayer.querySelector('[data-cal="active"]')
      if (el && activeLane) {
        if (this.calStage === 'spot-lock') {
          el.textContent = getSpotLockMessage(this.spotLockState?.issue ?? 'need-players', this.isSolo || this.isOnline)
        } else if (this.calStage === 'wait-hand') {
          el.textContent = `${this.playerNameForLane(activeLane)}: ${t('raiseHandNext')}`
        } else {
          const s = this.calibrators[activeLane].status()
          el.textContent = `${this.playerNameForLane(activeLane)}: ${s.prompt ? getPromptText(s.prompt) : t('voiceHoldStill')} (${Math.round(s.progress * 100)}%)`
        }
      }
    } else if (this.screen === 'play' && this.engine) {
      const cd = this.uiLayer.querySelector('[data-resume-cd]')
      if (cd && this.engine.phase === 'countdown') {
        cd.textContent = `Resuming in ${Math.max(1, Math.ceil(this.engine.countdownMs / 1000))}…`
      }
      const offer = this.uiLayer.querySelector<HTMLElement>('[data-long-pause]')
      if (offer) offer.hidden = !this.engine.offerSetupOrExit
    }
  }

  // ---- Screen rendering ----

  private stopHomeCardAnimations() {
    if (this.homeCardsRaf !== null) {
      cancelAnimationFrame(this.homeCardsRaf)
      this.homeCardsRaf = null
    }
  }

  private startSingleCardAnimation(artEl: HTMLElement, gameId: GameId) {
    this.stopHomeCardAnimations()
    artEl.innerHTML = ''
    artEl.style.position = 'relative'
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const w = 320
    const h = 180
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    canvas.style.cssText = 'width:100%;height:100%;display:block;border-radius:inherit;'
    artEl.append(canvas)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.scale(dpr, dpr)
    drawGamePreview(ctx, w, h, gameId, 1450, this.isPureSolo)
    ctx.restore()
    if (this.settings.reducedMotion) return
    let t0: number | null = null
    const tick = (now: number) => {
      if (!artEl.isConnected) {
        this.homeCardsRaf = null
        return
      }
      if (t0 === null) t0 = now
      ctx.save()
      ctx.scale(dpr, dpr)
      drawGamePreview(ctx, w, h, gameId, 1450 + Math.max(0, now - t0), this.isPureSolo)
      ctx.restore()
      this.homeCardsRaf = requestAnimationFrame(tick)
    }
    this.homeCardsRaf = requestAnimationFrame(tick)
  }

  private startHomeCardAnimations(wrap: HTMLElement) {
    this.stopHomeCardAnimations()
    const entries: Array<{
      el: HTMLElement
      canvas: HTMLCanvasElement
      ctx: CanvasRenderingContext2D
      gameId: GameId
      w: number
      h: number
      dpr: number
      phaseOffset: number
    }> = []
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const w = 320
    const h = 180
    wrap.querySelectorAll<HTMLElement>('[data-game]').forEach((card, idx) => {
      const gameId = card.dataset.game as GameId
      const art = card.querySelector<HTMLElement>('.game-card-art')
      if (!art) return
      art.innerHTML = ''
      art.style.position = 'relative'
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.cssText = 'width:100%;height:100%;display:block;border-radius:inherit;'
      art.append(canvas)
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const phaseOffset = idx * 650
      ctx.save()
      ctx.scale(dpr, dpr)
      drawGamePreview(ctx, w, h, gameId, 1450 + phaseOffset, this.isPureSolo)
      ctx.restore()
      entries.push({ el: art, canvas, ctx, gameId, w, h, dpr, phaseOffset })
    })

    if (this.settings.reducedMotion || entries.length === 0) return
    let t0: number | null = null
    let lastDraw = -Infinity
    const tick = (now: number) => {
      if (this.screen !== 'home' || !wrap.isConnected) {
        this.homeCardsRaf = null
        return
      }
      if (t0 === null) t0 = now
      if (now - lastDraw >= 42) {
        lastDraw = now
        const elapsed = Math.max(0, now - t0)
        const vh = window.innerHeight || 900
        for (const e of entries) {
          const r = e.el.getBoundingClientRect()
          if (r.bottom < -40 || r.top > vh + 40) continue
          e.ctx.save()
          e.ctx.scale(e.dpr, e.dpr)
          drawGamePreview(e.ctx, e.w, e.h, e.gameId, 1450 + elapsed + e.phaseOffset, this.isPureSolo)
          e.ctx.restore()
        }
      }
      this.homeCardsRaf = requestAnimationFrame(tick)
    }
    this.homeCardsRaf = requestAnimationFrame(tick)
  }

  private stopHoverPreview() {
    if (this.hoverPreviewRaf !== null) {
      cancelAnimationFrame(this.hoverPreviewRaf)
      this.hoverPreviewRaf = null
    }
    if (this.hoverPreviewCanvas) {
      this.hoverPreviewCanvas.remove()
      this.hoverPreviewCanvas = null
    }
    if (this.hoverPopover) {
      this.hoverPopover.remove()
      this.hoverPopover = null
    }
  }

  /** Floating animated How-to-Play preview popover when hovering a game checkbox in Circuit or Tournament. */
  private bindLabelHoverPreview(triggerEl: HTMLElement, gameId: GameId) {
    const start = () => {
      if (this.settings.reducedMotion) return
      this.stopHoverPreview()
      const pop = document.createElement('div')
      pop.style.cssText =
        'position:fixed;z-index:80;width:272px;padding:8px;border-radius:14px;background:rgba(8,13,24,0.96);border:2px solid var(--p1);box-shadow:0 16px 40px rgba(0,0,0,0.65);pointer-events:none;'
      const canvas = document.createElement('canvas')
      const w = 256
      const h = 144
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = w * dpr
      canvas.height = h * dpr
      canvas.style.cssText = 'width:100%;height:auto;display:block;border-radius:8px;'
      const cap = document.createElement('div')
      cap.style.cssText = 'margin-top:6px;font-size:12px;color:#cbd5e1;text-align:center;line-height:1.3;'
      cap.innerHTML = `<strong style="color:#fff;">${GAMES[gameId].title}:</strong> ${GAMES[gameId].action}`
      pop.append(canvas, cap)

      // Position above the hovered label (or below if near top of viewport)
      const r = triggerEl.getBoundingClientRect()
      const popW = 272
      const popH = 200
      const left = Math.max(12, Math.min(window.innerWidth - popW - 12, r.left + r.width / 2 - popW / 2))
      const top = r.top > popH + 16 ? r.top - popH - 10 : Math.min(window.innerHeight - popH - 12, r.bottom + 10)
      pop.style.left = `${left}px`
      pop.style.top = `${top}px`

      document.body.append(pop)
      this.hoverPopover = pop
      this.hoverPreviewCanvas = canvas
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const t0 = performance.now()
      const loop = () => {
        if (this.hoverPopover !== pop) return
        ctx.save()
        ctx.scale(dpr, dpr)
        drawGamePreview(ctx, w, h, gameId, performance.now() - t0)
        ctx.restore()
        this.hoverPreviewRaf = requestAnimationFrame(loop)
      }
      this.hoverPreviewRaf = requestAnimationFrame(loop)
    }
    triggerEl.addEventListener('mouseenter', start)
    triggerEl.addEventListener('focusin', start)
    triggerEl.addEventListener('mouseleave', () => this.stopHoverPreview())
    triggerEl.addEventListener('focusout', () => this.stopHoverPreview())
  }

  private renderUI() {
    this.stopHoverPreview()
    this.stopHomeCardAnimations()
    this.syncNewYearFireworks()
    this.stopConfetti?.()
    this.stopConfetti = null
    this.uiLayer.innerHTML = ''
    this.uiLayer.style.pointerEvents =
      this.screen === 'play' ||
      this.screen === 'calibrate' ||
      this.screen === 'practice' ||
      this.screen === 'intro' ||
      this.screen === 'ready' ||
      this.screen === 'setup'
        ? 'none'
        : 'auto'

    switch (this.screen) {
      case 'home':
        this.renderHome()
        break
      case 'choose':
        this.renderChoose()
        break
      case 'random-loop-setup':
        this.renderRandomLoopSetup()
        break
      case 'vr-browse':
        this.renderVrBrowse()
        break
      case 'online-lobby':
        this.renderOnlineLobby()
        break
      case 'tournament-setup':
        this.renderTournamentSetup()
        break
      case 'tournament-bracket':
        this.renderTournamentBracket()
        break
      case 'tournament-call':
        this.renderTournamentCall()
        break
      case 'setup':
        this.renderSetup()
        break
      case 'calibrate':
        this.renderCalibrate()
        break
      case 'practice':
        this.renderPractice()
        break
      case 'intro':
        this.renderIntro()
        break
      case 'ready':
        this.renderReady()
        break
      case 'play':
        this.renderPlayOverlay()
        break
      case 'result':
        this.renderResult()
        break
      case 'circuit-done':
        this.renderCircuitDone()
        break
      case 'how-to-play':
        this.renderHowToPlay()
        break
      case 'settings':
        this.renderSettings()
        break
    }

    // Focus starts on the main action for keyboard accessibility (PRD §2)
    const primary = this.uiLayer.querySelector<HTMLElement>('[data-autofocus]')
    primary?.focus()
  }

  private filteredGames(filter: 'all' | 'high' | 'moderate' = this.gameImpactFilter): GameId[] {
    if (filter === 'all') return [...GAME_ORDER]
    if (filter === 'high') return GAME_ORDER.filter((id) => GAMES[id].intensity === 'High')
    return GAME_ORDER.filter((id) => GAMES[id].intensity !== 'High')
  }

  private renderImpactFilterBar(): string {
    const isPt = this.settings.language === 'pt'
    const allCount = GAME_ORDER.length
    const highCount = this.filteredGames('high').length
    const modCount = this.filteredGames('moderate').length
    const tipAll = isPt ? 'Mostrar todos os 15 jogos' : 'Show all 15 games'
    const tipHigh = isPt ? 'Jogos intensos com saltos e desvios rápidos' : 'Fast, high-cardio games with jumping and dodging'
    const tipMod = isPt ? 'Jogos de ritmo moderado focados em poses, ritmo e reflexos' : 'Balanced-pace games focused on rhythm, poses, and reflexes'
    return `
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;">
        <span style="font-size:13px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:0.04em;">${isPt ? 'Impacto:' : 'Impact:'}</span>
        <div class="seg-group" role="group" aria-label="${isPt ? 'Filtro de impacto' : 'Impact filter'}">
          <button class="seg-btn" type="button" data-impact-filter="all" aria-pressed="${this.gameImpactFilter === 'all'}" title="${tipAll}" data-tooltip="${tipAll}">${isPt ? 'Todos' : 'All'} (${allCount})</button>
          <button class="seg-btn" type="button" data-impact-filter="high" aria-pressed="${this.gameImpactFilter === 'high'}" title="${tipHigh}" data-tooltip="${tipHigh}">🔥 ${isPt ? 'Alto' : 'High'} (${highCount})</button>
          <button class="seg-btn" type="button" data-impact-filter="moderate" aria-pressed="${this.gameImpactFilter === 'moderate'}" title="${tipMod}" data-tooltip="${tipMod}">⚡ ${isPt ? 'Moderado' : 'Moderate'} (${modCount})</button>
        </div>
      </div>
    `
  }

  private bindImpactFilterBar(wrap: HTMLElement) {
    wrap.querySelectorAll<HTMLElement>('[data-impact-filter]').forEach((b) =>
      b.addEventListener('click', () => {
        this.gameImpactFilter = b.dataset.impactFilter as 'all' | 'high' | 'moderate'
        this.appTelemetry.recordChoice('impact_filter', this.gameImpactFilter, { screen: this.screen })
        this.renderUI()
      }),
    )
  }

  private renderHome() {
    const ui = getUiStrings()
    const isPt = this.settings.language === 'pt'
    const tips = {
      randomLoop: isPt
        ? 'Sequência infinita e aleatória de jogos com transições automáticas'
        : 'Play an endless shuffled loop of games with hands-free transitions',
      circuit: isPt
        ? 'Escolhe vários jogos seguidos e disputa o pódio final'
        : 'Build a multi-game playlist and compete for the overall podium',
      tournament: isPt
        ? 'Torneio por eliminatórias para 3 a 16 jogadores'
        : 'Bracket elimination tournament for 3 to 16 players',
      online: isPt
        ? 'Experimental: Joga à distância com código de sala (só pose, sem enviar vídeo)'
        : 'Experimental: Play head-to-head online with a room code (pose-only, no video sent)',
      vrBrowse: isPt
        ? 'Experimental: Navega e escolhe jogos à distância usando gestos do corpo'
        : 'Experimental: Browse and launch games hands-free using body gestures',
      how: isPt
        ? 'Guia rápido da câmara, espaço ideal, gestos e regras'
        : 'Quick guide to camera setup, room spacing, gestures, and rules',
    }
    const wrap = document.createElement('div')
    wrap.className = 'screen'
    wrap.innerHTML = `
      <div class="container">
        <div class="hero">
          <div>
            ${
              HAPPY_NEW_YEAR_THEME
                ? `<div class="ny-banner">🎆 ${
                    isPt
                      ? 'Feliz Ano Novo 2027! · Move mais, celebra mais! 🥂✨'
                      : 'Happy New Year 2027! · Move more, celebrate more! 🥂✨'
                  }</div>`
                : ''
            }
            <h1 class="display-title">${ui.appName}</h1>
            <p style="font-weight:800;color:var(--text);margin:4px 0 2px;">${ui.tagline}</p>
            <p style="margin:0;">${ui.subtitle}</p>
          </div>
          <div class="nav-actions">
            <button class="btn" data-autofocus data-act="random-loop" title="${tips.randomLoop}" data-tooltip="${tips.randomLoop}" style="border-color:#10b981;color:#6ee7b7;background:rgba(16,185,129,0.14);">🔀 ${isPt ? 'Ciclo Aleatório' : 'Random Loop'}</button>
            <button class="btn btn-accent" data-act="circuit" title="${tips.circuit}" data-tooltip="${tips.circuit}">${t('partyCircuit')}</button>
            <button class="btn" data-act="tournament" title="${tips.tournament}" data-tooltip="${tips.tournament}" style="border-color:var(--gold);color:var(--gold);">🏆 ${t('tournament')}</button>
            <button class="btn" data-act="online" title="${tips.online}" data-tooltip="${tips.online}" style="border-color:var(--p1);color:var(--p1);gap:6px;">🌐 ${t('onlineRoom')} <span class="pill" style="font-size:10px;padding:1px 6px;border-color:var(--p1);color:var(--p1);opacity:0.9;">Experimental</span></button>
            <button class="btn" data-act="vr-browse" title="${tips.vrBrowse}" data-tooltip="${tips.vrBrowse}" style="border-color:#a855f7;color:#e9d5ff;gap:6px;">🥽 ${isPt ? 'Modo VR' : 'VR Browse'} <span class="pill" style="font-size:10px;padding:1px 6px;border-color:#a855f7;color:#e9d5ff;opacity:0.9;">Experimental</span></button>
            <button class="btn" data-act="how" title="${tips.how}" data-tooltip="${tips.how}">${t('howToPlay')}</button>
          </div>
        </div>

        <div class="row-between" style="margin:0 0 12px;flex-wrap:wrap;gap:10px;">
          ${this.renderImpactFilterBar()}
        </div>

        <div class="game-grid" role="list">
          ${this.filteredGames().map((id) => {
            const g = getGameMeta(id)
            return `<div class="game-card" role="listitem" data-game="${id}" tabindex="0">
              <div class="game-card-art">${gameDiagramSvg(id)}</div>
              <div class="game-card-header">
                <h2 class="game-card-title display-title">${g.title}</h2>
                <span class="pill">${g.key} · ${g.intensity}</span>
              </div>
              <div>${g.action}</div>
              <div class="game-card-meta">
                <span>${g.finish}</span>
                <button class="btn game-demo-btn" type="button" data-demo="${id}" aria-label="${t('watchDemo')} ${g.title}">▶ ${t('watchDemo')}</button>
              </div>
            </div>`
          }).join('')}
        </div>

        <footer class="privacy-banner" style="margin-top:20px;margin-bottom:0;">
          <span><strong>100% On-Device Privacy:</strong> ${ui.privacyNotice}</span>
        </footer>
      </div>
    `
    this.bindImpactFilterBar(wrap)
    wrap.querySelector('[data-act="random-loop"]')?.addEventListener('click', () => {
      this.playMode = 'quick'
      this.circuit = null
      this.appTelemetry.recordChoice('mode_select', 'random-loop')
      this.go('random-loop-setup')
    })
    wrap.querySelector('[data-act="vr-browse"]')?.addEventListener('click', () => {
      this.endlessLoop = false
      this.appTelemetry.recordChoice('mode_select', 'vr-browse')
      this.openVrBrowse()
    })
    wrap.querySelector('[data-act="circuit"]')?.addEventListener('click', () => {
      this.endlessLoop = false
      this.playMode = 'circuit'
      this.appTelemetry.recordChoice('mode_select', 'circuit')
      this.go('choose')
    })
    wrap.querySelector('[data-act="tournament"]')?.addEventListener('click', () => {
      this.endlessLoop = false
      this.playMode = 'tournament'
      this.playerCount = 2
      this.appTelemetry.recordChoice('mode_select', 'tournament')
      this.go('tournament-setup')
    })
    wrap.querySelector('[data-act="online"]')?.addEventListener('click', () => {
      this.endlessLoop = false
      this.playMode = 'quick'
      this.playerCount = 2
      this.appTelemetry.recordChoice('mode_select', 'online')
      this.go('online-lobby')
    })
    wrap.querySelector('[data-act="how"]')?.addEventListener('click', () => this.go('how-to-play'))
    wrap.querySelectorAll<HTMLElement>('[data-game]').forEach((card) => {
      const gameId = card.dataset.game as GameId
      const openGame = () => {
        this.endlessLoop = false
        this.chooseFocusedSingle = true
        this.playMode = 'quick'
        this.selectedGame = gameId
        this.appTelemetry.recordChoice('game_select', gameId, { source: 'home' })
        this.go('choose')
      }
      card.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-demo]')) return
        openGame()
      })
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if ((e.target as HTMLElement).closest('[data-demo]')) return
          e.preventDefault()
          openGame()
        }
      })
    })
    wrap.querySelectorAll<HTMLElement>('[data-demo]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        this.selectedGame = btn.dataset.demo as GameId
        this.enterIntro('home')
      })
    })
    this.uiLayer.append(wrap)
    this.startHomeCardAnimations(wrap)
  }

  private renderRandomLoopSetup() {
    const isPt = this.settings.language === 'pt'
    const durPresets = [30, 45, 60, 90, 120] as const
    const fmtDur = (s: number) => (s >= 120 ? '2 min' : `${s}s`)
    const selCount = this.endlessSelected.size

    const wrap = document.createElement('div')
    wrap.className = 'screen'
    wrap.innerHTML = `
      <div class="container" style="max-width:860px;padding-top:28px;">
        <div class="row-between" style="margin-bottom:8px;">
          <h1 class="display-title" style="margin:0;color:#6ee7b7;">🔀 ${isPt ? 'Ciclo Aleatório Infinito' : 'Random Games Loop'}</h1>
          <button class="btn" data-act="back">← ${t('back')}</button>
        </div>
        <p style="margin:0 0 16px;color:var(--muted);">
          ${
            isPt
              ? 'Os jogos selecionados correm num ciclo aleatório infinito, um após o outro, até terminares a sessão.'
              : 'Selected games run in an infinite shuffled loop, one after another, until you end the session.'
          }
        </p>

        <div class="panel" style="display:flex;flex-direction:column;gap:14px;margin-bottom:14px;border-color:rgba(16,185,129,0.45);">
          <div class="row-between" style="flex-wrap:wrap;gap:10px;">
            <strong style="min-width:130px;">⏱ ${isPt ? 'Tempo por Jogo' : 'Time per Game'}</strong>
            <div class="seg-group" role="group" aria-label="Time per game">
              ${durPresets
                .map(
                  (s) =>
                    `<button class="seg-btn" data-edur="${s}" aria-pressed="${this.endlessPerGameSec === s}">${fmtDur(s)}</button>`,
                )
                .join('')}
            </div>
          </div>

          <div class="row-between" style="flex-wrap:wrap;gap:10px;">
            <strong style="min-width:130px;">👥 ${isPt ? 'Jogadores' : 'Players'}</strong>
            <div class="row" style="gap:10px;flex-wrap:wrap;">
              <div class="seg-group" role="group" aria-label="Players">
                <button class="seg-btn" data-players="1" aria-pressed="${this.playerCount === 1}">${t('players1')}</button>
                <button class="seg-btn" data-players="2" aria-pressed="${this.playerCount === 2}">${t('players2')}</button>
              </div>
              ${
                this.playerCount === 1
                  ? `<div class="seg-group" role="group" aria-label="Solo play style">
                      <button class="seg-btn" data-solo-mode="pure" aria-pressed="${this.soloMode === 'pure'}">${t('pureSolo')}</button>
                      <button class="seg-btn" data-solo-mode="cpu" aria-pressed="${this.soloMode === 'cpu'}">${t('vsComputer')}</button>
                    </div>`
                  : ''
              }
            </div>
          </div>

          <div class="row-between" style="flex-wrap:wrap;gap:10px;">
            <strong style="min-width:130px;">⚡ ${isPt ? 'Nível' : 'Level'}</strong>
            <div class="seg-group" role="group" aria-label="Difficulty level">
              ${DIFFICULTIES.map(
                (d) =>
                  `<button class="seg-btn" data-diff="${d}" aria-pressed="${this.settings.difficulty === d}">${getDifficultyLabel(d)}</button>`,
              ).join('')}
            </div>
          </div>
        </div>

        <div class="panel" style="margin-bottom:16px;">
          <div class="row-between" style="margin-bottom:10px;flex-wrap:wrap;gap:10px;">
            <strong>${isPt ? `Jogos no Ciclo (${selCount} / ${GAME_ORDER.length})` : `Games in Loop (${selCount} / ${GAME_ORDER.length})`}</strong>
            <div class="row" style="gap:8px;flex-wrap:wrap;">
              ${this.renderImpactFilterBar()}
              <button class="btn" type="button" data-esel="all" style="min-height:34px;padding:4px 12px;font-size:13px;">${this.gameImpactFilter === 'all' ? (isPt ? 'Selecionar Todos' : 'Select All') : isPt ? 'Selecionar Grupo' : 'Select Group'}</button>
              <button class="btn" type="button" data-esel="none" style="min-height:34px;padding:4px 12px;font-size:13px;">${isPt ? 'Limpar' : 'Clear'}</button>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;">
            ${this.filteredGames().map((id) => {
              const gm = getGameMeta(id)
              const checked = this.endlessSelected.has(id)
              return `<label class="toggle-label" style="padding:8px 10px;border-radius:10px;background:var(--surface-2);border:1px solid ${checked ? '#10b981' : 'var(--border)'};font-size:14px;">
                <input type="checkbox" data-egame="${id}" ${checked ? 'checked' : ''} />
                <span><strong>${gm.key} · ${gm.title}</strong></span>
              </label>`
            }).join('')}
          </div>
        </div>

        <div class="row-between" style="flex-wrap:wrap;gap:12px;">
          <div class="row" style="gap:14px;">
            <label class="toggle-label" style="font-size:14px;">
              <input type="checkbox" data-toggle="practiceBeforeGame" ${this.settings.practiceBeforeGame ? 'checked' : ''} />
              ${t('warmUpPractice')}
            </label>
            <label class="toggle-label" style="font-size:14px;">
              <input type="checkbox" data-toggle="lowImpact" ${this.settings.lowImpact ? 'checked' : ''} />
              ${t('lowImpact')}
            </label>
          </div>
          <button class="btn btn-primary" data-autofocus data-act="start-loop" ${selCount === 0 ? 'disabled' : ''} style="font-size:17px;padding:12px 26px;background:linear-gradient(135deg,#10b981,#059669);border-color:#34d399;color:#022c22;">
            🔀 ${isPt ? '▶ Iniciar Ciclo Aleatório' : '▶ Start Random Loop'}
          </button>
        </div>
      </div>
    `

    this.bindImpactFilterBar(wrap)
    wrap.querySelector('[data-act="back"]')?.addEventListener('click', () => this.go('home'))
    wrap.querySelectorAll<HTMLElement>('[data-edur]').forEach((b) =>
      b.addEventListener('click', () => {
        this.endlessPerGameSec = Number(b.dataset.edur)
        this.renderUI()
      }),
    )
    this.bindImpactFilterBar(wrap)
    wrap.querySelectorAll<HTMLElement>('[data-players]').forEach((b) =>
      b.addEventListener('click', () => this.setPlayerCount(Number(b.dataset.players) as PlayerCount)),
    )
    wrap.querySelectorAll<HTMLElement>('[data-solo-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        this.soloMode = b.dataset.soloMode as SoloMode
        this.renderUI()
      }),
    )
    wrap.querySelectorAll<HTMLElement>('[data-diff]').forEach((b) =>
      b.addEventListener('click', () => {
        this.settingsStore.update({ difficulty: b.dataset.diff as Difficulty })
        this.renderUI()
      }),
    )
    wrap.querySelectorAll<HTMLInputElement>('[data-egame]').forEach((el) => {
      const id = el.dataset.egame as GameId
      if (el.parentElement) this.bindLabelHoverPreview(el.parentElement, id)
      el.addEventListener('change', () => {
        if (el.checked) this.endlessSelected.add(id)
        else this.endlessSelected.delete(id)
        this.renderUI()
      })
    })
    wrap.querySelector('[data-esel="all"]')?.addEventListener('click', () => {
      this.endlessSelected = new Set(this.filteredGames())
      this.renderUI()
    })
    wrap.querySelector('[data-esel="none"]')?.addEventListener('click', () => {
      this.endlessSelected = new Set()
      this.renderUI()
    })
    wrap.querySelector<HTMLInputElement>('[data-toggle="practiceBeforeGame"]')?.addEventListener('change', (e) => {
      this.settingsStore.update({ practiceBeforeGame: (e.target as HTMLInputElement).checked })
    })
    wrap.querySelector<HTMLInputElement>('[data-toggle="lowImpact"]')?.addEventListener('change', (e) => {
      this.settingsStore.update({ lowImpact: (e.target as HTMLInputElement).checked })
    })
    wrap.querySelector('[data-act="start-loop"]')?.addEventListener('click', () => {
      if (this.endlessSelected.size === 0) return
      this.startEndlessRandomLoop()
    })
    this.uiLayer.append(wrap)
  }

  private openVrBrowse() {
    this.playMode = 'quick'
    this.circuit = null
    this.vrSwipe.reset()
    this.readiness.reset()
    this.antiTeleport.P1.reset()
    this.antiTeleport.P2.reset()
    if (!this.camera.isActive && !this.synthetic) {
      void this.startLiveCamera()
    }
    this.go('vr-browse')
  }

  private stepVrGame(delta: -1 | 1) {
    const idx = GAME_ORDER.indexOf(this.selectedGame)
    const nextIdx = (idx + delta + GAME_ORDER.length) % GAME_ORDER.length
    this.selectedGame = GAME_ORDER[nextIdx]
    this.readiness.reset()
    this.renderUI()
  }

  private renderVrBrowse() {
    const g = getGameMeta(this.selectedGame)
    const idx = Math.max(0, GAME_ORDER.indexOf(this.selectedGame))
    const isPt = this.settings.language === 'pt'
    const now = clock.now()
    const flashPrev = this.vrSwipeFlash?.dir === 'prev' && now < this.vrSwipeFlash.untilMs
    const flashNext = this.vrSwipeFlash?.dir === 'next' && now < this.vrSwipeFlash.untilMs

    const wrap = document.createElement('div')
    wrap.className = 'vr-screen'
    wrap.innerHTML = `
      <div class="row-between" style="max-width:1040px;width:100%;margin:0 auto;">
        <div class="row">
          <span class="pill" style="border-color:#a855f7;color:#e9d5ff;">🥽 ${isPt ? 'NAVEGAÇÃO VR SEM TOQUE' : 'VR TOUCHLESS NAV'}</span>
          <span class="pill" style="border-color:var(--p1);color:var(--p1);">🎮 ${isPt ? 'P1 CONTROLA' : 'P1 STEERS'}</span>
          <span class="pill">${idx + 1} / ${GAME_ORDER.length} · ${g.key}</span>
          <span style="color:var(--muted);font-size:13px;">${isPt ? 'Cotovelo ao peito → desliza ◀ ▶ · ✋ Mão alta para entrar' : 'Elbow to chest → slide ◀ ▶ · ✋ Raise hand high to enter'}</span>
        </div>
        <div class="row">
          <div class="seg-group" role="group" aria-label="Players">
            <button class="seg-btn" data-vr-p="1" aria-pressed="${this.playerCount === 1}">${t('players1')}</button>
            <button class="seg-btn" data-vr-p="2" aria-pressed="${this.playerCount === 2}">${t('players2')}</button>
          </div>
          <button class="btn" data-act="vr-grid">${isPt ? 'Grelha' : 'Grid View'}</button>
          <button class="btn" data-act="vr-home">${t('back')}</button>
        </div>
      </div>

      <div class="vr-stage-row">
        <button class="vr-arrow ${flashPrev ? 'flash' : ''}" data-act="vr-prev" aria-label="Previous game">
          <div class="vr-arrow-fill" data-vr-zone-fill="prev"></div>
          <span>◀</span>
          <span class="vr-arrow-lbl">${isPt ? 'ANT.' : 'PREV'}</span>
        </button>
        <div class="vr-hero-card" data-vr-card>
          <div class="vr-switch-badge" data-vr-switch-badge>${isPt ? 'Levanta o cotovelo ao peito para iniciar troca' : 'Lift either elbow to chest level to enter Switch Mode'}</div>
          <div class="row-between">
            <h1 class="display-title" style="margin:0;font-size:clamp(24px,3.2vw,38px);">${g.title}</h1>
            <div class="row">
              <span class="pill">${g.intensity}</span>
              <span class="pill">${g.finish}</span>
            </div>
          </div>
          <div class="vr-preview-box" data-vr-preview>${gameDiagramSvg(this.selectedGame)}</div>
          <div style="font-size:16px;color:#e2e8f0;text-align:center;">
            <strong>${g.action}</strong> — <span style="color:var(--muted);">${g.instruction}</span>
          </div>
          <div class="vr-hand-row">
            <div class="vr-hand-pill">
              <div class="row-between" style="font-size:13px;font-weight:900;color:var(--p1);">
                <span>✋ P1 · ${isPt ? 'MÃO NO AR PARA ENTRAR' : 'HAND UP TO ENTER'}</span>
              </div>
              <div class="vr-hand-track"><div class="vr-hand-fill" data-vr-bar="P1"></div></div>
            </div>
            ${
              this.isSolo
                ? ''
                : `<div class="vr-hand-pill p2">
                    <div class="row-between" style="font-size:13px;font-weight:900;color:var(--p2);">
                      <span>✋ P2 · ${isPt ? 'MÃO NO AR PARA ENTRAR' : 'HAND UP TO ENTER'}</span>
                    </div>
                    <div class="vr-hand-track"><div class="vr-hand-fill" data-vr-bar="P2"></div></div>
                  </div>`
            }
          </div>
          <div class="row" style="justify-content:center;">
            <button class="btn btn-primary" data-autofocus data-act="vr-enter">▶ ${isPt ? 'Entrar no Jogo' : 'Enter Game'}</button>
          </div>
        </div>
        <button class="vr-arrow ${flashNext ? 'flash' : ''}" data-act="vr-next" aria-label="Next game">
          <div class="vr-arrow-fill" data-vr-zone-fill="next"></div>
          <span>▶</span>
          <span class="vr-arrow-lbl">${isPt ? 'SEG.' : 'NEXT'}</span>
        </button>
      </div>

      <div class="vr-dots">
        ${GAME_ORDER.map((id, i) => `<button class="vr-dot ${i === idx ? 'active' : ''}" data-vr-dot="${id}" aria-label="${getGameMeta(id).title}"></button>`).join('')}
      </div>

      <div class="vr-pip-mirror" aria-hidden="true">
        <div class="vr-pip-label">
          <span>P1 SILHOUETTE</span>
          <span style="color:#ffd84d;">● ELBOW</span>
          <span style="color:#22e5ff;">● WRIST</span>
        </div>
        <canvas data-vr-pip width="320" height="216"></canvas>
      </div>
    `

    // Live animated game preview inside the full-page hero card
    const previewEl = wrap.querySelector<HTMLElement>('[data-vr-preview]')
    if (previewEl && !this.settings.reducedMotion) {
      const canvas = document.createElement('canvas')
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;'
      previewEl.innerHTML = ''
      previewEl.append(canvas)
      this.hoverPreviewCanvas = canvas
      const ctx = canvas.getContext('2d')
      if (ctx) {
        const t0 = performance.now()
        const loop = () => {
          if (this.hoverPreviewCanvas !== canvas) return
          const r = previewEl.getBoundingClientRect()
          const dpr = Math.min(window.devicePixelRatio || 1, 2)
          const cw = Math.max(320, Math.round(r.width * dpr))
          const ch = Math.max(180, Math.round(r.height * dpr))
          if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw
            canvas.height = ch
          }
          ctx.save()
          ctx.scale(dpr, dpr)
          drawGamePreview(ctx, cw / dpr, ch / dpr, this.selectedGame, performance.now() - t0)
          ctx.restore()
          this.hoverPreviewRaf = requestAnimationFrame(loop)
        }
        this.hoverPreviewRaf = requestAnimationFrame(loop)
      }
    }

    wrap.querySelector('[data-act="vr-prev"]')?.addEventListener('click', () => this.stepVrGame(-1))
    wrap.querySelector('[data-act="vr-next"]')?.addEventListener('click', () => this.stepVrGame(1))
    wrap.querySelector('[data-act="vr-enter"]')?.addEventListener('click', () => {
      this.playMode = 'quick'
      this.circuit = null
      this.enterIntro('auto')
    })
    wrap.querySelector('[data-act="vr-grid"]')?.addEventListener('click', () => this.go('choose'))
    wrap.querySelector('[data-act="vr-home"]')?.addEventListener('click', () => this.go('home'))
    wrap.querySelectorAll<HTMLElement>('[data-vr-p]').forEach((b) =>
      b.addEventListener('click', () => {
        this.playerCount = Number(b.dataset.vrP) as PlayerCount
        this.readiness.reset()
        this.renderUI()
      }),
    )
    wrap.querySelectorAll<HTMLElement>('[data-vr-dot]').forEach((b) =>
      b.addEventListener('click', () => {
        this.selectedGame = b.dataset.vrDot as GameId
        this.readiness.reset()
        this.renderUI()
      }),
    )
    this.uiLayer.append(wrap)
  }

  private renderChoose() {
    const g = getGameMeta(this.selectedGame)
    const isPt = this.settings.language === 'pt'
    const isCircuitConfig = this.playMode === 'circuit' || this.playMode === 'tournament'
    const focusedSingle = this.playMode === 'quick' && this.chooseFocusedSingle
    const durPresets = [30, 45, 60, 90, 120] as const
    const fmtDur = (s: number) => (s >= 120 ? (isPt ? '2 min' : '2 min') : `${s}s`)

    if (focusedSingle) {
      const wrap = document.createElement('div')
      wrap.className = 'screen'
      wrap.innerHTML = `
        <div class="container" style="max-width:780px;padding-top:28px;">
          <div class="row-between" style="margin-bottom:16px;">
            <div class="row" style="gap:10px;">
              <span class="pill" style="color:var(--p1);border-color:var(--p1);">${g.key}</span>
              <h1 class="display-title" style="margin:0;">${g.title}</h1>
            </div>
            <button class="btn" data-act="back">← ${t('back')}</button>
          </div>

          <div class="panel" style="margin-bottom:14px;">
            <div class="row" style="align-items:center;gap:18px;">
              <div style="flex:0 0 320px;max-width:100%;" class="game-card-art"></div>
              <div style="flex:1;min-width:220px;">
                <p style="margin:0 0 10px;font-size:17px;line-height:1.4;"><strong>${g.instruction}</strong></p>
                <p style="margin:0 0 12px;color:var(--muted);font-size:14px;">${g.finish} · ${g.intensity}</p>
                <button class="btn" type="button" data-act="choose-demo">▶ ${t('watchDemo')}</button>
                ${
                  g.id === 'rhythm-strike' && !this.isSolo
                    ? `<div class="row" style="margin-top:12px;">
                        <span style="font-size:14px;color:var(--muted);">${isPt ? 'Modo:' : 'Mode:'}</span>
                        <div class="seg-group" role="group" aria-label="Rhythm Strike mode">
                          <button class="seg-btn" data-rm="versus" aria-pressed="${this.rhythmMode === 'versus'}">Versus</button>
                          <button class="seg-btn" data-rm="coop" aria-pressed="${this.rhythmMode === 'coop'}">Co-op</button>
                        </div>
                      </div>`
                    : ''
                }
              </div>
            </div>
          </div>

          <div class="panel" style="display:flex;flex-direction:column;gap:14px;margin-bottom:16px;">
            <div class="row-between" style="flex-wrap:wrap;gap:10px;">
              <strong style="min-width:110px;">⏱ ${isPt ? 'Duração' : 'Duration'}</strong>
              <div class="seg-group" role="group" aria-label="Game duration">
                ${durPresets
                  .map(
                    (s) =>
                      `<button class="seg-btn" data-qdur="${s}" aria-pressed="${this.quickDurationSec === s}">${fmtDur(s)}</button>`,
                  )
                  .join('')}
              </div>
            </div>

            <div class="row-between" style="flex-wrap:wrap;gap:10px;">
              <strong style="min-width:110px;">👥 ${isPt ? 'Jogadores' : 'Players'}</strong>
              <div class="row" style="gap:10px;flex-wrap:wrap;">
                <div class="seg-group" role="group" aria-label="Players">
                  <button class="seg-btn" data-players="1" aria-pressed="${this.playerCount === 1}">${t('players1')}</button>
                  <button class="seg-btn" data-players="2" aria-pressed="${this.playerCount === 2}">${t('players2')}</button>
                </div>
                ${
                  this.playerCount === 1
                    ? `<div class="seg-group" role="group" aria-label="Solo play style">
                        <button class="seg-btn" data-solo-mode="pure" aria-pressed="${this.soloMode === 'pure'}">${t('pureSolo')}</button>
                        <button class="seg-btn" data-solo-mode="cpu" aria-pressed="${this.soloMode === 'cpu'}">${t('vsComputer')}</button>
                      </div>`
                    : ''
                }
              </div>
            </div>

            <div class="row-between" style="flex-wrap:wrap;gap:10px;">
              <strong style="min-width:110px;">⚡ ${isPt ? 'Nível' : 'Level'}</strong>
              <div class="seg-group" role="group" aria-label="Difficulty level">
                ${DIFFICULTIES.map(
                  (d) =>
                    `<button class="seg-btn" data-diff="${d}" aria-pressed="${this.settings.difficulty === d}">${getDifficultyLabel(d)}</button>`,
                ).join('')}
              </div>
            </div>
          </div>

          <div class="row-between" style="flex-wrap:wrap;gap:12px;">
            <div class="row" style="gap:14px;">
              <label class="toggle-label" style="font-size:14px;">
                <input type="checkbox" data-toggle="practiceBeforeGame" ${this.settings.practiceBeforeGame ? 'checked' : ''} />
                ${t('warmUpPractice')}
              </label>
              <label class="toggle-label" style="font-size:14px;">
                <input type="checkbox" data-toggle="lowImpact" ${this.settings.lowImpact ? 'checked' : ''} />
                ${t('lowImpact')}
              </label>
            </div>
            <button class="btn btn-primary" data-autofocus data-act="continue" style="font-size:17px;padding:12px 26px;">
              ${isPt ? '▶ Iniciar Jogo' : '▶ Start Game'}
            </button>
          </div>
        </div>
      `
      this.bindImpactFilterBar(wrap)
    wrap.querySelector('[data-act="back"]')?.addEventListener('click', () => this.go('home'))
      wrap.querySelector('[data-act="choose-demo"]')?.addEventListener('click', () => this.enterIntro('choose'))
      wrap.querySelectorAll<HTMLElement>('[data-rm]').forEach((b) =>
        b.addEventListener('click', () => {
          this.rhythmMode = b.dataset.rm as RhythmMode
          this.renderUI()
        }),
      )
      wrap.querySelectorAll<HTMLElement>('[data-qdur]').forEach((b) =>
        b.addEventListener('click', () => {
          this.quickDurationSec = Number(b.dataset.qdur)
          this.renderUI()
        }),
      )
      this.bindImpactFilterBar(wrap)
    wrap.querySelectorAll<HTMLElement>('[data-players]').forEach((b) =>
        b.addEventListener('click', () => this.setPlayerCount(Number(b.dataset.players) as PlayerCount)),
      )
      wrap.querySelectorAll<HTMLElement>('[data-solo-mode]').forEach((b) =>
        b.addEventListener('click', () => {
          this.soloMode = b.dataset.soloMode as SoloMode
          this.renderUI()
        }),
      )
      wrap.querySelectorAll<HTMLElement>('[data-diff]').forEach((b) =>
        b.addEventListener('click', () => {
          this.settingsStore.update({ difficulty: b.dataset.diff as Difficulty })
          this.renderUI()
        }),
      )
      wrap.querySelector<HTMLInputElement>('[data-toggle="practiceBeforeGame"]')?.addEventListener('change', (e) => {
        this.settingsStore.update({ practiceBeforeGame: (e.target as HTMLInputElement).checked })
      })
      wrap.querySelector<HTMLInputElement>('[data-toggle="lowImpact"]')?.addEventListener('change', (e) => {
        this.settingsStore.update({ lowImpact: (e.target as HTMLInputElement).checked })
      })
      wrap.querySelector('[data-act="continue"]')?.addEventListener('click', () => {
        this.enterIntro('auto')
      })
      this.uiLayer.append(wrap)
      const chooseArt = wrap.querySelector<HTMLElement>('.game-card-art')
      if (chooseArt) this.startSingleCardAnimation(chooseArt, this.selectedGame)
      return
    }

    const selCount = this.circuitSelected.size
    const maxGamesForDur = this.circuitDurationMin * 2 // 30 s min per game => 2 games per minute
    const removeNeeded = Math.max(0, selCount - maxGamesForDur)
    const circuitDurTooShort = isCircuitConfig && selCount > 0 && removeNeeded > 0
    const perGameS = selCount > 0 ? Math.round((this.circuitDurationMin * 60) / selCount) : 0
    const wrap = document.createElement('div')
    wrap.className = 'screen'
    wrap.innerHTML = `
      <div class="container">
        <div class="row-between" style="padding-top:28px;margin-bottom:16px;">
          <h1 class="display-title" style="margin:0;">${
            this.playMode === 'tournament'
              ? `🏆 Tournament · Circuit Configuration (${this.tournamentNames.length} Players)`
              : this.playMode === 'circuit'
                ? 'Party Circuit'
                : `Quick Play · ${g.title}`
          }</h1>
          <div class="row">
            <button class="btn" data-act="vr-browse" style="border-color:#a855f7;color:#e9d5ff;">🥽 ${this.settings.language === 'pt' ? 'Modo VR' : 'VR Browse'}</button>
            <button class="btn" data-act="new-players">New Players</button>
            <button class="btn" data-act="back">Back</button>
          </div>
        </div>

        ${
          this.playMode === 'quick'
            ? `<div class="panel">
                <div class="row" style="align-items:stretch;">
                  <div style="flex:0 0 320px;max-width:100%;" class="game-card-art">${gameDiagramSvg(g.id)}</div>
                  <div style="flex:1;min-width:240px;">
                    <h2 class="display-title" style="margin:0 0 8px;">${g.title}</h2>
                    <p style="margin:0 0 10px;font-size:17px;"><strong>${g.instruction}</strong></p>
                    <p style="margin:0 0 8px;color:var(--muted);">Finish: ${g.finish} · Intensity: ${g.intensity}</p>
                    <p style="margin:0 0 10px;color:var(--muted);font-size:14px;">Low Impact: ${g.lowImpactNote}</p>
                    <button class="btn" type="button" data-act="choose-demo">▶ Watch Demo</button>
                    ${
                      g.id === 'rhythm-strike' && !this.isSolo
                        ? `<div class="row" style="margin-top:12px;">
                            <span>Mode:</span>
                            <div class="seg-group" role="group" aria-label="Rhythm Strike mode">
                              <button class="seg-btn" data-rm="versus" aria-pressed="${this.rhythmMode === 'versus'}">Versus</button>
                              <button class="seg-btn" data-rm="coop" aria-pressed="${this.rhythmMode === 'coop'}">Shared-Combo Co-op</button>
                            </div>
                          </div>`
                        : ''
                    }
                  </div>
                </div>
                <div style="margin-top:14px;margin-bottom:8px;">${this.renderImpactFilterBar()}</div>
                <div class="row">
                  ${this.filteredGames()
                    .map(
                      (id) =>
                        `<button class="btn ${id === this.selectedGame ? 'btn-primary' : ''}" data-pick="${id}">${GAMES[id].key} ${GAMES[id].title}</button>`,
                    )
                    .join('')}
                </div>
              </div>`
            : `<div class="panel">
                <p style="margin-top:0;">Pick which games to include in the Party Circuit (all ${GAME_ORDER.length} selected by default). Win = 2 pts, Draw = 1 pt each, Loss = 0 pts. Shared settings lock for the circuit.</p>
                <div class="row" style="margin:12px 0;padding:12px;border-radius:12px;background:var(--surface-2);border:1px solid var(--border);">
                  <strong>Total Circuit Duration:</strong>
                  <div class="seg-group" role="group" aria-label="Circuit duration presets">
                    ${[3, minCircuitMinutes(GAME_ORDER.length), 10, 15]
                      .map(
                        (m) =>
                          `<button class="seg-btn" data-cdur="${m}" aria-pressed="${this.circuitDurationMin === m}">${m} min</button>`,
                      )
                      .join('')}
                  </div>
                  <label class="row" style="gap:6px;">
                    <input type="number" min="1" max="30" step="1" value="${this.circuitDurationMin}" data-cdur-input aria-label="Circuit duration in minutes" style="width:72px;padding:6px 10px;border-radius:8px;background:var(--bg);border:1px solid var(--border);text-align:center;" />
                    <span>min</span>
                  </label>
                  <span class="pill tabular" data-testid="circuit-split" style="color:${circuitDurTooShort ? 'var(--gold)' : 'var(--p1)'};border-color:${circuitDurTooShort ? 'var(--gold)' : 'var(--p1)'};">
                    ${
                      selCount === 0
                        ? 'Select at least 1 game'
                        : circuitDurTooShort
                          ? `For ${this.circuitDurationMin} min (min ${CIRCUIT_MIN_PER_GAME_S} s/game), remove ${removeNeeded} ${removeNeeded === 1 ? 'game' : 'games'}`
                          : `= ${perGameS} s per game (×${selCount})`
                    }
                  </span>
                  ${
                    circuitDurTooShort
                      ? `<button class="btn" type="button" data-remove-random style="min-height:36px;padding:6px 12px;font-size:13px;border-color:var(--gold);color:var(--gold);">🎲 Remove ${removeNeeded} Random</button>`
                      : ''
                  }
                  <label class="toggle-label" style="margin-left:auto;">
                    <input type="checkbox" data-cshuffle ${this.circuitShuffle ? 'checked' : ''} />
                    Shuffle game order
                  </label>
                </div>
                <div class="row-between" style="margin-bottom:8px;flex-wrap:wrap;gap:10px;">
                  <strong>Games Included (${this.circuitSelected.size} / ${GAME_ORDER.length})</strong>
                  <div class="row" style="gap:8px;flex-wrap:wrap;">
                    ${this.renderImpactFilterBar()}
                    <button class="btn" type="button" data-csel="all" style="min-height:34px;padding:4px 12px;font-size:13px;">${this.gameImpactFilter === 'all' ? 'Select All' : 'Select Group'}</button>
                    <button class="btn" type="button" data-csel="none" style="min-height:34px;padding:4px 12px;font-size:13px;">Clear</button>
                  </div>
                </div>
                <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px;">
                  ${this.filteredGames()
                    .map(
                      (id) => `<label class="toggle-label" style="padding:8px 10px;border-radius:10px;background:var(--surface-2);border:1px solid ${this.circuitSelected.has(id) ? 'var(--p1)' : 'var(--border)'};font-size:14px;">
                      <input type="checkbox" data-cgame="${id}" ${this.circuitSelected.has(id) ? 'checked' : ''} />
                      <span><strong>${GAMES[id].key} · ${GAMES[id].title}</strong></span>
                    </label>`,
                    )
                    .join('')}
                </div>
                ${this.circuitShuffle ? '<p style="margin:8px 0 0;font-size:13px;color:var(--p1);">Selected games will be played in a random shuffled order.</p>' : ''}
              </div>`
        }

        <div class="panel">
          <div class="row-between">
            <div class="row">
              <strong>Players:</strong>
              <div class="seg-group" role="group" aria-label="Players">
                <button class="seg-btn" data-players="1" aria-pressed="${this.playerCount === 1}">1 Player (Solo)</button>
                <button class="seg-btn" data-players="2" aria-pressed="${this.playerCount === 2}">2 Players</button>
              </div>
              <strong>Difficulty:</strong>
              <div class="seg-group" role="group" aria-label="Difficulty">
                ${DIFFICULTIES.map(
                  (d) =>
                    `<button class="seg-btn" data-diff="${d}" aria-pressed="${this.settings.difficulty === d}">${d[0].toUpperCase() + d.slice(1)}</button>`,
                ).join('')}
              </div>
            </div>
            <div class="row" style="gap:14px;">
              <label class="toggle-label">
                <input type="checkbox" data-toggle="practiceBeforeGame" ${this.settings.practiceBeforeGame ? 'checked' : ''} />
                ${t('warmUpPractice')}
              </label>
              <label class="toggle-label">
                <input type="checkbox" data-toggle="lowImpact" ${this.settings.lowImpact ? 'checked' : ''} />
                ${t('lowImpact')}
              </label>
            </div>
          </div>
        </div>

        <div class="row-between">
          <span style="color:${circuitDurTooShort ? 'var(--gold)' : 'var(--muted)'};">
            ${
              circuitDurTooShort
                ? `For ${this.circuitDurationMin} min, remove ${removeNeeded} ${removeNeeded === 1 ? 'game' : 'games'} (or pick at least ${minCircuitMinutes(selCount)} min).`
                : this.settings.language === 'pt'
                  ? 'Calibração automática silenciosa durante as instruções — levanta a mão para começar!'
                  : 'Silent auto-calibration runs during game instructions — raise your hand to start!'
            }
          </span>
          <button class="btn btn-primary" data-autofocus data-act="continue" ${isCircuitConfig && (selCount === 0 || circuitDurTooShort) ? 'disabled' : ''}>${
            this.playMode === 'tournament'
              ? 'Generate Bracket & Start Tournament'
              : this.playMode === 'circuit'
                ? this.settings.language === 'pt'
                  ? '▶ Iniciar Circuito'
                  : '▶ Start Circuit'
                : this.settings.language === 'pt'
                  ? '▶ Iniciar Jogo'
                  : '▶ Start Game'
          }</button>
        </div>
      </div>
    `
    this.bindImpactFilterBar(wrap)
    wrap.querySelector('[data-act="back"]')?.addEventListener('click', () => {
      this.go(this.playMode === 'tournament' ? 'tournament-setup' : 'home')
    })
    wrap.querySelector('[data-act="choose-demo"]')?.addEventListener('click', () => this.enterIntro('choose'))
    wrap.querySelector('[data-act="vr-browse"]')?.addEventListener('click', () => this.openVrBrowse())
    wrap.querySelector('[data-act="new-players"]')?.addEventListener('click', () => this.newPlayers())
    wrap.querySelectorAll<HTMLElement>('[data-pick]').forEach((b) =>
      b.addEventListener('click', () => {
        this.selectedGame = b.dataset.pick as GameId
        this.renderUI()
      }),
    )
    wrap.querySelectorAll<HTMLElement>('[data-rm]').forEach((b) =>
      b.addEventListener('click', () => {
        this.rhythmMode = b.dataset.rm as RhythmMode
        this.renderUI()
      }),
    )
    this.bindImpactFilterBar(wrap)
    wrap.querySelectorAll<HTMLElement>('[data-players]').forEach((b) =>
      b.addEventListener('click', () => this.setPlayerCount(Number(b.dataset.players) as PlayerCount)),
    )
    wrap.querySelectorAll<HTMLElement>('[data-solo-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        this.soloMode = b.dataset.soloMode as SoloMode
        this.renderUI()
      }),
    )
    wrap.querySelectorAll<HTMLElement>('[data-cdur]').forEach((b) =>
      b.addEventListener('click', () => {
        this.circuitDurationMin = Number(b.dataset.cdur)
        this.renderUI()
      }),
    )
    wrap.querySelector<HTMLInputElement>('[data-cdur-input]')?.addEventListener('change', (e) => {
      const val = Math.max(1, Math.min(30, Math.round(Number((e.target as HTMLInputElement).value) || 1)))
      this.circuitDurationMin = val
      this.renderUI()
    })
    wrap.querySelector<HTMLInputElement>('[data-cshuffle]')?.addEventListener('change', (e) => {
      this.circuitShuffle = (e.target as HTMLInputElement).checked
      this.renderUI()
    })
    wrap.querySelectorAll<HTMLInputElement>('[data-cgame]').forEach((el) => {
      const id = el.dataset.cgame as GameId
      if (el.parentElement) this.bindLabelHoverPreview(el.parentElement, id)
      el.addEventListener('change', () => {
        if (el.checked) this.circuitSelected.add(id)
        else this.circuitSelected.delete(id)
        this.renderUI()
      })
    })
    wrap.querySelector('[data-csel="all"]')?.addEventListener('click', () => {
      this.circuitSelected = new Set(this.filteredGames())
      this.renderUI()
    })
    wrap.querySelector('[data-csel="none"]')?.addEventListener('click', () => {
      this.circuitSelected = new Set()
      this.renderUI()
    })
    wrap.querySelector('[data-remove-random]')?.addEventListener('click', () => {
      const current = [...this.circuitSelected]
      const toDrop = shuffle(current, {
        next: () => Math.random(),
        int: (n: number) => Math.floor(Math.random() * n),
        pick: <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)],
        state: () => 0,
      }).slice(0, removeNeeded)
      for (const id of toDrop) this.circuitSelected.delete(id)
      this.renderUI()
    })
    wrap.querySelectorAll<HTMLElement>('[data-diff]').forEach((b) =>
      b.addEventListener('click', () => {
        this.settingsStore.update({ difficulty: b.dataset.diff as Difficulty })
        this.renderUI()
      }),
    )
    wrap.querySelector<HTMLInputElement>('[data-toggle="practiceBeforeGame"]')?.addEventListener('change', (e) => {
      this.settingsStore.update({ practiceBeforeGame: (e.target as HTMLInputElement).checked })
    })
    wrap.querySelector<HTMLInputElement>('[data-toggle="lowImpact"]')?.addEventListener('change', (e) => {
      this.settingsStore.update({ lowImpact: (e.target as HTMLInputElement).checked })
    })
    wrap.querySelector('[data-act="continue"]')?.addEventListener('click', () => {
      if (this.playMode === 'tournament') {
        const chosen = GAME_ORDER.filter((id) => this.circuitSelected.has(id))
        if (chosen.length === 0) return
        const perGameMs = Math.max(CIRCUIT_MIN_PER_GAME_S * 1000, Math.round((this.circuitDurationMin * 60_000) / chosen.length))
        this.tournament = createTournament(
          this.tournamentNames,
          chosen.length,
          this.settings.difficulty,
          this.settings.lowImpact,
          undefined,
          { selectedGames: chosen, perGameMs, shuffleGames: this.circuitShuffle },
        )
        this.go('tournament-bracket')
        return
      }
      if (this.playMode === 'circuit') {
        const chosen = GAME_ORDER.filter((id) => this.circuitSelected.has(id))
        if (chosen.length === 0) return
        this.circuit = createCircuit(this.settings.difficulty, this.settings.lowImpact, this.circuitDurationMin, this.circuitShuffle, undefined, chosen)
        this.selectedGame = this.circuit.games[0]
      }
      // Enter game instructions immediately while silently activating camera + auto-calibrating!
      this.enterIntro('auto')
    })
    this.uiLayer.append(wrap)
    const chooseArt = wrap.querySelector<HTMLElement>('.game-card-art')
    if (chooseArt && this.playMode === 'quick') {
      this.startSingleCardAnimation(chooseArt, this.selectedGame)
    }
  }

  private renderTournamentSetup() {
    const selCount = this.circuitSelected.size
    const maxOdd = selCount <= 0 ? 0 : selCount % 2 === 1 ? selCount : Math.max(1, selCount - 1)
    const toOdd = (n: number) => {
      if (maxOdd <= 0) return 0
      const clamped = Math.max(1, Math.min(maxOdd, Math.round(n)))
      return clamped % 2 === 1 ? clamped : Math.max(1, clamped - 1)
    }
    const perGameS = Math.max(CIRCUIT_MIN_PER_GAME_S, this.tournamentPerGameSec)
    const gamesPerMatch = toOdd(this.tournamentGamesPerMatch)
    const totalMatchSec = gamesPerMatch * perGameS
    const totalMin = Math.floor(totalMatchSec / 60)
    const totalRemS = totalMatchSec % 60
    const totalFmt = totalMin > 0 ? `${totalMin}m${totalRemS > 0 ? ` ${totalRemS}s` : ''}` : `${totalRemS}s`
    const canStart = this.tournamentNames.length >= TOURNAMENT_MIN_PLAYERS && selCount > 0

    const wrap = document.createElement('div')
    wrap.className = 'screen'
    wrap.innerHTML = `
      <div class="container" style="max-width:960px;">
        <div class="row-between" style="padding-top:28px;margin-bottom:16px;">
          <h1 class="display-title" style="margin:0;">🏆 Tournament Mode</h1>
          <button class="btn" data-act="back">Back</button>
        </div>

        <div class="panel">
          <div class="row-between" style="margin-bottom:10px;">
            <strong>Players (${this.tournamentNames.length} / ${TOURNAMENT_MAX_PLAYERS})</strong>
            <span class="pill" style="color:${this.tournamentNames.length >= TOURNAMENT_MIN_PLAYERS ? 'var(--ok)' : 'var(--gold)'};border-color:${this.tournamentNames.length >= TOURNAMENT_MIN_PLAYERS ? 'var(--ok)' : 'var(--gold)'};">
              Minimum ${TOURNAMENT_MIN_PLAYERS} players required (4 or 8 recommended for an even bracket)
            </span>
          </div>

          <form class="row" data-tform style="margin-bottom:12px;">
            <input type="text" data-tname placeholder="Enter player name…" maxlength="20" style="flex:1;min-width:180px;padding:10px 14px;border-radius:10px;background:var(--bg);border:1px solid var(--border);" ${this.tournamentNames.length >= TOURNAMENT_MAX_PLAYERS ? 'disabled' : ''} />
            <button class="btn btn-primary" type="submit" ${this.tournamentNames.length >= TOURNAMENT_MAX_PLAYERS ? 'disabled' : ''}>Add Player</button>
            <button class="btn" type="button" data-act="sample-4">Fill 4 Sample Players</button>
          </form>

          <div class="row" style="gap:8px;min-height:40px;">
            ${
              this.tournamentNames.length === 0
                ? '<span style="color:var(--muted);font-size:14px;">No players added yet. Add at least 3 names to generate the bracket tree.</span>'
                : this.tournamentNames
                    .map(
                      (n, idx) =>
                        `<span class="badge">${idx + 1}. ${n} <button type="button" data-del-player="${idx}" aria-label="Remove ${n}" style="background:none;border:none;color:var(--danger);cursor:pointer;min-height:24px;min-width:24px;padding:0 4px;">✕</button></span>`,
                    )
                    .join('')
            }
          </div>
        </div>

        <div class="panel">
          <div class="row" style="margin-bottom:10px;padding:12px;border-radius:12px;background:var(--surface-2);border:1px solid var(--border);gap:10px;">
            <strong>${t('randomGamesPerMatch')}</strong>
            <div class="seg-group" role="group" aria-label="Random games per match">
              ${[1, 3, 5, 7, 9, 11]
                .map(
                  (n) =>
                    `<button class="seg-btn" type="button" data-tgpm="${n}" aria-pressed="${gamesPerMatch === n}" ${n > maxOdd ? 'disabled' : ''}>${n}</button>`,
                )
                .join('')}
            </div>
            <label class="row" style="gap:6px;">
              <input type="number" min="1" max="${Math.max(1, maxOdd)}" step="2" value="${Math.max(1, gamesPerMatch)}" data-tgpm-input aria-label="Odd number of random games per match" style="width:68px;padding:6px 8px;border-radius:8px;background:var(--bg);border:1px solid var(--border);text-align:center;" ${selCount === 0 ? 'disabled' : ''} />
              <span style="font-size:13px;color:var(--muted);">${t('oddOnlyHint')}</span>
            </label>
          </div>

          <div class="row" style="margin-bottom:12px;padding:12px;border-radius:12px;background:var(--surface-2);border:1px solid var(--border);">
            <strong>${t('timePerGame')}</strong>
            <div class="seg-group" role="group" aria-label="Time per game in seconds">
              ${[30, 45, 60, 90]
                .map(
                  (s) =>
                    `<button class="seg-btn" type="button" data-tsec="${s}" aria-pressed="${perGameS === s}">${s} s</button>`,
                )
                .join('')}
            </div>
            <label class="row" style="gap:6px;">
              <input type="number" min="${CIRCUIT_MIN_PER_GAME_S}" max="300" step="5" value="${perGameS}" data-tsec-input aria-label="Time per game in seconds" style="width:80px;padding:6px 10px;border-radius:8px;background:var(--bg);border:1px solid var(--border);text-align:center;" />
              <span>s</span>
            </label>
            <span class="pill tabular" style="color:var(--p1);border-color:var(--p1);">
              ${selCount === 0 ? 'Select at least 1 game' : `= ${totalFmt} per match (${gamesPerMatch}×${perGameS}s)`}
            </span>
          </div>

          <div class="row-between" style="margin-bottom:8px;">
            <strong>Eligible Game Pool (${selCount} / ${GAME_ORDER.length})</strong>
            <div class="row">
              <button class="btn" type="button" data-csel="all" style="min-height:34px;padding:4px 12px;font-size:13px;">Select All</button>
              <button class="btn" type="button" data-csel="none" style="min-height:34px;padding:4px 12px;font-size:13px;">Clear</button>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px;margin-bottom:14px;">
            ${GAME_ORDER.map(
              (id) => `<label class="toggle-label" style="padding:8px 10px;border-radius:10px;background:var(--surface-2);border:1px solid ${this.circuitSelected.has(id) ? 'var(--p1)' : 'var(--border)'};font-size:14px;">
                <input type="checkbox" data-cgame="${id}" ${this.circuitSelected.has(id) ? 'checked' : ''} />
                <span><strong>${GAMES[id].key} · ${GAMES[id].title}</strong></span>
              </label>`,
            ).join('')}
          </div>

          <div class="row-between">
            <div class="row">
              <strong>${t('difficulty')}:</strong>
              <div class="seg-group" role="group" aria-label="Difficulty">
                ${DIFFICULTIES.map(
                  (d) =>
                    `<button class="seg-btn" type="button" data-diff="${d}" aria-pressed="${this.settings.difficulty === d}">${getDifficultyLabel(d)}</button>`,
                ).join('')}
              </div>
            </div>
            <div class="row" style="gap:14px;">
              <label class="toggle-label">
                <input type="checkbox" data-toggle="practiceBeforeGame" ${this.settings.practiceBeforeGame ? 'checked' : ''} />
                ${t('warmUpPractice')}
              </label>
              <label class="toggle-label">
                <input type="checkbox" data-toggle="lowImpact" ${this.settings.lowImpact ? 'checked' : ''} />
                ${t('lowImpact')}
              </label>
            </div>
          </div>
        </div>

        <div class="row-between">
          <span style="color:var(--muted);font-size:14px;">
            Each match draws <strong>${gamesPerMatch} random ${gamesPerMatch === 1 ? 'game' : 'games'}</strong> from your ${selCount}-game pool at ${perGameS} s each (${totalFmt} total, Sudden Death if tied).
          </span>
          <button class="btn btn-primary" data-autofocus data-act="gen-bracket" ${canStart ? '' : 'disabled'}>Generate Bracket & Start Tournament</button>
        </div>
      </div>
    `

    this.bindImpactFilterBar(wrap)
    wrap.querySelector('[data-act="back"]')?.addEventListener('click', () => this.go('home'))
    wrap.querySelector('[data-act="sample-4"]')?.addEventListener('click', () => {
      this.tournamentNames = ['Alex', 'Sam', 'Jordan', 'Taylor']
      this.renderUI()
    })
    wrap.querySelector<HTMLFormElement>('[data-tform]')?.addEventListener('submit', (e) => {
      e.preventDefault()
      const inp = wrap.querySelector<HTMLInputElement>('[data-tname]')
      const name = inp?.value.trim() ?? ''
      if (name && this.tournamentNames.length < TOURNAMENT_MAX_PLAYERS && !this.tournamentNames.includes(name)) {
        this.tournamentNames.push(name)
        this.renderUI()
      }
    })
    wrap.querySelectorAll<HTMLElement>('[data-del-player]').forEach((b) =>
      b.addEventListener('click', () => {
        this.tournamentNames.splice(Number(b.dataset.delPlayer), 1)
        this.renderUI()
      }),
    )
    wrap.querySelectorAll<HTMLElement>('[data-tgpm]').forEach((b) =>
      b.addEventListener('click', () => {
        this.tournamentGamesPerMatch = toOdd(Number(b.dataset.tgpm))
        this.renderUI()
      }),
    )
    wrap.querySelector<HTMLInputElement>('[data-tgpm-input]')?.addEventListener('change', (e) => {
      const v = Number((e.target as HTMLInputElement).value) || 3
      this.tournamentGamesPerMatch = toOdd(v)
      this.renderUI()
    })
    wrap.querySelectorAll<HTMLElement>('[data-tsec]').forEach((b) =>
      b.addEventListener('click', () => {
        this.tournamentPerGameSec = Math.max(CIRCUIT_MIN_PER_GAME_S, Number(b.dataset.tsec))
        this.renderUI()
      }),
    )
    wrap.querySelector<HTMLInputElement>('[data-tsec-input]')?.addEventListener('change', (e) => {
      this.tournamentPerGameSec = Math.max(CIRCUIT_MIN_PER_GAME_S, Math.min(300, Math.round(Number((e.target as HTMLInputElement).value) || CIRCUIT_MIN_PER_GAME_S)))
      this.renderUI()
    })
    wrap.querySelector<HTMLInputElement>('[data-cshuffle]')?.addEventListener('change', (e) => {
      this.circuitShuffle = (e.target as HTMLInputElement).checked
      this.renderUI()
    })
    wrap.querySelectorAll<HTMLInputElement>('[data-cgame]').forEach((el) => {
      const id = el.dataset.cgame as GameId
      if (el.parentElement) this.bindLabelHoverPreview(el.parentElement, id)
      el.addEventListener('change', () => {
        if (el.checked) this.circuitSelected.add(id)
        else this.circuitSelected.delete(id)
        this.renderUI()
      })
    })
    wrap.querySelector('[data-csel="all"]')?.addEventListener('click', () => {
      this.circuitSelected = new Set(this.filteredGames())
      this.renderUI()
    })
    wrap.querySelector('[data-csel="none"]')?.addEventListener('click', () => {
      this.circuitSelected = new Set()
      this.renderUI()
    })
    wrap.querySelectorAll<HTMLElement>('[data-diff]').forEach((b) =>
      b.addEventListener('click', () => {
        this.settingsStore.update({ difficulty: b.dataset.diff as Difficulty })
        this.renderUI()
      }),
    )
    wrap.querySelector<HTMLInputElement>('[data-toggle="practiceBeforeGame"]')?.addEventListener('change', (e) => {
      this.settingsStore.update({ practiceBeforeGame: (e.target as HTMLInputElement).checked })
    })
    wrap.querySelector<HTMLInputElement>('[data-toggle="lowImpact"]')?.addEventListener('change', (e) => {
      this.settingsStore.update({ lowImpact: (e.target as HTMLInputElement).checked })
    })
    const tnameInp = wrap.querySelector<HTMLInputElement>('[data-tname]')
    const genBtn = wrap.querySelector<HTMLButtonElement>('[data-act="gen-bracket"]')
    tnameInp?.addEventListener('input', () => {
      if (!genBtn) return
      const pending = tnameInp.value.trim()
      const effCount =
        this.tournamentNames.length +
        (pending && !this.tournamentNames.includes(pending) && this.tournamentNames.length < TOURNAMENT_MAX_PLAYERS ? 1 : 0)
      genBtn.disabled = !(effCount >= TOURNAMENT_MIN_PLAYERS && selCount > 0)
    })
    wrap.querySelector('[data-act="gen-bracket"]')?.addEventListener('click', () => {
      const pending = tnameInp?.value.trim() ?? ''
      if (pending && this.tournamentNames.length < TOURNAMENT_MAX_PLAYERS && !this.tournamentNames.includes(pending)) {
        this.tournamentNames.push(pending)
      }
      if (this.tournamentNames.length < TOURNAMENT_MIN_PLAYERS || selCount <= 0) return
      this.calibratedByName.clear()
      this.lastTournamentMatchId = null
      const chosen = GAME_ORDER.filter((id) => this.circuitSelected.has(id))
      this.playMode = 'tournament'
      this.playerCount = 2
      this.tournament = createTournament(
        this.tournamentNames,
        gamesPerMatch,
        this.settings.difficulty,
        this.settings.lowImpact,
        undefined,
        { selectedGames: chosen, perGameMs: perGameS * 1000, shuffleGames: true },
      )
      this.go('tournament-bracket')
    })
    this.uiLayer.append(wrap)
  }

  private renderTournamentBracket() {
    const t = this.tournament
    if (!t) {
      this.go('tournament-setup')
      return
    }
    const active = getActiveMatch(t)
    const roundName = (r: number) =>
      r === t.rounds - 1 ? 'Final' : r === t.rounds - 2 ? 'Semifinals' : `Round ${r + 1}`

    const cols = Array.from({ length: t.rounds }, (_, r) => {
      const ms = t.matches.filter((m) => m.round === r)
      return `<div class="bracket-col">
        <div class="bracket-col-title">${roundName(r)}</div>
        ${ms
          .map(
            (m) => `<div class="bracket-match ${m.id === t.activeMatchId ? 'active' : m.winner ? 'done' : ''}">
              <div class="bracket-slot ${m.winner && m.winner === m.p1 ? 'winner' : ''}">
                <span>${m.p1 ?? 'TBD'}</span>
                <span class="tabular">${m.isBye ? 'BYE' : m.scores.P1}</span>
              </div>
              <div class="bracket-slot ${m.winner && m.winner === m.p2 ? 'winner' : ''}">
                <span>${m.p2 ?? (m.isBye ? '—' : 'TBD')}</span>
                <span class="tabular">${m.isBye ? '' : m.scores.P2}</span>
              </div>
            </div>`,
          )
          .join('')}
      </div>`
    }).join('')

    const wrap = document.createElement('div')
    wrap.className = 'screen'
    wrap.innerHTML = `
      <div class="container">
        <div class="row-between" style="padding-top:28px;margin-bottom:14px;">
          <h1 class="display-title" style="margin:0;">🏆 Tournament Bracket</h1>
          <div class="row">
            <button class="btn" data-act="new-tour">New Tournament</button>
            <button class="btn" data-act="home">Home</button>
          </div>
        </div>

        ${
          t.champion
            ? `<div class="panel" style="text-align:center;border-color:var(--gold);">
                <h2 class="display-title" style="margin:0 0 6px;font-size:38px;color:var(--gold);" data-testid="tournament-champion">🏆 ${t.champion} IS CHAMPION!</h2>
                <p style="margin:0;color:var(--muted);">Won the ${t.players.length}-player tournament (${t.gamesPerMatch} random games per match).</p>
              </div>`
            : ''
        }

        <div class="panel">
          <div class="bracket-grid">${cols}</div>
        </div>

        ${
          active
            ? `<div class="row-between">
                <span><strong>Up Next:</strong> ${active.p1} vs ${active.p2} (${active.games.length} random games)</span>
                <button class="btn btn-primary" data-autofocus data-act="call-match">Call Players to Arena</button>
              </div>`
            : ''
        }
      </div>
    `
    wrap.querySelector('[data-act="new-tour"]')?.addEventListener('click', () => this.go('tournament-setup'))
    wrap.querySelector('[data-act="home"]')?.addEventListener('click', () => this.go('home'))
    wrap.querySelector('[data-act="call-match"]')?.addEventListener('click', () => this.go('tournament-call'))
    this.uiLayer.append(wrap)
  }

  private renderTournamentCall() {
    const t = this.tournament
    const m = t ? getActiveMatch(t) : null
    if (!t || !m || !m.p1 || !m.p2) {
      this.go('tournament-bracket')
      return
    }
    const wrap = document.createElement('div')
    wrap.className = 'screen'
    wrap.innerHTML = `
      <div class="container" style="max-width:860px;padding-top:28px;">
        <div class="panel" style="text-align:center;">
          <div class="pill" style="display:inline-block;margin-bottom:8px;">TOURNAMENT MATCH · ${m.games.length} RANDOM GAMES</div>
          <h1 class="display-title" style="margin:0 0 6px;">Players — Step Into Place!</h1>
          <div class="name-cards">
            <div class="name-card p1">
              <div style="color:var(--p1);font-weight:900;letter-spacing:0.08em;">P1 · STAND LEFT</div>
              <div class="name-card-name" data-testid="call-p1">${m.p1}</div>
            </div>
            <div class="name-card p2">
              <div style="color:var(--p2);font-weight:900;letter-spacing:0.08em;">P2 · STAND RIGHT</div>
              <div class="name-card-name" data-testid="call-p2">${m.p2}</div>
            </div>
          </div>
          <p style="margin:0 0 16px;color:var(--muted);">
            <strong>Games:</strong> ${m.games.map((id) => GAMES[id].title).join(' → ')}
          </p>
          <div class="row" style="justify-content:center;">
            <button class="btn btn-primary" data-autofocus data-act="start-tour-match">✋ Enter Arena (Hand Up to Start)</button>
            <button class="btn" data-act="recal-pair">Calibrate New Pair</button>
            <button class="btn" data-act="back-bracket">Back to Bracket</button>
          </div>
        </div>
      </div>
    `
    wrap.querySelector('[data-act="back-bracket"]')?.addEventListener('click', () => this.go('tournament-bracket'))
    wrap.querySelector('[data-act="recal-pair"]')?.addEventListener('click', () => {
      this.calibrations = {}
      this.selectedGame = m.games[m.gameIndex]
      this.enterIntro('auto')
    })
    wrap.querySelector('[data-act="start-tour-match"]')?.addEventListener('click', () => {
      this.selectedGame = m.games[m.gameIndex]
      // Check if either player in this match is new and needs one-time calibration
      const p1Cal = m.p1 ? this.calibratedByName.get(m.p1) : undefined
      const p2Cal = m.p2 ? this.calibratedByName.get(m.p2) : undefined
      if (p1Cal && p2Cal) {
        this.calibrations = {
          P1: this.adaptCalibrationForLane(p1Cal, 'P1'),
          P2: this.adaptCalibrationForLane(p2Cal, 'P2'),
        }
      } else {
        this.calibrations = {}
      }
      this.enterIntro('auto')
    })
    this.uiLayer.append(wrap)
  }

  private buildZoomRailHtml(): string {
    const caps = this.camera.zoomCapabilities
    if (!this.camera.isActive || !caps) return ''
    const val = this.camera.zoomValue ?? caps.min
    return `
      <div class="zoom-rail" aria-label="Camera hardware zoom">
        <span style="font-size:11px;font-weight:900;color:var(--muted);">ZOOM</span>
        <span style="font-size:14px;font-weight:900;">+</span>
        <input type="range" data-cam-zoom min="${caps.min}" max="${caps.max}" step="${caps.step}" value="${val}" aria-label="Camera zoom level" />
        <span style="font-size:14px;font-weight:900;">−</span>
        <span class="zoom-rail-val tabular" data-cam-zoom-val>${val.toFixed(1)}×</span>
      </div>
    `
  }

  private bindZoomRail(root: HTMLElement) {
    const slider = root.querySelector<HTMLInputElement>('[data-cam-zoom]')
    const label = root.querySelector<HTMLElement>('[data-cam-zoom-val]')
    slider?.addEventListener('input', () => {
      const target = Number(slider.value)
      if (label) label.textContent = `${target.toFixed(1)}×`
      void this.camera.setZoom(target)
    })
  }

  private async applyCameraProfile(profile: CameraProfile) {
    const prevModel = this.settings.modelVariant
    const patch = profileToSettingsPatch(profile)
    this.settingsStore.update(patch)
    this.activeRoi = null
    if (this.provider instanceof MediaPipePoseProvider) this.provider.setDynamicRoi(null)
    if (this.camera.isActive && patch.modelVariant && patch.modelVariant !== prevModel && !this.synthetic) {
      await this.ensureLiveProvider()
    }
    this.renderUI()
  }

  private renderSetup() {
    const camReady = (this.camera.isActive || Boolean(this.synthetic)) && Boolean(this.provider?.status().ready)
    const activeProfile = this.settings.cameraProfile
    const profileIcons: Record<CameraProfile, string> = {
      'small-room': '🏠',
      'full-room': '🏟️',
      'fast-device': '⚡',
    }
    const profileLabel = (id: CameraProfile) =>
      id === 'small-room' ? t('profileSmallRoom') : id === 'full-room' ? t('profileFullRoom') : t('profileFastDevice')
    const profileDesc = (id: CameraProfile) =>
      id === 'small-room' ? t('profileSmallRoomDesc') : id === 'full-room' ? t('profileFullRoomDesc') : t('profileFastDeviceDesc')
    const profileBadge = (id: CameraProfile) =>
      id === 'small-room' ? t('profileSmallRoomBadge') : id === 'full-room' ? t('profileFullRoomBadge') : t('profileFastDeviceBadge')

    const overlay = document.createElement('div')
    overlay.className = 'stage-overlay'
    overlay.innerHTML = `
      <div></div>
      ${
        !camReady
          ? `<div class="stage-card" style="max-width:640px;">
              <h2 class="display-title" style="margin:0 0 6px;">${t('cameraSetup')}</h2>
              <p style="margin:0 0 16px;color:var(--muted);font-size:14px;">
                ${t('privacyShort')}
              </p>
              ${
                this.cameraError
                  ? `<div class="panel" role="alert" style="border-color:var(--danger);background:rgba(255,51,85,0.12);margin-bottom:12px;">
                      <strong>${this.cameraError.message}</strong><br/>
                      <span style="color:var(--muted);">${this.cameraError.hint}</span>
                    </div>`
                  : ''
              }
              ${
                this.providerError
                  ? `<div class="panel" role="alert" style="border-color:var(--danger);margin-bottom:12px;">
                      <strong>Pose model failed to load:</strong> ${this.providerError}
                    </div>`
                  : ''
              }
              <div style="font-size:12px;font-weight:800;letter-spacing:0.06em;color:var(--muted);text-transform:uppercase;margin-bottom:8px;">
                ${t('chooseYourSpace')}
              </div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;margin-bottom:18px;">
                ${CAMERA_PROFILES.map((p) => {
                  const selected = p.id === activeProfile
                  return `
                    <button
                      type="button"
                      data-profile="${p.id}"
                      aria-pressed="${selected}"
                      style="text-align:left;padding:12px 14px;border-radius:14px;cursor:pointer;border:2px solid ${selected ? 'var(--p1)' : 'rgba(148,163,184,0.28)'};background:${selected ? 'rgba(34,229,255,0.12)' : 'rgba(15,23,42,0.75)'};color:#f8fafc;display:flex;flex-direction:column;gap:4px;"
                    >
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                        <strong style="font-size:15px;">${profileIcons[p.id]} ${profileLabel(p.id)}</strong>
                        ${selected ? `<span style="font-size:11px;font-weight:900;color:var(--p1);">${t('activeBadge')}</span>` : `<span style="font-size:10px;font-weight:700;color:var(--muted);">${profileBadge(p.id)}</span>`}
                      </div>
                      <span style="font-size:12px;color:#cbd5e1;line-height:1.35;">${profileDesc(p.id)}</span>
                    </button>
                  `
                }).join('')}
              </div>
              <div class="row" style="gap:10px;">
                <button class="btn btn-primary" data-autofocus data-act="enable-cam" ${this.loadingModel ? 'disabled' : ''}>
                  ${this.loadingModel ? t('gettingCameraReady') : this.cameraError ? t('retryCamera') : t('enableCamera')}
                </button>
                <button class="btn" data-act="how">${t('howToPlay')}</button>
                <button class="btn" data-act="back">${t('back')}</button>
                ${
                  __TEST_MODE_ALLOWED__
                    ? `<button class="btn" data-act="synth" style="border-color:#fbbf24;color:#fef3c7;margin-left:auto;">Dev: Synthetic Test Mode</button>`
                    : ''
                }
              </div>
            </div>`
          : `<div></div>`
      }
      ${this.buildZoomRailHtml()}
      <div class="stage-bottom-bar" style="gap:10px;">
        <div class="seg-group" aria-label="Room profile">
          ${CAMERA_PROFILES.map(
            (p) =>
              `<button class="seg-btn" style="min-height:36px;padding:4px 12px;font-size:13px;" data-profile="${p.id}" aria-pressed="${p.id === activeProfile}">${profileIcons[p.id]} ${profileLabel(p.id)}</button>`,
          ).join('')}
        </div>
        ${
          this.cameraDevices.length > 1
            ? `<select data-act="cam-select" aria-label="Camera" style="min-height:36px;padding:4px 10px;border-radius:10px;background:#0f172a;color:#f8fafc;border:1px solid rgba(148,163,184,0.35);">${this.cameraDevices
                .map((d) => `<option value="${d.deviceId}" ${d.deviceId === this.camera.deviceId ? 'selected' : ''}>${d.label}</option>`)
                .join('')}</select>`
            : ''
        }
        <span style="font-size:13px;color:var(--muted);">${profileDesc(activeProfile)}</span>
        ${camReady ? `<button class="btn btn-primary" data-autofocus data-act="go-cal">${t('startCalibration')}</button>` : ''}
        <button class="btn" data-act="back">${t('back')}</button>
      </div>
    `
    this.bindZoomRail(overlay)
    overlay.querySelector('[data-act="enable-cam"]')?.addEventListener('click', () => void this.startLiveCamera())
    overlay.querySelector('[data-act="synth"]')?.addEventListener('click', () => void this.enableSyntheticTestMode())
    overlay.querySelector('[data-act="go-cal"]')?.addEventListener('click', () => this.startCalibration())
    overlay.querySelector('[data-act="how"]')?.addEventListener('click', () => this.go('how-to-play'))
    overlay.querySelectorAll('[data-act="back"]').forEach((b) =>
      b.addEventListener('click', () => this.go(this.isOnline ? 'online-lobby' : 'choose')),
    )
    overlay.querySelectorAll<HTMLElement>('[data-profile]').forEach((b) =>
      b.addEventListener('click', () => {
        const p = b.dataset.profile as CameraProfile
        void this.applyCameraProfile(p)
      }),
    )
    overlay.querySelector<HTMLSelectElement>('[data-act="cam-select"]')?.addEventListener('change', (e) => {
      void this.startLiveCamera((e.target as HTMLSelectElement).value)
    })
    this.uiLayer.append(overlay)
  }

  private renderCalibrate() {
    const activeLane = this.calQueue[0] ?? 'P1'
    const name = this.playerNameForLane(activeLane)
    const overlay = document.createElement('div')
    overlay.className = 'stage-overlay'
    overlay.innerHTML = `
      <div class="lane-error-row" style="grid-template-columns:1fr;max-width:620px;">
        <div class="lane-alert ${activeLane === 'P1' ? 'p1' : 'p2'}" data-cal="active">
          ${
            this.calStage === 'spot-lock'
              ? this.spotLockState?.message ?? 'Step onto your spots, then raise your hand to confirm'
              : this.calStage === 'wait-hand'
                ? `${name}: Raise one hand above shoulder to calibrate next`
                : `${name}: Stand relaxed (1.5 s)`
          }
        </div>
      </div>
      <div></div>
      ${this.buildZoomRailHtml()}
      <div class="stage-bottom-bar">
        <span>${
          this.calStage === 'spot-lock'
            ? 'Step 0: Find your center & safe spacing, then raise a hand to lock your spots.'
            : this.settings.smallRoom
              ? 'Small Room Mode: fit head & hips (ankles optional) & hold still for the beeps.'
              : 'Hands-free calibration: match the example avatar & hold still for the beeps.'
        }</span>
        <label class="toggle-label" style="font-size:13px;">
          <input type="checkbox" data-cal-toggle="smallRoom" ${this.settings.smallRoom ? 'checked' : ''} />
          Small Room
        </label>
        ${this.calStage === 'spot-lock' ? `<button class="btn btn-primary" data-autofocus data-act="confirm-spots">${t('confirmSpotsNow')}</button>` : ''}
        ${this.calStage === 'wait-hand' ? `<button class="btn btn-primary" data-autofocus data-act="start-next-cal">${t('startNextCal', { name })}</button>` : ''}
        <button class="btn" data-act="restart-cal">${t('reset')}</button>
        <button class="btn" data-act="back">${t('back')}</button>
      </div>
    `
    this.bindZoomRail(overlay)
    overlay.querySelector<HTMLInputElement>('[data-cal-toggle="smallRoom"]')?.addEventListener('change', (e) => {
      this.settingsStore.update({ smallRoom: (e.target as HTMLInputElement).checked })
      this.startCalibration(true)
    })
    overlay.querySelector('[data-act="confirm-spots"]')?.addEventListener('click', () => {
      this.confirmSpotLockAndBeginCalibration()
    })
    overlay.querySelector('[data-act="start-next-cal"]')?.addEventListener('click', () => {
      this.calStage = 'calibrating'
      this.calWaitHandMs = 0
      this.calLastPhase = 'relaxed'
      this.calSpokeHold = false
      this.calBipCount = 0
      this.renderUI()
    })
    overlay.querySelector('[data-act="restart-cal"]')?.addEventListener('click', () => this.startCalibration(true))
    overlay.querySelector('[data-act="back"]')?.addEventListener('click', () => this.go('setup'))
    this.uiLayer.append(overlay)
  }

  private renderPractice() {
    const g = getGameMeta(this.selectedGame)
    const readyToProceed = this.isSolo ? this.practiceDone.P1 : this.practiceDone.P1 && this.practiceDone.P2
    const overlay = document.createElement('div')
    overlay.className = 'stage-overlay'
    overlay.innerHTML = `
      <div class="lane-error-row" style="${this.isSolo ? 'grid-template-columns:1fr;max-width:560px;' : ''}">
        <div class="lane-alert p1">P1: ${this.practiceDone.P1 ? t('doneRaiseHand') : g.practicePrompt}</div>
        ${this.isSolo ? '' : `<div class="lane-alert p2">P2: ${this.practiceDone.P2 ? t('doneRaiseHand') : g.practicePrompt}</div>`}
      </div>
      <div></div>
      <div class="stage-bottom-bar">
        <span><strong>${t('warmUpBanner')}: ${g.title}</strong> — ${g.practicePrompt}</span>
        <button class="btn btn-primary" data-autofocus data-act="skip">${readyToProceed ? t('startMatchNow') : t('skipPractice')}</button>
        <button class="btn" data-act="recal">${t('recalibrate')}</button>
      </div>
    `
    overlay.querySelector('[data-act="skip"]')?.addEventListener('click', () => this.startMatch(this.copycatSwapStarter))
    overlay.querySelector('[data-act="recal"]')?.addEventListener('click', () => this.startCalibration())
    this.uiLayer.append(overlay)
  }

  private renderIntro() {
    const g = getGameMeta(this.selectedGame)
    const waitHand = this.introWaitForHand
    const isPt = this.settings.language === 'pt'
    const nextLabel = waitHand
      ? isPt
        ? '▶ Iniciar Jogo'
        : '▶ Start Game'
      : this.introNext === 'ready'
        ? isPt
          ? '▶ Iniciar Jogo'
          : '▶ Start Game'
        : this.introNext === 'home'
          ? 'Done'
          : this.introNext === 'choose'
            ? 'Back to Game'
            : this.cameraError
              ? 'Camera Setup'
              : isPt
                ? '▶ Iniciar Jogo'
                : '▶ Start Game'
    const overlay = document.createElement('div')
    overlay.className = 'stage-overlay'
    overlay.innerHTML = `
      <div></div>
      <div></div>
      <div class="stage-bottom-bar">
        <span><strong>${g.title}</strong> — ${
          waitHand
            ? isPt
              ? '✋ Levanta a mão para confirmar e começar!'
              : '✋ Raise your hand to confirm & start!'
            : this.cameraError
              ? this.cameraError
              : isPt
                ? 'A ativar câmara e calibrar automaticamente…'
                : 'Activating camera & auto-calibrating silently…'
        }</span>
        ${this.introNext === 'home' ? '<button class="btn btn-primary" data-autofocus data-act="play-from-demo">Play This Game</button>' : ''}
        <button class="btn ${this.introNext === 'home' ? '' : 'btn-primary'}" ${this.introNext === 'home' ? '' : 'data-autofocus'} data-act="skip-intro">${nextLabel}</button>
        ${this.introNext === 'auto' ? '<button class="btn" data-act="back-intro">Back</button>' : ''}
      </div>
    `
    overlay.querySelector('[data-act="play-from-demo"]')?.addEventListener('click', () => {
      this.playMode = 'quick'
      this.go('choose')
    })
    overlay.querySelector('[data-act="skip-intro"]')?.addEventListener('click', () => {
      if (this.introWaitForHand) {
        const key = `${this.selectedGame}:${this.circuit?.index ?? 0}:${this.tournament?.activeMatchId ?? 'q'}`
        if (this.settings.practiceBeforeGame && !this.isOnline && this.practicedGameKey !== key) {
          this.enterPracticeOrReady()
        } else {
          this.ensureAutoCalibrations()
          this.startMatch()
        }
      } else {
        this.finishIntro()
      }
    })
    overlay.querySelector('[data-act="back-intro"]')?.addEventListener('click', () => this.go('choose'))
    this.uiLayer.append(overlay)
  }

  private renderReady() {
    const g = GAMES[this.selectedGame]
    const overlay = document.createElement('div')
    overlay.className = 'stage-overlay'
    overlay.innerHTML = `
      ${
        this.driftWarning
          ? `<div class="lane-error-row"><div class="lane-alert warn" style="grid-column:1 / -1;">Player height changed by >15%. Recommend recalibrating before starting.</div></div>`
          : '<div></div>'
      }
      <div></div>
      <div class="stage-bottom-bar">
        <span><strong>${g.title}</strong> — ${this.isSolo ? 'Raise one hand above shoulder' : 'Both players raise one hand above shoulder'}, or press Start / Enter.</span>
        <button class="btn btn-primary" data-autofocus data-act="start">${t('startMatch')}</button>
        <button class="btn" data-act="try-practice">${t('practiceBtn')}</button>
        <button class="btn" data-act="replay-intro">${t('watchDemo')}</button>
        <button class="btn" data-act="recal">${t('recalibrate')}</button>
        <button class="btn" data-act="back">${t('back')}</button>
      </div>
    `
    overlay.querySelector('[data-act="start"]')?.addEventListener('click', () => this.manualStartReady())
    overlay.querySelector('[data-act="try-practice"]')?.addEventListener('click', () => this.enterPracticeOrReady())
    overlay.querySelector('[data-act="replay-intro"]')?.addEventListener('click', () => this.enterIntro('ready'))
    overlay.querySelector('[data-act="recal"]')?.addEventListener('click', () => this.startCalibration())
    overlay.querySelector('[data-act="back"]')?.addEventListener('click', () => this.go('choose'))
    this.uiLayer.append(overlay)
  }

  private renderPlayOverlay() {
    if (!this.engine) return
    const overlay = document.createElement('div')
    overlay.className = 'stage-overlay'

    if (this.engine.phase === 'paused' || this.engine.phase === 'recovering-track') {
      const reasonTitle =
        this.engine.pauseReason === 'lane-ambiguous'
          ? UI.returnToSide
          : this.engine.pauseReason === 'tracking-gap'
            ? 'Tracking Paused'
            : this.engine.pauseReason === 'rotated'
              ? 'Orientation Changed'
              : this.engine.pauseReason === 'tab-hidden'
                ? 'Tab Was Hidden'
                : this.engine.pauseReason === 'slow-tracking'
                  ? 'Slow Tracking Detected'
                  : this.engine.pauseReason === 'stream-ended'
                    ? 'Camera Stream Ended'
                    : 'Match Paused'

      const needsReacquire =
        !this.camera.isActive && !this.synthetic && (this.engine.pauseReason === 'tab-hidden' || this.engine.pauseReason === 'stream-ended')

      overlay.innerHTML = `
        <div></div>
        <div class="stage-card" role="dialog" aria-modal="true" aria-label="${reasonTitle}">
          <h2 class="display-title" style="margin:0 0 8px;">${reasonTitle}</h2>
          ${this.engine.pauseDetail ? `<p style="margin:0 0 12px;color:var(--muted);">${this.engine.pauseDetail}</p>` : ''}
          ${
            this.engine.phase === 'recovering-track'
              ? `<p style="margin:0 0 12px;color:var(--p1);">Hold steady in your lanes for 1 second to resume automatically…</p>`
              : ''
          }
          ${
            this.confirmAction
              ? `<div class="panel" style="border-color:var(--gold);">
                  <p style="margin:0 0 10px;"><strong>${
                    this.confirmAction === 'restart'
                      ? 'Restart this uncommitted match? Current round progress will be discarded.'
                      : 'Leave this match? Uncommitted progress will be lost.'
                  }</strong></p>
                  <div class="row">
                    <button class="btn btn-danger" data-autofocus data-act="confirm-yes">Yes, ${this.confirmAction === 'restart' ? 'Restart' : 'Leave'}</button>
                    <button class="btn" data-act="confirm-no">Cancel</button>
                  </div>
                </div>`
              : `<div class="row">
                  ${
                    needsReacquire
                      ? `<button class="btn btn-primary" data-autofocus data-act="reacquire">Reconnect Camera & Resume</button>`
                      : `<button class="btn btn-primary" data-autofocus data-act="resume">Resume (3s countdown)</button>`
                  }
                  <button class="btn" data-act="recal">🎯 Recalibrate &amp; Restart</button>
                  <button class="btn" data-act="restart">Restart</button>
                  <button class="btn btn-danger" data-act="leave">Leave</button>
                </div>`
          }
          <div data-long-pause ${this.engine.offerSetupOrExit ? '' : 'hidden'} style="margin-top:12px;color:var(--gold);font-size:14px;">
            Still having trouble tracking? You can open Camera Setup or Leave safely.
          </div>
        </div>
        <div></div>
      `
      overlay.querySelector('[data-act="resume"]')?.addEventListener('click', () => this.resumeMatch(false))
      overlay.querySelector('[data-act="reacquire"]')?.addEventListener('click', async () => {
        await this.startLiveCamera(this.camera.deviceId ?? undefined)
        if (this.camera.isActive) this.resumeMatch(true)
      })
      overlay.querySelector('[data-act="recal"]')?.addEventListener('click', () => {
        this.audio.stopMusic()
        this.engine = null
        this.recalRestartMatch = true
        this.startCalibration(true)
      })
      overlay.querySelector('[data-act="restart"]')?.addEventListener('click', () => {
        this.confirmAction = 'restart'
        this.renderUI()
      })
      overlay.querySelector('[data-act="leave"]')?.addEventListener('click', () => {
        this.confirmAction = 'leave'
        this.renderUI()
      })
      overlay.querySelector('[data-act="confirm-no"]')?.addEventListener('click', () => {
        this.confirmAction = null
        this.renderUI()
      })
      overlay.querySelector('[data-act="confirm-yes"]')?.addEventListener('click', () => {
        const act = this.confirmAction
        this.confirmAction = null
        this.audio.stopMusic()
        if (act === 'restart') this.startMatch(this.copycatSwapStarter)
        else {
          this.engine = null
          this.go('choose')
        }
      })
    } else if (this.engine.phase === 'countdown') {
      overlay.innerHTML = `
        <div></div>
        <div class="stage-card" style="text-align:center;max-width:340px;">
          <h2 class="display-title" data-resume-cd style="margin:0;">Resuming in ${Math.max(1, Math.ceil(this.engine.countdownMs / 1000))}…</h2>
        </div>
        <div></div>
      `
    }

    this.uiLayer.append(overlay)
  }

  private renderResult() {
    const res = this.lastResult
    if (!res) {
      this.go('home')
      return
    }
    const g = getGameMeta(this.selectedGame)
    const inCircuit = this.playMode === 'circuit' && this.circuit !== null
    const inTournament = this.playMode === 'tournament' && this.tournament !== null
    const inEndless = this.endlessLoop && !inCircuit && !inTournament && !this.isOnline
    const nextEndlessGame = inEndless ? this.peekNextEndlessGame(this.selectedGame) : null
    const nextEndlessTitle = nextEndlessGame ? getGameMeta(nextEndlessGame).title : ''
    const isPt = this.settings.language === 'pt'
    const activeTourMatch = inTournament ? getActiveMatch(this.tournament!) : null
    // Use the match that was JUST played (not the next match if the last game completed a bracket slot!)
    const playedTourMatch =
      inTournament && this.lastTournamentMatchId
        ? (this.tournament!.matches.find((m) => m.id === this.lastTournamentMatchId) ?? activeTourMatch)
        : activeTourMatch
    const circuitDone = inCircuit && isCircuitFinished(this.circuit!)

    const p1Title = this.isOnline
      ? this.playerNameForLane('P1')
      : this.isVsCpu
        ? 'YOU'
        : inTournament && playedTourMatch?.p1
          ? playedTourMatch.p1
          : 'P1'
    const p2Title = this.isOnline
      ? this.playerNameForLane('P2')
      : this.isVsCpu
        ? 'CPU'
        : inTournament && playedTourMatch?.p2
          ? playedTourMatch.p2
          : 'P2'

    const pureSolo = this.isPureSolo && !inCircuit && !inTournament && !this.isOnline
    const soloBest = this.lastSoloBest
    const lowerBetter = isLowerScoreBetter(this.selectedGame)

    const headline = pureSolo
      ? soloBest?.isNewBest
        ? '🏆 NEW HIGH SCORE!'
        : 'GREAT SOLO RUN!'
      : res.winner === 'P1'
        ? `${p1Title} Wins!`
        : res.winner === 'P2'
          ? `${p2Title} Wins!`
          : res.winner === 'team-success'
            ? 'Team Cleared!'
            : res.winner === 'team-retry'
              ? 'Team Retry!'
              : 'Draw!'

    const fmtStats = (lane: Lane) =>
      Object.entries(res.stats[lane] ?? {})
        .map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())}: ${v}`)
        .join(' · ')

    const wrap = document.createElement('div')
    wrap.className = 'screen'
    wrap.innerHTML = `
      <div class="container" style="max-width:760px;padding-top:28px;">
        <div class="panel" style="text-align:center;">
          <div class="pill" style="display:inline-block;margin-bottom:8px;">${g.key} · ${g.title}</div>
          <h1 class="display-title" style="margin:0 0 8px;font-size:40px;" data-testid="result-headline">${headline}</h1>
          <p style="margin:0;color:var(--muted);font-size:16px;">${res.reason}</p>

          ${
            pureSolo
              ? `<div class="name-cards" style="grid-template-columns:1fr;max-width:420px;margin:16px auto;">
                  <div class="name-card p1" style="box-shadow:0 0 36px rgba(34,229,255,0.45);">
                    <div style="color:var(--p1);font-weight:900;letter-spacing:0.08em;">SOLO · ${lowerBetter ? 'FEWEST HITS' : 'HIGH SCORE'}</div>
                    <div class="score-num tabular" style="margin:6px 0;font-size:52px;">${res.scores.P1}</div>
                    <div style="font-size:15px;font-weight:800;color:var(--gold);margin-bottom:6px;">
                      ${
                        soloBest?.isNewBest
                          ? soloBest.previousBest !== null
                            ? `🏆 NEW RECORD! (Previous Best: ${soloBest.previousBest})`
                            : '🏆 FIRST PERSONAL BEST!'
                          : `Personal Best: ${soloBest?.best ?? res.scores.P1}`
                      }
                    </div>
                    <div style="font-size:13px;color:var(--muted);">${fmtStats('P1')}</div>
                  </div>
                </div>`
              : `<div class="name-cards" style="margin:16px 0;">
                  <div class="name-card p1" style="${res.winner === 'P1' ? 'box-shadow:0 0 32px rgba(34,229,255,0.45);' : 'opacity:0.85;'}">
                    <div style="color:var(--p1);font-weight:900;letter-spacing:0.06em;">${p1Title}${res.winner === 'P1' ? ' · 🏆 WINNER' : ''}</div>
                    <div class="score-num tabular" style="margin:6px 0;">${res.scores.P1}</div>
                    <div style="font-size:13px;color:var(--muted);">${fmtStats('P1')}</div>
                  </div>
                  <div class="name-card p2" style="${res.winner === 'P2' ? 'box-shadow:0 0 32px rgba(132,255,0,0.45);' : 'opacity:0.85;'}">
                    <div style="color:var(--p2);font-weight:900;letter-spacing:0.06em;">${p2Title}${res.winner === 'P2' ? ' · 🏆 WINNER' : ''}</div>
                    <div class="score-num tabular" style="margin:6px 0;">${res.scores.P2}</div>
                    <div style="font-size:13px;color:var(--muted);">${fmtStats('P2')}</div>
                  </div>
                </div>`
          }

          ${
            inCircuit && this.circuit
              ? `<div class="panel" style="text-align:left;border-color:var(--p1);">
                  <div class="row-between">
                    <strong>${this.isOnline ? 'Online ' : ''}Circuit Standings (${this.circuit.entries.length} / ${this.circuit.games.length})</strong>
                    <span class="tabular" data-testid="circuit-standings">${p1Title} ${this.circuit.standings.P1} – ${this.circuit.standings.P2} ${p2Title}</span>
                  </div>
                  <p style="margin:8px 0 0;color:var(--gold);font-weight:700;" data-circuit-countdown>
                    ${
                      this.isOnline && this.onlineRole === 'guest'
                        ? circuitDone
                          ? 'Waiting for Host to show Circuit Champions…'
                          : `Next up: ${GAMES[this.circuit.games[Math.min(this.circuit.games.length - 1, this.circuit.index + 1)]].title}…`
                        : circuitDone
                          ? 'Showing Circuit Champions in 5 s…'
                          : `Hands-free: loading ${GAMES[this.circuit.games[Math.min(this.circuit.games.length - 1, this.circuit.index + 1)]].title} in 5 s…`
                    }
                  </p>
                </div>`
              : ''
          }
          ${
            inTournament && playedTourMatch
              ? `<div class="panel" style="text-align:left;border-color:${playedTourMatch.winner ? 'var(--gold)' : 'var(--p1)'};">
                  <div class="row-between">
                    <strong>${
                      playedTourMatch.winner
                        ? `🏆 ${playedTourMatch.winner} Advances!`
                        : playedTourMatch.suddenDeath
                          ? '⚡ Sudden Death Tiebreaker!'
                          : `Tournament Match (${playedTourMatch.gameIndex} / ${playedTourMatch.games.length})`
                    }</strong>
                    <span class="tabular">${playedTourMatch.p1} ${playedTourMatch.scores.P1} – ${playedTourMatch.scores.P2} ${playedTourMatch.p2}</span>
                  </div>
                </div>`
              : ''
          }

          ${
            inEndless
              ? `<div class="panel" style="text-align:left;border-color:#10b981;background:rgba(16,185,129,0.08);">
                  <div class="row-between">
                    <strong style="color:#6ee7b7;">🔀 ${isPt ? `Ciclo Aleatório Infinito · Jogo #${this.endlessGamesPlayed}` : `Endless Random Loop · Game #${this.endlessGamesPlayed}`}</strong>
                    <span class="tabular">${
                      pureSolo
                        ? isPt
                          ? `${this.endlessGamesPlayed} jogados`
                          : `${this.endlessGamesPlayed} played`
                        : `${p1Title} ${this.endlessStandings.P1} – ${this.endlessStandings.P2} ${p2Title}`
                    }</span>
                  </div>
                  <p style="margin:8px 0 0;color:var(--gold);font-weight:700;" data-endless-countdown>
                    ${
                      isPt
                        ? `Sem mãos: próximo jogo aleatório (${nextEndlessTitle}) em 5 s…`
                        : `Hands-free: next random game (${nextEndlessTitle}) in 5 s…`
                    }
                  </p>
                </div>`
              : ''
          }
          ${
            !this.isOnline && !inTournament && !inEndless
              ? `<div style="margin:14px auto 4px;max-width:460px;padding:10px 14px;border-radius:12px;background:rgba(52,211,153,0.12);border:1.5px solid rgba(52,211,153,0.55);text-align:center;">
                  <div style="font-size:14px;font-weight:800;color:#34d399;margin-bottom:6px;">
                    ${t('handsFreePlayAgain')}
                  </div>
                  <div style="height:7px;border-radius:4px;background:rgba(15,23,42,0.9);overflow:hidden;">
                    <div data-circuit-hand-bar style="height:100%;width:0%;background:#34d399;transition:width 60ms linear;"></div>
                  </div>
                </div>`
              : ''
          }
          <div class="row" style="justify-content:center;margin-top:16px;">
            ${
              this.isOnline
                ? this.onlineRole === 'host'
                  ? inCircuit
                    ? `<button class="btn btn-primary" data-autofocus data-act="next-circuit">${circuitDone ? 'View Circuit Champions' : 'Next Game'}</button>
                       <button class="btn" data-act="online-lobby">Back to Online Room</button>
                       <button class="btn btn-danger" data-act="online-leave">Leave Room</button>`
                    : `<button class="btn btn-primary" data-autofocus data-act="online-rematch">Rematch</button>
                       <button class="btn" data-act="online-lobby">Back to Online Room</button>
                       <button class="btn btn-danger" data-act="online-leave">Leave Room</button>`
                  : `<button class="btn btn-primary" data-autofocus data-act="online-lobby">Back to Online Room</button>
                     <button class="btn btn-danger" data-act="online-leave">Leave Room</button>`
                : inTournament
                  ? `<button class="btn btn-primary" data-autofocus data-act="next-tournament">${
                      playedTourMatch && !playedTourMatch.winner && playedTourMatch.gameIndex > 0
                        ? playedTourMatch.suddenDeath
                          ? '⚡ Play Sudden Death!'
                          : `Next Game (${playedTourMatch.gameIndex + 1}/${playedTourMatch.games.length})`
                        : '🏆 View Tournament Bracket'
                    }</button>`
                  : inEndless
                    ? `<button class="btn btn-primary" data-autofocus data-act="next-endless">🔀 ${isPt ? 'Próximo Jogo Aleatório' : 'Next Random Game'}</button>`
                  : inCircuit
                    ? `<button class="btn btn-primary" data-autofocus data-act="next-circuit">${circuitDone ? 'View Circuit Champions' : 'Next Game'}</button>`
                    : `<button class="btn btn-primary" data-autofocus data-act="rematch">Rematch</button>`
            }
            ${
              this.isOnline
                ? ''
                : inTournament
                  ? `<button class="btn btn-danger" data-act="end">Leave Tournament</button>`
                  : inEndless
                    ? `<button class="btn btn-danger" data-act="end">${isPt ? 'Terminar Sessão' : 'End Session'}</button>`
                  : pureSolo
                    ? `<button class="btn btn-accent" data-act="solo-vs-cpu">Challenge Computer (Vs CPU)</button>
                       <button class="btn" data-act="change-game">Change Game</button>
                       <button class="btn btn-danger" data-act="end">End Session</button>`
                    : `<button class="btn" data-act="change-game">Change Game</button>
                       <button class="btn btn-danger" data-act="end">End Session</button>`
            }
          </div>
        </div>
      </div>
    `
    wrap.querySelector('[data-act="next-tournament"]')?.addEventListener('click', () => {
      if (!this.tournament) {
        this.go('home')
        return
      }
      const m = getActiveMatch(this.tournament)
      if (m && m.gameIndex > 0 && !m.winner) {
        this.selectedGame = m.games[m.gameIndex]
        this.enterIntro('auto')
      } else {
        this.go('tournament-bracket')
      }
    })
    wrap.querySelector('[data-act="rematch"]')?.addEventListener('click', () => {
      this.enterReady()
    })
    const advanceCircuitNow = () => {
      this.clearCircuitAutoNext()
      if (!this.circuit) return
      if (isCircuitFinished(this.circuit)) {
        if (this.isOnline && this.onlineRole === 'host') {
          this.onlinePeer?.sendControl({ type: 'circuit-done', standings: { ...this.circuit.standings } })
        }
        this.go('circuit-done')
      } else {
        this.circuit = advanceCircuit(this.circuit)
        this.selectedGame = this.circuit.games[this.circuit.index]
        if (this.isOnline && this.onlineRole === 'host') {
          this.launchOnlineCircuitGame()
        } else {
          this.enterIntro('ready')
        }
      }
    }
    wrap.querySelector('[data-act="next-circuit"]')?.addEventListener('click', advanceCircuitNow)
    if (inCircuit && this.circuit && (!this.isOnline || this.onlineRole === 'host')) {
      this.circuitAutoNextSec = 5
      this.circuitScreenEnteredMs = clock.now()
      this.circuitGestureHoldMs = 0
      this.circuitAdvanceFn = advanceCircuitNow
      const nextGameTitle = circuitDone
        ? ''
        : GAMES[this.circuit.games[Math.min(this.circuit.games.length - 1, this.circuit.index + 1)]].title

      // Inject live hands-free gesture pill right inside the result panel
      const panelEl = wrap.querySelector('.panel')
      if (panelEl) {
        const handPill = document.createElement('div')
        handPill.style.cssText =
          'margin:10px auto 4px;max-width:460px;padding:8px 14px;border-radius:12px;background:rgba(34,229,255,0.1);border:1.5px solid rgba(34,229,255,0.5);text-align:center;'
        handPill.innerHTML = `
          <div style="font-size:13px;font-weight:800;color:var(--p1);margin-bottom:5px;">
            ${t('handsFreeContinue')}
          </div>
          <div style="height:6px;border-radius:4px;background:rgba(15,23,42,0.9);overflow:hidden;">
            <div data-circuit-hand-bar style="height:100%;width:0%;background:var(--p1);transition:width 60ms linear;"></div>
          </div>
        `
        panelEl.insertBefore(handPill, panelEl.lastElementChild)
      }

      // Announce winner & next game via voice
      const gTitle = getGameMeta(this.selectedGame).title
      const winVoice = pureSolo
        ? `${gTitle}!`
        : res.winner === 'P1'
          ? `${this.isSolo ? 'Player 1' : this.playerNameForLane('P1')} — ${gTitle}!`
          : res.winner === 'P2'
            ? `${this.isSolo ? 'CPU' : this.playerNameForLane('P2')} — ${gTitle}!`
            : `${gTitle}!`
      this.audio.speak(
        circuitDone
          ? t('voiceCircuitChampsSoon', { win: winVoice })
          : t('voiceCircuitNext', { win: winVoice, next: getGameMeta(this.circuit.games[Math.min(this.circuit.games.length - 1, this.circuit.index + 1)]).title }),
      )

      this.circuitAutoNextTimer = window.setInterval(() => {
        this.circuitAutoNextSec -= 1
        const cdEl = wrap.querySelector('[data-circuit-countdown]')
        if (this.circuitAutoNextSec <= 0) {
          advanceCircuitNow()
        } else if (cdEl) {
          cdEl.textContent = circuitDone
            ? `Showing Circuit Champions in ${this.circuitAutoNextSec} s…`
            : `Hands-free: loading ${nextGameTitle} in ${this.circuitAutoNextSec} s…`
        }
      }, 1000)
    }
    const advanceEndlessNow = () => {
      this.clearCircuitAutoNext()
      if (!this.endlessLoop) return
      this.selectedGame = this.popNextEndlessGame(this.selectedGame)
      this.renderTopStrip()
      this.enterIntro('ready')
    }
    wrap.querySelector('[data-act="next-endless"]')?.addEventListener('click', advanceEndlessNow)
    if (inEndless) {
      this.circuitAutoNextSec = 5
      this.circuitScreenEnteredMs = clock.now()
      this.circuitGestureHoldMs = 0
      this.circuitAdvanceFn = advanceEndlessNow

      const panelEl = wrap.querySelector('.panel')
      if (panelEl) {
        const handPill = document.createElement('div')
        handPill.style.cssText =
          'margin:10px auto 4px;max-width:460px;padding:8px 14px;border-radius:12px;background:rgba(16,185,129,0.12);border:1.5px solid rgba(16,185,129,0.55);text-align:center;'
        handPill.innerHTML = `
          <div style="font-size:13px;font-weight:800;color:#6ee7b7;margin-bottom:5px;">
            ${t('handsFreeContinue')}
          </div>
          <div style="height:6px;border-radius:4px;background:rgba(15,23,42,0.9);overflow:hidden;">
            <div data-circuit-hand-bar style="height:100%;width:0%;background:#10b981;transition:width 60ms linear;"></div>
          </div>
        `
        panelEl.insertBefore(handPill, panelEl.lastElementChild)
      }

      const gTitle = getGameMeta(this.selectedGame).title
      const winVoice = pureSolo
        ? `${gTitle}!`
        : res.winner === 'P1'
          ? `${this.isSolo ? 'Player 1' : this.playerNameForLane('P1')} — ${gTitle}!`
          : res.winner === 'P2'
            ? `${this.isSolo ? 'CPU' : this.playerNameForLane('P2')} — ${gTitle}!`
            : `${gTitle}!`
      this.audio.speak(t('voiceCircuitNext', { win: winVoice, next: nextEndlessTitle }))

      this.circuitAutoNextTimer = window.setInterval(() => {
        this.circuitAutoNextSec -= 1
        const cdEl = wrap.querySelector('[data-endless-countdown]')
        if (this.circuitAutoNextSec <= 0) {
          advanceEndlessNow()
        } else if (cdEl) {
          cdEl.textContent = isPt
            ? `Sem mãos: próximo jogo aleatório (${nextEndlessTitle}) em ${this.circuitAutoNextSec} s…`
            : `Hands-free: next random game (${nextEndlessTitle}) in ${this.circuitAutoNextSec} s…`
        }
      }, 1000)
    }
    wrap.querySelector('[data-act="change-game"]')?.addEventListener('click', () => {
      this.endlessLoop = false
      this.chooseFocusedSingle = false
      this.playMode = 'quick'
      this.go('choose')
    })
    wrap.querySelector('[data-act="solo-vs-cpu"]')?.addEventListener('click', () => {
      this.soloMode = 'cpu'
      this.enterReady()
    })
    wrap.querySelector('[data-act="online-rematch"]')?.addEventListener('click', () => {
      this.launchOnlineMatch()
    })
    wrap.querySelector('[data-act="online-lobby"]')?.addEventListener('click', () => {
      if (this.onlineRole === 'host') this.onlinePeer?.sendControl({ type: 'back-to-lobby' })
      this.go('online-lobby')
    })
    wrap.querySelector('[data-act="online-leave"]')?.addEventListener('click', () => this.leaveOnlineRoom())
    wrap.querySelector('[data-act="end"]')?.addEventListener('click', () => this.endSession())
    this.uiLayer.append(wrap)
    if (pureSolo && soloBest?.isNewBest) {
      this.stopConfetti = launchWinnerConfetti(this.root, 'both', this.settings.reducedMotion)
    } else if (!pureSolo && (res.winner === 'P1' || res.winner === 'P2' || res.winner === 'team-success')) {
      const target = res.winner === 'P1' ? 'left' : res.winner === 'P2' ? 'right' : 'both'
      this.stopConfetti = launchWinnerConfetti(this.root, target, this.settings.reducedMotion)
    }
  }

  private renderCircuitDone() {
    if (!this.circuit) {
      this.go('home')
      return
    }
    const p1Title = this.isOnline ? this.playerNameForLane('P1') : 'P1'
    const p2Title = this.isOnline ? this.playerNameForLane('P2') : 'P2'
    const champ = circuitChampion(this.circuit)
    const champName = champ === 'P1' ? p1Title : champ === 'P2' ? p2Title : ''
    const title = champ === 'joint' ? 'Joint Champions!' : `${champName} Wins the Circuit!`
    const wrap = document.createElement('div')
    wrap.className = 'screen'
    wrap.innerHTML = `
      <div class="container" style="max-width:800px;padding-top:28px;">
        <div class="panel" style="text-align:center;">
          <h1 class="display-title" style="margin:0 0 8px;font-size:42px;">${title}</h1>
          <p class="tabular" style="font-size:22px;font-weight:800;margin:0 0 16px;" data-testid="final-standings">
            Final Standings: ${p1Title} ${this.circuit.standings.P1} – ${this.circuit.standings.P2} ${p2Title}
          </p>
          <table class="circuit-table">
            <thead><tr><th>Game</th><th>Winner</th><th>Points</th></tr></thead>
            <tbody>
              ${this.circuit.entries
                .map((e) => {
                  const wLabel =
                    e.result.winner === 'P1'
                      ? p1Title
                      : e.result.winner === 'P2'
                        ? p2Title
                        : e.result.winner.toUpperCase()
                  return `<tr><td>${GAMES[e.gameId].title}</td><td>${wLabel}</td><td class="tabular">${e.points.P1}–${e.points.P2}</td></tr>`
                })
                .join('')}
            </tbody>
          </table>
          ${
            !this.isOnline
              ? `<div style="margin:14px auto 4px;max-width:460px;padding:10px 14px;border-radius:12px;background:rgba(52,211,153,0.12);border:1.5px solid rgba(52,211,153,0.55);text-align:center;">
                  <div style="font-size:14px;font-weight:800;color:#34d399;margin-bottom:6px;">
                    ${t('handsFreePlayAgain')}
                  </div>
                  <div style="height:7px;border-radius:4px;background:rgba(15,23,42,0.9);overflow:hidden;">
                    <div data-circuit-hand-bar style="height:100%;width:0%;background:#34d399;transition:width 60ms linear;"></div>
                  </div>
                </div>`
              : ''
          }
          <div class="row" style="justify-content:center;margin-top:16px;">
            ${
              this.isOnline
                ? `<button class="btn btn-primary" data-autofocus data-act="online-lobby">Back to Online Room</button>
                   <button class="btn btn-danger" data-act="online-leave">Leave Room</button>`
                : `<button class="btn btn-primary" data-autofocus data-act="new-circuit">Play Circuit Again</button>
                   <button class="btn" data-act="home">Home</button>
                   <button class="btn btn-danger" data-act="end">End Session</button>`
            }
          </div>
        </div>
      </div>
    `
    const restartCircuitNow = () => {
      const chosen = GAME_ORDER.filter((id) => this.circuitSelected.has(id))
      this.circuit = createCircuit(this.settings.difficulty, this.settings.lowImpact, this.circuitDurationMin, this.circuitShuffle, undefined, chosen.length ? chosen : GAME_ORDER)
      this.selectedGame = this.circuit.games[0]
      this.enterIntro(this.hasCalibrations ? 'ready' : 'auto')
    }
    wrap.querySelector('[data-act="new-circuit"]')?.addEventListener('click', restartCircuitNow)
    if (!this.isOnline) {
      this.circuitScreenEnteredMs = clock.now()
      this.circuitGestureHoldMs = 0
      this.circuitAdvanceFn = restartCircuitNow
      this.audio.speak(
        t('voiceCircuitDone', {
          title,
          p1: p1Title,
          s1: this.circuit.standings.P1,
          s2: this.circuit.standings.P2,
          p2: p2Title,
        }),
      )
    }
    wrap.querySelector('[data-act="home"]')?.addEventListener('click', () => this.go('home'))
    wrap.querySelector('[data-act="online-lobby"]')?.addEventListener('click', () => {
      if (this.onlineRole === 'host') this.onlinePeer?.sendControl({ type: 'back-to-lobby' })
      this.go('online-lobby')
    })
    wrap.querySelector('[data-act="online-leave"]')?.addEventListener('click', () => this.leaveOnlineRoom())
    wrap.querySelector('[data-act="end"]')?.addEventListener('click', () => this.endSession())
    this.uiLayer.append(wrap)
    this.stopConfetti = launchWinnerConfetti(this.root, 'both', this.settings.reducedMotion)
  }

  private renderHowToPlay() {
    const wrap = document.createElement('div')
    wrap.className = 'screen'
    wrap.innerHTML = `
      <div class="container" style="max-width:860px;padding-top:28px;">
        <div class="row-between" style="margin-bottom:16px;">
          <h1 class="display-title" style="margin:0;">How to Play</h1>
          <button class="btn btn-primary" data-autofocus data-act="back">Back</button>
        </div>
        <div class="panel">
          <h3>Setup & Safety</h3>
          <p>${UI.safetyNotice}</p>
          <p style="color:var(--muted);">${UI.privacyNotice}</p>
        </div>
        <div class="panel">
          <h3>The Six Games</h3>
          ${GAME_ORDER.map(
            (id) =>
              `<p><strong>${GAMES[id].key} · ${GAMES[id].title}:</strong> ${GAMES[id].instruction} <em>(${GAMES[id].finish}. Low Impact: ${GAMES[id].lowImpactNote})</em></p>`,
          ).join('')}
        </div>
      </div>
    `
    wrap.querySelector('[data-act="back"]')?.addEventListener('click', () => this.go(this.prevScreen || 'home'))
    wrap.querySelectorAll<HTMLElement>('[data-set-lang]').forEach((b) =>
      b.addEventListener('click', () => {
        this.settingsStore.update({ language: b.dataset.setLang as Language })
      }),
    )
    wrap.querySelectorAll<HTMLElement>('[data-set-profile]').forEach((b) =>
      b.addEventListener('click', () => {
        void this.applyCameraProfile(b.dataset.setProfile as CameraProfile)
      }),
    )
    this.uiLayer.append(wrap)
  }

  private renderSettings() {
    const s = this.settings
    const wrap = document.createElement('div')
    wrap.className = 'screen'
    wrap.innerHTML = `
      <div class="container" style="max-width:760px;padding-top:28px;">
        <div class="row-between" style="margin-bottom:16px;">
          <h1 class="display-title" style="margin:0;">${t('settings')}</h1>
          <button class="btn btn-primary" data-autofocus data-act="back">${t('done')}</button>
        </div>
        <div class="panel">
          <div style="margin-bottom:14px;">
            <div style="font-size:12px;font-weight:800;letter-spacing:0.06em;color:var(--muted);text-transform:uppercase;margin-bottom:8px;">
              ${t('languageLabel')}
            </div>
            <div class="seg-group" style="display:flex;gap:6px;">
              <button class="seg-btn" data-set-lang="en" aria-pressed="${s.language === 'en'}">🇬🇧 English</button>
              <button class="seg-btn" data-set-lang="pt" aria-pressed="${s.language === 'pt'}">🇵🇹 Português</button>
            </div>
          </div>
          <div style="margin-bottom:14px;">
            <div style="font-size:12px;font-weight:800;letter-spacing:0.06em;color:var(--muted);text-transform:uppercase;margin-bottom:8px;">
              ${t('cameraProfileLabel')}
            </div>
            <div class="seg-group" style="display:flex;flex-wrap:wrap;gap:6px;">
              ${CAMERA_PROFILES.map(
                (p) =>
                  `<button class="seg-btn" data-set-profile="${p.id}" aria-pressed="${p.id === s.cameraProfile}">${
                    p.id === 'small-room' ? t('profileSmallRoom') : p.id === 'full-room' ? t('profileFullRoom') : t('profileFastDevice')
                  }</button>`,
              ).join('')}
            </div>
          </div>
          <div class="row-between" style="margin-bottom:12px;">
            <label class="toggle-label"><input type="checkbox" data-set="tallFrame" ${s.tallFrame ? 'checked' : ''} /> ${t('tallView')}</label>
            <label class="toggle-label"><input type="checkbox" data-set="lowImpact" ${s.lowImpact ? 'checked' : ''} /> ${t('lowImpact')}</label>
          </div>
          <div class="row-between" style="margin-bottom:12px;">
            <label class="toggle-label"><input type="checkbox" data-set="reducedMotion" ${s.reducedMotion ? 'checked' : ''} /> ${t('reducedMotion')}</label>
            <label class="toggle-label"><input type="checkbox" data-set="highContrast" ${s.highContrast ? 'checked' : ''} /> ${t('highContrast')}</label>
          </div>
          <div class="row-between" style="margin-bottom:12px;">
            <label class="toggle-label"><input type="checkbox" data-set="muted" ${s.muted ? 'checked' : ''} /> ${t('muteAll')}</label>
            <label class="toggle-label"><input type="checkbox" data-set="practiceBeforeGame" ${s.practiceBeforeGame ? 'checked' : ''} /> ${t('warmUpPracticeShort')}</label>
          </div>
          <div style="margin-bottom:12px;">
            <label style="display:block;margin-bottom:4px;">${t('musicVolume')}: <span class="tabular">${Math.round(s.musicVolume * 100)}%</span></label>
            <input type="range" min="0" max="1" step="0.05" value="${s.musicVolume}" data-range="musicVolume" style="width:100%;" />
          </div>
          <div style="margin-bottom:12px;">
            <label style="display:block;margin-bottom:4px;">${t('effectsVolume')}: <span class="tabular">${Math.round(s.sfxVolume * 100)}%</span></label>
            <input type="range" min="0" max="1" step="0.05" value="${s.sfxVolume}" data-range="sfxVolume" style="width:100%;" />
          </div>
          <div style="margin-bottom:12px;">
            <label style="display:block;margin-bottom:4px;">Rhythm Timing Offset: <span class="tabular">${s.timingOffsetMs} ms</span></label>
            <input type="range" min="-200" max="200" step="5" value="${s.timingOffsetMs}" data-range="timingOffsetMs" style="width:100%;" />
          </div>
          <div class="row-between" style="margin-bottom:12px;">
            <label>Pose Model
              <select data-select="modelVariant">
                <option value="full" ${s.modelVariant === 'full' ? 'selected' : ''}>Full (higher accuracy)</option>
                <option value="lite" ${s.modelVariant === 'lite' ? 'selected' : ''}>Lite (faster on mobile)</option>
              </select>
            </label>
            <label>Tracking Mode
              <select data-select="providerMode">
                <option value="full-frame" ${s.providerMode === 'full-frame' ? 'selected' : ''}>Full-Frame (2 poses)</option>
                <option value="split-crop" ${s.providerMode === 'split-crop' ? 'selected' : ''}>Split-Crop (two halves)</option>
              </select>
            </label>
          </div>
          <div class="row-between">
            <label class="toggle-label"><input type="checkbox" data-set="diagnostics" ${s.diagnostics ? 'checked' : ''} /> Developer Diagnostics Overlay</label>
            <div class="row" style="gap:8px;flex-wrap:wrap;"><a class="btn" href="./telemetry" style="border-color:var(--p2);color:var(--p2);">📊 Telemetry</a><button class="btn btn-danger" data-act="reset-settings">Reset Settings</button></div>
          </div>
        </div>
      </div>
    `
    wrap.querySelector('[data-act="back"]')?.addEventListener('click', () => this.go(this.prevScreen || 'home'))
    wrap.querySelectorAll<HTMLElement>('[data-set-lang]').forEach((b) =>
      b.addEventListener('click', () => {
        const lang = b.dataset.setLang as Language
        this.settingsStore.update({ language: lang })
        this.appTelemetry.recordChoice('language_change', lang)
      }),
    )
    wrap.querySelectorAll<HTMLElement>('[data-set-profile]').forEach((b) =>
      b.addEventListener('click', () => {
        void this.applyCameraProfile(b.dataset.setProfile as CameraProfile)
      }),
    )
    wrap.querySelectorAll<HTMLInputElement>('[data-set]').forEach((el) =>
      el.addEventListener('change', () => {
        const key = el.dataset.set!
        this.settingsStore.update({ [key]: el.checked } as Partial<Settings>)
        if (key === 'tallFrame' && this.camera.isActive) {
          void this.startLiveCamera(this.camera.deviceId ?? undefined)
        }
      }),
    )
    wrap.querySelectorAll<HTMLInputElement>('[data-range]').forEach((el) =>
      el.addEventListener('input', () => {
        this.settingsStore.update({ [el.dataset.range!]: Number(el.value) } as Partial<Settings>)
        this.renderUI()
      }),
    )
    wrap.querySelectorAll<HTMLSelectElement>('[data-select]').forEach((el) =>
      el.addEventListener('change', () => {
        const key = el.dataset.select as 'modelVariant' | 'providerMode'
        this.settingsStore.update({ [key]: el.value } as Partial<Settings>)
        // Recalibrate on provider change (PRD §3.1)
        this.calibrations = {}
        if (this.camera.isActive) void this.ensureLiveProvider()
      }),
    )
    wrap.querySelector('[data-act="reset-settings"]')?.addEventListener('click', () => {
      this.settingsStore.reset()
      this.renderUI()
    })
    this.uiLayer.append(wrap)
  }

  // ---- Dev/E2E hook (stripped from production & https builds via __TEST_MODE_ALLOWED__) ----

  private installDevHook() {
    const api = {
      enableSynthetic: () => this.enableSyntheticTestMode(),
      autoCalibrate: () => this.autoCalibrateSynthetic(),
      setAction: (lane: Lane, action: SyntheticAction) => this.synthetic?.setAction(lane, action),
      setReverseOrder: (rev: boolean) => {
        if (this.synthetic) this.synthetic.reverseOrder = rev
      },
      setThrottleMs: (ms: number) => {
        if (this.synthetic) this.synthetic.throttleMs = ms
      },
      setTimeScale: (s: number) => clock.setScale(s),
      getState: () => ({
        screen: this.screen,
        selectedGame: this.selectedGame,
        playMode: this.playMode,
        cameraActive: this.camera.isActive,
        isTestMode: Boolean(this.synthetic),
        enginePhase: this.engine?.phase ?? null,
        pauseReason: this.engine?.pauseReason ?? null,
        matchTimeMs: this.engine?.timeMs ?? 0,
        lastResult: this.lastResult,
        circuitStandings: this.circuit?.standings ?? null,
      }),
      /** Fast-forward match finish for E2E circuit verification using real game tick loop. */
      fastStepMatch: (ms: number) => {
        if (!this.engine) return
        const steps = Math.ceil(ms / 16)
        for (let i = 0; i < steps && this.engine.phase === 'playing'; i++) {
          const now = clock.now() + i * 16
          if (this.synthetic) {
            const raw = this.synthetic.process(null, now)
            if (raw) {
              const dp = raw.poses.map((p) => toDisplayPose(p, raw.width, raw.height))
              const { tracks } = this.laneTracker.update(dp, raw.captureMs, raw.width, raw.height)
              const p1 = this.filters.P1.update(tracks.P1, raw.captureMs)
              const p2 = this.filters.P2.update(tracks.P2, raw.captureMs)
              this.engine.pushSample(raw.captureMs, { frameW: raw.width, frameH: raw.height, players: { P1: p1, P2: p2 } })
            }
          }
          this.engine.stepWall(16, true, { onEvent: (ev) => this.handleGameEvent(ev) })
        }
        if (this.engine.phase === 'finished' && this.engine.result) {
          this.lastResult = this.engine.result
          if (this.playMode === 'circuit' && this.circuit) {
            this.circuit = commitCircuitMatch(this.circuit, this.currentMatchId, this.selectedGame, this.engine.result)
          }
          this.go('result')
        }
      },
    }
    ;(window as unknown as { __motionPartyTest?: typeof api }).__motionPartyTest = api
  }

  /** Expose SimulatorHost methods for the dedicated `/simulator` studio (never mounted on `/`). */
  getSynthetic() {
    return this.synthetic
  }

  enterSimulatedMatch(opts: {
    gameId: GameId
    players: PlayerCount
    soloMode: SoloMode
    difficulty: Difficulty
    lowImpact: boolean
    cameraProfile: CameraProfile
  }) {
    this.playMode = 'quick'
    this.circuit = null
    this.playerCount = opts.players
    this.soloMode = opts.soloMode
    this.selectedGame = opts.gameId
    this.settingsStore.update({
      difficulty: opts.difficulty,
      lowImpact: opts.lowImpact,
      ...profileToSettingsPatch(opts.cameraProfile),
    })
    const startNow = () => {
      this.autoCalibrateSynthetic()
      this.enterIntro('ready')
    }
    if (!this.synthetic) {
      void this.enableSyntheticTestMode().then(startNow)
    } else {
      startNow()
    }
  }

  enterSimulatedCircuit(opts: {
    players: PlayerCount
    soloMode: SoloMode
    difficulty: Difficulty
    lowImpact: boolean
    cameraProfile: CameraProfile
  }) {
    this.playMode = 'circuit'
    this.playerCount = opts.players
    this.soloMode = opts.soloMode
    this.settingsStore.update({
      difficulty: opts.difficulty,
      lowImpact: opts.lowImpact,
      ...profileToSettingsPatch(opts.cameraProfile),
    })
    const sampleGames: GameId[] = ['laser-dodge', 'punch-lines', 'pose-memory']
    this.circuit = createCircuit(opts.difficulty, opts.lowImpact, 2, false, undefined, sampleGames)
    this.selectedGame = this.circuit.games[0]
    const startNow = () => {
      this.autoCalibrateSynthetic()
      this.enterIntro('ready')
    }
    if (!this.synthetic) {
      void this.enableSyntheticTestMode().then(startNow)
    } else {
      startNow()
    }
  }

  enterSimulatedCalibration(opts: {
    players: PlayerCount
    soloMode: SoloMode
    cameraProfile: CameraProfile
  }) {
    this.playMode = 'quick'
    this.circuit = null
    this.playerCount = opts.players
    this.soloMode = opts.soloMode
    this.settingsStore.update(profileToSettingsPatch(opts.cameraProfile))
    const startNow = () => {
      if (this.synthetic) {
        this.synthetic.centerSolo = this.isPureSolo
        this.synthetic.setAction('P1', 'relaxed')
        this.synthetic.setAction('P2', 'relaxed')
      }
      this.startCalibration(true)
    }
    if (!this.synthetic) {
      void this.enableSyntheticTestMode().then(startNow)
    } else {
      startNow()
    }
  }

  enterSimulatedTournament(opts: {
    difficulty: Difficulty
    lowImpact: boolean
    cameraProfile: CameraProfile
  }) {
    this.playMode = 'tournament'
    this.playerCount = 2
    this.calibratedByName.clear()
    this.tournamentNames = ['Alex', 'Sam', 'Jordan', 'Taylor']
    this.tournamentGamesPerMatch = 3
    this.tournamentPerGameSec = 30
    this.settingsStore.update({
      difficulty: opts.difficulty,
      lowImpact: opts.lowImpact,
      ...profileToSettingsPatch(opts.cameraProfile),
    })
    const chosen = GAME_ORDER.filter((id) => this.circuitSelected.has(id))
    this.tournament = createTournament(
      this.tournamentNames,
      3,
      opts.difficulty,
      opts.lowImpact,
      undefined,
      { selectedGames: chosen.length ? chosen : GAME_ORDER, perGameMs: 30_000, shuffleGames: true },
    )
    const startNow = () => {
      this.autoCalibrateSynthetic()
      this.go('tournament-bracket')
    }
    if (!this.synthetic) {
      void this.enableSyntheticTestMode().then(startNow)
    } else {
      startNow()
    }
  }

  openSimulatedOnlineLobby() {
    const openNow = () => {
      this.playMode = 'quick'
      this.playerCount = 2
      this.go('online-lobby')
    }
    if (!this.synthetic) {
      void this.enableSyntheticTestMode().then(openNow)
    } else {
      openNow()
    }
  }

  fastFinishSimulatedMatch() {
    if (!this.engine || this.screen !== 'play') return
    if (this.engine.phase === 'paused') this.resumeMatch()
    const maxSteps = Math.ceil(95_000 / 16)
    for (let i = 0; i < maxSteps && this.engine.phase !== 'finished'; i++) {
      const now = clock.now() + i * 16
      if (this.synthetic) {
        const raw = this.synthetic.process(null, now)
        if (raw) {
          const dp = raw.poses.map((p) => toDisplayPose(p, raw.width, raw.height))
          const { tracks } = this.laneTracker.update(dp, raw.captureMs, raw.width, raw.height, this.isSolo)
          const p1 = this.filters.P1.update(tracks.P1, raw.captureMs)
          const p2 = this.isPureSolo
            ? null
            : this.isSolo
              ? this.cpuPartner.sample(this.selectedGame, this.engine.state, raw.captureMs, this.effectiveDifficulty)
              : this.filters.P2.update(tracks.P2, raw.captureMs)
          this.engine.pushSample(raw.captureMs, { frameW: raw.width, frameH: raw.height, players: { P1: p1, P2: p2 } })
        }
      }
      this.engine.stepWall(16, true, { onEvent: (ev) => this.handleGameEvent(ev) })
    }
    if (this.engine.phase === 'finished' && this.engine.result) {
      this.lastResult = this.engine.result
      if (this.isPureSolo && this.lastSoloRecordedMatchId !== this.currentMatchId) {
        this.lastSoloRecordedMatchId = this.currentMatchId
        this.lastSoloBest = this.highScores.record(this.selectedGame, this.engine.result.scores.P1)
      } else if (!this.isPureSolo) {
        this.lastSoloBest = null
      }
      if (this.playMode === 'circuit' && this.circuit) {
        this.circuit = commitCircuitMatch(this.circuit, this.currentMatchId, this.selectedGame, this.engine.result)
      }
      if (this.playMode === 'tournament' && this.tournament) {
        this.lastTournamentMatchId = this.tournament.activeMatchId
        this.tournament = recordTournamentGame(this.tournament, this.engine.result)
      }
      this.go('result')
    }
  }

  triggerStartIfReady() {
    if (this.screen === 'ready') this.manualStartReady()
  }

  getSimSnapshot() {
    const activeCalLane = this.calQueue[0] ?? 'P1'
    return {
      screen: this.screen,
      playMode: this.playMode,
      selectedGame: this.selectedGame,
      playerCount: this.playerCount,
      soloMode: this.soloMode,
      enginePhase: this.engine?.phase ?? null,
      matchTimeMs: this.engine?.timeMs ?? 0,
      gameState: this.engine?.state ?? null,
      calibrations: this.calibrations,
      calStage: this.calStage,
      calLane: activeCalLane,
      calPhase: this.calibrators[activeCalLane].phase,
      bestScore: this.highScores.get(this.selectedGame),
    }
  }

  // ---- Online Mode (PeerJS P2P Pose-Only — no login, numeric-only room codes) ----

  private ensureOnlinePeer(): OnlinePeerSession {
    if (!this.onlinePeer) {
      this.onlinePeer = new OnlinePeerSession({
        onStateChange: (st, msg) => {
          this.onlineState = st
          this.onlineStatusMsg = msg ?? ''
          if (st === 'connected') {
            // Exchange nickname and any existing local calibration immediately
            const nick = this.onlineNickname || this.onlinePlaceholderName
            this.onlinePeer?.sendControl({ type: 'hello', nickname: nick, role: this.onlineRole })
            const myCal = this.calibrations[this.onlineLocalLane]
            if (myCal) {
              this.onlinePeer?.sendControl({ type: 'cal', cal: serializeCalibration(myCal) })
            }
            if (this.onlineRole === 'host') {
              this.sendOnlineModePreview()
            }
          }
          if (st === 'waiting' || st === 'error') {
            this.onlineRemoteTrack = null
            delete this.calibrations[this.onlineRemoteLane]
          }
          if (this.screen === 'online-lobby') this.renderUI()
        },
        onControl: (msg) => this.handleOnlineControl(msg),
        onPosePacket: (bytes) => {
          const decoded = decodeTrackPacket(bytes, this.onlineRemoteLane, this.frameW, this.frameH)
          if (decoded) {
            this.onlineRemoteTrack = decoded
            this.onlineRemoteTrackAtMs = clock.now()
          }
        },
        onMetrics: (m) => {
          this.onlineMetrics = m
          if (this.screen === 'online-lobby') {
            const el = this.uiLayer.querySelector<HTMLElement>('[data-online-metrics]')
            if (el) {
              const ping = m.rttMs !== null ? `${m.rttMs} ms` : '…'
              el.textContent = `⚡ POSE ONLY · ${m.kbPerSec.toFixed(1)} KB/s · ${ping}`
            }
          }
        },
      })
    }
    return this.onlinePeer
  }

  private commitNickname(raw: string): string {
    const resolved = resolveNickname(raw)
    this.onlineNickname = resolved
    try {
      window.localStorage.setItem('mp_online_nickname', resolved)
    } catch {
      /* ignore */
    }
    return resolved
  }

  private createOnlineRoom(rawNickname: string) {
    this.commitNickname(rawNickname)
    this.onlineActive = true
    this.onlineRole = 'host'
    this.onlineRemoteName = ''
    this.onlineRemoteTrack = null
    this.onlineCopied = false
    this.calibrations = {}
    const peer = this.ensureOnlinePeer()
    peer.createRoom()
    this.renderUI()
  }

  private joinOnlineRoom(rawNickname: string, rawCode: string) {
    this.commitNickname(rawNickname)
    const code = normalizeRoomCode(rawCode)
    if (!code) {
      this.onlineState = 'error'
      this.onlineStatusMsg = 'Enter a 6-digit room number (digits only, e.g. 482915).'
      this.renderUI()
      return
    }
    this.onlineRoomInput = code
    this.onlineActive = true
    this.onlineRole = 'guest'
    this.onlineRemoteName = ''
    this.onlineRemoteTrack = null
    this.calibrations = {}
    const peer = this.ensureOnlinePeer()
    peer.joinRoom(code)
    this.renderUI()
  }

  private leaveOnlineRoom() {
    this.onlinePeer?.close()
    this.onlinePeer = null
    this.onlineActive = false
    this.onlineState = 'idle'
    this.onlineStatusMsg = ''
    this.onlineRemoteName = ''
    this.onlineRemoteTrack = null
    this.onlineMetrics = { rttMs: null, kbPerSec: 0 }
    this.calibrations = {}
    this.engine = null
    this.audio.stopMusic()
    this.go('home')
  }

  private handleOnlineControl(msg: OnlineControlMessage) {
    switch (msg.type) {
      case 'hello':
        this.onlineRemoteName = msg.nickname
        if (this.screen === 'online-lobby') this.renderUI()
        break
      case 'cal':
        this.calibrations[this.onlineRemoteLane] = deserializeCalibration(
          msg.cal,
          this.onlineRemoteLane,
          this.frameW,
          this.frameH,
        )
        if (this.screen === 'online-lobby') this.renderUI()
        break
      case 'mode-preview':
        this.onlineRoomMode = msg.mode
        this.onlineModeSummary = msg.summary
        if (this.screen === 'online-lobby') this.renderUI()
        break
      case 'start-match':
        this.selectedGame = msg.gameId
        this.rhythmMode = msg.rhythmMode
        if (msg.circuit) {
          this.playMode = 'circuit'
          if (!this.circuit || msg.circuit.index === 0) {
            this.circuit = {
              active: true,
              lockedDifficulty: msg.difficulty,
              lockedLowImpact: msg.lowImpact,
              totalDurationMin: msg.circuit.totalDurationMin,
              perGameMs: msg.circuit.perGameMs,
              index: msg.circuit.index,
              games: [...msg.circuit.games],
              entries: [],
              committedIds: new Set(),
              standings: { ...msg.circuit.standings },
            }
          } else {
            this.circuit = {
              ...this.circuit,
              index: msg.circuit.index,
              standings: { ...msg.circuit.standings },
            }
          }
        } else {
          this.playMode = 'quick'
          this.circuit = null
        }
        this.startMatch(false, {
          seed: msg.seed,
          matchId: msg.matchId,
          difficulty: msg.difficulty,
          lowImpact: msg.lowImpact,
          rhythmMode: msg.rhythmMode,
          timeLimitMs: msg.timeLimitMs,
        })
        break
      case 'result':
        if (this.onlineRole === 'guest') {
          this.lastResult = msg.result
          if (this.playMode === 'circuit' && this.circuit) {
            this.circuit = commitCircuitMatch(this.circuit, this.currentMatchId, this.selectedGame, msg.result)
            if (msg.standings) this.circuit = { ...this.circuit, standings: { ...msg.standings } }
          }
          if (this.screen === 'play') {
            this.startArenaCelebration(msg.result, clock.now())
          } else {
            this.audio.stopMusic()
            this.go('result')
          }
        }
        break
      case 'circuit-done':
        if (this.onlineRole === 'guest' && this.circuit) {
          this.circuit = { ...this.circuit, standings: { ...msg.standings } }
          this.audio.stopMusic()
          this.go('circuit-done')
        }
        break
      case 'back-to-lobby':
        this.engine = null
        this.audio.stopMusic()
        this.go('online-lobby')
        break
      case 'pause':
        if (this.engine) {
          if (msg.paused) this.pauseMatch('manual', 'Opponent paused the match.')
          else this.resumeMatch()
        }
        break
    }
  }

  private calibrateForOnline() {
    if (!this.camera.isActive && !this.synthetic) {
      this.go('setup')
      return
    }
    this.startCalibration(true)
  }

  private sendOnlineModePreview() {
    if (!this.isOnline || this.onlineRole !== 'host' || !this.onlinePeer?.isConnected()) return
    const chosenCount = Math.max(1, this.circuitSelected.size)
    const perGameSec = Math.round((this.circuitDurationMin * 60) / chosenCount)
    const summary =
      this.onlineRoomMode === 'circuit'
        ? `Party Circuit · ${chosenCount} games · ${this.circuitDurationMin} min (${perGameSec}s/game)`
        : `Single Game · ${GAMES[this.selectedGame].title}`
    this.onlinePeer.sendControl({ type: 'mode-preview', mode: this.onlineRoomMode, summary })
  }

  private launchOnlineCircuitGame() {
    if (!this.isOnline || this.onlineRole !== 'host' || !this.circuit) return
    if (!this.onlinePeer?.isConnected()) return
    if (!this.calibrations.P1 || !this.calibrations.P2) return
    const gameId = this.circuit.games[this.circuit.index]
    this.selectedGame = gameId
    const seed = newSeed()
    const matchId = nextMatchId(gameId)
    const difficulty = this.circuit.lockedDifficulty
    const lowImpact = this.circuit.lockedLowImpact
    const rhythmMode: RhythmMode = 'versus'
    const timeLimitMs = this.circuit.perGameMs
    this.onlinePeer.sendControl({
      type: 'start-match',
      gameId,
      seed,
      difficulty,
      lowImpact,
      rhythmMode,
      timeLimitMs,
      matchId,
      circuit: {
        games: [...this.circuit.games],
        index: this.circuit.index,
        totalDurationMin: this.circuit.totalDurationMin,
        perGameMs: this.circuit.perGameMs,
        standings: { ...this.circuit.standings },
      },
    })
    this.startMatch(false, { seed, matchId, difficulty, lowImpact, rhythmMode, timeLimitMs })
  }

  private launchOnlineMatch() {
    if (!this.isOnline || this.onlineRole !== 'host') return
    if (!this.onlinePeer?.isConnected()) return
    if (!this.calibrations.P1 || !this.calibrations.P2) return
    if (this.onlineRoomMode === 'circuit') {
      const chosen = GAME_ORDER.filter((id) => this.circuitSelected.has(id))
      if (chosen.length === 0) return
      const minMins = minCircuitMinutes(chosen.length)
      if (this.circuitDurationMin < minMins) return
      this.playMode = 'circuit'
      this.circuit = createCircuit(
        this.settings.difficulty,
        this.settings.lowImpact,
        this.circuitDurationMin,
        this.circuitShuffle,
        undefined,
        chosen,
      )
      this.launchOnlineCircuitGame()
      return
    }
    this.playMode = 'quick'
    this.circuit = null
    const seed = newSeed()
    const matchId = nextMatchId(this.selectedGame)
    const difficulty = this.settings.difficulty
    const lowImpact = this.settings.lowImpact
    const rhythmMode = this.rhythmMode
    this.onlinePeer.sendControl({
      type: 'start-match',
      gameId: this.selectedGame,
      seed,
      difficulty,
      lowImpact,
      rhythmMode,
      matchId,
    })
    this.startMatch(this.copycatSwapStarter, { seed, matchId, difficulty, lowImpact, rhythmMode })
  }

  private renderOnlineLobby() {
    const wrap = document.createElement('div')
    wrap.className = 'screen'
    const inRoom = this.onlineActive && (this.onlineState === 'creating' || this.onlineState === 'waiting' || this.onlineState === 'joining' || this.onlineState === 'connected')
    const connected = this.onlineState === 'connected'
    const code = this.onlinePeer?.roomCode ?? ''
    const myLane = this.onlineLocalLane
    const remoteLane = this.onlineRemoteLane
    const myCalDone = Boolean(this.calibrations[myLane])
    const remoteCalDone = Boolean(this.calibrations[remoteLane])
    const myName = this.onlineNickname || this.onlinePlaceholderName
    const remoteName = this.onlineRemoteName || (remoteLane === 'P1' ? 'Host' : 'Player 2')
    const pingStr = this.onlineMetrics.rttMs !== null ? `${this.onlineMetrics.rttMs} ms` : '…'

    // Circuit fit validation (30 s min per game)
    const selectedCount = this.circuitSelected.size
    const maxGamesForDur = Math.floor((this.circuitDurationMin * 60) / CIRCUIT_MIN_PER_GAME_S)
    const tooManyForDur = this.onlineRoomMode === 'circuit' && selectedCount > maxGamesForDur
    const removeNeeded = Math.max(0, selectedCount - maxGamesForDur)
    const circuitValid = this.onlineRoomMode !== 'circuit' || (selectedCount > 0 && !tooManyForDur)
    const perGameSec = selectedCount > 0 ? Math.round((this.circuitDurationMin * 60) / selectedCount) : 0
    const canStart = this.onlineRole === 'host' && connected && myCalDone && remoteCalDone && circuitValid
    const durOptions = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15]

    wrap.innerHTML = `
      <div class="container" style="max-width:900px;padding-top:20px;">
        <div class="row-between" style="margin-bottom:14px;">
          <div>
            <h1 class="display-title" style="margin:0;font-size:32px;">🌐 Play Online <span class="pill" style="font-size:12px;vertical-align:middle;">POSE ONLY · ULTRA LOW DATA</span></h1>
            <p style="margin:4px 0 0;color:var(--muted);font-size:14px;">No login needed. Only compact movement joints (~1.5 KB/s) are sent peer-to-peer—never your webcam video.</p>
          </div>
          <button class="btn" data-act="back-home">${inRoom ? 'Leave Room' : '← Home'}</button>
        </div>

        ${
          !inRoom
            ? `
          <div class="panel" style="margin-bottom:16px;">
            <label style="display:block;font-weight:800;margin-bottom:6px;" for="mp-nickname">Your Nickname (optional)</label>
            <div class="row">
              <input id="mp-nickname" class="text-input" type="text" maxlength="18"
                value="${this.onlineNickname.replace(/"/g, '&quot;')}"
                placeholder="Leave blank for ${this.onlinePlaceholderName}"
                style="flex:1;min-width:200px;padding:10px 14px;border-radius:10px;border:1.5px solid rgba(148,163,184,0.35);background:#0b1222;color:#f8fafc;font-size:16px;font-weight:700;" />
              <button class="btn" type="button" data-act="reroll-nick">🎲 Random</button>
            </div>
          </div>

          ${
            this.onlineState === 'error' && this.onlineStatusMsg
              ? `<div class="panel" role="alert" style="border-color:var(--danger);background:rgba(255,51,85,0.12);margin-bottom:16px;">
                  <strong>${this.onlineStatusMsg}</strong>
                </div>`
              : ''
          }

          <div class="name-cards" style="margin:0;">
            <div class="panel" style="border-color:var(--p1);text-align:center;">
              <h2 class="display-title" style="margin:0 0 6px;color:var(--p1);">Host a Room</h2>
              <p style="color:var(--muted);font-size:14px;margin:0 0 12px;">Pick Single Game or Party Circuit, then share your 6-digit room number.</p>
              <div class="seg-group" role="group" aria-label="Online room mode" style="justify-content:center;margin-bottom:14px;">
                <button class="seg-btn" type="button" data-online-mode="quick" aria-pressed="${this.onlineRoomMode === 'quick'}">Single Game</button>
                <button class="seg-btn" type="button" data-online-mode="circuit" aria-pressed="${this.onlineRoomMode === 'circuit'}">Party Circuit</button>
              </div>
              <button class="btn btn-primary" data-autofocus data-act="create-room" style="width:100%;">
                Create ${this.onlineRoomMode === 'circuit' ? 'Circuit' : 'Single Game'} Room
              </button>
            </div>

            <div class="panel" style="border-color:var(--p2);text-align:center;">
              <h2 class="display-title" style="margin:0 0 6px;color:var(--p2);">Join a Room</h2>
              <p style="color:var(--muted);font-size:14px;margin:0 0 16px;">Enter the 6-digit number from the host.</p>
              <div class="row" style="justify-content:center;">
                <input id="mp-room-code" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="7"
                  value="${this.onlineRoomInput}"
                  placeholder="482915"
                  aria-label="6-digit room number"
                  style="width:165px;text-align:center;letter-spacing:0.18em;padding:10px 12px;border-radius:10px;border:1.5px solid var(--p2);background:#0b1222;color:#f8fafc;font-size:20px;font-weight:900;" />
                <button class="btn btn-accent" data-act="join-room">Join</button>
              </div>
            </div>
          </div>
        `
            : `
          <div class="panel" style="border-color:var(--gold);margin-bottom:14px;">
            <div class="row-between" style="flex-wrap:wrap;gap:12px;">
              <div>
                <div style="font-size:12px;font-weight:800;color:var(--muted);letter-spacing:0.08em;">ROOM NUMBER</div>
                <div class="display-title" data-testid="online-room-code" style="font-size:34px;color:var(--gold);letter-spacing:0.14em;">${formatRoomCode(code)}</div>
              </div>
              <div class="row">
                <span class="pill" data-online-metrics style="border-color:var(--p1);">${
                  connected ? `⚡ POSE ONLY · ${this.onlineMetrics.kbPerSec.toFixed(1)} KB/s · ${pingStr}` : this.onlineStatusMsg || 'Connecting…'
                }</span>
                <button class="btn" data-act="copy-link">${this.onlineCopied ? '✓ Link Copied!' : '📋 Copy Invite Link'}</button>
              </div>
            </div>
          </div>

          <div class="name-cards" style="margin:0 0 14px;">
            <div class="name-card ${myLane === 'P1' ? 'p1' : 'p2'}">
              <div style="font-size:12px;font-weight:900;color:${myLane === 'P1' ? 'var(--p1)' : 'var(--p2)'};">${myLane} · YOU (${this.onlineRole.toUpperCase()})</div>
              <div class="display-title" style="font-size:24px;margin:4px 0;">${myName}</div>
              <div style="font-size:13px;color:${myCalDone ? '#34d399' : 'var(--gold)'};font-weight:800;margin-bottom:10px;">
                ${myCalDone ? '✓ Camera Calibrated & Ready' : '⚠ Calibration needed before match'}
              </div>
              <button class="btn ${myCalDone ? '' : 'btn-primary'}" data-act="online-cal">${myCalDone ? 'Recalibrate Camera' : 'Calibrate My Camera'}</button>
            </div>

            <div class="name-card ${remoteLane === 'P1' ? 'p1' : 'p2'}">
              <div style="font-size:12px;font-weight:900;color:${remoteLane === 'P1' ? 'var(--p1)' : 'var(--p2)'};">${remoteLane} · OPPONENT (${this.onlineRole === 'host' ? 'GUEST' : 'HOST'})</div>
              <div class="display-title" style="font-size:24px;margin:4px 0;">${connected ? remoteName : 'Waiting to join…'}</div>
              <div style="font-size:13px;color:${!connected ? 'var(--muted)' : remoteCalDone ? '#34d399' : 'var(--gold)'};font-weight:800;">
                ${!connected ? `Share room number ${formatRoomCode(code)}` : remoteCalDone ? '✓ Calibrated & Ready (Neon Avatar)' : '⏳ Opponent is calibrating…'}
              </div>
            </div>
          </div>

          <div class="panel">
            ${
              this.onlineRole === 'host'
                ? `<div class="row-between" style="flex-wrap:wrap;gap:10px;margin-bottom:12px;">
                    <div class="seg-group" role="group" aria-label="Online room mode">
                      <button class="seg-btn" type="button" data-online-mode="quick" aria-pressed="${this.onlineRoomMode === 'quick'}">Single Game</button>
                      <button class="seg-btn" type="button" data-online-mode="circuit" aria-pressed="${this.onlineRoomMode === 'circuit'}">Party Circuit</button>
                    </div>
                    <label style="font-weight:800;">Difficulty
                      <select data-act="online-diff" style="margin-left:6px;padding:7px 10px;border-radius:8px;background:#0b1222;color:#f8fafc;border:1.5px solid rgba(148,163,184,0.35);font-weight:700;">
                        ${DIFFICULTIES.map((d) => `<option value="${d}" ${d === this.settings.difficulty ? 'selected' : ''}>${d[0].toUpperCase() + d.slice(1)}</option>`).join('')}
                      </select>
                    </label>
                  </div>
                  ${
                    this.onlineRoomMode === 'quick'
                      ? `<div class="row-between" style="flex-wrap:wrap;gap:12px;">
                          <label style="font-weight:800;">Game
                            <select data-act="online-game" style="margin-left:6px;padding:8px 12px;border-radius:8px;background:#0b1222;color:#f8fafc;border:1.5px solid rgba(148,163,184,0.35);font-weight:700;">
                              ${GAME_ORDER.map((id) => `<option value="${id}" ${id === this.selectedGame ? 'selected' : ''}>${GAMES[id].title}</option>`).join('')}
                            </select>
                          </label>
                          <button class="btn btn-primary" data-autofocus data-act="online-start" ${canStart ? '' : 'disabled'}>
                            ${!connected ? 'Waiting for Opponent…' : !myCalDone || !remoteCalDone ? 'Both Players Must Calibrate' : `▶ Start ${GAMES[this.selectedGame].title}`}
                          </button>
                        </div>`
                      : `
                        <div class="row-between" style="flex-wrap:wrap;gap:8px;margin-bottom:8px;">
                          <span style="font-weight:800;font-size:14px;">Games (${selectedCount}/${GAME_ORDER.length}) · ${perGameSec}s each</span>
                          <label class="toggle-label" style="font-size:13px;">
                            <input type="checkbox" data-act="online-shuffle" ${this.circuitShuffle ? 'checked' : ''} />
                            Shuffle order
                          </label>
                        </div>
                        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(165px,1fr));gap:6px;margin-bottom:12px;">
                          ${GAME_ORDER.map(
                            (id) => `<label style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:700;padding:5px 8px;border-radius:8px;background:rgba(15,23,42,0.7);border:1px solid ${this.circuitSelected.has(id) ? 'rgba(34,229,255,0.45)' : 'rgba(148,163,184,0.2)'};cursor:pointer;">
                              <input type="checkbox" data-online-circuit-game="${id}" ${this.circuitSelected.has(id) ? 'checked' : ''} />
                              <span>${GAMES[id].title}</span>
                            </label>`,
                          ).join('')}
                        </div>
                        <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:10px;">
                          <span style="font-weight:800;font-size:13px;color:var(--muted);">Total time:</span>
                          ${durOptions
                            .map(
                              (m) => `<button type="button" class="seg-btn" data-online-dur="${m}" aria-pressed="${this.circuitDurationMin === m}" style="padding:5px 10px;font-size:13px;">${m}m</button>`,
                            )
                            .join('')}
                        </div>
                        ${
                          tooManyForDur
                            ? `<div class="panel" style="border-color:var(--gold);background:rgba(255,216,77,0.1);padding:10px 12px;margin-bottom:10px;">
                                <div class="row-between" style="flex-wrap:wrap;gap:8px;">
                                  <span style="color:var(--gold);font-weight:800;font-size:13px;">For ${this.circuitDurationMin} min (min 30s/game), remove ${removeNeeded} ${removeNeeded === 1 ? 'game' : 'games'}.</span>
                                  <button type="button" class="btn" data-act="online-remove-random" style="padding:6px 10px;font-size:13px;">🎲 Remove ${removeNeeded} Random</button>
                                </div>
                              </div>`
                            : ''
                        }
                        <div class="row" style="justify-content:flex-end;">
                          <button class="btn btn-primary" data-autofocus data-act="online-start" ${canStart ? '' : 'disabled'}>
                            ${
                              !connected
                                ? 'Waiting for Opponent…'
                                : !myCalDone || !remoteCalDone
                                  ? 'Both Players Must Calibrate'
                                  : !circuitValid
                                    ? 'Adjust Circuit Games / Time'
                                    : `▶ Start Online Circuit (${selectedCount} games · ${this.circuitDurationMin}m)`
                            }
                          </button>
                        </div>
                      `
                  }`
                : `<div class="row-between" style="flex-wrap:wrap;gap:8px;">
                    <span style="color:var(--muted);font-weight:700;">
                      ${!connected ? 'Connecting to Host…' : !myCalDone ? 'Step 1: Click "Calibrate My Camera" above.' : 'Waiting for Host to start…'}
                    </span>
                    ${this.onlineModeSummary ? `<span class="pill" style="border-color:var(--gold);color:var(--gold);">${this.onlineModeSummary}</span>` : ''}
                  </div>`
            }
          </div>
        `
        }
      </div>
    `

    wrap.querySelector('[data-act="back-home"]')?.addEventListener('click', () => {
      if (inRoom) this.leaveOnlineRoom()
      else this.go('home')
    })

    const nickInput = wrap.querySelector<HTMLInputElement>('#mp-nickname')
    const roomInput = wrap.querySelector<HTMLInputElement>('#mp-room-code')
    roomInput?.addEventListener('input', () => {
      roomInput.value = roomInput.value.replace(/\D/g, '').slice(0, 6)
      this.onlineRoomInput = roomInput.value
    })
    wrap.querySelectorAll<HTMLElement>('[data-online-mode]').forEach((btn) =>
      btn.addEventListener('click', () => {
        this.onlineRoomMode = btn.dataset.onlineMode as 'quick' | 'circuit'
        this.sendOnlineModePreview()
        this.renderUI()
      }),
    )
    wrap.querySelector('[data-act="reroll-nick"]')?.addEventListener('click', () => {
      this.onlinePlaceholderName = generateNickname()
      if (nickInput) {
        nickInput.value = this.onlinePlaceholderName
        this.onlineNickname = this.onlinePlaceholderName
      }
    })
    wrap.querySelector('[data-act="create-room"]')?.addEventListener('click', () => {
      this.createOnlineRoom(nickInput?.value ?? this.onlineNickname)
    })
    wrap.querySelector('[data-act="join-room"]')?.addEventListener('click', () => {
      this.joinOnlineRoom(nickInput?.value ?? this.onlineNickname, roomInput?.value ?? this.onlineRoomInput)
    })
    wrap.querySelector('[data-act="copy-link"]')?.addEventListener('click', () => {
      const url = `${window.location.origin}${window.location.pathname}?room=${code}`
      void navigator.clipboard?.writeText(url)
      this.onlineCopied = true
      this.renderUI()
      window.setTimeout(() => {
        this.onlineCopied = false
        if (this.screen === 'online-lobby') this.renderUI()
      }, 2200)
    })
    wrap.querySelector('[data-act="online-cal"]')?.addEventListener('click', () => this.calibrateForOnline())
    wrap.querySelector<HTMLSelectElement>('[data-act="online-game"]')?.addEventListener('change', (e) => {
      this.selectedGame = (e.target as HTMLSelectElement).value as GameId
      this.sendOnlineModePreview()
      this.renderUI()
    })
    wrap.querySelector<HTMLSelectElement>('[data-act="online-diff"]')?.addEventListener('change', (e) => {
      this.settingsStore.update({ difficulty: (e.target as HTMLSelectElement).value as Difficulty })
    })
    wrap.querySelector<HTMLInputElement>('[data-act="online-shuffle"]')?.addEventListener('change', (e) => {
      this.circuitShuffle = (e.target as HTMLInputElement).checked
    })
    wrap.querySelectorAll<HTMLInputElement>('[data-online-circuit-game]').forEach((cb) =>
      cb.addEventListener('change', () => {
        const id = cb.dataset.onlineCircuitGame as GameId
        if (cb.checked) this.circuitSelected.add(id)
        else if (this.circuitSelected.size > 1) this.circuitSelected.delete(id)
        this.sendOnlineModePreview()
        this.renderUI()
      }),
    )
    wrap.querySelectorAll<HTMLElement>('[data-online-dur]').forEach((btn) =>
      btn.addEventListener('click', () => {
        this.circuitDurationMin = Number(btn.dataset.onlineDur)
        this.sendOnlineModePreview()
        this.renderUI()
      }),
    )
    wrap.querySelector('[data-act="online-remove-random"]')?.addEventListener('click', () => {
      const current = [...this.circuitSelected]
      const excess = Math.max(0, current.length - Math.floor((this.circuitDurationMin * 60) / CIRCUIT_MIN_PER_GAME_S))
      const toDrop = shuffle(current, makeRng(newSeed())).slice(0, excess)
      for (const id of toDrop) this.circuitSelected.delete(id)
      this.sendOnlineModePreview()
      this.renderUI()
    })
    wrap.querySelector('[data-act="online-start"]')?.addEventListener('click', () => this.launchOnlineMatch())

    this.uiLayer.append(wrap)
  }

  dispose() {
    this.stopConfetti?.()
    this.stopConfetti = null
    this.onlinePeer?.close()
    this.clearCircuitAutoNext()
    if (this.rafId !== null) cancelAnimationFrame(this.rafId)
    if (this.idleCheckTimer !== null) clearInterval(this.idleCheckTimer)
    if (this.appTelemetryFlushTimer !== null) clearInterval(this.appTelemetryFlushTimer)
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onTelemetryVisibility)
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.onTelemetryPageHide)
    }
    this.endSession()
    this.appTelemetry.dispose()
    this.audio.dispose()
  }
}
