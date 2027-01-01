import type { Calibration } from '../core/calibration'
import { fromLocal } from '../core/calibration'
import { BONES, buildSkeleton, dimsOf, NEUTRAL, SEGMENT_JOINTS, standardDimsForHeight } from '../core/body'
import { containRect, toScreen, type ContentRect } from '../core/transform'
import type { FrameInput, GameId, JointName, Lane } from '../core/types'
import { LANES } from '../core/types'
import { GAMES } from '../core/strings'
import type { CalStatus, SpotLockState } from '../core/calibration'
import { getGameMeta, getLanguage, getSpotLockMessage, localizeCue, t } from '../core/i18n'
import type { ReadyState } from '../core/readiness'
import type { LaserState } from '../games/laser-dodge'
import { LASER_TUNING } from '../games/laser-dodge'
import type { PoseWallState } from '../games/pose-wall'
import { POSE_WALL_TUNING, targetForLane } from '../games/pose-wall'
import type { RhythmState } from '../games/rhythm-strike'
import { cueTargetPx, RHYTHM_TUNING } from '../games/rhythm-strike'
import type { VolleyState } from '../games/puppet-volley'
import { courtToDisplay, forecastBall, VOLLEY_TUNING } from '../games/puppet-volley'
import type { BrawlState, FighterState } from '../games/avatar-brawl'
import { BRAWL_TUNING } from '../games/avatar-brawl'
import type { LavaState } from '../games/lava-circle'
import { LAVA_TUNING } from '../games/lava-circle'
import type { PunchState } from '../games/punch-lines'
import { PUNCH_TUNING } from '../games/punch-lines'
import type { BugState } from '../games/bug-smash'
import { BUG_TUNING } from '../games/bug-smash'
import type { JuggleState } from '../games/sky-juggle'
import { JUGGLE_TUNING } from '../games/sky-juggle'
import type { MemoryState } from '../games/pose-memory'
import { MEMORY_TUNING } from '../games/pose-memory'
import type { TugState } from '../games/jump-tug'
import { TUG_TUNING } from '../games/jump-tug'
import type { DepthRushLaneState, DepthRushState, RushEntity } from '../games/depth-rush'
import { DEPTH_RUSH_TUNING } from '../games/depth-rush'
import type { BladePoint, FruitState } from '../games/fruit-slice'
import { FRUIT_SPECS, FRUIT_TUNING } from '../games/fruit-slice'
import type { GoofyDanceState } from '../games/goofy-dance'
import { GOOFY_DANCE_TUNING, grooveMultiplier } from '../games/goofy-dance'
import type { FreezeStatueState } from '../games/freeze-statue'
import { FREEZE_STATUE_TUNING } from '../games/freeze-statue'

const P1_COLOR = '#22e5ff'
const P2_COLOR = '#84ff00'
const RED = '#ff3355'
const GOLD = '#ffd84d'
const LIME = '#a3e635'

export type Particle = { x: number; y: number; vx: number; vy: number; life: number; maxLife: number; color: string; r: number }

export class ParticleSystem {
  private items: Particle[] = []

  burst(x: number, y: number, color: string, count = 14, reducedMotion = false) {
    if (reducedMotion) return
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.3
      const sp = 70 + Math.random() * 170
      this.items.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.45, maxLife: 0.45, color, r: 3 + Math.random() * 3 })
    }
    if (this.items.length > 160) this.items.splice(0, this.items.length - 160)
  }

  updateAndDraw(ctx: CanvasRenderingContext2D, dtS: number) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const p = this.items[i]
      p.life -= dtS
      if (p.life <= 0) {
        this.items.splice(i, 1)
        continue
      }
      p.x += p.vx * dtS
      p.y += p.vy * dtS
      p.vx *= 0.94
      p.vy *= 0.94
      ctx.save()
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife)
      ctx.fillStyle = p.color
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }

  clear() {
    this.items = []
  }
}

export type OnlineRenderInfo = {
  localLane: Lane
  remoteName: string
  kbPerSec: number
  rttMs: number | null
}

export type SoloHudInfo = {
  pureSolo: boolean
  bestScore: number | null
  p1Label?: string
  p2Label?: string
}

export type RenderContext = {
  ctx: CanvasRenderingContext2D
  viewW: number
  viewH: number
  video: HTMLVideoElement | null
  isTestMode: boolean
  frameW: number
  frameH: number
  frame: FrameInput | null
  reducedMotion: boolean
  highContrast: boolean
  particles: ParticleSystem
  dtS: number
  online?: OnlineRenderInfo
  soloHud?: SoloHudInfo
}

let activeSoloHud: SoloHudInfo | undefined
const activeLanes = (): readonly Lane[] => (activeSoloHud?.pureSolo ? ['P1'] : LANES)

/** Draw the mirrored contain-fit live camera video (or synthetic studio backdrop in test mode). */
export function drawStageBackground(rc: RenderContext): ContentRect {
  const { ctx, viewW, viewH, video, isTestMode, frameW, frameH, online } = rc
  ctx.fillStyle = '#020617'
  ctx.fillRect(0, 0, viewW, viewH)

  const rect = containRect(viewW, viewH, frameW, frameH)
  ctx.save()
  ctx.beginPath()
  ctx.rect(rect.x, rect.y, rect.w, rect.h)
  ctx.clip()

  if (online) {
    // Online split-screen: local webcam centered in localLane half, dark neon cyber-grid in remoteLane half
    const halfW = rect.w / 2
    const localX = online.localLane === 'P1' ? rect.x : rect.x + halfW
    const remoteX = online.localLane === 'P1' ? rect.x + halfW : rect.x

    // 1. Local lane (mirrored webcam cropped to centre 50% so player stands centered in front of camera)
    ctx.save()
    ctx.beginPath()
    ctx.rect(localX, rect.y, halfW, rect.h)
    ctx.clip()
    if (!isTestMode && video && video.readyState >= 2 && video.videoWidth > 0) {
      const vw = video.videoWidth
      const vh = video.videoHeight
      const sx = vw * 0.25
      const sw = vw * 0.5
      ctx.translate(localX + halfW, rect.y)
      ctx.scale(-1, 1)
      ctx.drawImage(video, sx, 0, sw, vh, 0, 0, halfW, rect.h)
    } else {
      const grad = ctx.createLinearGradient(localX, rect.y, localX, rect.y + rect.h)
      grad.addColorStop(0, '#0f172a')
      grad.addColorStop(1, '#1e293b')
      ctx.fillStyle = grad
      ctx.fillRect(localX, rect.y, halfW, rect.h)
    }
    ctx.restore()

    // 2. Remote lane (dark neon cyber-grid, zero video transmitted)
    ctx.save()
    ctx.beginPath()
    ctx.rect(remoteX, rect.y, halfW, rect.h)
    ctx.clip()
    const rGrad = ctx.createLinearGradient(remoteX, rect.y, remoteX, rect.y + rect.h)
    rGrad.addColorStop(0, '#080d1a')
    rGrad.addColorStop(0.7, '#130f26')
    rGrad.addColorStop(1, '#1e1033')
    ctx.fillStyle = rGrad
    ctx.fillRect(remoteX, rect.y, halfW, rect.h)
    const remoteColor = online.localLane === 'P1' ? 'rgba(132,255,0,0.14)' : 'rgba(34,229,255,0.14)'
    ctx.strokeStyle = remoteColor
    ctx.lineWidth = 1
    const step = Math.max(24, 48 * rect.scale)
    for (let x = remoteX; x < remoteX + halfW; x += step) {
      ctx.beginPath()
      ctx.moveTo(x, rect.y)
      ctx.lineTo(x, rect.y + rect.h)
      ctx.stroke()
    }
    for (let y = rect.y; y < rect.y + rect.h; y += step) {
      ctx.beginPath()
      ctx.moveTo(remoteX, y)
      ctx.lineTo(remoteX + halfW, y)
      ctx.stroke()
    }
    ctx.restore()

    ctx.restore()
    return rect
  }

  if (!isTestMode && video && video.readyState >= 2 && video.videoWidth > 0) {
    // Mirror horizontally once in display space
    ctx.translate(rect.x + rect.w, rect.y)
    ctx.scale(-1, 1)
    ctx.drawImage(video, 0, 0, rect.w, rect.h)
  } else {
    // Clean procedural studio backdrop for development test mode (never mock-up PNGs)
    const grad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h)
    grad.addColorStop(0, '#0f172a')
    grad.addColorStop(0.75, '#1e293b')
    grad.addColorStop(1, '#292524')
    ctx.fillStyle = grad
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h)
    ctx.strokeStyle = 'rgba(148,163,184,0.12)'
    ctx.lineWidth = 1
    const step = 48 * rect.scale
    for (let x = rect.x; x < rect.x + rect.w; x += step) {
      ctx.beginPath()
      ctx.moveTo(x, rect.y)
      ctx.lineTo(x, rect.y + rect.h)
      ctx.stroke()
    }
    for (let y = rect.y; y < rect.y + rect.h; y += step) {
      ctx.beginPath()
      ctx.moveTo(rect.x, y)
      ctx.lineTo(rect.x + rect.w, y)
      ctx.stroke()
    }
  }

  ctx.restore()
  return rect
}

/**
 * Draw the remote online opponent as a sleek glowing Neon Visor Avatar driven
 * purely by their 60-byte pose stream, plus a compact low-data telemetry badge.
 */
export function drawRemoteNeonAvatar(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  frame: FrameInput | null,
  remoteLane: Lane,
  remoteName: string,
  kbPerSec: number,
  rttMs: number | null,
) {
  const color = remoteLane === 'P1' ? P1_COLOR : P2_COLOR
  const pf = frame?.players[remoteLane]
  const halfW = rect.w / 2
  const laneX = remoteLane === 'P1' ? rect.x : rect.x + halfW

  ctx.save()
  if (pf && pf.valid) {
    const pt = (k: JointName) => {
      const j = pf.display[k]
      return j.ok ? toScreen(rect, { x: j.x, y: j.y }) : null
    }
    const nose = pt('nose')
    const lSh = pt('lShoulder')
    const rSh = pt('rShoulder')
    const lHip = pt('lHip')
    const rHip = pt('rHip')
    const lEl = pt('lElbow')
    const rEl = pt('rElbow')
    const lWr = pt('lWrist')
    const rWr = pt('rWrist')
    const lKn = pt('lKnee')
    const rKn = pt('rKnee')
    const lAn = pt('lAnkle')
    const rAn = pt('rAnkle')

    const limbW = Math.max(6, Math.round(rect.h * 0.015))
    ctx.shadowColor = color
    ctx.shadowBlur = 18
    ctx.strokeStyle = color
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    // Glowing torso polygon
    if (lSh && rSh && lHip && rHip) {
      ctx.fillStyle = remoteLane === 'P1' ? 'rgba(34, 229, 255, 0.24)' : 'rgba(255, 138, 31, 0.24)'
      ctx.lineWidth = Math.max(4, limbW * 0.65)
      ctx.beginPath()
      ctx.moveTo(lSh.x, lSh.y)
      ctx.lineTo(rSh.x, rSh.y)
      ctx.lineTo(rHip.x, rHip.y)
      ctx.lineTo(lHip.x, lHip.y)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }

    // Limbs
    ctx.lineWidth = limbW
    const segs: [ReturnType<typeof pt>, ReturnType<typeof pt>][] = [
      [lSh, lEl], [lEl, lWr],
      [rSh, rEl], [rEl, rWr],
      [lHip, lKn], [lKn, lAn],
      [rHip, rKn], [rKn, rAn],
    ]
    for (const [a, b] of segs) {
      if (!a || !b) continue
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
    }

    // Glowing hands & feet nodes
    ctx.fillStyle = '#ffffff'
    for (const end of [lWr, rWr, lAn, rAn]) {
      if (!end) continue
      ctx.beginPath()
      ctx.arc(end.x, end.y, limbW * 0.65, 0, Math.PI * 2)
      ctx.fill()
    }

    // Head + gold visor
    if (nose) {
      const shSpan = lSh && rSh ? Math.hypot(rSh.x - lSh.x, rSh.y - lSh.y) : rect.h * 0.1
      const headR = Math.max(14, Math.min(rect.h * 0.065, shSpan * 0.42))
      ctx.fillStyle = remoteLane === 'P1' ? 'rgba(34, 229, 255, 0.32)' : 'rgba(255, 138, 31, 0.32)'
      ctx.lineWidth = Math.max(4, limbW * 0.55)
      ctx.beginPath()
      ctx.arc(nose.x, nose.y, headR, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      // Gold arcade visor
      ctx.shadowColor = GOLD
      ctx.shadowBlur = 10
      ctx.fillStyle = GOLD
      ctx.beginPath()
      ctx.roundRect(nose.x - headR * 0.62, nose.y - headR * 0.22, headR * 1.24, headR * 0.38, headR * 0.18)
      ctx.fill()
    }
  } else {
    // Waiting for remote pose signal
    ctx.fillStyle = 'rgba(248,250,252,0.55)'
    ctx.font = `700 ${Math.max(14, Math.round(rect.h * 0.025))}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(`Waiting for ${remoteName}'s pose…`, laneX + halfW / 2, rect.y + rect.h * 0.5)
  }

  // Bottom-corner low-data status badge
  const fontSize = Math.max(11, Math.round(rect.h * 0.02))
  ctx.shadowBlur = 0
  ctx.font = `800 ${fontSize}px system-ui, sans-serif`
  const pingStr = rttMs !== null ? `${rttMs} ms` : '…'
  const label = `⚡ ${remoteName} · POSE ONLY · ${kbPerSec.toFixed(1)} KB/s · ${pingStr}`
  const padX = Math.round(fontSize * 0.9)
  const pillW = ctx.measureText(label).width + padX * 2
  const pillH = Math.round(fontSize * 2.05)
  const px = laneX + halfW - pillW - Math.round(rect.w * 0.015)
  const py = rect.y + rect.h - pillH - Math.round(rect.h * 0.02)
  ctx.fillStyle = 'rgba(8, 13, 24, 0.85)'
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(px, py, pillW, pillH, pillH / 2)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#f8fafc'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, px + pillW / 2, py + pillH / 2)
  ctx.restore()
}

/** Draw the centre lane divider line inside the content rectangle. */
export function drawCentreDivider(ctx: CanvasRenderingContext2D, rect: ContentRect) {
  if (activeSoloHud?.pureSolo) return
  const cx = rect.x + rect.w / 2
  const topY = rect.y + rect.h * 0.12
  const botY = rect.y + rect.h * 0.96
  const wallW = Math.max(10, Math.round(rect.w * 0.01))
  ctx.save()
  // Solid dark metallic wall body so the P1/P2 boundary is unmistakably evident
  ctx.fillStyle = 'rgba(8, 13, 24, 0.92)'
  ctx.fillRect(cx - wallW / 2, topY, wallW, botY - topY)

  // Left cyan edge glow (P1 side)
  ctx.strokeStyle = P1_COLOR
  ctx.shadowColor = P1_COLOR
  ctx.shadowBlur = 12
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.moveTo(cx - wallW / 2, topY)
  ctx.lineTo(cx - wallW / 2, botY)
  ctx.stroke()

  // Right neon lime edge glow (P2 side)
  ctx.strokeStyle = P2_COLOR
  ctx.shadowColor = P2_COLOR
  ctx.shadowBlur = 12
  ctx.beginPath()
  ctx.moveTo(cx + wallW / 2, topY)
  ctx.lineTo(cx + wallW / 2, botY)
  ctx.stroke()

  // Bright solid white energy core down the center
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)'
  ctx.shadowColor = '#ffffff'
  ctx.shadowBlur = 8
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.moveTo(cx, topY)
  ctx.lineTo(cx, botY)
  ctx.stroke()
  ctx.restore()
}

/** Draw a player's glowing neon display-bridged silhouette (live camera & test mode). */
export function drawLiveSkeleton(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  frame: FrameInput | null,
  lane: Lane,
  color: string,
  alpha = 0.85,
) {
  const pf = frame?.players[lane]
  if (!pf) return
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const drawBones = () => {
    for (const [a, b] of BONES) {
      const ja = pf.display[a]
      const jb = pf.display[b]
      if (!ja.ok || !jb.ok) continue
      const pa = toScreen(rect, ja)
      const pb = toScreen(rect, jb)
      ctx.beginPath()
      ctx.moveTo(pa.x, pa.y)
      ctx.lineTo(pb.x, pb.y)
      ctx.stroke()
    }
    if (pf.display.nose.ok) {
      const n = toScreen(rect, pf.display.nose)
      ctx.beginPath()
      ctx.arc(n.x, n.y, Math.max(10, 18 * rect.scale), 0, Math.PI * 2)
      ctx.stroke()
    }
  }

  // Soft outer neon silhouette aura
  ctx.globalAlpha = alpha * 0.28
  ctx.lineWidth = Math.max(12, 20 * rect.scale)
  drawBones()

  // Crisp glowing inner neon outline
  ctx.globalAlpha = alpha
  ctx.shadowColor = color
  ctx.shadowBlur = 14
  ctx.lineWidth = Math.max(3.5, 5.5 * rect.scale)
  drawBones()

  ctx.restore()
}

/**
 * High-contrast, distance-readable heads-up callout pill scaled to canvas height
 * so cues stay unmistakably readable from 2–3 m away on laptops and phones.
 */
function drawCuePill(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  cx: number,
  cy: number,
  rawText: string,
  accent: string,
  bg = 'rgba(8, 13, 24, 0.92)',
) {
  const text = localizeCue(rawText)
  const fontSize = Math.max(22, Math.round(rect.h * 0.042))
  ctx.save()
  ctx.font = `italic 900 ${fontSize}px "Arial Black", Impact, system-ui, sans-serif`
  const tw = ctx.measureText(text).width
  const padX = Math.round(fontSize * 0.85)
  const ph = Math.round(fontSize * 1.65)
  const pw = tw + padX * 2
  const px = Math.max(rect.x + 8, Math.min(rect.x + rect.w - pw - 8, cx - pw / 2))
  const py = Math.max(rect.y + rect.h * 0.14, Math.min(rect.y + rect.h - ph - 8, cy - ph / 2))
  ctx.shadowColor = accent
  ctx.shadowBlur = 16
  ctx.fillStyle = bg
  ctx.strokeStyle = accent
  ctx.lineWidth = Math.max(3, Math.round(rect.h * 0.005))
  ctx.beginPath()
  ctx.roundRect(px, py, pw, ph, ph * 0.45)
  ctx.fill()
  ctx.stroke()
  ctx.shadowBlur = 0
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, px + pw / 2, py + ph / 2)
  ctx.restore()
}

