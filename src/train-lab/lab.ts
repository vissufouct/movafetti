import { AudioEngine } from '../audio/engine'
import {
  analyzeWorldDepthAndTilt,
  AntiTeleportGuard,
  AutoScaleAdapter,
  OneEuroTrackFilter,
  type DepthTiltMetrics,
} from '../core/accuracy-lab'
import { BONES } from '../core/body'
import { Calibrator, evaluateSpotLock, type Calibration, type CalPhase, type SpotLockState } from '../core/calibration'
import { clock } from '../core/clock'
import { toDisplayPose } from '../core/landmarks'
import { LaneTracker } from '../core/lanes'
import { inferLowerBody } from '../core/lower-body-infer'
import {
  evaluateMoveDetector,
  extractFeatureRow,
  REHEARSAL_GAMES,
  summarizeClip,
  type ClipSummary,
  type PoseFeatureRow,
  type RehearsalMoveId,
} from '../core/rehearsal-features'
import { CAMERA_PROFILES, type CameraProfile } from '../core/settings'
import { containRect, toScreen } from '../core/transform'
import { JOINTS, type FrameInput, type GameId, type JointName } from '../core/types'
import { CameraManager, type CameraError } from '../providers/camera'
import { MediaPipePoseProvider } from '../providers/mediapipe'
import { drawCalibrationOverlay } from '../render/canvas'

type RepLabel = 'unlabeled' | 'approved' | 'missed' | 'false-trigger'

type RecordedRep = {
  repId: number
  timestampIso: string
  gameId: GameId
  moveId: RehearsalMoveId
  isDecoy: boolean
  cameraProfile: CameraProfile
  detectorFired: boolean
  detectorPeakPct: number
  label: RepLabel
  summary: ClipSummary
  frames: PoseFeatureRow[]
  /** Compact normalized 2D skeleton snapshots for mini stick-figure replay in UI (not exported). */
  previewFrames: Array<Partial<Record<JointName, { x: number; y: number }>>>
}

const P1_COLOR = '#22e5ff'
const GOLD = '#ffd84d'
const RED = '#ff3355'
const GREEN = '#34d399'
const VIOLET = '#c084fc'

const PREP_MS = 1500
const REC_MS = 2200
const TAG_MS = 4500
const TAG_HOLD_MS = 600

/**
 * Dedicated `/train` Per-Game Rehearsal & Training Lab.
 * Rehearses real gameplay moves per game, captures 16-number height-invariant pose feature clips,
 * supports hands-free Right-Hand Approve / Left-Hand Reject tagging + stick-figure review replay,
 * and exports labeled JSON datasets to build per-game trained layers.
 */
export class RehearsalTrainLab {
  private camera = new CameraManager()
  private audio = new AudioEngine()
  private provider: MediaPipePoseProvider | null = null
  private laneTracker = new LaneTracker()
  private filter = new OneEuroTrackFilter('P1')
  private antiTeleport = new AntiTeleportGuard()
  private autoScale = new AutoScaleAdapter()
  private calibrator = new Calibrator('P1')
  private calibration: Calibration | null = null
  private adaptedCalibration: Calibration | null = null

  private video: HTMLVideoElement
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private topEl: HTMLElement
  private panelEl: HTMLElement

  private cameraProfile: CameraProfile = 'small-room'
  private selectedGameIdx = 0
  private selectedMoveIdx = 0
  private targetReps = 5
  private handsFreeTag = true

  private loadingModel = false
  private camError: CameraError | null = null
  private frameW = 1280
  private frameH = 720
  private lastFrame: FrameInput | null = null
  private inferredJoints = new Set<JointName>()
  private depthTilt: DepthTiltMetrics = { forwardReachM: 0, zPunchPct: 0, pitchDeg: 0, verticalComp: 1, hasWorld: false }
  private baselinePitchDeg = 0

  // Calibration state (identical Step 0 Spot Lock + R3 calibration)
  private calibrating = false
  private calStage: 'spot-lock' | 'calibrating' = 'spot-lock'
  private spotLockState: SpotLockState | null = null
  private calHandMs = 0
  private calLastPhase: CalPhase = 'relaxed'
  private calSpokeHold = false
  private calBipCount = 0

  // Rehearsal Set state machine
  private setStage: 'idle' | 'prep' | 'recording' | 'tag' = 'idle'
  private repCurrent = 0
  private stageElapsedMs = 0
  private liveMovePct = 0
  private repPeakPct = 0
  private repFired = false
  private activeFrames: PoseFeatureRow[] = []
  private activePreview: Array<Partial<Record<JointName, { x: number; y: number }>>> = []
  private tagRightHoldMs = 0
  private tagLeftHoldMs = 0
  private pendingRep: RecordedRep | null = null

