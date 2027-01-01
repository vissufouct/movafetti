import type { GameId } from '../core/types'

const P1 = '#22e5ff'
const P2 = '#84ff00'
const RED = '#ff3355'
const GOLD = '#ffd84d'
const LIME = '#a3e635'
const GREEN = '#34d399'
const PINK = '#f472b6'
const ORANGE = '#fb923c'

export type StickOpts = {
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
}

export type IntroDemoCtx = {
  ctx: CanvasRenderingContext2D
  stageX: number
  stageY: number
  stageW: number
  stageH: number
  elapsedMs: number
  solo: boolean
  pt: boolean
  drawStick: (ctx: CanvasRenderingContext2D, x: number, floorY: number, h: number, color: string, opts?: StickOpts) => void
  drawTag: (ctx: CanvasRenderingContext2D, x: number, y: number, rawText: string, color: string) => void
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

function smoothEnvelope(ms: number, tStart: number, tPeakIn: number, tPeakOut: number, tEnd: number): number {
  if (ms <= tStart || ms >= tEnd) return 0
  if (ms < tPeakIn) return easeInOutQuad((ms - tStart) / Math.max(1, tPeakIn - tStart))
  if (ms <= tPeakOut) return 1
  return 1 - easeInOutQuad((ms - tPeakOut) / Math.max(1, tEnd - tPeakOut))
}

type MiniArenaMetrics = {
  cx: number
  hudH: number
  arenaTop: number
  floorY: number
  figH: number
  p1LaneX0: number
  p1LaneX1: number
  p1LaneW: number
  p1HomeX: number
  p2LaneX0: number
  p2LaneX1: number
  p2LaneW: number
  p2HomeX: number
}

function beginMiniArena(
  d: IntroDemoCtx,
  opts: {
    splitLanes: boolean
    leftLabel: string
    leftValue: string
    leftColor?: string
    centerText: string
    rightLabel: string
    rightValue: string
    rightColor?: string
    rightFlash?: boolean
    showFloorMats?: boolean
  },
): MiniArenaMetrics {
  const { ctx, stageX, stageY, stageW, stageH, solo } = d
  const cx = stageX + stageW / 2
  const hudH = Math.max(26, Math.round(stageH * 0.115))
  const arenaTop = stageY + hudH + 6
  const floorY = stageY + stageH - Math.max(18, Math.round(stageH * 0.1))
  const split = opts.splitLanes && !solo
  const figH = Math.min((floorY - arenaTop) * 0.68, stageW * (split ? 0.23 : 0.27))
  const radius = Math.max(14, Math.round(stageW * 0.015))

  const p1LaneX0 = stageX + 6
  const p1LaneX1 = split ? cx - 5 : stageX + stageW - 6
  const p1LaneW = p1LaneX1 - p1LaneX0
  const p1HomeX = split ? (p1LaneX0 + p1LaneX1) / 2 : solo ? cx : stageX + stageW * 0.28

  const p2LaneX0 = cx + 5
  const p2LaneX1 = stageX + stageW - 6
  const p2LaneW = p2LaneX1 - p2LaneX0
  const p2HomeX = split ? (p2LaneX0 + p2LaneX1) / 2 : stageX + stageW * 0.72

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(stageX, stageY, stageW, stageH, radius)
  ctx.clip()

  // Tactical dark arena gradient + grid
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

  // Perspective neon floor mats
  if (opts.showFloorMats !== false) {
    const drawMat = (lx0: number, lx1: number, color: string, fill: string) => {
      const padX = (lx1 - lx0) * 0.1
      const topY = floorY - Math.max(10, stageH * 0.045)
      const botY = Math.min(stageY + stageH - 5, floorY + Math.max(14, stageH * 0.065))
      ctx.save()
      ctx.fillStyle = fill
      ctx.strokeStyle = color
      ctx.globalAlpha = 0.52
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
    if (split) {
      drawMat(p1LaneX0, p1LaneX1, P1, 'rgba(34, 229, 255, 0.11)')
      drawMat(p2LaneX0, p2LaneX1, P2, 'rgba(132, 255, 0, 0.11)')
    } else {
      drawMat(stageX + stageW * 0.06, stageX + stageW * 0.94, P1, 'rgba(34, 229, 255, 0.08)')
    }
  }

  // Solidified cyan+lime center divider for split-lane 2P games
  if (split) {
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

  // Live Mini Top HUD
  ctx.fillStyle = 'rgba(6, 11, 24, 0.88)'
  ctx.fillRect(stageX, stageY, stageW, hudH)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(stageX, stageY + hudH)
  ctx.lineTo(stageX + stageW, stageY + hudH)
  ctx.stroke()

  const hudMidY = stageY + hudH / 2
  const hudFont = Math.max(11, Math.round(hudH * 0.43))
  const badgeW = Math.min(stageW * 0.3, 185)
  const badgeH = hudH * 0.72
  const badgeY = stageY + (hudH - badgeH) / 2

  // Left badge
  ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'
  ctx.strokeStyle = opts.leftColor ?? P1
  ctx.lineWidth = 1.8
  ctx.beginPath()
  ctx.roundRect(stageX + 10, badgeY, badgeW, badgeH, 6)
  ctx.fill()
  ctx.stroke()
  ctx.font = `900 ${hudFont}px system-ui, sans-serif`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = opts.leftColor ?? P1
  ctx.fillText(opts.leftLabel, stageX + 18, hudMidY)
  ctx.textAlign = 'right'
  ctx.fillStyle = '#ffffff'
  ctx.fillText(opts.leftValue, stageX + 10 + badgeW - 8, hudMidY)

  // Center text
  ctx.fillStyle = '#f8fafc'
  ctx.textAlign = 'center'
  ctx.font = `900 ${Math.max(11, Math.round(hudH * 0.46))}px system-ui, sans-serif`
  ctx.fillText(opts.centerText, cx, hudMidY)

  // Right badge
  const rBadgeX = stageX + stageW - 10 - badgeW
  ctx.fillStyle = opts.rightFlash ? 'rgba(255, 51, 85, 0.35)' : 'rgba(15, 23, 42, 0.92)'
  ctx.strokeStyle = opts.rightColor ?? (solo ? GOLD : P2)
  ctx.lineWidth = 1.8
  ctx.beginPath()
  ctx.roundRect(rBadgeX, badgeY, badgeW, badgeH, 6)
  ctx.fill()
  ctx.stroke()
  ctx.font = `900 ${hudFont}px system-ui, sans-serif`
  ctx.textAlign = 'left'
  ctx.fillStyle = opts.rightColor ?? (solo ? GOLD : P2)
  ctx.fillText(opts.rightLabel, rBadgeX + 8, hudMidY)
  ctx.textAlign = 'right'
  ctx.fillStyle = '#ffffff'
  ctx.fillText(opts.rightValue, rBadgeX + badgeW - 8, hudMidY)

  return { cx, hudH, arenaTop, floorY, figH, p1LaneX0, p1LaneX1, p1LaneW, p1HomeX, p2LaneX0, p2LaneX1, p2LaneW, p2HomeX }
}

function drawBurstRing(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, prog: number, maxR = 44) {
  const p = clamp01(prog)
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(1.5, 4.5 * (1 - p))
  ctx.globalAlpha = 1 - p
  ctx.beginPath()
  ctx.arc(x, y, 8 + p * maxR, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()
}

// ============================================================================
// 1. POSE WALL
// ============================================================================
function drawPoseWallLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawStick, drawTag } = d
  const LOOP = 9000
  const T = elapsedMs % LOOP
  const wallIdx = Math.floor(T / 3000) as 0 | 1 | 2
  const wt = (T % 3000) / 3000

  const poses: readonly (StickOpts & { name: string })[] = [
    { name: pt ? 'ESTRELA' : 'STAR', lArmAngle: 2.35, rArmAngle: 0.78, lLegSpread: 0.44, rLegSpread: 0.44, crouch: 0 },
    { name: pt ? 'V AO ALTO' : 'OVERHEAD V', lArmAngle: 2.02, rArmAngle: 1.12, lLegSpread: 0.22, rLegSpread: 0.22, crouch: 0 },
    { name: pt ? 'AGACHAMENTO' : 'SQUAT', lArmAngle: 3.02, rArmAngle: 0.12, lLegSpread: 0.46, rLegSpread: 0.46, crouch: 0.85 },
  ]
  const cur = poses[wallIdx]
  const passed = wt > 0.74
  const p1Score = 190 + wallIdx * 96 + (passed ? 98 : 0)
  const p2Score = 178 + wallIdx * 91 + (passed ? 92 : 0)

  const m = beginMiniArena(d, {
    splitLanes: true,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `${p1Score}`,
    centerText: `${pt ? 'PAREDE' : 'WALL'} ${wallIdx + 1}/8`,
    rightLabel: solo ? (pt ? 'POSE' : 'POSE') : 'P2',
    rightValue: solo ? cur.name : `${p2Score}`,
  })

  const drawLaneWall = (laneX0: number, laneX1: number, homeX: number, color: string, lag: number, pts: number) => {
    const scale = 0.46 + 0.56 * easeOutCubic(Math.min(1, wt / 0.76))
    const wallW = (laneX1 - laneX0) * 0.82 * scale
    const wallH = (m.floorY - m.arenaTop) * 0.82 * scale
    const wallCx = homeX
    const wallCy = m.floorY - m.figH * 0.48
    const matched = wt > 0.26 + lag
    const blend = clamp01((wt - (0.18 + lag)) / 0.16)

    // Approaching translucent neon wall frame + cutout silhouette
    if (wt < 0.88) {
      ctx.save()
      const alpha = wt > 0.74 ? Math.max(0, 1 - (wt - 0.74) / 0.14) : 0.85
      ctx.globalAlpha = alpha
      ctx.fillStyle = passed ? 'rgba(52, 211, 153, 0.18)' : 'rgba(255, 216, 77, 0.1)'
      ctx.strokeStyle = passed ? GREEN : GOLD
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.roundRect(wallCx - wallW / 2, wallCy - wallH / 2, wallW, wallH, 12)
      ctx.fill()
      ctx.stroke()

      ctx.translate(wallCx, wallCy)
      ctx.scale(scale, scale)
      ctx.translate(-wallCx, -wallCy)
      drawStick(ctx, wallCx, m.floorY, m.figH * 1.05, passed ? GREEN : 'rgba(255, 216, 77, 0.7)', { ...cur, ghost: true })
      ctx.restore()
    }

    // Active player silhouette morphing smoothly into the target pose
    const lerp = (a: number, b: number) => a + (b - a) * easeInOutQuad(blend)
    drawStick(ctx, homeX, m.floorY, m.figH, color, {
      lArmAngle: lerp(-2.2, cur.lArmAngle ?? -2.2),
      rArmAngle: lerp(-0.9, cur.rArmAngle ?? -0.9),
      lLegSpread: lerp(0.22, cur.lLegSpread ?? 0.22),
      rLegSpread: lerp(0.22, cur.rLegSpread ?? 0.22),
      crouch: lerp(0, cur.crouch ?? 0),
      dots: ['hands', 'knees'],
    })

    if (passed) {
      drawBurstRing(ctx, homeX, wallCy, GREEN, (wt - 0.74) / 0.26, 62)
      drawTag(ctx, homeX, m.arenaTop + 24, `✓ PASS +${pts}!`, GREEN)
    } else if (matched) {
      drawTag(ctx, homeX, m.arenaTop + 24, pt ? '✓ SEGURA!' : '✓ HOLD STILL!', GOLD)
    } else {
      drawTag(ctx, homeX, m.arenaTop + 24, `${pt ? 'ENCAIXA' : 'MATCH'}: ${cur.name}`, color)
    }
  }

  drawLaneWall(m.p1LaneX0, m.p1LaneX1, m.p1HomeX, P1, 0, 98)
  if (!solo) drawLaneWall(m.p2LaneX0, m.p2LaneX1, m.p2HomeX, P2, 0.06, 92)
  ctx.restore()
}

// ============================================================================
// 3. RHYTHM STRIKE (Matches drawRhythmStrike in canvas.ts + fluid 120 BPM groove!)
// ============================================================================
function drawRhythmStrikeLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawStick, drawTag } = d
  const LOOP = 8000 // 4 strikes × 2000ms (120 BPM = 500ms/beat)
  const T = elapsedMs % LOOP
  const beatMs = 500
  const beatPhase = (elapsedMs % beatMs) / beatMs
  const beatPulse = Math.max(0, 1 - beatPhase * 2.8)

  const strikeIdx = Math.floor(T / 2000) as 0 | 1 | 2 | 3 // 0: R-Punch, 1: Kick, 2: L-Punch, 3: Overhead Clap!
  const st = (T % 2000) / 2000
  const hitAt = 0.68
  const hit = st >= hitAt
  const hitAge = hit ? (st - hitAt) / (1 - hitAt) : -1

  const p1Score = 900 + strikeIdx * 100 + (hit ? 100 : 0)
  const p2Score = 860 + strikeIdx * 100 + (st >= hitAt + 0.03 ? 80 : 0)

  const m = beginMiniArena(d, {
    splitLanes: true,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `${p1Score}`,
    centerText: `♪ 120 BPM`,
    rightLabel: solo ? 'STREAK' : 'P2',
    rightValue: solo ? `×${4 + strikeIdx + (hit ? 1 : 0)}` : `${p2Score}`,
  })

  // 1. Authentic Bottom Shared Beat Timeline (exact match to drawRhythmStrike in canvas.ts!)
  const lineY = d.stageY + d.stageH - 14
  const span = d.stageW * 0.42
  ctx.save()
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.42)'
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.moveTo(m.cx - span, lineY)
  ctx.lineTo(m.cx + span, lineY)
  ctx.stroke()

  // Sliding cyan & lime beat diamonds converging on the center diamond right at hitAt!
  for (let k = -1; k <= 1; k++) {
    const dtMs = k * 2000 + (hitAt * 2000 - (T % 2000))
    if (dtMs < -80 || dtMs > 1650) continue
    const frac = Math.max(0, dtMs / 1650)
    for (const dir of [-1, 1] as const) {
      const dx = m.cx + dir * frac * span
      ctx.fillStyle = dir < 0 ? P1 : P2
      ctx.shadowColor = dir < 0 ? P1 : P2
      ctx.shadowBlur = 8
      ctx.beginPath()
      ctx.moveTo(dx, lineY - 6)
      ctx.lineTo(dx + 6, lineY)
      ctx.lineTo(dx, lineY + 6)
      ctx.lineTo(dx - 6, lineY)
      ctx.closePath()
      ctx.fill()
    }
  }

  // Pulsing white center beat diamond
  const dSize = 7.5 * (1 + 0.38 * beatPulse)
  ctx.fillStyle = hit && hitAge < 0.35 ? GOLD : '#ffffff'
  ctx.shadowColor = hit && hitAge < 0.35 ? GOLD : '#ffffff'
  ctx.shadowBlur = 10
  ctx.beginPath()
  ctx.moveTo(m.cx, lineY - dSize)
  ctx.lineTo(m.cx + dSize, lineY)
  ctx.lineTo(m.cx, lineY + dSize)
  ctx.lineTo(m.cx - dSize, lineY)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  // 2. Per-Lane Fluid Boxer Bounce + Closing Gold Target Ring + Strike Impact
  const drawLaneRhythm = (homeX: number, color: string, mirror: 1 | -1, lag: number, isP1: boolean) => {
    const lt = clamp01((st - lag) / (1 - lag))
    const struck = lt >= hitAt
    const localHitAge = struck ? (lt - hitAt) / (1 - hitAt) : -1
    const baseR = Math.max(15, m.figH * 0.145)

    // Target position & glyph for each of the 4 moves (0: R-Punch, 1: Kick, 2: L-Punch, 3: Clap)
    const dir: 1 | -1 = strikeIdx === 2 ? ((-mirror) as 1 | -1) : mirror
    const isKick = strikeIdx === 1
    const isClap = strikeIdx === 3
    const tx = isClap ? homeX : homeX + dir * m.figH * 0.38
    const ty = isClap
      ? m.floorY - m.figH * 1.02
      : isKick
        ? m.floorY - m.figH * 0.36
        : m.floorY - m.figH * 0.7
    const glyph = isClap ? '👏' : isKick ? '👟' : '✊'

    // Closing GOLD approach ring over Cyan/Lime target ring (matches drawRhythmStrike!)
    if (!struck) {
      const approachFrac = clamp01(lt / hitAt)
      const ringR = baseR * (2.25 - 1.25 * approachFrac)
      ctx.save()
      ctx.fillStyle = 'rgba(8, 13, 24, 0.72)'
      ctx.strokeStyle = color
      ctx.shadowColor = color
      ctx.shadowBlur = 12
      ctx.lineWidth = 3.5
      ctx.beginPath()
      ctx.arc(tx, ty, baseR, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.strokeStyle = GOLD
      ctx.shadowColor = GOLD
      ctx.shadowBlur = 10
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(tx, ty, Math.max(baseR * 0.9, ringR), 0, Math.PI * 2)
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.fillStyle = '#ffffff'
      ctx.font = `900 ${Math.round(baseR * 1.05)}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(glyph, tx, ty + 1)
      ctx.restore()
    } else if (localHitAge >= 0 && localHitAge < 0.85) {
      drawBurstRing(ctx, tx, ty, isP1 ? GOLD : GREEN, localHitAge / 0.85, 52)
      // Golden/green impact flash stars
      ctx.save()
      ctx.globalAlpha = 1 - localHitAge / 0.85
      ctx.fillStyle = isP1 ? GOLD : GREEN
      ctx.font = '900 14px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (let i = 0; i < 4; i++) {
        const a = i * (Math.PI / 2) + 0.4
        const dist = 14 + localHitAge * 36
        ctx.fillText('✦', tx + Math.cos(a) * dist, ty + Math.sin(a) * dist)
      }
      ctx.restore()
    }

    // Smooth continuous fighter bounce + anticipation wind-up + explosive snap on the beat!
    const strikeEnv = smoothEnvelope(lt * 1000, hitAt * 1000 - 90, hitAt * 1000, hitAt * 1000 + 110, hitAt * 1000 + 280)
    const bounce = beatPulse * 0.12
    const sway = Math.sin(elapsedMs * 0.006 + (isP1 ? 0 : 1.2)) * 0.05

    // Guard fists stay up in an athletic ready stance between strikes (never hanging lifelessly!)
    let lArm = -2.35 + bounce * 0.8
    let lFore = -1.1
    let rArm = -0.8 - bounce * 0.8
    let rFore = -2.05
    let lean = sway
    let kickDir = 0
    let punchDir = 0

    if (isClap) {
      // Smooth overhead double-arm sweep into clap!
      lArm = -2.35 + strikeEnv * 4.2
      lFore = -1.1 + strikeEnv * 2.5
      rArm = -0.8 + strikeEnv * 2.1
      rFore = -2.05 + strikeEnv * 3.8
    } else if (isKick) {
      kickDir = strikeEnv > 0.3 ? dir : 0
      lean = -dir * strikeEnv * 0.22 // athletic counter-lean when kicking!
    } else {
      punchDir = strikeEnv > 0.3 ? dir : 0
      lean = dir * strikeEnv * 0.18
    }

    drawStick(ctx, homeX, m.floorY - 10, m.figH * 0.9, color, {
      crouch: 0.08 + bounce,
      lean,
      lArmAngle: lArm,
      lForeAngle: lFore,
      rArmAngle: rArm,
      rForeAngle: rFore,
      punchDir,
      kickDir,
      lLegSpread: 0.28,
      rLegSpread: 0.28,
      dots: ['hands', 'feet'],
    })

    if (struck && localHitAge < 0.85) {
      drawTag(
        ctx,
        homeX,
        m.arenaTop + 24,
        isP1 ? (pt ? `PERFEITO! ×${strikeIdx + 1}` : `PERFECT! ×${strikeIdx + 1}`) : pt ? 'BOM! +80' : 'GOOD! +80',
        isP1 ? GOLD : GREEN,
      )
    } else if (!struck) {
      const cue = isClap
        ? pt
          ? '👏 PALMAS NO RITMO!'
          : '👏 CLAP ON BEAT!'
        : isKick
          ? pt
            ? '👟 PONTAPÉ NO ANEL!'
            : '👟 KICK RING!'
          : pt
            ? '✊ SOCO NO ANEL!'
            : '✊ PUNCH RING!'
      drawTag(ctx, homeX, m.arenaTop + 24, cue, color)
    }
  }

  drawLaneRhythm(m.p1HomeX, P1, 1, 0, true)
  if (!solo) drawLaneRhythm(m.p2HomeX, P2, -1, 0.03, false)
  ctx.restore()
}

// ============================================================================
// 4. PUPPET VOLLEY
// ============================================================================
function drawPuppetVolleyLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, pt, drawStick, drawTag } = d
  const LOOP = 8000
  const T = elapsedMs % LOOP
  const scored = T >= 6800

  const m = beginMiniArena(d, {
    splitLanes: false,
    leftLabel: 'P1',
    leftValue: scored ? '4' : '3',
    centerText: pt ? 'PRIMEIRO A 5' : 'FIRST TO 5',
    rightLabel: 'P2',
    rightValue: '2',
    rightColor: P2,
    rightFlash: T >= 6800 && T < 7300,
  })

  const netTopY = m.floorY - m.figH * 0.56
  // Glowing neon volleyball net
  ctx.save()
  ctx.strokeStyle = P1
  ctx.shadowColor = P1
  ctx.shadowBlur = 12
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(m.cx, m.floorY)
  ctx.lineTo(m.cx, netTopY)
  ctx.stroke()
  ctx.shadowBlur = 0
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'
  ctx.lineWidth = 1.5
  for (let ny = netTopY + 10; ny < m.floorY; ny += 12) {
    ctx.beginPath()
    ctx.moveTo(m.cx - 5, ny)
    ctx.lineTo(m.cx + 5, ny)
    ctx.stroke()
  }
  ctx.restore()

  // Rally phases: 0..2200 P1->P2, 2200..4400 P2->P1, 4400..6800 P1 spike->P2 floor!
  let bx = m.p1HomeX
  let by = m.floorY - m.figH * 0.6
  if (T < 2200) {
    const p = T / 2200
    bx = m.p1HomeX + (m.p2HomeX - m.p1HomeX) * p
    by = m.floorY - m.figH * 0.58 - Math.sin(p * Math.PI) * m.figH * 0.68
  } else if (T < 4400) {
    const p = (T - 2200) / 2200
    bx = m.p2HomeX - (m.p2HomeX - m.p1HomeX) * p
    by = m.floorY - m.figH * 0.52 - Math.sin(p * Math.PI) * m.figH * 0.62
  } else if (T < 6800) {
    const p = (T - 4400) / 2400
    bx = m.p1HomeX + (m.p2HomeX + 34 - m.p1HomeX) * p
    by = m.floorY - m.figH * 0.55 * (1 - p) - Math.sin(p * Math.PI) * m.figH * 0.64
  } else {
    bx = m.p2HomeX + 34
    by = m.floorY - 12
  }

  // Ball glow + motion trail
  ctx.save()
  ctx.fillStyle = LIME
  ctx.shadowColor = LIME
  ctx.shadowBlur = 16
  ctx.beginPath()
  ctx.arc(bx, by, Math.max(11, m.figH * 0.1), 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.shadowBlur = 0
  ctx.beginPath()
  ctx.arc(bx - 3, by - 3, Math.max(3, m.figH * 0.03), 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // Second bonus gold ball during multi-ball rally (3400..7600)
  if (T >= 3400 && T < 7600) {
    const mp = ((T - 3400) % 2400) / 2400
    const b2x = m.p2HomeX - (m.p2HomeX - m.p1HomeX) * mp
    const b2y = m.floorY - m.figH * 0.54 - Math.sin(mp * Math.PI) * m.figH * 0.52
    ctx.save()
    ctx.fillStyle = GOLD
    ctx.shadowColor = GOLD
    ctx.shadowBlur = 14
    ctx.beginPath()
    ctx.arc(b2x, b2y, Math.max(9, m.figH * 0.082), 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  const p1Hit1 = smoothEnvelope(T, 0, 140, 260, 480)
  const p1Hit2 = smoothEnvelope(T, 4200, 4400, 4560, 4850)
  const p2Hit = smoothEnvelope(T, 2000, 2200, 2360, 2650)

  drawStick(ctx, m.p1HomeX, m.floorY, m.figH, P1, {
    rArmAngle: -0.9 + p1Hit1 * 2.1,
    kickDir: p1Hit2 > 0.35 ? 1 : 0,
    jumpY: p1Hit1 * 18,
    lean: (p1Hit1 + p1Hit2) * 0.14,
    dots: ['hands', 'knees', 'feet'],
  })

  drawStick(ctx, m.p2HomeX, m.floorY, m.figH, P2, {
    lArmAngle: -2.2 + p2Hit * 4.1,
    jumpY: p2Hit * 22,
    lean: -p2Hit * 0.14,
    dots: ['hands', 'knees', 'feet'],
  })

  if (scored) {
    drawBurstRing(ctx, bx, by, GOLD, (T - 6800) / 1200, 56)
    drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? '🏆 PONTO P1!' : '🏆 P1 POINT!', GOLD)
  } else if (T >= 3400) {
    drawTag(ctx, m.cx, m.arenaTop + 24, pt ? '⚡ VÁRIAS BOLAS!' : '⚡ MULTI-BALL!', GOLD)
  } else if (T < 2200) {
    drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? '✋ TOQUE POR CIMA!' : '✋ VOLLEY OVER!', P1)
  } else {
    drawTag(ctx, m.p2HomeX, m.arenaTop + 24, pt ? '🦶 DEVOLVE!' : '🦶 RETURN!', P2)
  }

  ctx.restore()
}

// ============================================================================
// 5. AVATAR BRAWL
// ============================================================================
function drawAvatarBrawlLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, pt, drawStick, drawTag } = d
  const LOOP = 8000
  const T = elapsedMs % LOOP

  const p2Hp = T < 1600 ? 100 : T < 5600 ? 84 : 62
  const p1Hp = 94
  const hit1 = T >= 1500 && T < 2100
  const block1 = T >= 3200 && T < 4400
  const kick1 = T >= 5450 && T < 6200

  const m = beginMiniArena(d, {
    splitLanes: false,
    leftLabel: 'P1 HP',
    leftValue: `${p1Hp}%`,
    centerText: `0:${String(48 - Math.floor(T / 1000)).padStart(2, '0')}`,
    rightLabel: 'P2 HP',
    rightValue: `${p2Hp}%`,
    rightColor: P2,
    rightFlash: hit1 || kick1,
  })

  // Avatars actively close in toward center and knock back slightly on hit
  const p1Advance = smoothEnvelope(T, 800, 1450, 1750, 2300) * 34 + smoothEnvelope(T, 4900, 5450, 5800, 6400) * 38
  const p2Knock = smoothEnvelope(T, 1500, 1750, 1950, 2500) * 24 + smoothEnvelope(T, 5500, 5800, 6100, 6800) * 34
  const p2Advance = smoothEnvelope(T, 3000, 3550, 3950, 4500) * 32

  const f1X = m.cx - m.figH * 0.62 + p1Advance
  const f2X = m.cx + m.figH * 0.62 - p2Advance + p2Knock

  drawStick(ctx, f1X, m.floorY, m.figH, P1, {
    punchDir: hit1 ? 1 : 0,
    kickDir: kick1 ? 1 : 0,
    shield: block1,
    lArmAngle: block1 ? 1.65 : -2.1,
    rArmAngle: block1 ? 1.45 : -0.9,
    lean: hit1 || kick1 ? 0.16 : 0,
    dots: ['hands', 'feet'],
  })

  drawStick(ctx, f2X, m.floorY, m.figH, hit1 || kick1 ? '#ff6680' : P2, {
    punchDir: T >= 3400 && T < 4100 ? -1 : 0,
    lean: hit1 || kick1 ? 0.2 : T >= 3400 && T < 4100 ? -0.15 : 0,
    dots: ['hands', 'feet'],
  })

  if (hit1) {
    drawBurstRing(ctx, (f1X + f2X) / 2, m.floorY - m.figH * 0.62, GOLD, (T - 1500) / 600, 44)
    drawTag(ctx, m.cx, m.arenaTop + 24, pt ? '👊 SOCO! −16' : '👊 PUNCH! −16', GOLD)
  } else if (block1) {
    drawBurstRing(ctx, f1X + 26, m.floorY - m.figH * 0.56, P1, ((T - 3400) % 600) / 600, 36)
    drawTag(ctx, f1X, m.arenaTop + 24, pt ? '🛡 BLOQUEIO!' : '🛡 BLOCKED!', P1)
  } else if (kick1) {
    drawBurstRing(ctx, (f1X + f2X) / 2, m.floorY - m.figH * 0.44, RED, (T - 5450) / 750, 52)
    drawTag(ctx, m.cx, m.arenaTop + 24, pt ? '💥 PONTAPÉ! −22' : '💥 POWER KICK! −22', RED)
  } else {
    drawTag(ctx, m.cx, m.arenaTop + 24, pt ? '⚔ AVANÇA E ATACA!' : '⚔ ADVANCE & STRIKE!', GOLD)
  }

  ctx.restore()
}

// ============================================================================
// 6. LAVA CIRCLE
// ============================================================================
function drawLavaCircleLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawStick, drawTag } = d
  const LOOP = 8000
  const T = elapsedMs % LOOP
  const round = T < 4000 ? 0 : 1
  const rt = (T % 4000) / 4000
  const erupt = rt >= 0.34
  const p1Escaped = rt >= 0.44
  const p2Escaped = rt >= 0.62

  const p1Pts = 2 + round + (p1Escaped ? 1 : 0)
  const p2Pts = 2

  const m = beginMiniArena(d, {
    splitLanes: true,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `${p1Pts}`,
    centerText: `${pt ? 'RONDA' : 'ROUND'} ${round + 3}`,
    rightLabel: solo ? (pt ? 'SEGURO' : 'SAFE') : 'P2',
    rightValue: solo ? `${p1Pts}` : `${p2Pts}`,
  })

  const drawLavaLane = (laneX0: number, laneX1: number, homeX: number, color: string, escaped: boolean, isFirst: boolean) => {
    const laneW = laneX1 - laneX0
    // 1/3 lane width lava circle (left/center/right third)
    const lavaX = round === 0 ? homeX : homeX - laneW * 0.24
    const safeX = round === 0 ? homeX + laneW * 0.3 : homeX + laneW * 0.24
    const lavaRx = laneW * 0.19
    const lavaRy = Math.max(12, d.stageH * 0.05)

    // Bubbling lava circle
    ctx.save()
    const pulse = 1 + 0.06 * Math.sin(elapsedMs * 0.018)
    ctx.fillStyle = erupt ? 'rgba(255, 68, 20, 0.62)' : 'rgba(255, 138, 31, 0.26)'
    ctx.strokeStyle = erupt ? '#ff4411' : GOLD
    ctx.shadowColor = '#ff4411'
    ctx.shadowBlur = erupt ? 18 : 8
    ctx.lineWidth = erupt ? 4.5 : 2.5
    ctx.beginPath()
    ctx.ellipse(lavaX, m.floorY + 2, lavaRx * pulse, lavaRy * pulse, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    if (erupt) {
      // Rising lava embers
      ctx.fillStyle = GOLD
      for (let i = 0; i < 4; i++) {
        const ep = ((elapsedMs * 0.002 + i * 0.27) % 1)
        const ex = lavaX + Math.sin(i * 2.1 + ep * 4) * lavaRx * 0.65
        const ey = m.floorY - ep * m.figH * 0.45
        ctx.globalAlpha = 1 - ep
        ctx.beginPath()
        ctx.arc(ex, ey, 3.5, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()

    // Jump arc out of lava
    const jumpStart = isFirst ? 0.32 : 0.48
    const jumpEnd = jumpStart + 0.22
    const moveP = clamp01((rt - jumpStart) / (jumpEnd - jumpStart))
    const px = lavaX + (safeX - lavaX) * easeInOutQuad(moveP)
    const jy = moveP > 0 && moveP < 1 ? Math.sin(moveP * Math.PI) * m.figH * 0.32 : 0

    drawStick(ctx, px, m.floorY, m.figH, color, {
      jumpY: jy,
      lean: moveP > 0 && moveP < 1 ? 0.16 : 0,
      dots: ['feet'],
    })

    if (escaped) {
      drawTag(
        ctx,
        px,
        m.arenaTop + 24,
        isFirst ? (pt ? '+1 PRIMEIRO FORA!' : '+1 FIRST OUT!') : pt ? '✓ SEGURO!' : '✓ SAFE!',
        isFirst ? GREEN : color,
      )
    } else {
      drawTag(ctx, homeX, m.arenaTop + 24, pt ? '🔥 SALTA FORA!' : '🔥 JUMP OUT!', erupt ? RED : GOLD)
    }
  }

  drawLavaLane(m.p1LaneX0, m.p1LaneX1, m.p1HomeX, P1, p1Escaped, true)
  if (!solo) drawLavaLane(m.p2LaneX0, m.p2LaneX1, m.p2HomeX, P2, p2Escaped, false)
  ctx.restore()
}

// ============================================================================
// 7. PUNCH LINES
// ============================================================================
function drawPunchLinesLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawStick, drawTag } = d
  const LOOP = 9000
  const T = elapsedMs % LOOP
  const p2HitAge = !solo && T >= 7350 && T < 8250 ? T - 7350 : -1
  const p2Hits = !solo && T >= 7350 ? 2 : 1

  const m = beginMiniArena(d, {
    splitLanes: true,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: pt ? '0 TOQUES' : '0 HITS',
    centerText: `0:${String(47 - Math.floor(T / 1000)).padStart(2, '0')}`,
    rightLabel: solo ? (pt ? 'DESVIOS' : 'DODGED') : 'P2',
    rightValue: solo ? `${(T >= 2200 ? 1 : 0) + (T >= 5200 ? 1 : 0) + (T >= 7800 ? 1 : 0)}` : `${p2Hits} ${pt ? 'TOQUES' : 'HITS'}`,
    rightFlash: p2HitAge >= 0 && p2HitAge < 400,
  })

  const drawPunchArm = (startX: number, endX: number, y: number, active: boolean) => {
    ctx.save()
    ctx.strokeStyle = active ? RED : GOLD
    ctx.shadowColor = RED
    ctx.shadowBlur = active ? 16 : 8
    ctx.lineWidth = active ? 10 : 4
    ctx.lineCap = 'round'
    if (!active) ctx.setLineDash([10, 8])
    ctx.beginPath()
    ctx.moveTo(startX, y)
    ctx.lineTo(endX, y)
    ctx.stroke()
    ctx.setLineDash([])
    // Boxing glove tip
    if (active) {
      const r = Math.max(12, m.figH * 0.115)
      ctx.fillStyle = RED
      ctx.beginPath()
      ctx.arc(endX, y, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = GOLD
      ctx.font = `900 ${Math.round(r * 1.15)}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('🥊', endX, y + 1)
    }
    ctx.restore()
  }

  // P1: 0..2900 High Punch (Duck) | 3000..5900 Low Punch (Jump) | 6000..9000 Half-Punch (Side-Dodge)
  let p1X = m.p1HomeX
  let p1Crouch = 0
  let p1Jump = 0
  if (T < 2900) {
    const py = m.floorY - m.figH * 0.76
    const ext = smoothEnvelope(T, 950, 1550, 1950, 2400)
    if (T < 950) {
      drawPunchArm(m.p1LaneX0 + 8, m.p1LaneX1 - 12, py, false)
      drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? '▼ BAIXA!' : '▼ DUCK!', GOLD)
    } else if (ext > 0.02) {
      drawPunchArm(m.p1LaneX0 + 8, m.p1LaneX0 + 8 + (m.p1LaneW - 20) * ext, py, true)
    }
    p1Crouch = smoothEnvelope(T, 700, 1100, 1950, 2400) * 0.92
    if (T >= 2000) drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? '✓ DESVIOU!' : '✓ DODGED!', GREEN)
  } else if (T < 5900) {
    const lt = T - 3000
    const py = m.floorY - m.figH * 0.2
    const ext = smoothEnvelope(lt, 950, 1550, 1950, 2400)
    if (lt < 950) {
      drawPunchArm(m.p1LaneX1 - 8, m.p1LaneX0 + 12, py, false)
      drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? '▲ SALTA!' : '▲ JUMP!', RED)
    } else if (ext > 0.02) {
      drawPunchArm(m.p1LaneX1 - 8, m.p1LaneX1 - 8 - (m.p1LaneW - 20) * ext, py, true)
    }
    if (lt >= 1050 && lt < 2050) p1Jump = Math.sin(((lt - 1050) / 1000) * Math.PI) * m.figH * 0.36
    if (lt >= 2000) drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? '✓ DESVIOU!' : '✓ DODGED!', GREEN)
  } else {
    const lt = T - 6000
    const py = m.floorY - m.figH * 0.56
    const ext = smoothEnvelope(lt, 900, 1500, 1900, 2400)
    const reach = m.p1LaneW * 0.62
    if (lt < 900) {
      drawPunchArm(m.p1LaneX0 + 8, m.p1LaneX0 + 8 + reach, py, false)
      drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? 'DESVIA DIR! ▶' : 'STEP RIGHT ▶', GOLD)
    } else if (ext > 0.02) {
      drawPunchArm(m.p1LaneX0 + 8, m.p1LaneX0 + 8 + reach * ext, py, true)
    }
    p1X += smoothEnvelope(lt, 650, 1050, 1950, 2450) * m.p1LaneW * 0.28
    if (lt >= 1950) drawTag(ctx, p1X, m.arenaTop + 24, pt ? '✓ DESVIOU!' : '✓ DODGED!', GREEN)
  }
  drawStick(ctx, p1X, m.floorY, m.figH, P1, { crouch: p1Crouch, jumpY: p1Jump, dots: ['hands'] })

  // P2: dodges first two, gets tagged by tip on 3rd!
  if (!solo) {
    const shakeX = p2HitAge >= 0 && p2HitAge < 220 ? Math.sin(p2HitAge * 0.14) * (1 - p2HitAge / 220) * 8 : 0
    ctx.save()
    if (shakeX !== 0) ctx.translate(shakeX, 0)
    let p2Crouch = 0
    let p2Jump = 0
    if (T >= 600 && T < 3500) {
      const lt = T - 600
      const py = m.floorY - m.figH * 0.2
      const ext = smoothEnvelope(lt, 950, 1550, 1950, 2400)
      if (lt < 950) drawPunchArm(m.p2LaneX0 + 8, m.p2LaneX1 - 12, py, false)
      else if (ext > 0.02) drawPunchArm(m.p2LaneX0 + 8, m.p2LaneX0 + 8 + (m.p2LaneW - 20) * ext, py, true)
      if (lt >= 1050 && lt < 2050) p2Jump = Math.sin(((lt - 1050) / 1000) * Math.PI) * m.figH * 0.35
    } else if (T >= 3600 && T < 6200) {
      const lt = T - 3600
      const py = m.floorY - m.figH * 0.76
      const ext = smoothEnvelope(lt, 850, 1450, 1850, 2300)
      if (lt < 850) drawPunchArm(m.p2LaneX1 - 8, m.p2LaneX0 + 12, py, false)
      else if (ext > 0.02) drawPunchArm(m.p2LaneX1 - 8, m.p2LaneX1 - 8 - (m.p2LaneW - 20) * ext, py, true)
      p2Crouch = smoothEnvelope(lt, 650, 1000, 1850, 2300) * 0.9
    } else if (T >= 6300) {
      const lt = T - 6300
      const py = m.floorY - m.figH * 0.56
      const ext = smoothEnvelope(lt, 700, 1150, 1450, 1950)
      if (lt < 700) drawPunchArm(m.p2LaneX1 - 8, m.p2HomeX, py, false)
      else if (ext > 0.02) drawPunchArm(m.p2LaneX1 - 8, m.p2LaneX1 - 8 - (m.p2LaneW * 0.54) * ext, py, true)
    }

    drawStick(ctx, m.p2HomeX, m.floorY, m.figH, p2HitAge >= 0 && p2HitAge < 260 ? '#ff6680' : P2, {
      crouch: p2Crouch,
      jumpY: p2Jump,
      lean: p2HitAge >= 0 ? -0.22 * (1 - p2HitAge / 900) : 0,
      dots: ['hands'],
    })
    if (p2HitAge >= 0) {
      drawBurstRing(ctx, m.p2HomeX, m.floorY - m.figH * 0.56, RED, p2HitAge / 900, 52)
      drawTag(ctx, m.p2HomeX, m.arenaTop + 24, pt ? '💥 ATINGIDO! +1' : '💥 PUNCHED! +1', RED)
    }
    ctx.restore()
  }
  ctx.restore()
}

