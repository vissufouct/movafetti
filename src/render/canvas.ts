import type { Calibration } from '../core/calibration'
import { fromLocal } from '../core/calibration'
import { BONES, buildSkeleton, dimsOf, SEGMENT_JOINTS } from '../core/body'
import { containRect, toScreen, type ContentRect } from '../core/transform'
import type { FrameInput, GameId, JointName, Lane } from '../core/types'
import { LANES } from '../core/types'
import { GAMES } from '../core/strings'
import type { CalStatus, SpotLockState } from '../core/calibration'
import type { ReadyState } from '../core/readiness'
import type { LaserState } from '../games/laser-dodge'
import { LASER_TUNING } from '../games/laser-dodge'
import type { PoseWallState } from '../games/pose-wall'
import { POSE_WALL_TUNING, targetForLane } from '../games/pose-wall'
import type { RhythmState } from '../games/rhythm-strike'
import { cueTargetPx, RHYTHM_TUNING } from '../games/rhythm-strike'
import type { CopycatState } from '../games/pose-copycat'
import { COPYCAT_TUNING } from '../games/pose-copycat'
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

const P1_COLOR = '#22e5ff'
const P2_COLOR = '#ff8a1f'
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
    const remoteColor = online.localLane === 'P1' ? 'rgba(255,138,31,0.14)' : 'rgba(34,229,255,0.14)'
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
  ctx.save()
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)'
  ctx.lineWidth = 3
  ctx.shadowColor = '#ffffff'
  ctx.shadowBlur = 10
  ctx.beginPath()
  ctx.moveTo(cx, rect.y + rect.h * 0.12)
  ctx.lineTo(cx, rect.y + rect.h * 0.95)
  ctx.stroke()
  ctx.restore()
}

