import type { ContentRect } from '../core/transform'
import type { ReadyState } from '../core/readiness'
import type { GameId } from '../core/types'
import { getGameMeta, getLanguage, localizeCue, t as tr } from '../core/i18n'
import { drawLiveGameIntroDemo } from './intro-demos'

const P1 = '#22e5ff'
const P2 = '#84ff00'
const RED = '#ff3355'
const GOLD = '#ffd84d'

export const INTRO_DURATION_MS = 4000

const SHORT_SUB: Record<GameId, string> = {
  'pose-wall': 'Match the shape & hold still',
  'laser-dodge': 'Dodge red · Grab gold',
  'rhythm-strike': 'Hit rings on the beat',
  'puppet-volley': 'Keep it up · Over the net',
  'avatar-brawl': 'Move · Punch · Kick · Block',
  'lava-circle': 'Jump outside lava first!',
  'punch-lines': 'Jump · Crouch · Side-Dodge',
  'bug-smash': 'Smash bugs · Spare butterflies',
  'sky-juggle': 'Keep most balls in the air',
  'pose-memory': 'Memorize 6 poses · Recall them',
  'jump-tug': 'Jump fast to push the rope flag',
  'cyber-hoverboard': 'Lean left/right · Jump hurdles · Hit ramps',
  'fruit-slice': 'Swipe fast to slice fruit · Avoid bombs!',
  'goofy-dance': 'Watch the goofy dance · Remember & groove!',
  'freeze-statue': 'Sprint on Green · Freeze on Red!',
}

function drawTag(ctx: CanvasRenderingContext2D, x: number, y: number, rawText: string, color: string) {
  const text = localizeCue(rawText)
  ctx.save()
  ctx.font = '900 13px system-ui, sans-serif'
  const w = ctx.measureText(text).width + 18
  const h = 24
  ctx.fillStyle = 'rgba(8, 13, 24, 0.9)'
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(x - w / 2, y - h / 2, w, h, 8)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x, y + 0.5)
  ctx.restore()
}

