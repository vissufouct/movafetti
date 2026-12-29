import { clock } from '../core/clock'
import { GAMES } from '../core/strings'
import { DIFFICULTIES, GAME_ORDER, type Difficulty, type GameId, type Lane } from '../core/types'
import { CAMERA_PROFILES, type CameraProfile } from '../core/settings'
import type { PlayerCount, SoloMode } from '../core/session'
import type { SyntheticAction, SyntheticPoseProvider } from '../providers/synthetic'
import type { Calibration } from '../core/calibration'
import { computeSimCommand } from './bot'

export interface SimulatorHost {
  getSynthetic(): SyntheticPoseProvider | null
  enableSyntheticTestMode(): Promise<void>
  enterSimulatedMatch(opts: {
    gameId: GameId
    players: PlayerCount
    soloMode: SoloMode
    difficulty: Difficulty
    lowImpact: boolean
    cameraProfile: CameraProfile
  }): void
  enterSimulatedCircuit(opts: {
    players: PlayerCount
    soloMode: SoloMode
    difficulty: Difficulty
    lowImpact: boolean
    cameraProfile: CameraProfile
  }): void
  enterSimulatedCalibration(opts: {
    players: PlayerCount
    soloMode: SoloMode
    cameraProfile: CameraProfile
  }): void
  enterSimulatedTournament(opts: {
    difficulty: Difficulty
    lowImpact: boolean
    cameraProfile: CameraProfile
  }): void
  openSimulatedOnlineLobby(): void
  fastFinishSimulatedMatch(): void
  triggerStartIfReady(): void
  getSimSnapshot(): {
    screen: string
    playMode: string
    selectedGame: GameId
    playerCount: PlayerCount
    soloMode: SoloMode
    enginePhase: string | null
    matchTimeMs: number
    gameState: unknown
    calibrations: Partial<Record<Lane, Calibration>>
    calStage: 'spot-lock' | 'calibrating' | 'wait-hand'
    calLane: Lane
    calPhase: 'relaxed' | 'wide' | 'overhead' | 'done'
    bestScore: number | null
  }
}

const QUICK_ACTIONS: { id: SyntheticAction; label: string }[] = [
  { id: 'relaxed', label: 'Relax' },
  { id: 'ready', label: '✋ Hand Up' },
  { id: 'wide', label: '↔ Wide' },
  { id: 'overhead', label: '🙌 Overhead' },
  { id: 'centre', label: '⚠ Crowd' },
  { id: 'duck', label: '▼ Duck' },
  { id: 'jump', label: '▲ Jump' },
  { id: 'step-left', label: '◀ Step L' },
  { id: 'step-right', label: 'Step R ▶' },
  { id: 'punch-high', label: '✊ Punch' },
  { id: 'kick', label: '🦵 Kick' },
  { id: 'clap', label: '👏 Clap' },
  { id: 'sumo-brace', label: '🛡 Block' },
  { id: 'star', label: '⭐ Star' },
  { id: 'missing', label: '❌ Lost' },
]

/**
 * Dedicated Simulator Studio mounted ONLY on the special `/simulator` URL.
 * Lets you launch any of the 12 games in 1P Pure Solo (Wide High Score),
 * 1P Vs Computer, 2P, Party Circuit, or Online Lobby, toggle game-aware
 * Auto-Play bots for P1/P2, trigger manual actions, adjust time scale
 * (0.5×–2×), and fast-finish matches to test results & confetti.
 */
export class SimulatorStudio {
  private el: HTMLElement
  private collapsed = false
  private selectedGame: GameId = 'laser-dodge'
  private playerCount: PlayerCount = 2
  private soloMode: SoloMode = 'pure'
  private difficulty: Difficulty = 'standard'
  private lowImpact = false
  private cameraProfile: CameraProfile = 'small-room'
  private humanMotion = true
  private showcaseAutoNext = false
  private autoBot: Record<Lane, boolean> = { P1: true, P2: true }
  private botNextThinkMs: Record<Lane, number> = { P1: 0, P2: 0 }
  private introSeenAtMs: number | null = null
  private calSpotSeenAtMs: number | null = null
  private resultSeenAtMs: number | null = null
  private timeScale = 1
  private timer: number | null = null