// ============================================================================
// 8. BUG SMASH (Matches drawBugSmash in canvas.ts 1-to-1)
// ============================================================================
function drawBugSmashLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawStick, drawTag } = d
  const LOOP = 9000
  const T = elapsedMs % LOOP

  // P1 smashes: green bug at 1650ms (+10), gold bug at 3950ms (+25), low green bug with foot/hand at 6200ms (+10), spares butterfly trap!
  const p1Hit1 = T >= 1650
  const p1Hit2 = T >= 3950
  const p1Hit3 = T >= 6200
  // P2 smashes green bug at 2300ms (+10), then accidentally hits a red-ringed butterfly trap at 6650ms (-15)!
  const p2HitBug = !solo && T >= 2300
  const p2HitTrap = !solo && T >= 6650
  const p2TrapAge = p2HitTrap && T < 7550 ? T - 6650 : -1

  const p1Score = 50 + (p1Hit1 ? 10 : 0) + (p1Hit2 ? 25 : 0) + (p1Hit3 ? 10 : 0)
  const p2Score = 60 + (p2HitBug ? 10 : 0) - (p2HitTrap ? 15 : 0)
  const remSec = 48 - Math.floor(T / 1000)

  const m = beginMiniArena(d, {
    splitLanes: true,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `${p1Score}`,
    centerText: `${pt ? 'ONDA' : 'WAVE'} 2 · 0:${String(remSec).padStart(2, '0')}`,
    rightLabel: solo ? 'BUGS' : 'P2',
    rightValue: solo ? `${(p1Hit1 ? 1 : 0) + (p1Hit2 ? 1 : 0) + (p1Hit3 ? 1 : 0)}` : `${p2Score}`,
    rightFlash: p2TrapAge >= 0 && p2TrapAge < 420,
  })

  const critterR = Math.max(15, m.figH * 0.135)

  const drawRealBug = (x: number, y: number, isGold: boolean) => {
    ctx.save()
    ctx.fillStyle = isGold ? 'rgba(255, 216, 77, 0.30)' : 'rgba(52, 211, 153, 0.28)'
    ctx.strokeStyle = isGold ? GOLD : GREEN
    ctx.lineWidth = 3.5
    ctx.shadowColor = isGold ? GOLD : GREEN
    ctx.shadowBlur = 12
    ctx.beginPath()
    ctx.arc(x, y, critterR, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0
    ctx.font = `900 ${Math.round(critterR * 1.15)}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(isGold ? '🪲' : '🐛', x, y + 1)
    ctx.restore()
  }

  const drawRealButterflyTrap = (x: number, y: number) => {
    const pulse = 0.75 + 0.25 * Math.sin(elapsedMs * 0.015)
    ctx.save()
    // Pulsing red dashed hazard ring (exact match to drawBugSmash)
    ctx.strokeStyle = RED
    ctx.shadowColor = RED
    ctx.shadowBlur = 14
    ctx.setLineDash([7, 5])
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(x, y, critterR * (1.16 + 0.08 * pulse), 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.shadowBlur = 0

    // Magenta wings + butterfly icon
    ctx.fillStyle = PINK
    ctx.beginPath()
    ctx.ellipse(x - critterR * 0.44, y, critterR * 0.52, critterR * 0.68, -0.3, 0, Math.PI * 2)
    ctx.ellipse(x + critterR * 0.44, y, critterR * 0.52, critterR * 0.68, 0.3, 0, Math.PI * 2)
    ctx.fill()
    ctx.font = `900 ${Math.round(critterR * 1.05)}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('🦋', x, y + 1)
    ctx.restore()
  }

  const drawScorePop = (x: number, y: number, text: string, color: string, ageMs: number) => {
    const p = clamp01(ageMs / 700)
    ctx.save()
    ctx.globalAlpha = 1 - p
    ctx.fillStyle = color
    ctx.shadowColor = color
    ctx.shadowBlur = 10
    ctx.font = 'italic 900 18px "Arial Black", system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, x, y - 14 - p * 22)
    ctx.restore()
  }

  // ---- P1 LANE ----
  // Bug 1 (green 🐛 drifting in from right, smashed at 1650ms)
  const b1X = m.p1HomeX + m.figH * 0.38 - Math.max(0, 1650 - T) * 0.022
  const b1Y = m.floorY - m.figH * 0.66 + Math.sin(elapsedMs * 0.008) * 6
  if (!p1Hit1) {
    drawRealBug(b1X, b1Y, false)
  } else if (T < 2400) {
    drawBurstRing(ctx, b1X, b1Y, GREEN, (T - 1650) / 750, 44)
    drawScorePop(b1X, b1Y, '+10', GREEN, T - 1650)
  }

  // Bug 2 (gold 🪲 drifting high-left, smashed at 3950ms)
  const b2X = m.p1HomeX - m.figH * 0.34 + Math.sin(elapsedMs * 0.006) * 8
  const b2Y = m.floorY - m.figH * 0.8 + Math.cos(elapsedMs * 0.008) * 5
  if (T >= 2200 && !p1Hit2) {
    drawRealBug(b2X, b2Y, true)
  } else if (p1Hit2 && T < 4750) {
    drawBurstRing(ctx, b2X, b2Y, GOLD, (T - 3950) / 800, 50)
    drawScorePop(b2X, b2Y, '+25 ⚡', GOLD, T - 3950)
  }

  // Bug 3 (low green 🐛 near ankle/kick zone, smashed with kick at 6200ms)
  const b3X = m.p1HomeX + m.figH * 0.38
  const b3Y = m.floorY - m.figH * 0.34 + Math.sin(elapsedMs * 0.01) * 4
  if (T >= 4600 && !p1Hit3) {
    drawRealBug(b3X, b3Y, false)
  } else if (p1Hit3 && T < 6950) {
    drawBurstRing(ctx, b3X, b3Y, GREEN, (T - 6200) / 750, 44)
    drawScorePop(b3X, b3Y, '+10', GREEN, T - 6200)
  }

  // Butterfly trap drifting across P1 lane (5200..8800ms) -> P1 pulls hands down & spares it!
  if (T >= 5200) {
    const bp = (T - 5200) / 3600
    const bfx = m.p1LaneX0 + 24 + bp * (m.p1LaneW - 48)
    const bfy = m.floorY - m.figH * 0.68 - Math.sin(bp * Math.PI * 3) * 14
    drawRealButterflyTrap(bfx, bfy)
  }

  const p1SwatR = smoothEnvelope(T, 1400, 1650, 1800, 2080)
  const p1ReachL = smoothEnvelope(T, 3700, 3950, 4120, 4400)
  const p1KickR = smoothEnvelope(T, 5950, 6200, 6360, 6650)

  drawStick(ctx, m.p1HomeX, m.floorY, m.figH, P1, {
    punchDir: p1SwatR > 0.35 ? 1 : 0,
    kickDir: p1KickR > 0.35 ? 1 : 0,
    lArmAngle: p1ReachL > 0.05 ? -2.2 + p1ReachL * 4.5 : -2.2,
    lean: (p1SwatR + p1KickR) * 0.14 - p1ReachL * 0.12,
    dots: ['hands', 'feet'],
  })

  // ---- P2 LANE (2P mode) ----
  if (!solo) {
    const shakeX = p2TrapAge >= 0 && p2TrapAge < 220 ? Math.sin(p2TrapAge * 0.14) * (1 - p2TrapAge / 220) * 9 : 0
    ctx.save()
    if (shakeX !== 0) ctx.translate(shakeX, 0)

    // P2 green bug smashed at 2300ms
    const p2bX = m.p2HomeX - m.figH * 0.36
    const p2bY = m.floorY - m.figH * 0.66 + Math.sin(elapsedMs * 0.008 + 1) * 5
    if (!p2HitBug) {
      drawRealBug(p2bX, p2bY, false)
    } else if (T < 3050) {
      drawBurstRing(ctx, p2bX, p2bY, GREEN, (T - 2300) / 750, 44)
      drawScorePop(p2bX, p2bY, '+10', GREEN, T - 2300)
    }

    // P2 gold bug drifting high
    const p2gX = m.p2HomeX + m.figH * 0.24 + Math.cos(elapsedMs * 0.005) * 14
    const p2gY = m.floorY - m.figH * 0.82
    if (T >= 3200 && T < 5800) drawRealBug(p2gX, p2gY, true)

    // P2 butterfly trap drifts in & P2 accidentally swats it at 6650ms!
    const bf2X = m.p2HomeX + m.figH * 0.34
    const bf2Y = m.floorY - m.figH * 0.62 + Math.sin(elapsedMs * 0.01) * 5
    if (T >= 4800 && !p2HitTrap) {
      drawRealButterflyTrap(bf2X, bf2Y)
    }

    const p2SwatL = smoothEnvelope(T, 2050, 2300, 2450, 2750)
    const p2SwatTrap = smoothEnvelope(T, 6400, 6650, 6820, 7100)
    drawStick(ctx, m.p2HomeX, m.floorY, m.figH, p2TrapAge >= 0 && p2TrapAge < 260 ? '#ff6680' : P2, {
      punchDir: p2SwatL > 0.35 ? -1 : p2SwatTrap > 0.35 ? 1 : 0,
      lean: p2SwatTrap * 0.14 - p2SwatL * 0.12,
      dots: ['hands', 'feet'],
    })

    // Exact drawHitImpactFx-style red flash + sparks + TRAP! -15 pill
    if (p2TrapAge >= 0) {
      const prog = clamp01(p2TrapAge / 900)
      ctx.fillStyle = `rgba(255, 51, 85, ${((1 - prog) * 0.34).toFixed(2)})`
      ctx.fillRect(m.p2LaneX0, m.arenaTop, m.p2LaneW, d.stageY + d.stageH - m.arenaTop)
      drawBurstRing(ctx, bf2X, bf2Y, RED, prog, 56)
      const sparks = ['💥', '🦋', '⚡', '💫']
      ctx.font = '900 15px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.globalAlpha = 1 - prog
      for (let i = 0; i < sparks.length; i++) {
        const a = -Math.PI * 0.85 + i * 0.55
        const dist = 14 + prog * 48
        ctx.fillText(sparks[i], bf2X + Math.cos(a) * dist, bf2Y + Math.sin(a) * dist)
      }
      ctx.globalAlpha = 1
      drawTag(ctx, m.p2HomeX, m.arenaTop + 26, pt ? '💥 ARMADILHA! −15' : '💥 TRAP! −15', RED)
    }
    ctx.restore()
  }

  // Wave banner at start of loop, then clean action cue
  if (T < 1450) {
    drawTag(ctx, m.cx, m.arenaTop + 26, pt ? '🐛 ONDA 2! EVITA 🦋!' : '🐛 WAVE 2 SWARM! AVOID 🦋!', GOLD)
  } else if (T >= 7300) {
    drawTag(ctx, m.p1HomeX, m.arenaTop + 26, pt ? '✓ POUPA AS 🦋!' : '✓ SPARE 🦋 TRAPS!', PINK)
  }
  ctx.restore()
}