/** Shared top 12% HUD bar matching the neon angled badge hierarchy of the reference PNGs. */
function drawTopHud(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  rawTitle: string,
  rawP1Text: string,
  rawP2Text: string,
  rawCentreSub?: string,
) {
  const title = localizeCue(rawTitle)
  const p1Text = localizeCue(rawP1Text)
  const p2Text = localizeCue(rawP2Text)
  const centreSub = rawCentreSub ? localizeCue(rawCentreSub) : undefined
  const hudH = Math.max(54, rect.h * 0.11)
  ctx.save()
  ctx.fillStyle = 'rgba(8, 13, 24, 0.72)'
  ctx.fillRect(rect.x, rect.y, rect.w, hudH)

  // Title
  ctx.fillStyle = '#ffffff'
  ctx.font = `italic 900 ${Math.round(hudH * 0.46)}px "Arial Black", Impact, system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(title.toUpperCase(), rect.x + rect.w / 2, rect.y + hudH * 0.46)

  if (centreSub) {
    const subFont = Math.round(hudH * 0.27)
    ctx.font = `800 ${subFont}px system-ui, sans-serif`
    const measured = ctx.measureText(centreSub).width + 36
    // Quantize width to 32px steps so ticking digits never jitter the pill border
    const subW = Math.max(rect.w * 0.2, Math.ceil(measured / 32) * 32)
    const subH = Math.max(28, hudH * 0.44)
    const sx = rect.x + rect.w / 2 - subW / 2
    const sy = rect.y + hudH - 2
    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)'
    ctx.strokeStyle = P1_COLOR
    ctx.lineWidth = Math.max(2, hudH * 0.03)
    ctx.beginPath()
    ctx.roundRect(sx, sy, subW, subH, subH * 0.3)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.textBaseline = 'middle'
    ctx.fillText(centreSub, rect.x + rect.w / 2, sy + subH / 2)
  }

  const isPureSolo = Boolean(activeSoloHud?.pureSolo)
  const leftLabel = isPureSolo ? 'SOLO' : (activeSoloHud?.p1Label ?? 'P1')
  const rightLabel = isPureSolo ? 'BEST' : (activeSoloHud?.p2Label ?? 'P2')
  const rightValue = isPureSolo
    ? activeSoloHud?.bestScore !== null && activeSoloHud?.bestScore !== undefined
      ? String(activeSoloHud.bestScore)
      : '—'
    : p2Text
  const rightAccent = isPureSolo ? GOLD : P2_COLOR

  // P1 & P2 badges scaled proportionally to rect.w/hudH (works identically on 1× and 2× Retina!)
  const bw = rect.w * 0.28
  const bh = hudH * 0.72
  const by = rect.y + (hudH - bh) / 2
  const padX = Math.max(14, bh * 0.28)
  const labelFontSize = Math.round(bh * 0.42)
  ctx.font = `900 ${labelFontSize}px system-ui, sans-serif`
  const labelW = Math.max(ctx.measureText(leftLabel).width, ctx.measureText(rightLabel).width)
  const valFontSize = (txt: string) => {
    let sz = Math.round(bh * 0.44)
    ctx.font = `900 ${sz}px system-ui, sans-serif`
    const maxW = bw - padX * 2 - labelW - padX * 0.8
    while (sz > 14 && ctx.measureText(txt).width > maxW) {
      sz -= 2
      ctx.font = `900 ${sz}px system-ui, sans-serif`
    }
    return sz
  }

  // Left badge (P1 / YOU / SOLO)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)'
  ctx.strokeStyle = P1_COLOR
  ctx.lineWidth = Math.max(2.5, bh * 0.04)
  ctx.beginPath()
  ctx.roundRect(rect.x + padX, by, bw, bh, bh * 0.18)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = P1_COLOR
  ctx.font = `900 ${labelFontSize}px system-ui, sans-serif`
  ctx.textAlign = 'left'
  ctx.fillText(leftLabel, rect.x + padX * 2, by + bh / 2)
  ctx.fillStyle = '#ffffff'
  ctx.font = `900 ${valFontSize(p1Text)}px system-ui, sans-serif`
  ctx.textAlign = 'right'
  ctx.fillText(p1Text, rect.x + padX + bw - padX, by + bh / 2)

  // Right badge (P2 / CPU / BEST)
  const rx = rect.x + rect.w - padX - bw
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)'
  ctx.strokeStyle = rightAccent
  ctx.beginPath()
  ctx.roundRect(rx, by, bw, bh, bh * 0.18)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = rightAccent
  ctx.font = `900 ${labelFontSize}px system-ui, sans-serif`
  ctx.textAlign = 'right'
  ctx.fillText(rightLabel, rx + bw - padX, by + bh / 2)
  ctx.fillStyle = '#ffffff'
  ctx.font = `900 ${valFontSize(rightValue)}px system-ui, sans-serif`
  ctx.textAlign = 'left'
  ctx.fillText(rightValue, rx + padX, by + bh / 2)
  ctx.restore()
}

export type CalibrationOverlayInfo = {
  activeLane: Lane
  activeName: string
  stage: 'spot-lock' | 'calibrating' | 'wait-hand'
  phase: 'relaxed' | 'wide' | 'overhead' | 'done'
  progress: number
  reduced: boolean
  handProgress: number
  solo: boolean
  spotLock?: SpotLockState
  lockedHomeX?: Partial<Record<Lane, number>>
  lockedDividerX?: number
}

/**
 * Draws Step 0 ("Lock Your Spots") before sequential calibration so players
 * center themselves and leave safe spacing between each other before posture checks.
 */
function drawSpotLockOverlay(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  info: CalibrationOverlayInfo,
) {
  const spot = info.spotLock
  const floorY = rect.y + rect.h * 0.88
  const statusColor = !spot ? GOLD : spot.ok ? '#34d399' : spot.issue === 'too-close' ? RED : GOLD

  ctx.save()
  if (info.solo) {
    // Center target circle for 1P
    const cx = rect.x + rect.w * 0.5
    ctx.strokeStyle = statusColor
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.ellipse(cx, floorY, rect.w * 0.14, rect.h * 0.036, 0, 0, Math.PI * 2)
    ctx.stroke()

    ctx.setLineDash([12, 8])
    ctx.globalAlpha = 0.7
    ctx.beginPath()
    ctx.roundRect(cx - rect.w * 0.16, rect.y + rect.h * 0.16, rect.w * 0.32, rect.h * 0.72, 24)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = 1
  } else {
    // Dynamic divider + Left/Right target circles for 2P
    const divX = rect.x + rect.w * (spot?.dividerX ?? 0.5)
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'
    ctx.lineWidth = 3
    ctx.setLineDash([10, 8])
    ctx.beginPath()
    ctx.moveTo(divX, rect.y + rect.h * 0.14)
    ctx.lineTo(divX, rect.y + rect.h * 0.9)
    ctx.stroke()
    ctx.setLineDash([])

    const p1TargetX = rect.x + rect.w * 0.25
    const p2TargetX = rect.x + rect.w * 0.75
    for (const [cx, col, lbl] of [
      [p1TargetX, P1_COLOR, t('p1Spot')],
      [p2TargetX, P2_COLOR, t('p2Spot')],
    ] as const) {
      ctx.strokeStyle = spot?.ok ? '#34d399' : col
      ctx.lineWidth = 4.5
      ctx.beginPath()
      ctx.ellipse(cx, floorY, rect.w * 0.13, rect.h * 0.034, 0, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fillStyle = spot?.ok ? '#34d399' : col
      ctx.font = `900 ${Math.round(Math.max(15, rect.h * 0.022))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText(lbl, cx, floorY + 26)
    }

    // Live spacing bar between P1 and P2 when both are detected
    if (spot && spot.p1X !== null && spot.p2X !== null) {
      const x1 = rect.x + spot.p1X * rect.w
      const x2 = rect.x + spot.p2X * rect.w
      const barY = rect.y + rect.h * 0.54
      ctx.strokeStyle = statusColor
      ctx.lineWidth = 6
      ctx.beginPath()
      ctx.moveTo(x1, barY)
      ctx.lineTo(x2, barY)
      ctx.stroke()
      ctx.fillStyle = statusColor
      ctx.font = `900 ${Math.round(Math.max(18, rect.h * 0.028))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      const gapLabel =
        spot.issue === 'too-close'
          ? t('stepApart')
          : spot.ok
            ? t('safeSpacing')
            : spot.issue === 'shift-left'
              ? t('shiftLeftCanvas')
              : t('shiftRightCanvas')
      ctx.fillText(gapLabel, (x1 + x2) / 2, barY - 14)
    }
  }

  // Big distance-readable Step 0 card at top-center
  const bw = Math.min(rect.w * 0.78, 760)
  const bh = Math.max(144, rect.h * 0.21)
  const bx = rect.x + rect.w / 2 - bw / 2
  const by = rect.y + rect.h * 0.14
  ctx.fillStyle = 'rgba(6, 11, 24, 0.92)'
  ctx.strokeStyle = statusColor
  ctx.lineWidth = 4.5
  ctx.shadowColor = statusColor
  ctx.shadowBlur = 18
  ctx.beginPath()
  ctx.roundRect(bx, by, bw, bh, 22)
  ctx.fill()
  ctx.stroke()
  ctx.shadowBlur = 0

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = GOLD
  ctx.font = `900 ${Math.round(Math.min(18, bh * 0.13))}px system-ui, sans-serif`
  ctx.fillText(t('step0Title'), bx + bw / 2, by + bh * 0.22)

  ctx.fillStyle = statusColor
  ctx.font = `italic 900 ${Math.round(Math.min(36, bw * 0.052))}px "Arial Black", Impact, sans-serif`
  ctx.fillText(
    spot?.ok
      ? info.solo
        ? t('raiseHandConfirmSolo')
        : t('raiseHandConfirm2p')
      : getSpotLockMessage(spot?.issue ?? 'need-players', info.solo).toUpperCase(),
    bx + bw / 2,
    by + bh * 0.54,
  )

  // Confirm hand-hold progress bar
  const pw = bw * 0.68
  ctx.fillStyle = '#1e293b'
  ctx.beginPath()
  ctx.roundRect(bx + bw / 2 - pw / 2, by + bh * 0.78, pw, 12, 6)
  ctx.fill()
  ctx.fillStyle = '#34d399'
  ctx.beginPath()
  ctx.roundRect(bx + bw / 2 - pw / 2, by + bh * 0.78, pw * Math.min(1, info.handProgress), 12, 6)
  ctx.fill()
  ctx.restore()
}

/**
 * Draws the hands-free sequential calibration stage:
 * - Step 0: Both players lock their center & spacing spots (raise hand to confirm)
 * - Step 1-3: Highlights only the active player's lane with Example Posture Avatar Card
 * - Or shows a big "RAISE HAND TO CALIBRATE" prompt when switching to P2
 */
export function drawCalibrationOverlay(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  info: CalibrationOverlayInfo,
) {
  if (info.stage === 'spot-lock') {
    drawSpotLockOverlay(ctx, rect, info)
    return
  }
  if (!info.solo) drawCentreDivider(ctx, rect)
  const color = info.activeLane === 'P1' ? P1_COLOR : P2_COLOR
  const lockedFrac = info.lockedHomeX?.[info.activeLane]
  const cx =
    lockedFrac !== undefined
      ? rect.x + rect.w * lockedFrac
      : rect.x + rect.w * (info.solo ? 0.5 : info.activeLane === 'P1' ? 0.25 : 0.75)
  const floorY = rect.y + rect.h * 0.88

  // Highlight active lane floor mark & outline
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.ellipse(cx, floorY, rect.w * 0.13, rect.h * 0.032, 0, 0, Math.PI * 2)
  ctx.stroke()

  ctx.setLineDash([10, 6])
  ctx.globalAlpha = 0.65
  ctx.beginPath()
  ctx.roundRect(cx - rect.w * 0.15, rect.y + rect.h * 0.16, rect.w * 0.3, rect.h * 0.72, 24)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.globalAlpha = 1
  ctx.restore()

  if (info.stage === 'wait-hand') {
    const midX = rect.x + rect.w / 2
    const midY = rect.y + rect.h / 2
    const bw = Math.min(rect.w * 0.82, 720)
    const bh = 160
    ctx.save()
    ctx.fillStyle = 'rgba(6, 11, 24, 0.88)'
    ctx.strokeStyle = color
    ctx.lineWidth = 4
    ctx.shadowColor = color
    ctx.shadowBlur = 18
    ctx.beginPath()
    ctx.roundRect(midX - bw / 2, midY - bh / 2, bw, bh, 22)
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0

    ctx.fillStyle = '#ffffff'
    ctx.font = `italic 900 ${Math.round(Math.min(44, bw * 0.068))}px "Arial Black", Impact, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(`✋ ${info.activeName.toUpperCase()}: HAND UP`, midX, midY - 22)

    ctx.fillStyle = '#cbd5e1'
    ctx.font = '700 18px system-ui, sans-serif'
    ctx.fillText(t('raiseHandNext'), midX, midY + 20)

    // Hold progress bar
    const pw = bw * 0.65
    ctx.fillStyle = '#1e293b'
    ctx.beginPath()
    ctx.roundRect(midX - pw / 2, midY + 46, pw, 12, 6)
    ctx.fill()
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(midX - pw / 2, midY + 46, pw * info.handProgress, 12, 6)
    ctx.fill()
    ctx.restore()
    return
  }

  // Pose-Wall-style full-body target silhouette right in the active player's lane!
  const stepTitle =
    info.phase === 'relaxed'
      ? t('calStep1')
      : info.phase === 'wide'
        ? info.reduced
          ? t('calStep2Bent')
          : t('calStep2Wide')
        : t('calStep3')

  const calDesc =
    info.phase === 'relaxed'
      ? NEUTRAL
      : info.phase === 'wide'
        ? info.reduced
          ? { ...NEUTRAL, lUpperArm: 180, lForearm: 95, rUpperArm: 0, rForearm: 85 }
          : { ...NEUTRAL, lUpperArm: 180, lForearm: 180, rUpperArm: 0, rForearm: 0 }
        : { ...NEUTRAL, lUpperArm: 122, lForearm: 112, rUpperArm: 58, rForearm: 68 }

  const fw = rect.w / rect.scale
  const fh = rect.h / rect.scale
  const targetFrameX =
    lockedFrac !== undefined
      ? fw * lockedFrac
      : fw * (info.solo ? 0.5 : info.activeLane === 'P1' ? 0.25 : 0.75)
  const targetH = fh * 0.56
  const targetHip = { x: targetFrameX, y: fh * 0.56 }
  const targetSkel = buildSkeleton(calDesc, standardDimsForHeight(targetH), targetHip)
  const matched = info.progress >= 0.08
  const silColor = matched ? '#34d399' : color

  ctx.save()
  // Outer thick translucent Pose-Wall silhouette glow
  ctx.strokeStyle = silColor
  ctx.lineWidth = Math.max(20, 38 * rect.scale)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.globalAlpha = matched ? 0.36 : 0.24
  for (const [a, b] of BONES) {
    const pa = toScreen(rect, targetSkel[a])
    const pb = toScreen(rect, targetSkel[b])
    ctx.beginPath()
    ctx.moveTo(pa.x, pa.y)
    ctx.lineTo(pb.x, pb.y)
    ctx.stroke()
  }
  // Crisp inner neon skeleton outline
  ctx.globalAlpha = 0.96
  ctx.shadowColor = silColor
  ctx.shadowBlur = 14
  ctx.lineWidth = Math.max(4, 6 * rect.scale)
  for (const [a, b] of BONES) {
    const pa = toScreen(rect, targetSkel[a])
    const pb = toScreen(rect, targetSkel[b])
    ctx.beginPath()
    ctx.moveTo(pa.x, pa.y)
    ctx.lineTo(pb.x, pb.y)
    ctx.stroke()
  }
  const noseS = toScreen(rect, targetSkel.nose)
  ctx.beginPath()
  ctx.arc(noseS.x, noseS.y, Math.max(14, 24 * rect.scale), 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()

  // Distance-readable Pose-Wall-style prompt pill + hold progress bar
  drawCuePill(
    ctx,
    rect,
    cx,
    rect.y + rect.h * 0.22,
    matched ? `${stepTitle} · ${Math.round(info.progress * 100)}%` : stepTitle,
    matched ? '#34d399' : GOLD,
  )

  const pbW = Math.min(280, rect.w * (info.solo ? 0.42 : 0.36))
  const pbY = rect.y + rect.h * 0.91
  ctx.save()
  ctx.fillStyle = 'rgba(8, 13, 24, 0.86)'
  ctx.strokeStyle = silColor
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(cx - pbW / 2, pbY, pbW, 14, 7)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = silColor
  ctx.beginPath()
  ctx.roundRect(cx - pbW / 2 + 2, pbY + 2, Math.max(0, (pbW - 4) * Math.min(1, info.progress)), 10, 5)
  ctx.fill()
  ctx.restore()

  drawTopHud(
    ctx,
    rect,
    t('calibratingName', { name: info.activeName }),
    info.activeLane === 'P1' ? `${Math.round(info.progress * 100)}%` : 'DONE ✓',
    info.solo ? 'SOLO' : info.activeLane === 'P2' ? `${Math.round(info.progress * 100)}%` : 'WAIT',
    stepTitle,
  )
}

/** Setup & Calibration floor marks and full-body outlines. */
export function drawSetupGuides(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  calStatus?: Record<Lane, CalStatus>,
  solo = false,
) {
  if (!solo) drawCentreDivider(ctx, rect)
  const lanesToDraw: readonly Lane[] = solo ? ['P1'] : LANES
  for (const lane of lanesToDraw) {
    const color = lane === 'P1' ? P1_COLOR : P2_COLOR
    const cx = rect.x + rect.w * (solo ? 0.5 : lane === 'P1' ? 0.25 : 0.75)
    const floorY = rect.y + rect.h * 0.88
    ctx.save()
    // Floor oval mark
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.ellipse(cx, floorY, rect.w * 0.12, rect.h * 0.03, 0, 0, Math.PI * 2)
    ctx.stroke()

    // Full-body silhouette outline guide
    ctx.setLineDash([8, 6])
    ctx.globalAlpha = 0.55
    ctx.beginPath()
    ctx.roundRect(cx - rect.w * 0.14, rect.y + rect.h * 0.16, rect.w * 0.28, rect.h * 0.72, 24)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = 1

    ctx.fillStyle = color
    ctx.font = '900 22px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(lane, cx, rect.y + rect.h * 0.13)

    if (calStatus) {
      const st = calStatus[lane]
      const barW = rect.w * 0.24
      const barY = rect.y + rect.h * 0.92
      ctx.fillStyle = 'rgba(15,23,42,0.85)'
      ctx.fillRect(cx - barW / 2, barY, barW, 12)
      ctx.fillStyle = st.phase === 'done' ? '#34d399' : color
      ctx.fillRect(cx - barW / 2, barY, barW * st.progress, 12)
    }
    ctx.restore()
  }
}

/** Big "HAND UP TO START" arena overlay + 3-2-1 countdown (user request). */
export function drawReadyOverlay(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  ready: ReadyState,
  title: string,
  solo = false,
) {
  if (!solo) drawCentreDivider(ctx, rect)
  drawTopHud(
    ctx,
    rect,
    title,
    ready.lanes.P1.latched ? 'READY ✓' : `${Math.round(ready.lanes.P1.progress * 100)}%`,
    solo ? 'SOLO' : ready.lanes.P2.latched ? 'READY ✓' : `${Math.round(ready.lanes.P2.progress * 100)}%`,
    ready.countingDown && ready.countdownDigit ? `START IN ${ready.countdownDigit}` : 'ARENA READY',
  )
  const cx = rect.x + rect.w / 2
  const cy = rect.y + rect.h / 2

  if (ready.countingDown && ready.countdownDigit) {
    ctx.save()
    ctx.fillStyle = 'rgba(8, 13, 24, 0.86)'
    ctx.strokeStyle = P1_COLOR
    ctx.lineWidth = 7
    ctx.beginPath()
    ctx.arc(cx, cy, 82, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.font = 'italic 900 84px "Arial Black", Impact, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(ready.countdownDigit), cx, cy + 4)
    ctx.restore()
  } else {
    // BIG "HAND UP TO START" banner right in the centre of the arena
    const bannerW = Math.min(rect.w * 0.86, 760)
    const bannerH = Math.min(rect.h * 0.28, 170)
    ctx.save()
    ctx.fillStyle = 'rgba(6, 11, 24, 0.82)'
    ctx.strokeStyle = P1_COLOR
    ctx.lineWidth = 4
    ctx.shadowColor = P1_COLOR
    ctx.shadowBlur = 20
    ctx.beginPath()
    ctx.roundRect(cx - bannerW / 2, cy - bannerH / 2, bannerW, bannerH, 22)
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0

    const titleSize = Math.round(Math.min(60, bannerW * 0.082))
    ctx.fillStyle = '#ffffff'
    ctx.font = `italic 900 ${titleSize}px "Arial Black", Impact, system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(`✋ ${solo ? t('handUpToStart') : t('bothHandsUpToStart')}`, cx, cy - bannerH * 0.12)

    ctx.fillStyle = '#cbd5e1'
    ctx.font = `700 ${Math.round(Math.min(20, bannerW * 0.03))}px system-ui, sans-serif`
    ctx.fillText(
      solo ? 'Raise either hand above your shoulder' : 'Both players raise one hand above shoulder',
      cx,
      cy + bannerH * 0.26,
    )
    ctx.restore()
  }
}

/** Draw the active game's Canvas 2D AR overlay. */
/**
 * Uniform tracked-joint circle overlay across ALL 12 games:
 * Draws crisp glowing rings around ONLY the body points that are active/valid
 * for the current game (and respects Low Impact mode), so players immediately
 * see which limbs/joints are tracked live.
 */
function activeJointsForGame(gameId: GameId, lowImpact: boolean): readonly JointName[] {
  switch (gameId) {
    case 'puppet-volley':
    case 'sky-juggle':
      return lowImpact ? ['lWrist', 'rWrist'] : ['lWrist', 'rWrist', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle']
    case 'bug-smash':
    case 'rhythm-strike':
    case 'avatar-brawl':
      return lowImpact ? ['lWrist', 'rWrist'] : ['lWrist', 'rWrist', 'lAnkle', 'rAnkle']
    case 'jump-tug':
      return lowImpact ? ['lWrist', 'rWrist'] : ['lHip', 'rHip', 'lAnkle', 'rAnkle']
    case 'lava-circle':
      return ['lHip', 'rHip', 'lAnkle', 'rAnkle']
    case 'laser-dodge':
      return ['nose', 'lWrist', 'rWrist', 'lHip', 'rHip', 'lAnkle', 'rAnkle']
    case 'punch-lines':
      return ['nose', 'lShoulder', 'rShoulder', 'lHip', 'rHip', 'lAnkle', 'rAnkle']
    case 'cyber-hoverboard':
      return lowImpact ? ['nose', 'lWrist', 'rWrist', 'lHip', 'rHip'] : ['nose', 'lHip', 'rHip', 'lAnkle', 'rAnkle']
    case 'fruit-slice':
      return ['lWrist', 'rWrist']
    case 'pose-wall':
    case 'pose-memory':
    case 'goofy-dance':
    case 'freeze-statue':
      return lowImpact
        ? ['lElbow', 'rElbow', 'lWrist', 'rWrist']
        : ['lElbow', 'rElbow', 'lWrist', 'rWrist', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle']
  }
}

function drawTrackedJointCircles(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  frame: FrameInput | null,
  gameId: GameId,
  calibrations: Record<Lane, Calibration>,
  lowImpact: boolean,
  flashHit?: { lane: Lane; joint: JointName } | null,
) {
  if (!frame) return
  const joints = activeJointsForGame(gameId, lowImpact)
  for (const lane of activeLanes()) {
    const pf = frame.players[lane]
    if (!pf || !pf.valid) continue
    const cal = calibrations[lane]
    const color = lane === 'P1' ? P1_COLOR : P2_COLOR
    // Compact glowing filled dots: clearly visible without blocking bugs, balls, or lasers
    const dotR = Math.max(7, Math.min(rect.h * 0.016, cal.H * 0.024 * rect.scale))
    ctx.save()
    for (const name of joints) {
      const pt = pf.display[name]
      if (!pt.ok) continue
      const sp = toScreen(rect, pt)
      const isFlash = Boolean(flashHit && flashHit.lane === lane && flashHit.joint === name)
      const r = isFlash ? dotR * 1.45 : dotR

      // Outer glowing filled dot
      ctx.shadowColor = isFlash ? GOLD : color
      ctx.shadowBlur = isFlash ? 16 : 10
      ctx.fillStyle = isFlash ? GOLD : color
      ctx.globalAlpha = isFlash ? 1 : 0.92
      ctx.beginPath()
      ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2)
      ctx.fill()

      // Crisp dark rim + bright white core so it pops over any background
      ctx.shadowBlur = 0
      ctx.strokeStyle = 'rgba(8, 13, 24, 0.75)'
      ctx.lineWidth = Math.max(1.5, r * 0.2)
      ctx.stroke()

      ctx.fillStyle = '#ffffff'
      ctx.globalAlpha = 0.95
      ctx.beginPath()
      ctx.arc(sp.x, sp.y, r * 0.42, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
}

/**
 * Subtle perspective floor rectangles projected onto the ground under each player's lane
 * so players naturally keep their safe playable space in mind during frantic AR gameplay.
 * Turns amber if a player drifts too close to the center wall or outer camera edge.
 */
function drawProjectedPlayZones(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  frame: FrameInput | null,
  cals: Record<Lane, Calibration>,
  solo: boolean,
  gameId: GameId,
) {
  if (gameId === 'cyber-hoverboard' || gameId === 'avatar-brawl') return
  for (const lane of activeLanes()) {
    const color = lane === 'P1' ? P1_COLOR : P2_COLOR
    const cal = cals[lane]
    const lx0 = solo ? rect.x + rect.w * 0.12 : lane === 'P1' ? rect.x + rect.w * 0.035 : rect.x + rect.w * 0.525
    const lx1 = solo ? rect.x + rect.w * 0.88 : lane === 'P1' ? rect.x + rect.w * 0.475 : rect.x + rect.w * 0.965
    const midX = (lx0 + lx1) / 2
    const nearHalf = (lx1 - lx0) * 0.46
    const farHalf = nearHalf * 0.78
    const floorS = toScreen(rect, { x: cal.neutralHipX, y: Math.min(cal.frameH * 0.95, cal.F) })
    const nearY = Math.min(rect.y + rect.h - 10, floorS.y + rect.h * 0.035)
    const farY = nearY - Math.max(46, rect.h * 0.105)

    // Warn gently in amber if player drifts outside their projected play-zone bounds
    let outOfZone = false
    const pf = frame?.players[lane]
    if (pf && pf.valid && pf.j.lHip.ok && pf.j.rHip.ok) {
      const hs = toScreen(rect, { x: (pf.j.lHip.x + pf.j.rHip.x) / 2, y: (pf.j.lHip.y + pf.j.rHip.y) / 2 })
      if (hs.x < midX - nearHalf * 0.92 || hs.x > midX + nearHalf * 0.92) outOfZone = true
    }
    const accent = outOfZone ? GOLD : color

    ctx.save()
    ctx.fillStyle = outOfZone ? 'rgba(255, 216, 77, 0.14)' : `${color}12`
    ctx.strokeStyle = accent
    ctx.globalAlpha = outOfZone ? 0.82 : 0.48
    ctx.lineWidth = outOfZone ? 3 : 2
    ctx.setLineDash([10, 7])
    ctx.beginPath()
    ctx.moveTo(midX - farHalf, farY)
    ctx.lineTo(midX + farHalf, farY)
    ctx.lineTo(midX + nearHalf, nearY)
    ctx.lineTo(midX - nearHalf, nearY)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])

    // Crisp solid front corner brackets for depth grounding
    const bLen = Math.max(14, nearHalf * 0.16)
    ctx.globalAlpha = outOfZone ? 0.95 : 0.72
    ctx.lineWidth = 3
    ctx.beginPath()
    // Front-left corner
    ctx.moveTo(midX - nearHalf + bLen, nearY)
    ctx.lineTo(midX - nearHalf, nearY)
    ctx.lineTo(midX - nearHalf + bLen * 0.25, nearY - bLen * 0.65)
    // Front-right corner
    ctx.moveTo(midX + nearHalf - bLen, nearY)
    ctx.lineTo(midX + nearHalf, nearY)
    ctx.lineTo(midX + nearHalf - bLen * 0.25, nearY - bLen * 0.65)
    ctx.stroke()
    ctx.restore()
  }
}

export function drawGameOverlay(
  rc: RenderContext,
  rect: ContentRect,
  gameId: GameId,
  state: unknown,
  calibrations: Record<Lane, Calibration>,
) {
  const { ctx, frame, isTestMode } = rc
  activeSoloHud = rc.soloHud
  try {
  // Subtle projected floor play-zone rectangles so players stay inside their safe area
  drawProjectedPlayZones(ctx, rect, frame, calibrations, Boolean(rc.soloHud?.pureSolo), gameId)

  // Always draw glowing neon player silhouettes around live tracked players (P1 Cyan, P2 Neon Lime),
  // EXCEPT during Groove Goof's Watch phase so players focus purely on the dance instructor!
  const hidePlayerOverlay =
    gameId === 'goofy-dance' && (state as GoofyDanceState)?.phase === 'watch'
  if (!hidePlayerOverlay) {
    const skelAlpha = isTestMode ? 0.65 : 0.78
    const remoteLane = rc.online ? (rc.online.localLane === 'P1' ? 'P2' : 'P1') : null
    if (remoteLane !== 'P1') {
      drawLiveSkeleton(ctx, rect, frame, 'P1', P1_COLOR, skelAlpha)
    }
    if (!rc.soloHud?.pureSolo && remoteLane !== 'P2') {
      drawLiveSkeleton(ctx, rect, frame, 'P2', P2_COLOR, skelAlpha)
    }

    // Uniform tracked-joint circles around every valid active point for this game
    const lowImpact = Boolean((state as { config?: { lowImpact?: boolean } })?.config?.lowImpact)
    const volleyHit =
      gameId === 'puppet-volley' &&
      (state as VolleyState).lastHit &&
      (state as VolleyState).timeMs - (state as VolleyState).lastHit!.atMs < 240
        ? (state as VolleyState).lastHit
        : null
    drawTrackedJointCircles(ctx, rect, frame, gameId, calibrations, lowImpact, volleyHit)
  }

  switch (gameId) {
    case 'pose-wall':
      drawPoseWall(ctx, rect, state as PoseWallState, frame, calibrations)
      break
    case 'laser-dodge':
      drawLaserDodge(ctx, rect, state as LaserState, frame, calibrations)
      break
    case 'rhythm-strike':
      drawRhythmStrike(ctx, rect, state as RhythmState, calibrations)
      break
    case 'puppet-volley':
      drawPuppetVolley(ctx, rect, state as VolleyState, frame)
      break
    case 'avatar-brawl':
      drawAvatarBrawl(ctx, rect, state as BrawlState)
      break
    case 'lava-circle':
      drawLavaCircle(ctx, rect, state as LavaState, frame, calibrations)
      break
    case 'punch-lines':
      drawPunchLines(ctx, rect, state as PunchState, rc.frame, calibrations)
      break
    case 'bug-smash':
      drawBugSmash(ctx, rect, state as BugState, frame, calibrations)
      break
    case 'sky-juggle':
      drawSkyJuggle(ctx, rect, state as JuggleState, calibrations)
      break
    case 'pose-memory':
      drawPoseMemory(ctx, rect, state as MemoryState, calibrations)
      break
    case 'jump-tug':
      drawJumpTug(ctx, rect, state as TugState)
      break
    case 'cyber-hoverboard':
      drawDepthRush(ctx, rect, state as DepthRushState)
      break
    case 'fruit-slice':
      drawFruitSlice(ctx, rect, state as FruitState, calibrations)
      break
    case 'goofy-dance':
      drawGoofyDance(ctx, rect, state as GoofyDanceState)
      break
    case 'freeze-statue':
      drawFreezeStatue(ctx, rect, state as FreezeStatueState, frame)
      break
  }

  rc.particles.updateAndDraw(ctx, rc.dtS)
  } finally {
    activeSoloHud = undefined
  }
}

const smoothHipAnchor: Partial<Record<Lane, { x: number; y: number }>> = {}

/**
 * Gently glides the AR pose silhouette toward where the player is actually standing
 * (clamped safely within their lane in 2P) so pose accuracy matters more than standing
 * on the exact calibration pixel.
 */
function smoothSilhouetteHip(lane: Lane, frame: FrameInput | null, cal: Calibration): { x: number; y: number } {
  const pf = frame?.players[lane]
  let tx = cal.neutralHipX
  let ty = cal.neutralHipY
  if (pf && pf.valid && pf.j.lHip.ok && pf.j.rHip.ok) {
    const liveX = (pf.j.lHip.x + pf.j.rHip.x) / 2
    const liveY = (pf.j.lHip.y + pf.j.rHip.y) / 2
    const solo = activeSoloHud !== undefined
    const minX = solo ? cal.frameW * 0.18 : lane === 'P1' ? cal.frameW * 0.18 : cal.frameW * 0.58
    const maxX = solo ? cal.frameW * 0.82 : lane === 'P1' ? cal.frameW * 0.42 : cal.frameW * 0.82
    tx = Math.max(minX, Math.min(maxX, liveX))
    // Gently follow vertical standing shift, without chasing deep squats/jumps down to the floor
    ty = cal.neutralHipY + Math.max(-cal.H * 0.08, Math.min(cal.H * 0.08, liveY - cal.neutralHipY))
  }
  const prev = smoothHipAnchor[lane]
  if (!prev) {
    smoothHipAnchor[lane] = { x: tx, y: ty }
    return smoothHipAnchor[lane]!
  }
  const alpha = 0.09
  prev.x += (tx - prev.x) * alpha
  prev.y += (ty - prev.y) * alpha
  return prev
}

function drawPoseWall(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  st: PoseWallState,
  frame: FrameInput | null,
  cals: Record<Lane, Calibration>,
) {
  const approachMs = POSE_WALL_TUNING.approachMs[st.config.difficulty]
  const elapsed = Math.max(0, st.timeMs - st.phaseStartMs)
  const prog = st.phase === 'approach' ? Math.min(1, elapsed / approachMs) : 1
  const wallScale = 0.62 + 0.38 * prog // Perspective approach scaling
  const remS = st.phase === 'approach' ? Math.max(1, Math.ceil((approachMs - elapsed) / 1000)) : 0

  drawCentreDivider(ctx, rect)

  for (const lane of activeLanes()) {
    const color = lane === 'P1' ? P1_COLOR : P2_COLOR
    const cal = cals[lane]
    const target = targetForLane(st, lane)
    const hip = smoothSilhouetteHip(lane, frame, cal)
    const skel = buildSkeleton(target.desc, dimsOf(cal), hip)
    const anchor = toScreen(rect, hip)
    const ls = st.lanes[lane]

    ctx.save()
    ctx.translate(anchor.x, anchor.y)
    ctx.scale(wallScale, wallScale)
    ctx.translate(-anchor.x, -anchor.y)

    // Thick rounded silhouette outline around target skeleton
    ctx.strokeStyle = ls.lastOutcome ? (ls.lastOutcome.passed ? '#34d399' : RED) : color
    ctx.lineWidth = Math.max(18, 36 * rect.scale)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.globalAlpha = 0.28
    for (const [a, b] of BONES) {
      const pa = toScreen(rect, skel[a])
      const pb = toScreen(rect, skel[b])
      ctx.beginPath()
      ctx.moveTo(pa.x, pa.y)
      ctx.lineTo(pb.x, pb.y)
      ctx.stroke()
    }
    ctx.globalAlpha = 0.95
    ctx.lineWidth = Math.max(4, 6 * rect.scale)
    for (const [a, b] of BONES) {
      const pa = toScreen(rect, skel[a])
      const pb = toScreen(rect, skel[b])
      ctx.beginPath()
      ctx.moveTo(pa.x, pa.y)
      ctx.lineTo(pb.x, pb.y)
      ctx.stroke()
    }
    const noseS = toScreen(rect, skel.nose)
    ctx.beginPath()
    ctx.arc(noseS.x, noseS.y, Math.max(14, 24 * rect.scale), 0, Math.PI * 2)
    ctx.stroke()

    // Weakest limb highlighted in amber on fail or low match
    const weak = ls.lastOutcome?.weakest ?? (ls.liveSim !== null && ls.liveSim < 75 ? ls.weakest : null)
    if (weak) {
      const [ja, jb] = SEGMENT_JOINTS[weak]
      const pa = toScreen(rect, skel[ja])
      const pb = toScreen(rect, skel[jb])
      ctx.strokeStyle = GOLD
      ctx.lineWidth = Math.max(6, 9 * rect.scale)
      ctx.beginPath()
      ctx.moveTo(pa.x, pa.y)
      ctx.lineTo(pb.x, pb.y)
      ctx.stroke()
    }
    ctx.restore()

    // Live match badge + distance-readable outcome pill
    const lx = activeSoloHud !== undefined ? rect.x + rect.w * 0.5 : rect.x + rect.w * (lane === 'P1' ? 0.25 : 0.75)
    if (ls.lastOutcome) {
      const outcomeLabel = ls.lastOutcome.passed ? `PASS +${ls.lastOutcome.points}` : 'MISS −1 ❤'
      const outcomeAccent = ls.lastOutcome.passed ? '#34d399' : RED
      drawCuePill(ctx, rect, lx, rect.y + rect.h * 0.28, outcomeLabel, outcomeAccent)
    }

    ctx.save()
    const poseLabel = `${localizeCue(target.name)}${ls.liveSim !== null ? ` · ${Math.round(ls.liveSim)}%` : ''}`
    const fontSize = Math.max(15, Math.round(rect.h * 0.025))
    ctx.font = `800 ${fontSize}px system-ui, sans-serif`
    const pillW = Math.max(164, ctx.measureText(poseLabel).width + 32)
    const pillH = Math.max(34, Math.round(fontSize * 1.9))
    ctx.fillStyle = 'rgba(8,13,24,0.86)'
    ctx.strokeStyle = ls.lastOutcome ? (ls.lastOutcome.passed ? '#34d399' : RED) : color
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(lx - pillW / 2, rect.y + rect.h * 0.88, pillW, pillH, 12)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = ls.lastOutcome ? (ls.lastOutcome.passed ? '#34d399' : RED) : '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(poseLabel, lx, rect.y + rect.h * 0.88 + pillH / 2)
    ctx.restore()
  }

  // Centre countdown circle
  if (st.phase === 'approach') {
    const cx = rect.x + rect.w / 2
    const cy = rect.y + rect.h / 2
    ctx.save()
    ctx.fillStyle = 'rgba(8, 13, 24, 0.82)'
    ctx.strokeStyle = P1_COLOR
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.arc(cx, cy, 44, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.font = 'italic 900 44px "Arial Black", Impact, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(remS), cx, cy + 2)
    ctx.restore()
  }

  drawTopHud(
    ctx,
    rect,
    GAMES['pose-wall'].title,
    `${st.lanes.P1.score}  ${'♥'.repeat(st.lanes.P1.lives)}`,
    `${'♥'.repeat(st.lanes.P2.lives)}  ${st.lanes.P2.score}`,
    `WALL ${st.wallIndex + 1} / ${st.order.length}`,
  )
}

/**
 * Unified arcade hit-impact visual used across all dodge/avoidance games
 * (Laser Dodge, Punch Lines, Lava Circle, and Bug Smash traps):
 * red lane flash + glowing border + expanding shockwave ring + comic starburst + flying sparks + callout pill.
 */
function drawHitImpactFx(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  opts: {
    laneLeftX: number
    laneRightX: number
    hitX: number
    hitY: number
    hitAgeMs: number
    durationMs?: number
    dir?: 1 | -1 | 0
    pillText: string
    sparks?: readonly string[]
  },
) {
  const dur = opts.durationMs ?? 700
  if (opts.hitAgeMs < 0 || opts.hitAgeMs >= dur) return
  const prog = opts.hitAgeMs / dur
  const alpha = Math.max(0, 1 - prog)
  const laneW = opts.laneRightX - opts.laneLeftX

  ctx.save()
  // 1. Red lane flash + glowing red border
  const flashAlpha = alpha * alpha * 0.42
  ctx.fillStyle = `rgba(255, 38, 74, ${flashAlpha.toFixed(3)})`
  ctx.fillRect(opts.laneLeftX, rect.y + rect.h * 0.12, laneW, rect.h * 0.88)

  ctx.strokeStyle = `rgba(255, 51, 85, ${(alpha * 0.95).toFixed(3)})`
  ctx.lineWidth = Math.max(6, 12 * rect.scale)
  ctx.strokeRect(opts.laneLeftX + 4, rect.y + rect.h * 0.125, laneW - 8, rect.h * 0.865)

  // 2. Expanding fiery shockwave ring
  const ringR = (28 + prog * 125) * rect.scale
  ctx.strokeStyle = `rgba(255, 216, 77, ${(alpha * 0.95).toFixed(3)})`
  ctx.shadowColor = RED
  ctx.shadowBlur = 20
  ctx.lineWidth = Math.max(4, alpha * 14 * rect.scale)
  ctx.beginPath()
  ctx.arc(opts.hitX, opts.hitY, ringR, 0, Math.PI * 2)
  ctx.stroke()

  // 3. Jagged comic starburst at the exact hit spot
  const burstScale = prog < 0.2 ? 0.5 + (prog / 0.2) * 0.75 : 1.25 - (prog - 0.2) * 0.4
  const spikes = 10
  const outerR = 54 * rect.scale * burstScale
  const innerR = 25 * rect.scale * burstScale
  ctx.globalAlpha = Math.min(1, alpha * 1.25)
  ctx.fillStyle = RED
  ctx.strokeStyle = GOLD
  ctx.lineWidth = Math.max(3, 4 * rect.scale)
  ctx.beginPath()
  for (let i = 0; i < spikes * 2; i++) {
    const ang = (i * Math.PI) / spikes + prog * 0.5
    const r = i % 2 === 0 ? outerR : innerR
    const px = opts.hitX + Math.cos(ang) * r
    const py = opts.hitY + Math.sin(ang) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  // 4. Flying impact sparks / dizzy stars
  const sparkEmojis = opts.sparks ?? ['💥', '⭐', '⚡', '💫', '⭐']
  const dir = opts.dir ?? 0
  for (let i = 0; i < sparkEmojis.length; i++) {
    const ang =
      dir === 0
        ? (i / sparkEmojis.length) * Math.PI * 2 - Math.PI / 2 + prog * 0.35
        : (dir > 0 ? -0.25 : Math.PI + 0.25) + (i - 2) * 0.42
    const dist = (38 + prog * (115 + (i % 3) * 28)) * rect.scale
    const sx = opts.hitX + Math.cos(ang) * dist
    const sy = opts.hitY + Math.sin(ang) * dist + prog * prog * 28 * rect.scale
    ctx.font = `${Math.round(Math.max(18, 28 * rect.scale))}px "Apple Color Emoji", "Segoe UI Emoji", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(sparkEmojis[i], sx, sy)
  }
  ctx.restore()

  // 5. Big distance-readable callout pill
  const pillY = Math.max(rect.y + rect.h * 0.22, opts.hitY - 72 * rect.scale - prog * 24 * rect.scale)
  drawCuePill(ctx, rect, opts.hitX, pillY, opts.pillText, RED, 'rgba(42, 6, 16, 0.94)')
}

function liveBodyScreenPos(
  rect: ContentRect,
  frame: FrameInput | null,
  lane: Lane,
  fallbackX: number,
  fallbackY: number,
  minX: number,
  maxX: number,
): { x: number; y: number } {
  const pf = frame?.players[lane]
  if (pf && pf.valid && pf.j.lHip.ok && pf.j.rHip.ok) {
    const s = toScreen(rect, {
      x: (pf.j.lHip.x + pf.j.rHip.x) / 2,
      y: (pf.j.lHip.y + pf.j.rHip.y) / 2,
    })
    return { x: Math.max(minX, Math.min(maxX, s.x)), y: s.y }
  }
  return { x: fallbackX, y: fallbackY }
}

function drawLaserDodge(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  st: LaserState,
  frame: FrameInput | null,
  cals: Record<Lane, Calibration>,
) {
  drawCentreDivider(ctx, rect)
  const durMs = st.config.timeLimitMs ?? LASER_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))
  const mm = Math.floor(remS / 60)
  const ss = String(remS % 60).padStart(2, '0')

  for (const lane of activeLanes()) {
    const ls = st.lanes[lane]
    const cal = cals[lane]
    const lx0 = activeSoloHud?.pureSolo ? rect.x + 8 : lane === 'P1' ? rect.x + 8 : rect.x + rect.w / 2 + 8
    const lx1 = activeSoloHud?.pureSolo ? rect.x + rect.w - 8 : lane === 'P1' ? rect.x + rect.w / 2 - 8 : rect.x + rect.w - 8
    const hitAge = st.timeMs - ls.lastHitMs
    const shakeX = hitAge >= 0 && hitAge < 180 ? Math.sin(hitAge * 0.14) * (1 - hitAge / 180) * 10 * rect.scale : 0

    ctx.save()
    if (shakeX !== 0) ctx.translate(shakeX, 0)

    if (ls.activeCue) {
      const cue = ls.activeCue
      const isActive = st.timeMs >= cue.activeStartMs && st.timeMs <= cue.activeEndMs
      ctx.save()
      if (cue.kind === 'duck' || cue.kind === 'jump') {
        const v = cue.kind === 'duck' ? LASER_TUNING.duckBeamV : LASER_TUNING.jumpSweepV
        const p = toScreen(rect, fromLocal(cal, 0, v))
        if (isActive) {
          ctx.strokeStyle = RED
          ctx.shadowColor = RED
          ctx.shadowBlur = 22
          ctx.lineWidth = Math.max(12, rect.h * 0.022)
          ctx.beginPath()
          ctx.moveTo(lx0, p.y)
          ctx.lineTo(lx1, p.y)
          ctx.stroke()
          ctx.strokeStyle = '#ffffff'
          ctx.lineWidth = Math.max(4, rect.h * 0.007)
          ctx.beginPath()
          ctx.moveTo(lx0, p.y)
          ctx.lineTo(lx1, p.y)
          ctx.stroke()
        } else {
          // Bold pulsing heads-up warning corridor + thick dashed line + high-contrast pill
          const pulse = 0.55 + 0.45 * Math.sin(st.timeMs * 0.018)
          const bandH = Math.max(28, rect.h * 0.055)
          ctx.fillStyle = `rgba(255, 51, 85, ${(0.22 + 0.16 * pulse).toFixed(2)})`
          ctx.fillRect(lx0, p.y - bandH / 2, lx1 - lx0, bandH)

          ctx.strokeStyle = GOLD
          ctx.shadowColor = RED
          ctx.shadowBlur = 16
          ctx.setLineDash([Math.max(18, rect.w * 0.018), Math.max(10, rect.w * 0.01)])
          ctx.lineWidth = Math.max(8, rect.h * 0.013)
          ctx.beginPath()
          ctx.moveTo(lx0, p.y)
          ctx.lineTo(lx1, p.y)
          ctx.stroke()
          ctx.setLineDash([])

          // Bright end-point warning arrows
          ctx.fillStyle = GOLD
          ctx.beginPath()
          ctx.arc(lx0 + 12, p.y, Math.max(10, rect.h * 0.016), 0, Math.PI * 2)
          ctx.arc(lx1 - 12, p.y, Math.max(10, rect.h * 0.016), 0, Math.PI * 2)
          ctx.fill()

          const pillY = cue.kind === 'duck' ? p.y - bandH * 1.15 : p.y - bandH * 1.15
          drawCuePill(
            ctx,
            rect,
            (lx0 + lx1) / 2,
            pillY,
            cue.kind === 'duck' ? '▼ DUCK!' : '▲ JUMP!',
            cue.kind === 'duck' ? GOLD : RED,
          )
        }
      } else {
        // Vertical step strip
        const pA = toScreen(rect, fromLocal(cal, cue.strip[0], 0.5))
        const pB = toScreen(rect, fromLocal(cal, cue.strip[1], 0.5))
        const sx = Math.max(lx0, Math.min(pA.x, pB.x))
        const sw = Math.min(lx1, Math.max(pA.x, pB.x)) - sx
        const pulse = 0.55 + 0.45 * Math.sin(st.timeMs * 0.018)
        ctx.fillStyle = isActive
          ? 'rgba(255, 51, 85, 0.62)'
          : `rgba(255, 51, 85, ${(0.24 + 0.16 * pulse).toFixed(2)})`
        ctx.fillRect(sx, rect.y + rect.h * 0.13, Math.max(16, sw), rect.h * 0.82)
        ctx.strokeStyle = isActive ? '#ffffff' : GOLD
        ctx.shadowColor = RED
        ctx.shadowBlur = 14
        ctx.lineWidth = Math.max(4, rect.h * 0.008)
        ctx.strokeRect(sx, rect.y + rect.h * 0.13, Math.max(16, sw), rect.h * 0.82)
        drawCuePill(
          ctx,
          rect,
          (lx0 + lx1) / 2,
          rect.y + rect.h * 0.24,
          cue.safeSide === 'left' ? '◀ STEP LEFT!' : 'STEP RIGHT ▶',
          GOLD,
        )
      }
      ctx.restore()
    }

    // Gold counterattack orb
    if (ls.orb && !ls.orb.consumed) {
      const op = toScreen(rect, fromLocal(cal, ls.orb.u, ls.orb.v))
      const r = LASER_TUNING.orbRadiusH * cal.H * rect.scale
      ctx.save()
      ctx.fillStyle = 'rgba(255, 216, 77, 0.28)'
      ctx.strokeStyle = GOLD
      ctx.lineWidth = 4
      ctx.shadowColor = GOLD
      ctx.shadowBlur = 14
      ctx.beginPath()
      ctx.arc(op.x, op.y, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = GOLD
      ctx.font = '900 24px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('⚡', op.x, op.y)
      ctx.restore()
    }

    if (hitAge >= 0 && hitAge < 700) {
      const bp = liveBodyScreenPos(rect, frame, lane, (lx0 + lx1) / 2, rect.y + rect.h * 0.5, lx0 + 44, lx1 - 44)
      drawHitImpactFx(ctx, rect, {
        laneLeftX: lx0,
        laneRightX: lx1,
        hitX: bp.x,
        hitY: bp.y,
        hitAgeMs: hitAge,
        pillText: '⚡ ZAPPED! −1 ❤',
        sparks: ['⚡', '💥', '⭐', '💫', '⚡'],
      })
    }
    ctx.restore()
  }

  drawTopHud(
    ctx,
    rect,
    GAMES['laser-dodge'].title,
    '♥'.repeat(st.lanes.P1.lives) + '♡'.repeat(Math.max(0, 3 - st.lanes.P1.lives)),
    '♥'.repeat(st.lanes.P2.lives) + '♡'.repeat(Math.max(0, 3 - st.lanes.P2.lives)),
    `${mm}:${ss}`,
  )
}

function drawRhythmStrike(ctx: CanvasRenderingContext2D, rect: ContentRect, st: RhythmState, cals: Record<Lane, Calibration>) {
  drawCentreDivider(ctx, rect)
  const leadMs = RHYTHM_TUNING.spawnAheadBeats * st.beatMs

  for (const lane of activeLanes()) {
    const color = lane === 'P1' ? P1_COLOR : P2_COLOR
    const cal = cals[lane]
    const ls = st.lanes[lane]

    for (const cue of st.chart) {
      if (ls.settled[cue.id]) continue
      if (st.timeMs < cue.spawnMs || st.timeMs > cue.beatMs + RHYTHM_TUNING.goodMs[st.config.difficulty]) continue
      const t = Math.max(0, Math.min(1, (st.timeMs - cue.spawnMs) / leadMs))
      const pos = toScreen(rect, cueTargetPx(cue, lane, cal))
      const baseR = RHYTHM_TUNING.targetRadiusH * cal.H * rect.scale
      const ringR = baseR * (2.2 - 1.2 * t)

      ctx.save()
      ctx.fillStyle = 'rgba(8, 13, 24, 0.65)'
      ctx.strokeStyle = color
      ctx.shadowColor = color
      ctx.shadowBlur = 12
      ctx.lineWidth = Math.max(5, rect.h * 0.008)
      ctx.beginPath()
      ctx.arc(pos.x, pos.y, baseR, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.strokeStyle = GOLD
      ctx.shadowColor = GOLD
      ctx.shadowBlur = 10
      ctx.globalAlpha = 0.95
      ctx.lineWidth = Math.max(4, rect.h * 0.007)
      ctx.beginPath()
      ctx.arc(pos.x, pos.y, Math.max(baseR * 0.85, ringR), 0, Math.PI * 2)
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.fillStyle = '#ffffff'
      ctx.font = `900 ${Math.max(22, Math.round(rect.h * 0.04))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const glyph = cue.kind === 'punch' ? '✊' : cue.kind === 'kick' ? '👟' : cue.kind === 'clap' ? '👏' : '▼'
      ctx.fillText(glyph, pos.x, pos.y)
      ctx.restore()
    }

    if (ls.lastFeedback && st.timeMs - ls.lastFeedback.atMs < 650) {
      const fx = rect.x + rect.w * (lane === 'P1' ? 0.25 : 0.75)
      ctx.save()
      ctx.fillStyle = ls.lastFeedback.grade === 'perfect' ? GOLD : ls.lastFeedback.grade === 'good' ? '#34d399' : RED
      ctx.font = 'italic 900 24px "Arial Black", sans-serif'
      ctx.textAlign = 'center'
      const suffix = ls.lastFeedback.grade !== 'miss' && ls.lastFeedback.timing !== 'on-time' ? ` (${ls.lastFeedback.timing})` : ''
      ctx.fillText(`${ls.lastFeedback.grade.toUpperCase()}${suffix}`, fx, rect.y + rect.h * 0.2)
      ctx.restore()
    }
  }

  // Bottom 10% shared beat timeline
  const lineY = rect.y + rect.h * 0.93
  const cx = rect.x + rect.w / 2
  const span = rect.w * 0.44
  ctx.save()
  ctx.strokeStyle = 'rgba(248,250,252,0.5)'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(cx - span, lineY)
  ctx.lineTo(cx + span, lineY)
  ctx.stroke()
  // Centre beat pulse diamond
  const beatPhase = (st.timeMs % st.beatMs) / st.beatMs
  const pulse = 1 + 0.35 * Math.max(0, 1 - beatPhase * 3)
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.moveTo(cx, lineY - 10 * pulse)
  ctx.lineTo(cx + 10 * pulse, lineY)
  ctx.lineTo(cx, lineY + 10 * pulse)
  ctx.lineTo(cx - 10 * pulse, lineY)
  ctx.closePath()
  ctx.fill()

  for (const cue of st.chart) {
    const dt = cue.beatMs - st.timeMs
    if (dt < -120 || dt > leadMs * 1.5) continue
    const frac = Math.max(0, dt / (leadMs * 1.5))
    for (const dir of [-1, 1]) {
      const x = cx + dir * frac * span
      ctx.fillStyle = dir < 0 ? P1_COLOR : P2_COLOR
      ctx.beginPath()
      ctx.moveTo(x, lineY - 7)
      ctx.lineTo(x + 7, lineY)
      ctx.lineTo(x, lineY + 7)
      ctx.lineTo(x - 7, lineY)
      ctx.closePath()
      ctx.fill()
    }
  }
  ctx.restore()

  const maxSoFar = Math.max(100, Object.keys(st.lanes.P1.settled).length * 100)
  const p1Pct = Math.round((st.lanes.P1.points / maxSoFar) * 100)
  const p2Pct = Math.round((st.lanes.P2.points / maxSoFar) * 100)
  const sub = st.config.coop
    ? `SHARED ${st.sharedStreak}× (BEST ${st.bestSharedStreak}/8)`
    : `${Math.max(st.lanes.P1.streak, st.lanes.P2.streak)}× COMBO`
  drawTopHud(ctx, rect, GAMES['rhythm-strike'].title, `${p1Pct}%`, `${p2Pct}%`, sub)
}

function drawPuppetVolley(ctx: CanvasRenderingContext2D, rect: ContentRect, st: VolleyState, frame: FrameInput | null) {
  const ct = st.court
  const netBase = toScreen(rect, courtToDisplay(ct, { x: VOLLEY_TUNING.netX, y: 0 }))
  const netTop = toScreen(rect, courtToDisplay(ct, { x: VOLLEY_TUNING.netX, y: VOLLEY_TUNING.netH }))

  // Glowing centre net
  ctx.save()
  ctx.strokeStyle = P1_COLOR
  ctx.shadowColor = P1_COLOR
  ctx.shadowBlur = 14
  ctx.lineWidth = 6
  ctx.beginPath()
  ctx.moveTo(netBase.x, netBase.y)
  ctx.lineTo(netTop.x, netTop.y)
  ctx.stroke()
  ctx.restore()

  // (Tracked joint circles are drawn uniformly by drawTrackedJointCircles in drawGameOverlay)
  void frame

  // Draw all active volleyballs + their dotted physics forecasts
  const balls = st.balls?.length ? st.balls : [st.ball]
  const ballColors = [LIME, '#38bdf8', GOLD, '#f472b6']
  const br = VOLLEY_TUNING.ballRadius * ct.pxPerUnit * rect.scale
  balls.forEach((b, idx) => {
    const bColor = ballColors[idx % ballColors.length]
    if (st.phase === 'rally') {
      const pts = forecastBall(b, st.gravity)
      ctx.save()
      ctx.strokeStyle = bColor
      ctx.lineWidth = 3
      ctx.setLineDash([8, 8])
      ctx.beginPath()
      pts.forEach((p, pIdx) => {
        const sp = toScreen(rect, courtToDisplay(ct, p))
        if (pIdx === 0) ctx.moveTo(sp.x, sp.y)
        else ctx.lineTo(sp.x, sp.y)
      })
      ctx.stroke()
      ctx.setLineDash([])
      ctx.restore()
    }
    const bp = toScreen(rect, courtToDisplay(ct, { x: b.x, y: b.y }))
    ctx.save()
    ctx.fillStyle = bColor
    ctx.strokeStyle = '#ffffff'
    ctx.shadowColor = bColor
    ctx.shadowBlur = 16
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(bp.x, bp.y, br, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  })

  if (st.lastExtraBallAtMs > 0 && st.timeMs - st.lastExtraBallAtMs < 1400) {
    drawCuePill(ctx, rect, rect.x + rect.w / 2, rect.y + rect.h * 0.24, `⚡ +1 BALL! (${balls.length} IN PLAY)`, GOLD)
  }

  const durMs = st.config.timeLimitMs ?? VOLLEY_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))
  const timeStr = `${Math.floor(remS / 60)}:${String(remS % 60).padStart(2, '0')}`
  const sub =
    st.phase === 'feed-warn'
      ? `SERVE TO ${st.receiver} · ${timeStr}`
      : st.phase === 'point-freeze' && st.lastScorer
        ? `POINT ${st.lastScorer}! · ${timeStr}`
        : balls.length > 1
          ? `${balls.length} BALLS IN PLAY · ${timeStr}`
          : `FIRST TO ${VOLLEY_TUNING.winScore} · ${timeStr}`
  drawTopHud(
    ctx,
    rect,
    GAMES['puppet-volley'].title,
    String(st.scores.P1).padStart(2, '0'),
    String(st.scores.P2).padStart(2, '0'),
    sub,
  )
}

function drawFighterAvatar(
  ctx: CanvasRenderingContext2D,
  x: number,
  floorY: number,
  h: number,
  f: FighterState,
  color: string,
  label: string,
  timeMs: number,
) {
  const dir = f.facing
  const isHit = f.move === 'hitstun'
  const isPunch = f.move === 'punch'
  const isKick = f.move === 'kick'
  const isSpecial = f.move === 'special'
  // Lively, readable boxer bounce + footwork stride (never chaotic)
  const phase = timeMs * 0.011 + (dir > 0 ? 0 : 1.7)
  const bounce = isHit ? 0 : Math.abs(Math.sin(phase)) * h * 0.032
  const footShuffle = isHit || f.blocking ? 0 : Math.sin(phase) * h * 0.045
  const crouchDrop = f.pose.crouch * h * 0.14
  const hipY = floorY - h * 0.43 + crouchDrop - bounce
  const shY = hipY - h * 0.29
  const headY = shY - h * 0.14
  const attackLean = isPunch ? dir * h * 0.09 : isSpecial ? dir * h * 0.13 : isKick ? -dir * h * 0.07 : 0
  const hitRecoil = isHit ? -dir * h * 0.13 : 0
  const leanX = Math.max(-h * 0.1, Math.min(h * 0.1, f.pose.lean * h * 0.08)) + attackLean + hitRecoil
  const bodyColor = isHit && Math.floor(timeMs / 55) % 2 === 0 ? '#ff4d6d' : color

  ctx.save()
  // Ground shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
  ctx.beginPath()
  ctx.ellipse(x, floorY + 4, h * 0.26, h * 0.052, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = bodyColor
  ctx.fillStyle = bodyColor
  ctx.lineWidth = Math.max(8, h * 0.068)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.shadowColor = bodyColor
  ctx.shadowBlur = isHit ? 20 : 12

  // Articulated legs (hips -> knees -> feet) for clear boxer stance & high kicks
  const backFootX = x - dir * h * 0.16 - footShuffle * 0.5
  const backFootY = floorY - Math.min(0.22, f.pose.lFootY) * h * 0.28
  const backKneeX = (x + backFootX) / 2 + dir * h * 0.04
  const backKneeY = (hipY + backFootY) / 2 - h * 0.03

  const frontFootX = isKick ? x + dir * h * 0.58 : x + dir * h * 0.17 + footShuffle
  const frontFootY = isKick ? hipY - h * 0.08 : floorY - Math.min(0.25, f.pose.rFootY) * h * 0.32
  const frontKneeX = isKick ? x + dir * h * 0.30 : (x + frontFootX) / 2 + dir * h * 0.07
  const frontKneeY = isKick ? hipY - h * 0.06 : (hipY + frontFootY) / 2 - h * 0.03

  ctx.beginPath()
  ctx.moveTo(x, hipY)
  ctx.lineTo(backKneeX, backKneeY)
  ctx.lineTo(backFootX, backFootY)
  ctx.moveTo(x, hipY)
  ctx.lineTo(frontKneeX, frontKneeY)
  ctx.lineTo(frontFootX, frontFootY)
  ctx.stroke()

  // Kick swoosh arc so high kicks read unmistakably
  if (isKick) {
    ctx.save()
    ctx.strokeStyle = GOLD
    ctx.shadowColor = GOLD
    ctx.shadowBlur = 14
    ctx.lineWidth = Math.max(4, h * 0.03)
    ctx.beginPath()
    ctx.arc(x + dir * h * 0.12, hipY, h * 0.46, dir > 0 ? -0.45 : Math.PI - 0.15, dir > 0 ? 0.25 : Math.PI + 0.45)
    ctx.stroke()
    ctx.restore()
  }

  // Torso
  ctx.beginPath()
  ctx.moveTo(x, hipY)
  ctx.lineTo(x + leanX, shY)
  ctx.stroke()

  // Head + directional visor
  ctx.fillStyle = '#0b1324'
  ctx.lineWidth = Math.max(4, h * 0.035)
  ctx.beginPath()
  ctx.arc(x + leanX, headY, h * 0.11, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = bodyColor
  ctx.fillRect(x + leanX + (dir > 0 ? 0 : -h * 0.095), headY - h * 0.025, h * 0.095, h * 0.05)

  // Two articulated boxing arms with alternating 1-2 jab/cross + readable live hand motion
  const liveL = Math.max(-0.2, Math.min(0.42, f.pose.lHandX * dir))
  const liveR = Math.max(-0.2, Math.min(0.42, f.pose.rHandX * dir))
  const liveLY = Math.max(-0.22, Math.min(0.28, f.pose.lHandY - 0.62))
  const liveRY = Math.max(-0.22, Math.min(0.28, f.pose.rHandY - 0.62))
  const jabBob = isHit ? 0 : Math.sin(phase * 2) * h * 0.025

  const punchL = isPunch && f.punchHand === 'left'
  const punchR = isPunch && f.punchHand === 'right'

  const shX = x + leanX
  const shYOff = shY + h * 0.04

  // Rear / left boxing arm
  const lHandX = f.blocking
    ? shX + dir * h * 0.17
    : isSpecial
      ? shX + dir * h * 0.62
      : punchL
        ? shX + dir * h * 0.60
        : shX + dir * (h * 0.16 + liveL * h * 0.28)
  const lHandY = f.blocking
    ? headY + h * 0.05
    : isSpecial
      ? shY + h * 0.02
      : punchL
        ? shY + h * 0.01 - liveLY * h * 0.18
        : shY + h * 0.08 - liveLY * h * 0.26 + jabBob
  const lElbowX = (shX + lHandX) / 2 - dir * h * 0.04
  const lElbowY = Math.max(shYOff + h * 0.04, (shYOff + lHandY) / 2 + h * 0.08)

  // Lead / right boxing arm
  const rHandX = f.blocking
    ? shX + dir * h * 0.21
    : isSpecial
      ? shX + dir * h * 0.66
      : punchR
        ? shX + dir * h * 0.62
        : shX + dir * (h * 0.24 + liveR * h * 0.30)
  const rHandY = f.blocking
    ? headY + h * 0.08
    : isSpecial
      ? shY + h * 0.08
      : punchR
        ? shY + h * 0.03 - liveRY * h * 0.18
        : shY + h * 0.04 - liveRY * h * 0.26 - jabBob
  const rElbowX = (shX + rHandX) / 2 - dir * h * 0.03
  const rElbowY = Math.max(shYOff + h * 0.03, (shYOff + rHandY) / 2 + h * 0.07)

  ctx.lineWidth = Math.max(6, h * 0.055)
  ctx.beginPath()
  ctx.moveTo(shX, shYOff)
  ctx.lineTo(lElbowX, lElbowY)
  ctx.lineTo(lHandX, lHandY)
  ctx.moveTo(shX, shYOff)
  ctx.lineTo(rElbowX, rElbowY)
  ctx.lineTo(rHandX, rHandY)
  ctx.stroke()

  // Boxing gloves on BOTH hands (active punching glove glows bigger & brighter)
  const drawGlove = (gx: number, gy: number, active: boolean) => {
    ctx.save()
    ctx.fillStyle = isSpecial ? GOLD : active ? '#ffffff' : bodyColor
    ctx.strokeStyle = active ? GOLD : '#ffffff'
    ctx.lineWidth = active ? 3 : 2
    ctx.beginPath()
    ctx.arc(gx, gy, h * (isSpecial ? 0.082 : active ? 0.068 : 0.048), 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }
  drawGlove(lHandX, lHandY, punchL || isSpecial)
  drawGlove(rHandX, rHandY, punchR || isSpecial)

  // Clean punch motion lines when jabbing/crossing
  if (isPunch) {
    const px = punchL ? lHandX : rHandX
    const py = punchL ? lHandY : rHandY
    ctx.save()
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(px - dir * h * 0.24, py - h * 0.04)
    ctx.lineTo(px - dir * h * 0.08, py - h * 0.04)
    ctx.moveTo(px - dir * h * 0.28, py + h * 0.04)
    ctx.lineTo(px - dir * h * 0.10, py + h * 0.04)
    ctx.stroke()
    ctx.restore()
  }

  // Special shockwave arc
  if (isSpecial) {
    ctx.strokeStyle = GOLD
    ctx.lineWidth = 6
    ctx.beginPath()
    ctx.arc(rHandX + dir * 18, rHandY, h * 0.22, dir > 0 ? -0.9 : Math.PI - 0.9, dir > 0 ? 0.9 : Math.PI + 0.9)
    ctx.stroke()
  }

  // Block shield dome
  if (f.blocking) {
    ctx.strokeStyle = color
    ctx.fillStyle = `${color}28`
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(shX + dir * h * 0.16, shY + h * 0.08, h * 0.28, dir > 0 ? -1.2 : Math.PI - 1.2, dir > 0 ? 1.2 : Math.PI + 1.2)
    ctx.stroke()
    ctx.fill()
  }

  // Hitstun dizzy burst above head
  if (isHit) {
    ctx.shadowBlur = 0
    ctx.font = `${Math.round(h * 0.11)}px "Apple Color Emoji", "Segoe UI Emoji", sans-serif`
    ctx.textAlign = 'center'
    ctx.fillText('💥', shX - dir * h * 0.04, headY - h * 0.15)
  }

  // Label above head
  ctx.shadowBlur = 0
  ctx.fillStyle = '#ffffff'
  ctx.font = '900 15px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(label, shX, headY - h * (isHit ? 0.26 : 0.18))
  ctx.restore()
}

function drawAvatarBrawl(ctx: CanvasRenderingContext2D, rect: ContentRect, st: BrawlState) {
  const durMs = st.config.timeLimitMs ?? BRAWL_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))
  const floorY = rect.y + rect.h * 0.86
  const figH = Math.min(rect.h * 0.44, 260)
  const xToScreen = (ax: number) => rect.x + ((ax - 0.5) / 15) * rect.w

  // Semi-transparent arena floor mat over the live camera feed
  ctx.save()
  ctx.fillStyle = 'rgba(8, 13, 24, 0.55)'
  ctx.fillRect(rect.x + rect.w * 0.04, floorY, rect.w * 0.92, rect.h * 0.06)
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(rect.x + rect.w * 0.04, floorY)
  ctx.lineTo(rect.x + rect.w * 0.96, floorY)
  ctx.stroke()
  ctx.restore()

  // Draw the two body-driven fighter avatars
  drawFighterAvatar(ctx, xToScreen(st.fighters.P1.x), floorY, figH, st.fighters.P1, P1_COLOR, 'P1', st.timeMs)
  drawFighterAvatar(ctx, xToScreen(st.fighters.P2.x), floorY, figH, st.fighters.P2, P2_COLOR, 'P2', st.timeMs)

  // Punchy comic hit spark burst between fighters
  if (st.lastSpark && st.timeMs - st.lastSpark.atMs < 320) {
    const sparkProg = (st.timeMs - st.lastSpark.atMs) / 320
    const sx = xToScreen(st.lastSpark.x)
    const sy = floorY - figH * 0.62
    const r = (24 + sparkProg * 42) * rect.scale
    ctx.save()
    ctx.globalAlpha = Math.max(0, 1 - sparkProg)
    ctx.strokeStyle = st.lastSpark.blocked ? '#38bdf8' : GOLD
    ctx.lineWidth = Math.max(3, (1 - sparkProg) * 8 * rect.scale)
    ctx.beginPath()
    ctx.arc(sx, sy, r, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = st.lastSpark.blocked ? '#38bdf8' : GOLD
    ctx.font = `italic 900 ${Math.max(22, Math.round(rect.h * 0.042))}px "Arial Black", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(st.lastSpark.blocked ? '🛡️ BLOCK!' : '💥 POW!', sx, sy - sparkProg * 22)
    ctx.restore()
  }

  // Health & super bars right under top HUD
  const barW = rect.w * 0.34
  const barY = rect.y + Math.max(60, rect.h * 0.125)
  ctx.save()
  // P1 HP
  ctx.fillStyle = 'rgba(15,23,42,0.88)'
  ctx.fillRect(rect.x + 18, barY, barW, 18)
  ctx.fillStyle = P1_COLOR
  ctx.fillRect(rect.x + 18, barY, barW * (st.fighters.P1.hp / BRAWL_TUNING.maxHp), 18)
  ctx.fillStyle = GOLD
  ctx.fillRect(rect.x + 18, barY + 21, barW * (st.fighters.P1.meter / 100), 6)

  // P2 HP
  const p2X = rect.x + rect.w - 18 - barW
  const p2Fill = barW * (st.fighters.P2.hp / BRAWL_TUNING.maxHp)
  ctx.fillStyle = 'rgba(15,23,42,0.88)'
  ctx.fillRect(p2X, barY, barW, 18)
  ctx.fillStyle = P2_COLOR
  ctx.fillRect(p2X + (barW - p2Fill), barY, p2Fill, 18)
  const p2M = barW * (st.fighters.P2.meter / 100)
  ctx.fillStyle = GOLD
  ctx.fillRect(p2X + (barW - p2M), barY + 21, p2M, 6)
  ctx.restore()

  drawTopHud(
    ctx,
    rect,
    GAMES['avatar-brawl'].title,
    `${st.fighters.P1.hp} HP`,
    `${st.fighters.P2.hp} HP`,
    `0:${String(remS).padStart(2, '0')}`,
  )
}

function drawLavaCircle(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  st: LavaState,
  frame: FrameInput | null,
  cals: Record<Lane, Calibration>,
) {
  drawCentreDivider(ctx, rect)
  const erupting = st.phase === 'erupt' || st.phase === 'feedback'
  const showCircle = st.phase !== 'wait'

  for (const lane of activeLanes()) {
    const ls = st.lanes[lane]
    const cal = cals[lane]
    const lx0 = activeSoloHud?.pureSolo ? rect.x + 8 : lane === 'P1' ? rect.x + 8 : rect.x + rect.w / 2 + 8
    const lx1 = activeSoloHud?.pureSolo ? rect.x + rect.w - 8 : lane === 'P1' ? rect.x + rect.w / 2 - 8 : rect.x + rect.w - 8
    const laneW = lx1 - lx0
    const zoneW = laneW / 3
    const floorScreenY = toScreen(rect, fromLocal(cal, 0, 0)).y
    const zoneBandH = Math.max(44, rect.h * 0.11)
    const zoneTopY = Math.min(rect.y + rect.h - zoneBandH - 6, floorScreenY - zoneBandH * 0.55)
    const centre = { x: lx0 + zoneW * (ls.circleZone + 0.5), y: zoneTopY + zoneBandH * 0.55 }
    const rx = zoneW * 0.5
    const ry = Math.max(26, rx * 0.36)
    const scorchAge = ls.scorched && st.phase === 'feedback' ? st.timeMs - st.phaseStartMs : -1
    const shakeX = scorchAge >= 0 && scorchAge < 200 ? Math.sin(scorchAge * 0.14) * (1 - scorchAge / 200) * 10 * rect.scale : 0

    ctx.save()
    if (shakeX !== 0) ctx.translate(shakeX, 0)

    if (showCircle) {
      ctx.save()
      const grad = ctx.createRadialGradient(centre.x, centre.y, rx * 0.1, centre.x, centre.y, rx)
      if (erupting) {
        grad.addColorStop(0, 'rgba(255, 220, 60, 0.85)')
        grad.addColorStop(0.55, 'rgba(255, 80, 20, 0.72)')
        grad.addColorStop(1, 'rgba(220, 20, 20, 0.35)')
      } else {
        grad.addColorStop(0, 'rgba(255, 160, 40, 0.45)')
        grad.addColorStop(1, 'rgba(255, 60, 20, 0.15)')
      }
      ctx.fillStyle = grad
      ctx.strokeStyle = erupting ? '#ff3322' : GOLD
      ctx.shadowColor = erupting ? '#ff4411' : GOLD
      ctx.shadowBlur = erupting ? 26 : 16
      ctx.lineWidth = Math.max(erupting ? 8 : 5, rect.h * (erupting ? 0.013 : 0.009))
      ctx.beginPath()
      ctx.ellipse(centre.x, centre.y, rx, ry, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      // High-contrast callout pill above the circle
      const lx = activeSoloHud?.pureSolo ? rect.x + rect.w * 0.5 : rect.x + rect.w * (lane === 'P1' ? 0.25 : 0.75)
      const ly = rect.y + rect.h * 0.25
      if (ls.escapedAtMs !== null) {
        const wonRound = st.roundWinner === lane || st.roundWinner === 'both'
        drawCuePill(ctx, rect, lx, ly, wonRound ? '+1 FIRST OUT!' : 'SAFE!', wonRound ? '#34d399' : '#94a3b8')
      } else if (ls.scorched) {
        const bp = liveBodyScreenPos(rect, frame, lane, centre.x, Math.min(centre.y - 40 * rect.scale, rect.y + rect.h * 0.58), lx0 + 44, lx1 - 44)
        if (scorchAge >= 0 && scorchAge < 850) {
          drawHitImpactFx(ctx, rect, {
            laneLeftX: lx0,
            laneRightX: lx1,
            hitX: bp.x,
            hitY: bp.y,
            hitAgeMs: scorchAge,
            durationMs: 850,
            pillText: '🔥 SCORCHED!',
            sparks: ['🔥', '💥', '⭐', '🔥', '💨'],
          })
        } else {
          drawCuePill(ctx, rect, lx, ly, '🔥 SCORCHED!', RED)
        }
      } else {
        drawCuePill(ctx, rect, lx, ly, erupting ? '🔥 JUMP OUTSIDE!' : '⚠ LAVA FORMING!', erupting ? RED : GOLD)
      }
      ctx.restore()
    }
    ctx.restore()
  }

  const sub =
    st.phase === 'wait'
      ? `ROUND ${st.round + 1} — GET READY`
      : st.phase === 'warn'
        ? 'JUMP OUTSIDE!'
        : st.phase === 'erupt'
          ? '🔥 LAVA ACTIVE!'
          : st.roundWinner === 'both'
            ? 'TIE! +1 EACH'
            : st.roundWinner && st.roundWinner !== 'none'
              ? `${st.roundWinner} FIRST OUT! +1`
              : 'NO ESCAPE!'

  drawTopHud(
    ctx,
    rect,
    GAMES['lava-circle'].title,
    `${st.lanes.P1.score} / ${LAVA_TUNING.winScore}`,
    `${st.lanes.P2.score} / ${LAVA_TUNING.winScore}`,
    sub,
  )
}

function drawPunchLines(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  st: PunchState,
  frame: FrameInput | null,
  cals: Record<Lane, Calibration>,
) {
  drawCentreDivider(ctx, rect)
  const durMs = st.config.timeLimitMs ?? PUNCH_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))
  const mm = Math.floor(remS / 60)
  const ss = String(remS % 60).padStart(2, '0')

  for (const lane of activeLanes()) {
    const ls = st.lanes[lane]
    const cal = cals[lane]
    const laneLeftX = activeSoloHud?.pureSolo ? rect.x + 8 : lane === 'P1' ? rect.x + 8 : rect.x + rect.w / 2 + 8
    const laneRightX = activeSoloHud?.pureSolo ? rect.x + rect.w - 8 : lane === 'P1' ? rect.x + rect.w / 2 - 8 : rect.x + rect.w - 8
    const laneMidX = (laneLeftX + laneRightX) / 2

    const hitAge = st.timeMs - ls.lastHitMs
    const isHitFlash = hitAge >= 0 && hitAge < 700
    // Brief micro-shake on the struck lane for the first 180 ms
    const shakeX = isHitFlash && hitAge < 180 ? Math.sin(hitAge * 0.14) * (1 - hitAge / 180) * 10 * rect.scale : 0

    ctx.save()
    if (shakeX !== 0) ctx.translate(shakeX, 0)

    if (ls.active) {
      const line = ls.active
      const y = toScreen(rect, fromLocal(cal, 0, line.v)).y
      const fullSpan = line.kind === 'crouch' || line.kind === 'jump'
      const startX = line.side === 'left' ? laneLeftX : laneRightX
      const endTargetX = fullSpan
        ? line.side === 'left'
          ? laneRightX
          : laneLeftX
        : startX + (laneMidX - startX) * PUNCH_TUNING.dodgeReach
      const tipX = startX + (endTargetX - startX) * line.stretch

      ctx.save()
      if (line.stretch === 0) {
        // Bold pulsing heads-up punch corridor + thick dashed line + glowing fist entry + pill
        const pulse = 0.55 + 0.45 * Math.sin(st.timeMs * 0.02)
        const bandH = Math.max(30, rect.h * 0.058)
        const bx = Math.min(startX, endTargetX)
        const bw = Math.abs(endTargetX - startX)
        ctx.fillStyle = `rgba(255, 51, 85, ${(0.24 + 0.16 * pulse).toFixed(2)})`
        ctx.fillRect(bx, y - bandH / 2, bw, bandH)

        ctx.strokeStyle = GOLD
        ctx.shadowColor = RED
        ctx.shadowBlur = 16
        ctx.setLineDash([Math.max(18, rect.w * 0.018), Math.max(10, rect.w * 0.01)])
        ctx.lineWidth = Math.max(8, rect.h * 0.012)
        ctx.beginPath()
        ctx.moveTo(startX, y)
        ctx.lineTo(endTargetX, y)
        ctx.stroke()
        ctx.setLineDash([])

        const fistR = Math.max(18, rect.h * 0.03)
        ctx.fillStyle = GOLD
        ctx.beginPath()
        ctx.arc(startX + (line.side === 'left' ? fistR : -fistR), y, fistR, 0, Math.PI * 2)
        ctx.fill()
        ctx.shadowBlur = 0
        ctx.fillStyle = '#080d18'
        ctx.font = `900 ${Math.round(fistR * 1.1)}px system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('✊', startX + (line.side === 'left' ? fistR : -fistR), y)

        const lbl =
          line.kind === 'crouch'
            ? '▼ CROUCH!'
            : line.kind === 'jump'
              ? '▲ JUMP!'
              : line.side === 'left'
                ? '▶ DODGE RIGHT!'
                : '◀ DODGE LEFT!'
        drawCuePill(ctx, rect, (startX + endTargetX) / 2, y - bandH * 1.1, lbl, GOLD)
      } else {
        // Active stretching punch beam + glowing fist tip (dims while harmlessly retracting)
        const isRetracting = st.timeMs >= line.retractStartMs
        if (isRetracting && !line.hitApplied) ctx.globalAlpha = 0.42
        ctx.strokeStyle = line.hitApplied ? '#ff264a' : RED
        ctx.shadowColor = line.hitApplied ? GOLD : RED
        ctx.shadowBlur = isRetracting && !line.hitApplied ? 4 : line.hitApplied ? 26 : 18
        ctx.lineWidth = Math.max(12, (line.hitApplied ? 24 : 18) * rect.scale)
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(startX, y)
        ctx.lineTo(tipX, y)
        ctx.stroke()

        ctx.strokeStyle = line.hitApplied ? GOLD : '#ffffff'
        ctx.lineWidth = line.hitApplied ? 6 : 4
        ctx.beginPath()
        ctx.moveTo(startX, y)
        ctx.lineTo(tipX, y)
        ctx.stroke()

        const fistR = Math.max(16, (line.hitApplied ? 28 : 22) * rect.scale)
        ctx.fillStyle = line.hitApplied ? '#ffffff' : GOLD
        ctx.shadowColor = line.hitApplied ? RED : GOLD
        ctx.shadowBlur = 18
        ctx.beginPath()
        ctx.arc(tipX, y, fistR, 0, Math.PI * 2)
        ctx.fill()
        ctx.shadowBlur = 0
        ctx.font = `${Math.round(fistR * 1.15)}px "Apple Color Emoji", "Segoe UI Emoji", system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(line.hitApplied ? '💥' : '🥊', tipX, y)
      }
      ctx.restore()
    }

    // Unified comic POW impact burst + shockwave ring + flying stars + bold HIT pill right where the player got punched
    if (isHitFlash) {
      const bp = liveBodyScreenPos(rect, frame, lane, laneMidX, toScreen(rect, fromLocal(cal, 0, ls.lastHitV)).y, laneLeftX + 44, laneRightX - 44)
      const hitY = toScreen(rect, fromLocal(cal, 0, ls.lastHitV)).y
      drawHitImpactFx(ctx, rect, {
        laneLeftX,
        laneRightX,
        hitX: bp.x,
        hitY,
        hitAgeMs: hitAge,
        dir: ls.lastHitSide === 'left' ? 1 : -1,
        pillText: '💥 POW! HIT!',
      })
    }

    ctx.restore()
  }

  drawTopHud(
    ctx,
    rect,
    GAMES['punch-lines'].title,
    `HITS: ${st.lanes.P1.punchesTaken}`,
    `HITS: ${st.lanes.P2.punchesTaken}`,
    `${mm}:${ss} · LEAST HITS WINS`,
  )
}

function drawBugSmash(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  st: BugState,
  _frame: FrameInput | null,
  cals: Record<Lane, Calibration>,
) {
  drawCentreDivider(ctx, rect)
  const durMs = st.config.timeLimitMs ?? BUG_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))

  for (const lane of activeLanes()) {
    const ls = st.lanes[lane]
    const cal = cals[lane]
    const lx0 = activeSoloHud?.pureSolo ? rect.x + 8 : lane === 'P1' ? rect.x + 8 : rect.x + rect.w / 2 + 8
    const lx1 = activeSoloHud?.pureSolo ? rect.x + rect.w - 8 : lane === 'P1' ? rect.x + rect.w / 2 - 8 : rect.x + rect.w - 8
    const trapHit = ls.lastPopup && ls.lastPopup.text.startsWith('-') ? st.timeMs - ls.lastPopup.atMs : -1
    const shakeX = trapHit >= 0 && trapHit < 180 ? Math.sin(trapHit * 0.14) * (1 - trapHit / 180) * 10 * rect.scale : 0

    ctx.save()
    if (shakeX !== 0) ctx.translate(shakeX, 0)
    for (const c of ls.critters) {
      const p = toScreen(rect, fromLocal(cal, c.u, c.v))
      const r = BUG_TUNING.hitRadiusH * cal.H * rect.scale * 0.72
      ctx.save()
      if (c.kind === 'butterfly') {
        // Pulsing red hazard trap ring + magenta butterfly so traps stand out clearly
        const pulse = 0.75 + 0.25 * Math.sin(st.timeMs * 0.015)
        ctx.strokeStyle = RED
        ctx.shadowColor = RED
        ctx.shadowBlur = 14
        ctx.setLineDash([8, 5])
        ctx.lineWidth = Math.max(4, Math.round(rect.h * 0.006))
        ctx.beginPath()
        ctx.arc(p.x, p.y, r * (1.15 + 0.08 * pulse), 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.shadowBlur = 0
        ctx.fillStyle = '#f472b6'
        ctx.beginPath()
        ctx.ellipse(p.x - r * 0.45, p.y, r * 0.55, r * 0.7, -0.3, 0, Math.PI * 2)
        ctx.ellipse(p.x + r * 0.45, p.y, r * 0.55, r * 0.7, 0.3, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.font = `900 ${Math.max(20, Math.round(r * 0.9))}px system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('🦋', p.x, p.y)
      } else {
        const isGold = c.kind === 'gold-bug'
        ctx.fillStyle = isGold ? 'rgba(255, 216, 77, 0.3)' : 'rgba(52, 211, 153, 0.28)'
        ctx.strokeStyle = isGold ? GOLD : '#34d399'
        ctx.lineWidth = 4
        ctx.shadowColor = isGold ? GOLD : '#34d399'
        ctx.shadowBlur = 12
        ctx.beginPath()
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
        ctx.shadowBlur = 0
        ctx.font = '900 22px system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(isGold ? '🪲' : '🐛', p.x, p.y)
      }
      ctx.restore()
    }

    if (ls.lastPopup && st.timeMs - ls.lastPopup.atMs < 700) {
      const pp = toScreen(rect, fromLocal(cal, ls.lastPopup.u, ls.lastPopup.v))
      if (ls.lastPopup.text.startsWith('-')) {
        drawHitImpactFx(ctx, rect, {
          laneLeftX: lx0,
          laneRightX: lx1,
          hitX: Math.max(lx0 + 44, Math.min(lx1 - 44, pp.x)),
          hitY: pp.y,
          hitAgeMs: st.timeMs - ls.lastPopup.atMs,
          pillText: `💥 TRAP! ${ls.lastPopup.text}`,
          sparks: ['💥', '🦋', '⚡', '💫', '⭐'],
        })
      } else {
        ctx.save()
        ctx.fillStyle = ls.lastPopup.color
        ctx.font = 'italic 900 24px "Arial Black", sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText(ls.lastPopup.text, pp.x, pp.y - 18)
        ctx.restore()
      }
    }
    ctx.restore()
  }

  if (st.wave > 0 && st.timeMs - st.waveStartMs < 1500) {
    drawCuePill(
      ctx,
      rect,
      rect.x + rect.w / 2,
      rect.y + rect.h * 0.24,
      `🐛 WAVE ${st.wave} SWARM! AVOID 🦋 TRAPS!`,
      GOLD,
    )
  }

  drawTopHud(
    ctx,
    rect,
    GAMES['bug-smash'].title,
    `${st.lanes.P1.score}`,
    `${st.lanes.P2.score}`,
    `${st.wave > 0 ? `WAVE ${st.wave} · ` : ''}0:${String(remS).padStart(2, '0')}`,
  )
}

function drawSkyJuggle(ctx: CanvasRenderingContext2D, rect: ContentRect, st: JuggleState, cals: Record<Lane, Calibration>) {
  drawCentreDivider(ctx, rect)
  const durMs = st.config.timeLimitMs ?? JUGGLE_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))

  for (const lane of activeLanes()) {
    const ls = st.lanes[lane]
    const cal = cals[lane]
    for (const b of ls.balls) {
      const p = toScreen(rect, fromLocal(cal, b.u, b.v))
      const tier = JUGGLE_TUNING.tiers[b.tier]
      const r = Math.max(14, JUGGLE_TUNING.ballRadiusH * cal.H * rect.scale * tier.sizeScale)
      const rx = r * 0.98
      const ry = r * 1.22
      // Gentle tilt into horizontal drift + springy squash-and-stretch right after a tap
      const tilt = Math.max(-0.32, Math.min(0.32, b.vu * 0.8 + Math.sin(st.timeMs * 0.004 + b.wobblePhase) * 0.06))
      const tapAge = st.timeMs - b.lastTapMs
      const squash = tapAge >= 0 && tapAge < 240 ? Math.sin((tapAge / 240) * Math.PI) * 0.16 : 0
      const sx = 1 + squash
      const sy = 1 - squash * 0.8

      ctx.save()
      ctx.translate(p.x, p.y)
      ctx.rotate(tilt)

      // Wavy dangling balloon string
      const sway = Math.sin(st.timeMs * 0.006 + b.wobblePhase) * r * 0.24
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)'
      ctx.lineWidth = Math.max(2, r * 0.08)
      ctx.beginPath()
      ctx.moveTo(0, ry * sy + r * 0.16)
      ctx.bezierCurveTo(
        sway,
        ry * sy + r * 0.72,
        -sway * 0.8,
        ry * sy + r * 1.22,
        sway * 0.5,
        ry * sy + r * 1.72,
      )
      ctx.stroke()

      // Balloon knot triangle at the bottom
      ctx.fillStyle = tier.color
      ctx.beginPath()
      ctx.moveTo(0, ry * sy - 2)
      ctx.lineTo(-r * 0.16, ry * sy + r * 0.2)
      ctx.lineTo(r * 0.16, ry * sy + r * 0.2)
      ctx.closePath()
      ctx.fill()

      // Glossy oval party balloon body
      ctx.scale(sx, sy)
      const grad = ctx.createRadialGradient(-rx * 0.32, -ry * 0.34, rx * 0.12, 0, 0, ry * 1.05)
      grad.addColorStop(0, '#ffffff')
      grad.addColorStop(0.24, tier.color)
      grad.addColorStop(1, tier.color)
      ctx.fillStyle = grad
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
      ctx.shadowColor = tier.color
      ctx.shadowBlur = 16
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      // Crisp curved specular highlight
      ctx.shadowBlur = 0
      ctx.fillStyle = 'rgba(255, 255, 255, 0.58)'
      ctx.beginPath()
      ctx.ellipse(-rx * 0.34, -ry * 0.36, rx * 0.18, ry * 0.32, -0.45, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }

  drawTopHud(
    ctx,
    rect,
    GAMES['sky-juggle'].title,
    `🎈 ${st.lanes.P1.balls.length}`,
    `🎈 ${st.lanes.P2.balls.length}`,
    `0:${String(remS).padStart(2, '0')}`,
  )
}

function drawPoseMemory(ctx: CanvasRenderingContext2D, rect: ContentRect, st: MemoryState, cals: Record<Lane, Calibration>) {
  drawCentreDivider(ctx, rect)
  const memMs = MEMORY_TUNING.memorizeMs[st.config.difficulty]
  const remS =
    st.phase === 'memorize'
      ? Math.max(1, Math.ceil((memMs - (st.timeMs - st.phaseStartMs)) / 1000))
      : st.phase === 'recall'
        ? Math.max(1, Math.ceil((MEMORY_TUNING.recallMs - (st.timeMs - st.phaseStartMs)) / 1000))
        : 0

  if (st.phase === 'memorize') {
    // Full-scale 2×3 Pose Card below the top HUD (scales proportionally on HiDPI/Retina)
    const hudH = Math.max(54, rect.h * 0.11)
    const subH = Math.max(28, hudH * 0.44)
    const y0 = rect.y + hudH + subH + rect.h * 0.015
    const cw = rect.w * 0.92
    const ch = Math.max(220, rect.y + rect.h - y0 - rect.h * 0.03)
    const x0 = rect.x + (rect.w - cw) / 2
    const pad = Math.max(12, Math.round(cw * 0.016))
    const gap = Math.max(10, Math.round(cw * 0.013))
    const headerH = Math.max(38, Math.round(ch * 0.105))
    const radius = Math.max(16, Math.round(cw * 0.016))

    ctx.save()
    ctx.fillStyle = 'rgba(8, 13, 24, 0.94)'
    ctx.strokeStyle = P1_COLOR
    ctx.lineWidth = Math.max(4, Math.round(rect.h * 0.005))
    ctx.beginPath()
    ctx.roundRect(x0, y0, cw, ch, radius)
    ctx.fill()
    ctx.stroke()

    const cellW = (cw - pad * 2 - gap * 2) / 3
    const cellH = (ch - headerH - pad * 2 - gap) / 2
    const labelH = Math.max(28, Math.round(cellH * 0.18))
    const limbW = Math.max(5, Math.round(cellH * 0.04))
    const headR = Math.max(8, Math.round(cellH * 0.065))
    const cellRadius = Math.max(12, Math.round(cellW * 0.045))

    st.card.forEach((pose, idx) => {
      const col = idx % 3
      const row = Math.floor(idx / 3)
      const cx = x0 + pad + col * (cellW + gap)
      const cy = y0 + headerH + pad + row * (cellH + gap)
      ctx.fillStyle = '#111c33'
      ctx.strokeStyle = 'rgba(148,163,184,0.42)'
      ctx.lineWidth = Math.max(2, Math.round(rect.h * 0.0025))
      ctx.beginPath()
      ctx.roundRect(cx, cy, cellW, cellH, cellRadius)
      ctx.fill()
      ctx.stroke()

      // Draw large, clear standardized silhouette inside each Pose Memory card cell
      const hip = { x: cx + cellW / 2, y: cy + (cellH - labelH) * 0.56 }
      const cardDims = standardDimsForHeight((cellH - labelH) * 0.78)
      const skel = buildSkeleton(pose.desc, cardDims, hip)
      ctx.strokeStyle = P1_COLOR
      ctx.lineWidth = limbW
      ctx.lineCap = 'round'
      for (const [a, b] of BONES) {
        ctx.beginPath()
        ctx.moveTo(skel[a].x, skel[a].y)
        ctx.lineTo(skel[b].x, skel[b].y)
        ctx.stroke()
      }
      // Head circle for instant silhouette readability
      ctx.fillStyle = P1_COLOR
      ctx.beginPath()
      ctx.arc(skel.nose.x, skel.nose.y, headR, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = '#ffffff'
      ctx.font = `800 ${Math.max(16, Math.round(labelH * 0.56))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(`${idx + 1}. ${pose.name}`, cx + cellW / 2, cy + cellH - labelH * 0.5)
    })

    ctx.fillStyle = GOLD
    ctx.font = `italic 900 ${Math.max(22, Math.round(headerH * 0.54))}px "Arial Black", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(`ROUND ${st.round + 1}/3 · MEMORIZE THESE 6 POSES (${remS}s)`, x0 + cw / 2, y0 + headerH * 0.56)
    ctx.restore()
  } else {
    // Recall / Feedback: show each player's 6-slot progress strip at the bottom of their lane
    const slotW = Math.max(38, Math.round(rect.w * 0.036))
    const slotGap = Math.max(6, Math.round(slotW * 0.18))
    const totalW = 6 * slotW + 5 * slotGap
    for (const lane of activeLanes()) {
      const ls = st.lanes[lane]
      const lx = activeSoloHud?.pureSolo ? rect.x + rect.w * 0.5 : rect.x + rect.w * (lane === 'P1' ? 0.25 : 0.75)
      const by = rect.y + rect.h * 0.85
      ctx.save()
      for (let i = 0; i < 6; i++) {
        const sx = lx - totalW / 2 + i * (slotW + slotGap)
        ctx.fillStyle = ls.matched[i] ? '#10b981' : 'rgba(15,23,42,0.85)'
        ctx.strokeStyle = ls.matched[i] ? '#34d399' : lane === 'P1' ? P1_COLOR : P2_COLOR
        ctx.lineWidth = Math.max(2, Math.round(slotW * 0.06))
        ctx.beginPath()
        ctx.roundRect(sx, by, slotW, slotW, Math.round(slotW * 0.22))
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = '#ffffff'
        ctx.font = `900 ${Math.round(slotW * 0.48)}px system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(ls.matched[i] ? '✓' : '?', sx + slotW / 2, by + slotW / 2)
      }
      if (ls.lastMatchedName && st.timeMs - ls.lastMatchedAtMs < 1100) {
        ctx.fillStyle = '#34d399'
        ctx.font = `italic 900 ${Math.max(22, Math.round(rect.h * 0.036))}px "Arial Black", sans-serif`
        ctx.textAlign = 'center'
        ctx.fillText(`✓ ${ls.lastMatchedName.toUpperCase()} +100`, lx, by - Math.round(slotW * 0.55))
      }
      ctx.restore()
    }
  }

  drawTopHud(
    ctx,
    rect,
    GAMES['pose-memory'].title,
    `${st.lanes.P1.recalledTotal} / 18`,
    `${st.lanes.P2.recalledTotal} / 18`,
    st.phase === 'memorize' ? `MEMORIZE ${remS}s` : st.phase === 'recall' ? `RECALL ${remS}s` : `ROUND ${st.round + 1} DONE`,
  )
}

function drawJumpTug(ctx: CanvasRenderingContext2D, rect: ContentRect, st: TugState) {
  drawCentreDivider(ctx, rect)
  const durMs = st.config.timeLimitMs ?? TUG_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))

  // Tug-of-War Rope Meter tucked cleanly below the top HUD (visual score meter, NOT a touch target!)
  const hudH = Math.max(54, rect.h * 0.11)
  const ropeY = rect.y + hudH + Math.max(46, rect.h * 0.095)
  const x0 = rect.x + rect.w * 0.08
  const x1 = rect.x + rect.w * 0.92
  const trackH = Math.max(18, Math.round(rect.h * 0.032))
  const frac = (st.flag + 100) / 200
  const flagX = x0 + (x1 - x0) * frac
  const midX = (x0 + x1) / 2

  ctx.save()
  // Dark scoreboard track backing so it clearly reads as a tug-of-war meter
  ctx.fillStyle = 'rgba(8, 13, 24, 0.85)'
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(x0 - 10, ropeY - trackH / 2, x1 - x0 + 20, trackH, trackH / 2)
  ctx.fill()
  ctx.stroke()

  // P1 & P2 rope halves
  ctx.strokeStyle = P1_COLOR
  ctx.lineWidth = Math.max(8, Math.round(trackH * 0.45))
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x0, ropeY)
  ctx.lineTo(flagX, ropeY)
  ctx.stroke()

  ctx.strokeStyle = P2_COLOR
  ctx.beginPath()
  ctx.moveTo(flagX, ropeY)
  ctx.lineTo(x1, ropeY)
  ctx.stroke()

  // Centre marker tick
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(midX, ropeY - trackH * 0.85)
  ctx.lineTo(midX, ropeY + trackH * 0.85)
  ctx.stroke()

  // Moving golden flag pennant
  const flagR = Math.max(16, Math.round(trackH * 0.95))
  ctx.fillStyle = GOLD
  ctx.shadowColor = GOLD
  ctx.shadowBlur = 18
  ctx.beginPath()
  ctx.moveTo(flagX, ropeY - flagR)
  ctx.lineTo(flagX + flagR * 1.4, ropeY)
  ctx.lineTo(flagX, ropeY + flagR)
  ctx.lineTo(flagX - flagR * 0.55, ropeY)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  // High-contrast callout pill clarifying "jump in place" (not touching the bar!)
  const bannerText =
    st.flag > 5
      ? 'P1 PUSHING INTO P2 FIELD ▶'
      : st.flag < -5
        ? '◀ P2 PUSHING INTO P1 FIELD'
        : st.config.lowImpact
          ? 'PUMP ARMS TO PUSH THE FLAG!'
          : 'JUMP IN PLACE TO PUSH THE FLAG!'
  drawCuePill(ctx, rect, midX, ropeY + Math.max(40, rect.h * 0.068), bannerText, GOLD)

  // Per-player jump pulse badge near floor so players feel every hop register
  for (const lane of LANES) {
    const ls = st.lanes[lane]
    const lx = rect.x + rect.w * (lane === 'P1' ? 0.25 : 0.75)
    const justJumped = st.timeMs - ls.lastJumpMs < 320
    const accent = lane === 'P1' ? P1_COLOR : P2_COLOR
    const label = justJumped
      ? `▲ JUMP! (${ls.jumps})`
      : st.config.lowImpact
        ? '▲ PUMP ARMS'
        : '▲ JUMP IN PLACE'
    drawCuePill(ctx, rect, lx, rect.y + rect.h * 0.88, label, justJumped ? GOLD : accent)
  }

  drawTopHud(
    ctx,
    rect,
    GAMES['jump-tug'].title,
    `${st.lanes.P1.jumps} JUMPS`,
    `${st.lanes.P2.jumps} JUMPS`,
    `0:${String(remS).padStart(2, '0')}`,
  )
}