  constructor(private readonly host: SimulatorHost) {
    this.el = document.createElement('aside')
    this.el.className = 'sim-studio'
    this.el.setAttribute('data-testid', 'simulator-studio')
    document.body.append(this.el)
    this.injectStyles()
    this.render()
    this.startTick()
  }

  private injectStyles() {
    if (document.getElementById('sim-studio-css')) return
    const style = document.createElement('style')
    style.id = 'sim-studio-css'
    style.textContent = `
      .sim-studio {
        position: fixed;
        bottom: 12px;
        right: 12px;
        z-index: 90;
        width: 400px;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 80px);
        overflow-y: auto;
        background: rgba(9, 14, 28, 0.96);
        border: 2px solid #38bdf8;
        border-radius: 16px;
        padding: 12px 14px;
        box-shadow: 0 18px 50px rgba(0, 0, 0, 0.7);
        font-size: 13px;
        color: #f8fafc;
        backdrop-filter: blur(10px);
      }
      .sim-studio.collapsed {
        width: auto;
        padding: 8px 12px;
      }
      .sim-hdr {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 8px;
      }
      .sim-studio.collapsed .sim-hdr { margin-bottom: 0; }
      .sim-sec {
        border-top: 1px solid rgba(148,163,184,0.22);
        padding-top: 8px;
        margin-top: 8px;
      }
      .sim-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin-top: 6px;
      }
      .sim-btn {
        min-height: 30px;
        min-width: auto;
        padding: 4px 9px;
        border-radius: 8px;
        border: 1px solid rgba(148,163,184,0.3);
        background: #1e293b;
        color: #f8fafc;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
      .sim-btn:hover { background: #334155; }
      .sim-btn.primary { background: #22e5ff; color: #031522; border-color: transparent; }
      .sim-btn.accent { background: #ff8a1f; color: #031522; border-color: transparent; }
      .sim-btn.active { background: #0ea5e9; color: #031522; border-color: transparent; }
      .sim-select {
        min-height: 32px;
        padding: 4px 8px;
        border-radius: 8px;
        background: #0f172a;
        border: 1px solid rgba(148,163,184,0.35);
        color: #f8fafc;
        font-size: 12px;
      }
      .sim-stat {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11px;
        color: #94a3b8;
        margin-top: 6px;
      }
    `
    document.head.append(style)
  }

