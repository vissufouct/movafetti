import { clock } from '../core/clock'
import { GAMES } from '../core/strings'
import { DIFFICULTIES, GAME_ORDER, type Difficulty, type GameId, type Lane } from '../core/types'
import type { PlayerCount } from '../core/session'
import type { SyntheticAction, SyntheticPoseProvider } from '../providers/synthetic'
import type { Calibration } from '../core/calibration'
import { computeSimCommand } from './bot'

export interface SimulatorHost {
  getSynthetic(): SyntheticPoseProvider | null
  enableSyntheticTestMode(): Promise<void>
  enterSimulatedMatch(opts: { gameId: GameId; players: PlayerCount; difficulty: Difficulty; lowImpact: boolean }): void
  triggerStartIfReady(): void
  getSimSnapshot(): {
    screen: string
    selectedGame: GameId
    playerCount: PlayerCount
    enginePhase: string | null
    matchTimeMs: number
    gameState: unknown
    calibrations: Partial<Record<Lane, Calibration>>
  }
}

const QUICK_ACTIONS: { id: SyntheticAction; label: string }[] = [
  { id: 'relaxed', label: 'Relax' },
  { id: 'ready', label: '✋ Hand Up' },
  { id: 'duck', label: '▼ Duck' },
  { id: 'jump', label: '▲ Jump' },
  { id: 'step-left', label: '◀ Step L' },
  { id: 'step-right', label: 'Step R ▶' },
  { id: 'punch-high', label: '✊ Punch' },
  { id: 'kick', label: '🦵 Kick' },
  { id: 'sumo-brace', label: '🛡 Block' },
  { id: 'star', label: '⭐ Star' },
  { id: 'sumo-charge-open', label: '⚡ Charge' },
  { id: 'sumo-push-extend', label: '💥 Push' },
  { id: 'missing', label: '❌ Lost' },
]

/**
 * Dedicated Simulator Studio mounted ONLY on the special `/simulator` URL.
 * Lets you launch any of the 13 games in 1-Player or 2-Player mode, toggle
 * game-aware Auto-Play bots for P1/P2, manually trigger actions, adjust time
 * scale (0.5×–2×), and inspect live match state without standing in front of a camera.
 */
export class SimulatorStudio {
  private el: HTMLElement
  private collapsed = false
  private selectedGame: GameId = 'laser-dodge'
  private playerCount: PlayerCount = 2
  private difficulty: Difficulty = 'standard'
  private lowImpact = false
  private autoBot: Record<Lane, boolean> = { P1: true, P2: true }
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
        width: 380px;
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
      const snap = this.host.getSimSnapshot()

      // Live telemetry update
      const statEl = this.el.querySelector('[data-sim-stat]')
      if (statEl) {
        statEl.textContent = `Screen: ${snap.screen} | Game: ${snap.selectedGame} | ${snap.playerCount}P | Time: ${(snap.matchTimeMs / 1000).toFixed(1)}s`
      }

      // Drive Auto-Play bots during live match (and auto-raise hand on Ready when auto-sim is on!)
      if (snap.screen === 'ready') {
        if (this.autoBot.P1) synth.setAction('P1', 'ready')
        if (snap.playerCount === 2 && this.autoBot.P2) synth.setAction('P2', 'ready')
      } else if (snap.screen === 'play' && snap.enginePhase === 'playing') {
        const now = clock.now()
        if (this.autoBot.P1) {
          const cmd = computeSimCommand(snap.selectedGame, 'P1', snap.gameState, snap.calibrations.P1, now, 'good')
          synth.setAction('P1', cmd.action)
          synth.setDescriptor('P1', cmd.descriptor)
          synth.setOverride('P1', cmd.override)
        }
        if (snap.playerCount === 2 && this.autoBot.P2) {
          const cmd = computeSimCommand(snap.selectedGame, 'P2', snap.gameState, snap.calibrations.P2, now, 'casual')
          synth.setAction('P2', cmd.action)
          synth.setDescriptor('P2', cmd.descriptor)
          synth.setOverride('P2', cmd.override)
        }
      }
    }, 50)
  }

  private render() {
    this.el.classList.toggle('collapsed', this.collapsed)
    if (this.collapsed) {
      this.el.innerHTML = `
        <div class="sim-hdr">
          <strong style="color:#38bdf8;">🧪 SIMULATOR</strong>
          <button class="sim-btn" data-sim="toggle">Expand</button>
        </div>
      `
      this.el.querySelector('[data-sim="toggle"]')?.addEventListener('click', () => {
        this.collapsed = false
        this.render()
      })
      return
    }

    this.el.innerHTML = `
      <div class="sim-hdr">
        <strong style="color:#38bdf8;">🧪 MOTION PARTY SIMULATOR (/simulator)</strong>
        <button class="sim-btn" data-sim="toggle">Minimize</button>
      </div>

      <div class="sim-row">
        <select class="sim-select" data-sim="game" style="flex:1;">
          ${GAME_ORDER.map((id) => `<option value="${id}" ${id === this.selectedGame ? 'selected' : ''}>${GAMES[id].key} · ${GAMES[id].title}</option>`).join('')}
        </select>
        <button class="sim-btn ${this.playerCount === 1 ? 'active' : ''}" data-sim-p="1">1P</button>
        <button class="sim-btn ${this.playerCount === 2 ? 'active' : ''}" data-sim-p="2">2P</button>
      </div>

      <div class="sim-row">
        <select class="sim-select" data-sim="diff">
          ${DIFFICULTIES.map((d) => `<option value="${d}" ${d === this.difficulty ? 'selected' : ''}>${d}</option>`).join('')}
        </select>
        <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
          <input type="checkbox" data-sim="low" ${this.lowImpact ? 'checked' : ''} /> Low Impact
        </label>
        <button class="sim-btn primary" data-sim="launch" style="margin-left:auto;">▶ Enter Simulated Match</button>
      </div>

      <div class="sim-sec">
        <div class="sim-row" style="justify-content:space-between;">
          <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;color:#22e5ff;font-weight:700;">
            <input type="checkbox" data-sim-auto="P1" ${this.autoBot.P1 ? 'checked' : ''} /> Auto-Sim P1
          </label>
          <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;color:#ff8a1f;font-weight:700;">
            <input type="checkbox" data-sim-auto="P2" ${this.autoBot.P2 ? 'checked' : ''} /> Auto-Sim P2
          </label>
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
    this.el.querySelector<HTMLSelectElement>('[data-sim="game"]')?.addEventListener('change', (e) => {
      this.selectedGame = (e.target as HTMLSelectElement).value as GameId
    })
    this.el.querySelectorAll<HTMLElement>('[data-sim-p]').forEach((b) =>
      b.addEventListener('click', () => {
        this.playerCount = Number(b.dataset.simP) as PlayerCount
        this.render()
      }),
    )
    this.el.querySelector<HTMLSelectElement>('[data-sim="diff"]')?.addEventListener('change', (e) => {
      this.difficulty = (e.target as HTMLSelectElement).value as Difficulty
    })
    this.el.querySelector<HTMLInputElement>('[data-sim="low"]')?.addEventListener('change', (e) => {
      this.lowImpact = (e.target as HTMLInputElement).checked
    })
    this.el.querySelector('[data-sim="launch"]')?.addEventListener('click', () => {
      this.host.enterSimulatedMatch({
        gameId: this.selectedGame,
        players: this.playerCount,
        difficulty: this.difficulty,
        lowImpact: this.lowImpact,
      })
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