// ============================================================================
// 9. SKY JUGGLE (Matches drawSkyJuggle in canvas.ts + full-body tracked moves!)
// ============================================================================
function drawSkyJuggleLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawStick, drawTag } = d
  const LOOP = 9000
  const T = elapsedMs % LOOP
  const p1Extra = T >= 6600
  const remSec = 44 - Math.floor(T / 1000)

  const m = beginMiniArena(d, {
    splitLanes: true,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `🎈 ${p1Extra ? 4 : 3}`,
    centerText: `0:${String(remSec).padStart(2, '0')}`,
    rightLabel: solo ? (pt ? 'TOQUES' : 'BOUNCES') : 'P2',
    rightValue: solo ? `${5 + Math.floor(T / 1800)}` : `🎈 3`,
  })

  // Exact glossy party balloon renderer from drawSkyJuggle in canvas.ts
  const drawRealBalloon = (x: number, y: number, r: number, color: string, tilt: number, tapAgeMs: number, phase: number) => {
    const rx = r * 0.98
    const ry = r * 1.22
    const squash = tapAgeMs >= 0 && tapAgeMs < 260 ? Math.sin((tapAgeMs / 260) * Math.PI) * 0.18 : 0
    const sx = 1 + squash
    const sy = 1 - squash * 0.8

    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(tilt)

    // Wavy dangling balloon string
    const sway = Math.sin(elapsedMs * 0.006 + phase) * r * 0.24
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)'
    ctx.lineWidth = Math.max(1.8, r * 0.08)
    ctx.beginPath()
    ctx.moveTo(0, ry * sy + r * 0.15)
    ctx.bezierCurveTo(sway, ry * sy + r * 0.68, -sway * 0.8, ry * sy + r * 1.18, sway * 0.5, ry * sy + r * 1.65)
    ctx.stroke()

    // Balloon knot triangle
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, ry * sy - 1.5)
    ctx.lineTo(-r * 0.16, ry * sy + r * 0.2)
    ctx.lineTo(r * 0.16, ry * sy + r * 0.2)
    ctx.closePath()
    ctx.fill()

    // Glossy radial-gradient balloon body
    ctx.scale(sx, sy)
    const grad = ctx.createRadialGradient(-rx * 0.32, -ry * 0.34, rx * 0.12, 0, 0, ry * 1.05)
    grad.addColorStop(0, '#ffffff')
    grad.addColorStop(0.24, color)
    grad.addColorStop(1, color)
    ctx.fillStyle = grad
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
    ctx.shadowColor = color
    ctx.shadowBlur = 14
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    // Curved specular highlight
    ctx.shadowBlur = 0
    ctx.fillStyle = 'rgba(255, 255, 255, 0.58)'
    ctx.beginPath()
    ctx.ellipse(-rx * 0.34, -ry * 0.36, rx * 0.18, ry * 0.32, -0.45, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  const baseR = Math.max(11, m.figH * 0.098)
  const BIG = { r: baseR * 1.32, col: '#34d399' } // floaty emerald
  const MED = { r: baseR * 1.0, col: '#38bdf8' } // medium sky blue
  const SML = { r: baseR * 0.76, col: '#f472b6' } // lively pink

  // Helper for floaty balloon vertical arc (fast rise after tap, gentle floaty hover at apex!)
  const balloonArc = (cycleMs: number, periodMs: number) => {
    const p = ((cycleMs % periodMs) + periodMs) % periodMs
    const frac = p / periodMs
    return {
      lift: Math.sin(Math.pow(frac, 0.68) * Math.PI),
      tapAge: p < 280 ? p : -1,
    }
  }

  // ---- P1 FULL-BODY JUGGLING CHOREOGRAPHY ----
  // Move 1 (0..2200ms): Sidestep right + Right Hand High Tap on Big Emerald balloon (tap at 1100ms)
  // Move 2 (2200..4400ms): Center Jump Header on Medium Sky-Blue balloon (tap at 3300ms)
  // Move 3 (4400..6600ms): Low Left Foot Kick Save on Small Pink balloon near floor (tap at 5500ms)
  // Move 4 (6600..9000ms): Sidestep left + Left Hand Swipe on Big Emerald + 4th balloon floats in!
  const m1 = smoothEnvelope(T, 500, 1050, 1300, 1900)
  const m2 = smoothEnvelope(T, 2700, 3250, 3450, 4050)
  const m3 = smoothEnvelope(T, 4900, 5450, 5680, 6250)
  const m4 = smoothEnvelope(T, 7000, 7550, 7800, 8450)

  const p1X = m.p1HomeX + m1 * (m.p1LaneW * 0.16) - m3 * (m.p1LaneW * 0.08) - m4 * (m.p1LaneW * 0.16)
  const p1Jump = m2 * m.figH * 0.34 + m1 * m.figH * 0.1
  const p1Lean = m1 * 0.16 + m3 * 0.16 - m4 * 0.18
  const p1RArm = m1 > 0.05 ? -0.9 + m1 * 2.15 : m2 > 0.05 ? -0.9 + m2 * 1.4 : -0.95
  const p1LArm = m4 > 0.05 ? -2.2 + m4 * 4.15 : m2 > 0.05 ? -2.2 + m2 * 1.1 : -2.15

  drawStick(ctx, p1X, m.floorY, m.figH, P1, {
    jumpY: p1Jump,
    lean: p1Lean,
    rArmAngle: p1RArm,
    lArmAngle: p1LArm,
    kickDir: m3 > 0.38 ? -1 : 0,
    dots: ['hands', 'knees', 'feet'],
  })

  // P1 Balloon 1 (Big Emerald — tapped by right hand at 1100ms, then left hand at 7550ms)
  const b1 = balloonArc(T - 1100, 3225)
  const b1x = m.p1HomeX + Math.cos((T / LOOP) * Math.PI * 2 - 0.6) * (m.p1LaneW * 0.28)
  const b1y = m.floorY - m.figH * 0.72 - b1.lift * m.figH * 0.34
  drawRealBalloon(b1x, b1y, BIG.r, BIG.col, Math.sin(elapsedMs * 0.004) * 0.18, b1.tapAge, 0.2)
  if (b1.tapAge >= 0 && b1.tapAge < 260) drawBurstRing(ctx, b1x, b1y + BIG.r, BIG.col, b1.tapAge / 260, 28)

  // P1 Balloon 2 (Medium Sky-Blue — jumped & headered at 3300ms!)
  const b2 = balloonArc(T - 3300, 3600)
  const b2x = m.p1HomeX + Math.sin(elapsedMs * 0.0018) * (m.p1LaneW * 0.14)
  const b2y = m.floorY - m.figH * 0.92 - b2.lift * m.figH * 0.28
  drawRealBalloon(b2x, b2y, MED.r, MED.col, Math.cos(elapsedMs * 0.0045) * 0.2, b2.tapAge, 1.7)
  if (b2.tapAge >= 0 && b2.tapAge < 260) drawBurstRing(ctx, b2x, b2y + MED.r, MED.col, b2.tapAge / 260, 26)

  // P1 Balloon 3 (Small Lively Pink — drops low, saved by left foot kick at 5500ms!)
  const b3 = balloonArc(T - 5500, 3000)
  const b3x = m.p1HomeX - m.p1LaneW * 0.24 + Math.sin(elapsedMs * 0.003) * 10
  const b3y = m.floorY - m.figH * 0.36 - b3.lift * m.figH * 0.56
  drawRealBalloon(b3x, b3y, SML.r, SML.col, Math.sin(elapsedMs * 0.0055) * 0.24, b3.tapAge, 3.1)
  if (b3.tapAge >= 0 && b3.tapAge < 260) drawBurstRing(ctx, b3x, b3y + SML.r, SML.col, b3.tapAge / 260, 24)

  // 4th Balloon drifting in from top late in the loop!
  if (p1Extra) {
    const ep = clamp01((T - 6600) / 2400)
    const ex = m.p1HomeX + m.p1LaneW * 0.24 - ep * 12
    const ey = m.arenaTop + 14 + ep * m.figH * 0.45
    drawRealBalloon(ex, ey, MED.r * 0.92, GOLD, Math.sin(elapsedMs * 0.005) * 0.14, -1, 4.5)
  }

  // Contextual cue pill showing full-body versatility
  if (T < 2200) {
    drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? '✋ TOQUE DE MÃO!' : '✋ HAND TAP!', BIG.col)
  } else if (T < 4400) {
    drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? '▲ CABECEIA!' : '▲ JUMP HEADER!', MED.col)
  } else if (T < 6600) {
    drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? '🦶 SALVA COM O PÉ!' : '🦶 FOOT KICK SAVE!', SML.col)
  } else {
    drawTag(ctx, m.p1HomeX, m.arenaTop + 24, pt ? '🎈 USA O CORPO TODO!' : '🎈 USE FULL BODY!', GOLD)
  }

  // ---- P2 LANE (2P mode, staggered full-body juggling!) ----
  if (!solo) {
    const p2Kick = smoothEnvelope(T, 1600, 2150, 2380, 2950)
    const p2Jump = smoothEnvelope(T, 4500, 5050, 5300, 5900)
    const p2Swipe = smoothEnvelope(T, 6900, 7450, 7700, 8300)
    const p2X = m.p2HomeX - p2Swipe * (m.p2LaneW * 0.14) + p2Kick * (m.p2LaneW * 0.08)

    drawStick(ctx, p2X, m.floorY, m.figH, P2, {
      jumpY: p2Jump * m.figH * 0.3,
      lean: -p2Kick * 0.14 - p2Swipe * 0.14,
      lArmAngle: p2Jump > 0.05 ? -2.2 + p2Jump * 4.0 : p2Swipe > 0.05 ? -2.2 + p2Swipe * 4.1 : -2.15,
      rArmAngle: p2Jump > 0.05 ? -0.9 + p2Jump * 2.1 : -0.95,
      kickDir: p2Kick > 0.38 ? 1 : 0,
      dots: ['hands', 'knees', 'feet'],
    })

    const pb1 = balloonArc(T - 5050, 3400)
    const pb1x = m.p2HomeX - m.p2LaneW * 0.18 + Math.sin(elapsedMs * 0.0022) * 14
    const pb1y = m.floorY - m.figH * 0.78 - pb1.lift * m.figH * 0.34
    drawRealBalloon(pb1x, pb1y, BIG.r, BIG.col, Math.cos(elapsedMs * 0.004) * 0.18, pb1.tapAge, 2.2)

    const pb2 = balloonArc(T - 7450, 3200)
    const pb2x = m.p2HomeX + Math.sin(elapsedMs * 0.0026 + 1) * (m.p2LaneW * 0.2)
    const pb2y = m.floorY - m.figH * 0.76 - pb2.lift * m.figH * 0.32
    drawRealBalloon(pb2x, pb2y, MED.r, MED.col, Math.sin(elapsedMs * 0.0042) * 0.2, pb2.tapAge, 3.8)

    const pb3 = balloonArc(T - 2150, 2900)
    const pb3x = m.p2HomeX + m.p2LaneW * 0.24
    const pb3y = m.floorY - m.figH * 0.36 - pb3.lift * m.figH * 0.54
    drawRealBalloon(pb3x, pb3y, SML.r, SML.col, Math.cos(elapsedMs * 0.0052) * 0.22, pb3.tapAge, 5.1)
    if (pb3.tapAge >= 0 && pb3.tapAge < 260) drawBurstRing(ctx, pb3x, pb3y + SML.r, SML.col, pb3.tapAge / 260, 24)
  }
  ctx.restore()
}