  private startTick() {
    this.timer = window.setInterval(() => {
      const synth = this.host.getSynthetic()
      if (!synth) return
      synth.humanMotion = this.humanMotion
      const snap = this.host.getSimSnapshot()

      // Live telemetry update
      const statEl = this.el.querySelector('[data-sim-stat]')
      if (statEl) {
        const modeStr =
          snap.playerCount === 2 ? '2P' : snap.soloMode === 'pure' ? '1P Pure Solo' : '1P Vs CPU'
        const bestStr = snap.bestScore !== null ? ` | Best: ${snap.bestScore}` : ''
        statEl.textContent = `${snap.screen} | ${snap.selectedGame} | ${modeStr} | ${(snap.matchTimeMs / 1000).toFixed(1)}s${bestStr}`
      }

      // Drive Auto-Play bots across Calibration (Step 0 + Sequential), Intro, Ready, Result (Circuit), and Play
      if (snap.screen === 'calibrate') {
        const now = clock.now()
        this.introSeenAtMs = null
        this.resultSeenAtMs = null
        if (snap.calStage === 'spot-lock') {
          if (this.calSpotSeenAtMs === null) this.calSpotSeenAtMs = now
          const act: SyntheticAction = now - this.calSpotSeenAtMs >= 1600 ? 'ready' : 'relaxed'
          if (this.autoBot.P1) synth.setAction('P1', act)
          if (snap.playerCount === 2 && this.autoBot.P2) synth.setAction('P2', act)
        } else if (snap.calStage === 'wait-hand') {
          this.calSpotSeenAtMs = null
          if (this.autoBot[snap.calLane]) synth.setAction(snap.calLane, 'ready')
        } else {
          this.calSpotSeenAtMs = null
          const want: SyntheticAction =
            snap.calPhase === 'relaxed' ? 'relaxed' : snap.calPhase === 'wide' ? 'wide' : 'overhead'
          if (this.autoBot[snap.calLane]) synth.setAction(snap.calLane, want)
        }
      } else if (snap.screen === 'intro') {
        this.calSpotSeenAtMs = null
        this.resultSeenAtMs = null
        const now = clock.now()
        if (this.introSeenAtMs === null) this.introSeenAtMs = now
        // Let the How-to-Play animation loop visibly for ~2.2 s before Auto-Sim raises its hand
        if (now - this.introSeenAtMs >= 2200) {
          if (this.autoBot.P1) synth.setAction('P1', 'ready')
          if (snap.playerCount === 2 && this.autoBot.P2) synth.setAction('P2', 'ready')
        } else {
          if (this.autoBot.P1) synth.setAction('P1', 'relaxed')
          if (snap.playerCount === 2 && this.autoBot.P2) synth.setAction('P2', 'relaxed')
        }
      } else if (snap.screen === 'practice') {
        // Warm-Up Practice: wait 2.0s then raise hands so match starts hands-free
        const now = clock.now()
        if (this.introSeenAtMs === null) this.introSeenAtMs = now
        if (now - this.introSeenAtMs >= 2000) {
          if (this.autoBot.P1) synth.setAction('P1', 'ready')
          if (snap.playerCount === 2 && this.autoBot.P2) synth.setAction('P2', 'ready')
        } else {
          if (this.autoBot.P1) synth.setAction('P1', 'relaxed')
          if (snap.playerCount === 2 && this.autoBot.P2) synth.setAction('P2', 'relaxed')
        }
      } else if (snap.screen === 'ready') {
        this.introSeenAtMs = null
        this.calSpotSeenAtMs = null
        this.resultSeenAtMs = null
        if (this.autoBot.P1) synth.setAction('P1', 'ready')
        if (snap.playerCount === 2 && this.autoBot.P2) synth.setAction('P2', 'ready')
      } else if (snap.screen === 'result' && this.showcaseAutoNext) {
        // Watch All showcase mode: let the Result screen show briefly, then auto-advance to the next game
        const now = clock.now()
        if (this.resultSeenAtMs === null) this.resultSeenAtMs = now
        if (now - this.resultSeenAtMs >= 2400) {
          this.stepGame(1)
        }
      } else if (snap.screen === 'result' && snap.playMode === 'circuit') {
        // Test hands-free Circuit raise-hand fast-forward on Result screen
        const now = clock.now()
        if (this.resultSeenAtMs === null) this.resultSeenAtMs = now
        if (now - this.resultSeenAtMs >= 2200) {
          if (this.autoBot.P1) synth.setAction('P1', 'ready')
        } else {
          if (this.autoBot.P1) synth.setAction('P1', 'relaxed')
          if (snap.playerCount === 2 && this.autoBot.P2) synth.setAction('P2', 'relaxed')
        }
      } else if (snap.screen === 'play' && snap.enginePhase === 'playing') {
        this.introSeenAtMs = null
        this.calSpotSeenAtMs = null
        this.resultSeenAtMs = null
        const now = clock.now()
        const driveLane = (lane: Lane, skill: 'good' | 'casual') => {
          if (this.humanMotion && now < this.botNextThinkMs[lane]) return
          const isPoseHoldGame =
            snap.selectedGame === 'pose-wall' ||
            snap.selectedGame === 'pose-copycat' ||
            snap.selectedGame === 'pose-memory'
          if (this.humanMotion) {
            // Typical human visual reaction time (~110–260 ms) + occasional brief hesitation.
            // On pose-hold games, keep holding the pose with natural angle wobble instead of
            // randomly dropping arms to 'relaxed' right before wall impact.
            const hesitate = !isPoseHoldGame && Math.random() < (skill === 'good' ? 0.14 : 0.24)
            this.botNextThinkMs[lane] = now + (hesitate ? 260 + Math.random() * 240 : 110 + Math.random() * 150)
            if (hesitate) {
              // Momentary human brain-freeze / late reaction
              synth.setAction(lane, 'relaxed')
              synth.setDescriptor(lane, undefined)
              synth.setOverride(lane, undefined)
              return
            }
          }
          const cmd = computeSimCommand(snap.selectedGame, lane, snap.gameState, snap.calibrations[lane], now, skill)
          let descriptor = cmd.descriptor
          let override = cmd.override

          if (this.humanMotion) {
            // Imperfect human pose angles (±12°–22° natural wobble instead of robotic 100% match)
            if (descriptor) {
              const wobbleDeg = skill === 'good' ? 14 : 24
              const noisyDesc = { ...descriptor }
              for (const k of Object.keys(noisyDesc) as (keyof typeof noisyDesc)[]) {
                const v = noisyDesc[k]
                if (typeof v === 'number') {
                  noisyDesc[k] = v + (Math.random() - 0.5) * 2 * wobbleDeg
                }
              }
              descriptor = noisyDesc
            }
            // Imperfect human hand/foot aim scatter (±35–65 px overshoot/undershoot)
            if (override) {
              const scatter = skill === 'good' ? 38 : 64
              const noisyOv = { ...override }
              for (const k of Object.keys(noisyOv) as (keyof typeof noisyOv)[]) {
                const pt = noisyOv[k]
                if (pt) {
                  noisyOv[k] = {
                    ...pt,
                    x: pt.x + (Math.random() - 0.5) * 2 * scatter,
                    y: pt.y + (Math.random() - 0.5) * 2 * scatter,
                  }
                }
              }
              override = noisyOv
            }
          }

          synth.setAction(lane, cmd.action)
          synth.setDescriptor(lane, descriptor)
          synth.setOverride(lane, override)
        }
        if (this.autoBot.P1) driveLane('P1', 'good')
        if (snap.playerCount === 2 && this.autoBot.P2) driveLane('P2', 'casual')
      }
    }, 50)
  }

