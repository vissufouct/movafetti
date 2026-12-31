import { AudioEngine } from '../audio/engine'
import {
  analyzeWorldDepthAndTilt,
  AntiTeleportGuard,
  AutoScaleAdapter,
  computeDynamicRoi,
  OneEuroTrackFilter,
  type DepthTiltMetrics,
} from '../core/accuracy-lab'
import { BONES, buildSkeleton, correctionFor, dimsOf, NEUTRAL, SEGMENT_JOINTS } from '../core/body'
import { Calibrator, framingIssue, fromLocal, type Calibration, type CalPhase, type CalPrompt } from '../core/calibration'
import { clock } from '../core/clock'
import { TrackFilter } from '../core/filter'
import { toDisplayPose } from '../core/landmarks'
import { LaneTracker } from '../core/lanes'
import { inferLowerBody, type LowerBodyState } from '../core/lower-body-infer'
import { ReadinessController } from '../core/readiness'
import { AR_POSE_OPTS, ARM_IDS, describe, SEGMENT_IDS, similarity, type Descriptor, type SegmentId, type SimilarityResult } from '../core/similarity'
import { GAMES } from '../core/strings'
import { containRect, toScreen } from '../core/transform'
import { GAME_ORDER, JOINTS, LANES, type FrameInput, type JointName, type Lane } from '../core/types'
import { DEFAULT_VR_SWIPE_CONFIG, VrSwipeDetector, type VrNavUpdate, type VrSwipeConfig, type VrSwipeDir } from '../core/vr-nav'
import { WALL_POSES } from '../games/pose-wall'
import { CameraManager, type CameraDevice, type CameraError } from '../providers/camera'
import { MediaPipePoseProvider } from '../providers/mediapipe'
import { drawCalibrationOverlay, drawVrHandArrows, drawVrSwitchSilhouette } from '../render/canvas'

type SpaceSample = {
  id: number
  time: string
  res: string
  mode: string
  bodyFillPct: number
  estDistM: number
  visibleJoints: number
  accuracyPct: number | null
  issue: string
  poseHz: number
}

type TestPose = {
  id: string
  name: string
  desc: Descriptor
  critical: readonly SegmentId[]
}

const TEST_POSES: readonly TestPose[] = [
  ...WALL_POSES.map((p) => ({ id: p.id, name: p.name, desc: p.desc, critical: p.critical })),
  { id: 'neutral', name: 'Neutral Stand', desc: NEUTRAL, critical: ['torso', 'lUpperArm', 'rUpperArm'] },
]

const PROMPT_TEXT: Record<Exclude<CalPrompt, null>, string> = {
  'step-in': 'Step into your lane',
  'step-back': 'Step back so head & ankles are visible',
  'move-left': 'Move left',
  'move-right': 'Move right',
  'improve-lighting': 'Improve lighting',
  'bend-elbows': 'Bend elbows slightly (reduced range)',
  relax: 'Stand relaxed (1.5 s)',
  'arms-wide': 'Spread arms wide (1 s)',
  'hands-up': 'Raise both hands overhead (1 s)',
}

const UPPER_BODY_SEGMENTS: readonly SegmentId[] = ['torso', ...ARM_IDS]

const P1_COLOR = '#22e5ff'
const P2_COLOR = '#84ff00'
const GOLD = '#ffd84d'
const RED = '#ff3355'
const GREEN = '#34d399'
const VIOLET = '#c084fc'

const HOLD_TO_ADVANCE_MS = 650
const PASS_ACCURACY_PCT = 80
const ROUTINE_STEP_MS = 6000
const ROUTINE_FLASH_MS = 1500

type RoutineMoveId = 'duck' | 'squat' | 'jump' | 'step-left' | 'step-right' | 'high-reach' | 'wide-arms' | 'punch'

type RoutineStepDef = {
  id: RoutineMoveId
  title: string
  cue: string
  voice: string
}

type RoutineResult = {
  id: RoutineMoveId
  title: string
  passed: boolean
  peakPct: number
  elapsedMs: number
  note: string
  clipNote: string | null
  minVisibleJoints: number
  maxInferredJoints: number
  peakForwardReachCm: number
  poseHz: number
  jitterPx: number
}

const ROUTINE_STEPS: readonly RoutineStepDef[] = [
  { id: 'duck', title: 'DUCK LOW', cue: 'Drop head below the yellow line', voice: 'Duck down low!' },
  { id: 'squat', title: 'SQUAT', cue: 'Bend your knees & drop hips', voice: 'Do a squat!' },
  { id: 'jump', title: 'JUMP UP', cue: 'Jump off the floor', voice: 'Jump up!' },
  { id: 'step-left', title: 'STEP LEFT', cue: 'Take a step to your left', voice: 'Step to your left!' },
  { id: 'step-right', title: 'STEP RIGHT', cue: 'Take a step to your right', voice: 'Step to your right!' },
  { id: 'high-reach', title: 'HANDS HIGH', cue: 'Reach both hands overhead', voice: 'Reach both hands high!' },
  { id: 'wide-arms', title: 'ARMS WIDE', cue: 'Stretch both arms out wide', voice: 'Spread arms wide!' },
  { id: 'punch', title: 'FAST PUNCH', cue: 'Throw a quick punch!', voice: 'Throw a fast punch!' },
]

type VrRoutineStepId =
  | 'arrow-right-1'
  | 'arrow-left-1'
  | 'arrow-right-2'
  | 'hand-up-enter'
  | 'idle-no-false'

type VrRoutineStepDef = {
  id: VrRoutineStepId
  title: string
  cue: string
  voice: string
  expect: 'next' | 'prev' | 'hand-up' | 'idle'
  durationMs: number
}

type VrRoutineResult = {
  id: VrRoutineStepId
  title: string
  expect: VrRoutineStepDef['expect']
  passed: boolean
  elapsedMs: number
  peakZoneProgress: number
  falseTriggers: number
  note: string
}

type VrSwipeEventLog = {
  atMs: number
  dir: VrSwipeDir | 'hand-up'
  lane: Lane
  clutchHand: 'left' | 'right' | null
  leftElbowDrop: number
  rightElbowDrop: number
  cardAfter: string
}

const VR_ROUTINE_STEPS: readonly VrRoutineStepDef[] = [
  { id: 'arrow-right-1', title: 'CHEST ELBOW → SLIDE LEFT ▶ NEXT', cue: 'Lift either elbow to chest, then slide hand LEFT to complete', voice: 'Elbow to chest, then slide left for next game!', expect: 'next', durationMs: 7000 },
  { id: 'arrow-left-1', title: 'CHEST ELBOW → SLIDE RIGHT ◀ PREV', cue: 'Drop elbow to re-arm, lift to chest, then slide hand RIGHT', voice: 'Drop elbow, lift to chest, and slide right for previous!', expect: 'prev', durationMs: 7000 },
  { id: 'arrow-right-2', title: 'OTHER HAND → SLIDE LEFT ▶ NEXT', cue: 'Use your other hand: elbow to chest, then slide LEFT', voice: 'Try your other hand! Elbow to chest, slide left!', expect: 'next', durationMs: 7000 },
  { id: 'hand-up-enter', title: 'RAISE HAND HIGH → ENTER', cue: 'Raise hand ALL THE WAY overhead (must not switch)', voice: 'Raise your hand high overhead to enter!', expect: 'hand-up', durationMs: 7000 },
  { id: 'idle-no-false', title: 'ELBOWS DOWN · NO FALSE SWITCH', cue: 'Keep elbows down at your sides for 3.5 s', voice: 'Keep elbows down for three seconds.', expect: 'idle', durationMs: 3600 },
]

/**
 * Dedicated `/camera` Physical Space & Calibration Lab.
 * Uses the exact same CameraManager, MediaPipePoseProvider, LaneTracker,
 * TrackFilter, AudioEngine, Calibrator, drawCalibrationOverlay, and similarity
 * scorer as MOVAFETTI — plus a Live Movement & Accuracy % Test Mode.
 */
export class CameraSpaceLab {
  private camera = new CameraManager()
  private audio = new AudioEngine()
  private provider: MediaPipePoseProvider | null = null
  private laneTracker = new LaneTracker()
  private filters: Record<Lane, TrackFilter> = { P1: new TrackFilter('P1'), P2: new TrackFilter('P2') }
  private oneEuroFilters: Record<Lane, OneEuroTrackFilter> = { P1: new OneEuroTrackFilter('P1'), P2: new OneEuroTrackFilter('P2') }
  private antiTeleport: Record<Lane, AntiTeleportGuard> = { P1: new AntiTeleportGuard(), P2: new AntiTeleportGuard() }
  private autoScale: Record<Lane, AutoScaleAdapter> = { P1: new AutoScaleAdapter(), P2: new AutoScaleAdapter() }
  private calibrators: Record<Lane, Calibrator> = { P1: new Calibrator('P1'), P2: new Calibrator('P2') }
  private calibrations: Partial<Record<Lane, Calibration>> = {}
  private adaptedCalibrations: Partial<Record<Lane, Calibration>> = {}

  private video: HTMLVideoElement
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private panelEl: HTMLElement
  private topEl: HTMLElement
  private calBannerEl: HTMLElement

  private solo = true
  private smallRoom = false
  private tallFrame = false
  private modelVariant: 'full' | 'lite' = 'full'

  // Accuracy Lab controls: overlapping -> dropdowns; independent -> checkboxes
  private filterMode: 'ema' | 'one-euro' = 'one-euro'
  private inputMode: 'full' | 'roi' = 'full'
  private useDepth3d = true
  private useAutoScale = true
  private useAntiTeleport = true
  private useTiltComp = true

  private activeRoi: { x: number; y: number; w: number; h: number } | null = null
  private roiEmptyStreak = 0
  private baselinePitchDeg = 0
  private depthTilt: DepthTiltMetrics = { forwardReachM: 0, zPunchPct: 0, pitchDeg: 0, verticalComp: 1, hasWorld: false }
  private lastNosePos: { x: number; y: number } | null = null
  private jitterEmaPx = 0
  private devices: CameraDevice[] = []
  private camError: CameraError | null = null
  private loadingModel = false
  private frameW = 1280
  private frameH = 720
  private lastFrame: FrameInput | null = null
  private rafId: number | null = null
  private lastTickMs = 0
  private lastHudUpdateMs = 0

  // Identical sequential calibration state machine (matches controller.ts)
  private calibrating = false
  private calQueue: Lane[] = []
  private calStage: 'calibrating' | 'wait-hand' = 'calibrating'
  private calWaitHandMs = 0
  private calLastPhase: CalPhase = 'relaxed'
  private calSpokeHold = false
  private calBipCount = 0

  // Live Movement & Accuracy Test Mode state
  private testMode = false
  private testPoseIdx = 0
  private testAutoCycle = true
  private testUpperOnly = false
  private testHoldMs: Record<Lane, number> = { P1: 0, P2: 0 }
  private testSim: Partial<Record<Lane, SimilarityResult>> = {}
  private testHint: Partial<Record<Lane, string>> = {}
  private testHistory: Array<{ t: number; score: number }> = []
  private testPeak = 0

  // Guided Physical-Space Test Routine state (Duck, Jump, Step L/R, Reach, Wide, Punch)
  private routineStage: 'idle' | 'running' | 'flash' | 'summary' = 'idle'
  private routineIdx = 0
  private routineElapsedMs = 0
  private routineLivePct = 0
  private routinePeakPct = 0
  private routineFeedback = ''
  private routineClipNote = ''
  private routineResults: RoutineResult[] = []
  private routineLastFlash: RoutineResult | null = null
  private routinePrevWrists: { l: { x: number; y: number } | null; r: { x: number; y: number } | null; t: number } | null = null
  private routineStepMinVisible = 13
  private routineStepMaxInferred = 0
  private routineStepPeakReachCm = 0
  private routineDownloaded = false
  private routineSummaryEl: HTMLElement
  private vrTuneEl: HTMLElement
  private telemetryEl: HTMLElement

  // VR Browse Test & Train Mode state
  private vrMode = false
  private vrDetector = new VrSwipeDetector()
  private vrReadiness = new ReadinessController()
  private vrConfig: VrSwipeConfig = { ...DEFAULT_VR_SWIPE_CONFIG }
  private vrCardIdx = 0
  private vrLastUpdate: VrNavUpdate | null = null
  private vrHandProgress: Record<Lane, number> = { P1: 0, P2: 0 }
  private vrFlash: { label: string; color: string; dir: 'prev' | 'next' | 'enter'; untilMs: number } | null = null
  private vrEvents: VrSwipeEventLog[] = []
  private vrRoutineStage: 'idle' | 'running' | 'flash' | 'summary' = 'idle'
  private vrRoutineIdx = 0
  private vrRoutineElapsedMs = 0
  private vrRoutineResults: VrRoutineResult[] = []
  private vrRoutineLastFlash: VrRoutineResult | null = null
  private vrStepPeakProgress = 0
  private vrStepFalseTriggers = 0
  private vrDownloaded = false

  private samples: SpaceSample[] = []
  private sampleSeq = 0

  // Small Room Lower-Body Inference live state (bound to smallRoom checkbox)
  private inferredState: Partial<Record<Lane, LowerBodyState>> = {}
  private inferredJointSet: Record<Lane, Set<JointName>> = { P1: new Set(), P2: new Set() }

  constructor(private readonly root: HTMLElement) {
    this.root.innerHTML = ''
    this.root.className = 'app-shell'
    this.injectStyles()

    const stageWrap = document.createElement('div')
    stageWrap.className = 'stage-wrap'
    this.video = document.createElement('video')
    this.video.className = 'stage-video'
    this.video.muted = true
    this.video.playsInline = true
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'stage-canvas'
    this.ctx = this.canvas.getContext('2d')!
    stageWrap.append(this.video, this.canvas)

    this.topEl = document.createElement('div')
    this.topEl.className = 'camlab-top'
    this.calBannerEl = document.createElement('div')
    this.calBannerEl.className = 'camlab-cal-banner'
    this.calBannerEl.hidden = true
    this.routineSummaryEl = document.createElement('div')
    this.routineSummaryEl.className = 'camlab-summary-bar'
    this.routineSummaryEl.hidden = true
    this.panelEl = document.createElement('aside')
    this.panelEl.className = 'camlab-panel'
    this.panelEl.setAttribute('data-testid', 'camera-lab')
    this.vrTuneEl = document.createElement('div')
    this.vrTuneEl.hidden = true
    this.telemetryEl = document.createElement('div')
    this.telemetryEl.style.display = 'flex'
    this.telemetryEl.style.flexDirection = 'column'
    this.telemetryEl.style.gap = '10px'
    this.panelEl.append(this.vrTuneEl, this.telemetryEl)

    this.root.append(stageWrap, this.topEl, this.calBannerEl, this.routineSummaryEl, this.panelEl)
    this.renderControls()
    this.renderTelemetry()
    this.startLoop()
  }

  private injectStyles() {
    if (document.getElementById('camlab-css')) return
    const st = document.createElement('style')
    st.id = 'camlab-css'
    st.textContent = `
      .camlab-top {
        position: fixed;
        top: 10px;
        left: 12px;
        right: 360px;
        z-index: 40;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 10px 14px;
        border-radius: 14px;
        background: rgba(8, 13, 24, 0.9);
        border: 1.5px solid rgba(34, 229, 255, 0.45);
        backdrop-filter: blur(8px);
        font-size: 13px;
      }
      .camlab-cal-banner {
        position: fixed;
        top: 74px;
        left: 12px;
        right: 360px;
        z-index: 38;
        display: flex;
        justify-content: center;
        pointer-events: none;
      }
      .camlab-cal-pill {
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 12px;
        padding: 10px 18px;
        border-radius: 14px;
        background: rgba(6, 11, 24, 0.92);
        border: 2px solid ${P1_COLOR};
        color: #ffffff;
        font-weight: 800;
        font-size: 15px;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
      }
      .camlab-cal-pill.p2 { border-color: ${P2_COLOR}; }
      .camlab-summary-bar {
        position: fixed;
        bottom: 18px;
        left: 12px;
        right: 360px;
        z-index: 42;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 12px 18px;
        border-radius: 18px;
        background: rgba(6, 11, 24, 0.94);
        border: 2px solid rgba(34, 229, 255, 0.55);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
      }
      .camlab-summary-bar > button {
        font-size: 15px;
        font-weight: 900;
        padding: 10px 18px;
      }
      .camlab-panel {
        position: fixed;
        top: 10px;
        right: 12px;
        bottom: 10px;
        width: 336px;
        z-index: 45;
        overflow-y: auto;
        padding: 14px;
        border-radius: 16px;
        background: rgba(8, 13, 24, 0.94);
        border: 1.5px solid rgba(148, 163, 184, 0.3);
        backdrop-filter: blur(10px);
        font-size: 12px;
        color: #f8fafc;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .camlab-card {
        background: rgba(15, 23, 42, 0.85);
        border: 1px solid rgba(148, 163, 184, 0.22);
        border-radius: 12px;
        padding: 10px;
      }
      .camlab-kv {
        display: flex;
        justify-content: space-between;
        gap: 8px;
        padding: 3px 0;
        border-bottom: 1px solid rgba(148, 163, 184, 0.1);
      }
      .camlab-kv:last-child { border-bottom: none; }
      .camlab-joints {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px;
        margin-top: 6px;
      }
      .camlab-j {
        display: flex;
        justify-content: space-between;
        padding: 3px 6px;
        border-radius: 6px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11px;
      }
      .camlab-j.ok { background: rgba(52, 211, 153, 0.14); color: #a7f3d0; }
      .camlab-j.warn { background: rgba(255, 216, 77, 0.16); color: #fde68a; }
      .camlab-j.bad { background: rgba(255, 51, 85, 0.16); color: #fda4af; }
      .camlab-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 11px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      .camlab-table th, .camlab-table td {
        padding: 4px;
        border-bottom: 1px solid rgba(148, 163, 184, 0.16);
        text-align: left;
      }
      @media (max-width: 860px) {
        .camlab-top, .camlab-cal-banner { right: 12px; }
        .camlab-panel { top: auto; height: 42vh; width: calc(100vw - 24px); }
      }
    `
    document.head.append(st)
  }