/**
 * Celebratory winner glow & banner drawn right on the live arena canvas
 * while confetti and rising positive emojis celebrate the winner before the Result card appears.
 */
export function drawArenaWinnerBanner(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  target: 'left' | 'right' | 'both',
  text: string,
  accent: string,
) {
  ctx.save()
  const gx = target === 'left' ? rect.x : target === 'right' ? rect.x + rect.w * 0.5 : rect.x
  const gw = target === 'both' ? rect.w : rect.w * 0.5
  const cx = gx + gw / 2
  const grad = ctx.createRadialGradient(cx, rect.y + rect.h * 0.48, 20, cx, rect.y + rect.h * 0.48, gw * 0.72)
  grad.addColorStop(0, `${accent}30`)
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = grad
  ctx.fillRect(gx, rect.y, gw, rect.h)
  ctx.restore()

  drawCuePill(ctx, rect, cx, rect.y + rect.h * 0.24, text, accent, 'rgba(8, 13, 24, 0.94)')
}

/**
 * Pseudo-3D Cyber Hoverboard renderer:
 * Synthwave sky highway + speed rings + golden jump ramps + neon hoverboard surfer.
 */
function drawDepthRush(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  st: DepthRushState,
) {
  const durMs = st.config.timeLimitMs ?? DEPTH_RUSH_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))
  const mm = Math.floor(remS / 60)
  const ss = String(remS % 60).padStart(2, '0')
  const solo = Boolean(activeSoloHud?.pureSolo)

  for (const lane of activeLanes()) {
    const ls = st.lanes[lane]
    const color = lane === 'P1' ? P1_COLOR : P2_COLOR
    const lx0 = solo ? rect.x : lane === 'P1' ? rect.x : rect.x + rect.w / 2
    const lw = solo ? rect.w : rect.w / 2
    const lx1 = lx0 + lw
    const cx = lx0 + lw / 2
    const horizonY = rect.y + rect.h * 0.27
    const floorY = rect.y + rect.h * 0.94
    const trackNearHalfW = lw * (solo ? 0.36 : 0.44)
    const trackFarHalfW = lw * (solo ? 0.075 : 0.095)

    // Pseudo-3D perspective helper: z = 1 (horizon) -> z = 0 (player feet)
    const proj = (lanePos: number, z: number, elev = 0) => {
      const zClamped = Math.max(-0.15, z)
      const scale = 1 / (1 + Math.max(0, zClamped) * 3.8)
      const y = horizonY + (floorY - horizonY) * scale - elev * (floorY - horizonY) * 0.34 * scale
      const halfW = trackFarHalfW + (trackNearHalfW - trackFarHalfW) * scale
      const x = cx + lanePos * (halfW * 0.66)
      return { x, y, scale, halfW, laneW: (halfW * 2) / 3 }
    }

    const hitAge = st.timeMs - ls.lastHitMs
    const shakeX = hitAge >= 0 && hitAge < 180 ? Math.sin(hitAge * 0.14) * (1 - hitAge / 180) * 10 * rect.scale : 0

    ctx.save()
    ctx.beginPath()
    ctx.rect(lx0, rect.y, lw, rect.h)
    ctx.clip()
    if (shakeX !== 0) ctx.translate(shakeX, 0)

    // 1. Synthwave sky highway backdrop + horizon sun
    const bg = ctx.createLinearGradient(cx, rect.y, cx, rect.y + rect.h)
    bg.addColorStop(0, 'rgba(16, 6, 36, 0.88)')
    bg.addColorStop(0.28, 'rgba(46, 14, 72, 0.84)')
    bg.addColorStop(0.38, 'rgba(18, 12, 42, 0.84)')
    bg.addColorStop(1, 'rgba(8, 11, 26, 0.88)')
    ctx.fillStyle = bg
    ctx.fillRect(lx0, rect.y, lw, rect.h)
    const sunR = Math.min(lw * 0.16, rect.h * 0.12)
    const sunGrad = ctx.createLinearGradient(cx, horizonY - sunR, cx, horizonY)
    sunGrad.addColorStop(0, '#ffd84d')
    sunGrad.addColorStop(0.6, '#f472b6')
    sunGrad.addColorStop(1, '#a855f7')
    ctx.fillStyle = sunGrad
    ctx.beginPath()
    ctx.arc(cx, horizonY, sunR, Math.PI, 0)
    ctx.fill()

    // 2. 3-lane perspective highway trapezoid
    const farL = cx - trackFarHalfW
    const farR = cx + trackFarHalfW
    const nearL = cx - trackNearHalfW
    const nearR = cx + trackNearHalfW

    ctx.fillStyle = 'rgba(20, 12, 48, 0.72)'
    ctx.beginPath()
    ctx.moveTo(farL, horizonY)
    ctx.lineTo(farR, horizonY)
    ctx.lineTo(nearR, floorY)
    ctx.lineTo(nearL, floorY)
    ctx.closePath()
    ctx.fill()

    // Highlight player's active lane carpet so lane switching feels crisp
    const activeIdx = ls.laneIdx + 1 // 0, 1, 2
    const laneFar0 = farL + ((farR - farL) * activeIdx) / 3
    const laneFar1 = farL + ((farR - farL) * (activeIdx + 1)) / 3
    const laneNear0 = nearL + ((nearR - nearL) * activeIdx) / 3
    const laneNear1 = nearL + ((nearR - nearL) * (activeIdx + 1)) / 3
    ctx.fillStyle = `${color}22`
    ctx.beginPath()
    ctx.moveTo(laneFar0, horizonY)
    ctx.lineTo(laneFar1, horizonY)
    ctx.lineTo(laneNear1, floorY)
    ctx.lineTo(laneNear0, floorY)
    ctx.closePath()
    ctx.fill()

    // Scrolling horizontal depth ties + synthwave speed rings
    const tieCount = 8
    for (let i = 0; i < tieCount; i++) {
      const z = ((i + (1 - st.scrollPhase)) / tieCount) * 1.0
      const p = proj(0, z)
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.35)'
      ctx.lineWidth = Math.max(1.5, 3.2 * p.scale)
      ctx.beginPath()
      ctx.moveTo(cx - p.halfW, p.y)
      ctx.lineTo(cx + p.halfW, p.y)
      ctx.stroke()

      if (i % 2 === 0) {
        ctx.strokeStyle = i % 4 === 0 ? 'rgba(34, 229, 255, 0.32)' : 'rgba(244, 114, 182, 0.30)'
        ctx.lineWidth = Math.max(2, 4.5 * p.scale)
        ctx.beginPath()
        ctx.arc(cx, p.y - p.halfW * 0.15, p.halfW * 1.15, Math.PI, 0)
        ctx.stroke()
      }
    }

    // 4 vertical lane rails (outer glowing edges + 2 dashed inner dividers)
    for (let r = 0; r <= 3; r++) {
      const fx = farL + ((farR - farL) * r) / 3
      const nx = nearL + ((nearR - nearL) * r) / 3
      const outer = r === 0 || r === 3
      ctx.strokeStyle = outer ? color : 'rgba(248, 250, 252, 0.45)'
      ctx.shadowColor = outer ? color : 'transparent'
      ctx.shadowBlur = outer ? 12 : 0
      ctx.lineWidth = outer ? 4 : 2
      if (!outer) ctx.setLineDash([12, 10])
      ctx.beginPath()
      ctx.moveTo(fx, horizonY)
      ctx.lineTo(nx, floorY)
      ctx.stroke()
      ctx.setLineDash([])
    }
    ctx.shadowBlur = 0

    // 3. Draw 3D obstacles & collectibles sorted far -> near (z descending)
    const sorted = [...ls.entities].sort((a, b) => b.z - a.z)
    for (const e of sorted) {
      if (e.z > 1.15 || e.z < -0.1) continue
      drawDepthRushEntity(ctx, e, proj, st.timeMs)
    }

    // 4. Draw player representation according to variant
    const playerP = proj(ls.visualLane, 0.04)
    const boosted = st.timeMs < ls.boostUntilMs
    const invulnBlink = st.timeMs < ls.invulnUntilMs && Math.floor(st.timeMs / 80) % 2 === 0
    if (!invulnBlink) {
      drawHoverboardRider(ctx, playerP.x, playerP.y, Math.min(rect.h * 0.30, lw * 0.40), ls, color, st.timeMs, boosted)
    }

    // 5. Pickup floating badge
    if (ls.lastPickup && st.timeMs - ls.lastPickup.atMs < 700) {
      const pAge = (st.timeMs - ls.lastPickup.atMs) / 700
      ctx.save()
      ctx.globalAlpha = 1 - pAge
      ctx.fillStyle = ls.lastPickup.color
      ctx.font = `italic 900 ${Math.max(20, Math.round(rect.h * 0.036))}px "Arial Black", sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText(ls.lastPickup.text, playerP.x, playerP.y - rect.h * 0.28 - pAge * 36)
      ctx.restore()
    }

    // 6. Unified crash impact FX
    if (hitAge >= 0 && hitAge < 700) {
      drawHitImpactFx(ctx, rect, {
        laneLeftX: lx0 + 4,
        laneRightX: lx1 - 4,
        hitX: playerP.x,
        hitY: playerP.y - rect.h * 0.14,
        hitAgeMs: hitAge,
        pillText: '💥 CRASH! −1 ❤',
      })
    }

    // 7. Bottom lane score & hearts strip + live L/C/R lean gauge on all 3 Depth Rush versions
    {
      const gw = Math.min(lw - 40, 170)
      const gy = rect.y + rect.h * 0.865
      ctx.save()
      ctx.fillStyle = 'rgba(8, 13, 24, 0.78)'
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.roundRect(cx - gw / 2, gy, gw, 18, 9)
      ctx.fill()
      ctx.stroke()
      // L / C / R zone ticks
      ctx.fillStyle = ls.laneIdx === -1 ? color : '#94a3b8'
      ctx.font = '900 10px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('◀ L', cx - gw * 0.34, gy + 9)
      ctx.fillStyle = ls.laneIdx === 0 ? color : '#94a3b8'
      ctx.fillText('C', cx, gy + 9)
      ctx.fillStyle = ls.laneIdx === 1 ? color : '#94a3b8'
      ctx.fillText('R ▶', cx + gw * 0.34, gy + 9)
      // Live lean marker dot
      const dotX = cx + ls.lean * (gw * 0.42)
      ctx.fillStyle = boosted ? GOLD : color
      ctx.shadowColor = boosted ? GOLD : color
      ctx.shadowBlur = 10
      ctx.beginPath()
      ctx.arc(dotX, gy + 9, 6.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }

    ctx.save()
    ctx.fillStyle = 'rgba(8, 13, 24, 0.82)'
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    const pillW = Math.min(lw - 24, 210)
    ctx.beginPath()
    ctx.roundRect(cx - pillW / 2, rect.y + rect.h * 0.905, pillW, 30, 10)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.font = '800 14px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const hearts = '♥'.repeat(ls.lives) + '♡'.repeat(Math.max(0, DEPTH_RUSH_TUNING.lives - ls.lives))
    ctx.fillText(`${hearts}  ·  ${ls.score} pts  ·  🪙 ${ls.coins}`, cx, rect.y + rect.h * 0.905 + 15)
    ctx.restore()

    ctx.restore()
  }

  if (!solo) drawCentreDivider(ctx, rect)

  // Prominent top HUD + unmistakable Version Badge
  drawTopHud(
    ctx,
    rect,
    GAMES['cyber-hoverboard'].title,
    `${st.lanes.P1.score} PTS`,
    `${st.lanes.P2.score} PTS`,
    `${mm}:${ss}`,
  )
}

function drawDepthRushEntity(
  ctx: CanvasRenderingContext2D,
  e: RushEntity,
  proj: (lanePos: number, z: number, elev?: number) => { x: number; y: number; scale: number; halfW: number; laneW: number },
  timeMs: number,
) {
  const p = proj(e.laneIdx, e.z)
  const w = p.laneW * 0.78
  ctx.save()
  ctx.globalAlpha = Math.min(1, Math.max(0.18, 1.15 - e.z * 0.85))

  if (e.kind === 'coin') {
    const bob = Math.sin(timeMs * 0.008 + e.z * 8) * 6 * p.scale
    const cy = p.y - 38 * p.scale + bob
    const r = Math.max(6, w * 0.24)
    const spinW = Math.max(r * 0.28, Math.abs(Math.cos(timeMs * 0.006 + e.z * 5)) * r)
    ctx.fillStyle = GOLD
    ctx.strokeStyle = '#ffffff'
    ctx.shadowColor = GOLD
    ctx.shadowBlur = 14
    ctx.lineWidth = Math.max(1.5, 2.5 * p.scale)
    ctx.beginPath()
    ctx.ellipse(p.x, cy, spinW, r, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  } else if (e.kind === 'boost') {
    const cy = p.y - 44 * p.scale
    const r = Math.max(10, w * 0.3)
    ctx.fillStyle = 'rgba(34, 229, 255, 0.32)'
    ctx.strokeStyle = P1_COLOR
    ctx.shadowColor = P1_COLOR
    ctx.shadowBlur = 18
    ctx.lineWidth = Math.max(2, 3 * p.scale)
    ctx.beginPath()
    ctx.arc(p.x, cy, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0
    ctx.font = `${Math.round(r * 1.25)}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('⚡', p.x, cy)
  } else if (e.kind === 'ramp') {
    const h = Math.max(12, w * 0.45)
    ctx.fillStyle = 'rgba(255, 216, 77, 0.88)'
    ctx.strokeStyle = '#ffffff'
    ctx.shadowColor = GOLD
    ctx.shadowBlur = 14
    ctx.lineWidth = Math.max(2, 3 * p.scale)
    ctx.beginPath()
    ctx.moveTo(p.x - w * 0.46, p.y)
    ctx.lineTo(p.x + w * 0.46, p.y)
    ctx.lineTo(p.x + w * 0.32, p.y - h)
    ctx.lineTo(p.x - w * 0.32, p.y - h)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0
    ctx.fillStyle = '#080d18'
    ctx.font = `900 ${Math.max(10, Math.round(h * 0.55))}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('▲▲', p.x, p.y - h * 0.48)
  } else if (e.kind === 'wide-jump') {
    // Full-track 3-lane glowing jump hurdle — impossible to lean around, forces a jump!
    const fullW = p.halfW * 2.02
    const h = Math.max(16, w * 0.52)
    ctx.fillStyle = 'rgba(255, 51, 85, 0.9)'
    ctx.strokeStyle = GOLD
    ctx.shadowColor = RED
    ctx.shadowBlur = 18
    ctx.lineWidth = Math.max(2.5, 4 * p.scale)
    ctx.beginPath()
    ctx.roundRect(p.x - fullW / 2, p.y - h, fullW, h, Math.max(4, 8 * p.scale))
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0
    if (p.scale > 0.3) {
      ctx.fillStyle = '#ffffff'
      ctx.font = `900 ${Math.max(11, Math.round(h * 0.5))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('▲▲ JUMP! ▲▲', p.x, p.y - h / 2)
    }
  } else if (e.kind === 'low-barrier') {
    const h = Math.max(14, w * 0.46)
    ctx.fillStyle = 'rgba(255, 51, 85, 0.86)'
    ctx.strokeStyle = GOLD
    ctx.shadowColor = RED
    ctx.shadowBlur = 14
    ctx.lineWidth = Math.max(2, 3.5 * p.scale)
    ctx.beginPath()
    ctx.roundRect(p.x - w / 2, p.y - h, w, h, Math.max(4, 8 * p.scale))
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0
    if (p.scale > 0.35) {
      ctx.fillStyle = '#ffffff'
      ctx.font = `900 ${Math.max(10, Math.round(h * 0.48))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('▲ JUMP', p.x, p.y - h / 2)
    }
  } else if (e.kind === 'high-gate') {
    const postH = Math.max(36, w * 1.32)
    const barH = Math.max(12, w * 0.36)
    ctx.strokeStyle = '#94a3b8'
    ctx.lineWidth = Math.max(3, 6 * p.scale)
    ctx.beginPath()
    ctx.moveTo(p.x - w * 0.46, p.y)
    ctx.lineTo(p.x - w * 0.46, p.y - postH)
    ctx.moveTo(p.x + w * 0.46, p.y)
    ctx.lineTo(p.x + w * 0.46, p.y - postH)
    ctx.stroke()

    ctx.fillStyle = 'rgba(255, 51, 85, 0.9)'
    ctx.strokeStyle = GOLD
    ctx.shadowColor = RED
    ctx.shadowBlur = 16
    ctx.lineWidth = Math.max(2, 3.5 * p.scale)
    ctx.beginPath()
    ctx.roundRect(p.x - w * 0.5, p.y - postH, w, barH, Math.max(4, 8 * p.scale))
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0
    if (p.scale > 0.35) {
      ctx.fillStyle = '#ffffff'
      ctx.font = `900 ${Math.max(10, Math.round(barH * 0.52))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('▼ DUCK', p.x, p.y - postH + barH / 2)
    }
  } else {
    // full-pillar (subway train / neon wall block)
    const h = Math.max(40, w * 1.45)
    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)'
    ctx.strokeStyle = RED
    ctx.shadowColor = RED
    ctx.shadowBlur = 16
    ctx.lineWidth = Math.max(2.5, 4 * p.scale)
    ctx.beginPath()
    ctx.roundRect(p.x - w * 0.46, p.y - h, w * 0.92, h, Math.max(5, 10 * p.scale))
    ctx.fill()
    ctx.stroke()
    // Glowing red X hazard front
    ctx.shadowBlur = 0
    ctx.strokeStyle = 'rgba(255, 51, 85, 0.85)'
    ctx.lineWidth = Math.max(2, 3.5 * p.scale)
    ctx.beginPath()
    ctx.moveTo(p.x - w * 0.28, p.y - h * 0.78)
    ctx.lineTo(p.x + w * 0.28, p.y - h * 0.22)
    ctx.moveTo(p.x + w * 0.28, p.y - h * 0.78)
    ctx.lineTo(p.x - w * 0.28, p.y - h * 0.22)
    ctx.stroke()
  }
  ctx.restore()
}