// ============================================================================
// 10. POSE MEMORY
// ============================================================================
function drawPoseMemoryLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawStick, drawTag } = d
  const LOOP = 9000
  const T = elapsedMs % LOOP
  const studying = T < 3800
  const recallIdx = T < 5600 ? 0 : T < 7300 ? 1 : 2
  const recalled = studying ? 0 : recallIdx + 1

  const m = beginMiniArena(d, {
    splitLanes: false,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `${recalled}/6`,
    centerText: studying ? (pt ? 'MEMORIZA!' : 'MEMORIZE!') : pt ? 'REPETE!' : 'RECALL!',
    rightLabel: solo ? (pt ? 'FASE' : 'PHASE') : 'P2',
    rightValue: solo ? (studying ? '1/2' : '2/2') : `${Math.max(0, recalled - 1)}/6`,
  })

  const miniPoses: readonly StickOpts[] = [
    { lArmAngle: 2.35, rArmAngle: 0.78, lLegSpread: 0.42, rLegSpread: 0.42 },
    { lArmAngle: 2.02, rArmAngle: 1.12 },
    { lArmAngle: 3.05, rArmAngle: 0.08, crouch: 0.75 },
    { lArmAngle: 2.6, rArmAngle: -0.9 },
    { lArmAngle: -2.2, rArmAngle: 0.5 },
    { lArmAngle: 1.85, rArmAngle: 1.25, crouch: 0.5 },
  ]

  // Compact 6-card memory rack at top-center of arena
  const cardW = Math.min(54, d.stageW * 0.075)
  const cardH = Math.min(46, d.stageH * 0.17)
  const gap = 8
  const rackW = 6 * cardW + 5 * gap
  const rackX = m.cx - rackW / 2
  const rackY = m.arenaTop + 8

  for (let i = 0; i < 6; i++) {
    const x = rackX + i * (cardW + gap)
    const revealed = studying || i < recalled
    const highlight = (studying && Math.floor(T / 600) % 6 === i) || (!studying && i === recalled - 1)
    ctx.save()
    ctx.fillStyle = !studying && i < recalled ? 'rgba(52, 211, 153, 0.22)' : 'rgba(15, 23, 42, 0.92)'
    ctx.strokeStyle = !studying && i < recalled ? GREEN : highlight ? GOLD : P1
    ctx.lineWidth = highlight ? 2.8 : 1.8
    ctx.beginPath()
    ctx.roundRect(x, rackY, cardW, cardH, 8)
    ctx.fill()
    ctx.stroke()
    if (revealed) {
      drawStick(ctx, x + cardW / 2, rackY + cardH - 5, cardH * 0.74, !studying && i < recalled ? GREEN : P1, {
        ...miniPoses[i],
        ghost: true,
      })
    } else {
      ctx.fillStyle = '#94a3b8'
      ctx.font = '900 18px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('?', x + cardW / 2, rackY + cardH / 2 + 1)
    }
    ctx.restore()
  }

  const activePose = studying ? {} : miniPoses[recallIdx]
  drawStick(ctx, m.p1HomeX, m.floorY, m.figH * 0.9, P1, { ...activePose, dots: ['hands', 'knees'] })
  if (!solo) drawStick(ctx, m.p2HomeX, m.floorY, m.figH * 0.9, P2, { ...activePose, dots: ['hands', 'knees'] })

  drawTag(
    ctx,
    m.cx,
    rackY + cardH + 18,
    studying ? (pt ? '👀 MEMORIZA AS 6 POSES!' : '👀 MEMORIZE 6 POSES!') : pt ? `✓ POSE #${recalled} LEMBRADA!` : `✓ POSE #${recalled} RECALLED!`,
    studying ? GOLD : GREEN,
  )
  ctx.restore()
}