  private reps: RecordedRep[] = []
  private repSeq = 0
  private replayRepId: number | null = null
  private replayFrameIdx = 0
  private rafId: number | null = null
  private lastTickMs = 0
  private lastPanelMs = 0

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
    this.topEl.className = 'train-top'
    this.panelEl = document.createElement('aside')
    this.panelEl.className = 'train-panel'
    this.panelEl.setAttribute('data-testid', 'train-lab')

    this.root.append(stageWrap, this.topEl, this.panelEl)
    this.renderControls()
    this.renderPanel()
    this.startLoop()
  }

  private get smallRoom() {
    return (CAMERA_PROFILES.find((p) => p.id === this.cameraProfile) ?? CAMERA_PROFILES[0]).smallRoom
  }

  private get modelVariant() {
    return (CAMERA_PROFILES.find((p) => p.id === this.cameraProfile) ?? CAMERA_PROFILES[0]).modelVariant
  }

  private get curGame() {
    return REHEARSAL_GAMES[this.selectedGameIdx] ?? REHEARSAL_GAMES[0]
  }

  private get curMove() {
    return this.curGame.moves[this.selectedMoveIdx] ?? this.curGame.moves[0]
  }

  private get effectiveCal() {
    return this.adaptedCalibration ?? this.calibration
  }

  private injectStyles() {
    if (document.getElementById('trainlab-css')) return
    const st = document.createElement('style')
    st.id = 'trainlab-css'
    st.textContent = `
      .train-top {
        position: fixed;
        top: 10px;
        left: 12px;
        right: 374px;
        z-index: 40;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 10px 14px;
        border-radius: 14px;
        background: rgba(8, 13, 24, 0.92);
        border: 1.5px solid rgba(192, 132, 252, 0.55);
        backdrop-filter: blur(8px);
        font-size: 13px;
      }
      .train-panel {
        position: fixed;
        top: 10px;
        right: 12px;
        bottom: 10px;
        width: 350px;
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
      .train-card {
        background: rgba(15, 23, 42, 0.88);
        border: 1px solid rgba(148, 163, 184, 0.22);
        border-radius: 12px;
        padding: 10px;
      }
      .train-rep {
        border: 1px solid rgba(148, 163, 184, 0.25);
        border-radius: 10px;
        padding: 8px;
        margin-top: 6px;
        background: rgba(2, 6, 23, 0.65);
      }
      .train-rep.approved { border-color: ${GREEN}; }
      .train-rep.missed, .train-rep.false-trigger { border-color: ${RED}; }
      .train-tag-btn {
        min-height: 26px;
        padding: 2px 7px;
        font-size: 11px;
        font-weight: 800;
        border-radius: 7px;
        border: 1px solid rgba(148,163,184,0.35);
        background: #1e293b;
        color: #f8fafc;
        cursor: pointer;
      }
      .train-tag-btn.on-ok { background: ${GREEN}; color: #020617; border-color: ${GREEN}; }
      .train-tag-btn.on-bad { background: ${RED}; color: #fff; border-color: ${RED}; }
      @media (max-width: 860px) {
        .train-top { right: 12px; }
        .train-panel { top: auto; height: 42vh; width: calc(100vw - 24px); }
      }
    `
    document.head.append(st)
  }

  private async startCamera() {
    this.audio.ensure()
    this.camError = null
    this.renderControls()
    try {
      await this.camera.start(this.video)
      this.frameW = this.video.videoWidth || 1280
      this.frameH = this.video.videoHeight || 720
      await this.ensureProvider()
    } catch (err) {
      this.camError = (err as CameraError)?.kind
        ? (err as CameraError)
        : { kind: 'unknown', message: 'Camera error', hint: 'Allow camera permission and retry.' }
    }
    this.renderControls()
    this.renderPanel()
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

  private startCalibration() {
    if (!this.camera.isActive) return
    this.audio.ensure()
    this.setStage = 'idle'
    this.calibrator = new Calibrator('P1')
    this.calibration = null
    this.adaptedCalibration = null
    this.antiTeleport.reset()
    this.autoScale.reset()
    this.calStage = 'spot-lock'
    this.spotLockState = null
    this.calHandMs = 0
    this.calLastPhase = 'relaxed'
    this.calSpokeHold = false
    this.calBipCount = 0
    this.calibrating = true
    this.audio.speak('Step into the center circle, then raise your hand to lock your spot.')
    this.renderControls()
  }

  private startRehearsalSet() {
    if (!this.camera.isActive || !this.effectiveCal) return
    this.audio.ensure()
    this.calibrating = false
    this.repCurrent = 1
    this.setStage = 'prep'
    this.stageElapsedMs = 0
    this.liveMovePct = 0
    this.repPeakPct = 0
    this.repFired = false
    this.activeFrames = []
    this.activePreview = []
    this.pendingRep = null
    this.audio.playSfx('ready')
    this.audio.speak(`Starting ${this.curGame.title}, ${this.curMove.label}. Rep 1 of ${this.targetReps}. Get ready!`)
    this.renderControls()
  }

  private stopRehearsalSet() {
    this.setStage = 'idle'
    this.pendingRep = null
    this.audio.stopSpeaking()
    this.renderControls()
    this.renderPanel()
  }

  private exportTrainingJson() {
    const g = this.curGame
    const gameReps = this.reps.filter((r) => r.gameId === g.gameId)
    const exportReps = gameReps.length > 0 ? gameReps : this.reps
    const payload = {
      meta: {
        app: 'MOVAFETTI Per-Game Training Lab',
        schemaVersion: 1,
        timestampIso: new Date().toISOString(),
        gameId: g.gameId,
        gameTitle: g.title,
        streamW: this.frameW,
        streamH: this.frameH,
        cameraProfile: this.cameraProfile,
        smallRoom: this.smallRoom,
        modelVariant: this.modelVariant,
        poseHz: this.provider?.status().poseHz ?? 0,
      },
      calibration: this.effectiveCal
        ? {
            H: Number(this.effectiveCal.H.toFixed(1)),
            W: Number(this.effectiveCal.W.toFixed(1)),
            neutralHipY: Number(this.effectiveCal.neutralHipY.toFixed(1)),
            F: Number(this.effectiveCal.F.toFixed(1)),
            reduced: this.effectiveCal.reduced,
          }
        : null,
      counts: {
        total: exportReps.length,
        approved: exportReps.filter((r) => r.label === 'approved').length,
        missed: exportReps.filter((r) => r.label === 'missed').length,
        falseTrigger: exportReps.filter((r) => r.label === 'false-trigger').length,
        unlabeled: exportReps.filter((r) => r.label === 'unlabeled').length,
      },
      reps: exportReps.map(({ previewFrames: _omit, ...rest }) => rest),
    }

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const a = document.createElement('a')
    a.href = url
    a.download = `movafetti-train-${g.gameId}-${stamp}.json`
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }

  private renderControls() {
    const camOn = this.camera.isActive
    const canRec = camOn && Boolean(this.effectiveCal)
    const isRunning = this.setStage !== 'idle'
    const selStyle =
      'min-height:32px;padding:2px 8px;border-radius:8px;background:#0f172a;color:#f8fafc;border:1px solid rgba(148,163,184,0.35);'

    this.topEl.innerHTML = `
      <strong style="color:${VIOLET};letter-spacing:0.05em;">🎓 TRAIN LAB (/train)</strong>
      <button class="btn ${camOn ? 'btn-danger' : 'btn-primary'}" style="min-height:34px;padding:4px 12px;" data-tr="cam">
        ${this.loadingModel ? 'Loading…' : camOn ? 'Stop Camera' : 'Enable Camera'}
      </button>
      <select data-tr="profile" style="${selStyle}">
        ${CAMERA_PROFILES.map((p) => `<option value="${p.id}" ${p.id === this.cameraProfile ? 'selected' : ''}>${p.label}</option>`).join('')}
      </select>
      <button class="btn" style="min-height:34px;padding:4px 12px;border-color:${GOLD};color:${GOLD};" data-tr="cal" ${camOn ? '' : 'disabled'}>
        ${this.calibrating ? 'Restart Cal' : this.effectiveCal ? 'Recalibrate' : 'Calibrate'}
      </button>
      <select data-tr="game" style="${selStyle}border-color:${P1_COLOR};">
        ${REHEARSAL_GAMES.map((g, i) => `<option value="${i}" ${i === this.selectedGameIdx ? 'selected' : ''}>Game: ${g.title}</option>`).join('')}
      </select>
      <select data-tr="move" style="${selStyle}border-color:${VIOLET};">
        ${this.curGame.moves.map((m, i) => `<option value="${i}" ${i === this.selectedMoveIdx ? 'selected' : ''}>Move: ${m.label}</option>`).join('')}
      </select>
      <select data-tr="reps" style="${selStyle}">
        <option value="5" ${this.targetReps === 5 ? 'selected' : ''}>5 Reps</option>
        <option value="10" ${this.targetReps === 10 ? 'selected' : ''}>10 Reps</option>
      </select>
      <label class="toggle-label" style="font-size:12px;">
        <input type="checkbox" data-tr="hfTag" ${this.handsFreeTag ? 'checked' : ''} /> Hands-Free Tag
      </label>
      <button class="btn ${isRunning ? 'btn-danger' : 'btn-primary'}" style="min-height:34px;padding:4px 12px;" data-tr="run" ${canRec ? '' : 'disabled'}>
        ${isRunning ? '⏹ Stop Set' : '● Start Rehearsal Set'}
      </button>
      <button class="btn" style="min-height:34px;padding:4px 12px;border-color:${GREEN};color:${GREEN};" data-tr="export" ${this.reps.length ? '' : 'disabled'}>
        ⬇ Export JSON (${this.reps.length})
      </button>
      <a class="btn" href="./camera" style="min-height:32px;padding:3px 9px;text-decoration:none;">📷 Lab</a>
      <a class="btn" href="./" style="min-height:32px;padding:3px 9px;text-decoration:none;">← App</a>
    `

    this.topEl.querySelector('[data-tr="cam"]')?.addEventListener('click', () => {
      if (this.camera.isActive) {
        this.camera.stop()
        this.calibrating = false
        this.setStage = 'idle'
        this.audio.stopSpeaking()
        this.renderControls()
      } else {
        void this.startCamera()
      }
    })
    this.topEl.querySelector<HTMLSelectElement>('[data-tr="profile"]')?.addEventListener('change', (e) => {
      this.cameraProfile = (e.target as HTMLSelectElement).value as CameraProfile
      if (this.camera.isActive) void this.ensureProvider()
    })
    this.topEl.querySelector('[data-tr="cal"]')?.addEventListener('click', () => this.startCalibration())
    this.topEl.querySelector<HTMLSelectElement>('[data-tr="game"]')?.addEventListener('change', (e) => {
      this.selectedGameIdx = Number((e.target as HTMLSelectElement).value)
      this.selectedMoveIdx = 0
      this.renderControls()
      this.renderPanel()
    })
    this.topEl.querySelector<HTMLSelectElement>('[data-tr="move"]')?.addEventListener('change', (e) => {
      this.selectedMoveIdx = Number((e.target as HTMLSelectElement).value)
    })
    this.topEl.querySelector<HTMLSelectElement>('[data-tr="reps"]')?.addEventListener('change', (e) => {
      this.targetReps = Number((e.target as HTMLSelectElement).value) || 5
    })
    this.topEl.querySelector<HTMLInputElement>('[data-tr="hfTag"]')?.addEventListener('change', (e) => {
      this.handsFreeTag = (e.target as HTMLInputElement).checked
    })
    this.topEl.querySelector('[data-tr="run"]')?.addEventListener('click', () => {
      if (this.setStage !== 'idle') this.stopRehearsalSet()
      else this.startRehearsalSet()
    })
    this.topEl.querySelector('[data-tr="export"]')?.addEventListener('click', () => this.exportTrainingJson())
  }

  private renderPanel() {
    const approved = this.reps.filter((r) => r.label === 'approved').length
    const missed = this.reps.filter((r) => r.label === 'missed').length
    const falseT = this.reps.filter((r) => r.label === 'false-trigger').length
    const replayRep = this.reps.find((r) => r.repId === this.replayRepId) ?? null

    this.panelEl.innerHTML = `
      <div class="train-card">
        <div style="font-weight:900;color:${VIOLET};margin-bottom:4px;">DATASET SUMMARY (${this.curGame.title.toUpperCase()})</div>
        ${this.camError ? `<div style="color:${RED};font-weight:800;margin-bottom:6px;">${this.camError.message}</div>` : ''}
        <div style="display:flex;gap:10px;font-weight:800;margin:4px 0;">
          <span style="color:${GREEN};">✓ Good: ${approved}</span>
          <span style="color:${GOLD};">✗ Missed: ${missed}</span>
          <span style="color:${RED};">⚠ False: ${falseT}</span>
        </div>
        <div style="color:#94a3b8;font-size:11px;margin-top:4px;">
          1) Enable Camera → Calibrate · 2) Record 5–10 reps per move (+ Decoy) · 3) Approve/Reject · 4) Export JSON to train this game's layer.
        </div>
      </div>

      ${
        replayRep
          ? `<div class="train-card" style="border-color:${P1_COLOR};">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                <strong style="color:${P1_COLOR};">▶ REPLAY #${replayRep.repId} · ${replayRep.moveId.toUpperCase()}</strong>
                <button class="train-tag-btn" data-rep-close>Close</button>
              </div>
              <canvas data-replay-canvas width="310" height="190" style="width:100%;border-radius:8px;background:#020617;display:block;"></canvas>
              <div style="font-size:11px;color:#cbd5e1;margin-top:5px;">
                Peak: <strong>${replayRep.detectorPeakPct}%</strong> · Lift: ${replayRep.summary.maxHipLiftH}H · Drop: ${replayRep.summary.maxNoseDropH}H · WristSpd: ${replayRep.summary.maxWristSpeedH}H/s
              </div>
            </div>`
          : ''
      }

      <div class="train-card" style="flex:1;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong style="color:#e2e8f0;">RECORDED REPS (${this.reps.length})</strong>
          ${this.reps.length ? `<button class="train-tag-btn" data-rep-clear>Clear All</button>` : ''}
        </div>
        ${
          this.reps.length === 0
            ? `<div style="color:#94a3b8;">No reps recorded yet. Click <strong>● Start Rehearsal Set</strong> after calibrating.</div>`
            : this.reps
                .slice(0, 20)
                .map(
                  (r) => `
                <div class="train-rep ${r.label}">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
                    <span><strong>#${r.repId} ${r.moveId.toUpperCase()}</strong> <span style="color:#94a3b8;">(${r.gameId})</span></span>
                    <span style="font-weight:900;color:${r.detectorFired ? GREEN : GOLD};">${r.detectorFired ? `FIRED ${r.detectorPeakPct}%` : `NO FIRE ${r.detectorPeakPct}%`}</span>
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:4px;">
                    <button class="train-tag-btn ${r.label === 'approved' ? 'on-ok' : ''}" data-tag="${r.repId}:approved">✓ Good</button>
                    <button class="train-tag-btn ${r.label === 'missed' ? 'on-bad' : ''}" data-tag="${r.repId}:missed">✗ Missed</button>
                    <button class="train-tag-btn ${r.label === 'false-trigger' ? 'on-bad' : ''}" data-tag="${r.repId}:false-trigger">⚠ False</button>
                    <button class="train-tag-btn" data-replay="${r.repId}">▶</button>
                    <button class="train-tag-btn" data-del="${r.repId}" style="margin-left:auto;">🗑</button>
                  </div>
                </div>`,
                )
                .join('')
        }
      </div>
    `

    this.panelEl.querySelector('[data-rep-close]')?.addEventListener('click', () => {
      this.replayRepId = null
      this.renderPanel()
    })
    this.panelEl.querySelector('[data-rep-clear]')?.addEventListener('click', () => {
      this.reps = []
      this.replayRepId = null
      this.renderControls()
      this.renderPanel()
    })
    this.panelEl.querySelectorAll<HTMLElement>('[data-tag]').forEach((b) =>
      b.addEventListener('click', () => {
        const [idStr, lbl] = (b.dataset.tag ?? '').split(':')
        const rep = this.reps.find((r) => r.repId === Number(idStr))
        if (rep) rep.label = lbl as RepLabel
        this.renderPanel()
      }),
    )
    this.panelEl.querySelectorAll<HTMLElement>('[data-replay]').forEach((b) =>
      b.addEventListener('click', () => {
        this.replayRepId = Number(b.dataset.replay)
        this.replayFrameIdx = 0
        this.renderPanel()
      }),
    )
    this.panelEl.querySelectorAll<HTMLElement>('[data-del]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = Number(b.dataset.del)
        this.reps = this.reps.filter((r) => r.repId !== id)
        if (this.replayRepId === id) this.replayRepId = null
        this.renderControls()
        this.renderPanel()
      }),
    )
  }

  private stepCalibration(now: number, dtMs: number) {
    if (!this.calibrating || !this.lastFrame) return
    const pf = this.lastFrame.players.P1

    if (this.calStage === 'spot-lock') {
      const spot = evaluateSpotLock(this.lastFrame.players, this.frameW, this.frameH, true, this.smallRoom)
      this.spotLockState = spot
      const raised =
        Boolean(pf?.valid) &&
        pf!.j.lShoulder.ok &&
        pf!.j.rShoulder.ok &&
        ((pf!.j.lWrist.ok && pf!.j.lWrist.y < (pf!.j.lShoulder.y + pf!.j.rShoulder.y) / 2) ||
          (pf!.j.rWrist.ok && pf!.j.rWrist.y < (pf!.j.lShoulder.y + pf!.j.rShoulder.y) / 2))
      if (spot.ok && raised) {
        this.calHandMs += dtMs
        if (this.calHandMs >= 600) {
          this.calStage = 'calibrating'
          this.calHandMs = 0
          this.audio.playSfx('ready')
          this.audio.speak('Spot locked! Stand relaxed to calibrate.')
        }
      } else {
        this.calHandMs = Math.max(0, this.calHandMs - dtMs * 2)
      }
      return
    }

    const st = this.calibrator.update(pf, now, this.frameW, this.frameH, true, this.smallRoom)
    if (st.phase === 'relaxed' && this.provider?.lastWorldPoses[0]) {
      const rawDt = analyzeWorldDepthAndTilt(this.provider.lastWorldPoses[0], 0)
      if (rawDt.hasWorld) this.baselinePitchDeg = rawDt.pitchDeg
    }
    if (st.phase !== 'done') {
      if (st.progress > 0.05 && !this.calSpokeHold) {
        this.calSpokeHold = true
        this.audio.speak('Hold still')
      }
      const bips = st.progress >= 0.75 ? 3 : st.progress >= 0.5 ? 2 : st.progress >= 0.25 ? 1 : 0
      if (bips > this.calBipCount) {
        this.calBipCount = bips
        this.audio.playSfx('cal-bip')
      }
      if (st.progress === 0) this.calBipCount = 0
    }
    if (st.phase !== this.calLastPhase) {
      this.audio.playSfx('cal-beep')
      this.calLastPhase = st.phase
      this.calSpokeHold = false
      this.calBipCount = 0
      if (st.phase === 'wide') this.audio.speak(st.reduced ? 'Bend elbows slightly' : 'Arms wide')
      else if (st.phase === 'overhead') this.audio.speak('Hands overhead')
    }
    if (st.phase === 'done') {
      this.calibration = this.calibrator.result(this.frameW, this.frameH, this.smallRoom)
      this.calibrating = false
      this.audio.speak('Calibration complete! Ready to record rehearsals.')
      this.renderControls()
    }
  }

  private finishPendingRep(label: RepLabel) {
    if (this.pendingRep) {
      this.pendingRep.label = label
      this.reps.unshift(this.pendingRep)
      this.pendingRep = null
    }
    this.repCurrent += 1
    if (this.repCurrent > this.targetReps) {
      this.setStage = 'idle'
      this.audio.playSfx('finish')
      this.audio.speak(`Rehearsal set complete! ${this.targetReps} reps saved.`)
      this.renderControls()
      this.renderPanel()
      return
    }
    this.setStage = 'prep'
    this.stageElapsedMs = 0
    this.liveMovePct = 0
    this.repPeakPct = 0
    this.repFired = false
    this.activeFrames = []
    this.activePreview = []
    this.audio.speak(`Rep ${this.repCurrent} of ${this.targetReps}. Get ready!`)
    this.renderPanel()
  }

  private stepRehearsal(dtMs: number) {
    if (this.setStage === 'idle') return
    const cal = this.effectiveCal
    const pf = this.lastFrame?.players.P1
    if (!cal) return

    this.stageElapsedMs += dtMs

    if (this.setStage === 'prep') {
      if (this.stageElapsedMs >= PREP_MS) {
        this.setStage = 'recording'
        this.stageElapsedMs = 0
        this.liveMovePct = 0
        this.repPeakPct = 0
        this.repFired = false
        this.activeFrames = []
        this.activePreview = []
        this.audio.playSfx('go')
        this.audio.speak(this.curMove.voice)
      }
      return
    }

    if (this.setStage === 'recording') {
      if (pf && pf.valid) {
        const row = extractFeatureRow(pf, cal, this.depthTilt, this.inferredJoints.size, this.stageElapsedMs)
        this.activeFrames.push(row)
        // Store compact 2D normalized skeleton snapshot every 2nd frame for mini replay
        if (this.activeFrames.length % 2 === 1) {
          const snap: Partial<Record<JointName, { x: number; y: number }>> = {}
          for (const jn of JOINTS) {
            if (pf.display[jn].ok) {
              snap[jn] = {
                x: Math.round((pf.display[jn].x / this.frameW) * 1000) / 1000,
                y: Math.round((pf.display[jn].y / this.frameH) * 1000) / 1000,
              }
            }
          }
          this.activePreview.push(snap)
        }
        const det = evaluateMoveDetector(this.curMove.id, row)
        this.liveMovePct = det.pct
        if (det.pct > this.repPeakPct) this.repPeakPct = det.pct
        if (det.fired && !this.repFired) {
          this.repFired = true
          this.audio.playSfx(this.curMove.isDecoy ? 'miss' : 'perfect')
        }
      }

      if (this.stageElapsedMs >= REC_MS) {
        this.repSeq += 1
        this.pendingRep = {
          repId: this.repSeq,
          timestampIso: new Date().toISOString(),
          gameId: this.curGame.gameId,
          moveId: this.curMove.id,
          isDecoy: Boolean(this.curMove.isDecoy),
          cameraProfile: this.cameraProfile,
          detectorFired: this.repFired,
          detectorPeakPct: this.repPeakPct,
          label: 'unlabeled',
          summary: summarizeClip(this.activeFrames),
          frames: this.activeFrames,
          previewFrames: this.activePreview,
        }
        if (this.handsFreeTag) {
          this.setStage = 'tag'
          this.stageElapsedMs = 0
          this.tagRightHoldMs = 0
          this.tagLeftHoldMs = 0
          this.audio.speak(
            this.repFired
              ? 'Detected! Right hand to approve, left hand to reject.'
              : 'Not detected. Right hand to approve, left hand to reject.',
          )
        } else {
          this.finishPendingRep('unlabeled')
        }
      }
      return
    }

    if (this.setStage === 'tag') {
      // Wait 500ms grace period before reading tagging hand
      if (this.stageElapsedMs >= 500 && pf && pf.valid && pf.j.lShoulder.ok && pf.j.rShoulder.ok) {
        const shY = (pf.j.lShoulder.y + pf.j.rShoulder.y) / 2
        // In mirrored display: player's RIGHT hand is rWrist (screen-right), player's LEFT hand is lWrist (screen-left)
        const rightUp = pf.j.rWrist.ok && pf.j.rWrist.y < shY
        const leftUp = pf.j.lWrist.ok && pf.j.lWrist.y < shY
        if (rightUp && !leftUp) {
          this.tagRightHoldMs += dtMs
          this.tagLeftHoldMs = Math.max(0, this.tagLeftHoldMs - dtMs * 2)
        } else if (leftUp && !rightUp) {
          this.tagLeftHoldMs += dtMs
          this.tagRightHoldMs = Math.max(0, this.tagRightHoldMs - dtMs * 2)
        } else {
          this.tagRightHoldMs = Math.max(0, this.tagRightHoldMs - dtMs * 2)
          this.tagLeftHoldMs = Math.max(0, this.tagLeftHoldMs - dtMs * 2)
        }
        if (this.tagRightHoldMs >= TAG_HOLD_MS) {
          this.audio.playSfx('perfect')
          this.finishPendingRep('approved')
          return
        }
        if (this.tagLeftHoldMs >= TAG_HOLD_MS) {
          this.audio.playSfx('miss')
          this.finishPendingRep(this.repFired ? 'false-trigger' : 'missed')
          return
        }
      }
      if (this.stageElapsedMs >= TAG_MS) {
        this.finishPendingRep('unlabeled')
      }
    }
  }

  private drawMiniReplay() {
    if (this.replayRepId === null) return
    const rep = this.reps.find((r) => r.repId === this.replayRepId)
    const cv = this.panelEl.querySelector<HTMLCanvasElement>('[data-replay-canvas]')
    if (!rep || !cv || rep.previewFrames.length === 0) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    this.replayFrameIdx = (this.replayFrameIdx + 0.4) % rep.previewFrames.length
    const snap = rep.previewFrames[Math.floor(this.replayFrameIdx)]
    ctx.fillStyle = '#020617'
    ctx.fillRect(0, 0, cv.width, cv.height)
    ctx.strokeStyle = P1_COLOR
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    for (const [a, b] of BONES) {
      const pa = snap[a]
      const pb = snap[b]
      if (!pa || !pb) continue
      ctx.beginPath()
      ctx.moveTo(pa.x * cv.width, pa.y * cv.height)
      ctx.lineTo(pb.x * cv.width, pb.y * cv.height)
      ctx.stroke()
    }
    if (snap.nose) {
      ctx.fillStyle = GOLD
      ctx.beginPath()
      ctx.arc(snap.nose.x * cv.width, snap.nose.y * cv.height, 6, 0, Math.PI * 2)
      ctx.fill()
    }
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
          const { tracks } = this.laneTracker.update(dp, raw.captureMs, raw.width, raw.height, true)
          let p1 = this.filter.update(tracks.P1, raw.captureMs)
          this.depthTilt = analyzeWorldDepthAndTilt(this.provider.lastWorldPoses[0], this.baselinePitchDeg)
          this.inferredJoints.clear()
          if (!this.calibrating && this.calibration) {
            p1 = this.antiTeleport.apply(p1, this.calibration, raw.captureMs)
            this.adaptedCalibration = this.autoScale.update(p1, this.calibration, this.smallRoom, raw.captureMs)
            if (this.smallRoom && this.adaptedCalibration) {
              const inf = inferLowerBody(p1, this.adaptedCalibration, raw.width, raw.height)
              p1 = inf.frame
              inf.state.inferredJoints.forEach((jn) => this.inferredJoints.add(jn))
            }
          }
          this.lastFrame = { t: raw.captureMs, frameW: raw.width, frameH: raw.height, players: { P1: p1, P2: null } }
          if (this.calibrating) this.stepCalibration(now, dtMs)
          else if (this.setStage !== 'idle') this.stepRehearsal(dtMs)
        }
      }

      this.drawFrame()
      this.drawMiniReplay()
      if (now - this.lastPanelMs >= 400 && this.setStage === 'idle') {
        this.lastPanelMs = now
      }
    }
    this.rafId = requestAnimationFrame(step)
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

    ctx.save()
    if (this.calibrating) {
      const st = this.calibrator.status()
      drawCalibrationOverlay(ctx, rect, {
        activeLane: 'P1',
        activeName: 'Player 1',
        stage: this.calStage,
        phase: st.phase,
        progress: st.progress,
        reduced: st.reduced,
        handProgress: Math.min(1, this.calHandMs / 600),
        solo: true,
        spotLock: this.spotLockState ?? undefined,
      })
    }

    // Draw live skeleton (solid cyan for real, dashed violet for inferred lower legs)
    const pf = this.lastFrame?.players.P1
    if (pf && pf.valid) {
      ctx.lineWidth = Math.max(4, rect.h * 0.0065)
      ctx.lineCap = 'round'
      for (const [a, b] of BONES) {
        if (!pf.display[a].ok || !pf.display[b].ok) continue
        const inf = this.inferredJoints.has(a) || this.inferredJoints.has(b)
        const pa = toScreen(rect, pf.display[a])
        const pb = toScreen(rect, pf.display[b])
        ctx.strokeStyle = inf ? VIOLET : P1_COLOR
        ctx.setLineDash(inf ? [10, 8] : [])
        ctx.beginPath()
        ctx.moveTo(pa.x, pa.y)
        ctx.lineTo(pb.x, pb.y)
        ctx.stroke()
      }
      ctx.setLineDash([])
    }

    // Distance-readable Rehearsal Set cards
    if (this.setStage !== 'idle') {
      const bw = Math.min(rect.w * 0.72, 740)
      const bh = Math.max(170, rect.h * 0.25)
      const bx = rect.x + rect.w / 2 - bw / 2
      const by = rect.y + rect.h * 0.14
      const border =
        this.setStage === 'recording' ? (this.repFired ? GREEN : RED) : this.setStage === 'tag' ? VIOLET : GOLD

      ctx.fillStyle = 'rgba(6, 11, 24, 0.92)'
      ctx.strokeStyle = border
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.roundRect(bx, by, bw, bh, 22)
      ctx.fill()
      ctx.stroke()

      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = GOLD
      ctx.font = `900 ${Math.round(Math.min(20, bh * 0.13))}px system-ui, sans-serif`
      ctx.fillText(
        `${this.curGame.title.toUpperCase()} · ${this.curMove.label.toUpperCase()} · REP ${this.repCurrent}/${this.targetReps}`,
        bx + bw / 2,
        by + bh * 0.2,
      )

      if (this.setStage === 'prep') {
        ctx.fillStyle = '#ffffff'
        ctx.font = `italic 900 ${Math.round(Math.min(48, bw * 0.075))}px "Arial Black", Impact, sans-serif`
        ctx.fillText('GET READY…', bx + bw / 2, by + bh * 0.54)
        ctx.fillStyle = '#cbd5e1'
        ctx.font = `800 ${Math.round(Math.min(20, bw * 0.032))}px system-ui, sans-serif`
        ctx.fillText(this.curMove.cue, bx + bw / 2, by + bh * 0.82)
      } else if (this.setStage === 'recording') {
        ctx.fillStyle = this.repFired ? GREEN : RED
        ctx.font = `italic 900 ${Math.round(Math.min(54, bw * 0.085))}px "Arial Black", Impact, sans-serif`
        ctx.fillText(
          this.repFired ? `✓ DETECTED (${this.repPeakPct}%)` : `● REC  ${this.liveMovePct}%`,
          bx + bw / 2,
          by + bh * 0.54,
        )
        const pw = bw * 0.72
        ctx.fillStyle = '#1e293b'
        ctx.beginPath()
        ctx.roundRect(bx + bw / 2 - pw / 2, by + bh * 0.8, pw, 12, 6)
        ctx.fill()
        ctx.fillStyle = this.repFired ? GREEN : RED
        ctx.beginPath()
        ctx.roundRect(bx + bw / 2 - pw / 2, by + bh * 0.8, pw * Math.min(1, this.stageElapsedMs / REC_MS), 12, 6)
        ctx.fill()
      } else if (this.setStage === 'tag') {
        ctx.fillStyle = this.repFired ? GREEN : GOLD
        ctx.font = `900 ${Math.round(Math.min(28, bw * 0.045))}px system-ui, sans-serif`
        ctx.fillText(
          this.repFired ? `DETECTOR FIRED (${this.repPeakPct}%) — WAS IT RIGHT?` : `NOT DETECTED (${this.repPeakPct}%) — WAS IT RIGHT?`,
          bx + bw / 2,
          by + bh * 0.44,
        )
        ctx.fillStyle = '#ffffff'
        ctx.font = `900 ${Math.round(Math.min(22, bw * 0.036))}px system-ui, sans-serif`
        ctx.fillText('✋ LEFT HAND = ✗ REJECT     |     ✋ RIGHT HAND = ✓ APPROVE', bx + bw / 2, by + bh * 0.68)

        // Left (reject) and Right (approve) hold bars
        const halfW = bw * 0.34
        ctx.fillStyle = '#1e293b'
        ctx.beginPath()
        ctx.roundRect(bx + bw * 0.1, by + bh * 0.82, halfW, 10, 5)
        ctx.roundRect(bx + bw * 0.56, by + bh * 0.82, halfW, 10, 5)
        ctx.fill()
        ctx.fillStyle = RED
        ctx.beginPath()
        ctx.roundRect(bx + bw * 0.1, by + bh * 0.82, halfW * Math.min(1, this.tagLeftHoldMs / TAG_HOLD_MS), 10, 5)
        ctx.fill()
        ctx.fillStyle = GREEN
        ctx.beginPath()
        ctx.roundRect(bx + bw * 0.56, by + bh * 0.82, halfW * Math.min(1, this.tagRightHoldMs / TAG_HOLD_MS), 10, 5)
        ctx.fill()
      }
    }
    ctx.restore()
  }

  dispose() {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId)
    this.audio.stopSpeaking()
    this.camera.stop()
    this.provider?.dispose()
  }
}
