import {
  buildMovementAccuracyExport,
  buildSummaryExport,
  clearAppTelemetryStore,
  downloadJsonFile,
  importAndMergeTelemetryStore,
  loadAppTelemetryStore,
  type AppMatchTelemetry,
  type AppTelemetryStore,
} from '../core/app-telemetry'
import { GAMES } from '../core/strings'
import { GAME_ORDER, type GameId } from '../core/types'
import { lockLabs } from '../core/lab-gate'

type DashTab = 'overview' | 'games' | 'movement' | 'matches'

function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const rem = s % 60
  if (m < 60) return `${m}m ${rem}s`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m`
}

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function gameTitle(id: GameId): string {
  return GAMES[id]?.title ?? id
}

function stampNow(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
}

function renderSparklineSvg(match: AppMatchTelemetry): string {
  const pts = match.timeline
  if (pts.length < 2) {
    return '<div style="color:var(--muted);font-size:12px;">Not enough movement timeline buckets for this match yet.</div>'
  }
  const W = 560
  const H = 120
  const pad = 16
  const maxSpd = Math.max(2, ...pts.map((p) => Math.max(p.p1SpeedH, p.p2SpeedH)))
  const xOf = (i: number) => pad + (i / (pts.length - 1)) * (W - pad * 2)
  const yOf = (v: number) => H - pad - (Math.min(v, maxSpd) / maxSpd) * (H - pad * 2)
  const p1Line = pts.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.p1SpeedH).toFixed(1)}`).join(' ')
  const p2Line = pts.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.p2SpeedH).toFixed(1)}`).join(' ')
  const showP2 = match.playerCount === 2

  return `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:680px;height:auto;background:rgba(10,16,30,0.65);border:1px solid var(--border);border-radius:10px;display:block;">
      <line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="rgba(255,255,255,0.12)" stroke-width="1" />
      <line x1="${pad}" y1="${pad}" x2="${W - pad}" y2="${pad}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="4 4" stroke-width="1" />
      <polyline fill="none" stroke="#34d8ff" stroke-width="2.5" points="${p1Line}" />
      ${showP2 ? `<polyline fill="none" stroke="#a6ff4d" stroke-width="2.2" points="${p2Line}" />` : ''}
      <text x="${pad}" y="12" fill="#8ea4c8" font-size="10">Peak ${maxSpd.toFixed(1)} H/s</text>
      <text x="${W - pad}" y="12" text-anchor="end" fill="#8ea4c8" font-size="10">${pts[pts.length - 1].tSec}s</text>
    </svg>
  `
}

export class TelemetryDashboard {
  private root: HTMLElement
  private store: AppTelemetryStore
  private tab: DashTab = 'overview'
  private filterGame: 'all' | GameId = 'all'
  private filterMode = 'all'
  private expandedMatchId: string | null = null
  private statusMsg = '100% local on-device telemetry. No video frames, no images, no personal info are ever recorded.'

  constructor(root: HTMLElement) {
    this.root = root
    this.store = loadAppTelemetryStore()
    this.render()
  }

  dispose(): void {
    /* nothing to tear down */
  }

  private setStatus(msg: string) {
    this.statusMsg = msg
    const el = this.root.querySelector<HTMLElement>('[data-tel-status]')
    if (el) el.textContent = msg
  }

  private computeKpis() {
    const s = this.store
    const lt = s.lifetime
    const perGameEntries = Object.entries(s.perGame).map(([id, g]) => ({ id: id as GameId, ...g! }))
    const accSum = perGameEntries.reduce((a, g) => a + g.accuracySum, 0)
    const accCount = perGameEntries.reduce((a, g) => a + g.accuracySamples, 0)
    const overallAcc = accCount > 0 ? Math.round(accSum / accCount) : null

    const trkMatches = perGameEntries.reduce((a, g) => a + g.trackingMatches, 0)
    const avgFps = trkMatches > 0 ? (perGameEntries.reduce((a, g) => a + g.fpsSum, 0) / trkMatches).toFixed(1) : '—'
    const avgPoseHz = trkMatches > 0 ? (perGameEntries.reduce((a, g) => a + g.poseHzSum, 0) / trkMatches).toFixed(1) : '—'
    const avgValid = trkMatches > 0 ? `${Math.round(perGameEntries.reduce((a, g) => a + g.p1ValidSum, 0) / trkMatches)}%` : '—'

    const totalMoveH = Number((lt.totalHandDistanceH + lt.totalFootDistanceH + lt.totalTorsoDistanceH).toFixed(1))
    const favGame = [...perGameEntries].sort((a, b) => b.totalPlaySec - a.totalPlaySec || b.starts - a.starts)[0]
    const favModeEntry = Object.entries(lt.modeCounts).sort((a, b) => b[1] - a[1])[0]
    const completionPct =
      lt.totalMatchesStarted > 0 ? Math.round((lt.totalMatchesCompleted / lt.totalMatchesStarted) * 100) : 0

    return {
      overallAcc,
      avgFps,
      avgPoseHz,
      avgValid,
      totalMoveH,
      favGameTitle: favGame && favGame.starts > 0 ? gameTitle(favGame.id) : '—',
      favMode: favModeEntry ? favModeEntry[0] : '—',
      completionPct,
    }
  }

  private renderBarRows(items: Array<{ label: string; value: number; display: string; color?: string }>): string {
    if (items.length === 0) {
      return '<div style="color:var(--muted);font-size:13px;">No activity recorded yet — play a game to populate cumulative stats!</div>'
    }
    const max = Math.max(1, ...items.map((x) => x.value))
    return items
      .map((item) => {
        const pct = Math.max(3, Math.round((item.value / max) * 100))
        return `
          <div style="display:flex;flex-direction:column;gap:4px;">
            <div class="row-between" style="font-size:13px;">
              <span>${escapeHtml(item.label)}</span>
              <strong class="tabular">${escapeHtml(item.display)}</strong>
            </div>
            <div style="height:8px;border-radius:99px;background:rgba(255,255,255,0.08);overflow:hidden;">
              <div style="height:100%;width:${pct}%;border-radius:99px;background:${item.color ?? 'var(--p1)'};"></div>
            </div>
          </div>
        `
      })
      .join('')
  }

  private renderOverview(): string {
    const lt = this.store.lifetime
    const gameTimeItems = GAME_ORDER.map((id) => ({
      label: gameTitle(id),
      value: this.store.perGame[id]?.totalPlaySec ?? 0,
      display: `${fmtDuration(this.store.perGame[id]?.totalPlaySec ?? 0)} · ${this.store.perGame[id]?.starts ?? 0} plays`,
      color: 'linear-gradient(90deg, var(--p1), var(--p2))',
    }))
      .filter((x) => x.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 10)

    const modeItems = Object.entries(lt.modeCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => ({ label: k, value: v, display: `${v}x`, color: 'var(--gold)' }))

    const diffItems = Object.entries(lt.difficultyCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => ({ label: k, value: v, display: `${v}x`, color: 'var(--p2)' }))

    const screenItems = Object.entries(lt.screenTimeSec)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([k, v]) => ({
        label: `${k} (${lt.screenVisits[k] ?? 0} visits)`,
        value: v,
        display: fmtDuration(v),
        color: 'var(--p1)',
      }))

    const choiceCounts = new Map<string, number>()
    for (const c of this.store.choices) {
      if (c.type === 'game_select') choiceCounts.set(c.value, (choiceCounts.get(c.value) ?? 0) + 1)
    }
    const topChoices = [...choiceCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([id, v]) => ({ label: gameTitle(id as GameId), value: v, display: `${v} clicks`, color: '#ff7ee2' }))

    return `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:14px;">
        <div class="panel" style="display:flex;flex-direction:column;gap:10px;">
          <h3 class="display-title" style="margin:0;font-size:16px;color:var(--p1);">⏱ Time Spent by Game</h3>
          ${this.renderBarRows(gameTimeItems)}
        </div>
        <div class="panel" style="display:flex;flex-direction:column;gap:10px;">
          <h3 class="display-title" style="margin:0;font-size:16px;color:var(--gold);">🎮 Modes &amp; Difficulty Choices</h3>
          ${this.renderBarRows(modeItems)}
          ${diffItems.length > 0 ? `<hr style="border:none;border-top:1px solid var(--border);margin:4px 0;" />${this.renderBarRows(diffItems)}` : ''}
        </div>
        <div class="panel" style="display:flex;flex-direction:column;gap:10px;">
          <h3 class="display-title" style="margin:0;font-size:16px;color:var(--p2);">🧭 Screen Time Across App</h3>
          ${this.renderBarRows(screenItems)}
        </div>
        <div class="panel" style="display:flex;flex-direction:column;gap:10px;">
          <h3 class="display-title" style="margin:0;font-size:16px;color:#ff7ee2;">⭐ Most Selected Games</h3>
          ${this.renderBarRows(topChoices)}
        </div>
      </div>
    `
  }

  private renderGamesTable(): string {
    const rows = GAME_ORDER.map((id) => {
      const g = this.store.perGame[id]
      const starts = g?.starts ?? 0
      const compPct = starts > 0 ? `${Math.round(((g?.completions ?? 0) / starts) * 100)}%` : '—'
      const playSec = g?.totalPlaySec ?? 0
      const avgScore = g && g.scoreCountP1 > 0 ? Math.round(g.scoreSumP1 / g.scoreCountP1) : '—'
      const acc = g && g.accuracySamples > 0 ? `${Math.round(g.accuracySum / g.accuracySamples)}%` : '—'
      const moveH = g ? (g.handDistanceH + g.footDistanceH + g.torsoDistanceH).toFixed(1) : '0.0'
      const trk = g && g.trackingMatches > 0 ? `${Math.round(g.p1ValidSum / g.trackingMatches)}%` : '—'
      return { id, starts, compPct, playSec, avgScore, acc, moveH, trk, choices: g?.choices ?? 0, bestP1: g?.bestScoreP1 ?? 0 }
    }).sort((a, b) => b.playSec - a.playSec || b.starts - a.starts)

    return `
      <div class="panel" style="overflow-x:auto;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead>
            <tr style="text-align:left;color:var(--muted);border-bottom:1px solid var(--border);">
              <th style="padding:8px 6px;">Game</th>
              <th style="padding:8px 6px;">Choices</th>
              <th style="padding:8px 6px;">Plays</th>
              <th style="padding:8px 6px;">Finished</th>
              <th style="padding:8px 6px;">Time</th>
              <th style="padding:8px 6px;">Avg / Best P1</th>
              <th style="padding:8px 6px;">Accuracy</th>
              <th style="padding:8px 6px;">Movement (H)</th>
              <th style="padding:8px 6px;">Tracking</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr style="border-bottom:1px solid rgba(255,255,255,0.06);${r.starts === 0 ? 'opacity:0.5;' : ''}">
                <td style="padding:8px 6px;font-weight:600;">${escapeHtml(gameTitle(r.id))}</td>
                <td style="padding:8px 6px;" class="tabular">${r.choices}</td>
                <td style="padding:8px 6px;" class="tabular">${r.starts}</td>
                <td style="padding:8px 6px;" class="tabular">${r.compPct}</td>
                <td style="padding:8px 6px;" class="tabular">${fmtDuration(r.playSec)}</td>
                <td style="padding:8px 6px;" class="tabular">${r.avgScore} / ${r.bestP1}</td>
                <td style="padding:8px 6px;color:var(--ok);font-weight:600;" class="tabular">${r.acc}</td>
                <td style="padding:8px 6px;" class="tabular">${r.moveH} H</td>
                <td style="padding:8px 6px;" class="tabular">${r.trk}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `
  }

  private renderMovement(): string {
    const lt = this.store.lifetime
    const latestWithTimeline = [...this.store.matches].reverse().find((m) => m.timeline.length >= 2)
    const bodyBreakdown = [
      { label: 'Hands / Wrists Travel', value: lt.totalHandDistanceH, display: `${lt.totalHandDistanceH.toFixed(1)} H`, color: '#34d8ff' },
      { label: 'Feet / Ankles Travel', value: lt.totalFootDistanceH, display: `${lt.totalFootDistanceH.toFixed(1)} H`, color: '#a6ff4d' },
      { label: 'Torso / Core Travel', value: lt.totalTorsoDistanceH, display: `${lt.totalTorsoDistanceH.toFixed(1)} H`, color: '#ffd84d' },
    ]
    const activeByGame = GAME_ORDER.map((id) => {
      const g = this.store.perGame[id]
      const tot = g ? g.handDistanceH + g.footDistanceH + g.torsoDistanceH : 0
      return {
        label: gameTitle(id),
        value: tot,
        display: `${tot.toFixed(1)} H · ${g?.jumpsDetected ?? 0} jumps · ${g?.ducksDetected ?? 0} ducks`,
        color: '#34d8ff',
      }
    })
      .filter((x) => x.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 10)

    return `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;">
          <div class="panel" style="display:flex;flex-direction:column;gap:10px;">
            <h3 class="display-title" style="margin:0;font-size:16px;color:var(--p1);">🏃 Body Kinematics Breakdown (Body-Heights H)</h3>
            ${this.renderBarRows(bodyBreakdown)}
            <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:6px;">
              <span class="pill">🦘 Jumps: <strong>${lt.totalJumps}</strong></span>
              <span class="pill">🦆 Ducks: <strong>${lt.totalDucks}</strong></span>
              <span class="pill">🔥 Est. Active Energy: <strong>${lt.totalEstimatedKcal.toFixed(1)} kcal</strong></span>
            </div>
            <p style="margin:4px 0 0;font-size:12px;color:var(--muted);">
              Distances are normalized by calibrated body height (<code>H</code>) so stats stay fair regardless of camera distance. Zero images or raw pixels are stored.
            </p>
          </div>
          <div class="panel" style="display:flex;flex-direction:column;gap:10px;">
            <h3 class="display-title" style="margin:0;font-size:16px;color:var(--p2);">💪 Most Physically Active Games</h3>
            ${this.renderBarRows(activeByGame)}
          </div>
        </div>
        <div class="panel" style="display:flex;flex-direction:column;gap:10px;">
          <div class="row-between" style="flex-wrap:wrap;gap:8px;">
            <h3 class="display-title" style="margin:0;font-size:16px;color:var(--gold);">📈 Latest Match Movement Intensity</h3>
            <span style="font-size:12px;color:var(--muted);">${
              latestWithTimeline
                ? `${gameTitle(latestWithTimeline.gameId)} · ${latestWithTimeline.mode} · ${fmtDate(latestWithTimeline.startedAtIso)} (Cyan = P1, Lime = P2)`
                : 'Play a match to see movement intensity over time'
            }</span>
          </div>
          ${latestWithTimeline ? renderSparklineSvg(latestWithTimeline) : '<div style="color:var(--muted);font-size:13px;">No match timelines recorded yet.</div>'}
        </div>
      </div>
    `
  }

  private renderMatches(): string {
    const filtered = [...this.store.matches]
      .reverse()
      .filter((m) => (this.filterGame === 'all' || m.gameId === this.filterGame) && (this.filterMode === 'all' || m.mode === this.filterMode))

    return `
      <div style="display:flex;flex-direction:column;gap:12px;">
        <div class="panel row" style="gap:10px;flex-wrap:wrap;font-size:13px;">
          <label class="row" style="gap:6px;">
            <span>Game:</span>
            <select data-tel-filter="game" style="padding:6px 8px;border-radius:8px;background:var(--bg);color:var(--text);border:1px solid var(--border);">
              <option value="all" ${this.filterGame === 'all' ? 'selected' : ''}>All Games</option>
              ${GAME_ORDER.map((id) => `<option value="${id}" ${this.filterGame === id ? 'selected' : ''}>${escapeHtml(gameTitle(id))}</option>`).join('')}
            </select>
          </label>
          <label class="row" style="gap:6px;">
            <span>Mode:</span>
            <select data-tel-filter="mode" style="padding:6px 8px;border-radius:8px;background:var(--bg);color:var(--text);border:1px solid var(--border);">
              <option value="all" ${this.filterMode === 'all' ? 'selected' : ''}>All Modes</option>
              ${['quick', 'random-loop', 'circuit', 'tournament', 'online']
                .map((m) => `<option value="${m}" ${this.filterMode === m ? 'selected' : ''}>${m}</option>`)
                .join('')}
            </select>
          </label>
          <span style="color:var(--muted);">${filtered.length} recorded match${filtered.length === 1 ? '' : 'es'}</span>
        </div>

        ${
          filtered.length === 0
            ? '<div class="panel" style="color:var(--muted);">No matches match this filter yet.</div>'
            : filtered
                .slice(0, 60)
                .map((m) => {
                  const isOpen = this.expandedMatchId === m.matchId
                  const p1Acc = m.accuracyPct?.P1 !== null && m.accuracyPct?.P1 !== undefined ? `${m.accuracyPct.P1}%` : '—'
                  const moveTotal = (m.movement.P1.totalDistanceH + m.movement.P2.totalDistanceH).toFixed(1)
                  return `
                    <div class="panel" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px;">
                      <div class="row-between" style="flex-wrap:wrap;gap:8px;">
                        <div class="row" style="gap:8px;flex-wrap:wrap;">
                          <strong>${escapeHtml(gameTitle(m.gameId))}</strong>
                          <span class="pill" style="font-size:11px;">${m.mode}</span>
                          <span class="pill" style="font-size:11px;">${m.difficulty} · ${m.playerCount}P</span>
                          <span class="pill" style="font-size:11px;color:${m.completed ? 'var(--ok)' : 'var(--gold)'};">${m.completed ? '✓ Completed' : '⚠ Aborted'}</span>
                          <span style="font-size:12px;color:var(--muted);">${fmtDate(m.startedAtIso)} · ${fmtDuration(m.durationSec)}</span>
                        </div>
                        <div class="row" style="gap:6px;">
                          <button class="btn" type="button" data-tel-toggle="${m.matchId}" style="min-height:32px;padding:4px 10px;font-size:12px;">
                            ${isOpen ? '▲ Hide JSON' : '▼ Inspect'}
                          </button>
                          <button class="btn" type="button" data-tel-dl-match="${m.matchId}" style="min-height:32px;padding:4px 10px;font-size:12px;border-color:var(--p1);color:var(--p1);">
                            ⬇ JSON
                          </button>
                        </div>
                      </div>
                      <div class="row" style="gap:12px;flex-wrap:wrap;font-size:12px;color:var(--muted);">
                        <span>Score: <strong style="color:var(--text);">${m.scores ? `${m.scores.P1}${m.playerCount === 2 || m.soloMode === 'cpu' ? ` – ${m.scores.P2}` : ''}` : '—'}</strong></span>
                        <span>Accuracy: <strong style="color:var(--ok);">${p1Acc}</strong></span>
                        <span>Movement: <strong style="color:var(--p1);">${moveTotal} H</strong> (P1 active ${m.movement.P1.activeMovementPct}%, ${m.movement.P1.jumpsDetected} jumps, ${m.movement.P1.ducksDetected} ducks)</span>
                        <span>Tracking: <strong>${m.tracking.avgRenderFps} FPS · ${m.tracking.avgPoseHz} Hz · P1 ${m.tracking.p1ValidPct}%</strong></span>
                      </div>
                      ${
                        isOpen
                          ? `<div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;">
                              ${renderSparklineSvg(m)}
                              <pre style="margin:0;padding:10px;border-radius:8px;background:rgba(5,10,20,0.85);border:1px solid var(--border);font-size:11px;overflow:auto;max-height:280px;color:#b7d3ff;">${escapeHtml(JSON.stringify(m, null, 2))}</pre>
                            </div>`
                          : ''
                      }
                    </div>
                  `
                })
                .join('')
        }
      </div>
    `
  }

  private render() {
    const kpi = this.computeKpis()
    const lt = this.store.lifetime
    const approxBytes = new Blob([JSON.stringify(this.store)]).size
    const storeKB = (approxBytes / 1024).toFixed(1)

    this.root.innerHTML = `
      <div class="screen" style="position:relative;overflow-y:auto;">
        <div class="container" style="max-width:1100px;padding:24px 20px 64px;">
          <div class="row-between" style="flex-wrap:wrap;gap:12px;margin-bottom:14px;">
            <div>
              <h1 class="display-title" style="margin:0;color:var(--p1);">📊 MOVAFETTI Telemetry &amp; Statistics</h1>
              <p style="margin:4px 0 0;color:var(--muted);font-size:13px;">
                Cumulative gameplay, choice, accuracy &amp; body-movement analytics across every mode.
                <strong style="color:var(--ok);">🔒 Zero video · Zero images · 100% on-device</strong> (${storeKB} KB local JSON).
              </p>
            </div>
            <div class="row" style="gap:8px;">
              <button class="btn" type="button" data-tel="refresh">↻ Refresh</button>
              <button class="btn" type="button" data-tel="lock" title="Lock admin tools for this browser session">🔒 Lock</button>
              <a class="btn" href="./">← Back to App</a>
            </div>
          </div>

          <!-- Download & Data Controls -->
          <div class="panel" style="margin-bottom:14px;border-color:rgba(52,216,255,0.4);display:flex;flex-direction:column;gap:10px;">
            <div class="row-between" style="flex-wrap:wrap;gap:8px;">
              <strong style="color:var(--p1);">⬇ JSON Export &amp; Cumulative Archive</strong>
              <span style="font-size:12px;color:var(--muted);">${this.store.sessions.length} sessions · ${this.store.matches.length} matches · ${this.store.choices.length} choices</span>
            </div>
            <div class="row" style="gap:8px;flex-wrap:wrap;">
              <button class="btn btn-primary" type="button" data-tel="dl-full" style="min-height:36px;padding:6px 14px;font-size:13px;">
                ⬇ Download Full Cumulative JSON
              </button>
              <button class="btn" type="button" data-tel="dl-summary" style="min-height:36px;padding:6px 12px;font-size:13px;border-color:var(--gold);color:var(--gold);">
                ⬇ Summary &amp; Game Stats JSON
              </button>
              <button class="btn" type="button" data-tel="dl-movement" style="min-height:36px;padding:6px 12px;font-size:13px;border-color:var(--p2);color:var(--p2);">
                ⬇ Movement &amp; Accuracy JSON
              </button>
              <label class="btn" style="min-height:36px;padding:6px 12px;font-size:13px;cursor:pointer;">
                📂 Import / Merge JSON
                <input type="file" accept="application/json,.json" data-tel="import-file" hidden />
              </label>
              <button class="btn btn-danger" type="button" data-tel="clear" style="min-height:36px;padding:6px 12px;font-size:13px;margin-left:auto;">
                🗑 Clear Local Data
              </button>
            </div>
            <div style="font-size:12px;color:var(--gold);" data-tel-status>${escapeHtml(this.statusMsg)}</div>
          </div>

          <!-- Cumulative KPI Cards -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:14px;">
            <div class="panel" style="padding:12px 14px;">
              <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Total Play Time</div>
              <div class="display-title tabular" style="font-size:24px;color:var(--p1);margin-top:4px;">${fmtDuration(lt.totalPlayTimeSec)}</div>
              <div style="font-size:11px;color:var(--muted);margin-top:2px;">App total: ${fmtDuration(lt.totalAppTimeSec)}</div>
            </div>
            <div class="panel" style="padding:12px 14px;">
              <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Matches</div>
              <div class="display-title tabular" style="font-size:24px;color:var(--text);margin-top:4px;">${lt.totalMatchesCompleted} / ${lt.totalMatchesStarted}</div>
              <div style="font-size:11px;color:var(--muted);margin-top:2px;">${kpi.completionPct}% completed</div>
            </div>
            <div class="panel" style="padding:12px 14px;">
              <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Avg Accuracy</div>
              <div class="display-title tabular" style="font-size:24px;color:var(--ok);margin-top:4px;">${kpi.overallAcc !== null ? `${kpi.overallAcc}%` : '—'}</div>
              <div style="font-size:11px;color:var(--muted);margin-top:2px;">Across precision games</div>
            </div>
            <div class="panel" style="padding:12px 14px;">
              <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Movement Travel</div>
              <div class="display-title tabular" style="font-size:24px;color:var(--p2);margin-top:4px;">${kpi.totalMoveH} H</div>
              <div style="font-size:11px;color:var(--muted);margin-top:2px;">${lt.totalJumps} jumps · ${lt.totalDucks} ducks</div>
            </div>
            <div class="panel" style="padding:12px 14px;">
              <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Tracking Health</div>
              <div class="display-title tabular" style="font-size:22px;color:var(--gold);margin-top:4px;">${kpi.avgFps} FPS</div>
              <div style="font-size:11px;color:var(--muted);margin-top:2px;">${kpi.avgPoseHz} Hz · P1 ${kpi.avgValid}</div>
            </div>
            <div class="panel" style="padding:12px 14px;">
              <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Top Game &amp; Mode</div>
              <div class="display-title" style="font-size:16px;color:#ff7ee2;margin-top:6px;line-height:1.2;">${escapeHtml(kpi.favGameTitle)}</div>
              <div style="font-size:11px;color:var(--muted);margin-top:4px;">Mode: ${escapeHtml(kpi.favMode)}</div>
            </div>
          </div>

          <!-- Section Tabs -->
          <div class="seg-group" role="tablist" style="margin-bottom:14px;">
            <button class="seg-btn" type="button" data-tel-tab="overview" aria-pressed="${this.tab === 'overview'}">📈 Overview</button>
            <button class="seg-btn" type="button" data-tel-tab="games" aria-pressed="${this.tab === 'games'}">🎮 Games &amp; Accuracy</button>
            <button class="seg-btn" type="button" data-tel-tab="movement" aria-pressed="${this.tab === 'movement'}">🏃 Movement</button>
            <button class="seg-btn" type="button" data-tel-tab="matches" aria-pressed="${this.tab === 'matches'}">🗂 Matches &amp; JSON (${this.store.matches.length})</button>
          </div>

          ${
            this.tab === 'overview'
              ? this.renderOverview()
              : this.tab === 'games'
                ? this.renderGamesTable()
                : this.tab === 'movement'
                  ? this.renderMovement()
                  : this.renderMatches()
          }
        </div>
      </div>
    `

    this.root.querySelector('[data-tel="refresh"]')?.addEventListener('click', () => {
      this.store = loadAppTelemetryStore()
      this.setStatus('✓ Refreshed cumulative telemetry from local storage.')
      this.render()
    })
    this.root.querySelector('[data-tel="lock"]')?.addEventListener('click', () => {
      lockLabs()
      window.location.reload()
    })
    this.root.querySelector('[data-tel="dl-full"]')?.addEventListener('click', () => {
      this.store = loadAppTelemetryStore()
      const file = `movafetti-telemetry-full-${stampNow()}.json`
      downloadJsonFile(file, this.store)
      this.setStatus(`✓ Downloaded ${file}`)
    })
    this.root.querySelector('[data-tel="dl-summary"]')?.addEventListener('click', () => {
      this.store = loadAppTelemetryStore()
      const file = `movafetti-telemetry-summary-${stampNow()}.json`
      downloadJsonFile(file, buildSummaryExport(this.store))
      this.setStatus(`✓ Downloaded ${file}`)
    })
    this.root.querySelector('[data-tel="dl-movement"]')?.addEventListener('click', () => {
      this.store = loadAppTelemetryStore()
      const file = `movafetti-telemetry-movement-${stampNow()}.json`
      downloadJsonFile(file, buildMovementAccuracyExport(this.store))
      this.setStatus(`✓ Downloaded ${file}`)
    })
    this.root.querySelector<HTMLInputElement>('[data-tel="import-file"]')?.addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (!file) return
      try {
        const parsed = JSON.parse(await file.text()) as unknown
        const res = importAndMergeTelemetryStore(parsed)
        if (!res.ok || !res.store) {
          this.setStatus(`⚠ Import failed: ${res.error ?? 'Unknown format'}`)
          return
        }
        this.store = res.store
        this.setStatus(`✓ Merged telemetry from "${file.name}" into cumulative dashboard!`)
        this.render()
      } catch (err) {
        this.setStatus(`⚠ Could not parse JSON: ${err instanceof Error ? err.message : String(err)}`)
      }
    })
    this.root.querySelector('[data-tel="clear"]')?.addEventListener('click', () => {
      if (!window.confirm('Clear all cumulative MOVAFETTI telemetry stored in this browser?')) return
      this.store = clearAppTelemetryStore()
      this.expandedMatchId = null
      this.setStatus('✓ Cleared all local telemetry data.')
      this.render()
    })
    this.root.querySelectorAll<HTMLElement>('[data-tel-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        this.tab = b.dataset.telTab as DashTab
        this.render()
      }),
    )
    this.root.querySelector<HTMLSelectElement>('[data-tel-filter="game"]')?.addEventListener('change', (e) => {
      this.filterGame = (e.target as HTMLSelectElement).value as 'all' | GameId
      this.render()
    })
    this.root.querySelector<HTMLSelectElement>('[data-tel-filter="mode"]')?.addEventListener('change', (e) => {
      this.filterMode = (e.target as HTMLSelectElement).value
      this.render()
    })
    this.root.querySelectorAll<HTMLElement>('[data-tel-toggle]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.dataset.telToggle!
        this.expandedMatchId = this.expandedMatchId === id ? null : id
        this.render()
      }),
    )
    this.root.querySelectorAll<HTMLElement>('[data-tel-dl-match]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.dataset.telDlMatch!
        const match = this.store.matches.find((m) => m.matchId === id)
        if (!match) return
        const file = `movafetti-match-${match.gameId}-${match.matchId}.json`
        downloadJsonFile(file, match)
        this.setStatus(`✓ Downloaded ${file}`)
      }),
    )
  }
}