/** Draw a player's display-bridged skeleton (used in test mode, setup, calibration, and Copycat). */
export function drawLiveSkeleton(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  frame: FrameInput | null,
  lane: Lane,
  color: string,
  alpha = 0.9,
) {
  const pf = frame?.players[lane]
  if (!pf) return
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = Math.max(3, 5 * rect.scale)
  ctx.lineCap = 'round'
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
    ctx.arc(n.x, n.y, Math.max(8, 16 * rect.scale), 0, Math.PI * 2)
    ctx.stroke()
  }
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
  text: string,
  accent: string,
  bg = 'rgba(8, 13, 24, 0.92)',
) {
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
  title: string,
  p1Text: string,
  p2Text: string,
  centreSub?: string,
) {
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
      [p1TargetX, P1_COLOR, 'P1 SPOT'],
      [p2TargetX, P2_COLOR, 'P2 SPOT'],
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
          ? '◀  STEP APART  ▶'
          : spot.ok
            ? '✓ SAFE SPACING'
            : spot.issue === 'shift-left'
              ? '◀ SHIFT LEFT'
              : 'SHIFT RIGHT ▶'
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
  ctx.fillText('STEP 0 · CHOOSE YOUR SPOTS', bx + bw / 2, by + bh * 0.22)

  ctx.fillStyle = statusColor
  ctx.font = `italic 900 ${Math.round(Math.min(36, bw * 0.052))}px "Arial Black", Impact, sans-serif`
  ctx.fillText(
    spot?.ok ? `✋ ${info.solo ? 'RAISE HAND TO CONFIRM' : 'BOTH RAISE A HAND TO CONFIRM'}` : (spot?.message ?? 'STEP INTO VIEW').toUpperCase(),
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
    ctx.fillText('Raise one hand above shoulder to calibrate next', midX, midY + 20)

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

  // Small Example Posture Avatar Card in the opposite half (or top-right in solo)
  const cardW = Math.min(220, rect.w * 0.24)
  const cardH = Math.min(260, rect.h * 0.44)
  const cardX = info.solo
    ? rect.x + rect.w - cardW - 22
    : info.activeLane === 'P1'
      ? rect.x + rect.w * 0.75 - cardW / 2
      : rect.x + rect.w * 0.25 - cardW / 2
  const cardY = rect.y + rect.h * 0.22

  ctx.save()
  ctx.fillStyle = 'rgba(8, 13, 24, 0.9)'
  ctx.strokeStyle = color
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.roundRect(cardX, cardY, cardW, cardH, 16)
  ctx.fill()
  ctx.stroke()

  // Title inside example card
  const stepTitle =
    info.phase === 'relaxed'
      ? '1. STAND RELAXED'
      : info.phase === 'wide'
        ? info.reduced
          ? '2. BENT ELBOWS'
          : '2. ARMS WIDE'
        : '3. HANDS UP!'
  ctx.fillStyle = GOLD
  ctx.font = '900 14px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('EXAMPLE POSE', cardX + cardW / 2, cardY + 22)
  ctx.fillStyle = '#ffffff'
  ctx.font = 'italic 900 16px "Arial Black", sans-serif'
  ctx.fillText(stepTitle, cardX + cardW / 2, cardY + 44)

  // Draw the example stick-figure avatar in the exact target posture
  const ax = cardX + cardW / 2
  const aFloor = cardY + cardH - 42
  const ah = cardH * 0.56
  const hipY = aFloor - ah * 0.46
  const shY = hipY - ah * 0.3
  const headY = shY - ah * 0.14

  ctx.strokeStyle = color
  ctx.lineWidth = 5
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.arc(ax, headY, ah * 0.09, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(ax, shY)
  ctx.lineTo(ax, hipY)
  // Legs
  ctx.moveTo(ax, hipY)
  ctx.lineTo(ax - ah * 0.14, aFloor)
  ctx.moveTo(ax, hipY)
  ctx.lineTo(ax + ah * 0.14, aFloor)
  // Arms by phase
  if (info.phase === 'relaxed') {
    ctx.moveTo(ax, shY + 4)
    ctx.lineTo(ax - ah * 0.16, hipY + 12)
    ctx.moveTo(ax, shY + 4)
    ctx.lineTo(ax + ah * 0.16, hipY + 12)
  } else if (info.phase === 'wide') {
    if (info.reduced) {
      ctx.moveTo(ax, shY + 4)
      ctx.lineTo(ax - ah * 0.24, shY + 4)
      ctx.lineTo(ax - ah * 0.24, shY - ah * 0.18)
      ctx.moveTo(ax, shY + 4)
      ctx.lineTo(ax + ah * 0.24, shY + 4)
      ctx.lineTo(ax + ah * 0.24, shY - ah * 0.18)
    } else {
      ctx.moveTo(ax, shY + 4)
      ctx.lineTo(ax - ah * 0.44, shY + 4)
      ctx.moveTo(ax, shY + 4)
      ctx.lineTo(ax + ah * 0.44, shY + 4)
    }
  } else {
    ctx.moveTo(ax, shY + 4)
    ctx.lineTo(ax - ah * 0.14, headY - ah * 0.26)
    ctx.moveTo(ax, shY + 4)
    ctx.lineTo(ax + ah * 0.14, headY - ah * 0.26)
  }
  ctx.stroke()

  // Progress bar at bottom of example card
  const pbW = cardW - 28
  ctx.fillStyle = '#1e293b'
  ctx.beginPath()
  ctx.roundRect(cardX + 14, cardY + cardH - 22, pbW, 10, 5)
  ctx.fill()
  ctx.fillStyle = info.progress > 0 ? '#34d399' : color
  ctx.beginPath()
  ctx.roundRect(cardX + 14, cardY + cardH - 22, pbW * Math.min(1, info.progress), 10, 5)
  ctx.fill()
  ctx.restore()

  drawTopHud(
    ctx,
    rect,
    `CALIBRATING ${info.activeName}`,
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
    ctx.fillText('✋ HAND UP TO START', cx, cy - bannerH * 0.12)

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
    case 'pose-wall':
    case 'pose-copycat':
    case 'pose-memory':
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
  // In test mode always draw live skeletons so the tester sees exact joint positions;
  // in live camera mode the real person is visible so we only draw game-specific overlays.
  if (isTestMode) {
    drawLiveSkeleton(ctx, rect, frame, 'P1', P1_COLOR, 0.55)
    if (!rc.soloHud?.pureSolo) drawLiveSkeleton(ctx, rect, frame, 'P2', P2_COLOR, 0.55)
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

  switch (gameId) {
    case 'pose-wall':
      drawPoseWall(ctx, rect, state as PoseWallState, calibrations)
      break
    case 'laser-dodge':
      drawLaserDodge(ctx, rect, state as LaserState, calibrations)
      break
    case 'rhythm-strike':
      drawRhythmStrike(ctx, rect, state as RhythmState, calibrations)
      break
    case 'pose-copycat':
      drawPoseCopycat(ctx, rect, state as CopycatState, frame, calibrations)
      break
    case 'puppet-volley':
      drawPuppetVolley(ctx, rect, state as VolleyState, frame)
      break
    case 'avatar-brawl':
      drawAvatarBrawl(ctx, rect, state as BrawlState)
      break
    case 'lava-circle':
      drawLavaCircle(ctx, rect, state as LavaState, calibrations)
      break
    case 'punch-lines':
      drawPunchLines(ctx, rect, state as PunchState, calibrations)
      break
    case 'bug-smash':
      drawBugSmash(ctx, rect, state as BugState, calibrations)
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
  }

  rc.particles.updateAndDraw(ctx, rc.dtS)
  } finally {
    activeSoloHud = undefined
  }
}

function drawPoseWall(ctx: CanvasRenderingContext2D, rect: ContentRect, st: PoseWallState, cals: Record<Lane, Calibration>) {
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
    const skel = buildSkeleton(target.desc, dimsOf(cal), { x: cal.neutralHipX, y: cal.neutralHipY })
    const anchor = toScreen(rect, { x: cal.neutralHipX, y: cal.neutralHipY })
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

    // Live match badge
    const lx = rect.x + rect.w * (lane === 'P1' ? 0.25 : 0.75)
    ctx.save()
    ctx.fillStyle = 'rgba(8,13,24,0.8)'
    ctx.beginPath()
    ctx.roundRect(lx - 76, rect.y + rect.h * 0.88, 152, 34, 10)
    ctx.fill()
    ctx.fillStyle = ls.lastOutcome ? (ls.lastOutcome.passed ? '#34d399' : RED) : '#ffffff'
    ctx.font = '800 16px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const label = ls.lastOutcome
      ? ls.lastOutcome.passed
        ? `PASS +${ls.lastOutcome.points}`
        : 'MISS −1 ❤'
      : `${target.name}${ls.liveSim !== null ? ` · ${Math.round(ls.liveSim)}%` : ''}`
    ctx.fillText(label, lx, rect.y + rect.h * 0.88 + 17)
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

function drawLaserDodge(ctx: CanvasRenderingContext2D, rect: ContentRect, st: LaserState, cals: Record<Lane, Calibration>) {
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
      if (cue.kind === 'duck') {
        drawCuePill(ctx, rect, pos.x, pos.y - baseR - Math.max(26, rect.h * 0.045), '▼ DUCK!', GOLD)
      }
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

function drawPoseCopycat(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  st: CopycatState,
  frame: FrameInput | null,
  cals: Record<Lane, Calibration>,
) {
  drawCentreDivider(ctx, rect)
  const leaderColor = st.leader === 'P1' ? P1_COLOR : P2_COLOR

  if (st.phase === 'leader-hold') {
    drawLiveSkeleton(ctx, rect, frame, st.leader, leaderColor, 0.95)
    const holdProg = st.holdStartMs !== null ? Math.min(1, (st.timeMs - st.holdStartMs) / COPYCAT_TUNING.leaderHoldMs) : 0
    const lx = rect.x + rect.w * (st.leader === 'P1' ? 0.25 : 0.75)
    ctx.save()
    ctx.fillStyle = 'rgba(8,13,24,0.82)'
    ctx.beginPath()
    ctx.roundRect(lx - 110, rect.y + rect.h * 0.86, 220, 38, 10)
    ctx.fill()
    ctx.fillStyle = leaderColor
    ctx.fillRect(lx - 104, rect.y + rect.h * 0.86 + 28, 208 * holdProg, 6)
    ctx.fillStyle = '#ffffff'
    ctx.font = '800 15px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(holdProg > 0 ? 'HOLD STILL TO LOCK' : 'STRIKE A POSE', lx, rect.y + rect.h * 0.86 + 18)
    ctx.restore()
  }

  if ((st.phase === 'follower-copy' || st.phase === 'feedback') && st.lockedTarget) {
    const fCal = cals[st.follower]
    const targetSkel = buildSkeleton(st.lockedTarget, dimsOf(fCal), { x: fCal.neutralHipX, y: fCal.neutralHipY })
    ctx.save()
    ctx.strokeStyle = leaderColor
    ctx.setLineDash([10, 6])
    ctx.lineWidth = Math.max(4, 6 * rect.scale)
    ctx.lineCap = 'round'
    for (const [a, b] of BONES) {
      const pa = toScreen(rect, targetSkel[a])
      const pb = toScreen(rect, targetSkel[b])
      ctx.beginPath()
      ctx.moveTo(pa.x, pa.y)
      ctx.lineTo(pb.x, pb.y)
      ctx.stroke()
    }
    ctx.setLineDash([])
    ctx.restore()
    drawLiveSkeleton(ctx, rect, frame, st.follower, st.follower === 'P1' ? P1_COLOR : P2_COLOR, 0.9)
  }

  const copyWin = COPYCAT_TUNING.copyWindowMs[st.config.difficulty]
  const remS =
    st.phase === 'leader-hold'
      ? Math.max(1, Math.ceil((COPYCAT_TUNING.leaderTimeoutMs - (st.timeMs - st.phaseStartMs)) / 1000))
      : st.phase === 'follower-copy'
        ? Math.max(1, Math.ceil((copyWin - (st.timeMs - st.phaseStartMs)) / 1000))
        : 0

  // Clear upper-lane action banners telling each player when to LOCK vs when to COPY
  const holdPct =
    st.phase === 'leader-hold' && st.holdStartMs !== null
      ? Math.min(100, Math.round(((st.timeMs - st.holdStartMs) / COPYCAT_TUNING.leaderHoldMs) * 100))
      : 0

  const drawLaneBanner = (lane: Lane, text: string, borderColor: string, textColor = '#ffffff') => {
    const cx = rect.x + rect.w * (lane === 'P1' ? 0.25 : 0.75)
    const by = rect.y + rect.h * 0.185
    const bh = Math.max(38, rect.h * 0.062)
    const bw = rect.w * 0.42
    let fontSize = Math.round(bh * 0.42)
    ctx.save()
    ctx.font = `italic 900 ${fontSize}px "Arial Black", Impact, system-ui, sans-serif`
    while (fontSize > 12 && ctx.measureText(text).width > bw - 28) {
      fontSize -= 2
      ctx.font = `italic 900 ${fontSize}px "Arial Black", Impact, system-ui, sans-serif`
    }
    ctx.fillStyle = 'rgba(8, 13, 24, 0.92)'
    ctx.strokeStyle = borderColor
    ctx.lineWidth = Math.max(2.5, bh * 0.06)
    ctx.beginPath()
    ctx.roundRect(cx - bw / 2, by - bh / 2, bw, bh, bh * 0.28)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = textColor
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, cx, by + 1)
    ctx.restore()
  }

  if (st.phase === 'leader-hold') {
    drawLaneBanner(
      st.leader,
      holdPct > 0 ? `🔒 HOLD STILL TO LOCK (${holdPct}%)` : '❄ STRIKE A POSE TO LOCK',
      holdPct > 0 ? GOLD : leaderColor,
      holdPct > 0 ? GOLD : '#ffffff',
    )
    drawLaneBanner(st.follower, '👀 WAIT — WATCH TO COPY NEXT', 'rgba(148,163,184,0.55)', '#cbd5e1')
  } else if (st.phase === 'follower-copy') {
    drawLaneBanner(st.leader, '🔒 POSE LOCKED! (RELAX)', 'rgba(148,163,184,0.55)', '#cbd5e1')
    drawLaneBanner(
      st.follower,
      st.liveSim !== null ? `🎯 COPY THE POSE NOW! (${Math.round(st.liveSim)}%)` : '🎯 COPY THE POSE NOW!',
      st.follower === 'P1' ? P1_COLOR : P2_COLOR,
      GOLD,
    )
  } else {
    drawLaneBanner(st.leader, 'GET READY TO COPY NEXT!', leaderColor, '#cbd5e1')
    drawLaneBanner(st.follower, `SCORE +${st.lastTurnPoints} · SWAPPING!`, '#34d399', '#34d399')
  }

  if (st.phase === 'feedback' && st.lastCorrection) {
    const fx = rect.x + rect.w * (st.follower === 'P1' ? 0.25 : 0.75)
    ctx.save()
    ctx.fillStyle = 'rgba(8,13,24,0.88)'
    ctx.beginPath()
    ctx.roundRect(fx - 140, rect.y + rect.h * 0.84, 280, 46, 12)
    ctx.fill()
    ctx.fillStyle = GOLD
    ctx.font = '800 16px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(`+${st.lastTurnPoints} · ${st.lastCorrection}`, fx, rect.y + rect.h * 0.84 + 28)
    ctx.restore()
  }

  const p1Label =
    st.leader === 'P1'
      ? `❄ FREEZE · ${st.scores.P1}`
      : st.phase === 'follower-copy' && st.liveSim !== null
        ? `MATCH ${Math.round(st.liveSim)}%`
        : `WATCH · ${st.scores.P1}`
  const p2Label =
    st.leader === 'P2'
      ? `❄ FREEZE · ${st.scores.P2}`
      : st.phase === 'follower-copy' && st.liveSim !== null
        ? `MATCH ${Math.round(st.liveSim)}%`
        : `WATCH · ${st.scores.P2}`

  drawTopHud(
    ctx,
    rect,
    GAMES['pose-copycat'].title,
    p1Label,
    p2Label,
    remS > 0 ? `${remS}s · TURN ${st.turn + 1}/6` : `TURN ${st.turn + 1}/6`,
  )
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
) {
  const dir = f.facing
  const crouchDrop = f.pose.crouch * h * 0.16
  const hipY = floorY - h * 0.44 + crouchDrop
  const shY = hipY - h * 0.3
  const headY = shY - h * 0.14
  const leanX = f.pose.lean * h * 0.08 + (f.move === 'hitstun' ? -dir * h * 0.08 : 0)

  ctx.save()
  // Ground shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
  ctx.beginPath()
  ctx.ellipse(x, floorY + 4, h * 0.24, h * 0.05, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = Math.max(8, h * 0.07)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.shadowColor = color
  ctx.shadowBlur = 12

  // Legs
  const kickExt = f.move === 'kick' ? h * 0.48 : 0
  const backFootX = x - dir * h * 0.16
  const frontFootX = x + dir * (h * 0.18 + kickExt)
  const frontFootY = f.move === 'kick' ? hipY - h * 0.04 : floorY - f.pose.rFootY * h * 0.35
  ctx.beginPath()
  ctx.moveTo(x, hipY)
  ctx.lineTo(backFootX, floorY - f.pose.lFootY * h * 0.2)
  ctx.moveTo(x, hipY)
  ctx.lineTo(frontFootX, frontFootY)
  ctx.stroke()

  // Torso capsule
  ctx.beginPath()
  ctx.moveTo(x, hipY)
  ctx.lineTo(x + leanX, shY)
  ctx.stroke()

  // Head + visor
  ctx.fillStyle = '#0b1324'
  ctx.lineWidth = Math.max(4, h * 0.035)
  ctx.beginPath()
  ctx.arc(x + leanX, headY, h * 0.11, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  // Visor stripe showing facing direction
  ctx.fillStyle = color
  ctx.fillRect(x + leanX + (dir > 0 ? 0 : -h * 0.095), headY - h * 0.025, h * 0.095, h * 0.05)

  // Arms driven by live pose + attack extension
  ctx.lineWidth = Math.max(7, h * 0.06)
  const punchExt = f.move === 'punch' ? h * 0.42 : f.move === 'special' ? h * 0.56 : 0
  const leadHandX = f.blocking
    ? x + leanX + dir * h * 0.16
    : x + leanX + dir * (h * 0.2 + punchExt) + f.pose.rHandX * h * 0.12
  const leadHandY = f.blocking
    ? headY + h * 0.06
    : shY + h * 0.06 - (f.pose.rHandY - 0.6) * h * 0.25
  const guardHandX = f.blocking ? x + leanX + dir * h * 0.12 : x + leanX - dir * h * 0.12
  const guardHandY = f.blocking ? shY + h * 0.04 : shY + h * 0.12

  ctx.beginPath()
  ctx.moveTo(x + leanX, shY + h * 0.04)
  ctx.lineTo(guardHandX, guardHandY)
  ctx.moveTo(x + leanX, shY + h * 0.04)
  ctx.lineTo(leadHandX, leadHandY)
  ctx.stroke()

  // Boxing glove / energy fist on lead hand
  ctx.fillStyle = f.move === 'special' ? GOLD : '#ffffff'
  ctx.beginPath()
  ctx.arc(leadHandX, leadHandY, h * (f.move === 'special' ? 0.085 : 0.055), 0, Math.PI * 2)
  ctx.fill()

  // Special shockwave arc
  if (f.move === 'special') {
    ctx.strokeStyle = GOLD
    ctx.lineWidth = 6
    ctx.beginPath()
    ctx.arc(leadHandX + dir * 18, leadHandY, h * 0.22, dir > 0 ? -0.9 : Math.PI - 0.9, dir > 0 ? 0.9 : Math.PI + 0.9)
    ctx.stroke()
  }

  // Block shield dome
  if (f.blocking) {
    ctx.strokeStyle = color
    ctx.fillStyle = `${color}28`
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(x + leanX + dir * h * 0.14, shY + h * 0.08, h * 0.28, dir > 0 ? -1.2 : Math.PI - 1.2, dir > 0 ? 1.2 : Math.PI + 1.2)
    ctx.stroke()
    ctx.fill()
  }

  // Label above head
  ctx.shadowBlur = 0
  ctx.fillStyle = '#ffffff'
  ctx.font = '900 15px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(label, x + leanX, headY - h * 0.18)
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
  drawFighterAvatar(ctx, xToScreen(st.fighters.P1.x), floorY, figH, st.fighters.P1, P1_COLOR, 'P1')
  drawFighterAvatar(ctx, xToScreen(st.fighters.P2.x), floorY, figH, st.fighters.P2, P2_COLOR, 'P2')

  // Hit spark burst
  if (st.lastSpark && st.timeMs - st.lastSpark.atMs < 240) {
    const sx = xToScreen(st.lastSpark.x)
    const sy = floorY - figH * 0.62
    ctx.save()
    ctx.fillStyle = st.lastSpark.blocked ? '#38bdf8' : GOLD
    ctx.font = 'italic 900 24px "Arial Black", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(st.lastSpark.blocked ? 'BLOCK!' : 'POW!', sx, sy)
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

function drawLavaCircle(ctx: CanvasRenderingContext2D, rect: ContentRect, st: LavaState, cals: Record<Lane, Calibration>) {
  drawCentreDivider(ctx, rect)
  const erupting = st.phase === 'erupt' || st.phase === 'feedback'
  const showCircle = st.phase !== 'wait'

  for (const lane of activeLanes()) {
    const ls = st.lanes[lane]
    const cal = cals[lane]
    const centre = toScreen(rect, fromLocal(cal, ls.circleU, 0))
    const rx = LAVA_TUNING.radiusH * cal.H * rect.scale
    const ry = Math.max(16, rx * 0.28)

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
        drawCuePill(ctx, rect, lx, ly, 'SCORCHED!', RED)
      } else {
        drawCuePill(ctx, rect, lx, ly, erupting ? '🔥 JUMP OUTSIDE!' : '⚠ LAVA FORMING!', erupting ? RED : GOLD)
      }
      ctx.restore()
    }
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

function drawPunchLines(ctx: CanvasRenderingContext2D, rect: ContentRect, st: PunchState, cals: Record<Lane, Calibration>) {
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
        // Active stretching punch beam + glowing fist tip reaching to the middle
        ctx.strokeStyle = RED
        ctx.shadowColor = RED
        ctx.shadowBlur = 18
        ctx.lineWidth = Math.max(12, 18 * rect.scale)
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(startX, y)
        ctx.lineTo(tipX, y)
        ctx.stroke()

        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 4
        ctx.beginPath()
        ctx.moveTo(startX, y)
        ctx.lineTo(tipX, y)
        ctx.stroke()

        ctx.fillStyle = GOLD
        ctx.shadowColor = GOLD
        ctx.shadowBlur = 14
        ctx.beginPath()
        ctx.arc(tipX, y, Math.max(14, 20 * rect.scale), 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }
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

function drawBugSmash(ctx: CanvasRenderingContext2D, rect: ContentRect, st: BugState, cals: Record<Lane, Calibration>) {
  drawCentreDivider(ctx, rect)
  const durMs = st.config.timeLimitMs ?? BUG_TUNING.durationMs
  const remS = Math.max(0, Math.ceil((durMs - st.timeMs) / 1000))

  for (const lane of activeLanes()) {
    const ls = st.lanes[lane]
    const cal = cals[lane]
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

    if (ls.lastPopup && st.timeMs - ls.lastPopup.atMs < 650) {
      const pp = toScreen(rect, fromLocal(cal, ls.lastPopup.u, ls.lastPopup.v))
      ctx.save()
      ctx.fillStyle = ls.lastPopup.color
      ctx.font = 'italic 900 24px "Arial Black", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(ls.lastPopup.text, pp.x, pp.y - 18)
      ctx.restore()
    }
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
      const r = JUGGLE_TUNING.ballRadiusH * cal.H * rect.scale
      const tier = JUGGLE_TUNING.tiers[b.tier]
      ctx.save()
      ctx.fillStyle = tier.color
      ctx.strokeStyle = '#ffffff'
      ctx.shadowColor = tier.color
      ctx.shadowBlur = 14
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(p.x, p.y, Math.max(14, r), 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }
  }

  drawTopHud(
    ctx,
    rect,
    GAMES['sky-juggle'].title,
    `${st.lanes.P1.balls.length} BALLS`,
    `${st.lanes.P2.balls.length} BALLS`,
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
    const cal = cals.P1
    const baseDims = dimsOf(cal)
    const scale = Math.min((cellW * 0.84) / (cal.H * 1.02), ((cellH - labelH) * 0.86) / (cal.H * 1.02))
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

      // Draw large, clear pose skeleton inside cell
      const hip = { x: cx + cellW / 2, y: cy + (cellH - labelH) * 0.56 }
      const skel = buildSkeleton(
        pose.desc,
        {
          W: baseDims.W * scale,
          hipWidth: baseDims.hipWidth * scale,
          limbs: {
            upperArm: baseDims.limbs.upperArm * scale,
            forearm: baseDims.limbs.forearm * scale,
            thigh: baseDims.limbs.thigh * scale,
            shin: baseDims.limbs.shin * scale,
            torso: baseDims.limbs.torso * scale,
            neck: baseDims.limbs.neck * scale,
          },
        },
        hip,
      )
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