function drawStick(
  ctx: CanvasRenderingContext2D,
  x: number,
  floorY: number,
  h: number,
  color: string,
  opts: {
    crouch?: number
    jumpY?: number
    lean?: number
    lArmAngle?: number
    rArmAngle?: number
    lForeAngle?: number
    rForeAngle?: number
    lLegSpread?: number
    rLegSpread?: number
    kickDir?: number
    punchDir?: number
    shield?: boolean
    dots?: readonly ('hands' | 'knees' | 'feet')[]
    ghost?: boolean
  } = {},
) {
  const crouch = opts.crouch ?? 0
  const jy = opts.jumpY ?? 0
  const lean = opts.lean ?? 0
  const hipY = floorY - h * (0.48 - crouch * 0.2) - jy
  const torsoLen = h * 0.3
  const shX = x + Math.sin(lean) * torsoLen
  const shY = hipY - Math.cos(lean) * torsoLen
  const headX = shX + Math.sin(lean) * h * 0.14
  const headY = shY - Math.cos(lean) * h * 0.14
  const upperArm = h * 0.16
  const foreArm = h * 0.16
  const legLen = h * 0.46
  const shHalf = h * 0.1
  const hipHalf = h * 0.065

  ctx.save()

  // Subtle floor shadow (shrinks when jumping)
  if (!opts.ghost) {
    const shScale = Math.max(0.35, 1 - jy / (h * 0.65))
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
    ctx.beginPath()
    ctx.ellipse(x, floorY + 2, h * 0.18 * shScale, h * 0.035 * shScale, 0, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = Math.max(4, h * 0.048)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (!opts.ghost) {
    ctx.shadowColor = color
    ctx.shadowBlur = 10
  }

  // Head + neon visor
  const headR = h * 0.09
  ctx.beginPath()
  ctx.arc(headX, headY, headR, 0, Math.PI * 2)
  if (!opts.ghost) {
    ctx.fillStyle = '#071124'
    ctx.fill()
  }
  ctx.stroke()
  if (!opts.ghost) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(headX - headR * 0.62, headY - headR * 0.22, headR * 1.24, headR * 0.38, headR * 0.18)
    ctx.fill()
  }

  // Torso + shoulders + hips
  ctx.beginPath()
  ctx.moveTo(shX - shHalf, shY)
  ctx.lineTo(shX + shHalf, shY)
  ctx.moveTo(shX, shY)
  ctx.lineTo(x, hipY)
  ctx.moveTo(x - hipHalf, hipY)
  ctx.lineTo(x + hipHalf, hipY)
  ctx.stroke()

  // Articulated 2-segment arms (upper arm + forearm)
  const la = opts.lArmAngle ?? -2.2
  const ra = opts.rArmAngle ?? -0.9
  const lfa = opts.lForeAngle ?? la + 0.22
  const rfa = opts.rForeAngle ?? ra - 0.22

  const lShX = shX - shHalf
  const rShX = shX + shHalf
  const lElbX = opts.punchDir && opts.punchDir < 0 ? lShX - upperArm * 1.05 : lShX + Math.cos(la) * upperArm
  const lElbY = opts.punchDir && opts.punchDir < 0 ? shY : shY - Math.sin(la) * upperArm
  const lx = opts.punchDir && opts.punchDir < 0 ? lElbX - foreArm * 1.1 : lElbX + Math.cos(lfa) * foreArm
  const ly = opts.punchDir && opts.punchDir < 0 ? shY : lElbY - Math.sin(lfa) * foreArm

  const rElbX = opts.punchDir && opts.punchDir > 0 ? rShX + upperArm * 1.05 : rShX + Math.cos(ra) * upperArm
  const rElbY = opts.punchDir && opts.punchDir > 0 ? shY : shY - Math.sin(ra) * upperArm
  const rx = opts.punchDir && opts.punchDir > 0 ? rElbX + foreArm * 1.1 : rElbX + Math.cos(rfa) * foreArm
  const ry = opts.punchDir && opts.punchDir > 0 ? shY : rElbY - Math.sin(rfa) * foreArm

  ctx.beginPath()
  ctx.moveTo(lShX, shY)
  ctx.lineTo(lElbX, lElbY)
  ctx.lineTo(lx, ly)
  ctx.moveTo(rShX, shY)
  ctx.lineTo(rElbX, rElbY)
  ctx.lineTo(rx, ry)
  ctx.stroke()

  // Articulated 2-segment legs (knees bend naturally during crouch & jump!)
  const ls = opts.lLegSpread ?? 0.22
  const rs = opts.rLegSpread ?? 0.22
  const lFootX = opts.kickDir && opts.kickDir < 0 ? x - legLen * 0.96 : x - legLen * ls
  const lFootY = opts.kickDir && opts.kickDir < 0 ? hipY + h * 0.02 : floorY - jy
  const rFootX = opts.kickDir && opts.kickDir > 0 ? x + legLen * 0.96 : x + legLen * rs
  const rFootY = opts.kickDir && opts.kickDir > 0 ? hipY + h * 0.02 : floorY - jy

  const kneeBend = crouch * h * 0.13 + (jy > 4 ? Math.min(h * 0.1, jy * 0.22) : 0)
  const lKneeX = (x - hipHalf + lFootX) / 2 - kneeBend
  const lKneeY = (hipY + lFootY) / 2 - (jy > 4 ? jy * 0.15 : 0)
  const rKneeX = (x + hipHalf + rFootX) / 2 + kneeBend
  const rKneeY = (hipY + rFootY) / 2 - (jy > 4 ? jy * 0.15 : 0)

  ctx.beginPath()
  ctx.moveTo(x - hipHalf, hipY)
  ctx.lineTo(lKneeX, lKneeY)
  ctx.lineTo(lFootX, lFootY)
  ctx.moveTo(x + hipHalf, hipY)
  ctx.lineTo(rKneeX, rKneeY)
  ctx.lineTo(rFootX, rFootY)
  ctx.stroke()

  // Compact glowing tracked-joint dots (matches actual gameplay indicators!)
  if (opts.dots && !opts.ghost) {
    ctx.shadowBlur = 6
    const dotR = Math.max(4, h * 0.042)
    const drawDot = (dx: number, dy: number) => {
      ctx.fillStyle = GOLD
      ctx.beginPath()
      ctx.arc(dx, dy, dotR, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(dx, dy, dotR * 0.42, 0, Math.PI * 2)
      ctx.fill()
    }
    if (opts.dots.includes('hands')) {
      drawDot(lx, ly)
      drawDot(rx, ry)
    }
    if (opts.dots.includes('knees')) {
      drawDot(lKneeX, lKneeY)
      drawDot(rKneeX, rKneeY)
    }
    if (opts.dots.includes('feet')) {
      drawDot(lFootX, lFootY)
      drawDot(rFootX, rFootY)
    }
  }

  if (opts.shield) {
    ctx.strokeStyle = color
    ctx.globalAlpha = 0.8
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(shX, (shY + hipY) / 2, h * 0.36, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v
}

function easeOutCubic(t: number): number {
  const c = clamp01(t)
  return 1 - (1 - c) * (1 - c) * (1 - c)
}

function easeInOutQuad(t: number): number {
  const c = clamp01(t)
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2
}

/** Smooth 0 -> 1 -> 0 envelope over [tStart, tEnd] with ramp-in and ramp-out. */
function smoothEnvelope(ms: number, tStart: number, tPeakIn: number, tPeakOut: number, tEnd: number): number {
  if (ms <= tStart || ms >= tEnd) return 0
  if (ms < tPeakIn) return easeInOutQuad((ms - tStart) / Math.max(1, tPeakIn - tStart))
  if (ms <= tPeakOut) return 1
  return 1 - easeInOutQuad((ms - tPeakOut) / Math.max(1, tEnd - tPeakOut))
}

function drawMiniLaserBeam(
  ctx: CanvasRenderingContext2D,
  lx0: number,
  lx1: number,
  y: number,
  mode: 'warn' | 'active',
  elapsedMs: number,
  stageH: number,
) {
  ctx.save()
  if (mode === 'active') {
    // Blazing red outer glow + white-hot core (matches drawLaserDodge in canvas.ts)
    ctx.strokeStyle = RED
    ctx.shadowColor = RED
    ctx.shadowBlur = 18
    ctx.lineWidth = Math.max(9, stageH * 0.032)
    ctx.beginPath()
    ctx.moveTo(lx0, y)
    ctx.lineTo(lx1, y)
    ctx.stroke()

    ctx.strokeStyle = '#ffffff'
    ctx.shadowBlur = 0
    ctx.lineWidth = Math.max(3, stageH * 0.01)
    ctx.beginPath()
    ctx.moveTo(lx0, y)
    ctx.lineTo(lx1, y)
    ctx.stroke()

    // Emitter flares on both sides
    const flareR = Math.max(5, stageH * 0.022)
    ctx.fillStyle = '#ffffff'
    ctx.shadowColor = RED
    ctx.shadowBlur = 12
    ctx.beginPath()
    ctx.arc(lx0 + 4, y, flareR, 0, Math.PI * 2)
    ctx.arc(lx1 - 4, y, flareR, 0, Math.PI * 2)
    ctx.fill()
  } else {
    // Pulsing warning corridor + thick dashed gold line + endpoint dots
    const pulse = 0.55 + 0.45 * Math.sin(elapsedMs * 0.018)
    const bandH = Math.max(18, stageH * 0.085)
    ctx.fillStyle = `rgba(255, 51, 85, ${(0.18 + 0.16 * pulse).toFixed(2)})`
    ctx.fillRect(lx0, y - bandH / 2, lx1 - lx0, bandH)

    ctx.strokeStyle = GOLD
    ctx.shadowColor = RED
    ctx.shadowBlur = 12
    ctx.setLineDash([12, 8])
    ctx.lineWidth = Math.max(4, stageH * 0.016)
    ctx.beginPath()
    ctx.moveTo(lx0, y)
    ctx.lineTo(lx1, y)
    ctx.stroke()
    ctx.setLineDash([])

    ctx.fillStyle = GOLD
    const dotR = Math.max(5, stageH * 0.02)
    ctx.beginPath()
    ctx.arc(lx0 + 8, y, dotR, 0, Math.PI * 2)
    ctx.arc(lx1 - 8, y, dotR, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

function drawMiniStepStrip(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sw: number,
  topY: number,
  bottomY: number,
  mode: 'warn' | 'active',
  elapsedMs: number,
) {
  ctx.save()
  const pulse = 0.55 + 0.45 * Math.sin(elapsedMs * 0.018)
  ctx.fillStyle =
    mode === 'active'
      ? 'rgba(255, 51, 85, 0.58)'
      : `rgba(255, 51, 85, ${(0.2 + 0.16 * pulse).toFixed(2)})`
  ctx.fillRect(sx, topY, sw, bottomY - topY)
  ctx.strokeStyle = mode === 'active' ? '#ffffff' : GOLD
  ctx.shadowColor = RED
  ctx.shadowBlur = 12
  ctx.lineWidth = mode === 'active' ? 3.5 : 2.5
  ctx.strokeRect(sx, topY, sw, bottomY - topY)
  ctx.restore()
}

function drawMiniGoldOrb(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  r: number,
  elapsedMs: number,
) {
  const pulse = 1 + 0.12 * Math.sin(elapsedMs * 0.014)
  ctx.save()
  ctx.fillStyle = 'rgba(255, 216, 77, 0.28)'
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 3.5
  ctx.shadowColor = GOLD
  ctx.shadowBlur = 16
  ctx.beginPath()
  ctx.arc(ox, oy, r * pulse, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.shadowBlur = 0
  ctx.fillStyle = GOLD
  ctx.font = `900 ${Math.max(14, Math.round(r * 1.15))}px system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('⚡', ox, oy + 1)
  ctx.restore()
}

function drawCounterattackBolt(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  prog: number,
) {
  const p = clamp01(prog)
  const headX = fromX + (toX - fromX) * easeOutCubic(p)
  const headY = fromY + (toY - fromY) * easeOutCubic(p) - Math.sin(p * Math.PI) * 24
  const tailP = Math.max(0, p - 0.35)
  const tailX = fromX + (toX - fromX) * easeOutCubic(tailP)
  const tailY = fromY + (toY - fromY) * easeOutCubic(tailP) - Math.sin(tailP * Math.PI) * 24

  ctx.save()
  // Jagged electric gold bolt from tail to head
  ctx.strokeStyle = GOLD
  ctx.shadowColor = GOLD
  ctx.shadowBlur = 18
  ctx.lineWidth = 6
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(tailX, tailY)
  const segs = 5
  for (let i = 1; i < segs; i++) {
    const f = i / segs
    const mx = tailX + (headX - tailX) * f
    const my = tailY + (headY - tailY) * f + (i % 2 === 0 ? -9 : 9)
    ctx.lineTo(mx, my)
  }
  ctx.lineTo(headX, headY)
  ctx.stroke()

  // Bright white inner core + glowing orb head
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 2.2
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(headX, headY, 7, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawMiniHitFx(
  ctx: CanvasRenderingContext2D,
  lx0: number,
  lx1: number,
  topY: number,
  bottomY: number,
  hitX: number,
  hitY: number,
  ageMs: number,
  pt: boolean,
) {
  const prog = clamp01(ageMs / 750)
  ctx.save()
  // Red lane impact flash
  ctx.fillStyle = `rgba(255, 51, 85, ${((1 - prog) * 0.32).toFixed(2)})`
  ctx.fillRect(lx0, topY, lx1 - lx0, bottomY - topY)

  // Expanding shockwave ring
  ctx.strokeStyle = `rgba(255, 51, 85, ${(1 - prog).toFixed(2)})`
  ctx.lineWidth = 4 * (1 - prog * 0.6)
  ctx.beginPath()
  ctx.arc(hitX, hitY, 12 + prog * 58, 0, Math.PI * 2)
  ctx.stroke()

  // Flying sparks
  const sparks = ['⚡', '💥', '⭐', '💫']
  ctx.font = '900 16px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.globalAlpha = 1 - prog
  for (let i = 0; i < sparks.length; i++) {
    const a = -Math.PI * 0.85 + i * 0.55
    const dist = 16 + prog * 56
    ctx.fillText(sparks[i], hitX + Math.cos(a) * dist, hitY + Math.sin(a) * dist)
  }
  ctx.globalAlpha = 1
  drawTag(ctx, (lx0 + lx1) / 2, topY + 28, pt ? '⚡ ATINGIDO! −1 ❤' : '⚡ ZAPPED! −1 ❤', RED)
  ctx.restore()
}

/**
 * Live-action gameplay simulation for Game 2 (Laser Dodge) inside the
 * initial instruction card: shows silhouettes actually playing a mini arena
 * with real telegraphs, glowing beams, dodges, gold orb grabs, counterattacks,
 * and a live HUD.
 */
function drawLaserDodgeLiveDemo(
  ctx: CanvasRenderingContext2D,
  stageX: number,
  stageY: number,
  stageW: number,
  stageH: number,
  elapsedMs: number,
  solo: boolean,
  pt: boolean,
) {
  const LOOP_MS = 10_000
  const T = elapsedMs % LOOP_MS
  const cx = stageX + stageW / 2
  const hudH = Math.max(26, Math.round(stageH * 0.115))
  const arenaTop = stageY + hudH + 6
  const floorY = stageY + stageH - Math.max(18, Math.round(stageH * 0.1))
  const figH = Math.min((floorY - arenaTop) * 0.68, stageW * (solo ? 0.28 : 0.23))
  const radius = Math.max(14, Math.round(stageW * 0.015))

  const p1LaneX0 = stageX + 6
  const p1LaneX1 = solo ? stageX + stageW - 6 : cx - 5
  const p1LaneW = p1LaneX1 - p1LaneX0
  const p1HomeX = (p1LaneX0 + p1LaneX1) / 2

  const p2LaneX0 = cx + 5
  const p2LaneX1 = stageX + stageW - 6
  const p2LaneW = p2LaneX1 - p2LaneX0
  const p2HomeX = (p2LaneX0 + p2LaneX1) / 2

  const p2Zapped = !solo && T >= 9050
  const p2HitAge = T >= 9050 && T < 9800 ? T - 9050 : -1
  const p2ShakeX =
    p2HitAge >= 0 && p2HitAge < 220
      ? Math.sin(p2HitAge * 0.14) * (1 - p2HitAge / 220) * 8
      : 0

  ctx.save()
  // Clip everything cleanly inside the instruction card stage
  ctx.beginPath()
  ctx.roundRect(stageX, stageY, stageW, stageH, radius)
  ctx.clip()

  // 1. Tactical dark arena gradient + subtle arcade grid
  const bgGrad = ctx.createLinearGradient(stageX, stageY, stageX, stageY + stageH)
  bgGrad.addColorStop(0, '#070d1d')
  bgGrad.addColorStop(1, '#0c162e')
  ctx.fillStyle = bgGrad
  ctx.fillRect(stageX, stageY, stageW, stageH)

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)'
  ctx.lineWidth = 1
  const gridStep = Math.max(24, Math.round(stageW / 24))
  for (let gx = stageX; gx < stageX + stageW; gx += gridStep) {
    ctx.beginPath()
    ctx.moveTo(gx, arenaTop)
    ctx.lineTo(gx, stageY + stageH)
    ctx.stroke()
  }
  for (let gy = arenaTop; gy < stageY + stageH; gy += gridStep) {
    ctx.beginPath()
    ctx.moveTo(stageX, gy)
    ctx.lineTo(stageX + stageW, gy)
    ctx.stroke()
  }

  // 2. Perspective neon floor mats (matching real arena playable zones)
  const drawFloorMat = (lx0: number, lx1: number, color: string, rgbaFill: string) => {
    const padX = (lx1 - lx0) * 0.1
    const topY = floorY - Math.max(10, stageH * 0.045)
    const botY = Math.min(stageY + stageH - 5, floorY + Math.max(14, stageH * 0.065))
    ctx.save()
    ctx.fillStyle = rgbaFill
    ctx.strokeStyle = color
    ctx.globalAlpha = 0.55
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(lx0 + padX * 1.4, topY)
    ctx.lineTo(lx1 - padX * 1.4, topY)
    ctx.lineTo(lx1 - padX * 0.5, botY)
    ctx.lineTo(lx0 + padX * 0.5, botY)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }
  drawFloorMat(p1LaneX0, p1LaneX1, P1, 'rgba(34, 229, 255, 0.12)')
  if (!solo) drawFloorMat(p2LaneX0, p2LaneX1, P2, 'rgba(132, 255, 0, 0.12)')

  // 3. Solidified metallic Cyan + Lime center divider (2P mode)
  if (!solo) {
    const divW = Math.max(6, Math.round(stageW * 0.008))
    ctx.fillStyle = '#0f172a'
    ctx.fillRect(cx - divW / 2, arenaTop, divW, stageY + stageH - arenaTop)
    ctx.strokeStyle = P1
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(cx - divW / 2, arenaTop)
    ctx.lineTo(cx - divW / 2, stageY + stageH)
    ctx.stroke()
    ctx.strokeStyle = P2
    ctx.beginPath()
    ctx.moveTo(cx + divW / 2, arenaTop)
    ctx.lineTo(cx + divW / 2, stageY + stageH)
    ctx.stroke()
  }

  // 4. Live Mini Top HUD (P1 hearts | Timer | P2 hearts or Solo dodges)
  ctx.fillStyle = 'rgba(6, 11, 24, 0.88)'
  ctx.fillRect(stageX, stageY, stageW, hudH)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(stageX, stageY + hudH)
  ctx.lineTo(stageX + stageW, stageY + hudH)
  ctx.stroke()

  const hudMidY = stageY + hudH / 2
  const hudFont = Math.max(11, Math.round(hudH * 0.44))
  const badgeW = Math.min(stageW * 0.28, 170)
  const badgeH = hudH * 0.72
  const badgeY = stageY + (hudH - badgeH) / 2

  // P1 HUD badge
  ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'
  ctx.strokeStyle = P1
  ctx.lineWidth = 1.8
  ctx.beginPath()
  ctx.roundRect(stageX + 10, badgeY, badgeW, badgeH, 6)
  ctx.fill()
  ctx.stroke()
  ctx.font = `900 ${hudFont}px system-ui, sans-serif`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = P1
  ctx.fillText(solo ? 'SOLO' : 'P1', stageX + 18, hudMidY)
  ctx.textAlign = 'right'
  ctx.fillStyle = '#ff5c7a'
  ctx.fillText('♥♥♥', stageX + 10 + badgeW - 8, hudMidY)

  // Center ticking match clock
  const remSec = 52 - Math.floor(T / 1000)
  ctx.fillStyle = '#f8fafc'
  ctx.textAlign = 'center'
  ctx.font = `900 ${Math.max(12, Math.round(hudH * 0.48))}px system-ui, sans-serif`
  ctx.fillText(`0:${String(remSec).padStart(2, '0')}`, cx, hudMidY)

  // Right HUD badge (P2 hearts or Solo dodge counter)
  const rBadgeX = stageX + stageW - 10 - badgeW
  ctx.fillStyle = p2HitAge >= 0 && p2HitAge < 400 ? 'rgba(255, 51, 85, 0.35)' : 'rgba(15, 23, 42, 0.92)'
  ctx.strokeStyle = solo ? GOLD : p2Zapped ? RED : P2
  ctx.lineWidth = 1.8
  ctx.beginPath()
  ctx.roundRect(rBadgeX, badgeY, badgeW, badgeH, 6)
  ctx.fill()
  ctx.stroke()
  ctx.font = `900 ${hudFont}px system-ui, sans-serif`
  if (solo) {
    const soloDodges = (T >= 1550 ? 1 : 0) + (T >= 3950 ? 1 : 0) + (T >= 6350 ? 1 : 0)
    ctx.textAlign = 'left'
    ctx.fillStyle = GOLD
    ctx.fillText(pt ? 'DESVIOS' : 'DODGES', rBadgeX + 8, hudMidY)
    ctx.textAlign = 'right'
    ctx.fillStyle = '#ffffff'
    ctx.fillText(`${soloDodges}`, rBadgeX + badgeW - 8, hudMidY)
  } else {
    ctx.textAlign = 'left'
    ctx.fillStyle = p2Zapped ? RED : '#ff5c7a'
    ctx.fillText(p2Zapped ? '♥♥♡' : '♥♥♥', rBadgeX + 8, hudMidY)
    ctx.textAlign = 'right'
    ctx.fillStyle = P2
    ctx.fillText('P2', rBadgeX + badgeW - 8, hudMidY)
  }

  // 5. P1 Live Gameplay Sequence (0–2.35s Duck | 2.45–4.75s Jump | 4.85–7.10s Step Left | 7.15–10s Grab Gold)
  const idleBreathe1 = Math.sin(elapsedMs * 0.0055) * 0.03
  const highBeamY = floorY - figH * 0.78
  const lowBeamY = floorY - figH * 0.16

  let p1X = p1HomeX
  let p1Crouch = Math.max(0, idleBreathe1)
  let p1JumpY = 0
  let p1Lean = 0
  let p1LArm = -2.15 + idleBreathe1 * 2
  let p1RArm = -0.95 - idleBreathe1 * 2
  let p1Spread = 0.22

  // P1 Phase A: High Red Laser -> Duck (0..2350ms)
  if (T < 1600) {
    const mode = T >= 1050 ? 'active' : 'warn'
    drawMiniLaserBeam(ctx, p1LaneX0 + 4, p1LaneX1 - 4, highBeamY, mode, elapsedMs, stageH)
    if (mode === 'warn') drawTag(ctx, p1HomeX, highBeamY - 26, pt ? '▼ BAIXA!' : '▼ DUCK!', GOLD)
  }
  const duck1 = smoothEnvelope(T, 550, 950, 1550, 1950)
  if (duck1 > 0) {
    p1Crouch = Math.max(p1Crouch, duck1 * 0.92)
    p1LArm = -2.15 + duck1 * 0.85
    p1RArm = -0.95 - duck1 * 0.85
    p1Spread = 0.22 + duck1 * 0.18
  }
  if (T >= 1580 && T < 2280) {
    drawTag(ctx, p1HomeX, arenaTop + 22, pt ? '✓ DESVIOU!' : '✓ DODGED!', '#34d399')
  }

  // P1 Phase B: Low Red Laser -> Jump (2450..4750ms)
  if (T >= 2450 && T < 4000) {
    const mode = T >= 3450 ? 'active' : 'warn'
    drawMiniLaserBeam(ctx, p1LaneX0 + 4, p1LaneX1 - 4, lowBeamY, mode, elapsedMs, stageH)
    if (mode === 'warn') drawTag(ctx, p1HomeX, lowBeamY - 30, pt ? '▲ SALTA!' : '▲ JUMP!', RED)
  }
  if (T >= 3000 && T < 3260) {
    // Brief pre-jump knee dip
    p1Crouch = Math.max(p1Crouch, Math.sin(((T - 3000) / 260) * Math.PI) * 0.28)
  } else if (T >= 3260 && T < 4140) {
    const jp = Math.sin(((T - 3260) / 880) * Math.PI)
    p1JumpY = jp * figH * 0.36
    p1LArm = -2.15 + jp * 3.8
    p1RArm = -0.95 + jp * 2.2
    p1Spread = 0.22 + jp * 0.14
  }
  if (T >= 3980 && T < 4680) {
    drawTag(ctx, p1HomeX, arenaTop + 22, pt ? '✓ DESVIOU!' : '✓ DODGED!', '#34d399')
  }

  // P1 Phase C: Vertical Red Laser on Right -> Step Left (4850..7100ms)
  if (T >= 4850 && T < 6400) {
    const mode = T >= 5850 ? 'active' : 'warn'
    const sx = p1HomeX - p1LaneW * 0.06
    const sw = p1LaneX1 - 8 - sx
    drawMiniStepStrip(ctx, sx, sw, arenaTop + 6, floorY + 8, mode, elapsedMs)
    if (mode === 'warn') drawTag(ctx, p1HomeX, arenaTop + 24, pt ? '◀ DESVIA ESQ!' : '◀ STEP LEFT!', GOLD)
  }
  const step1 = smoothEnvelope(T, 5200, 5650, 6350, 6800)
  if (step1 > 0) {
    p1X -= step1 * p1LaneW * 0.26
    p1Lean = -0.14 * step1
    p1LArm = -2.15 - step1 * 0.35
    p1RArm = -0.95 + step1 * 0.55
    p1Spread = 0.22 + step1 * 0.12
  }
  if (T >= 6380 && T < 7040) {
    drawTag(ctx, p1X, arenaTop + 22, pt ? '✓ DESVIOU!' : '✓ DODGED!', '#34d399')
  }

  // P1 Phase D: Gold Counterattack Orb -> Grab -> Bolt across divider (7150..10000ms)
  const orbX = p1HomeX + p1LaneW * (solo ? 0.18 : 0.24)
  const orbY = floorY - figH * 0.66
  const orbR = Math.max(13, figH * 0.125)
  const orbGrabbed = T >= 8000
  if (T >= 7150 && !orbGrabbed) {
    drawMiniGoldOrb(ctx, orbX, orbY, orbR, elapsedMs)
    drawTag(ctx, orbX, orbY - orbR - 18, pt ? '⚡ TOCA DOURADO!' : '⚡ GRAB GOLD!', GOLD)
  }
  const reach1 = smoothEnvelope(T, 7450, 7950, 8250, 8700)
  if (reach1 > 0) {
    p1X += reach1 * p1LaneW * (solo ? 0.11 : 0.14)
    p1Lean = 0.18 * reach1
    p1RArm = -0.95 + reach1 * 1.35 // reaches out horizontally right toward the orb!
    p1LArm = -2.15 - reach1 * 0.4
  }
  // Golden burst when P1 grabs orb
  if (T >= 8000 && T < 8550) {
    const bp = (T - 8000) / 550
    ctx.save()
    ctx.strokeStyle = GOLD
    ctx.lineWidth = 4 * (1 - bp)
    ctx.globalAlpha = 1 - bp
    ctx.beginPath()
    ctx.arc(orbX, orbY, orbR + bp * 42, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }
  if (T >= 8000 && T < 9350) {
    drawTag(
      ctx,
      p1HomeX,
      arenaTop + 24,
      solo ? (pt ? '+200 ⚡ BÓNUS!' : '+200 ⚡ BONUS!') : pt ? '⚡ CONTRA-ATAQUE!' : '⚡ COUNTERATTACK!',
      GOLD,
    )
  }

  // Draw P1 active silhouette
  drawStick(ctx, p1X, floorY, figH, P1, {
    crouch: p1Crouch,
    jumpY: p1JumpY,
    lean: p1Lean,
    lArmAngle: p1LArm,
    rArmAngle: p1RArm,
    lLegSpread: p1Spread,
    rLegSpread: p1Spread,
    dots: ['hands'],
  })

  // 6. P2 Live Gameplay Sequence (2P mode, staggered asynchronously!)
  if (!solo) {
    ctx.save()
    if (p2ShakeX !== 0) ctx.translate(p2ShakeX, 0)

    const idleBreathe2 = Math.sin(elapsedMs * 0.0055 + 1.8) * 0.03
    let p2X = p2HomeX
    let p2Crouch = Math.max(0, idleBreathe2)
    let p2JumpY = 0
    let p2Lean = 0
    let p2LArm = -2.15 + idleBreathe2 * 2
    let p2RArm = -0.95 - idleBreathe2 * 2
    let p2Spread = 0.22

    // P2 Phase A: Low Red Laser -> Jump (450..2750ms)
    if (T >= 450 && T < 2000) {
      const mode = T >= 1450 ? 'active' : 'warn'
      drawMiniLaserBeam(ctx, p2LaneX0 + 4, p2LaneX1 - 4, lowBeamY, mode, elapsedMs, stageH)
      if (mode === 'warn') drawTag(ctx, p2HomeX, lowBeamY - 30, pt ? '▲ SALTA!' : '▲ JUMP!', RED)
    }
    if (T >= 1000 && T < 1260) {
      p2Crouch = Math.max(p2Crouch, Math.sin(((T - 1000) / 260) * Math.PI) * 0.28)
    } else if (T >= 1260 && T < 2140) {
      const jp = Math.sin(((T - 1260) / 880) * Math.PI)
      p2JumpY = jp * figH * 0.36
      p2LArm = -2.15 + jp * 3.8
      p2RArm = -0.95 + jp * 2.2
      p2Spread = 0.22 + jp * 0.14
    }
    if (T >= 1980 && T < 2650) {
      drawTag(ctx, p2HomeX, arenaTop + 22, pt ? '✓ DESVIOU!' : '✓ DODGED!', '#34d399')
    }

    // P2 Phase B: Vertical Red Laser on Left -> Step Right (2900..5200ms)
    if (T >= 2900 && T < 4450) {
      const mode = T >= 3900 ? 'active' : 'warn'
      const sx = p2LaneX0 + 8
      const sw = p2HomeX + p2LaneW * 0.06 - sx
      drawMiniStepStrip(ctx, sx, sw, arenaTop + 6, floorY + 8, mode, elapsedMs)
      if (mode === 'warn') drawTag(ctx, p2HomeX, arenaTop + 24, pt ? 'DESVIA DIR! ▶' : 'STEP RIGHT ▶', GOLD)
    }
    const step2 = smoothEnvelope(T, 3250, 3700, 4400, 4850)
    if (step2 > 0) {
      p2X += step2 * p2LaneW * 0.26
      p2Lean = 0.14 * step2
      p2LArm = -2.15 - step2 * 0.55
      p2RArm = -0.95 + step2 * 0.35
      p2Spread = 0.22 + step2 * 0.12
    }
    if (T >= 4430 && T < 5080) {
      drawTag(ctx, p2X, arenaTop + 22, pt ? '✓ DESVIOU!' : '✓ DODGED!', '#34d399')
    }

    // P2 Phase C: High Red Laser -> Duck (5300..7500ms)
    if (T >= 5300 && T < 6800) {
      const mode = T >= 6250 ? 'active' : 'warn'
      drawMiniLaserBeam(ctx, p2LaneX0 + 4, p2LaneX1 - 4, highBeamY, mode, elapsedMs, stageH)
      if (mode === 'warn') drawTag(ctx, p2HomeX, highBeamY - 26, pt ? '▼ BAIXA!' : '▼ DUCK!', GOLD)
    }
    const duck2 = smoothEnvelope(T, 5800, 6180, 6750, 7150)
    if (duck2 > 0) {
      p2Crouch = Math.max(p2Crouch, duck2 * 0.92)
      p2LArm = -2.15 + duck2 * 0.85
      p2RArm = -0.95 - duck2 * 0.85
      p2Spread = 0.22 + duck2 * 0.18
    }
    if (T >= 6780 && T < 7420) {
      drawTag(ctx, p2HomeX, arenaTop + 22, pt ? '✓ DESVIOU!' : '✓ DODGED!', '#34d399')
    }

    // P2 Phase D: Fast Counterattack Laser from P1 -> Zaps P2! (8350..9850ms)
    if (T >= 8350 && T < 9480) {
      const mode = T >= 8950 ? 'active' : 'warn'
      drawMiniLaserBeam(ctx, p2LaneX0 + 4, p2LaneX1 - 4, highBeamY, mode, elapsedMs, stageH)
      if (mode === 'warn') drawTag(ctx, p2HomeX, highBeamY - 26, pt ? '⚡ A CHEGAR!' : '⚡ INCOMING!', RED)
    }
    if (p2HitAge >= 0) {
      // Recoil pose when zapped
      const recoil = Math.max(0, 1 - p2HitAge / 550)
      p2Lean = 0.22 * recoil
      p2LArm = 2.4
      p2RArm = 0.7
    }

    // Draw P2 active silhouette
    drawStick(ctx, p2X, floorY, figH, p2HitAge >= 0 && p2HitAge < 220 ? '#ff6680' : P2, {
      crouch: p2Crouch,
      jumpY: p2JumpY,
      lean: p2Lean,
      lArmAngle: p2LArm,
      rArmAngle: p2RArm,
      lLegSpread: p2Spread,
      rLegSpread: p2Spread,
      dots: ['hands'],
    })

    // P2 Hit Impact FX when zapped by P1's counterattack
    if (p2HitAge >= 0) {
      drawMiniHitFx(
        ctx,
        p2LaneX0,
        p2LaneX1,
        arenaTop,
        stageY + stageH,
        p2X,
        highBeamY,
        p2HitAge,
        pt,
      )
    }
    ctx.restore()

    // 7. Flying Gold Counterattack Lightning Bolt across the center divider (8000..8550ms)
    if (T >= 8000 && T < 8550) {
      drawCounterattackBolt(ctx, orbX, orbY, p2HomeX, highBeamY, (T - 8000) / 550)
    }
  }

  ctx.restore()
}

/**
 * Short animated How-to-Play demo with crisp, short action callout labels
 * shown before setup/calibration or on demand.
 */
export function drawGameIntro(
  ctx: CanvasRenderingContext2D,
  rect: ContentRect,
  gameId: GameId,
  elapsedMs: number,
  solo: boolean,
  readyState?: ReadyState,
) {
  const g = getGameMeta(gameId)
  const prog = Math.min(1, elapsedMs / INTRO_DURATION_MS)
  const cx = rect.x + rect.w / 2
  const cy = rect.y + rect.h / 2

  ctx.save()
  ctx.fillStyle = 'rgba(6, 11, 24, 0.88)'
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h)

  // Large, Retina-scaled How-to-Play card filling ~88% width × ~78% height
  const cw = rect.w * 0.88
  const ch = rect.h * 0.78
  const x0 = cx - cw / 2
  const y0 = cy - ch / 2 - rect.h * 0.03
  const pad = Math.max(20, Math.round(cw * 0.032))
  const headerH = Math.round(ch * 0.19)
  const footerH = Math.round(ch * 0.18)

  ctx.fillStyle = '#0f172a'
  ctx.strokeStyle = readyState?.countdownDigit ? GOLD : P1
  ctx.lineWidth = Math.max(4, Math.round(rect.h * 0.005))
  ctx.beginPath()
  ctx.roundRect(x0, y0, cw, ch, Math.max(20, Math.round(cw * 0.02)))
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#ffffff'
  ctx.font = `italic 900 ${Math.max(28, Math.round(ch * 0.078))}px "Arial Black", Impact, system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(g.title.toUpperCase(), cx, y0 + headerH * 0.42)

  ctx.fillStyle = '#cbd5e1'
  ctx.font = `700 ${Math.max(18, Math.round(ch * 0.042))}px system-ui, sans-serif`
  ctx.fillText(getLanguage() === 'pt' ? g.action : SHORT_SUB[gameId], cx, y0 + headerH * 0.78)

  const stageX = x0 + pad
  const stageY = y0 + headerH
  const stageW = cw - pad * 2
  const stageH = ch - headerH - footerH
  const stageR = Math.max(14, Math.round(cw * 0.015))

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(stageX, stageY, stageW, stageH, stageR)
  ctx.clip()
  ctx.translate(stageX, stageY)
  drawGamePreview(ctx, stageW, stageH, gameId, elapsedMs, solo)
  ctx.restore()

  const footerTop = y0 + ch - footerH
  if (readyState) {
    // Hand-up readiness & 3-2-1 countdown integrated directly into the big How-to-Play card!
    const p1Pct = Math.max(0, Math.min(1, readyState.lanes.P1.progress))
    const p2Pct = Math.max(0, Math.min(1, readyState.lanes.P2.progress))
    const combinedPct = solo ? p1Pct : (p1Pct + p2Pct) / 2
    const promptFont = Math.max(20, Math.round(footerH * 0.34))
    ctx.font = `italic 900 ${promptFont}px "Arial Black", Impact, system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (readyState.countdownDigit !== null) {
      ctx.fillStyle = GOLD
      ctx.shadowColor = GOLD
      ctx.shadowBlur = 18
      ctx.fillText(localizeCue(`STARTING IN ${readyState.countdownDigit}…`), cx, footerTop + footerH * 0.42)
      ctx.font = `italic 900 ${Math.round(stageH * 0.56)}px "Arial Black", Impact, system-ui, sans-serif`
      ctx.fillStyle = GOLD
      ctx.fillText(String(readyState.countdownDigit), cx, stageY + stageH * 0.52)
      ctx.shadowBlur = 0
    } else {
      const p1Ready = readyState.lanes.P1.latched
      const p2Ready = readyState.lanes.P2.latched
      const msg = solo
        ? p1Ready
          ? getLanguage() === 'pt'
            ? '✓ PRONTO!'
            : '✓ READY!'
          : `✋ ${tr('handUpToStart')}`
        : p1Ready && !p2Ready
          ? getLanguage() === 'pt'
            ? 'J1 PRONTO ✓  ·  ✋ J2 LEVANTA A MÃO!'
            : 'P1 READY ✓  ·  ✋ P2 RAISE HAND TO START!'
          : !p1Ready && p2Ready
            ? getLanguage() === 'pt'
              ? '✋ J1 LEVANTA A MÃO!  ·  J2 PRONTO ✓'
              : '✋ P1 RAISE HAND TO START!  ·  P2 READY ✓'
            : `✋ ${tr('bothHandsUpToStart')}`
      ctx.fillStyle = GOLD
      ctx.fillText(msg, cx, footerTop + footerH * 0.4)
    }

    const barW = cw - pad * 2
    const barH = Math.max(12, Math.round(footerH * 0.16))
    const barY = footerTop + footerH * 0.74
    ctx.fillStyle = '#1e293b'
    ctx.beginPath()
    ctx.roundRect(x0 + pad, barY, barW, barH, barH / 2)
    ctx.fill()
    ctx.fillStyle = readyState.countdownDigit !== null ? GOLD : P1
    ctx.beginPath()
    ctx.roundRect(x0 + pad, barY, barW * (readyState.countdownDigit !== null ? 1 : combinedPct), barH, barH / 2)
    ctx.fill()
  } else {
    const barW = cw - pad * 2
    const barH = Math.max(10, Math.round(footerH * 0.14))
    const barY = footerTop + footerH * 0.55
    ctx.fillStyle = '#1e293b'
    ctx.beginPath()
    ctx.roundRect(x0 + pad, barY, barW, barH, barH / 2)
    ctx.fill()
    ctx.fillStyle = P1
    ctx.beginPath()
    ctx.roundRect(x0 + pad, barY, barW * prog, barH, barH / 2)
    ctx.fill()
  }
  ctx.restore()
}

/**
 * Compact 16:9 live How-to-Play animation used on the landing page game cards,
 * VR Browse hero card, and each game's Choose / Rule Card screen.
 * Renders the full live-action mini-arena at a crisp virtual 640px width and
 * scales cleanly to any card dimension.
 */
export function drawGamePreview(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  gameId: GameId,
  elapsedMs: number,
  solo = false,
) {
  if (w <= 0 || h <= 0) return
  const safeMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0
  const pt = getLanguage() === 'pt'
  const scale = Math.min(w / 640, h / 360)
  const vW = w / scale
  const vH = h / scale

  ctx.save()
  ctx.scale(scale, scale)
  if (gameId === 'laser-dodge') {
    drawLaserDodgeLiveDemo(ctx, 0, 0, vW, vH, safeMs, solo, pt)
  } else {
    drawLiveGameIntroDemo(gameId, {
      ctx,
      stageX: 0,
      stageY: 0,
      stageW: vW,
      stageH: vH,
      elapsedMs: safeMs,
      solo,
      pt,
      drawStick,
      drawTag,
    })
  }
  ctx.restore()
}