  private playerNameForLane(lane: Lane) {
    return lane === 'P1' ? 'Player 1' : 'Player 2'
  }

  private get hasCalibration() {
    return this.solo ? Boolean(this.calibrations.P1) : Boolean(this.calibrations.P1 && this.calibrations.P2)
  }

  private async startCamera(deviceId?: string) {
    this.audio.ensure()
    this.camError = null
    this.renderControls()
    try {
      await this.camera.start(this.video, deviceId, { tallFrame: this.tallFrame })
      this.devices = await this.camera.listDevices()
      this.frameW = this.video.videoWidth || 1280
      this.frameH = this.video.videoHeight || 720
      await this.ensureProvider()
    } catch (err) {
      this.camError = (err as CameraError)?.kind
        ? (err as CameraError)
        : { kind: 'unknown', message: 'Camera failed to start', hint: 'Allow camera permission and retry.' }
    }
    this.renderControls()
  }

  private async ensureProvider() {
    this.provider?.dispose()
    this.loadingModel = true
    this.renderControls()
    const p = new MediaPipePoseProvider({ modelVariant: this.modelVariant, mode: 'full-frame' })
    await p.init()
    this.provider = p
    this.loadingModel = false
    this.renderControls()
  }

  /** Starts the exact same hands-free calibration routine as the main MOVAFETTI app. */
  private startCalibration() {
    if (!this.camera.isActive) return
    this.audio.ensure()
    this.vrMode = false
    this.vrRoutineStage = 'idle'
    this.renderVrTunePanel()
    this.calibrators = { P1: new Calibrator('P1'), P2: new Calibrator('P2') }
    this.calibrations = {}
    this.adaptedCalibrations = {}
    this.antiTeleport.P1.reset()
    this.antiTeleport.P2.reset()
    this.autoScale.P1.reset()
    this.autoScale.P2.reset()
    this.activeRoi = null
    this.provider?.setDynamicRoi(null)
    this.calQueue = this.solo ? ['P1'] : ['P1', 'P2']
    this.calStage = 'calibrating'
    this.calWaitHandMs = 0
    this.calLastPhase = 'relaxed'
    this.calSpokeHold = false
    this.calBipCount = 0
    this.calibrating = true
    this.testMode = false
    this.stopTestRoutine(false)
    this.audio.speak(`${this.playerNameForLane(this.calQueue[0])}, stand relaxed to calibrate.`)
    this.renderControls()
    this.updateCalBanner()
  }

  private enterTestMode(on: boolean) {
    this.testMode = on
    if (on) {
      this.calibrating = false
      this.vrMode = false
      this.vrRoutineStage = 'idle'
      this.renderVrTunePanel()
      this.stopTestRoutine(false)
      this.testHoldMs = { P1: 0, P2: 0 }
      this.testHistory = []
      this.testPeak = 0
    }
    this.renderControls()
    this.updateCalBanner()
  }

  private startTestRoutine() {
    if (!this.camera.isActive || !this.calibrations.P1) return
    this.audio.ensure()
    this.calibrating = false
    this.testMode = false
    this.vrMode = false
    this.vrRoutineStage = 'idle'
    this.renderVrTunePanel()
    this.routineStage = 'running'
    this.routineIdx = 0
    this.routineElapsedMs = 0
    this.routineLivePct = 0
    this.routinePeakPct = 0
    this.routineFeedback = ROUTINE_STEPS[0].cue
    this.routineClipNote = ''
    this.routineResults = []
    this.routineLastFlash = null
    this.routinePrevWrists = null
    this.routineStepMinVisible = 13
    this.routineStepMaxInferred = 0
    this.routineStepPeakReachCm = 0
    this.routineDownloaded = false
    this.updateRoutineSummaryBar()
    this.audio.playSfx('ready')
    this.audio.speak(`Starting movement test. Step 1: ${ROUTINE_STEPS[0].voice}`)
    this.renderControls()
    this.updateCalBanner()
  }

  private stopTestRoutine(rerender = true) {
    this.routineStage = 'idle'
    this.routineResults = []
    this.routineLastFlash = null
    this.updateRoutineSummaryBar()
    if (rerender) this.renderControls()
  }