// ============================================================================
// 11. JUMP TUG
// ============================================================================
function drawJumpTugLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawStick, drawTag } = d
  const LOOP = 8000
  const T = elapsedMs % LOOP
  const push = Math.sin((T / LOOP) * Math.PI) * 0.65 // P1 pushes flag steadily right!

  const m = beginMiniArena(d, {
    splitLanes: false,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `${12 + Math.floor(T / 380)} ${pt ? 'SALTOS' : 'JUMPS'}`,
    centerText: `0:${String(43 - Math.floor(T / 1000)).padStart(2, '0')}`,
    rightLabel: solo ? (pt ? 'META' : 'GOAL') : 'P2',
    rightValue: solo ? `${Math.round(50 + push * 50)}%` : `${10 + Math.floor(T / 520)} ${pt ? 'SALTOS' : 'JUMPS'}`,
    rightColor: solo ? GOLD : P2,
  })

  // Neon tug rope + win markers + glowing gold flag
  const ropeY = m.arenaTop + 30
  const ropeX0 = d.stageX + 36
  const ropeX1 = d.stageX + d.stageW - 36
  const flagX = m.cx + push * ((ropeX1 - ropeX0) * 0.42)

  ctx.save()
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'
  ctx.lineWidth = 6
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(ropeX0, ropeY)
  ctx.lineTo(ropeX1, ropeY)
  ctx.stroke()

  // Colored progress pull bar
  ctx.strokeStyle = P1
  ctx.shadowColor = P1
  ctx.shadowBlur = 12
  ctx.lineWidth = 6
  ctx.beginPath()
  ctx.moveTo(m.cx, ropeY)
  ctx.lineTo(flagX, ropeY)
  ctx.stroke()
  ctx.shadowBlur = 0

  // End goal markers
  ctx.fillStyle = P1
  ctx.fillRect(ropeX0 - 3, ropeY - 12, 6, 24)
  ctx.fillStyle = P2
  ctx.fillRect(ropeX1 - 3, ropeY - 12, 6, 24)

  // Gold tug flag
  ctx.fillStyle = GOLD
  ctx.shadowColor = GOLD
  ctx.shadowBlur = 14
  ctx.beginPath()
  ctx.moveTo(flagX, ropeY - 14)
  ctx.lineTo(flagX + 24, ropeY)
  ctx.lineTo(flagX, ropeY + 14)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  const j1 = Math.abs(Math.sin((T / 380) * Math.PI)) * m.figH * 0.28
  const j2 = Math.abs(Math.sin((T / 520) * Math.PI)) * m.figH * 0.18
  drawStick(ctx, m.p1HomeX, m.floorY, m.figH * 0.92, P1, {
    jumpY: j1,
    lArmAngle: j1 > 10 ? 2.0 : -2.2,
    rArmAngle: j1 > 10 ? 1.1 : -0.9,
    dots: ['feet'],
  })
  if (!solo) {
    drawStick(ctx, m.p2HomeX, m.floorY, m.figH * 0.92, P2, {
      jumpY: j2,
      lArmAngle: j2 > 10 ? 2.0 : -2.2,
      rArmAngle: j2 > 10 ? 1.1 : -0.9,
      dots: ['feet'],
    })
  }

  drawTag(ctx, m.cx, ropeY + 26, pt ? '▲ SALTA RÁPIDO → EMPURRA A BANDEIRA!' : '▲ JUMP FAST → PUSH THE FLAG!', GOLD)
  ctx.restore()
}