function drawHoverboardRider(
  ctx: CanvasRenderingContext2D,
  x: number,
  floorY: number,
  h: number,
  ls: DepthRushLaneState,
  color: string,
  timeMs: number,
  boosted: boolean,
) {
  const hoverBob = Math.sin(timeMs * 0.01) * 5
  const jumpPx = ls.jumpHeight * h * 0.68
  const boardY = floorY - 12 - jumpPx + hoverBob
  const tilt = ls.lean * 0.3
  const crouchScale = ls.crouching ? 0.56 : 1.0
  const accent = boosted ? GOLD : color

  ctx.save()
  // Ground glow shadow
  const shScale = Math.max(0.4, 1 - ls.jumpHeight * 0.35)
  ctx.fillStyle = `${accent}44`
  ctx.beginPath()
  ctx.ellipse(x, floorY + 2, h * 0.32 * shScale, h * 0.065 * shScale, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.translate(x, boardY)
  ctx.rotate(tilt)

  // Jet thruster trail under the board
  const flameH = (12 + Math.sin(timeMs * 0.04) * 5) * (boosted ? 1.7 : 1.0)
  ctx.fillStyle = boosted ? GOLD : '#f472b6'
  ctx.beginPath()
  ctx.ellipse(-h * 0.12, 8, h * 0.06, flameH, 0, 0, Math.PI * 2)
  ctx.ellipse(h * 0.12, 8, h * 0.06, flameH, 0, 0, Math.PI * 2)
  ctx.fill()

  // Glowing futuristic hoverboard deck
  ctx.fillStyle = '#0f172a'
  ctx.strokeStyle = accent
  ctx.shadowColor = accent
  ctx.shadowBlur = 18
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.ellipse(0, 0, h * 0.34, h * 0.085, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  // Surfer silhouette standing/crouching on the hoverboard
  const hipY = -h * 0.36 * crouchScale
  const shY = -h * 0.68 * crouchScale
  const headY = shY - h * 0.13
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = Math.max(5, h * 0.058)
  ctx.lineCap = 'round'
  ctx.beginPath()
  // Wide surf stance legs
  ctx.moveTo(-h * 0.14, -4)
  ctx.lineTo(-h * 0.07, hipY)
  ctx.moveTo(h * 0.14, -4)
  ctx.lineTo(h * 0.07, hipY)
  // Torso
  ctx.moveTo(0, hipY)
  ctx.lineTo(0, shY)
  // Balancing arms out wide
  ctx.moveTo(0, shY + h * 0.04)
  ctx.lineTo(-h * 0.28, shY + h * 0.12 - ls.lean * h * 0.08)
  ctx.moveTo(0, shY + h * 0.04)
  ctx.lineTo(h * 0.28, shY + h * 0.12 + ls.lean * h * 0.08)
  ctx.stroke()

  // Head
  ctx.fillStyle = accent
  ctx.beginPath()
  ctx.arc(0, headY, h * 0.1, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawKatanaRibbon(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  trail: readonly BladePoint[],
  color: string,
  timeMs: number,
) {
  if (trail.length < 2) return
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (let i = 1; i < trail.length; i++) {
    const a = toScreen(rect, trail[i - 1])
    const b = toScreen(rect, trail[i])
    const age = Math.max(0, 1 - (timeMs - trail[i].atMs) / 200)
    const frac = i / (trail.length - 1)
    const w = Math.max(2, frac * 14 * rect.scale)
    ctx.globalAlpha = age * frac * 0.92
    ctx.strokeStyle = color
    ctx.shadowColor = color
    ctx.shadowBlur = 16
    ctx.lineWidth = w
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()

    ctx.strokeStyle = '#ffffff'
    ctx.shadowBlur = 0
    ctx.lineWidth = Math.max(1.5, w * 0.36)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }
  ctx.restore()
}

function drawFruitSlice(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  st: FruitState,
  cals: Record<Lane, Calibration>,
) {
  drawCentreDivider(ctx, rect)
  const durMs = st.config.timeLimitMs ?? FRUIT_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))

  for (const lane of activeLanes()) {
    const ls = st.lanes[lane]
    const cal = cals[lane]
    const color = lane === 'P1' ? P1_COLOR : P2_COLOR
    const lx0 = activeSoloHud?.pureSolo ? rect.x + 8 : lane === 'P1' ? rect.x + 8 : rect.x + rect.w / 2 + 8
    const lx1 = activeSoloHud?.pureSolo ? rect.x + rect.w - 8 : lane === 'P1' ? rect.x + rect.w / 2 - 8 : rect.x + rect.w - 8
    const bombAge = st.timeMs - ls.lastBombMs
    const shakeX = bombAge >= 0 && bombAge < 180 ? Math.sin(bombAge * 0.14) * (1 - bombAge / 180) * 10 * rect.scale : 0

    ctx.save()
    if (shakeX !== 0) ctx.translate(shakeX, 0)

    // 1. Juice splash bursts on the backdrop
    for (const sp of ls.splashes) {
      const age = (st.timeMs - sp.atMs) / 900
      if (age < 0 || age >= 1) continue
      const p = toScreen(rect, fromLocal(cal, sp.u, sp.v))
      ctx.save()
      ctx.globalAlpha = (1 - age) * 0.65
      ctx.fillStyle = sp.color
      const baseR = (20 + age * 26) * rect.scale
      for (let d = 0; d < 7; d++) {
        const ang = (d / 7) * Math.PI * 2 + sp.u * 4
        const distPx = baseR * (0.55 + (d % 3) * 0.35)
        ctx.beginPath()
        ctx.arc(p.x + Math.cos(ang) * distPx, p.y + Math.sin(ang) * distPx, (5 + (d % 2) * 4) * rect.scale, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }

    // 2. Tumbling sliced fruit halves
    for (const h of ls.halves) {
      const p = toScreen(rect, fromLocal(cal, h.u, h.v))
      const spec = FRUIT_SPECS[h.kind]
      const r = Math.max(16, FRUIT_TUNING.fruitRadiusH * cal.H * rect.scale * spec.radiusScale)
      const alpha = Math.max(0, 1 - (st.timeMs - h.bornMs) / 1400)
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.translate(p.x, p.y)
      ctx.rotate(h.rot)
      // Outer rind semicircle + inner juicy flesh
      ctx.fillStyle = spec.color
      ctx.beginPath()
      ctx.arc(0, 0, r, h.side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5, h.side < 0 ? Math.PI * 1.5 : Math.PI * 0.5)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = spec.flesh
      ctx.beginPath()
      ctx.arc(0, 0, r * 0.78, h.side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5, h.side < 0 ? Math.PI * 1.5 : Math.PI * 0.5)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }

    // 3. Airborne whole fruits & pulsing bombs
    for (const it of ls.items) {
      if (it.sliced) continue
      const p = toScreen(rect, fromLocal(cal, it.u, it.v))
      const spec = FRUIT_SPECS[it.kind]
      const r = Math.max(18, FRUIT_TUNING.fruitRadiusH * cal.H * rect.scale * spec.radiusScale)
      ctx.save()
      ctx.translate(p.x, p.y)
      ctx.rotate(it.rot)
      if (it.kind === 'bomb') {
        const pulse = 0.7 + 0.3 * Math.sin(st.timeMs * 0.025)
        ctx.strokeStyle = RED
        ctx.shadowColor = RED
        ctx.shadowBlur = 18
        ctx.setLineDash([7, 5])
        ctx.lineWidth = Math.max(3, 4 * rect.scale)
        ctx.beginPath()
        ctx.arc(0, 0, r * (1.14 + 0.08 * pulse), 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'
        ctx.beginPath()
        ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2)
        ctx.fill()
      } else {
        ctx.fillStyle = `${spec.color}38`
        ctx.strokeStyle = it.kind === 'starfruit' ? GOLD : spec.color
        ctx.shadowColor = it.kind === 'starfruit' ? GOLD : spec.color
        ctx.shadowBlur = 14
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.arc(0, 0, r, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      ctx.shadowBlur = 0
      ctx.font = `${Math.round(r * 1.45)}px "Apple Color Emoji", "Segoe UI Emoji", system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(spec.emoji, 0, 1)
      ctx.restore()
    }

    // 4. Glowing katana blade trails on both wrists
    drawKatanaRibbon(ctx, rect, ls.lTrail, color, st.timeMs)
    drawKatanaRibbon(ctx, rect, ls.rTrail, color, st.timeMs)

    // 5. Score / combo popup
    if (ls.lastPopup && st.timeMs - ls.lastPopup.atMs < 700) {
      const pp = toScreen(rect, fromLocal(cal, ls.lastPopup.u, ls.lastPopup.v))
      const age = (st.timeMs - ls.lastPopup.atMs) / 700
      ctx.save()
      ctx.globalAlpha = 1 - age
      ctx.fillStyle = ls.lastPopup.color
      ctx.font = `italic 900 ${Math.max(22, Math.round(rect.h * 0.038))}px "Arial Black", sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText(ls.lastPopup.text, pp.x, pp.y - 22 - age * 28)
      ctx.restore()
    }

    // 6. Unified bomb explosion FX
    if (bombAge >= 0 && bombAge < 700) {
      const bp = ls.lastBombPos
        ? toScreen(rect, fromLocal(cal, ls.lastBombPos.u, ls.lastBombPos.v))
        : { x: (lx0 + lx1) / 2, y: rect.y + rect.h * 0.5 }
      drawHitImpactFx(ctx, rect, {
        laneLeftX: lx0,
        laneRightX: lx1,
        hitX: Math.max(lx0 + 44, Math.min(lx1 - 44, bp.x)),
        hitY: bp.y,
        hitAgeMs: bombAge,
        pillText: `💣 BOOM! −${FRUIT_TUNING.bombPenalty}`,
        sparks: ['💥', '💣', '🔥', '⚡', '💨'],
      })
    }
    ctx.restore()
  }

  drawTopHud(
    ctx,
    rect,
    GAMES['fruit-slice'].title,
    `${st.lanes.P1.score} PTS`,
    `${st.lanes.P2.score} PTS`,
    `0:${String(remS).padStart(2, '0')}`,
  )
}

function drawGoofyDance(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  st: GoofyDanceState,
) {
  drawCentreDivider(ctx, rect)
  const durMs = st.config.timeLimitMs ?? GOOFY_DANCE_TUNING.durationMs
  const minLeftMs = Math.max(0, GOOFY_DANCE_TUNING.minMimicMs - st.mimicTimeMs)
  const remMs = Math.max(durMs - st.timeMs, minLeftMs)
  const remS = Math.max(0, Math.ceil(remMs / 1000))
  const isPt = getLanguage() === 'pt'
  const phaseElapsed = st.timeMs - st.phaseStartMs

  if (st.phase === 'watch') {
    const showMs = GOOFY_DANCE_TUNING.moveShowMs[st.config.difficulty]
    const exactStep = phaseElapsed / showMs
    const idx = Math.min(st.routine.length - 1, Math.floor(exactStep))
    const prevIdx = Math.max(0, idx - 1)
    const stepFrac = exactStep - Math.floor(exactStep)
    // Smooth fluid transition over the first 35% of each move (rubber-hose feel!)
    const rawBlend = Math.min(1, stepFrac / 0.35)
    const blend = rawBlend < 0.5 ? 2 * rawBlend * rawBlend : 1 - Math.pow(-2 * rawBlend + 2, 2) / 2
    const curMove = st.routine[idx]
    const prevMove = st.routine[prevIdx]
    const moveName = isPt ? curMove.ptName : curMove.name

    // Interpolate circular angles + layer continuous funky wobble & per-move flapping!
    const lerpDeg = (a: number | undefined, b: number | undefined, t: number) => {
      const aa = a ?? 90
      const bb = b ?? aa
      const diff = ((((bb - aa) % 360) + 540) % 360) - 180
      return aa + diff * t
    }
    const w1 = Math.sin(st.timeMs * 0.011)
    const w2 = Math.cos(st.timeMs * 0.016)
    const flap = curMove.signature.includes('chicken') ? Math.sin(st.timeMs * 0.022) * 26 : Math.sin(st.timeMs * 0.014) * 14
    const blendedDesc = {
      torso: lerpDeg(prevMove.desc.torso, curMove.desc.torso, blend) + w1 * 10,
      lUpperArm: lerpDeg(prevMove.desc.lUpperArm, curMove.desc.lUpperArm, blend) + flap,
      lForearm: lerpDeg(prevMove.desc.lForearm, curMove.desc.lForearm, blend) + flap * 1.2 + w2 * 12,
      rUpperArm: lerpDeg(prevMove.desc.rUpperArm, curMove.desc.rUpperArm, blend) - flap,
      rForearm: lerpDeg(prevMove.desc.rForearm, curMove.desc.rForearm, blend) - flap * 1.2 - w2 * 12,
      lThigh: lerpDeg(prevMove.desc.lThigh, curMove.desc.lThigh, blend) + w1 * 10,
      lShin: lerpDeg(prevMove.desc.lShin, curMove.desc.lShin, blend) - w1 * 8,
      rThigh: lerpDeg(prevMove.desc.rThigh, curMove.desc.rThigh, blend) + w1 * 10,
      rShin: lerpDeg(prevMove.desc.rShin, curMove.desc.rShin, blend) - w1 * 8,
    }

    // Center disco spotlight & Goofy Instructor Avatar
    const cx = rect.x + rect.w / 2
    const cy = rect.y + rect.h * 0.56
    ctx.save()
    const spot = ctx.createRadialGradient(cx, cy, 12, cx, cy, rect.h * 0.44)
    spot.addColorStop(0, `${curMove.color}44`)
    spot.addColorStop(1, 'rgba(8, 13, 24, 0)')
    ctx.fillStyle = spot
    ctx.fillRect(rect.x, rect.y + rect.h * 0.12, rect.w, rect.h * 0.88)

    // Bouncy instructor card behind avatar
    const cardW = Math.min(rect.w * 0.46, 440)
    const cardH = rect.h * 0.62
    ctx.fillStyle = 'rgba(8, 13, 26, 0.84)'
    ctx.strokeStyle = curMove.color
    ctx.shadowColor = curMove.color
    ctx.shadowBlur = 20
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.roundRect(cx - cardW / 2, cy - cardH * 0.46, cardW, cardH, 24)
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0

    // Draw the wobbly, fluid goofy move silhouette using buildSkeleton
    const fw = rect.w / rect.scale
    const fh = rect.h / rect.scale
    const swayX = Math.sin(st.timeMs * 0.0085) * 18
    const bounceY = Math.abs(Math.sin(st.timeMs * 0.013)) * 12
    const skel = buildSkeleton(blendedDesc, standardDimsForHeight(fh * 0.46), {
      x: fw * 0.5 + swayX,
      y: fh * 0.6 + bounceY,
    })
    ctx.strokeStyle = curMove.color
    ctx.shadowColor = curMove.color
    ctx.shadowBlur = 14
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = Math.max(8, 11 * rect.scale)
    for (const [a, b] of BONES) {
      const pa = toScreen(rect, skel[a])
      const pb = toScreen(rect, skel[b])
      ctx.beginPath()
      ctx.moveTo(pa.x, pa.y)
      ctx.lineTo(pb.x, pb.y)
      ctx.stroke()
    }
    const headP = toScreen(rect, skel.nose)
    const hr = Math.max(22, 32 * rect.scale)
    ctx.save()
    ctx.translate(headP.x, headP.y)
    ctx.rotate(w1 * 0.14)
    ctx.fillStyle = '#071124'
    ctx.beginPath()
    ctx.arc(0, 0, hr, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    // Expressive cartoon face: wide excited O O eyes on Disco Point, happy ^^ laughing eyes otherwise!
    ctx.shadowBlur = 8
    ctx.lineWidth = Math.max(2.5, hr * 0.12)
    for (const side of [-1, 1] as const) {
      ctx.beginPath()
      ctx.arc(side * hr * 0.34, -hr * 0.36, hr * 0.2, Math.PI * 1.15, Math.PI * 1.85)
      ctx.stroke()
    }
    if (curMove.signature.includes('hi-diag')) {
      for (const side of [-1, 1] as const) {
        ctx.beginPath()
        ctx.arc(side * hr * 0.34, -hr * 0.06, hr * 0.2, 0, Math.PI * 2)
        ctx.stroke()
        ctx.fillStyle = curMove.color
        ctx.beginPath()
        ctx.arc(side * hr * 0.34 + hr * 0.05, -hr * 0.06, hr * 0.075, 0, Math.PI * 2)
        ctx.fill()
      }
    } else {
      for (const side of [-1, 1] as const) {
        ctx.beginPath()
        ctx.arc(side * hr * 0.34, -hr * 0.02, hr * 0.19, Math.PI * 1.1, Math.PI * 1.9)
        ctx.stroke()
      }
    }
    ctx.beginPath()
    ctx.arc(0, hr * 0.2, hr * 0.42, 0.12 * Math.PI, 0.88 * Math.PI)
    ctx.closePath()
    ctx.stroke()
    ctx.restore()

    // Curved neon motion speed-arcs near hands during fast moves
    const lwP = toScreen(rect, skel.lWrist)
    const rwP = toScreen(rect, skel.rWrist)
    ctx.save()
    ctx.globalAlpha = 0.65
    ctx.lineWidth = Math.max(2, 3 * rect.scale)
    ctx.beginPath()
    ctx.arc(lwP.x + 8, lwP.y + 8, 22 * rect.scale, 0.3, 1.35)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(rwP.x - 8, rwP.y + 8, 22 * rect.scale, 1.85, 2.9)
    ctx.stroke()
    ctx.restore()

    // Move timeline pills at top-center
    const pillW = Math.min(72, (rect.w * 0.72) / st.routine.length - 8)
    const totalW = st.routine.length * (pillW + 8) - 8
    const startX = cx - totalW / 2
    const pillY = rect.y + rect.h * 0.165
    for (let i = 0; i < st.routine.length; i++) {
      const mv = st.routine[i]
      const active = i === idx
      const px = startX + i * (pillW + 8)
      ctx.fillStyle = active ? `${mv.color}44` : 'rgba(15, 23, 42, 0.88)'
      ctx.strokeStyle = active ? mv.color : 'rgba(148, 163, 184, 0.4)'
      ctx.lineWidth = active ? 3.5 : 1.8
      ctx.beginPath()
      ctx.roundRect(px, pillY, pillW, 44, 12)
      ctx.fill()
      ctx.stroke()
      ctx.font = '900 22px system-ui, sans-serif'
      ctx.fillStyle = '#ffffff'
      ctx.fillText(mv.emoji, px + pillW / 2, pillY + 23)
    }

    drawCuePill(
      ctx,
      rect,
      cx,
      rect.y + rect.h * 0.9,
      `${isPt ? '👀 MEMORIZA' : '👀 WATCH'} ${idx + 1}/${st.routine.length}: ${curMove.emoji} ${moveName.toUpperCase()}`,
      curMove.color,
    )
    ctx.restore()
  } else if (st.phase === 'dance') {
    for (const lane of activeLanes()) {
      const ls = st.lanes[lane]
      const laneColor = lane === 'P1' ? P1_COLOR : P2_COLOR
      const lx0 = activeSoloHud?.pureSolo ? rect.x + 12 : lane === 'P1' ? rect.x + 12 : rect.x + rect.w / 2 + 12
      const lx1 = activeSoloHud?.pureSolo ? rect.x + rect.w - 12 : lane === 'P1' ? rect.x + rect.w / 2 - 12 : rect.x + rect.w - 12
      const lcx = (lx0 + lx1) / 2

      // 1. Live Growing / Lowering Vertical GROOVE BAR along outer edge of lane!
      const barW = Math.max(26, Math.round(rect.w * 0.024))
      const barH = rect.h * 0.66
      const barX = lane === 'P1' ? lx0 + 12 : lx1 - barW - 12
      const barY = rect.y + rect.h * 0.2
      const pct = Math.max(0, Math.min(1, ls.meter / 100))
      const fillH = barH * pct
      const mult = grooveMultiplier(ls.meter)
      const barCol = ls.meter >= 75 ? GOLD : ls.meter >= 40 ? laneColor : RED

      ctx.save()
      ctx.fillStyle = 'rgba(8, 13, 24, 0.88)'
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.roundRect(barX, barY, barW, barH, barW / 2)
      ctx.fill()
      ctx.stroke()

      // Fever threshold line (75%)
      const feverY = barY + barH * 0.25
      ctx.strokeStyle = 'rgba(255, 216, 77, 0.65)'
      ctx.setLineDash([4, 3])
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(barX - 4, feverY)
      ctx.lineTo(barX + barW + 4, feverY)
      ctx.stroke()
      ctx.setLineDash([])

      // Glowing dynamic fill
      if (fillH > 2) {
        ctx.fillStyle = barCol
        ctx.shadowColor = barCol
        ctx.shadowBlur = ls.meter >= 75 ? 18 : 10
        ctx.beginPath()
        ctx.roundRect(barX + 3, barY + barH - fillH + 3, barW - 6, Math.max(4, fillH - 6), (barW - 6) / 2)
        ctx.fill()
        ctx.shadowBlur = 0
      }

      // Live growing (▲) / lowering (▼) indicator & multiplier pill
      const trend = ls.meterTrend > 1.5 ? '▲' : ls.meterTrend < -1.5 ? '▼' : '●'
      ctx.fillStyle = barCol
      ctx.font = `900 ${Math.max(14, Math.round(barW * 0.62))}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(ls.meter >= 75 ? '🔥2×' : `${mult.toFixed(1)}×`, barX + barW / 2, barY - 16)
      ctx.fillText(`${trend}${Math.round(ls.meter)}%`, barX + barW / 2, barY + barH + 18)
      ctx.restore()

      // 2. Per-lane memory step slots (completed ✓ | current pulsing ? with hold fill | upcoming ?)
      const slotW = Math.min(54, (lx1 - lx0 - 80) / st.routine.length - 6)
      const totalSlotW = st.routine.length * (slotW + 6) - 6
      const sx0 = lcx - totalSlotW / 2
      const sy = rect.y + rect.h * 0.16
      for (let i = 0; i < st.routine.length; i++) {
        const mv = st.routine[i]
        const done = i < ls.stepIndex
        const cur = i === ls.stepIndex && !ls.roundDone
        const sx = sx0 + i * (slotW + 6)
        ctx.save()
        ctx.fillStyle = done ? 'rgba(52, 211, 153, 0.28)' : cur ? 'rgba(255, 216, 77, 0.22)' : 'rgba(15, 23, 42, 0.85)'
        ctx.strokeStyle = done ? '#34d399' : cur ? GOLD : 'rgba(148, 163, 184, 0.35)'
        ctx.lineWidth = cur ? 3.5 : 2
        ctx.beginPath()
        ctx.roundRect(sx, sy, slotW, 40, 10)
        ctx.fill()
        ctx.stroke()
        if (cur && ls.holdMs > 0) {
          const hp = Math.min(1, ls.holdMs / GOOFY_DANCE_TUNING.holdMs)
          ctx.fillStyle = 'rgba(52, 211, 153, 0.45)'
          ctx.beginPath()
          ctx.roundRect(sx + 2, sy + 2, (slotW - 4) * hp, 36, 8)
          ctx.fill()
        }
        ctx.fillStyle = done ? '#34d399' : cur ? GOLD : '#94a3b8'
        ctx.font = '900 18px system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(done ? mv.emoji : '?', sx + slotW / 2, sy + 21)
        ctx.restore()
      }

      // 3. Feedback popup or status pill
      if (ls.lastFeedback && st.timeMs - ls.lastFeedback.atMs < 950) {
        drawCuePill(ctx, rect, lcx, rect.y + rect.h * 0.29, ls.lastFeedback.text, ls.lastFeedback.color)
      } else if (ls.roundDone) {
        drawCuePill(ctx, rect, lcx, rect.y + rect.h * 0.29, isPt ? '🎉 SEQUÊNCIA COMPLETA!' : '🎉 COMBO CLEARED!', GOLD)
      } else {
        drawCuePill(
          ctx,
          rect,
          lcx,
          rect.y + rect.h * 0.29,
          isPt ? `🕺 PASSO ${ls.stepIndex + 1}/${st.routine.length}!` : `🕺 MOVE ${ls.stepIndex + 1}/${st.routine.length}!`,
          laneColor,
        )
      }
    }
  } else {
    drawCuePill(
      ctx,
      rect,
      rect.x + rect.w / 2,
      rect.y + rect.h * 0.5,
      isPt ? `🎉 RONDA ${st.round} COMPLETA! NOVA DANÇA…` : `🎉 ROUND ${st.round} CLEAR! NEW DANCE COMING…`,
      GOLD,
    )
  }

  drawTopHud(
    ctx,
    rect,
    getGameMeta('goofy-dance').title,
    `${Math.round(st.lanes.P1.score)}`,
    `${Math.round(st.lanes.P2.score)}`,
    `${isPt ? 'R' : 'R'}${st.round} · 0:${String(remS).padStart(2, '0')}`,
  )
}

function drawFreezeStatue(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  st: FreezeStatueState,
  frame: FrameInput | null,
) {
  drawCentreDivider(ctx, rect)
  const durMs = st.config.timeLimitMs ?? FREEZE_STATUE_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))
  const isPt = getLanguage() === 'pt'
  const cx = rect.x + rect.w / 2

  // 1. Giant Animated Neon Guard Eye at top-center!
  const eyeY = rect.y + rect.h * 0.23
  const eyeRx = Math.max(46, Math.min(82, rect.w * 0.068))
  const eyeRy = st.phase === 'green' ? eyeRx * 0.14 : st.phase === 'warn' ? eyeRx * 0.36 : eyeRx * 0.56
  const eyeCol = st.phase === 'green' ? '#34d399' : st.phase === 'warn' ? GOLD : RED

  ctx.save()
  // Sweeping red scanner cone during RED LIGHT!
  if (st.phase === 'red') {
    const scan = Math.sin(st.timeMs * 0.005) * rect.w * 0.34
    const grad = ctx.createLinearGradient(cx, eyeY, cx + scan, rect.y + rect.h)
    grad.addColorStop(0, 'rgba(255, 51, 85, 0.34)')
    grad.addColorStop(1, 'rgba(255, 51, 85, 0.04)')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.moveTo(cx, eyeY)
    ctx.lineTo(cx + scan - rect.w * 0.26, rect.y + rect.h)
    ctx.lineTo(cx + scan + rect.w * 0.26, rect.y + rect.h)
    ctx.closePath()
    ctx.fill()
  }

  // Eye backing & outer lid
  ctx.fillStyle = 'rgba(8, 13, 24, 0.92)'
  ctx.strokeStyle = eyeCol
  ctx.shadowColor = eyeCol
  ctx.shadowBlur = st.phase === 'red' ? 24 : 14
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.ellipse(cx, eyeY, eyeRx, eyeRy, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  if (st.phase !== 'green') {
    const pupilX = cx + (st.phase === 'red' ? Math.sin(st.timeMs * 0.005) * eyeRx * 0.35 : 0)
    const pupilR = st.phase === 'red' ? eyeRy * 0.56 : eyeRy * 0.45
    ctx.fillStyle = eyeCol
    ctx.beginPath()
    ctx.arc(pupilX, eyeY, pupilR, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#071124'
    ctx.beginPath()
    ctx.arc(pupilX, eyeY, pupilR * 0.42, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()

  drawCuePill(
    ctx,
    rect,
    cx,
    eyeY + eyeRx * 0.82,
    st.phase === 'green'
      ? isPt
        ? '🟢 VERDE · CORRE!'
        : '🟢 GREEN LIGHT · RUN!'
      : st.phase === 'warn'
        ? isPt
          ? '🟡 ATENÇÃO…'
          : '🟡 SLOW DOWN…'
        : isPt
          ? '🔴 VERMELHO · CONGELA!'
          : '🔴 RED LIGHT · FREEZE!',
    eyeCol,
  )

  // 2. Per-lane Caught Impact FX + Live Race Progress Tracks at bottom
  const trackX0 = rect.x + rect.w * 0.08
  const trackW = rect.w * 0.84
  const trackBaseY = rect.y + rect.h * 0.88

  // Mini running stick-figure avatar helper for the race progress bar
  const drawMiniRunner = (
    rx: number,
    ry: number,
    color: string,
    running: boolean,
    caught: boolean,
    phaseOff: number,
  ) => {
    const h = Math.max(22, rect.h * 0.036)
    const stride = running ? Math.sin(st.timeMs * 0.022 + phaseOff) : 0
    const bob = running ? Math.abs(Math.cos(st.timeMs * 0.022 + phaseOff)) * (h * 0.14) : 0
    const lean = caught ? -0.35 : running ? 0.24 : 0
    const hipY = ry - h * 0.44 - bob
    const shX = rx + Math.sin(lean) * (h * 0.3)
    const shY = hipY - Math.cos(lean) * (h * 0.3)
    const headX = shX + Math.sin(lean) * (h * 0.18)
    const headY = shY - Math.cos(lean) * (h * 0.18)

    ctx.save()
    ctx.strokeStyle = caught ? RED : color
    ctx.fillStyle = '#071124'
    ctx.shadowColor = caught ? RED : color
    ctx.shadowBlur = 8
    ctx.lineWidth = Math.max(2.2, h * 0.1)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    // Head
    ctx.beginPath()
    ctx.arc(headX, headY, h * 0.15, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    // Torso
    ctx.beginPath()
    ctx.moveTo(shX, shY)
    ctx.lineTo(rx, hipY)
    // Pumping arms
    ctx.moveTo(shX, shY + h * 0.04)
    ctx.lineTo(shX + stride * h * 0.28, shY + h * 0.24)
    ctx.moveTo(shX, shY + h * 0.04)
    ctx.lineTo(shX - stride * h * 0.28, shY + h * 0.24)
    // Striding legs
    ctx.moveTo(rx, hipY)
    ctx.lineTo(rx + stride * h * 0.28, ry - bob * 0.5)
    ctx.moveTo(rx, hipY)
    ctx.lineTo(rx - stride * h * 0.28, ry - bob * 0.5)
    ctx.stroke()
    ctx.restore()
  }

  for (const lane of activeLanes()) {
    const ls = st.lanes[lane]
    const color = lane === 'P1' ? P1_COLOR : P2_COLOR
    const lx0 = activeSoloHud?.pureSolo ? rect.x + 8 : lane === 'P1' ? rect.x + 8 : rect.x + rect.w / 2 + 8
    const lx1 = activeSoloHud?.pureSolo ? rect.x + rect.w - 8 : lane === 'P1' ? rect.x + rect.w / 2 - 8 : rect.x + rect.w - 8
    const caughtAge = st.timeMs - ls.lastCaughtMs
    const shakeX = caughtAge >= 0 && caughtAge < 220 ? Math.sin(caughtAge * 0.14) * (1 - caughtAge / 220) * 10 * rect.scale : 0

    ctx.save()
    if (shakeX !== 0) ctx.translate(shakeX, 0)
    if (caughtAge >= 0 && caughtAge < 750) {
      const bp = liveBodyScreenPos(rect, frame, lane, (lx0 + lx1) / 2, rect.y + rect.h * 0.52, lx0 + 44, lx1 - 44)
      drawHitImpactFx(ctx, rect, {
        laneLeftX: lx0,
        laneRightX: lx1,
        hitX: bp.x,
        hitY: bp.y,
        hitAgeMs: caughtAge,
        pillText: isPt ? '⚡ APANHADO! −12%' : '⚡ CAUGHT! −12%',
        sparks: ['👁', '⚡', '💥', '❄️', '⚡'],
      })
    }
    ctx.restore()

    // Race progress bar (P1 top bar, P2 slightly below)
    const ty = lane === 'P1' ? trackBaseY : trackBaseY + Math.max(26, rect.h * 0.044)
    const barH = Math.max(12, rect.h * 0.02)
    ctx.save()
    ctx.fillStyle = 'rgba(8, 13, 24, 0.88)'
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(trackX0, ty, trackW, barH, barH / 2)
    ctx.fill()
    ctx.stroke()

    const fillW = trackW * (ls.progress / 100)
    if (fillW > 2) {
      ctx.fillStyle = color
      ctx.shadowColor = color
      ctx.shadowBlur = 10
      ctx.beginPath()
      ctx.roundRect(trackX0, ty, fillW, barH, barH / 2)
      ctx.fill()
      ctx.shadowBlur = 0
    }

    // Small animated running avatar right on the progress marker!
    const isRunning = (st.phase === 'green' || st.phase === 'warn') && ls.motionEnergy > 0.08
    const isCaught = caughtAge >= 0 && caughtAge < 650
    drawMiniRunner(trackX0 + fillW, ty + 2, color, isRunning, isCaught, lane === 'P1' ? 0 : 1.7)

    ctx.fillStyle = color
    ctx.font = `900 ${Math.max(12, Math.round(barH * 0.9))}px system-ui, sans-serif`
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillText(lane, trackX0 - 10, ty + barH / 2)
    ctx.textAlign = 'left'
    ctx.fillStyle = '#ffffff'
    ctx.fillText(`${Math.round(ls.progress)}%`, trackX0 + trackW + 10, ty + barH / 2)
    ctx.restore()
  }

  // Finish flag icon at right end of race track
  ctx.save()
  ctx.font = '900 22px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('🏁', trackX0 + trackW, trackBaseY - 14)
  ctx.restore()

  drawTopHud(
    ctx,
    rect,
    getGameMeta('freeze-statue').title,
    `${Math.round(st.lanes.P1.progress)}%`,
    `${Math.round(st.lanes.P2.progress)}%`,
    `0:${String(remS).padStart(2, '0')}`,
  )
}

/**
 * Draws single-driver (P1) VR Browse 2-stage Switch Mode side indicators
 * (chest-elbow clutch -> live card-slide progress).
 */
export function drawVrHandArrows(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  nav: {
    mode: 'idle' | 'engaged' | 'locked'
    activeZone: 'prev' | 'next' | null
    zoneProgress: number
    slideProgress: number
  },
  flash?: { dir: 'prev' | 'next'; active: boolean } | null,
) {
  ctx.save()
  const zTop = rect.y + rect.h * 0.3
  const zH = rect.h * 0.4
  const zW = Math.min(rect.w * 0.17, 175)

  const drawSideCard = (side: 'prev' | 'next') => {
    const isLeft = side === 'prev'
    const zx = isLeft ? rect.x + rect.w * 0.025 : rect.x + rect.w - zW - rect.w * 0.025
    const hovered = nav.activeZone === side
    const flashed = Boolean(flash?.active && flash.dir === side)
    const prog = hovered ? nav.zoneProgress : 0
    const col = flashed
      ? '#34d399'
      : hovered
        ? '#22e5ff'
        : nav.mode === 'engaged'
          ? '#c084fc'
          : 'rgba(148, 163, 184, 0.42)'

    ctx.fillStyle = flashed
      ? 'rgba(52, 211, 153, 0.28)'
      : hovered
        ? 'rgba(34, 229, 255, 0.22)'
        : nav.mode === 'engaged'
          ? 'rgba(88, 28, 135, 0.28)'
          : 'rgba(15, 23, 42, 0.48)'
    ctx.strokeStyle = col
    ctx.lineWidth = hovered || flashed ? 4 : nav.mode === 'engaged' ? 3 : 2
    ctx.beginPath()
    ctx.roundRect(zx, zTop, zW, zH, 22)
    ctx.fill()
    ctx.stroke()

    if (prog > 0.01) {
      const fillH = zH * prog
      ctx.fillStyle = 'rgba(34, 229, 255, 0.34)'
      ctx.beginPath()
      ctx.roundRect(zx, zTop + zH - fillH, zW, fillH, 22)
      ctx.fill()
    }

    const cx = zx + zW / 2
    const cy = zTop + zH / 2
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = flashed ? '#34d399' : hovered ? '#ffffff' : nav.mode === 'engaged' ? '#f3e8ff' : '#94a3b8'
    ctx.font = `900 ${Math.round(Math.min(48, zW * 0.34))}px system-ui, sans-serif`
    ctx.fillText(isLeft ? '◀' : '▶', cx, cy - 18)
    ctx.font = `900 ${Math.round(Math.min(16, zW * 0.12))}px system-ui, sans-serif`
    ctx.fillText(isLeft ? 'SLIDE RIGHT' : 'SLIDE LEFT', cx, cy + 18)
    ctx.fillStyle = '#94a3b8'
    ctx.font = `800 ${Math.round(Math.min(13, zW * 0.095))}px system-ui, sans-serif`
    ctx.fillText(isLeft ? 'PREV GAME' : 'NEXT GAME', cx, cy + 38)
  }

  drawSideCard('prev')
  drawSideCard('next')
  ctx.restore()
}

/**
 * High-contrast Switch-Mode Silhouette overlay for both VR Browse (PIP mirror) and Camera Lab.
 * Clearly shows:
 * - Dashed horizontal CHEST-ENGAGE LINE across P1's torso
 * - Color-coded Shoulder, Elbow (with pulsing clutch ring), and Wrist dots (cyan=idle, violet=engaged, green=sliding, red=lost)
 * - Live Anchor -> Wrist drag vector arrow showing exact slide direction & progress
 */
export function drawVrSwitchSilhouette(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  frame: FrameInput | null,
  nav: {
    mode: 'idle' | 'engaged' | 'locked'
    clutchHand: 'left' | 'right' | null
    slideProgress: number
    zoneProgress: number
    chestLineY: number | null
    anchor: { x: number; y: number } | null
    clutchPoint: { x: number; y: number } | null
  },
) {
  const pf = frame?.players.P1
  if (!pf || !pf.valid) return

  ctx.save()
  const scale = Math.max(0.4, rect.scale)

  // 1. Dashed horizontal Chest-Engage Line spanning P1's upper body
  if (nav.chestLineY !== null && pf.display.lShoulder.ok && pf.display.rShoulder.ok) {
    const lS = toScreen(rect, pf.display.lShoulder)
    const rS = toScreen(rect, pf.display.rShoulder)
    const cx = (lS.x + rS.x) / 2
    const span = Math.max(60, Math.abs(rS.x - lS.x) * 1.45)
    const lineP = toScreen(rect, { x: 0, y: nav.chestLineY })
    const lineCol = nav.mode === 'engaged' ? '#c084fc' : nav.mode === 'locked' ? '#34d399' : 'rgba(255, 216, 77, 0.78)'

    ctx.strokeStyle = lineCol
    ctx.lineWidth = Math.max(1.5, 2.5 * scale)
    ctx.setLineDash([7, 5])
    ctx.beginPath()
    ctx.moveTo(cx - span, lineP.y)
    ctx.lineTo(cx + span, lineP.y)
    ctx.stroke()
    ctx.setLineDash([])

    ctx.fillStyle = lineCol
    ctx.font = `900 ${Math.max(9, Math.round(12 * scale))}px system-ui, sans-serif`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'bottom'
    ctx.fillText('CHEST LINE', cx - span, lineP.y - 3)
  }

  // 2. Upper-body bones (highlight active clutch arm)
  const clutchEl: JointName | null = nav.clutchHand === 'left' ? 'lElbow' : nav.clutchHand === 'right' ? 'rElbow' : null
  const clutchWr: JointName | null = nav.clutchHand === 'left' ? 'lWrist' : nav.clutchHand === 'right' ? 'rWrist' : null
  const sliding = nav.mode === 'engaged' && nav.zoneProgress > 0.05
  const activeCol = nav.mode === 'locked' ? '#34d399' : sliding ? '#34d399' : '#c084fc'

  ctx.lineCap = 'round'
  for (const [a, b] of BONES) {
    const ja = pf.display[a]
    const jb = pf.display[b]
    if (!ja.ok || !jb.ok) continue
    const isClutchBone =
      nav.mode !== 'idle' && (a === clutchEl || b === clutchEl || a === clutchWr || b === clutchWr)
    ctx.strokeStyle = isClutchBone ? activeCol : 'rgba(34, 229, 255, 0.72)'
    ctx.lineWidth = isClutchBone ? Math.max(3, 6 * scale) : Math.max(2, 3.5 * scale)
    const pa = toScreen(rect, ja)
    const pb = toScreen(rect, jb)
    ctx.beginPath()
    ctx.moveTo(pa.x, pa.y)
    ctx.lineTo(pb.x, pb.y)
    ctx.stroke()
  }

  // Head circle
  if (pf.display.nose.ok) {
    const n = toScreen(rect, pf.display.nose)
    ctx.strokeStyle = 'rgba(34, 229, 255, 0.8)'
    ctx.lineWidth = Math.max(2, 3 * scale)
    ctx.beginPath()
    ctx.arc(n.x, n.y, Math.max(6, 14 * scale), 0, Math.PI * 2)
    ctx.stroke()
  }

  // 3. Color-coded Shoulder, Elbow, and Wrist dots (so user clearly sees tracking & occlusion!)
  const keyJoints: readonly JointName[] = ['lShoulder', 'rShoulder', 'lElbow', 'rElbow', 'lWrist', 'rWrist']
  const baseR = Math.max(4.5, 8.5 * scale)
  for (const jn of keyJoints) {
    const pt = pf.display[jn]
    const isElbow = jn === 'lElbow' || jn === 'rElbow'
    const isWrist = jn === 'lWrist' || jn === 'rWrist'
    const isClutch = nav.mode !== 'idle' && (jn === clutchEl || jn === clutchWr)

    if (!pt.ok) {
      // If wrist/elbow is lost, draw a small red warning dot near its last known coords if valid
      if (pt.x > 0 || pt.y > 0) {
        const sp = toScreen(rect, pt)
        ctx.fillStyle = '#ff3355'
        ctx.beginPath()
        ctx.arc(sp.x, sp.y, baseR * 0.75, 0, Math.PI * 2)
        ctx.fill()
      }
      continue
    }

    const sp = toScreen(rect, pt)
    const col = isClutch ? activeCol : isElbow ? '#ffd84d' : isWrist ? '#22e5ff' : '#94a3b8'
    const r = isClutch ? baseR * 1.3 : isElbow || isWrist ? baseR : baseR * 0.75

    // Pulsing ring around engaged elbow
    if (jn === clutchEl && nav.mode === 'engaged') {
      ctx.strokeStyle = activeCol
      ctx.lineWidth = Math.max(2, 3 * scale)
      ctx.beginPath()
      ctx.arc(sp.x, sp.y, r + Math.max(4, 7 * scale), 0, Math.PI * 2)
      ctx.stroke()
    }

    ctx.fillStyle = col
    ctx.beginPath()
    ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#020617'
    ctx.beginPath()
    ctx.arc(sp.x, sp.y, r * 0.42, 0, Math.PI * 2)
    ctx.fill()
  }

  // 4. Live Anchor -> Wrist drag vector arrow when Switch Mode is engaged
  if (nav.mode === 'engaged' && nav.anchor && nav.clutchPoint) {
    const a = toScreen(rect, nav.anchor)
    const b = toScreen(rect, nav.clutchPoint)
    // Anchor tick
    ctx.strokeStyle = '#ffd84d'
    ctx.lineWidth = Math.max(2, 3 * scale)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y - Math.max(8, 14 * scale))
    ctx.lineTo(a.x, a.y + Math.max(8, 14 * scale))
    ctx.stroke()

    // Live drag line from anchor to current wrist
    if (Math.abs(b.x - a.x) > 4) {
      ctx.strokeStyle = '#34d399'
      ctx.lineWidth = Math.max(3, 5 * scale)
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, a.y)
      ctx.stroke()

      // Arrowhead
      const dir = b.x > a.x ? 1 : -1
      const ah = Math.max(6, 11 * scale)
      ctx.fillStyle = '#34d399'
      ctx.beginPath()
      ctx.moveTo(b.x + dir * ah, a.y)
      ctx.lineTo(b.x - dir * ah * 0.5, a.y - ah * 0.7)
      ctx.lineTo(b.x - dir * ah * 0.5, a.y + ah * 0.7)
      ctx.closePath()
      ctx.fill()
    }
  }

  ctx.restore()
}