  private buildRoutineLogPayload() {
    const m = this.computeLiveMetrics()
    const baseCal = this.calibrations.P1
    const effCal = this.effectiveCal('P1')
    const passedCount = this.routineResults.filter((r) => r.passed).length
    const activeDev = this.devices.find((d) => d.deviceId === this.camera.deviceId)
    const jointStatus = Object.fromEntries(
      JOINTS.map((jn) => {
        const isInf = this.inferredJointSet.P1.has(jn)
        const ok = Boolean(m.pf?.valid && m.pf.j[jn].ok)
        return [jn, isInf ? 'INF' : ok ? 'OK' : 'OUT']
      }),
    )

    return {
      meta: {
        app: 'MOVAFETTI Camera Space Lab',
        timestampIso: new Date().toISOString(),
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          dpr: Math.min(window.devicePixelRatio || 1, 2),
        },
        camera: {
          streamW: this.frameW,
          streamH: this.frameH,
          aspectRatio: Number((this.frameW / Math.max(1, this.frameH)).toFixed(3)),
          deviceLabel: activeDev?.label ?? 'default',
          zoomSupported: Boolean(this.camera.zoomCapabilities),
          zoomValue: this.camera.zoomValue ?? null,
          poseHz: m.poseHz,
          inferenceMs: Number(m.inferenceMs.toFixed(2)),
        },
      },
      config: {
        players: this.solo ? '1P' : '2P',
        smallRoom: this.smallRoom,
        tallFrame: this.tallFrame,
        modelVariant: this.modelVariant,
        filterMode: this.filterMode,
        inputMode: this.inputMode,
        useDepth3d: this.useDepth3d,
        useAutoScale: this.useAutoScale,
        useAntiTeleport: this.useAntiTeleport,
        useTiltComp: this.useTiltComp,
      },
      calibration: baseCal
        ? {
            initial: {
              H: Number(baseCal.H.toFixed(1)),
              W: Number(baseCal.W.toFixed(1)),
              hipWidth: Number(baseCal.hipWidth.toFixed(1)),
              neutralHipX: Number(baseCal.neutralHipX.toFixed(1)),
              neutralHipY: Number(baseCal.neutralHipY.toFixed(1)),
              F: Number(baseCal.F.toFixed(1)),
              reduced: baseCal.reduced,
              envelope: baseCal.envelope,
              limbs: baseCal.limbs,
            },
            adapted: effCal
              ? {
                  H: Number(effCal.H.toFixed(1)),
                  W: Number(effCal.W.toFixed(1)),
                  neutralHipY: Number(effCal.neutralHipY.toFixed(1)),
                  F: Number(effCal.F.toFixed(1)),
                  scaleDriftPct: this.autoScale.P1.scaleDriftPct,
                }
              : null,
          }
        : null,
      roomTelemetry: {
        bodyFillPct: m.bodyFillPct,
        estDistM: m.estDistM,
        headMarginPct: m.headMarginPct,
        ankleMarginPct: m.ankleMarginPct,
        framingIssue: m.issue ?? 'CLEAR',
        visibleJointsCount: m.visibleCount,
        jointStatus,
        jitterEmaPx: Number(this.jitterEmaPx.toFixed(2)),
        glitchesBlocked: this.antiTeleport.P1.glitchesBlocked,
        cameraPitchDeg: this.depthTilt.pitchDeg,
        verticalComp: this.depthTilt.verticalComp,
        hasWorld3d: this.depthTilt.hasWorld,
        roiZoomFactor:
          this.inputMode === 'roi' && this.activeRoi
            ? Number((1 / Math.max(0.25, this.activeRoi.h)).toFixed(2))
            : 1,
        lowerBodyInference: this.inferredState.P1 ?? null,
      },
      routineSummary: {
        totalSteps: ROUTINE_STEPS.length,
        passedCount,
        passRatePct: Math.round((passedCount / Math.max(1, ROUTINE_STEPS.length)) * 100),
        steps: this.routineResults,
      },
      loggedRoomSamples: this.samples,
    }
  }

  private downloadRoutineLogJson() {
    const payload = this.buildRoutineLogPayload()
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const a = document.createElement('a')
    a.href = url
    a.download = `movafetti-camera-test-${stamp}.json`
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    this.routineDownloaded = true
    this.updateRoutineSummaryBar()
  }

  private updateRoutineSummaryBar() {
    if (this.vrMode && this.vrRoutineStage === 'summary') {
      this.routineSummaryEl.hidden = false
      this.routineSummaryEl.innerHTML = `
        <span style="font-weight:800;font-size:14px;color:#e9d5ff;margin-right:4px;">
          VR Browse Training Complete — download JSON log to tune & train swipe thresholds?
        </span>
        <button class="btn btn-primary" style="background:${GREEN};color:#020617;border-color:${GREEN};" data-lab-download-vr-json>
          ${this.vrDownloaded ? '✓ Downloaded VR Log (Save Again)' : '⬇ Download VR Log (JSON)'}
        </button>
        <button class="btn" style="border-color:${VIOLET};color:${VIOLET};" data-lab-rerun-vr>🔁 Run VR Routine Again</button>
        <button class="btn" data-lab-close-vr-summary>Close</button>
      `
      this.routineSummaryEl.querySelector('[data-lab-download-vr-json]')?.addEventListener('click', () => this.downloadVrLogJson())
      this.routineSummaryEl.querySelector('[data-lab-rerun-vr]')?.addEventListener('click', () => this.startVrRoutine())
      this.routineSummaryEl.querySelector('[data-lab-close-vr-summary]')?.addEventListener('click', () => this.stopVrRoutine())
      return
    }
    if (this.routineStage !== 'summary') {
      this.routineSummaryEl.hidden = true
      this.routineSummaryEl.innerHTML = ''
      return
    }
    this.routineSummaryEl.hidden = false
    this.routineSummaryEl.innerHTML = `
      <span style="font-weight:800;font-size:14px;color:#e2e8f0;margin-right:4px;">
        Want to download the full JSON test log (metrics + active config)?
      </span>
      <button class="btn btn-primary" style="background:${GREEN};color:#020617;border-color:${GREEN};" data-lab-download-json>
        ${this.routineDownloaded ? '✓ Downloaded JSON (Save Again)' : '⬇ Download Test Log (JSON)'}
      </button>
      <button class="btn" style="border-color:${P1_COLOR};color:${P1_COLOR};" data-lab-rerun>🔁 Run Again</button>
      <button class="btn" data-lab-close-summary>Close</button>
    `
    this.routineSummaryEl.querySelector('[data-lab-download-json]')?.addEventListener('click', () => this.downloadRoutineLogJson())
    this.routineSummaryEl.querySelector('[data-lab-rerun]')?.addEventListener('click', () => this.startTestRoutine())
    this.routineSummaryEl.querySelector('[data-lab-close-summary]')?.addEventListener('click', () => this.stopTestRoutine())
  }

  private enterVrMode(on: boolean) {
    if (on && !this.camera.isActive) return
    this.vrMode = on
    if (on) {
      this.calibrating = false
      this.testMode = false
      this.routineStage = 'idle'
      this.vrRoutineStage = 'idle'
      this.vrDetector.reset()
      this.vrDetector.setConfig(this.vrConfig)
      this.vrReadiness.reset()
      this.vrFlash = null
      this.vrHandProgress = { P1: 0, P2: 0 }
      this.audio.ensure()
      this.audio.speak('VR Browse Lab ready. Swipe left or right, or raise hand to enter.')
    } else {
      this.vrRoutineStage = 'idle'
      this.audio.stopSpeaking()
    }
    this.renderVrTunePanel()
    this.updateCalBanner()
    this.updateRoutineSummaryBar()
    this.renderControls()
    this.renderTelemetry()
  }

  private resetVrStepTrackers() {
    this.vrStepPeakProgress = 0
    this.vrStepFalseTriggers = 0
  }

  private startVrRoutine() {
    if (!this.camera.isActive) return
    if (!this.vrMode) this.enterVrMode(true)
    this.audio.ensure()
    this.vrDetector.reset()
    this.vrReadiness.reset()
    this.vrRoutineStage = 'running'
    this.vrRoutineIdx = 0
    this.vrRoutineElapsedMs = 0
    this.vrRoutineResults = []
    this.vrRoutineLastFlash = null
    this.vrDownloaded = false
    this.resetVrStepTrackers()
    this.audio.playSfx('ready')
    this.audio.speak(VR_ROUTINE_STEPS[0].voice)
    this.updateRoutineSummaryBar()
    this.renderControls()
  }

  private stopVrRoutine() {
    this.vrRoutineStage = 'idle'
    this.vrRoutineLastFlash = null
    this.audio.stopSpeaking()
    this.updateRoutineSummaryBar()
    this.renderControls()
  }

  private buildVrLogPayload() {
    const m = this.computeLiveMetrics()
    const passedCount = this.vrRoutineResults.filter((r) => r.passed).length
    return {
      schemaVersion: 'movafetti-vr-browse-train-v1',
      exportedAt: new Date().toISOString(),
      vrSwipeConfig: { ...this.vrConfig },
      cameraConfig: {
        solo: this.solo,
        smallRoom: this.smallRoom,
        tallFrame: this.tallFrame,
        modelVariant: this.modelVariant,
        filterMode: this.filterMode,
        inputMode: this.inputMode,
        useAntiTeleport: this.useAntiTeleport,
        streamResolution: `${this.frameW}x${this.frameH}`,
        poseHz: m.poseHz,
        inferenceMs: Number(m.inferenceMs.toFixed(1)),
        estDistM: m.estDistM,
        bodyFillPct: m.bodyFillPct,
        jitterEmaPx: Number(this.jitterEmaPx.toFixed(2)),
      },
      liveEvents: this.vrEvents.slice(-60),
      routineSummary: {
        totalSteps: VR_ROUTINE_STEPS.length,
        completedSteps: this.vrRoutineResults.length,
        passedCount,
        passRatePct: this.vrRoutineResults.length ? Math.round((passedCount / this.vrRoutineResults.length) * 100) : null,
        steps: this.vrRoutineResults,
      },
    }
  }

  private downloadVrLogJson() {
    const payload = this.buildVrLogPayload()
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const a = document.createElement('a')
    a.href = url
    a.download = `movafetti-vr-browse-train-${stamp}.json`
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    this.vrDownloaded = true
    this.updateRoutineSummaryBar()
  }

  private renderVrTunePanel() {
    if (!this.vrMode) {
      this.vrTuneEl.hidden = true
      this.vrTuneEl.innerHTML = ''
      return
    }
    const c = this.vrConfig
    this.vrTuneEl.hidden = false
    this.vrTuneEl.innerHTML = `
      <div class="camlab-card" style="border-color:${VIOLET};">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong style="color:#e9d5ff;">🥽 CHEST-ELBOW SWITCH TUNING</strong>
          <button class="btn" style="min-height:24px;padding:1px 8px;font-size:11px;" data-vr-reset>Reset</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;font-size:11px;">
          <label style="display:flex;flex-direction:column;gap:2px;">
            <span>Engage Chest Drop (≤ ${c.engageMaxDrop.toFixed(2)}× shW)</span>
            <input type="range" data-vr-cfg="engageMaxDrop" min="0.35" max="0.9" step="0.02" value="${c.engageMaxDrop}" />
          </label>
          <label style="display:flex;flex-direction:column;gap:2px;">
            <span>Release Drop (≥ ${c.releaseDrop.toFixed(2)}× shW)</span>
            <input type="range" data-vr-cfg="releaseDrop" min="0.65" max="1.2" step="0.02" value="${c.releaseDrop}" />
          </label>
          <label style="display:flex;flex-direction:column;gap:2px;">
            <span>Slide Travel to Switch (${c.slideTravelBody.toFixed(2)}× shW)</span>
            <input type="range" data-vr-cfg="slideTravelBody" min="0.3" max="1.2" step="0.05" value="${c.slideTravelBody}" />
          </label>
          <label style="display:flex;flex-direction:column;gap:2px;">
            <span>Start Deadzone (${c.deadzoneBody.toFixed(2)}× shW)</span>
            <input type="range" data-vr-cfg="deadzoneBody" min="0.04" max="0.3" step="0.02" value="${c.deadzoneBody}" />
          </label>
          <label style="display:flex;flex-direction:column;gap:2px;">
            <span>Release Grace (${c.releaseGraceMs} ms)</span>
            <input type="range" data-vr-cfg="releaseGraceMs" min="80" max="450" step="20" value="${c.releaseGraceMs}" />
          </label>
        </div>
      </div>
    `
    this.vrTuneEl.querySelector('[data-vr-reset]')?.addEventListener('click', () => {
      this.vrConfig = { ...DEFAULT_VR_SWIPE_CONFIG }
      this.vrDetector.setConfig(this.vrConfig)
      this.renderVrTunePanel()
    })
    this.vrTuneEl.querySelectorAll<HTMLInputElement>('[data-vr-cfg]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const key = inp.dataset.vrCfg as keyof VrSwipeConfig
        this.vrConfig[key] = Number(inp.value)
        this.vrDetector.setConfig(this.vrConfig)
        const span = inp.parentElement?.querySelector('span')
        if (span) {
          if (key === 'engageMaxDrop') span.textContent = `Engage Chest Drop (≤ ${this.vrConfig.engageMaxDrop.toFixed(2)}× shW)`
          else if (key === 'releaseDrop') span.textContent = `Release Drop (≥ ${this.vrConfig.releaseDrop.toFixed(2)}× shW)`
          else if (key === 'slideTravelBody') span.textContent = `Slide Travel to Switch (${this.vrConfig.slideTravelBody.toFixed(2)}× shW)`
          else if (key === 'deadzoneBody') span.textContent = `Start Deadzone (${this.vrConfig.deadzoneBody.toFixed(2)}× shW)`
          else if (key === 'releaseGraceMs') span.textContent = `Release Grace (${this.vrConfig.releaseGraceMs} ms)`
        }
      })
    })
  }

  private stepVrMode(now: number, dtMs: number) {
    if (!this.vrMode || !this.lastFrame) return
    const players = this.lastFrame.players
    const sw = this.vrDetector.update(this.lastFrame, now, this.solo)
    this.vrLastUpdate = sw
    const readyPlayers = sw.mode === 'engaged' && sw.zoneProgress > 0.1 ? { P1: null, P2: players.P2 } : players
    const rs = this.vrReadiness.update(readyPlayers, now, this.solo)
    this.vrHandProgress = { P1: rs.lanes.P1.progress, P2: rs.lanes.P2.progress }
    const handLatched = rs.lanes.P1.latched && (this.solo || rs.lanes.P2.latched)

    if (sw.swipe) {
      this.vrCardIdx = (this.vrCardIdx + (sw.swipe === 'next' ? 1 : -1) + GAME_ORDER.length) % GAME_ORDER.length
      const nextGame = GAMES[GAME_ORDER[this.vrCardIdx]]
      this.vrReadiness.reset()
      this.vrFlash = {
        label: sw.swipe === 'next' ? `NEXT ▶ ${nextGame.title}` : `◀ PREV ${nextGame.title}`,
        color: GREEN,
        dir: sw.swipe,
        untilMs: now + 550,
      }
      this.vrEvents.push({
        atMs: Math.round(now),
        dir: sw.swipe,
        lane: 'P1',
        clutchHand: sw.clutchHand,
        leftElbowDrop: Number(sw.leftElbowDrop.toFixed(2)),
        rightElbowDrop: Number(sw.rightElbowDrop.toFixed(2)),
        cardAfter: nextGame.title,
      })
      if (this.vrEvents.length > 100) this.vrEvents.shift()
      if (this.vrRoutineStage !== 'running') {
        this.audio.playSfx('good')
      }
    } else if (handLatched) {
      const curGame = GAMES[GAME_ORDER[this.vrCardIdx]]
      this.vrReadiness.reset()
      this.vrFlash = {
        label: `✋ ENTERED ${curGame.title.toUpperCase()}!`,
        color: GREEN,
        dir: 'enter',
        untilMs: now + 900,
      }
      this.vrEvents.push({
        atMs: Math.round(now),
        dir: 'hand-up',
        lane: 'P1',
        clutchHand: null,
        leftElbowDrop: Number(sw.leftElbowDrop.toFixed(2)),
        rightElbowDrop: Number(sw.rightElbowDrop.toFixed(2)),
        cardAfter: curGame.title,
      })
      if (this.vrRoutineStage !== 'running') {
        this.audio.playSfx('ready')
      }
    }

    // Guided VR Training Routine state machine
    if (this.vrRoutineStage === 'idle' || this.vrRoutineStage === 'summary') return
    if (this.vrRoutineStage === 'flash') {
      this.vrRoutineElapsedMs += dtMs
      if (this.vrRoutineElapsedMs >= ROUTINE_FLASH_MS) {
        this.vrRoutineIdx += 1
        if (this.vrRoutineIdx >= VR_ROUTINE_STEPS.length) {
          this.vrRoutineStage = 'summary'
          const passedCount = this.vrRoutineResults.filter((r) => r.passed).length
          this.audio.playSfx(passedCount === VR_ROUTINE_STEPS.length ? 'perfect' : 'ready')
          this.audio.speak(`VR routine complete! ${passedCount} of ${VR_ROUTINE_STEPS.length} passed.`)
          this.updateRoutineSummaryBar()
          this.renderControls()
        } else {
          this.vrRoutineStage = 'running'
          this.vrRoutineElapsedMs = 0
          this.vrDetector.reset()
          this.vrReadiness.reset()
          this.resetVrStepTrackers()
          this.audio.playSfx('countdown')
          this.audio.speak(VR_ROUTINE_STEPS[this.vrRoutineIdx].voice)
        }
      }
      return
    }

    const def = VR_ROUTINE_STEPS[this.vrRoutineIdx]
    this.vrRoutineElapsedMs += dtMs
    if (sw.zoneProgress > this.vrStepPeakProgress) this.vrStepPeakProgress = sw.zoneProgress

    let finished = false
    let passed = false
    let note = ''

    if (def.expect === 'next' || def.expect === 'prev') {
      if (sw.swipe === def.expect) {
        finished = true
        passed = true
        note = `Clean ${def.expect === 'next' ? 'RIGHT ▶' : 'LEFT ◀'} trigger in ${(this.vrRoutineElapsedMs / 1000).toFixed(1)}s`
      } else if (sw.swipe && sw.swipe !== def.expect) {
        this.vrStepFalseTriggers += 1
      } else if (this.vrRoutineElapsedMs >= def.durationMs) {
        finished = true
        passed = false
        note = `Did not complete ${def.expect.toUpperCase()} arrow (peak fill ${Math.round(this.vrStepPeakProgress * 100)}%)`
      }
    } else if (def.expect === 'hand-up') {
      if (sw.swipe) this.vrStepFalseTriggers += 1
      if (handLatched) {
        finished = true
        passed = this.vrStepFalseTriggers === 0
        note = passed ? 'Clean hand-up enter (0 side triggers)' : `Entered, but hit side arrow ${this.vrStepFalseTriggers}×`
      } else if (this.vrRoutineElapsedMs >= def.durationMs) {
        finished = true
        passed = false
        note = `Hand-up reached ${Math.round(this.vrHandProgress.P1 * 100)}%`
      }
    } else if (def.expect === 'idle') {
      if (sw.swipe) this.vrStepFalseTriggers += 1
      if (this.vrRoutineElapsedMs >= def.durationMs) {
        finished = true
        passed = this.vrStepFalseTriggers === 0
        note = passed ? 'Zero false triggers while idle' : `Triggered ${this.vrStepFalseTriggers} false arrow(s)`
      }
    }

    if (finished) {
      const res: VrRoutineResult = {
        id: def.id,
        title: def.title,
        expect: def.expect,
        passed,
        elapsedMs: Math.round(this.vrRoutineElapsedMs),
        peakZoneProgress: Number(this.vrStepPeakProgress.toFixed(2)),
        falseTriggers: this.vrStepFalseTriggers,
        note,
      }
      this.vrRoutineResults.push(res)
      this.vrRoutineLastFlash = res
      this.vrRoutineStage = 'flash'
      this.vrRoutineElapsedMs = 0
      this.audio.playSfx(passed ? 'perfect' : 'miss')
      this.audio.speak(passed ? `${def.title} passed!` : `${def.title} failed.`)
    }
  }

  private selectTestPose(idx: number) {
    const n = TEST_POSES.length
    this.testPoseIdx = ((idx % n) + n) % n
    this.testHoldMs = { P1: 0, P2: 0 }
    this.testHistory = []
    this.testPeak = 0
    this.renderControls()
  }

  private updateCalBanner() {
    if (!this.calibrating || this.calQueue.length === 0) {
      this.calBannerEl.hidden = true
      return
    }
    const activeLane = this.calQueue[0]
    const name = this.playerNameForLane(activeLane)
    this.calBannerEl.hidden = false
    let msg = ''
    if (this.calStage === 'wait-hand') {
      msg = `${name}: Raise one hand above shoulder to calibrate next`
    } else {
      const s = this.calibrators[activeLane].status()
      msg = `${name}: ${s.prompt ? PROMPT_TEXT[s.prompt] : 'Hold still'} (${Math.round(s.progress * 100)}%)`
    }
    this.calBannerEl.innerHTML = `
      <div class="camlab-cal-pill ${activeLane === 'P2' ? 'p2' : ''}">
        <span>${msg}</span>
        ${
          this.calStage === 'wait-hand'
            ? `<button class="btn btn-primary" style="min-height:30px;padding:3px 10px;font-size:12px;" data-lab-start-next>Start ${name} Now</button>`
            : ''
        }
        <button class="btn" style="min-height:30px;padding:3px 10px;font-size:12px;" data-lab-cancel-cal>Cancel</button>
      </div>
    `
    this.calBannerEl.querySelector('[data-lab-start-next]')?.addEventListener('click', () => {
      this.calStage = 'calibrating'
      this.calWaitHandMs = 0
      this.calLastPhase = 'relaxed'
      this.calSpokeHold = false
      this.calBipCount = 0
      this.audio.playSfx('ready')
      this.audio.speak(`${name}, stand relaxed.`)
      this.updateCalBanner()
    })
    this.calBannerEl.querySelector('[data-lab-cancel-cal]')?.addEventListener('click', () => {
      this.calibrating = false
      this.calQueue = []
      this.audio.stopSpeaking()
      this.renderControls()
      this.updateCalBanner()
    })
  }

  private renderControls() {
    const camOn = this.camera.isActive
    const zoomCaps = this.camera.zoomCapabilities
    const zoomVal = this.camera.zoomValue ?? zoomCaps?.min ?? 1
    const canTest = camOn && this.hasCalibration

    this.topEl.innerHTML = `
      <strong style="color:${P1_COLOR};letter-spacing:0.05em;">📷 CAMERA LAB</strong>
      <button class="btn ${camOn ? 'btn-danger' : 'btn-primary'}" style="min-height:34px;padding:4px 12px;" data-lab="cam">
        ${this.loadingModel ? 'Loading model…' : camOn ? 'Stop Camera' : 'Enable Camera'}
      </button>
      <div class="seg-group">
        <button class="seg-btn" style="min-height:32px;padding:3px 10px;" data-lab-p="1" aria-pressed="${this.solo}">1P</button>
        <button class="seg-btn" style="min-height:32px;padding:3px 10px;" data-lab-p="2" aria-pressed="${!this.solo}">2P</button>
      </div>
      <label class="toggle-label" style="font-size:12px;" title="Calibrate head-to-hips and enable Lower-Body Inference when below-the-knees is off-screen">
        <input type="checkbox" data-lab="smallRoom" ${this.smallRoom ? 'checked' : ''} /> Small Room (+Leg Infer)
      </label>
      <label class="toggle-label" style="font-size:12px;">
        <input type="checkbox" data-lab="tallFrame" ${this.tallFrame ? 'checked' : ''} /> Tall 4:3
      </label>
      <select data-lab="model" style="min-height:32px;padding:2px 8px;border-radius:8px;background:#0f172a;color:#f8fafc;border:1px solid rgba(148,163,184,0.35);">
        <option value="full" ${this.modelVariant === 'full' ? 'selected' : ''}>Model: Full</option>
        <option value="lite" ${this.modelVariant === 'lite' ? 'selected' : ''}>Model: Lite</option>
      </select>
      <select data-lab="filterMode" title="Overlapping smoothing algorithms" style="min-height:32px;padding:2px 8px;border-radius:8px;background:#0f172a;color:#a7f3d0;border:1px solid rgba(52,211,153,0.45);">
        <option value="one-euro" ${this.filterMode === 'one-euro' ? 'selected' : ''}>Filter: One-Euro Adaptive</option>
        <option value="ema" ${this.filterMode === 'ema' ? 'selected' : ''}>Filter: Legacy EMA</option>
      </select>
      <select data-lab="inputMode" title="Overlapping inference frame modes" style="min-height:32px;padding:2px 8px;border-radius:8px;background:#0f172a;color:#7dd3fc;border:1px solid rgba(34,229,255,0.45);">
        <option value="full" ${this.inputMode === 'full' ? 'selected' : ''}>Input: Full Frame</option>
        <option value="roi" ${this.inputMode === 'roi' ? 'selected' : ''}>Input: Dynamic ROI Crop</option>
      </select>
      <label class="toggle-label" style="font-size:12px;" title="Use free MediaPipe 3D worldLandmarks for forward Z-punches">
        <input type="checkbox" data-lab="depth3d" ${this.useDepth3d ? 'checked' : ''} /> 3D Depth
      </label>
      <label class="toggle-label" style="font-size:12px;" title="Quietly adapt standing height/scale when you step closer or farther">
        <input type="checkbox" data-lab="autoScale" ${this.useAutoScale ? 'checked' : ''} /> Auto-Scale
      </label>
      <label class="toggle-label" style="font-size:12px;" title="Reject single-frame impossible landmark glitches">
        <input type="checkbox" data-lab="antiTeleport" ${this.useAntiTeleport ? 'checked' : ''} /> Anti-Teleport
      </label>
      <label class="toggle-label" style="font-size:12px;" title="Compensate vertical duck/jump thresholds for tilted laptop/phone cameras">
        <input type="checkbox" data-lab="tiltComp" ${this.useTiltComp ? 'checked' : ''} /> Tilt Comp
      </label>
      ${
        this.devices.length > 1
          ? `<select data-lab="device" style="min-height:32px;padding:2px 8px;border-radius:8px;background:#0f172a;color:#f8fafc;border:1px solid rgba(148,163,184,0.35);">
              ${this.devices.map((d) => `<option value="${d.deviceId}" ${d.deviceId === this.camera.deviceId ? 'selected' : ''}>${d.label}</option>`).join('')}
            </select>`
          : ''
      }
      ${
        camOn && zoomCaps
          ? `<label style="display:inline-flex;align-items:center;gap:6px;font-weight:800;color:${P1_COLOR};">
              Zoom
              <input type="range" data-lab="zoom" min="${zoomCaps.min}" max="${zoomCaps.max}" step="${zoomCaps.step}" value="${zoomVal}" style="width:90px;" />
              <span data-lab-zoom-val>${zoomVal.toFixed(1)}×</span>
            </label>`
          : ''
      }
      <button class="btn" style="min-height:34px;padding:4px 12px;border-color:${GOLD};color:${GOLD};" data-lab="cal" ${camOn ? '' : 'disabled'}>
        ${this.calibrating ? 'Restart Calibrate' : 'Calibrate'}
      </button>
      <button class="btn ${this.routineStage !== 'idle' ? 'btn-primary' : ''}" style="min-height:34px;padding:4px 12px;border-color:${P1_COLOR};color:${this.routineStage !== 'idle' ? '#020617' : P1_COLOR};" data-lab="routine" ${canTest ? '' : 'disabled'}>
        ${this.routineStage !== 'idle' ? '🧪 Stop Routine' : '🧪 Test Routine'}
      </button>
      <button class="btn ${this.testMode ? 'btn-primary' : ''}" style="min-height:34px;padding:4px 12px;border-color:${GREEN};color:${this.testMode ? '#020617' : GREEN};" data-lab="test" ${canTest ? '' : 'disabled'}>
        ${this.testMode ? '🎯 Pose Test: ON' : '🎯 Pose Test'}
      </button>
      <button class="btn ${this.vrMode ? 'btn-primary' : ''}" style="min-height:34px;padding:4px 12px;border-color:${VIOLET};color:${this.vrMode ? '#020617' : '#e9d5ff'};${this.vrMode ? `background:${VIOLET};` : ''}" data-lab="vr" ${camOn ? '' : 'disabled'}>
        ${this.vrMode ? '🥽 VR Browse: ON' : '🥽 VR Browse'}
      </button>
      ${
        this.vrMode
          ? `
            <button class="btn ${this.vrRoutineStage !== 'idle' ? 'btn-primary' : ''}" style="min-height:32px;padding:3px 10px;border-color:${GOLD};color:${this.vrRoutineStage !== 'idle' ? '#020617' : GOLD};${this.vrRoutineStage !== 'idle' ? `background:${GOLD};` : ''}" data-lab="vrRoutine">
              ${this.vrRoutineStage !== 'idle' ? '⏹ Stop VR Routine' : '▶ Start VR Routine'}
            </button>
            <button class="btn" style="min-height:32px;padding:3px 10px;border-color:${GREEN};color:${GREEN};" data-lab="vrExport">
              ⬇ VR Log JSON
            </button>
          `
          : ''
      }
      ${
        this.testMode
          ? `
            <button class="btn" style="min-height:32px;padding:2px 8px;" data-lab="prevPose" title="Previous pose">◀</button>
            <select data-lab="pose" style="min-height:32px;padding:2px 8px;border-radius:8px;background:#0f172a;color:#f8fafc;border:1px solid rgba(52,211,153,0.5);">
              ${TEST_POSES.map((p, i) => `<option value="${i}" ${i === this.testPoseIdx ? 'selected' : ''}>Pose: ${p.name}</option>`).join('')}
            </select>
            <button class="btn" style="min-height:32px;padding:2px 8px;" data-lab="nextPose" title="Next pose">▶</button>
            <label class="toggle-label" style="font-size:12px;">
              <input type="checkbox" data-lab="autoCycle" ${this.testAutoCycle ? 'checked' : ''} /> Auto-Cycle
            </label>
            <label class="toggle-label" style="font-size:12px;">
              <input type="checkbox" data-lab="upperOnly" ${this.testUpperOnly ? 'checked' : ''} /> Upper Only
            </label>
          `
          : ''
      }
      <button class="btn" style="min-height:34px;padding:4px 12px;" data-lab="snap" ${camOn ? '' : 'disabled'}>📸 Log Sample</button>
      <a class="btn" href="./train" style="min-height:34px;padding:4px 10px;text-decoration:none;border-color:${VIOLET};color:${VIOLET};">🎓 Train</a>
      <a class="btn" href="./" style="min-height:34px;padding:4px 10px;text-decoration:none;margin-left:auto;">← App</a>
    `

    this.topEl.querySelector('[data-lab="cam"]')?.addEventListener('click', () => {
      if (this.camera.isActive) {
        this.camera.stop()
        this.calibrating = false
        this.testMode = false
        this.vrMode = false
        this.vrRoutineStage = 'idle'
        this.renderVrTunePanel()
        this.audio.stopSpeaking()
        this.lastFrame = null
        this.renderControls()
        this.updateCalBanner()
        this.updateRoutineSummaryBar()
      } else {
        void this.startCamera()
      }
    })
    this.topEl.querySelectorAll<HTMLElement>('[data-lab-p]').forEach((b) =>
      b.addEventListener('click', () => {
        this.solo = b.dataset.labP === '1'
        this.laneTracker.reset()
        this.calibrations = {}
        this.calibrating = false
        this.testMode = false
        this.renderControls()
        this.updateCalBanner()
      }),
    )
    this.topEl.querySelector<HTMLInputElement>('[data-lab="smallRoom"]')?.addEventListener('change', (e) => {
      this.smallRoom = (e.target as HTMLInputElement).checked
      if (!this.smallRoom) {
        this.inferredState = {}
        this.inferredJointSet = { P1: new Set(), P2: new Set() }
      }
      if (this.calibrating) this.startCalibration()
      this.renderControls()
    })
    this.topEl.querySelector<HTMLInputElement>('[data-lab="tallFrame"]')?.addEventListener('change', (e) => {
      this.tallFrame = (e.target as HTMLInputElement).checked
      if (this.camera.isActive) void this.startCamera(this.camera.deviceId ?? undefined)
    })
    this.topEl.querySelector<HTMLSelectElement>('[data-lab="model"]')?.addEventListener('change', (e) => {
      this.modelVariant = (e.target as HTMLSelectElement).value as 'full' | 'lite'
      if (this.camera.isActive) void this.ensureProvider()
    })
    this.topEl.querySelector<HTMLSelectElement>('[data-lab="filterMode"]')?.addEventListener('change', (e) => {
      this.filterMode = (e.target as HTMLSelectElement).value as 'ema' | 'one-euro'
      this.filters.P1.reset()
      this.filters.P2.reset()
      this.oneEuroFilters.P1.reset()
      this.oneEuroFilters.P2.reset()
      this.jitterEmaPx = 0
    })
    this.topEl.querySelector<HTMLSelectElement>('[data-lab="inputMode"]')?.addEventListener('change', (e) => {
      this.inputMode = (e.target as HTMLSelectElement).value as 'full' | 'roi'
      if (this.inputMode === 'full') {
        this.activeRoi = null
        this.provider?.setDynamicRoi(null)
      }
    })
    this.topEl.querySelector<HTMLInputElement>('[data-lab="depth3d"]')?.addEventListener('change', (e) => {
      this.useDepth3d = (e.target as HTMLInputElement).checked
    })
    this.topEl.querySelector<HTMLInputElement>('[data-lab="autoScale"]')?.addEventListener('change', (e) => {
      this.useAutoScale = (e.target as HTMLInputElement).checked
      if (!this.useAutoScale) {
        this.adaptedCalibrations = {}
        this.autoScale.P1.reset()
        this.autoScale.P2.reset()
      }
    })
    this.topEl.querySelector<HTMLInputElement>('[data-lab="antiTeleport"]')?.addEventListener('change', (e) => {
      this.useAntiTeleport = (e.target as HTMLInputElement).checked
      if (!this.useAntiTeleport) {
        this.antiTeleport.P1.reset()
        this.antiTeleport.P2.reset()
      }
    })
    this.topEl.querySelector<HTMLInputElement>('[data-lab="tiltComp"]')?.addEventListener('change', (e) => {
      this.useTiltComp = (e.target as HTMLInputElement).checked
    })
    this.topEl.querySelector<HTMLSelectElement>('[data-lab="device"]')?.addEventListener('change', (e) => {
      void this.startCamera((e.target as HTMLSelectElement).value)
    })
    const zoomInput = this.topEl.querySelector<HTMLInputElement>('[data-lab="zoom"]')
    const zoomLbl = this.topEl.querySelector<HTMLElement>('[data-lab-zoom-val]')
    zoomInput?.addEventListener('input', () => {
      const v = Number(zoomInput.value)
      if (zoomLbl) zoomLbl.textContent = `${v.toFixed(1)}×`
      void this.camera.setZoom(v)
    })
    this.topEl.querySelector('[data-lab="cal"]')?.addEventListener('click', () => this.startCalibration())
    this.topEl.querySelector('[data-lab="routine"]')?.addEventListener('click', () => {
      if (this.routineStage !== 'idle') this.stopTestRoutine()
      else this.startTestRoutine()
    })
    this.topEl.querySelector('[data-lab="test"]')?.addEventListener('click', () => this.enterTestMode(!this.testMode))
    this.topEl.querySelector('[data-lab="vr"]')?.addEventListener('click', () => this.enterVrMode(!this.vrMode))
    this.topEl.querySelector('[data-lab="vrRoutine"]')?.addEventListener('click', () => {
      if (this.vrRoutineStage !== 'idle') this.stopVrRoutine()
      else this.startVrRoutine()
    })
    this.topEl.querySelector('[data-lab="vrExport"]')?.addEventListener('click', () => this.downloadVrLogJson())
    this.topEl.querySelector('[data-lab="prevPose"]')?.addEventListener('click', () => this.selectTestPose(this.testPoseIdx - 1))
    this.topEl.querySelector('[data-lab="nextPose"]')?.addEventListener('click', () => this.selectTestPose(this.testPoseIdx + 1))
    this.topEl.querySelector<HTMLSelectElement>('[data-lab="pose"]')?.addEventListener('change', (e) => {
      this.selectTestPose(Number((e.target as HTMLSelectElement).value))
    })
    this.topEl.querySelector<HTMLInputElement>('[data-lab="autoCycle"]')?.addEventListener('change', (e) => {
      this.testAutoCycle = (e.target as HTMLInputElement).checked
    })
    this.topEl.querySelector<HTMLInputElement>('[data-lab="upperOnly"]')?.addEventListener('change', (e) => {
      this.testUpperOnly = (e.target as HTMLInputElement).checked
      this.testHistory = []
      this.testPeak = 0
    })
    this.topEl.querySelector('[data-lab="snap"]')?.addEventListener('click', () => this.recordSpaceSample())
  }

  private computeLiveMetrics() {
    const pf = this.lastFrame?.players.P1 ?? null
    const st = this.provider?.status()
    let visibleCount = 0
    let bodyFillPct = 0
    let estDistM = 0
    let issue: string | null = 'no-pose'
    let headMarginPct = 0
    let ankleMarginPct = 0

    if (pf && pf.valid) {
      for (const jn of JOINTS) {
        if (pf.j[jn].ok) visibleCount += 1
      }
      issue = framingIssue('P1', pf.j, this.frameW, this.frameH, 0.03, this.solo, this.smallRoom)
      const noseY = pf.j.nose.ok ? pf.j.nose.y : null
      const hipY = pf.j.lHip.ok && pf.j.rHip.ok ? (pf.j.lHip.y + pf.j.rHip.y) / 2 : null
      const ankleY = pf.j.lAnkle.ok && pf.j.rAnkle.ok ? (pf.j.lAnkle.y + pf.j.rAnkle.y) / 2 : null
      if (noseY !== null) headMarginPct = Math.round((noseY / this.frameH) * 100)
      if (ankleY !== null) ankleMarginPct = Math.round(((this.frameH - ankleY) / this.frameH) * 100)
      const bodyPx =
        noseY !== null && ankleY !== null
          ? Math.max(40, ankleY - noseY)
          : noseY !== null && hipY !== null
            ? Math.max(40, (hipY - noseY) / 0.46)
            : 0
      if (bodyPx > 0) {
        bodyFillPct = Math.round((bodyPx / this.frameH) * 100)
        // Approximate distance assuming ~1.70 m standing height & ~52° vertical webcam FOV
        const vFovRad = (52 * Math.PI) / 180
        estDistM = Math.round((1.7 / (2 * Math.tan(vFovRad / 2) * (bodyPx / this.frameH))) * 10) / 10
      }
    }
    return {
      pf,
      visibleCount,
      bodyFillPct,
      estDistM,
      issue,
      headMarginPct,
      ankleMarginPct,
      poseHz: st?.poseHz ?? 0,
      inferenceMs: st?.inferenceMs ?? 0,
    }
  }

  private recordSpaceSample() {
    const m = this.computeLiveMetrics()
    const acc = this.testMode && this.testSim.P1?.score != null ? Math.round(this.testSim.P1.score) : null
    this.sampleSeq += 1
    this.samples.unshift({
      id: this.sampleSeq,
      time: new Date().toLocaleTimeString([], { hour12: false }),
      res: `${this.frameW}×${this.frameH}`,
      mode: `${this.solo ? '1P' : '2P'}${this.smallRoom ? '·SR' : ''}${this.tallFrame ? '·4:3' : ''}`,
      bodyFillPct: m.bodyFillPct,
      estDistM: m.estDistM,
      visibleJoints: m.visibleCount,
      accuracyPct: acc,
      issue: m.issue ?? 'OK',
      poseHz: m.poseHz,
    })
    if (this.samples.length > 12) this.samples.pop()
    this.renderTelemetry()
  }

  private stepCalibration(now: number, dtMs: number) {
    if (!this.calibrating || !this.lastFrame) return
    const activeLane = this.calQueue[0]
    if (!activeLane) {
      this.calibrating = false
      this.enterTestMode(true)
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
          this.audio.speak(`${this.playerNameForLane(activeLane)}, stand relaxed.`)
          this.updateCalBanner()
        }
      } else {
        this.calWaitHandMs = Math.max(0, this.calWaitHandMs - dtMs * 2)
      }
      return
    }

    const cal = this.calibrators[activeLane]
    const st = cal.update(this.lastFrame.players[activeLane], now, this.frameW, this.frameH, this.solo, this.smallRoom)

    // Identical voice cue ("Hold still") + rhythmic bips (bip, bip, bip...)
    if (st.phase !== 'done') {
      if (st.progress > 0.05 && !this.calSpokeHold) {
        this.calSpokeHold = true
        this.audio.speak('Hold still')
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

    // Identical phase transition -> long "beeeep!" + announce next posture
    if (st.phase !== this.calLastPhase) {
      this.audio.playSfx('cal-beep')
      this.calLastPhase = st.phase
      this.calSpokeHold = false
      this.calBipCount = 0
      if (st.phase === 'wide') {
        this.audio.speak(st.reduced ? 'Bend elbows slightly' : 'Arms wide')
      } else if (st.phase === 'overhead') {
        this.audio.speak('Hands overhead')
      }
    }

    if (st.phase === 'done') {
      const res = cal.result(this.frameW, this.frameH, this.smallRoom)
      if (res) this.calibrations[activeLane] = res
      this.calQueue.shift()
      if (this.calQueue.length > 0) {
        const nextLane = this.calQueue[0]
        this.calStage = 'wait-hand'
        this.calWaitHandMs = 0
        this.audio.speak(`${this.playerNameForLane(activeLane)} ready! ${this.playerNameForLane(nextLane)}, raise your hand to calibrate.`)
        this.updateCalBanner()
      } else {
        this.calibrating = false
        this.audio.speak('Calibration complete! Live accuracy test mode ready.')
        this.enterTestMode(true)
      }
    }
  }

  private effectiveCal(lane: Lane): Calibration | undefined {
    return this.useAutoScale ? (this.adaptedCalibrations[lane] ?? this.calibrations[lane]) : this.calibrations[lane]
  }

  private stepTestRoutine(now: number, dtMs: number) {
    if (this.routineStage === 'idle' || this.routineStage === 'summary') return
    const cal = this.effectiveCal('P1')
    const pf = this.lastFrame?.players.P1
    if (!cal) return

    if (this.routineStage === 'flash') {
      this.routineElapsedMs += dtMs
      if (this.routineElapsedMs >= ROUTINE_FLASH_MS) {
        this.routineIdx += 1
        if (this.routineIdx >= ROUTINE_STEPS.length) {
          this.routineStage = 'summary'
          const passedCount = this.routineResults.filter((r) => r.passed).length
          this.audio.playSfx('finish')
          this.audio.speak(`Test routine complete! ${passedCount} of ${ROUTINE_STEPS.length} movements worked.`)
          this.updateRoutineSummaryBar()
          this.renderControls()
        } else {
          this.routineStage = 'running'
          this.routineElapsedMs = 0
          this.routineLivePct = 0
          this.routinePeakPct = 0
          this.routineFeedback = ROUTINE_STEPS[this.routineIdx].cue
          this.routineClipNote = ''
          this.routinePrevWrists = null
          this.routineStepMinVisible = 13
          this.routineStepMaxInferred = 0
          this.routineStepPeakReachCm = 0
          this.audio.speak(`Next: ${ROUTINE_STEPS[this.routineIdx].voice}`)
        }
      }
      return
    }

    // Running an active movement test step
    this.routineElapsedMs += dtMs
    const def = ROUTINE_STEPS[this.routineIdx]
    const standNoseY = cal.F - cal.H

    let pct = 0
    let feedback = def.cue
    let clip = ''

    if (pf && pf.valid) {
      const j = pf.j
      const visCount = JOINTS.filter((jn) => j[jn].ok).length
      if (visCount < this.routineStepMinVisible) this.routineStepMinVisible = visCount
      const infCount = this.inferredJointSet.P1.size
      if (infCount > this.routineStepMaxInferred) this.routineStepMaxInferred = infCount
      const reachCm = Math.round(this.depthTilt.forwardReachM * 100)
      if (reachCm > this.routineStepPeakReachCm) this.routineStepPeakReachCm = reachCm

      const mx = this.frameW * 0.03
      const my = this.frameH * 0.03
      if (j.nose.ok && j.nose.y < my) clip = 'Head clipped top'
      else if (j.lWrist.ok && (j.lWrist.x < mx || j.lWrist.x > this.frameW - mx)) clip = 'Left hand clipped edge'
      else if (j.rWrist.ok && (j.rWrist.x < mx || j.rWrist.x > this.frameW - mx)) clip = 'Right hand clipped edge'

      const hipX = j.lHip.ok && j.rHip.ok ? (j.lHip.x + j.rHip.x) / 2 : null
      const hipY = j.lHip.ok && j.rHip.ok ? (j.lHip.y + j.rHip.y) / 2 : null
      const vComp = this.useTiltComp ? this.depthTilt.verticalComp : 1

      switch (def.id) {
        case 'duck': {
          if (j.nose.ok) {
            const dropFrac = ((j.nose.y - standNoseY) / cal.H) * vComp
            pct = Math.max(0, Math.min(100, Math.round((dropFrac / 0.16) * 100)))
            feedback = pct >= 100 ? 'DUCK DETECTED!' : pct >= 55 ? 'DROP A LITTLE LOWER!' : 'CROUCH DOWN LOW'
          } else {
            feedback = 'KEEP HEAD IN VIEW'
          }
          break
        }
        case 'squat': {
          if (hipY !== null) {
            const hipDropFrac = ((hipY - cal.neutralHipY) / cal.H) * vComp
            pct = Math.max(0, Math.min(100, Math.round((hipDropFrac / 0.095) * 100)))
            feedback = pct >= 100 ? 'SQUAT DETECTED!' : pct >= 55 ? 'BEND KNEES LOWER!' : 'DROP YOUR HIPS INTO A SQUAT'
          } else {
            feedback = 'KEEP HIPS IN VIEW'
          }
          break
        }
        case 'jump': {
          if (hipY !== null) {
            const liftFrac = ((cal.neutralHipY - hipY) / cal.H) * vComp
            const hipVelY = pf.vel.lHip && pf.vel.rHip ? (pf.vel.lHip.y + pf.vel.rHip.y) / 2 : 0
            // Prevent false-triggering in <250ms when simply standing up from SQUAT
            const readyToJump = this.routineElapsedMs >= 250 || hipVelY < -cal.H * 0.28
            pct = readyToJump ? Math.max(0, Math.min(100, Math.round((liftFrac / 0.055) * 100))) : 0
            feedback = pct >= 100 ? 'JUMP DETECTED!' : pct >= 50 ? 'HIGHER!' : 'JUMP OFF THE FLOOR'
          } else {
            feedback = 'KEEP HIPS IN VIEW'
          }
          break
        }
        case 'step-left': {
          if (hipX !== null) {
            const shiftFrac = (cal.neutralHipX - hipX) / cal.H
            pct = Math.max(0, Math.min(100, Math.round((shiftFrac / 0.18) * 100)))
            feedback = pct >= 100 ? 'STEP LEFT WORKED!' : pct >= 50 ? 'ONE MORE STEP LEFT' : 'STEP TO YOUR LEFT'
          }
          break
        }
        case 'step-right': {
          if (hipX !== null) {
            const shiftFrac = (hipX - cal.neutralHipX) / cal.H
            pct = Math.max(0, Math.min(100, Math.round((shiftFrac / 0.18) * 100)))
            feedback = pct >= 100 ? 'STEP RIGHT WORKED!' : pct >= 50 ? 'ONE MORE STEP RIGHT' : 'STEP TO YOUR RIGHT'
          }
          break
        }
        case 'high-reach': {
          if (j.nose.ok && j.lWrist.ok && j.rWrist.ok) {
            const targetY = j.nose.y - cal.H * 0.08
            const maxWristY = Math.max(j.lWrist.y, j.rWrist.y)
            const span = Math.max(20, cal.H * 0.35)
            const raw = 1 - (maxWristY - targetY) / span
            pct = Math.max(0, Math.min(100, Math.round(raw * 100)))
            feedback = pct >= 100 ? 'HIGH REACH WORKED!' : 'RAISE BOTH HANDS ABOVE HEAD'
          } else {
            feedback = 'BOTH HANDS MUST BE VISIBLE'
            clip = clip || 'Hands out of top frame'
          }
          break
        }
        case 'wide-arms': {
          if (j.lWrist.ok && j.rWrist.ok) {
            const sep = Math.abs(j.lWrist.x - j.rWrist.x)
            pct = Math.max(0, Math.min(100, Math.round((sep / (2.5 * cal.W)) * 100)))
            feedback = pct >= 100 ? 'WIDE ARMS WORKED!' : 'STRETCH ARMS OUT WIDER'
          } else {
            feedback = 'KEEP BOTH HANDS IN FRAME'
            clip = clip || 'Hands clipped side edges'
          }
          break
        }
        case 'punch': {
          const curL = j.lWrist.ok ? { x: j.lWrist.x, y: j.lWrist.y } : null
          const curR = j.rWrist.ok ? { x: j.rWrist.x, y: j.rWrist.y } : null
          if (this.routinePrevWrists && now > this.routinePrevWrists.t) {
            const dtS = Math.max(0.016, (now - this.routinePrevWrists.t) / 1000)
            let speedPx = 0
            if (curL && this.routinePrevWrists.l) {
              speedPx = Math.max(speedPx, Math.hypot(curL.x - this.routinePrevWrists.l.x, curL.y - this.routinePrevWrists.l.y) / dtS)
            }
            if (curR && this.routinePrevWrists.r) {
              speedPx = Math.max(speedPx, Math.hypot(curR.x - this.routinePrevWrists.r.x, curR.y - this.routinePrevWrists.r.y) / dtS)
            }
            const speedH = speedPx / cal.H
            const speedPct = Math.max(0, Math.min(100, Math.round((speedH / 1.35) * 100)))
            const zPct = this.useDepth3d && this.depthTilt.hasWorld ? this.depthTilt.zPunchPct : 0
            pct = Math.max(speedPct, zPct)
            feedback =
              pct >= 100
                ? zPct >= 100 && zPct > speedPct
                  ? '3D FORWARD PUNCH DETECTED!'
                  : 'PUNCH DETECTED!'
                : 'THROW A FASTER PUNCH!'
          }
          this.routinePrevWrists = { l: curL, r: curR, t: now }
          break
        }
      }
    } else {
      feedback = 'STEP BACK INTO VIEW'
    }

    this.routineLivePct = pct
    if (pct > this.routinePeakPct) this.routinePeakPct = pct
    this.routineFeedback = feedback
    if (clip) this.routineClipNote = clip

    const passed = pct >= 100
    const timedOut = this.routineElapsedMs >= ROUTINE_STEP_MS
    if (passed || timedOut) {
      const res: RoutineResult = {
        id: def.id,
        title: def.title,
        passed,
        peakPct: Math.max(this.routinePeakPct, pct),
        elapsedMs: Math.round(this.routineElapsedMs),
        note: passed ? (this.routineClipNote ? `Worked (${this.routineClipNote})` : 'Clean tracking') : this.routineClipNote || `Reached ${this.routinePeakPct}%`,
        clipNote: this.routineClipNote || null,
        minVisibleJoints: this.routineStepMinVisible,
        maxInferredJoints: this.routineStepMaxInferred,
        peakForwardReachCm: this.routineStepPeakReachCm,
        poseHz: this.provider?.status().poseHz ?? 0,
        jitterPx: Number(this.jitterEmaPx.toFixed(2)),
      }
      this.routineResults.push(res)
      this.routineLastFlash = res
      this.routineStage = 'flash'
      this.routineElapsedMs = 0
      this.audio.playSfx(passed ? 'perfect' : 'miss')
      this.audio.speak(passed ? `${def.title} worked!` : `${def.title} missed.`)
    }
  }

  private stepTestMode(now: number, dtMs: number) {
    if (!this.testMode || !this.lastFrame) return
    const target = TEST_POSES[this.testPoseIdx]
    const segments = this.testUpperOnly ? UPPER_BODY_SEGMENTS : SEGMENT_IDS
    let anyAdvanced = false

    for (const lane of this.solo ? (['P1'] as const) : LANES) {
      const cal = this.effectiveCal(lane)
      const pf = this.lastFrame.players[lane]
      if (!cal || !pf || !pf.valid) {
        this.testSim[lane] = undefined
        this.testHint[lane] = 'Step into view'
        this.testHoldMs[lane] = 0
        continue
      }
      const described = describe(pf.j, cal.H * 0.06)
      const sim = similarity(target.desc, described.desc, {
        ...AR_POSE_OPTS,
        segments,
        minLimbs: this.testUpperOnly ? 3 : AR_POSE_OPTS.minLimbs,
      })
      this.testSim[lane] = sim

      if (sim.weakest) {
        const targetSkel = buildSkeleton(target.desc, dimsOf(cal), { x: cal.neutralHipX, y: cal.neutralHipY })
        const [, endJoint] = SEGMENT_JOINTS[sim.weakest]
        this.testHint[lane] = correctionFor(sim.weakest, targetSkel[endJoint], pf.j[endJoint])
      } else {
        this.testHint[lane] = sim.valid ? 'Great form!' : 'Need clearer limbs'
      }

      if (lane === 'P1' && sim.score !== null) {
        this.testHistory.push({ t: now, score: sim.score })
        while (this.testHistory.length > 0 && now - this.testHistory[0].t > 5000) {
          this.testHistory.shift()
        }
        if (sim.score > this.testPeak) this.testPeak = sim.score
      }

      if (this.testAutoCycle && sim.score !== null && sim.score >= PASS_ACCURACY_PCT) {
        this.testHoldMs[lane] += dtMs
        if (this.testHoldMs[lane] >= HOLD_TO_ADVANCE_MS) {
          anyAdvanced = true
        }
      } else {
        this.testHoldMs[lane] = Math.max(0, this.testHoldMs[lane] - dtMs * 1.8)
      }
    }

    if (anyAdvanced) {
      this.audio.playSfx('perfect')
      this.selectTestPose(this.testPoseIdx + 1)
    }
  }

  private renderTelemetry() {
    const m = this.computeLiveMetrics()
    const cal1 = this.calibrations.P1
    const activeLane = this.calQueue[0] ?? 'P1'
    const calStatus = this.calibrating ? this.calibrators[activeLane].status() : null
    const aspect = (this.frameW / Math.max(1, this.frameH)).toFixed(2)
    const p1Sim = this.testSim.P1
    const liveAcc = p1Sim?.score != null ? Math.round(p1Sim.score) : null
    const avgAcc =
      this.testHistory.length > 0
        ? Math.round(this.testHistory.reduce((s, x) => s + x.score, 0) / this.testHistory.length)
        : null
    const peakAcc = this.testPeak > 0 ? Math.round(this.testPeak) : null
    const accColor = liveAcc === null ? '#94a3b8' : liveAcc >= 80 ? GREEN : liveAcc >= 60 ? GOLD : RED

    const tips: string[] = []
    if (!this.camera.isActive) {
      tips.push('Click Enable Camera above, then click Calibrate to run the exact MOVAFETTI routine.')
    } else if (m.issue === 'step-back') {
      if (!this.smallRoom) tips.push('Tight room? Turn on Small Room Mode (tracks head-to-hips without ankles).')
      if (!this.tallFrame) tips.push('Try Tall 4:3 for +25% more vertical headroom & legroom.')
    } else if (m.issue === 'improve-lighting') {
      tips.push('Low landmark confidence — face a light source and avoid strong backlighting.')
    } else if (m.issue === null && m.pf?.valid) {
      tips.push('✓ Great framing! All required landmarks fit cleanly inside the safe margin.')
    }
    if (this.camera.isActive && !this.camera.zoomCapabilities) {
      tips.push('Fixed-lens camera detected (no hardware zoom). Use Small Room or Tall 4:3 to optimize space.')
    }

    const activeSegments = this.testUpperOnly ? UPPER_BODY_SEGMENTS : SEGMENT_IDS
    const vrNav = this.vrLastUpdate
    const vrCardGame = GAMES[GAME_ORDER[this.vrCardIdx]]

    this.telemetryEl.innerHTML = `
      ${
        this.vrMode
          ? `<div class="camlab-card" style="border-color:${VIOLET};">
              <div style="font-weight:900;color:#e9d5ff;margin-bottom:4px;">🥽 LIVE VR HAND-ARROW TELEMETRY</div>
              <div class="camlab-kv"><span>Driver</span><strong style="color:${P1_COLOR};">P1 ONLY (Single Steer)</strong></div>
              <div class="camlab-kv"><span>Active Card</span><strong style="color:${P1_COLOR};">${this.vrCardIdx + 1}/${GAME_ORDER.length} · ${vrCardGame.title}</strong></div>
              <div class="camlab-kv"><span>Switch State</span><strong style="color:${vrNav?.warning === 'both-elbows' ? GOLD : vrNav?.mode === 'engaged' ? VIOLET : vrNav?.mode === 'locked' ? GREEN : '#94a3b8'};">${vrNav?.warning === 'both-elbows' ? '⚠ BOTH ELBOWS UP (DISABLED)' : vrNav?.mode === 'engaged' ? `⇄ ENGAGED (${vrNav.clutchHand?.toUpperCase()})` : vrNav?.mode === 'locked' ? '✓ LOCKED (PULL HAND BACK)' : 'IDLE'}</strong></div>
              <div class="camlab-kv"><span>Elbow Drop (≤${this.vrConfig.engageMaxDrop.toFixed(2)})</span><strong>L ${(vrNav?.leftElbowDrop ?? 1.2).toFixed(2)}× · R ${(vrNav?.rightElbowDrop ?? 1.2).toFixed(2)}× shW</strong></div>
              <div class="camlab-kv"><span>Slide Animation</span><strong>${Math.round((vrNav?.slideProgress ?? 0) * 100)}%</strong></div>
              <div class="camlab-kv"><span>Pose Latency</span><strong>${m.poseHz} Hz · ${m.inferenceMs.toFixed(1)} ms</strong></div>
              <div class="camlab-kv"><span>Hand-Up Enter</span><strong>P1 ${Math.round(this.vrHandProgress.P1 * 100)}%${this.solo ? '' : ` · P2 ${Math.round(this.vrHandProgress.P2 * 100)}%`}</strong></div>
              <div class="camlab-kv"><span>Logged VR Events</span><strong>${this.vrEvents.length}</strong></div>
            </div>`
          : ''
      }
      ${
        this.testMode
          ? `<div class="camlab-card" style="border-color:${accColor};">
              <div style="font-weight:900;color:${GREEN};margin-bottom:4px;">🎯 LIVE ACCURACY TEST (${TEST_POSES[this.testPoseIdx].name.toUpperCase()})</div>
              <div style="display:flex;align-items:baseline;justify-content:space-between;margin:4px 0 8px;">
                <span style="font-size:34px;font-weight:900;color:${accColor};line-height:1;">${liveAcc !== null ? `${liveAcc}%` : '—'}</span>
                <span style="font-size:11px;color:#cbd5e1;">5s Avg: <strong>${avgAcc !== null ? `${avgAcc}%` : '—'}</strong> · Peak: <strong>${peakAcc !== null ? `${peakAcc}%` : '—'}</strong></span>
              </div>
              <div class="camlab-kv"><span>Live Hint</span><strong style="color:${GOLD};">${this.testHint.P1 ?? '—'}</strong></div>
              <div class="camlab-kv"><span>Grading Mode</span><strong>${this.testUpperOnly ? 'Upper Body (Small Room)' : 'Full Body (9 segments)'}</strong></div>
              <div class="camlab-joints">
                ${activeSegments
                  .map((seg) => {
                    const err = p1Sim?.errors[seg]
                    const cls = err === undefined ? 'bad' : err <= 18 ? 'ok' : err <= 38 ? 'warn' : 'bad'
                    return `<div class="camlab-j ${cls}"><span>${seg}</span><span>${err !== undefined ? `${Math.round(err)}°` : 'MISS'}</span></div>`
                  })
                  .join('')}
              </div>
            </div>`
          : ''
      }

      <div class="camlab-card">
        <div style="font-weight:900;color:${P1_COLOR};margin-bottom:6px;">PHYSICAL SPACE TELEMETRY</div>
        ${
          this.camError
            ? `<div style="color:${RED};font-weight:800;margin-bottom:6px;">${this.camError.message} — ${this.camError.hint}</div>`
            : ''
        }
        <div class="camlab-kv"><span>Camera Stream</span><strong>${this.frameW}×${this.frameH} (${aspect}:1)</strong></div>
        <div class="camlab-kv"><span>Pose Rate / Latency</span><strong>${m.poseHz} Hz · ${m.inferenceMs.toFixed(1)} ms</strong></div>
        <div class="camlab-kv"><span>Body Height Fill</span><strong style="color:${m.bodyFillPct > 92 ? RED : m.bodyFillPct >= 50 ? GREEN : GOLD};">${m.bodyFillPct}% of frame</strong></div>
        <div class="camlab-kv"><span>Est. Distance (~1.7m)</span><strong>${m.estDistM > 0 ? `~${m.estDistM.toFixed(1)} m` : '—'}</strong></div>
        <div class="camlab-kv"><span>Head / Ankle Margin</span><strong>${m.headMarginPct}% top · ${m.ankleMarginPct}% bottom</strong></div>
        <div class="camlab-kv"><span>Framing Check</span><strong style="color:${m.issue ? GOLD : GREEN};">${m.issue ?? '✓ CLEAR'}</strong></div>
        <div class="camlab-kv"><span>Visible Joints</span><strong>${m.visibleCount} / ${JOINTS.length}</strong></div>
      </div>

      <div class="camlab-card">
        <div style="font-weight:900;color:${GOLD};margin-bottom:4px;">CALIBRATION STATUS</div>
        ${
          calStatus
            ? `<div class="camlab-kv"><span>Active (${activeLane})</span><strong>${this.calStage === 'wait-hand' ? 'WAIT HAND' : `${calStatus.phase.toUpperCase()} (${Math.round(calStatus.progress * 100)}%)`}</strong></div>
               <div class="camlab-kv"><span>Prompt</span><strong style="color:${GOLD};">${calStatus.prompt ? PROMPT_TEXT[calStatus.prompt] : 'Hold still'}</strong></div>`
            : cal1
              ? `<div class="camlab-kv"><span>Calibrated H / W</span><strong>${Math.round(cal1.H)} px / ${Math.round(cal1.W)} px</strong></div>
                 <div class="camlab-kv"><span>Reach Envelope U</span><strong>${cal1.envelope.uMin.toFixed(2)} .. ${cal1.envelope.uMax.toFixed(2)}</strong></div>
                 <div class="camlab-kv"><span>Reach Envelope V</span><strong>${cal1.envelope.vMin.toFixed(2)} .. ${cal1.envelope.vMax.toFixed(2)}</strong></div>
                 <div class="camlab-kv"><span>Reduced Range</span><strong>${cal1.reduced ? 'Yes (elbows bent)' : 'Full span'}</strong></div>`
              : `<div style="color:#94a3b8;">Click <strong>Calibrate</strong> to run the full routine and unlock Live Accuracy Test Mode.</div>`
        }
      </div>

      <div class="camlab-card">
        <div style="font-weight:900;color:#e2e8f0;margin-bottom:4px;">SPACE OPTIMIZATION TIPS</div>
        ${tips.map((t) => `<div style="margin:3px 0;color:#cbd5e1;">• ${t}</div>`).join('')}
      </div>

      <div class="camlab-card">
        <div style="font-weight:900;color:${GREEN};margin-bottom:4px;">ACCURACY ENGINE ($0 LOCAL)</div>
        <div class="camlab-kv"><span>Filter</span><strong>${this.filterMode === 'one-euro' ? 'One-Euro Adaptive' : 'Legacy EMA'} · Jitter ${this.jitterEmaPx.toFixed(1)} px</strong></div>
        <div class="camlab-kv"><span>Inference Input</span><strong>${this.inputMode === 'roi' && this.activeRoi ? `ROI Crop (${(1 / Math.max(0.25, this.activeRoi.h)).toFixed(1)}×)` : 'Full Frame (1.0×)'}</strong></div>
        <div class="camlab-kv"><span>3D Depth (World Z)</span><strong>${this.useDepth3d ? (this.depthTilt.hasWorld ? `Reach ${Math.round(this.depthTilt.forwardReachM * 100)} cm (${this.depthTilt.zPunchPct}%)` : 'Waiting pose') : 'OFF'}</strong></div>
        <div class="camlab-kv"><span>Auto-Scale Drift</span><strong>${this.useAutoScale ? `${this.autoScale.P1.scaleDriftPct >= 0 ? '+' : ''}${this.autoScale.P1.scaleDriftPct}%` : 'OFF'}</strong></div>
        <div class="camlab-kv"><span>Anti-Teleport</span><strong>${this.useAntiTeleport ? `${this.antiTeleport.P1.glitchesBlocked} blocked` : 'OFF'}</strong></div>
        <div class="camlab-kv"><span>Camera Pitch / Tilt</span><strong>${this.useTiltComp ? (this.depthTilt.hasWorld ? `${this.depthTilt.pitchDeg > 0 ? '+' : ''}${this.depthTilt.pitchDeg}° (${this.depthTilt.verticalComp.toFixed(2)}×)` : 'Waiting pose') : 'OFF'}</strong></div>
      </div>

      <div class="camlab-card">
        <div style="font-weight:900;color:${VIOLET};margin-bottom:4px;">LOWER-BODY INFERENCE (${this.smallRoom ? 'ON · SMALL ROOM' : 'OFF'})</div>
        ${
          !this.smallRoom
            ? `<div style="color:#94a3b8;">Check <strong>Small Room (+Leg Infer)</strong> to infer squats, jumps, kicks & virtual legs when below-the-knees is off-screen.</div>`
            : this.inferredState.P1
              ? `<div class="camlab-kv"><span>Inferred Posture</span><strong style="color:${VIOLET};text-transform:uppercase;">${this.inferredState.P1.posture}</strong></div>
                 <div class="camlab-kv"><span>Hip Lift / Drop</span><strong>+${this.inferredState.P1.hipLiftPct}% / -${this.inferredState.P1.hipDropPct}% H</strong></div>
                 <div class="camlab-kv"><span>Stance Shift</span><strong>${this.inferredState.P1.stanceShiftPct > 0 ? '+' : ''}${this.inferredState.P1.stanceShiftPct}% H</strong></div>
                 <div class="camlab-kv"><span>Anchor Confidence</span><strong>${this.inferredState.P1.anchorConfidencePct}%</strong></div>
                 <div class="camlab-kv"><span>Synthesized Joints</span><strong style="color:${this.inferredState.P1.inferredJoints.length ? VIOLET : GREEN};">${this.inferredState.P1.inferredJoints.length ? this.inferredState.P1.inferredJoints.join(', ') : 'All real (visible)'}</strong></div>`
              : `<div style="color:#94a3b8;">Calibrate in Small Room Mode to activate live lower-body inference.</div>`
        }
      </div>

      <div class="camlab-card">
        <div style="font-weight:900;color:#e2e8f0;">P1 JOINT COVERAGE (${m.visibleCount}/${JOINTS.length})</div>
        <div class="camlab-joints">
          ${JOINTS.map((jn) => {
            const isInf = this.inferredJointSet.P1.has(jn)
            const ok = Boolean(m.pf?.valid && m.pf.j[jn].ok)
            const cls = isInf ? 'warn' : ok ? 'ok' : 'bad'
            const lbl = isInf ? 'INF' : ok ? 'OK' : 'OUT'
            return `<div class="camlab-j ${cls}"><span>${jn}</span><span>${lbl}</span></div>`
          }).join('')}
        </div>
      </div>

      ${
        this.samples.length > 0
          ? `<div class="camlab-card">
              <div style="font-weight:900;color:${P1_COLOR};margin-bottom:6px;">LOGGED ROOM SAMPLES (${this.samples.length})</div>
              <table class="camlab-table">
                <thead><tr><th>Mode</th><th>Fill</th><th>Dist</th><th>Acc</th><th>Check</th></tr></thead>
                <tbody>
                  ${this.samples
                    .map(
                      (s) =>
                        `<tr><td>${s.mode}</td><td>${s.bodyFillPct}%</td><td>${s.estDistM}m</td><td>${s.accuracyPct !== null ? `${s.accuracyPct}%` : '—'}</td><td>${s.issue}</td></tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
          : ''
      }
    `
  }

  private startLoop() {
    this.lastTickMs = clock.now()
    const step = () => {
      this.rafId = requestAnimationFrame(step)
      const now = clock.now()
      const dtMs = Math.min(100, Math.max(0, now - this.lastTickMs))
      this.lastTickMs = now

      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = Math.round(window.innerWidth * dpr)
      const h = Math.round(window.innerHeight * dpr)
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w
        this.canvas.height = h
      }

      if (this.camera.isActive && this.provider?.status().ready) {
        const raw = this.provider.process(this.camera.videoElement, now)
        if (raw) {
          this.frameW = raw.width
          this.frameH = raw.height
          const dp = raw.poses.map((p) => toDisplayPose(p, raw.width, raw.height))
          const { tracks } = this.laneTracker.update(dp, raw.captureMs, raw.width, raw.height, this.solo)
          const fP1 = this.filterMode === 'one-euro' ? this.oneEuroFilters.P1 : this.filters.P1
          const fP2 = this.filterMode === 'one-euro' ? this.oneEuroFilters.P2 : this.filters.P2
          let p1 = fP1.update(tracks.P1, raw.captureMs)
          let p2 = this.solo ? null : fP2.update(tracks.P2, raw.captureMs)

          // Measure live micro-jitter on nose during calm frames (for EMA vs One-Euro comparison)
          if (p1.valid && p1.j.nose.ok) {
            if (this.lastNosePos) {
              const d = Math.hypot(p1.j.nose.x - this.lastNosePos.x, p1.j.nose.y - this.lastNosePos.y)
              if (d < 18) this.jitterEmaPx = this.jitterEmaPx * 0.88 + d * 0.12
            }
            this.lastNosePos = { x: p1.j.nose.x, y: p1.j.nose.y }
          }

          // 3D World Depth & Camera Tilt (free from same MediaPipe inference pass, zeroed to relaxed calibration)
          if (this.calibrating && this.calLastPhase === 'relaxed') {
            const rawDt = analyzeWorldDepthAndTilt(this.provider.lastWorldPoses[0], 0)
            if (rawDt.hasWorld) this.baselinePitchDeg = rawDt.pitchDeg
          }
          this.depthTilt = analyzeWorldDepthAndTilt(this.provider.lastWorldPoses[0], this.baselinePitchDeg)

          // Anti-Teleport Outlier Guard
          if (this.useAntiTeleport && !this.calibrating) {
            if (p1) p1 = this.antiTeleport.P1.apply(p1, this.calibrations.P1, raw.captureMs)
            if (p2) p2 = this.antiTeleport.P2.apply(p2, this.calibrations.P2, raw.captureMs)
          }

          // Auto-Scale Standing-Baseline Drift Adaptation
          if (this.useAutoScale && !this.calibrating) {
            if (p1 && this.calibrations.P1) {
              this.adaptedCalibrations.P1 = this.autoScale.P1.update(p1, this.calibrations.P1, this.smallRoom, raw.captureMs)
            }
            if (p2 && this.calibrations.P2) {
              this.adaptedCalibrations.P2 = this.autoScale.P2.update(p2, this.calibrations.P2, this.smallRoom, raw.captureMs)
            }
          }

          // Dynamic Player ROI Crop (Input Mode: ROI)
          if (this.inputMode === 'roi' && !this.calibrating && this.solo) {
            if (raw.poses.length === 0) {
              this.roiEmptyStreak += 1
              if (this.roiEmptyStreak >= 3) {
                this.activeRoi = null
                this.provider.setDynamicRoi(null)
              }
            } else {
              this.roiEmptyStreak = 0
              this.activeRoi = computeDynamicRoi(p1, raw.width, raw.height, this.activeRoi)
              this.provider.setDynamicRoi(this.activeRoi)
            }
          } else if (this.activeRoi) {
            this.activeRoi = null
            this.provider.setDynamicRoi(null)
          }

          // Small Room Lower-Body Inference: synthesize virtual knees/ankles when below-the-knees is off-screen
          this.inferredJointSet.P1.clear()
          this.inferredJointSet.P2.clear()
          if (this.smallRoom && !this.calibrating) {
            const c1 = this.effectiveCal('P1')
            const c2 = this.effectiveCal('P2')
            if (p1 && c1) {
              const inf1 = inferLowerBody(p1, c1, raw.width, raw.height)
              p1 = inf1.frame
              this.inferredState.P1 = inf1.state
              inf1.state.inferredJoints.forEach((jn) => this.inferredJointSet.P1.add(jn))
            }
            if (p2 && c2) {
              const inf2 = inferLowerBody(p2, c2, raw.width, raw.height)
              p2 = inf2.frame
              this.inferredState.P2 = inf2.state
              inf2.state.inferredJoints.forEach((jn) => this.inferredJointSet.P2.add(jn))
            }
          } else {
            this.inferredState = {}
          }

          this.lastFrame = { t: raw.captureMs, frameW: raw.width, frameH: raw.height, players: { P1: p1, P2: p2 } }

          if (this.calibrating) {
            this.stepCalibration(now, dtMs)
          } else if (this.vrMode) {
            this.stepVrMode(now, dtMs)
          } else if (this.routineStage !== 'idle') {
            this.stepTestRoutine(now, dtMs)
          } else if (this.testMode) {
            this.stepTestMode(now, dtMs)
          }
        }
      }

      this.drawFrame()
      if (now - this.lastHudUpdateMs >= 160) {
        this.lastHudUpdateMs = now
        if (this.calibrating) this.updateCalBanner()
        this.renderTelemetry()
      }
    }
    this.rafId = requestAnimationFrame(step)
  }

  private drawRoutineOverlay(ctx: CanvasRenderingContext2D, rect: ReturnType<typeof containRect>) {
    const cal = this.effectiveCal('P1')
    if (!cal) return

    // 1. Final Summary Scorecard (big distance-readable cards for all 7 moves)
    if (this.routineStage === 'summary') {
      const passedCount = this.routineResults.filter((r) => r.passed).length
      const overallPct = Math.round((passedCount / Math.max(1, ROUTINE_STEPS.length)) * 100)
      const overallColor = overallPct >= 85 ? GREEN : overallPct >= 60 ? GOLD : RED

      ctx.save()
      ctx.fillStyle = 'rgba(2, 6, 23, 0.82)'
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h)

      // Top Header Card
      const hw = Math.min(rect.w * 0.84, 920)
      const hh = Math.max(104, rect.h * 0.16)
      const hx = rect.x + rect.w / 2 - hw / 2
      const hy = rect.y + rect.h * 0.1
      ctx.fillStyle = 'rgba(10, 18, 36, 0.96)'
      ctx.strokeStyle = overallColor
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.roundRect(hx, hy, hw, hh, 22)
      ctx.fill()
      ctx.stroke()

      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = overallColor
      ctx.font = `italic 900 ${Math.round(Math.min(48, hh * 0.42))}px "Arial Black", Impact, sans-serif`
      ctx.fillText(`SPACE TEST: ${passedCount} / ${ROUTINE_STEPS.length} WORKED (${overallPct}%)`, hx + hw / 2, hy + hh * 0.42)
      ctx.fillStyle = '#cbd5e1'
      ctx.font = `800 ${Math.round(Math.min(22, hh * 0.22))}px system-ui, sans-serif`
      ctx.fillText(
        overallPct === 100
          ? 'Your room & camera setup passed every movement cleanly!'
          : 'Check any red cards below to adjust distance, angle, or Small Room Mode.',
        hx + hw / 2,
        hy + hh * 0.78,
      )

      // Grid of 7 big result cards (4 on top row, 3 on bottom row)
      const cols = 4
      const gap = Math.max(14, rect.w * 0.014)
      const cardW = (hw - gap * (cols - 1)) / cols
      const cardH = Math.max(126, rect.h * 0.22)
      const startY = hy + hh + gap * 1.4

      this.routineResults.forEach((res, i) => {
        const row = i < 4 ? 0 : 1
        const col = row === 0 ? i : i - 4
        const rowCount = row === 0 ? 4 : Math.max(1, this.routineResults.length - 4)
        const rowW = rowCount * cardW + (rowCount - 1) * gap
        const rx = rect.x + rect.w / 2 - rowW / 2 + col * (cardW + gap)
        const ry = startY + row * (cardH + gap)
        const c = res.passed ? GREEN : RED

        ctx.fillStyle = 'rgba(15, 23, 42, 0.95)'
        ctx.strokeStyle = c
        ctx.lineWidth = 3.5
        ctx.beginPath()
        ctx.roundRect(rx, ry, cardW, cardH, 18)
        ctx.fill()
        ctx.stroke()

        ctx.textAlign = 'center'
        ctx.fillStyle = '#ffffff'
        ctx.font = `900 ${Math.round(Math.min(22, cardW * 0.11))}px system-ui, sans-serif`
        ctx.fillText(res.title, rx + cardW / 2, ry + cardH * 0.24)

        ctx.fillStyle = c
        ctx.font = `italic 900 ${Math.round(Math.min(38, cardW * 0.19))}px "Arial Black", Impact, sans-serif`
        ctx.fillText(`${res.passed ? '✓' : '✗'} ${res.peakPct}%`, rx + cardW / 2, ry + cardH * 0.56)

        ctx.fillStyle = '#cbd5e1'
        ctx.font = `700 ${Math.round(Math.min(15, cardW * 0.075))}px system-ui, sans-serif`
        ctx.fillText(res.note, rx + cardW / 2, ry + cardH * 0.84)
      })
      ctx.restore()
      return
    }

    // 2. Result Flash Card between steps (1.5 s)
    if (this.routineStage === 'flash' && this.routineLastFlash) {
      const res = this.routineLastFlash
      const c = res.passed ? GREEN : RED
      const bw = Math.min(rect.w * 0.72, 760)
      const bh = Math.max(190, rect.h * 0.3)
      const bx = rect.x + rect.w / 2 - bw / 2
      const by = rect.y + rect.h / 2 - bh / 2

      ctx.save()
      ctx.fillStyle = 'rgba(6, 11, 24, 0.94)'
      ctx.strokeStyle = c
      ctx.lineWidth = 6
      ctx.shadowColor = c
      ctx.shadowBlur = 26
      ctx.beginPath()
      ctx.roundRect(bx, by, bw, bh, 26)
      ctx.fill()
      ctx.stroke()
      ctx.shadowBlur = 0

      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = c
      ctx.font = `italic 900 ${Math.round(Math.min(58, bw * 0.085))}px "Arial Black", Impact, sans-serif`
      ctx.fillText(`${res.passed ? '✓ WORKED!' : '✗ MISSED'} · ${res.peakPct}%`, bx + bw / 2, by + bh * 0.36)

      ctx.fillStyle = '#ffffff'
      ctx.font = `900 ${Math.round(Math.min(32, bw * 0.048))}px system-ui, sans-serif`
      ctx.fillText(`${res.title} — ${res.note}`, bx + bw / 2, by + bh * 0.72)
      ctx.restore()
      return
    }

    // 3. Active Movement Step: stage visual guide + giant distance-readable cards
    const def = ROUTINE_STEPS[this.routineIdx]
    const pct = this.routineLivePct
    const pctColor = pct >= 100 ? GREEN : pct >= 55 ? GOLD : P1_COLOR
    const remainSec = Math.max(0, (ROUTINE_STEP_MS - this.routineElapsedMs) / 1000)

    ctx.save()
    // Physical stage guide for the current move
    const standNoseY = cal.F - cal.H
    if (def.id === 'duck') {
      const targetY = toScreen(rect, { x: cal.neutralHipX, y: standNoseY + cal.H * 0.16 }).y
      ctx.strokeStyle = GOLD
      ctx.lineWidth = 5
      ctx.setLineDash([16, 10])
      ctx.beginPath()
      ctx.moveTo(rect.x + rect.w * 0.1, targetY)
      ctx.lineTo(rect.x + rect.w * 0.9, targetY)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = GOLD
      ctx.font = `900 ${Math.round(Math.max(20, rect.h * 0.03))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText('▼ DUCK HEAD BELOW THIS LINE ▼', rect.x + rect.w / 2, targetY - 16)
    } else if (def.id === 'squat') {
      const targetY = toScreen(rect, { x: cal.neutralHipX, y: cal.neutralHipY + cal.H * 0.095 }).y
      ctx.strokeStyle = VIOLET
      ctx.lineWidth = 5
      ctx.setLineDash([16, 10])
      ctx.beginPath()
      ctx.moveTo(rect.x + rect.w * 0.18, targetY)
      ctx.lineTo(rect.x + rect.w * 0.82, targetY)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = VIOLET
      ctx.font = `900 ${Math.round(Math.max(20, rect.h * 0.03))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText('▼ DROP HIPS BELOW LINE (SQUAT) ▼', rect.x + rect.w / 2, targetY - 16)
    } else if (def.id === 'jump') {
      const targetY = toScreen(rect, { x: cal.neutralHipX, y: cal.neutralHipY - cal.H * 0.06 }).y
      ctx.strokeStyle = P1_COLOR
      ctx.lineWidth = 5
      ctx.setLineDash([16, 10])
      ctx.beginPath()
      ctx.moveTo(rect.x + rect.w * 0.2, targetY)
      ctx.lineTo(rect.x + rect.w * 0.8, targetY)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = P1_COLOR
      ctx.font = `900 ${Math.round(Math.max(20, rect.h * 0.03))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText('▲ JUMP HIPS UP! ▲', rect.x + rect.w / 2, targetY - 16)
    } else if (def.id === 'step-left' || def.id === 'step-right') {
      const dir = def.id === 'step-left' ? -1 : 1
      const tx = toScreen(rect, { x: cal.neutralHipX + dir * cal.H * 0.18, y: cal.neutralHipY }).x
      ctx.strokeStyle = GOLD
      ctx.lineWidth = 6
      ctx.setLineDash([14, 10])
      ctx.beginPath()
      ctx.moveTo(tx, rect.y + rect.h * 0.22)
      ctx.lineTo(tx, rect.y + rect.h * 0.88)
      ctx.stroke()
      ctx.setLineDash([])
    } else if (def.id === 'wide-arms') {
      for (const dir of [-1, 1]) {
        const tx = toScreen(rect, { x: cal.neutralHipX + dir * cal.W * 1.25, y: cal.neutralHipY }).x
        ctx.strokeStyle = GOLD
        ctx.lineWidth = 5
        ctx.setLineDash([12, 8])
        ctx.beginPath()
        ctx.moveTo(tx, rect.y + rect.h * 0.28)
        ctx.lineTo(tx, rect.y + rect.h * 0.72)
        ctx.stroke()
      }
      ctx.setLineDash([])
    }

    // Card A (Top-Left): Giant Movement Instruction Card
    const cardW = Math.min(rect.w * 0.34, 420)
    const cardH = Math.max(168, rect.h * 0.25)
    const lx = rect.x + rect.w * 0.04
    const cy = rect.y + rect.h * 0.14
    ctx.fillStyle = 'rgba(6, 11, 24, 0.92)'
    ctx.strokeStyle = P1_COLOR
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.roundRect(lx, cy, cardW, cardH, 22)
    ctx.fill()
    ctx.stroke()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = GOLD
    ctx.font = `900 ${Math.round(Math.min(20, cardW * 0.055))}px system-ui, sans-serif`
    ctx.fillText(`STEP ${this.routineIdx + 1} OF ${ROUTINE_STEPS.length}  ·  ${remainSec.toFixed(1)}s`, lx + cardW / 2, cy + cardH * 0.2)

    ctx.fillStyle = '#ffffff'
    ctx.font = `italic 900 ${Math.round(Math.min(48, cardW * 0.135))}px "Arial Black", Impact, sans-serif`
    ctx.fillText(def.title, lx + cardW / 2, cy + cardH * 0.5)

    ctx.fillStyle = this.routineClipNote ? RED : '#cbd5e1'
    ctx.font = `800 ${Math.round(Math.min(20, cardW * 0.055))}px system-ui, sans-serif`
    ctx.fillText(this.routineClipNote ? `⚠ ${this.routineClipNote.toUpperCase()}` : def.cue, lx + cardW / 2, cy + cardH * 0.76)

    // Countdown bar
    const pbW = cardW - 36
    ctx.fillStyle = '#1e293b'
    ctx.beginPath()
    ctx.roundRect(lx + 18, cy + cardH - 22, pbW, 10, 5)
    ctx.fill()
    ctx.fillStyle = P1_COLOR
    ctx.beginPath()
    ctx.roundRect(lx + 18, cy + cardH - 22, pbW * Math.max(0, 1 - this.routineElapsedMs / ROUTINE_STEP_MS), 10, 5)
    ctx.fill()

    // Card B (Top-Right): Giant Percentage & Feedback Card (distance-readable!)
    const rx = rect.x + rect.w - cardW - rect.w * 0.04
    ctx.fillStyle = 'rgba(6, 11, 24, 0.92)'
    ctx.strokeStyle = pctColor
    ctx.lineWidth = 4.5
    ctx.shadowColor = pctColor
    ctx.shadowBlur = 18
    ctx.beginPath()
    ctx.roundRect(rx, cy, cardW, cardH, 22)
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0

    ctx.fillStyle = pctColor
    ctx.font = `italic 900 ${Math.round(Math.min(76, cardH * 0.46))}px "Arial Black", Impact, sans-serif`
    ctx.fillText(`${pct}%`, rx + cardW / 2, cy + cardH * 0.4)

    ctx.fillStyle = '#ffffff'
    ctx.font = `900 ${Math.round(Math.min(24, cardW * 0.068))}px system-ui, sans-serif`
    ctx.fillText(this.routineFeedback, rx + cardW / 2, cy + cardH * 0.74)

    ctx.fillStyle = '#1e293b'
    ctx.beginPath()
    ctx.roundRect(rx + 18, cy + cardH - 22, pbW, 10, 5)
    ctx.fill()
    ctx.fillStyle = pctColor
    ctx.beginPath()
    ctx.roundRect(rx + 18, cy + cardH - 22, pbW * (pct / 100), 10, 5)
    ctx.fill()
    ctx.restore()
  }

  private drawTestModeOverlay(ctx: CanvasRenderingContext2D, rect: ReturnType<typeof containRect>) {
    const target = TEST_POSES[this.testPoseIdx]
    const lanes = this.solo ? (['P1'] as const) : LANES

    for (const lane of lanes) {
      const cal = this.effectiveCal(lane)
      if (!cal) continue
      const color = lane === 'P1' ? P1_COLOR : P2_COLOR
      const sim = this.testSim[lane]
      const score = sim?.score != null ? Math.round(sim.score) : null
      const scoreColor = score === null ? '#94a3b8' : score >= 80 ? GREEN : score >= 60 ? GOLD : RED
      const verdict = score === null ? 'STEP IN' : score >= 80 ? 'GREAT! ✓' : score >= 60 ? 'ALMOST!' : 'ADJUST'

      // 1. Draw target pose silhouette gently centered on where the player is standing
      const pf = this.lastFrame?.players[lane]
      const hip =
        pf && pf.valid && pf.j.lHip.ok && pf.j.rHip.ok
          ? {
              x: (pf.j.lHip.x + pf.j.rHip.x) / 2,
              y: cal.neutralHipY + Math.max(-cal.H * 0.08, Math.min(cal.H * 0.08, (pf.j.lHip.y + pf.j.rHip.y) / 2 - cal.neutralHipY)),
            }
          : { x: cal.neutralHipX, y: cal.neutralHipY }
      const skel = buildSkeleton(target.desc, dimsOf(cal), hip)
      ctx.save()
      ctx.strokeStyle = 'rgba(255, 216, 77, 0.85)'
      ctx.lineWidth = Math.max(7, rect.h * 0.014)
      ctx.lineCap = 'round'
      ctx.setLineDash([14, 10])
      for (const [a, b] of BONES) {
        if (this.testUpperOnly && (a.includes('Knee') || b.includes('Knee') || a.includes('Ankle') || b.includes('Ankle'))) {
          continue
        }
        const pa = toScreen(rect, skel[a])
        const pb = toScreen(rect, skel[b])
        ctx.beginPath()
        ctx.moveTo(pa.x, pa.y)
        ctx.lineTo(pb.x, pb.y)
        ctx.stroke()
      }
      ctx.setLineDash([])
      const head = toScreen(rect, skel.nose)
      ctx.strokeStyle = 'rgba(255, 216, 77, 0.85)'
      ctx.lineWidth = Math.max(4, rect.h * 0.008)
      ctx.beginPath()
      ctx.arc(head.x, head.y, Math.max(14, rect.h * 0.032), 0, Math.PI * 2)
      ctx.stroke()

      // 2. Giant Distance-Readable Percentage Card
      const bw = Math.min(rect.w * 0.3, 360)
      const bh = Math.max(185, rect.h * 0.28)
      const bx = this.solo ? rect.x + rect.w * 0.04 + bw / 2 : rect.x + rect.w * (lane === 'P1' ? 0.19 : 0.81)
      const by = rect.y + rect.h * 0.28
      ctx.fillStyle = 'rgba(6, 11, 24, 0.92)'
      ctx.strokeStyle = scoreColor
      ctx.lineWidth = 4.5
      ctx.shadowColor = scoreColor
      ctx.shadowBlur = 18
      ctx.beginPath()
      ctx.roundRect(bx - bw / 2, by - bh / 2, bw, bh, 22)
      ctx.fill()
      ctx.stroke()
      ctx.shadowBlur = 0

      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = color
      ctx.font = `900 ${Math.round(Math.min(22, bw * 0.072))}px system-ui, sans-serif`
      ctx.fillText(`${lane} · ${target.name.toUpperCase()}`, bx, by - bh * 0.34)

      ctx.fillStyle = scoreColor
      ctx.font = `italic 900 ${Math.round(Math.min(78, bh * 0.42))}px "Arial Black", Impact, sans-serif`
      ctx.fillText(score !== null ? `${score}%` : '--%', bx, by + bh * 0.02)

      ctx.fillStyle = scoreColor
      ctx.font = `900 ${Math.round(Math.min(24, bw * 0.078))}px system-ui, sans-serif`
      ctx.fillText(verdict, bx, by + bh * 0.3)

      // Auto-cycle hold progress bar
      if (this.testAutoCycle) {
        const holdFrac = Math.min(1, this.testHoldMs[lane] / HOLD_TO_ADVANCE_MS)
        const pw = bw - 36
        ctx.fillStyle = '#1e293b'
        ctx.beginPath()
        ctx.roundRect(bx - pw / 2, by + bh * 0.41, pw, 10, 5)
        ctx.fill()
        ctx.fillStyle = GREEN
        ctx.beginPath()
        ctx.roundRect(bx - pw / 2, by + bh * 0.41, pw * holdFrac, 10, 5)
        ctx.fill()
      }

      // 3. Giant Distance-Readable Bottom Feedback Card (for P1 or per-lane)
      const fw = Math.min(this.solo ? rect.w * 0.56 : rect.w * 0.42, 620)
      const fh = Math.max(76, rect.h * 0.115)
      const fx = this.solo ? rect.x + rect.w / 2 : rect.x + rect.w * (lane === 'P1' ? 0.25 : 0.75)
      const fy = rect.y + rect.h - fh / 2 - rect.h * 0.045
      ctx.fillStyle = 'rgba(6, 11, 24, 0.92)'
      ctx.strokeStyle = scoreColor
      ctx.lineWidth = 3.5
      ctx.beginPath()
      ctx.roundRect(fx - fw / 2, fy - fh / 2, fw, fh, 18)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#ffffff'
      ctx.font = `900 ${Math.round(Math.min(30, fh * 0.42))}px system-ui, sans-serif`
      ctx.fillText((this.testHint[lane] ?? 'MATCH THE GOLD SILHOUETTE').toUpperCase(), fx, fy)
      ctx.restore()
    }
  }

  private drawVrModeOverlay(ctx: CanvasRenderingContext2D, rect: ReturnType<typeof containRect>) {
    const now = clock.now()
    const nav = this.vrLastUpdate
    const flashActive = Boolean(this.vrFlash && now < this.vrFlash.untilMs)

    // 1. Draw side lift indicators + high-contrast Switch-Mode Silhouette (chest line, elbow/wrist dots, anchor drag arrow)
    if (nav && this.vrRoutineStage !== 'summary') {
      drawVrHandArrows(
        ctx,
        rect,
        nav,
        this.vrFlash && (this.vrFlash.dir === 'prev' || this.vrFlash.dir === 'next')
          ? { dir: this.vrFlash.dir, active: flashActive }
          : null,
      )
      drawVrSwitchSilhouette(ctx, rect, this.lastFrame, nav)
    }

    // 2. VR Routine Summary Scorecard
    if (this.vrRoutineStage === 'summary') {
      const passedCount = this.vrRoutineResults.filter((r) => r.passed).length
      const overallPct = Math.round((passedCount / Math.max(1, VR_ROUTINE_STEPS.length)) * 100)
      const overallColor = overallPct >= 85 ? GREEN : overallPct >= 60 ? GOLD : RED

      ctx.save()
      ctx.fillStyle = 'rgba(2, 6, 23, 0.84)'
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h)

      const hw = Math.min(rect.w * 0.84, 900)
      const hh = Math.max(96, rect.h * 0.15)
      const hx = rect.x + rect.w / 2 - hw / 2
      const hy = rect.y + rect.h * 0.1
      ctx.fillStyle = 'rgba(15, 10, 34, 0.96)'
      ctx.strokeStyle = overallColor
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.roundRect(hx, hy, hw, hh, 22)
      ctx.fill()
      ctx.stroke()

      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#e9d5ff'
      ctx.font = `900 ${Math.round(Math.min(22, hh * 0.24))}px system-ui, sans-serif`
      ctx.fillText('🥽 VR BROWSE TRAINING RESULTS', rect.x + rect.w / 2, hy + hh * 0.3)
      ctx.fillStyle = overallColor
      ctx.font = `italic 900 ${Math.round(Math.min(44, hh * 0.44))}px "Arial Black", Impact, sans-serif`
      ctx.fillText(`${passedCount} / ${VR_ROUTINE_STEPS.length} PASSED (${overallPct}%)`, rect.x + rect.w / 2, hy + hh * 0.7)

      const cols = 3
      const rows = Math.ceil(this.vrRoutineResults.length / cols)
      const gap = 14
      const gridW = Math.min(rect.w * 0.88, 960)
      const gridX = rect.x + rect.w / 2 - gridW / 2
      const gridY = hy + hh + 22
      const cellW = (gridW - gap * (cols - 1)) / cols
      const cellH = Math.min(148, (rect.h * 0.56 - gap * (rows - 1)) / Math.max(1, rows))

      this.vrRoutineResults.forEach((r, i) => {
        const col = i % cols
        const row = Math.floor(i / cols)
        const cx = gridX + col * (cellW + gap)
        const cy = gridY + row * (cellH + gap)
        const cc = r.passed ? GREEN : RED
        ctx.fillStyle = 'rgba(10, 18, 36, 0.94)'
        ctx.strokeStyle = cc
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.roundRect(cx, cy, cellW, cellH, 16)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = '#f8fafc'
        ctx.font = `900 ${Math.round(Math.min(16, cellW * 0.06))}px system-ui, sans-serif`
        ctx.fillText(r.title, cx + cellW / 2, cy + cellH * 0.24)

        ctx.fillStyle = cc
        ctx.font = `900 ${Math.round(Math.min(26, cellH * 0.24))}px system-ui, sans-serif`
        ctx.fillText(r.passed ? '✓ PASS' : '✗ FAIL', cx + cellW / 2, cy + cellH * 0.54)

        ctx.fillStyle = '#cbd5e1'
        ctx.font = `700 ${Math.round(Math.min(12, cellW * 0.042))}px system-ui, sans-serif`
        ctx.fillText(r.note.slice(0, 42), cx + cellW / 2, cy + cellH * 0.82)
      })
      ctx.restore()
      return
    }

    // 3. Top-Center Floating VR Game Card Carousel (slides live as you sweep your hand!)
    const game = GAMES[GAME_ORDER[this.vrCardIdx]]
    const cw = Math.min(rect.w * 0.44, 520)
    const ch = Math.max(92, rect.h * 0.14)
    const slideShiftX = nav?.mode === 'engaged' ? nav.slideProgress * Math.min(180, rect.w * 0.18) : 0
    const cx = rect.x + rect.w / 2 - cw / 2 + slideShiftX
    const cy = rect.y + rect.h * 0.085

    ctx.save()
    ctx.fillStyle = nav?.mode === 'engaged' ? 'rgba(30, 14, 62, 0.94)' : 'rgba(12, 10, 32, 0.9)'
    ctx.strokeStyle = flashActive ? this.vrFlash!.color : nav?.mode === 'engaged' ? P1_COLOR : nav?.mode === 'locked' ? GREEN : VIOLET
    ctx.lineWidth = flashActive || nav?.mode === 'engaged' ? 5 : 3
    if (flashActive || nav?.mode === 'engaged') {
      ctx.shadowColor = flashActive ? this.vrFlash!.color : P1_COLOR
      ctx.shadowBlur = 24
    }
    ctx.beginPath()
    ctx.roundRect(cx, cy, cw, ch, 20)
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = nav?.mode === 'engaged' ? P1_COLOR : nav?.mode === 'locked' ? GREEN : '#c4b5fd'
    ctx.font = `800 ${Math.round(Math.min(14, ch * 0.15))}px system-ui, sans-serif`
    const modeTag =
      nav?.warning === 'both-elbows'
        ? '⚠ BOTH ELBOWS UP · LOWER ONE ARM'
        : nav?.mode === 'engaged'
          ? `⇄ SWITCH MODE (${nav.clutchHand?.toUpperCase()} HAND)`
          : nav?.mode === 'locked'
            ? '✓ SWITCHED · PULL HAND BACK TO SWITCH AGAIN'
            : 'LIFT ONE ELBOW TO CHEST TO SWITCH'
    ctx.fillText(`${modeTag} · ${this.vrCardIdx + 1}/${GAME_ORDER.length}`, cx + cw / 2, cy + ch * 0.24)

    ctx.fillStyle = '#ffffff'
    ctx.font = `italic 900 ${Math.round(Math.min(30, ch * 0.34))}px "Arial Black", Impact, sans-serif`
    ctx.fillText(game.title.toUpperCase(), cx + cw / 2, cy + ch * 0.56)

    ctx.fillStyle = flashActive ? this.vrFlash!.color : '#94a3b8'
    ctx.font = `800 ${Math.round(Math.min(14, ch * 0.15))}px system-ui, sans-serif`
    ctx.fillText(
      flashActive ? this.vrFlash!.label : 'ELBOW AT CHEST → SLIDE LEFT (NEXT ▶) OR RIGHT (◀ PREV)',
      cx + cw / 2,
      cy + ch * 0.84,
    )

    // 4. Guided VR Routine Prompt / Flash Card (middle of screen)
    if (this.vrRoutineStage === 'running' || this.vrRoutineStage === 'flash') {
      const def = VR_ROUTINE_STEPS[this.vrRoutineIdx]
      const pw = Math.min(rect.w * 0.54, 580)
      const ph = Math.max(114, rect.h * 0.17)
      const px = rect.x + rect.w / 2 - pw / 2
      const py = cy + ch + 18

      if (this.vrRoutineStage === 'flash' && this.vrRoutineLastFlash) {
        const fc = this.vrRoutineLastFlash.passed ? GREEN : RED
        ctx.fillStyle = 'rgba(6, 11, 24, 0.94)'
        ctx.strokeStyle = fc
        ctx.lineWidth = 4.5
        ctx.beginPath()
        ctx.roundRect(px, py, pw, ph, 20)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = fc
        ctx.font = `italic 900 ${Math.round(Math.min(42, ph * 0.38))}px "Arial Black", Impact, sans-serif`
        ctx.fillText(this.vrRoutineLastFlash.passed ? '✓ PASSED!' : '✗ MISSED', px + pw / 2, py + ph * 0.42)
        ctx.fillStyle = '#e2e8f0'
        ctx.font = `800 ${Math.round(Math.min(16, ph * 0.16))}px system-ui, sans-serif`
        ctx.fillText(this.vrRoutineLastFlash.note, px + pw / 2, py + ph * 0.78)
      } else if (def) {
        ctx.fillStyle = 'rgba(6, 11, 24, 0.9)'
        ctx.strokeStyle = GOLD
        ctx.lineWidth = 3.5
        ctx.beginPath()
        ctx.roundRect(px, py, pw, ph, 20)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = GOLD
        ctx.font = `900 ${Math.round(Math.min(15, ph * 0.15))}px system-ui, sans-serif`
        ctx.fillText(`VR ROUTINE · STEP ${this.vrRoutineIdx + 1} / ${VR_ROUTINE_STEPS.length}`, px + pw / 2, py + ph * 0.22)

        ctx.fillStyle = '#ffffff'
        ctx.font = `italic 900 ${Math.round(Math.min(30, ph * 0.28))}px "Arial Black", Impact, sans-serif`
        ctx.fillText(def.title, px + pw / 2, py + ph * 0.52)

        ctx.fillStyle = '#cbd5e1'
        ctx.font = `700 ${Math.round(Math.min(15, ph * 0.14))}px system-ui, sans-serif`
        ctx.fillText(def.cue, px + pw / 2, py + ph * 0.75)

        // Countdown bar
        const remFrac = Math.max(0, 1 - this.vrRoutineElapsedMs / def.durationMs)
        const bw = pw - 44
        ctx.fillStyle = '#1e293b'
        ctx.beginPath()
        ctx.roundRect(px + 22, py + ph - 16, bw, 8, 4)
        ctx.fill()
        ctx.fillStyle = GOLD
        ctx.beginPath()
        ctx.roundRect(px + 22, py + ph - 16, bw * remFrac, 8, 4)
        ctx.fill()
      }
    }

    // 5. Bottom Distance-Readable Live Hand-Arrow & Hand-Up Meters
    const mw = Math.min(rect.w * 0.64, 680)
    const mh = Math.max(76, rect.h * 0.11)
    const mx = rect.x + rect.w / 2 - mw / 2
    const my = rect.y + rect.h - mh - rect.h * 0.04

    ctx.fillStyle = 'rgba(6, 11, 24, 0.92)'
    ctx.strokeStyle = 'rgba(192, 132, 252, 0.65)'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.roundRect(mx, my, mw, mh, 18)
    ctx.fill()
    ctx.stroke()

    const arrowProg = nav?.zoneProgress ?? 0
    const handPct = this.vrHandProgress.P1

    const drawBar = (label: string, frac: number, col: string, rowIdx: number) => {
      const y = my + 16 + rowIdx * ((mh - 24) / 2)
      const lx = mx + 18
      const barX = mx + 210
      const barW = mw - 285
      ctx.textAlign = 'left'
      ctx.fillStyle = '#e2e8f0'
      ctx.font = '800 13px system-ui, sans-serif'
      ctx.fillText(label, lx, y + 6)

      ctx.fillStyle = '#1e293b'
      ctx.beginPath()
      ctx.roundRect(barX, y, barW, 12, 6)
      ctx.fill()

      ctx.fillStyle = col
      ctx.beginPath()
      ctx.roundRect(barX, y, Math.min(1, frac) * barW, 12, 6)
      ctx.fill()

      ctx.textAlign = 'right'
      ctx.fillStyle = frac >= 1 ? GREEN : '#cbd5e1'
      ctx.font = '900 13px ui-monospace, monospace'
      ctx.fillText(`${Math.round(frac * 100)}%`, mx + mw - 16, y + 6)
    }

    drawBar(
      nav?.activeZone === 'prev' ? '◀ LEFT ARROW HOLD' : nav?.activeZone === 'next' ? '▶ RIGHT ARROW HOLD' : '◀▶ SIDE ARROW TARGET',
      arrowProg,
      arrowProg >= 1 ? GREEN : P1_COLOR,
      0,
    )
    drawBar('✋ HAND UP TO ENTER', handPct, handPct >= 1 ? GREEN : GOLD, 1)
    ctx.restore()
  }

  private drawFrame() {
    const ctx = this.ctx
    const viewW = this.canvas.width
    const viewH = this.canvas.height
    ctx.fillStyle = '#020617'
    ctx.fillRect(0, 0, viewW, viewH)

    const rect = containRect(viewW, viewH, this.frameW, this.frameH)
    ctx.save()
    ctx.beginPath()
    ctx.rect(rect.x, rect.y, rect.w, rect.h)
    ctx.clip()

    if (this.camera.isActive && this.video.readyState >= 2 && this.video.videoWidth > 0) {
      ctx.translate(rect.x + rect.w, rect.y)
      ctx.scale(-1, 1)
      ctx.drawImage(this.video, 0, 0, rect.w, rect.h)
    } else {
      ctx.fillStyle = '#0f172a'
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h)
    }
    ctx.restore()

    // Safe framing margin box (3% inset)
    const m = this.computeLiveMetrics()
    const mx = rect.w * 0.03
    const my = rect.h * 0.03
    ctx.save()
    ctx.strokeStyle = !this.camera.isActive ? 'rgba(148,163,184,0.35)' : m.issue ? GOLD : GREEN
    ctx.lineWidth = 3
    ctx.setLineDash([12, 8])
    ctx.strokeRect(rect.x + mx, rect.y + my, rect.w - mx * 2, rect.h - my * 2)
    ctx.setLineDash([])

    // Draw Dynamic ROI Crop Box when active (mirrored into display coordinates)
    if (this.inputMode === 'roi' && this.activeRoi && !this.calibrating) {
      const r = this.activeRoi
      const dispX = rect.x + (1 - (r.x + r.w)) * rect.w
      const dispY = rect.y + r.y * rect.h
      const dispW = r.w * rect.w
      const dispH = r.h * rect.h
      ctx.strokeStyle = P1_COLOR
      ctx.lineWidth = 3
      ctx.setLineDash([10, 6])
      ctx.strokeRect(dispX, dispY, dispW, dispH)
      ctx.setLineDash([])
      ctx.fillStyle = P1_COLOR
      ctx.font = '900 14px system-ui, sans-serif'
      ctx.textAlign = 'left'
      ctx.fillText(`ROI CROP ${(1 / Math.max(0.25, r.h)).toFixed(1)}×`, dispX + 8, dispY + 20)
    }

    // Identical MOVAFETTI Calibration Overlay while calibrating
    if (this.calibrating && this.calQueue.length > 0) {
      const activeLane = this.calQueue[0]
      const st = this.calibrators[activeLane].status()
      drawCalibrationOverlay(ctx, rect, {
        activeLane,
        activeName: this.playerNameForLane(activeLane),
        stage: this.calStage,
        phase: st.phase,
        progress: st.progress,
        reduced: st.reduced,
        handProgress: Math.min(1, this.calWaitHandMs / 500),
        solo: this.solo,
      })
    } else {
      // Center divider / target line when not calibrating
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(rect.x + rect.w / 2, rect.y + my)
      ctx.lineTo(rect.x + rect.w / 2, rect.y + rect.h - my)
      ctx.stroke()
    }

    // Calibrated reach envelope & floor line
    if (!this.calibrating) {
      for (const lane of this.solo ? (['P1'] as const) : LANES) {
        const cal = this.effectiveCal(lane)
        if (!cal) continue
        const color = lane === 'P1' ? P1_COLOR : P2_COLOR
        const tl = toScreen(rect, fromLocal(cal, cal.envelope.uMin, cal.envelope.vMax))
        const br = toScreen(rect, fromLocal(cal, cal.envelope.uMax, cal.envelope.vMin))
        ctx.strokeStyle = color
        ctx.globalAlpha = this.testMode ? 0.4 : 0.85
        ctx.lineWidth = 2.5
        ctx.setLineDash([8, 6])
        ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y)
        ctx.setLineDash([])
        ctx.globalAlpha = 1

        // Floor line F
        const fl = toScreen(rect, { x: cal.neutralHipX - cal.W, y: cal.F })
        const fr = toScreen(rect, { x: cal.neutralHipX + cal.W, y: cal.F })
        ctx.strokeStyle = GOLD
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.moveTo(fl.x, fl.y)
        ctx.lineTo(fr.x, fr.y)
        ctx.stroke()
      }
    }

    // VR Browse Test & Train overlay OR Guided Movement Test Routine OR Pose Test Mode
    if (this.vrMode) {
      this.drawVrModeOverlay(ctx, rect)
    } else if (this.routineStage !== 'idle') {
      this.drawRoutineOverlay(ctx, rect)
    } else if (this.testMode) {
      this.drawTestModeOverlay(ctx, rect)
    }

    // Live skeleton + per-segment accuracy coloring (in Test Mode) + dashed violet for inferred legs
    if (this.lastFrame) {
      for (const lane of this.solo ? (['P1'] as const) : LANES) {
        const pf = this.lastFrame.players[lane]
        if (!pf || !pf.valid) continue
        const baseColor = lane === 'P1' ? P1_COLOR : P2_COLOR
        const simErrors = this.testMode ? this.testSim[lane]?.errors : undefined
        const infSet = this.inferredJointSet[lane]

        ctx.lineWidth = Math.max(4, rect.h * 0.0065)
        ctx.lineCap = 'round'
        for (const [a, b] of BONES) {
          const ja = pf.display[a]
          const jb = pf.display[b]
          if (!ja.ok || !jb.ok) continue
          const isInferredBone = infSet.has(a) || infSet.has(b)
          let segColor = isInferredBone ? VIOLET : baseColor
          if (simErrors && !isInferredBone) {
            const matchedSeg = SEGMENT_IDS.find((id) => {
              const [sa, sb] = SEGMENT_JOINTS[id]
              return (sa === a && sb === b) || (sa === b && sb === a)
            })
            if (matchedSeg) {
              const err = simErrors[matchedSeg]
              segColor = err === undefined ? RED : err <= 18 ? GREEN : err <= 38 ? GOLD : RED
            }
          }
          const pa = toScreen(rect, ja)
          const pb = toScreen(rect, jb)
          ctx.strokeStyle = segColor
          ctx.setLineDash(isInferredBone ? [10, 8] : [])
          ctx.beginPath()
          ctx.moveTo(pa.x, pa.y)
          ctx.lineTo(pb.x, pb.y)
          ctx.stroke()
        }
        ctx.setLineDash([])

        const dotR = Math.max(6, Math.round(rect.h * 0.011))
        for (const jn of JOINTS) {
          const pt = pf.j[jn]
          const sp = toScreen(rect, pf.display[jn])
          const isInf = infSet.has(jn)
          ctx.fillStyle = isInf ? VIOLET : pt.ok ? GREEN : RED
          ctx.beginPath()
          ctx.arc(sp.x, sp.y, dotR, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = isInf ? '#0f172a' : '#ffffff'
          ctx.beginPath()
          ctx.arc(sp.x, sp.y, dotR * 0.42, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    // Distance-readable Inferred Posture Pill when Small Room Lower-Body Inference is active
    if (this.smallRoom && !this.calibrating && this.routineStage !== 'summary' && this.inferredState.P1) {
      const st = this.inferredState.P1
      const label = `SMALL ROOM INFER: ${st.posture.toUpperCase()}${st.inferredJoints.length ? ` (${st.inferredJoints.length} VIRTUAL JTS)` : ' (FULL VIEW)'}`
      const pw = Math.min(rect.w * 0.5, 480)
      const ph = Math.max(40, rect.h * 0.056)
      const px = rect.x + rect.w / 2 - pw / 2
      const py = rect.y + rect.h * 0.055
      ctx.fillStyle = 'rgba(15, 10, 34, 0.88)'
      ctx.strokeStyle = VIOLET
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.roundRect(px, py, pw, ph, 14)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#f3e8ff'
      ctx.font = `900 ${Math.round(Math.min(18, ph * 0.46))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, px + pw / 2, py + ph / 2)
    }
    ctx.restore()
  }

  dispose() {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId)
    this.camera.stop()
    this.provider?.dispose()
  }
}