// ============================================================================
// 12. CYBER HOVERBOARD (Lean Left / Center / Right + Jump Hurdles)
// ============================================================================
function drawCyberHoverboardLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawStick, drawTag } = d
  const LOOP = 8000
  const T = elapsedMs % LOOP
  const distM = 320 + Math.floor(T / 45)

  const m = beginMiniArena(d, {
    splitLanes: false,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `${distM}m`,
    leftColor: PINK,
    centerText: pt ? 'VELOCIDADE ×2' : 'SPEED ×2',
    rightLabel: pt ? 'MOEDAS' : 'RINGS',
    rightValue: `${8 + (T >= 6400 ? 1 : 0)}`,
    rightColor: GOLD,
    showFloorMats: false,
  })

  // Perspective 3-lane synthwave neon highway
  const hY = m.arenaTop + (m.floorY - m.arenaTop) * 0.16
  const topHalfW = d.stageW * 0.12
  const botHalfW = d.stageW * 0.42
  const roadBotY = d.stageY + d.stageH - 2

  ctx.save()
  const roadGrad = ctx.createLinearGradient(m.cx, hY, m.cx, roadBotY)
  roadGrad.addColorStop(0, '#130b29')
  roadGrad.addColorStop(1, '#1e103d')
  ctx.fillStyle = roadGrad
  ctx.beginPath()
  ctx.moveTo(m.cx - topHalfW, hY)
  ctx.lineTo(m.cx + topHalfW, hY)
  ctx.lineTo(m.cx + botHalfW, roadBotY)
  ctx.lineTo(m.cx - botHalfW, roadBotY)
  ctx.closePath()
  ctx.fill()

  ctx.strokeStyle = PINK
  ctx.shadowColor = PINK
  ctx.shadowBlur = 12
  ctx.lineWidth = 3
  ctx.stroke()
  ctx.shadowBlur = 0

  // Lane dividers + scrolling depth speed lines
  ctx.strokeStyle = 'rgba(244, 114, 182, 0.35)'
  ctx.lineWidth = 2
  for (const f of [-1 / 3, 1 / 3]) {
    ctx.beginPath()
    ctx.moveTo(m.cx + topHalfW * f, hY)
    ctx.lineTo(m.cx + botHalfW * f, roadBotY)
    ctx.stroke()
  }
  for (let i = 0; i < 6; i++) {
    const sp = ((elapsedMs * 0.0009 + i / 6) % 1)
    const z = sp * sp // perspective acceleration!
    const y = hY + (roadBotY - hY) * z
    const hw = topHalfW + (botHalfW - topHalfW) * z
    ctx.strokeStyle = `rgba(34, 229, 255, ${(0.12 + z * 0.25).toFixed(2)})`
    ctx.beginPath()
    ctx.moveTo(m.cx - hw, y)
    ctx.lineTo(m.cx + hw, y)
    ctx.stroke()
  }
  ctx.restore()

  // Obstacles rushing from horizon toward player:
  // 0..2400: Center barrier -> player leans LEFT
  // 2400..5200: Full-width hurdle -> player JUMPS
  // 5200..8000: Gold ring in right lane -> player leans RIGHT
  const drawRoadObj = (laneIdx: -1 | 0 | 1 | 'full', zRaw: number, kind: 'barrier' | 'hurdle' | 'ring') => {
    const z = clamp01(zRaw)
    if (z <= 0.02 || z >= 1.05) return
    const p = z * z
    const y = hY + (m.floorY - hY) * p
    const hw = topHalfW + (botHalfW - topHalfW) * p
    ctx.save()
    if (kind === 'hurdle' && laneIdx === 'full') {
      ctx.fillStyle = 'rgba(255, 51, 85, 0.55)'
      ctx.strokeStyle = RED
      ctx.shadowColor = RED
      ctx.shadowBlur = 14
      ctx.lineWidth = 3
      const bh = Math.max(8, 28 * p)
      ctx.fillRect(m.cx - hw * 0.92, y - bh, hw * 1.84, bh)
      ctx.strokeRect(m.cx - hw * 0.92, y - bh, hw * 1.84, bh)
    } else if (typeof laneIdx === 'number') {
      const ox = m.cx + laneIdx * (hw * 0.64)
      if (kind === 'barrier') {
        const bw = hw * 0.52
        const bh = Math.max(10, 44 * p)
        ctx.fillStyle = 'rgba(255, 51, 85, 0.65)'
        ctx.strokeStyle = RED
        ctx.lineWidth = 2.5
        ctx.fillRect(ox - bw / 2, y - bh, bw, bh)
        ctx.strokeRect(ox - bw / 2, y - bh, bw, bh)
      } else {
        const r = Math.max(6, 18 * p)
        ctx.strokeStyle = GOLD
        ctx.shadowColor = GOLD
        ctx.shadowBlur = 12
        ctx.lineWidth = 3.5
        ctx.beginPath()
        ctx.arc(ox, y - r * 1.4, r, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
    ctx.restore()
  }

  if (T < 2600) drawRoadObj(0, T / 2100, 'barrier')
  if (T >= 2500 && T < 5300) drawRoadObj('full', (T - 2500) / 2100, 'hurdle')
  if (T >= 5200 && T < 6800) drawRoadObj(1, (T - 5200) / 1400, 'ring')

  // Player lane steering & jump
  const lanePos =
    -smoothEnvelope(T, 400, 950, 2100, 2650) + smoothEnvelope(T, 5300, 5850, 7100, 7650)
  const px = m.cx + lanePos * (botHalfW * 0.58)
  const jumpP = T >= 3750 && T < 4850 ? Math.sin(((T - 3750) / 1100) * Math.PI) : 0
  const jy = jumpP * m.figH * 0.36

  // Glowing cyber hoverboard under player's feet
  ctx.save()
  const boardY = m.floorY - jy + 2
  ctx.fillStyle = PINK
  ctx.shadowColor = P1
  ctx.shadowBlur = 16
  ctx.beginPath()
  ctx.ellipse(px, boardY, m.figH * 0.28, m.figH * 0.055, lanePos * 0.14, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = P1
  ctx.beginPath()
  ctx.ellipse(px, boardY, m.figH * 0.18, m.figH * 0.025, lanePos * 0.14, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  drawStick(ctx, px, m.floorY, m.figH * 0.86, P1, {
    jumpY: jy,
    lean: lanePos * 0.24,
    lArmAngle: 2.6 + lanePos * 0.3,
    rArmAngle: 0.5 + lanePos * 0.3,
    dots: ['hands', 'feet'],
  })

  if (T >= 6450 && T < 7300) {
    drawBurstRing(ctx, px, m.floorY - m.figH * 0.5, GOLD, (T - 6450) / 850, 44)
    drawTag(ctx, px, m.arenaTop + 24, '+50 ⚡ RING!', GOLD)
  } else if (T < 2500) {
    drawTag(ctx, m.cx, m.arenaTop + 24, pt ? '◀ INCLINA ESQ!' : '◀ LEAN LEFT!', P1)
  } else if (T < 5200) {
    drawTag(ctx, m.cx, m.arenaTop + 24, pt ? '▲ SALTA A BARREIRA!' : '▲ JUMP HURDLE!', RED)
  } else {
    drawTag(ctx, m.cx, m.arenaTop + 24, pt ? 'INCLINA DIR ▶' : 'LEAN RIGHT ▶', GOLD)
  }

  ctx.restore()
}

// ============================================================================
// 13. FRUIT SLICE (Matches drawFruitSlice in canvas.ts 1-to-1)
// ============================================================================
function drawFruitSliceLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawStick, drawTag } = d
  const LOOP = 9000
  const T = elapsedMs % LOOP

  // P1 slices: watermelon from top-left (1650ms, +10), orange+starfruit combo from sides (4100ms, +35), avoids bomb (5400..8500ms)
  const p1Slice1 = T >= 1650
  const p1Slice2 = T >= 4100
  // P2 slices strawberry (2350ms, +10), then accidentally slices a pulsing bomb (6650ms, -20 BOOM!)
  const p2Slice1 = !solo && T >= 2350
  const p2HitBomb = !solo && T >= 6650
  const p2BombAge = p2HitBomb && T < 7550 ? T - 6650 : -1

  const p1Score = 90 + (p1Slice1 ? 10 : 0) + (p1Slice2 ? 35 : 0)
  const p2Score = 80 + (p2Slice1 ? 10 : 0) - (p2HitBomb ? 20 : 0)
  const remSec = 49 - Math.floor(T / 1000)

  const m = beginMiniArena(d, {
    splitLanes: true,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `${p1Score} PTS`,
    centerText: `0:${String(remSec).padStart(2, '0')}`,
    rightLabel: solo ? 'COMBO' : 'P2',
    rightValue: solo ? (p1Slice2 ? '×3' : p1Slice1 ? '×1' : '×0') : `${p2Score} PTS`,
    rightFlash: p2BombAge >= 0 && p2BombAge < 420,
  })

  const fruitR = Math.max(15, m.figH * 0.135)

  const drawJuiceSplash = (x: number, y: number, color: string, ageMs: number) => {
    const age = ageMs / 900
    if (age < 0 || age >= 1) return
    ctx.save()
    ctx.globalAlpha = (1 - age) * 0.68
    ctx.fillStyle = color
    const baseR = 14 + age * 26
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * Math.PI * 2 + x * 0.03
      const dist = baseR * (0.55 + (i % 3) * 0.35)
      ctx.beginPath()
      ctx.arc(x + Math.cos(ang) * dist, y + Math.sin(ang) * dist, 3.5 + (i % 2) * 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  const drawSlicedHalves = (x: number, y: number, rind: string, flesh: string, ageMs: number, r = fruitR) => {
    const age = ageMs / 1100
    if (age < 0 || age >= 1) return
    const alpha = 1 - age
    for (const side of [-1, 1] as const) {
      const hx = x + side * (8 + age * 38)
      const hy = y - age * 14 + age * age * 68
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.translate(hx, hy)
      ctx.rotate(side * age * 2.6)
      ctx.fillStyle = rind
      ctx.beginPath()
      ctx.arc(0, 0, r, side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5, side < 0 ? Math.PI * 1.5 : Math.PI * 0.5)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = flesh
      ctx.beginPath()
      ctx.arc(0, 0, r * 0.78, side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5, side < 0 ? Math.PI * 1.5 : Math.PI * 0.5)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }

  const drawWholeFruit = (x: number, y: number, color: string, emoji: string, rot: number, r = fruitR) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(rot)
    ctx.fillStyle = `${color}38`
    ctx.strokeStyle = color
    ctx.shadowColor = color
    ctx.shadowBlur = 14
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0
    ctx.font = `${Math.round(r * 1.35)}px "Apple Color Emoji", "Segoe UI Emoji", system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(emoji, 0, 1)
    ctx.restore()
  }

  const drawRealBomb = (x: number, y: number, rot: number) => {
    const pulse = 0.7 + 0.3 * Math.sin(elapsedMs * 0.025)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(rot)
    ctx.strokeStyle = RED
    ctx.shadowColor = RED
    ctx.shadowBlur = 16
    ctx.setLineDash([7, 5])
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(0, 0, fruitR * (1.14 + 0.08 * pulse), 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.shadowBlur = 0
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'
    ctx.beginPath()
    ctx.arc(0, 0, fruitR * 0.96, 0, Math.PI * 2)
    ctx.fill()
    ctx.font = `${Math.round(fruitR * 1.35)}px "Apple Color Emoji", "Segoe UI Emoji", system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('💣', 0, 1)
    ctx.restore()
  }

  const drawKatanaSlash = (x0: number, y0: number, x1: number, y1: number, color: string, ageMs: number) => {
    const p = clamp01(ageMs / 460)
    if (p >= 1) return
    ctx.save()
    ctx.globalAlpha = 1 - p
    ctx.strokeStyle = color
    ctx.shadowColor = color
    ctx.shadowBlur = 18
    ctx.lineWidth = 9 * (1 - p * 0.4)
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 - 14, x1, y1)
    ctx.stroke()
    ctx.strokeStyle = '#ffffff'
    ctx.shadowBlur = 0
    ctx.lineWidth = 2.8
    ctx.stroke()
    ctx.restore()
  }

  const drawPop = (x: number, y: number, text: string, color: string, ageMs: number) => {
    const p = clamp01(ageMs / 750)
    ctx.save()
    ctx.globalAlpha = 1 - p
    ctx.fillStyle = color
    ctx.shadowColor = color
    ctx.shadowBlur = 10
    ctx.font = 'italic 900 18px "Arial Black", system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, x, y - 16 - p * 24)
    ctx.restore()
  }

  // ---- P1 LANE ----
  // Fruit 1: Watermelon arcing from top-left (0..2600ms, sliced at 1650ms)
  const f1p = clamp01(T / 1650)
  const f1x = m.p1LaneX0 + 18 + f1p * (m.p1LaneW * 0.56)
  const f1y = m.arenaTop + 18 + f1p * (m.figH * 0.44) - Math.sin(f1p * Math.PI) * 18
  if (!p1Slice1) {
    drawWholeFruit(f1x, f1y, '#22c55e', '🍉', elapsedMs * 0.003)
  } else if (T < 2750) {
    drawJuiceSplash(f1x, f1y, '#ff3355', T - 1650)
    drawSlicedHalves(f1x, f1y, '#22c55e', '#ff3355', T - 1650)
    drawKatanaSlash(f1x - 46, f1y + 32, f1x + 48, f1y - 32, P1, T - 1650)
    drawPop(f1x, f1y, '+10', '#22c55e', T - 1650)
  }

  // Fruit 2 & 3: Double Combo! Orange (bottom-right) + Golden Starfruit (top-right), sliced together at 4100ms!
  if (T >= 2400 && T < 5250) {
    const f2p = clamp01((T - 2400) / 1700)
    const ox = m.p1LaneX1 - 18 - f2p * (m.p1LaneW * 0.54)
    const oy = m.floorY - f2p * (m.figH * 0.68) - Math.sin(f2p * Math.PI) * 26
    const sx = m.p1LaneX1 - 24 - f2p * (m.p1LaneW * 0.34)
    const sy = m.arenaTop + 20 + f2p * (m.figH * 0.32)
    if (!p1Slice2) {
      drawWholeFruit(ox, oy, ORANGE, '🍊', -elapsedMs * 0.0035)
      drawWholeFruit(sx, sy, GOLD, '⭐', elapsedMs * 0.004, fruitR * 0.92)
    } else {
      drawJuiceSplash(ox, oy, ORANGE, T - 4100)
      drawJuiceSplash(sx, sy, GOLD, T - 4100)
      drawSlicedHalves(ox, oy, ORANGE, '#fed7aa', T - 4100)
      drawSlicedHalves(sx, sy, GOLD, '#fef9c3', T - 4100, fruitR * 0.92)
      drawKatanaSlash(ox - 34, oy + 30, sx + 38, sy - 26, P1, T - 4100)
      drawPop((ox + sx) / 2, Math.min(oy, sy), pt ? '🔥 COMBO ×2 +35!' : '🔥 COMBO ×2 +35!', GOLD, T - 4100)
    }
  }

  // P1 Bomb arcing from left to right (5400..8700ms) -> P1 keeps hands low to avoid!
  if (T >= 5400 && T < 8700) {
    const bp = (T - 5400) / 3300
    const bx = m.p1LaneX0 + 18 + bp * (m.p1LaneW - 36)
    const by = m.floorY - m.figH * 0.48 - Math.sin(bp * Math.PI) * m.figH * 0.4
    drawRealBomb(bx, by, bp * 4)
    drawTag(ctx, m.p1HomeX, m.arenaTop + 26, pt ? '✕ EVITA A 💣!' : '✕ AVOID 💣!', RED)
  } else if (T < 1650) {
    drawTag(ctx, m.p1HomeX, m.arenaTop + 26, pt ? '⚔ CORTA A FRUTA!' : '⚔ SLICE FRUIT!', P1)
  }

  const slash1 = smoothEnvelope(T, 1400, 1650, 1820, 2120)
  const slash2 = smoothEnvelope(T, 3850, 4100, 4280, 4580)
  drawStick(ctx, m.p1HomeX, m.floorY, m.figH, P1, {
    rArmAngle: -0.9 + slash1 * 2.5,
    lArmAngle: -2.2 + slash2 * 2.6,
    lean: slash1 * 0.14 - slash2 * 0.14,
    dots: ['hands'],
  })

  // ---- P2 LANE (2P mode) ----
  if (!solo) {
    const shakeX = p2BombAge >= 0 && p2BombAge < 220 ? Math.sin(p2BombAge * 0.14) * (1 - p2BombAge / 220) * 10 : 0
    ctx.save()
    if (shakeX !== 0) ctx.translate(shakeX, 0)

    // P2 Strawberry arcing from right (800..3450ms, sliced at 2350ms)
    if (T >= 800 && T < 3450) {
      const sp = clamp01((T - 800) / 1550)
      const fx = m.p2LaneX1 - 18 - sp * (m.p2LaneW * 0.56)
      const fy = m.arenaTop + 22 + sp * (m.figH * 0.44)
      if (!p2Slice1) {
        drawWholeFruit(fx, fy, '#ef4444', '🍓', -elapsedMs * 0.003)
      } else {
        drawJuiceSplash(fx, fy, '#ef4444', T - 2350)
        drawSlicedHalves(fx, fy, '#ef4444', '#fca5a5', T - 2350)
        drawKatanaSlash(fx + 42, fy + 26, fx - 42, fy - 26, P2, T - 2350)
        drawPop(fx, fy, '+10', GREEN, T - 2350)
      }
    }

    // P2 Pulsing Bomb arcing in (4800..6650ms) -> P2 accidentally slices it -> BOOM! -20!
    const b2p = clamp01((T - 4800) / 1850)
    const b2x = m.p2LaneX0 + 22 + b2p * (m.p2LaneW * 0.55)
    const b2y = m.floorY - m.figH * 0.56 - Math.sin(b2p * Math.PI) * 28
    if (T >= 4800 && !p2HitBomb) {
      drawRealBomb(b2x, b2y, -b2p * 4)
    }

    const p2Slash1 = smoothEnvelope(T, 2100, 2350, 2520, 2820)
    const p2SlashBomb = smoothEnvelope(T, 6400, 6650, 6820, 7120)
    drawStick(ctx, m.p2HomeX, m.floorY, m.figH, p2BombAge >= 0 && p2BombAge < 260 ? '#ff6680' : P2, {
      lArmAngle: -2.2 + p2Slash1 * 2.5,
      rArmAngle: -0.9 + p2SlashBomb * 2.4,
      lean: p2SlashBomb * 0.16 - p2Slash1 * 0.12,
      dots: ['hands'],
    })

    // Exact Bomb Explosion FX (matches drawHitImpactFx in canvas.ts)
    if (p2BombAge >= 0) {
      const prog = clamp01(p2BombAge / 900)
      ctx.fillStyle = `rgba(255, 51, 85, ${((1 - prog) * 0.36).toFixed(2)})`
      ctx.fillRect(m.p2LaneX0, m.arenaTop, m.p2LaneW, d.stageY + d.stageH - m.arenaTop)
      drawBurstRing(ctx, b2x, b2y, RED, prog, 58)
      const sparks = ['💥', '💣', '🔥', '⚡', '💨']
      ctx.font = '900 15px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.globalAlpha = 1 - prog
      for (let i = 0; i < sparks.length; i++) {
        const a = -Math.PI * 0.9 + i * 0.45
        const dist = 14 + prog * 52
        ctx.fillText(sparks[i], b2x + Math.cos(a) * dist, b2y + Math.sin(a) * dist)
      }
      ctx.globalAlpha = 1
      drawTag(ctx, m.p2HomeX, m.arenaTop + 26, '💣 BOOM! −20', RED)
    }
    ctx.restore()
  }
  ctx.restore()
}

// ============================================================================
// 14. GROOVE GOOF (Expressive Neon Dancer: Knee-Lifts, Wide Squat, Disco Point!)
// ============================================================================
type GroovyDancerPose = {
  dx: number
  lean: number
  crouch: number
  headTilt: number
  lArm: number
  lFore: number
  rArm: number
  rFore: number
  lSpread: number
  rSpread: number
  lKneeLift: number // 0..1 lifts left knee & foot off the floor!
  rKneeLift: number // 0..1 lifts right knee & foot off the floor!
  wideEyes: boolean // true on signature Disco Point!
  openSmile: boolean
  speedArcs: number // 0..1 intensity of curved neon motion trails
}

function drawGroovyDancer(
  ctx: CanvasRenderingContext2D,
  baseX: number,
  floorY: number,
  h: number,
  color: string,
  p: GroovyDancerPose,
) {
  const x = baseX + p.dx
  const hipY = floorY - h * (0.45 - p.crouch * 0.16)
  const torsoLen = h * 0.27
  const shX = x + Math.sin(p.lean) * torsoLen
  const shY = hipY - Math.cos(p.lean) * torsoLen
  const headR = h * 0.125
  const headX = shX + Math.sin(p.lean + p.headTilt * 0.5) * (headR + h * 0.05)
  const headY = shY - Math.cos(p.lean + p.headTilt * 0.5) * (headR + h * 0.05)
  const upperArm = h * 0.165
  const foreArm = h * 0.155
  const shHalf = h * 0.09
  const hipHalf = h * 0.06
  const legLen = h * 0.44

  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.shadowColor = color
  ctx.shadowBlur = 12
  ctx.lineWidth = Math.max(3, h * 0.036)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  // Soft floor shadow
  ctx.save()
  ctx.shadowBlur = 0
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
  ctx.beginPath()
  ctx.ellipse(x, floorY + 2, h * 0.2, h * 0.032, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // 1. Expressive Head + Cartoon Face (closed laughing ^^ or wide-open O O!)
  ctx.save()
  ctx.translate(headX, headY)
  ctx.rotate(p.headTilt)
  ctx.fillStyle = '#071124'
  ctx.beginPath()
  ctx.arc(0, 0, headR, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.shadowBlur = 6
  ctx.lineWidth = Math.max(2, h * 0.022)
  // Arched eyebrows
  for (const side of [-1, 1] as const) {
    ctx.beginPath()
    ctx.arc(side * headR * 0.34, -headR * 0.36, headR * 0.2, Math.PI * 1.15, Math.PI * 1.85)
    ctx.stroke()
  }
  // Eyes: wide open circles with pupils on signature Disco Point, happy closed ^^ arcs otherwise
  if (p.wideEyes) {
    for (const side of [-1, 1] as const) {
      ctx.beginPath()
      ctx.arc(side * headR * 0.34, -headR * 0.08, headR * 0.21, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(side * headR * 0.34 + headR * 0.05, -headR * 0.08, headR * 0.075, 0, Math.PI * 2)
      ctx.fill()
    }
  } else {
    for (const side of [-1, 1] as const) {
      ctx.beginPath()
      ctx.arc(side * headR * 0.34, -headR * 0.04, headR * 0.19, Math.PI * 1.1, Math.PI * 1.9)
      ctx.stroke()
    }
  }
  // Open D-shaped grin or gentle curved smile
  ctx.beginPath()
  if (p.openSmile) {
    ctx.arc(0, headR * 0.2, headR * 0.42, 0.12 * Math.PI, 0.88 * Math.PI)
    ctx.closePath()
  } else {
    ctx.arc(0, headR * 0.18, headR * 0.38, 0.15 * Math.PI, 0.85 * Math.PI)
  }
  ctx.stroke()
  ctx.restore()

  // 2. Segmented Torso & Shoulders
  ctx.beginPath()
  ctx.moveTo(shX - shHalf, shY)
  ctx.lineTo(shX + shHalf, shY)
  ctx.moveTo(shX, shY + 2)
  ctx.lineTo(x, hipY - 2)
  ctx.stroke()

  // 3. Articulated Arms + Outlined Hands + Curved Speed Arcs!
  const lShX = shX - shHalf - 2
  const rShX = shX + shHalf + 2
  const lElbX = lShX + Math.cos(p.lArm) * upperArm
  const lElbY = shY - Math.sin(p.lArm) * upperArm
  const lHandX = lElbX + Math.cos(p.lFore) * foreArm
  const lHandY = lElbY - Math.sin(p.lFore) * foreArm

  const rElbX = rShX + Math.cos(p.rArm) * upperArm
  const rElbY = shY - Math.sin(p.rArm) * upperArm
  const rHandX = rElbX + Math.cos(p.rFore) * foreArm
  const rHandY = rElbY - Math.sin(p.rFore) * foreArm

  ctx.beginPath()
  ctx.moveTo(lShX, shY)
  ctx.lineTo(lElbX, lElbY)
  ctx.moveTo(lElbX, lElbY)
  ctx.lineTo(lHandX, lHandY)
  ctx.moveTo(rShX, shY)
  ctx.lineTo(rElbX, rElbY)
  ctx.moveTo(rElbX, rElbY)
  ctx.lineTo(rHandX, rHandY)
  ctx.stroke()

  // Expressive outlined neon hands (mitten/finger shape)
  const handR = Math.max(4, h * 0.044)
  for (const [hx, hy, ang] of [
    [lHandX, lHandY, p.lFore],
    [rHandX, rHandY, p.rFore],
  ] as const) {
    ctx.save()
    ctx.translate(hx, hy)
    ctx.rotate(-ang)
    ctx.fillStyle = '#071124'
    ctx.lineWidth = Math.max(2, h * 0.022)
    ctx.beginPath()
    ctx.ellipse(handR * 0.4, 0, handR * 1.15, handR * 0.72, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  // Curved neon motion-trail speed arcs during fast dance moves!
  if (p.speedArcs > 0.15) {
    ctx.save()
    ctx.globalAlpha = Math.min(0.85, p.speedArcs * 0.75)
    ctx.lineWidth = Math.max(1.5, h * 0.015)
    ctx.shadowBlur = 8
    for (const [hx, hy, dir] of [
      [lHandX, lHandY, -1],
      [rHandX, rHandY, 1],
    ] as const) {
      ctx.beginPath()
      ctx.arc(hx - dir * 6, hy + 8, h * 0.12, dir < 0 ? 0.3 : 1.9, dir < 0 ? 1.35 : 2.9)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(hx - dir * 10, hy + 12, h * 0.16, dir < 0 ? 0.4 : 2.0, dir < 0 ? 1.25 : 2.8)
      ctx.stroke()
    }
    ctx.restore()
  }

  // 4. Articulated Legs with Real Knee-Lifts & Outlined Teardrop Feet!
  const drawLeg = (side: -1 | 1, spread: number, lift: number) => {
    const hipAnchorX = x + side * hipHalf
    const footGroundX = x + side * legLen * spread
    const footX = footGroundX - side * lift * h * 0.08
    const footY = floorY - lift * h * 0.24
    const kneeOut = (p.crouch * h * 0.14 + lift * h * 0.12) * side
    const kneeX = (hipAnchorX + footX) / 2 + kneeOut
    const kneeY = (hipY + footY) / 2 - lift * h * 0.11

    ctx.beginPath()
    ctx.moveTo(hipAnchorX, hipY)
    ctx.lineTo(kneeX, kneeY)
    ctx.lineTo(footX, footY)
    ctx.stroke()

    // Outlined oval foot pointing slightly outward
    ctx.save()
    ctx.translate(footX + side * h * 0.032, footY)
    ctx.rotate(side * (lift * 0.45))
    ctx.fillStyle = '#071124'
    ctx.lineWidth = Math.max(2, h * 0.024)
    ctx.beginPath()
    ctx.ellipse(0, 0, h * 0.06, h * 0.028, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }
  drawLeg(-1, p.lSpread, p.lKneeLift)
  drawLeg(1, p.rSpread, p.rKneeLift)

  ctx.restore()
}

function drawGoofyDanceLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawTag } = d
  const LOOP = 9000
  const T = elapsedMs % LOOP
  const watching = T < 4200

  // Exact fluid choreography inspired by the neon dancer reference:
  // 0: Left-Knee Lift + Right Chest Cross -> 1: Right-Knee Lift + Left Chest Cross
  // 2: Wide Squat Double-Arm Swing -> 3: Signature Wide-Eye Disco Point!
  const keyframes: readonly (GroovyDancerPose & { emoji: string; name: string; color: string })[] = [
    {
      emoji: '🦵',
      name: pt ? 'JOELHO ESQ' : 'KNEE STEP L',
      color: P2,
      dx: -10,
      lean: 0.1,
      crouch: 0.08,
      headTilt: -0.1,
      lArm: -2.25,
      lFore: -2.4,
      rArm: -1.35,
      rFore: -2.85, // right hand across chest!
      lSpread: 0.24,
      rSpread: 0.22,
      lKneeLift: 0.85,
      rKneeLift: 0,
      wideEyes: false,
      openSmile: true,
      speedArcs: 0.85,
    },
    {
      emoji: '🕺',
      name: pt ? 'JOELHO DIR' : 'KNEE STEP R',
      color: P1,
      dx: 10,
      lean: -0.1,
      crouch: 0.08,
      headTilt: 0.1,
      lArm: -1.8,
      lFore: -0.3, // left hand across chest!
      rArm: -0.9,
      rFore: -0.75,
      lSpread: 0.22,
      rSpread: 0.24,
      lKneeLift: 0,
      rKneeLift: 0.85,
      wideEyes: false,
      openSmile: true,
      speedArcs: 0.85,
    },
    {
      emoji: '🙌',
      name: pt ? 'AGACHA GROOVE' : 'SQUAT SWING',
      color: GOLD,
      dx: 8,
      lean: 0.12,
      crouch: 0.72,
      headTilt: -0.08,
      lArm: 2.35,
      lFore: 1.9,
      rArm: 2.65,
      rFore: 2.15, // both arms swung up-left in rhythm!
      lSpread: 0.44,
      rSpread: 0.44,
      lKneeLift: 0,
      rKneeLift: 0,
      wideEyes: false,
      openSmile: true,
      speedArcs: 1.0,
    },
    {
      emoji: '👉',
      name: pt ? 'PONTO DISCO!' : 'DISCO POINT!',
      color: PINK,
      dx: -6,
      lean: -0.16,
      crouch: 0.42,
      headTilt: -0.12,
      lArm: -2.4,
      lFore: -0.7, // left hand firmly on hip!
      rArm: 0.45,
      rFore: 0.95, // right arm pointing diagonally up-right!
      lSpread: 0.36,
      rSpread: 0.38,
      lKneeLift: 0,
      rKneeLift: 0,
      wideEyes: true,
      openSmile: true,
      speedArcs: 0.55,
    },
  ]

  const sampleFluidDancer = (stepFloat: number, timeMs: number): GroovyDancerPose => {
    const c = Math.max(0, Math.min(keyframes.length - 1, stepFloat))
    const i0 = Math.floor(c)
    const i1 = Math.min(keyframes.length - 1, i0 + 1)
    const f = easeInOutQuad(Math.min(1, (c - i0) / 0.55))
    const a = keyframes[i0]
    const b = keyframes[i1]
    const lerp = (u: number, v: number) => u + (v - u) * f
    const beat = Math.sin(timeMs * 0.012)
    const bob = Math.abs(Math.sin(timeMs * 0.012))
    return {
      dx: lerp(a.dx, b.dx) + beat * 7,
      lean: lerp(a.lean, b.lean) + beat * 0.07,
      crouch: clamp01(lerp(a.crouch, b.crouch) + bob * 0.12),
      headTilt: lerp(a.headTilt, b.headTilt) + beat * 0.08,
      lArm: lerp(a.lArm, b.lArm) + beat * 0.14,
      lFore: lerp(a.lFore, b.lFore) + Math.sin(timeMs * 0.015 - 0.5) * 0.2,
      rArm: lerp(a.rArm, b.rArm) - beat * 0.14,
      rFore: lerp(a.rFore, b.rFore) + Math.sin(timeMs * 0.015 + 0.5) * 0.2,
      lSpread: lerp(a.lSpread, b.lSpread),
      rSpread: lerp(a.rSpread, b.rSpread),
      lKneeLift: lerp(a.lKneeLift, b.lKneeLift),
      rKneeLift: lerp(a.rKneeLift, b.rKneeLift),
      wideEyes: f > 0.5 ? b.wideEyes : a.wideEyes,
      openSmile: true,
      speedArcs: lerp(a.speedArcs, b.speedArcs) * (0.55 + 0.45 * bob),
    }
  }

  // P1 Groove Bar grows smoothly from 55% -> 96% (FEVER 2x!) as P1 nails the 4-move groove
  // P2 hesitates (bar lowers 55% -> 26% ▼) then catches the groove and recovers (▲)!
  const dt = Math.max(0, T - 4200)
  const p1Float = watching ? 0 : Math.min(3.0, (dt / 4500) * 3.4)
  const p1Idx = Math.min(3, Math.floor(p1Float))
  const p1Meter = watching ? 55 : Math.min(97, 55 + (dt / 4400) * 44)
  const p2Meter = watching
    ? 55
    : dt < 2200
      ? 55 - (dt / 2200) * 29
      : 26 + Math.min(1, (dt - 2200) / 2400) * 42
  const p1Score = 200 + p1Idx * 150
  const p2Score = 180 + (dt >= 3400 ? 100 : 0)

  const m = beginMiniArena(d, {
    splitLanes: !watching,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `${p1Score}`,
    centerText: watching ? (pt ? '👀 MEMORIZA!' : '👀 WATCH!') : pt ? '🕺 DANÇA!' : '🕺 GROOVE!',
    rightLabel: solo ? (pt ? 'RITMO' : 'GROOVE') : 'P2',
    rightValue: solo ? `${Math.round(p1Meter)}%` : `${p2Score}`,
  })

  if (watching) {
    const watchFloat = (T / 4200) * 3.85
    const idx = Math.min(3, Math.floor(watchFloat))
    const mv = keyframes[idx]
    const pose = sampleFluidDancer(watchFloat, elapsedMs)

    // Subtle neon spotlight behind the dancer
    ctx.save()
    const grad = ctx.createRadialGradient(m.cx + pose.dx, m.floorY - m.figH * 0.5, 10, m.cx + pose.dx, m.floorY - m.figH * 0.5, m.figH * 0.95)
    grad.addColorStop(0, `${P2}2e`)
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad
    ctx.fillRect(d.stageX, m.arenaTop, d.stageW, d.stageY + d.stageH - m.arenaTop)
    ctx.restore()

    // Top 4-move timeline strip
    for (let i = 0; i < 4; i++) {
      const px = m.cx - 112 + i * 58
      const py = m.arenaTop + 8
      ctx.save()
      ctx.fillStyle = i === idx ? `${keyframes[i].color}40` : 'rgba(15,23,42,0.88)'
      ctx.strokeStyle = i === idx ? keyframes[i].color : 'rgba(148,163,184,0.35)'
      ctx.lineWidth = i === idx ? 2.5 : 1.5
      ctx.beginPath()
      ctx.roundRect(px, py, 46, 28, 8)
      ctx.fill()
      ctx.stroke()
      ctx.font = '900 15px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#ffffff'
      ctx.fillText(keyframes[i].emoji, px + 23, py + 15)
      ctx.restore()
    }

    drawGroovyDancer(ctx, m.cx, m.floorY, m.figH * 0.96, P2, pose)
    drawTag(ctx, m.cx, m.arenaTop + 48, `${pt ? 'MEMORIZA' : 'WATCH'} ${idx + 1}/4: ${mv.emoji} ${mv.name}`, mv.color)
  } else {
    const drawGrooveBar = (x: number, pct: number, color: string, growing: boolean) => {
      const bw = 16
      const bh = m.floorY - m.arenaTop - 36
      const by = m.arenaTop + 20
      const fillH = bh * clamp01(pct / 100)
      const col = pct >= 75 ? GOLD : pct >= 40 ? color : RED
      ctx.save()
      ctx.fillStyle = 'rgba(8,13,24,0.9)'
      ctx.strokeStyle = 'rgba(148,163,184,0.45)'
      ctx.lineWidth = 1.8
      ctx.beginPath()
      ctx.roundRect(x, by, bw, bh, 8)
      ctx.fill()
      ctx.stroke()
      if (fillH > 2) {
        ctx.fillStyle = col
        ctx.shadowColor = col
        ctx.shadowBlur = pct >= 75 ? 12 : 6
        ctx.beginPath()
        ctx.roundRect(x + 2, by + bh - fillH + 2, bw - 4, Math.max(4, fillH - 4), 6)
        ctx.fill()
        ctx.shadowBlur = 0
      }
      ctx.fillStyle = col
      ctx.font = '900 10px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(pct >= 75 ? '🔥2×' : `${growing ? '▲' : '▼'}${Math.round(pct)}%`, x + bw / 2, by - 7)
      ctx.restore()
    }

    // P1: dances smoothly with knee-lifts, squat-swing, and wide-eye disco point as Groove Bar grows!
    drawGrooveBar(m.p1LaneX0 + 10, p1Meter, P1, true)
    const p1Pose = sampleFluidDancer(p1Float, elapsedMs)
    drawGroovyDancer(ctx, m.p1HomeX + 10, m.floorY, m.figH * 0.94, P1, p1Pose)
    drawTag(
      ctx,
      m.p1HomeX + 10,
      m.arenaTop + 24,
      p1Meter >= 75 ? (pt ? '🔥 FEBRE 2×!' : '🔥 FEVER 2×!') : `✓ ${keyframes[p1Idx].emoji} +150`,
      p1Meter >= 75 ? GOLD : GREEN,
    )

    if (!solo) {
      // P2: hesitates (bar lowers ▼) then catches the groove & recovers (▲)!
      const p2Recovering = dt >= 2200
      drawGrooveBar(m.p2LaneX1 - 26, p2Meter, P2, p2Recovering)
      if (p2Recovering) {
        const p2Pose = sampleFluidDancer(((dt - 2200) / 2400) * 2.2, elapsedMs + 350)
        drawGroovyDancer(ctx, m.p2HomeX - 10, m.floorY, m.figH * 0.94, P2, p2Pose)
      } else {
        const sway = Math.sin(elapsedMs * 0.006) * 0.06
        drawGroovyDancer(ctx, m.p2HomeX - 10, m.floorY, m.figH * 0.94, P2, {
          dx: sway * 40,
          lean: sway,
          crouch: 0.06,
          headTilt: sway * 1.4,
          lArm: -2.05,
          lFore: -1.75,
          rArm: -1.1,
          rFore: -1.4,
          lSpread: 0.22,
          rSpread: 0.22,
          lKneeLift: 0,
          rKneeLift: 0,
          wideEyes: false,
          openSmile: false,
          speedArcs: 0,
        })
      }
      drawTag(
        ctx,
        m.p2HomeX - 10,
        m.arenaTop + 24,
        p2Recovering ? `✓ ${keyframes[0].emoji} +100` : pt ? '▼ BARRA A DESCER!' : '▼ BAR LOWERING!',
        p2Recovering ? GREEN : RED,
      )
    }
  }
  ctx.restore()
}

// ============================================================================
// 15. FREEZE STATUE (Realistic Running-in-Place + Instant Red-Light Statue Freeze!)
// ============================================================================
function drawRunningStatue(
  ctx: CanvasRenderingContext2D,
  x: number,
  floorY: number,
  h: number,
  color: string,
  opts: {
    stridePhase: number // continuous running phase (pauses smoothly on Red Light — zero cut!)
    poseAmp: number // 0..1 amplitude of stride pose (stays continuous into freeze!)
    speedRatio: number // 0 = completely stopped, 1 = full sprinting speed (controls dust/speed-lines)
    showFreezeFrame?: boolean // subtle icy outline once fully stopped on Red
    twitch?: number // 0..1 nervous arm/knee twitch during Red Light
    caughtRecoil?: number // 0..1 recoil when zapped
    dustPulse?: number // 0..1 footstrike dust puff
  },
) {
  const { stridePhase, poseAmp, speedRatio, showFreezeFrame = false, twitch = 0, caughtRecoil = 0, dustPulse = 0 } = opts
  const s = Math.sin(stridePhase)
  const c = Math.cos(stridePhase)

  // Continuous alternating running-in-place: NEVER snaps or teleports when pausing!
  const lKneeLift = Math.max(0, s) * poseAmp + twitch * 0.18
  const rKneeLift = Math.max(0, -s) * poseAmp

  // Subtle natural stride bob tied continuously to poseAmp & s
  const strideBob = poseAmp * Math.abs(s) * (h * 0.032)
  const lean = caughtRecoil > 0 ? -0.26 * caughtRecoil : poseAmp * 0.14
  const hipY = floorY - h * 0.47 - strideBob
  const torsoLen = h * 0.29
  const shX = x + Math.sin(lean) * torsoLen
  const shY = hipY - Math.cos(lean) * torsoLen
  const headR = h * 0.095
  const headX = shX + Math.sin(lean) * (headR + h * 0.055)
  const headY = shY - Math.cos(lean) * (headR + h * 0.055)
  const shHalf = h * 0.095
  const hipHalf = h * 0.06
  const upperArm = h * 0.155
  const foreArm = h * 0.145
  const legLen = h * 0.45

  ctx.save()

  // Ground shadow stays anchored on floor
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
  ctx.beginPath()
  ctx.ellipse(x, floorY + 2, h * 0.2, h * 0.034, 0, 0, Math.PI * 2)
  ctx.fill()

  // Footstep dust puffs only while actively moving
  if (speedRatio > 0.35 && dustPulse > 0.05) {
    ctx.save()
    ctx.fillStyle = color
    ctx.globalAlpha = 0.28 * dustPulse * speedRatio
    const footSide = s >= 0 ? 1 : -1
    const puffX = x + footSide * h * 0.11
    ctx.beginPath()
    ctx.arc(puffX - footSide * 8 * (1 - dustPulse), floorY - 3, 4 + (1 - dustPulse) * 5, 0, Math.PI * 2)
    ctx.arc(puffX - footSide * 15 * (1 - dustPulse), floorY - 6, 3 + (1 - dustPulse) * 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  // Crisp icy freeze aura when holding statue cleanly on Red Light
  if (showFreezeFrame && twitch < 0.05 && caughtRecoil < 0.05) {
    ctx.save()
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.5)'
    ctx.setLineDash([5, 5])
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(x - h * 0.28, headY - headR - 8, h * 0.56, floorY - (headY - headR) + 14, 14)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.restore()
  }

  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = Math.max(4, h * 0.046)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.shadowColor = color
  ctx.shadowBlur = 11

  // Head + neon visor
  ctx.beginPath()
  ctx.arc(headX, headY, headR, 0, Math.PI * 2)
  ctx.fillStyle = '#071124'
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(headX - headR * 0.58, headY - headR * 0.2, headR * 1.16, headR * 0.36, headR * 0.16)
  ctx.fill()

  // Torso + shoulders + hips
  ctx.beginPath()
  ctx.moveTo(shX - shHalf, shY)
  ctx.lineTo(shX + shHalf, shY)
  ctx.moveTo(shX, shY)
  ctx.lineTo(x, hipY)
  ctx.moveTo(x - hipHalf, hipY)
  ctx.lineTo(x + hipHalf, hipY)
  ctx.stroke()

  // Athletic 90°-bent pumping running arms (continuous with stridePhase — zero jump-cut!)
  const armPump = s * poseAmp + Math.sin(stridePhase * 4.5) * twitch * 0.65
  const drawRunArm = (side: -1 | 1, pump: number) => {
    const sx = shX + side * shHalf
    const elbX = sx + side * (h * 0.095 + Math.abs(pump) * h * 0.03)
    const elbY = shY + upperArm * (0.85 - pump * 0.42)
    const handX = elbX + side * (h * 0.055 - pump * h * 0.045)
    const handY = elbY - foreArm * (0.28 + pump * 0.62)

    ctx.beginPath()
    ctx.moveTo(sx, shY)
    ctx.lineTo(elbX, elbY)
    ctx.lineTo(handX, handY)
    ctx.stroke()

    ctx.save()
    ctx.shadowBlur = 6
    ctx.fillStyle = GOLD
    ctx.beginPath()
    ctx.arc(handX, handY, Math.max(3.5, h * 0.036), 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  drawRunArm(-1, -armPump)
  drawRunArm(1, armPump)

  // Alternating high-knee running legs (planted foot stays flat on floorY, lifted knee bends sharply!)
  const drawRunLeg = (side: -1 | 1, lift: number) => {
    const hx = x + side * hipHalf
    const footX = x + side * (h * 0.1 - lift * h * 0.035)
    const footY = floorY - lift * (h * 0.25)
    const kneeX = hx + side * (h * 0.075 + lift * h * 0.11)
    const kneeY = hipY + legLen * 0.48 - lift * (h * 0.24)

    ctx.beginPath()
    ctx.moveTo(hx, hipY)
    ctx.lineTo(kneeX, kneeY)
    ctx.lineTo(footX, footY)
    ctx.stroke()

    ctx.save()
    ctx.shadowBlur = 5
    ctx.fillStyle = GOLD
    ctx.beginPath()
    ctx.arc(kneeX, kneeY, Math.max(3, h * 0.032), 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  drawRunLeg(-1, lKneeLift)
  drawRunLeg(1, rKneeLift)

  // Side speed-lines only while actively running
  if (speedRatio > 0.5) {
    ctx.save()
    ctx.globalAlpha = (0.35 + 0.25 * Math.abs(c)) * speedRatio
    ctx.lineWidth = 2
    ctx.shadowBlur = 6
    const ly = shY + torsoLen * 0.45
    ctx.beginPath()
    ctx.moveTo(x - h * 0.28, ly - 5)
    ctx.lineTo(x - h * 0.36, ly - 5)
    ctx.moveTo(x + h * 0.28, ly + 5)
    ctx.lineTo(x + h * 0.36, ly + 5)
    ctx.stroke()
    ctx.restore()
  }

  ctx.restore()
}

function drawFreezeStatueLiveDemo(d: IntroDemoCtx) {
  const { ctx, elapsedMs, solo, pt, drawTag } = d
  const LOOP = 8600
  const T = elapsedMs % LOOP
  // 0..3400 GREEN (fluid high-knee sprint in place)
  // 3400..4050 WARN (smooth quadratic deceleration to a seamless stop!)
  // 4050..7200 RED (both stop dead in their exact mid-stride pose — ZERO cut! P2 twitches at 5200ms -> CAUGHT!)
  // 7200..8600 GREEN (smoothly accelerates back into full sprint!)
  const phase: 'green' | 'warn' | 'red' = T < 3400 || T >= 7200 ? 'green' : T < 4050 ? 'warn' : 'red'
  const p2Caught = !solo && T >= 5600 && T < 6600
  const p2CaughtAge = p2Caught ? T - 5600 : -1

  const p1Prog = T < 3400 ? 32 + (T / 3400) * 33 : T < 7200 ? 65 : 65 + ((T - 7200) / 1400) * 16
  const p2Prog =
    T < 3400
      ? 30 + (T / 3400) * 30
      : T < 5600
        ? 60
        : T < 7200
          ? 48
          : 48 + ((T - 7200) / 1400) * 12
  const remSec = 44 - Math.floor(T / 1000)

  const m = beginMiniArena(d, {
    splitLanes: true,
    leftLabel: solo ? 'SOLO' : 'P1',
    leftValue: `${Math.round(p1Prog)}%`,
    centerText: `0:${String(remSec).padStart(2, '0')}`,
    rightLabel: solo ? 'GOAL' : 'P2',
    rightValue: solo ? '100%' : `${Math.round(p2Prog)}%`,
    rightFlash: p2CaughtAge >= 0 && p2CaughtAge < 420,
  })

  // Giant Neon Guard Eye at top-center
  const eyeY = m.arenaTop + 26
  const eyeRx = 34
  const eyeRy = phase === 'green' ? 5 : phase === 'warn' ? 12 : 18
  const eyeCol = phase === 'green' ? GREEN : phase === 'warn' ? GOLD : RED

  ctx.save()
  if (phase === 'red') {
    const scan = Math.sin(elapsedMs * 0.006) * d.stageW * 0.25
    const grad = ctx.createLinearGradient(m.cx, eyeY, m.cx + scan, d.stageY + d.stageH)
    grad.addColorStop(0, 'rgba(255, 51, 85, 0.34)')
    grad.addColorStop(1, 'rgba(255, 51, 85, 0.03)')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.moveTo(m.cx, eyeY)
    ctx.lineTo(m.cx + scan - d.stageW * 0.22, d.stageY + d.stageH)
    ctx.lineTo(m.cx + scan + d.stageW * 0.22, d.stageY + d.stageH)
    ctx.closePath()
    ctx.fill()
  }
  ctx.fillStyle = 'rgba(8, 13, 24, 0.94)'
  ctx.strokeStyle = eyeCol
  ctx.shadowColor = eyeCol
  ctx.shadowBlur = phase === 'red' ? 18 : 10
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.ellipse(m.cx, eyeY, eyeRx, eyeRy, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  if (phase !== 'green') {
    const px = m.cx + (phase === 'red' ? Math.sin(elapsedMs * 0.006) * 12 : 0)
    ctx.fillStyle = eyeCol
    ctx.beginPath()
    ctx.arc(px, eyeY, eyeRy * 0.52, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()

  // Continuous C1-smooth stride phase integration:
  // Speed = 0.017 rad/ms on GREEN, decelerates linearly to 0 over WARN (650ms), stays 0 on RED, accelerates back on GREEN!
  const wRun = 0.017
  const warnDur = 650
  const accelDur = 350
  const phaseAtWarnStart = 3400 * wRun
  const phaseAtRedStart = phaseAtWarnStart + 0.5 * wRun * warnDur

  let stridePhase: number
  let speedRatio: number
  if (T < 3400) {
    stridePhase = T * wRun
    speedRatio = 1
  } else if (T < 4050) {
    const u = (T - 3400) / warnDur // 0 -> 1
    stridePhase = phaseAtWarnStart + wRun * warnDur * (u - 0.5 * u * u)
    speedRatio = 1 - u
  } else if (T < 7200) {
    stridePhase = phaseAtRedStart // completely frozen at exact stopped pose!
    speedRatio = 0
  } else {
    const dtG = T - 7200
    if (dtG < accelDur) {
      const u = dtG / accelDur
      stridePhase = phaseAtRedStart + 0.5 * wRun * accelDur * u * u
      speedRatio = u
    } else {
      stridePhase = phaseAtRedStart + 0.5 * wRun * accelDur + (dtG - accelDur) * wRun
      speedRatio = 1
    }
  }

  // Keep poseAmp gently continuous (1.0 running -> 0.82 frozen mid-stride) so there is ZERO jump-cut!
  const poseAmp = 0.82 + 0.18 * speedRatio
  const dustPulse = Math.max(0, 1 - Math.abs(Math.sin(stridePhase)) * 1.4)

  drawRunningStatue(ctx, m.p1HomeX, m.floorY - 12, m.figH * 0.9, P1, {
    stridePhase,
    poseAmp,
    speedRatio,
    showFreezeFrame: phase === 'red',
    dustPulse,
  })

  if (!solo) {
    const shakeX = p2CaughtAge >= 0 && p2CaughtAge < 220 ? Math.sin(p2CaughtAge * 0.14) * (1 - p2CaughtAge / 220) * 8 : 0
    ctx.save()
    if (shakeX !== 0) ctx.translate(shakeX, 0)
    const p2Twitch = T >= 5200 && T < 5750 ? Math.sin(((T - 5200) / 550) * Math.PI) : 0
    const p2Phase = stridePhase + 1.4 + (T >= 5200 && T < 5750 ? Math.sin(((T - 5200) / 550) * Math.PI) * 0.45 : 0)
    drawRunningStatue(ctx, m.p2HomeX, m.floorY - 12, m.figH * 0.9, p2CaughtAge >= 0 && p2CaughtAge < 280 ? '#ff6680' : P2, {
      stridePhase: p2Phase,
      poseAmp,
      speedRatio,
      showFreezeFrame: phase === 'red',
      twitch: p2Twitch,
      caughtRecoil: p2CaughtAge >= 0 ? Math.max(0, 1 - p2CaughtAge / 600) : 0,
      dustPulse: Math.max(0, 1 - Math.abs(Math.sin(p2Phase)) * 1.4),
    })
    if (p2CaughtAge >= 0) {
      const prog = clamp01(p2CaughtAge / 900)
      ctx.fillStyle = `rgba(255, 51, 85, ${((1 - prog) * 0.34).toFixed(2)})`
      ctx.fillRect(m.p2LaneX0, m.arenaTop, m.p2LaneW, d.stageY + d.stageH - m.arenaTop)
      drawBurstRing(ctx, m.p2HomeX, m.floorY - m.figH * 0.5, RED, prog, 48)
      drawTag(ctx, m.p2HomeX, m.arenaTop + 56, pt ? '⚡ APANHADO! −12%' : '⚡ CAUGHT! −12%', RED)
    }
    ctx.restore()
  }

  // Mini bottom race progress bar with small running avatars!
  const barX = d.stageX + 24
  const barW = d.stageW - 48
  const barY = d.stageY + d.stageH - 14
  const drawTinyRunner = (rx: number, ry: number, col: string, running: boolean, off: number) => {
    const stride = running ? Math.sin(elapsedMs * 0.022 + off) : 0
    const bob = running ? Math.abs(Math.cos(elapsedMs * 0.022 + off)) * 2 : 0
    ctx.save()
    ctx.strokeStyle = col
    ctx.fillStyle = '#071124'
    ctx.shadowColor = col
    ctx.shadowBlur = 6
    ctx.lineWidth = 2
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.arc(rx + (running ? 2 : 0), ry - 16 - bob, 3, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(rx + (running ? 1.5 : 0), ry - 13 - bob)
    ctx.lineTo(rx, ry - 7 - bob)
    ctx.moveTo(rx + 1, ry - 12 - bob)
    ctx.lineTo(rx + stride * 5, ry - 8 - bob)
    ctx.moveTo(rx + 1, ry - 12 - bob)
    ctx.lineTo(rx - stride * 5, ry - 8 - bob)
    ctx.moveTo(rx, ry - 7 - bob)
    ctx.lineTo(rx + stride * 5, ry - bob * 0.4)
    ctx.moveTo(rx, ry - 7 - bob)
    ctx.lineTo(rx - stride * 5, ry - bob * 0.4)
    ctx.stroke()
    ctx.restore()
  }

  ctx.save()
  ctx.fillStyle = 'rgba(15, 23, 42, 0.9)'
  ctx.beginPath()
  ctx.roundRect(barX, barY, barW, 8, 4)
  ctx.fill()
  ctx.fillStyle = P1
  ctx.beginPath()
  ctx.roundRect(barX, barY, barW * (p1Prog / 100), 8, 4)
  ctx.fill()
  drawTinyRunner(barX + barW * (p1Prog / 100), barY + 1, P1, phase === 'green', 0)
  if (!solo) {
    drawTinyRunner(barX + barW * (p2Prog / 100), barY + 1, p2CaughtAge >= 0 ? RED : P2, phase === 'green', 1.6)
  }
  ctx.fillStyle = '#ffffff'
  ctx.font = '900 12px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('🏁', barX + barW + 10, barY + 5)
  ctx.restore()

  drawTag(
    ctx,
    m.cx,
    eyeY + 26,
    phase === 'green'
      ? pt
        ? '🟢 CORRE NO LUGAR!'
        : '🟢 GREEN · RUN!'
      : phase === 'warn'
        ? pt
          ? '🟡 ATENÇÃO…'
          : '🟡 SLOW DOWN…'
        : pt
          ? '🔴 CONGELA!'
          : '🔴 RED · FREEZE!',
    eyeCol,
  )
  if (phase === 'red') {
    drawTag(ctx, m.p1HomeX, m.arenaTop + 56, pt ? '❄️ CONGELADO!' : '❄️ FROZEN!', P1)
  }
  ctx.restore()
}

export function drawLiveGameIntroDemo(gameId: Exclude<GameId, 'laser-dodge'>, rawD: IntroDemoCtx): void {
  const d: IntroDemoCtx =
    rawD.elapsedMs >= 0 && Number.isFinite(rawD.elapsedMs) ? rawD : { ...rawD, elapsedMs: 0 }
  switch (gameId) {
    case 'pose-wall':
      drawPoseWallLiveDemo(d)
      return
    case 'rhythm-strike':
      drawRhythmStrikeLiveDemo(d)
      return
    case 'puppet-volley':
      drawPuppetVolleyLiveDemo(d)
      return
    case 'avatar-brawl':
      drawAvatarBrawlLiveDemo(d)
      return
    case 'lava-circle':
      drawLavaCircleLiveDemo(d)
      return
    case 'punch-lines':
      drawPunchLinesLiveDemo(d)
      return
    case 'bug-smash':
      drawBugSmashLiveDemo(d)
      return
    case 'sky-juggle':
      drawSkyJuggleLiveDemo(d)
      return
    case 'pose-memory':
      drawPoseMemoryLiveDemo(d)
      return
    case 'jump-tug':
      drawJumpTugLiveDemo(d)
      return
    case 'cyber-hoverboard':
      drawCyberHoverboardLiveDemo(d)
      return
    case 'fruit-slice':
      drawFruitSliceLiveDemo(d)
      return
    case 'goofy-dance':
      drawGoofyDanceLiveDemo(d)
      return
    case 'freeze-statue':
      drawFreezeStatueLiveDemo(d)
      return
  }
}