  private launchGame(gameId: GameId) {
    this.selectedGame = gameId
    this.introSeenAtMs = null
    this.calSpotSeenAtMs = null
    this.resultSeenAtMs = null
    this.render()
    this.host.enterSimulatedMatch({
      gameId: this.selectedGame,
      players: this.playerCount,
      soloMode: this.soloMode,
      difficulty: this.difficulty,
      lowImpact: this.lowImpact,
      cameraProfile: this.cameraProfile,
    })
  }

  private stepGame(delta: -1 | 1) {
    const idx = GAME_ORDER.indexOf(this.selectedGame)
    const nextIdx = (idx + delta + GAME_ORDER.length) % GAME_ORDER.length
    this.launchGame(GAME_ORDER[nextIdx])
  }

  private render() {
    this.el.classList.toggle('collapsed', this.collapsed)
    const gameIdx = Math.max(0, GAME_ORDER.indexOf(this.selectedGame))
    const gameLabel = `${gameIdx + 1}/${GAME_ORDER.length} · ${GAMES[this.selectedGame].title}`

    if (this.collapsed) {
      this.el.innerHTML = `
        <div class="sim-hdr" style="gap:6px;">
          <button class="sim-btn" data-sim="prev" title="Previous game">◀</button>
          <strong style="color:#38bdf8;white-space:nowrap;font-size:12px;">${gameLabel}</strong>
          <button class="sim-btn" data-sim="next" title="Next game">▶</button>
          <button class="sim-btn ${this.showcaseAutoNext ? 'active' : ''}" data-sim="showcase" title="Auto-advance to next game after each match">📺 Auto</button>
          <button class="sim-btn" data-sim="toggle">Expand</button>
        </div>
      `
      this.el.querySelector('[data-sim="prev"]')?.addEventListener('click', () => this.stepGame(-1))
      this.el.querySelector('[data-sim="next"]')?.addEventListener('click', () => this.stepGame(1))
      this.el.querySelector('[data-sim="showcase"]')?.addEventListener('click', () => {
        this.showcaseAutoNext = !this.showcaseAutoNext
        if (this.showcaseAutoNext && this.host.getSimSnapshot().screen !== 'play') {
          this.launchGame(this.selectedGame)
        } else {
          this.render()
        }
      })
      this.el.querySelector('[data-sim="toggle"]')?.addEventListener('click', () => {
        this.collapsed = false
        this.render()
      })
      return
    }

    this.el.innerHTML = `
      <div class="sim-hdr">
        <strong style="color:#38bdf8;">🧪 MOVAFETTI SIMULATOR (/simulator)</strong>
        <button class="sim-btn" data-sim="toggle">Minimize</button>
      </div>

      <div class="sim-row">
        <button class="sim-btn" data-sim="prev" title="Previous game">◀ Prev</button>
        <select class="sim-select" data-sim="game" style="flex:1;">
          ${GAME_ORDER.map((id, i) => `<option value="${id}" ${id === this.selectedGame ? 'selected' : ''}>${i + 1}/${GAME_ORDER.length} · ${GAMES[id].key} · ${GAMES[id].title}</option>`).join('')}
        </select>
        <button class="sim-btn" data-sim="next" title="Next game">Next ▶</button>
      </div>

      <div class="sim-row">
        <button class="sim-btn ${this.showcaseAutoNext ? 'active' : ''}" data-sim="showcase" style="flex:1;">
          ${this.showcaseAutoNext ? '⏹ Stop Watch All (Auto-Next ON)' : '📺 Watch All Games (Auto-Next)'}
        </button>
        <button class="sim-btn ${this.playerCount === 1 ? 'active' : ''}" data-sim-p="1">1P</button>
        <button class="sim-btn ${this.playerCount === 2 ? 'active' : ''}" data-sim-p="2">2P</button>
      </div>

      ${
        this.playerCount === 1
          ? `<div class="sim-row">
              <span style="font-size:11px;color:#94a3b8;font-weight:700;">Solo Mode:</span>
              <button class="sim-btn ${this.soloMode === 'pure' ? 'active' : ''}" data-sim-solo="pure">Pure Solo (Wide)</button>
              <button class="sim-btn ${this.soloMode === 'cpu' ? 'active' : ''}" data-sim-solo="cpu">Vs Computer</button>
            </div>`
          : ''
      }

      <div class="sim-row">
        <select class="sim-select" data-sim="diff">
          ${DIFFICULTIES.map((d) => `<option value="${d}" ${d === this.difficulty ? 'selected' : ''}>${d}</option>`).join('')}
        </select>
        <select class="sim-select" data-sim="profile" style="flex:1;">
          ${CAMERA_PROFILES.map((p) => `<option value="${p.id}" ${p.id === this.cameraProfile ? 'selected' : ''}>${p.label}</option>`).join('')}
        </select>
      </div>

      <div class="sim-row">
        <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
          <input type="checkbox" data-sim="low" ${this.lowImpact ? 'checked' : ''} /> Low Impact
        </label>
        <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;color:#facc15;font-weight:700;">
          <input type="checkbox" data-sim="humanMotion" ${this.humanMotion ? 'checked' : ''} /> 🧑 Human-Like
        </label>
      </div>

      <div class="sim-row">
        <button class="sim-btn primary" data-sim="launch" style="flex:1;">▶ Enter Simulated Match</button>
        <button class="sim-btn accent" data-sim="circuit">🏁 3-Game Circuit</button>
      </div>

      <div class="sim-row">
        <button class="sim-btn" data-sim="cal" style="border-color:#ffd84d;color:#ffd84d;">🎯 Step 0 Calibration</button>
        <button class="sim-btn" data-sim="tournament" style="border-color:#c084fc;color:#e9d5ff;">🏆 4P Tournament</button>
      </div>

      <div class="sim-row">
        <button class="sim-btn" data-sim="online">🌐 Online Lobby</button>
        <button class="sim-btn" data-sim="finish" style="margin-left:auto;">⏭ Fast Finish Match</button>
      </div>

      <div class="sim-sec">
        <div class="sim-row" style="justify-content:space-between;">
          <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;color:#22e5ff;font-weight:700;">
            <input type="checkbox" data-sim-auto="P1" ${this.autoBot.P1 ? 'checked' : ''} /> Auto-Sim P1
          </label>
          ${
            this.playerCount === 2
              ? `<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;color:#ff8a1f;font-weight:700;">
                  <input type="checkbox" data-sim-auto="P2" ${this.autoBot.P2 ? 'checked' : ''} /> Auto-Sim P2
                </label>`
              : ''
          }
          <div class="sim-row" style="margin-top:0;">
            ${[0.5, 1, 2]
              .map((s) => `<button class="sim-btn ${this.timeScale === s ? 'active' : ''}" data-sim-spd="${s}">${s}×</button>`)
              .join('')}
          </div>
        </div>
      </div>

      <div class="sim-sec">
        <div style="color:#22e5ff;font-weight:800;font-size:11px;">P1 MANUAL ACTIONS (uncheck Auto-Sim P1)</div>
        <div class="sim-row">
          ${QUICK_ACTIONS.map((a) => `<button class="sim-btn" data-act-p1="${a.id}">${a.label}</button>`).join('')}
        </div>
      </div>

      ${
        this.playerCount === 2
          ? `<div class="sim-sec">
              <div style="color:#ff8a1f;font-weight:800;font-size:11px;">P2 MANUAL ACTIONS (uncheck Auto-Sim P2)</div>
              <div class="sim-row">
                ${QUICK_ACTIONS.map((a) => `<button class="sim-btn" data-act-p2="${a.id}">${a.label}</button>`).join('')}
              </div>
            </div>`
          : ''
      }

      <div class="sim-stat" data-sim-stat>Ready to simulate.</div>
    `

    this.el.querySelector('[data-sim="toggle"]')?.addEventListener('click', () => {
      this.collapsed = true
      this.render()
    })
    this.el.querySelector('[data-sim="prev"]')?.addEventListener('click', () => this.stepGame(-1))
    this.el.querySelector('[data-sim="next"]')?.addEventListener('click', () => this.stepGame(1))
    this.el.querySelector('[data-sim="showcase"]')?.addEventListener('click', () => {
      this.showcaseAutoNext = !this.showcaseAutoNext
      if (this.showcaseAutoNext) {
        this.collapsed = true
        this.launchGame(this.selectedGame)
      } else {
        this.render()
      }
    })
    this.el.querySelector<HTMLSelectElement>('[data-sim="game"]')?.addEventListener('change', (e) => {
      this.selectedGame = (e.target as HTMLSelectElement).value as GameId
    })
    this.el.querySelectorAll<HTMLElement>('[data-sim-p]').forEach((b) =>
      b.addEventListener('click', () => {
        this.playerCount = Number(b.dataset.simP) as PlayerCount
        this.render()
      }),
    )
    this.el.querySelectorAll<HTMLElement>('[data-sim-solo]').forEach((b) =>
      b.addEventListener('click', () => {
        this.soloMode = b.dataset.simSolo as SoloMode
        this.render()
      }),
    )
    this.el.querySelector<HTMLSelectElement>('[data-sim="diff"]')?.addEventListener('change', (e) => {
      this.difficulty = (e.target as HTMLSelectElement).value as Difficulty
    })
    this.el.querySelector<HTMLInputElement>('[data-sim="low"]')?.addEventListener('change', (e) => {
      this.lowImpact = (e.target as HTMLInputElement).checked
    })
    this.el.querySelector<HTMLSelectElement>('[data-sim="profile"]')?.addEventListener('change', (e) => {
      this.cameraProfile = (e.target as HTMLSelectElement).value as CameraProfile
    })
    this.el.querySelector<HTMLInputElement>('[data-sim="humanMotion"]')?.addEventListener('change', (e) => {
      this.humanMotion = (e.target as HTMLInputElement).checked
      const synth = this.host.getSynthetic()
      if (synth) synth.humanMotion = this.humanMotion
    })
    this.el.querySelector('[data-sim="launch"]')?.addEventListener('click', () => {
      this.host.enterSimulatedMatch({
        gameId: this.selectedGame,
        players: this.playerCount,
        soloMode: this.soloMode,
        difficulty: this.difficulty,
        lowImpact: this.lowImpact,
        cameraProfile: this.cameraProfile,
      })
    })
    this.el.querySelector('[data-sim="circuit"]')?.addEventListener('click', () => {
      this.host.enterSimulatedCircuit({
        players: this.playerCount,
        soloMode: this.soloMode,
        difficulty: this.difficulty,
        lowImpact: this.lowImpact,
        cameraProfile: this.cameraProfile,
      })
    })
    this.el.querySelector('[data-sim="cal"]')?.addEventListener('click', () => {
      this.calSpotSeenAtMs = null
      this.host.enterSimulatedCalibration({
        players: this.playerCount,
        soloMode: this.soloMode,
        cameraProfile: this.cameraProfile,
      })
    })
    this.el.querySelector('[data-sim="tournament"]')?.addEventListener('click', () => {
      this.host.enterSimulatedTournament({
        difficulty: this.difficulty,
        lowImpact: this.lowImpact,
        cameraProfile: this.cameraProfile,
      })
    })
    this.el.querySelector('[data-sim="online"]')?.addEventListener('click', () => {
      this.host.openSimulatedOnlineLobby()
    })
    this.el.querySelector('[data-sim="finish"]')?.addEventListener('click', () => {
      this.host.fastFinishSimulatedMatch()
    })
    this.el.querySelectorAll<HTMLInputElement>('[data-sim-auto]').forEach((el) =>
      el.addEventListener('change', () => {
        const lane = el.dataset.simAuto as Lane
        this.autoBot[lane] = el.checked
      }),
    )
    this.el.querySelectorAll<HTMLElement>('[data-sim-spd]').forEach((b) =>
      b.addEventListener('click', () => {
        this.timeScale = Number(b.dataset.simSpd)
        clock.setScale(this.timeScale)
        this.render()
      }),
    )
    this.el.querySelectorAll<HTMLElement>('[data-act-p1]').forEach((b) =>
      b.addEventListener('click', () => {
        this.autoBot.P1 = false
        this.host.getSynthetic()?.setAction('P1', b.dataset.actP1 as SyntheticAction)
        this.render()
      }),
    )
    this.el.querySelectorAll<HTMLElement>('[data-act-p2]').forEach((b) =>
      b.addEventListener('click', () => {
        this.autoBot.P2 = false
        this.host.getSynthetic()?.setAction('P2', b.dataset.actP2 as SyntheticAction)
        this.render()
      }),
    )
  }

  dispose() {
    if (this.timer !== null) clearInterval(this.timer)
    clock.setScale(1)
    this.el.remove()
  }
}
