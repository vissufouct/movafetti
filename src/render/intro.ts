import type { ContentRect } from '../core/transform'
import type { ReadyState } from '../core/readiness'
import type { GameId } from '../core/types'
import { getGameMeta, getLanguage, localizeCue, t as tr } from '../core/i18n'

const P1 = '#22e5ff'
const P2 = '#84ff00'
const RED = '#ff3355'
const GOLD = '#ffd84d'
const LIME = '#a3e635'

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

function drawStepStrip(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  steps: readonly [string, string, string],
  activeIdx: number,
) {
  ctx.save()
  ctx.font = '900 12px system-ui, sans-serif'
  const gap = 10
  const widths = steps.map((s) => ctx.measureText(s).width + 22)
  const totalW = widths.reduce((a, b) => a + b, 0) + gap * 2
  let x = cx - totalW / 2
  for (let i = 0; i < 3; i++) {
    const w = widths[i]
    const active = i === activeIdx
    ctx.fillStyle = active ? 'rgba(34, 229, 255, 0.22)' : 'rgba(15, 23, 42, 0.85)'
    ctx.strokeStyle = active ? P1 : 'rgba(148, 163, 184, 0.35)'
    ctx.lineWidth = active ? 2.5 : 1.5
    ctx.beginPath()
    ctx.roundRect(x, y - 13, w, 26, 13)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = active ? '#ffffff' : '#94a3b8'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(steps[i], x + w / 2, y + 0.5)
    x += w + gap
  }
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
  const t = (elapsedMs % 2000) / 2000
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
  const floorY = stageY + stageH - Math.max(20, Math.round(stageH * 0.08))
  const figH = Math.min(stageH * 0.66, stageW * 0.25)
  const phase = Math.floor((elapsedMs % 6000) / 2000) as 0 | 1 | 2
  const pt = getLanguage() === 'pt'

  ctx.fillStyle = '#080e1c'
  ctx.beginPath()
  ctx.roundRect(stageX, stageY, stageW, stageH, Math.max(14, Math.round(cw * 0.015)))
  ctx.fill()

  const p1X = solo && (gameId === 'pose-wall' || gameId === 'laser-dodge' || gameId === 'rhythm-strike') ? cx : stageX + stageW * 0.28
  const p2X = stageX + stageW * 0.72

  if (gameId === 'pose-wall') {
    // 3 real poses showcased in sequence: Star -> Overhead V -> Squat
    const poses = [
      { label: pt ? '1. ESTRELA' : '1. STAR POSE', lArmAngle: 2.35, rArmAngle: 0.78, lLegSpread: 0.44, rLegSpread: 0.44, crouch: 0 },
      { label: pt ? '2. V AO ALTO' : '2. OVERHEAD V', lArmAngle: 2.05, rArmAngle: 1.09, lLegSpread: 0.22, rLegSpread: 0.22, crouch: 0 },
      { label: pt ? '3. AGACHAMENTO' : '3. SQUAT', lArmAngle: 3.05, rArmAngle: 0.08, lLegSpread: 0.46, rLegSpread: 0.46, crouch: 0.85 },
    ] as const
    drawStepStrip(ctx, cx, stageY + 22, [poses[0].label, poses[1].label, poses[2].label], phase)
    const cur = poses[phase]
    const scale = 0.52 + 0.48 * t
    const match = t > 0.3
    ctx.save()
    ctx.translate(p1X, floorY - figH * 0.48)
    ctx.scale(scale, scale)
    ctx.translate(-p1X, -(floorY - figH * 0.48))
    drawStick(ctx, p1X, floorY, figH * 1.06, 'rgba(255,216,77,0.52)', { ...cur, ghost: true })
    ctx.restore()
    drawStick(ctx, p1X, floorY, figH, P1, {
      ...(match ? cur : { lArmAngle: -2.2, rArmAngle: -0.9, lLegSpread: 0.2, rLegSpread: 0.2, crouch: 0 }),
      dots: ['hands', 'knees'],
    })
    drawTag(ctx, p1X, stageY + 52, match ? (pt ? 'SEGURA!' : 'HOLD STILL!') : (pt ? 'ENCAIXA!' : 'MATCH POSE'), match ? GOLD : P1)
    if (!solo) {
      drawStick(ctx, p2X, floorY, figH, P2, { ...cur, dots: ['hands', 'knees'] })
      drawTag(ctx, p2X, stageY + 52, 'PASS +95', '#34d399')
    }
  } else if (gameId === 'laser-dodge') {
    // 3 phases: 1. Duck High Red -> 2. Jump Low Red -> 3. Grab Gold Counterattack
    drawStepStrip(
      ctx,
      cx,
      stageY + 22,
      pt ? ['1. BAIXA (VERMELHO)', '2. SALTA (BAIXO)', '3. TOCA DOURADO'] : ['1. DUCK HIGH', '2. JUMP LOW', '3. GRAB GOLD'],
      phase,
    )
    const beamActive = t > 0.35 && t < 0.82
    const beamColor = phase === 2 ? GOLD : RED
    const beamY = phase === 0 ? floorY - figH * 0.78 : phase === 1 ? floorY - figH * 0.2 : floorY - figH * 0.62
    ctx.strokeStyle = beamColor
    ctx.lineWidth = beamActive ? 9 : 3
    if (!beamActive) ctx.setLineDash([10, 8])
    ctx.beginPath()
    ctx.moveTo(stageX + 12, beamY)
    ctx.lineTo(stageX + stageW - 12, beamY)
    ctx.stroke()
    ctx.setLineDash([])
    const duck = phase === 0 && t > 0.28 && t < 0.86 ? 1 : 0
    const jumpY = phase === 1 && t > 0.3 && t < 0.78 ? Math.sin(((t - 0.3) / 0.48) * Math.PI) * figH * 0.38 : 0
    const grabGold = phase === 2 && t > 0.32
    drawStick(ctx, p1X, floorY, figH, P1, {
      crouch: duck,
      jumpY,
      lArmAngle: grabGold ? 1.85 : -2.2,
      rArmAngle: grabGold ? 1.25 : -0.9,
      dots: ['hands'],
    })
    drawTag(
      ctx,
      p1X,
      stageY + 52,
      phase === 0 ? (pt ? '▼ BAIXA-TE!' : '▼ DUCK!') : phase === 1 ? (pt ? '▲ SALTA!' : '▲ JUMP!') : (pt ? '⚡ CONTRA-ATAQUE!' : '⚡ COUNTERATTACK!'),
      beamColor,
    )
    if (!solo) {
      drawStick(ctx, p2X, floorY, figH, P2, { crouch: duck, jumpY, dots: ['hands'] })
    }
  } else if (gameId === 'rhythm-strike') {
    // 3 phases: 1. Punch Ring -> 2. Kick Low Ring -> 3. Duck Bar
    drawStepStrip(
      ctx,
      cx,
      stageY + 22,
      pt ? ['1. SOCO NO ANEL', '2. PONTAPÉ BAIXO', '3. BAIXA NA BARRA'] : ['1. PUNCH RING', '2. KICK LOW', '3. DUCK BAR'],
      phase,
    )
    const hit = t > 0.72
    if (phase === 2) {
      const barY = floorY - figH * 0.78
      ctx.strokeStyle = GOLD
      ctx.lineWidth = 8
      ctx.beginPath()
      ctx.moveTo(stageX + 16, barY)
      ctx.lineTo(stageX + stageW - 16, barY)
      ctx.stroke()
      drawStick(ctx, p1X, floorY, figH, P1, { crouch: t > 0.35 ? 1 : 0, dots: ['hands', 'feet'] })
      if (!solo) drawStick(ctx, p2X, floorY, figH, P2, { crouch: t > 0.35 ? 1 : 0, dots: ['hands', 'feet'] })
    } else {
      const ringR = 16 + 38 * (1 - t)
      const tx = p1X + figH * 0.36
      const ty = phase === 0 ? floorY - figH * 0.72 : floorY - figH * 0.34
      ctx.strokeStyle = P1
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.arc(tx, ty, 18, 0, Math.PI * 2)
      ctx.stroke()
      ctx.strokeStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(tx, ty, ringR, 0, Math.PI * 2)
      ctx.stroke()
      drawStick(ctx, p1X, floorY, figH, P1, {
        punchDir: phase === 0 && hit ? 1 : 0,
        kickDir: phase === 1 && hit ? 1 : 0,
        dots: ['hands', 'feet'],
      })
      drawTag(ctx, tx, ty - 34, hit ? (pt ? 'PERFEITO!' : 'PERFECT!') : (pt ? 'ACERTA!' : 'STRIKE!'), hit ? GOLD : P1)
      if (!solo) {
        drawStick(ctx, p2X, floorY, figH, P2, {
          punchDir: phase === 0 && hit ? -1 : 0,
          kickDir: phase === 1 && hit ? -1 : 0,
          dots: ['hands', 'feet'],
        })
      }
    }
  } else if (gameId === 'puppet-volley') {
    drawStepStrip(
      ctx,
      cx,
      stageY + 22,
      pt ? ['1. TOQUE DE MÃO', '2. JOELHO / PÉ', '3. VÁRIAS BOLAS!'] : ['1. WRIST DRIVE', '2. KNEE / FOOT', '3. MULTI-BALL!'],
      phase,
    )
    ctx.strokeStyle = P1
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(cx, floorY)
    ctx.lineTo(cx, floorY - figH * 0.62)
    ctx.stroke()
    const bx = p1X + (p2X - p1X) * t
    const by = floorY - figH * 0.58 - Math.sin(t * Math.PI) * figH * 0.62
    ctx.fillStyle = LIME
    ctx.beginPath()
    ctx.arc(bx, by, 14, 0, Math.PI * 2)
    ctx.fill()
    if (phase === 2) {
      const b2x = p2X - (p2X - p1X) * t
      const b2y = floorY - figH * 0.55 - Math.sin(((t + 0.35) % 1) * Math.PI) * figH * 0.52
      ctx.fillStyle = GOLD
      ctx.beginPath()
      ctx.arc(b2x, b2y, 12, 0, Math.PI * 2)
      ctx.fill()
    }
    drawStick(ctx, p1X, floorY, figH, P1, {
      rArmAngle: phase !== 1 && t < 0.3 ? 1.15 : -0.9,
      kickDir: phase === 1 && t < 0.3 ? 1 : 0,
      dots: ['hands', 'knees', 'feet'],
    })
    drawStick(ctx, p2X, floorY, figH, P2, {
      lArmAngle: t > 0.72 ? 2.0 : -2.2,
      dots: ['hands', 'knees', 'feet'],
    })
  } else if (gameId === 'avatar-brawl') {
    drawStepStrip(
      ctx,
      cx,
      stageY + 22,
      pt ? ['1. SOCA E AVANÇA', '2. CHUTA FORTE', '3. MÃOS = BLOQUEIO'] : ['1. PUNCH & ADVANCE', '2. POWER KICK', '3. HANDS = BLOCK'],
      phase,
    )
    const lunge = phase < 2 ? Math.sin(t * Math.PI) * 34 : 0
    const f1X = cx - 90 + lunge
    const f2X = cx + 90 - (phase === 2 ? Math.sin(t * Math.PI) * 28 : 0)
    const p1Punch = phase === 0 && t > 0.25 && t < 0.72
    const p1Kick = phase === 1 && t > 0.25 && t < 0.72
    const p1Block = phase === 2
    const p2Punch = phase === 2 && t > 0.3 && t < 0.75
    drawStick(ctx, f1X, floorY, figH, P1, {
      punchDir: p1Punch ? 1 : 0,
      kickDir: p1Kick ? 1 : 0,
      shield: p1Block,
      lArmAngle: p1Block ? 1.65 : -2.2,
      rArmAngle: p1Block ? 1.45 : -0.9,
      lean: p1Punch || p1Kick ? 0.16 : 0,
      dots: ['hands', 'feet'],
    })
    drawStick(ctx, f2X, floorY, figH, P2, {
      punchDir: p2Punch ? -1 : 0,
      shield: p1Punch,
      dots: ['hands', 'feet'],
    })
    if (p1Punch || p1Kick || p2Punch) {
      ctx.fillStyle = GOLD
      ctx.beginPath()
      ctx.arc(cx, floorY - figH * 0.56, 18, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (gameId === 'lava-circle') {
    const erupt = t > 0.3
    const p1Out = t > 0.42
    const p2Out = t > 0.68
    // Lava circles on floor
    for (const lx of solo ? [p1X] : [p1X, p2X]) {
      ctx.save()
      ctx.fillStyle = erupt ? 'rgba(255, 68, 20, 0.55)' : 'rgba(255, 138, 31, 0.25)'
      ctx.strokeStyle = erupt ? '#ff4411' : GOLD
      ctx.lineWidth = erupt ? 5 : 3
      ctx.beginPath()
      ctx.ellipse(lx, floorY, 54, 14, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }
    const p1Pos = p1Out ? p1X + 68 : p1X
    const p1Jump = t > 0.35 && t < 0.55 ? Math.sin(((t - 0.35) / 0.2) * Math.PI) * 32 : 0
    drawStick(ctx, p1Pos, floorY, figH, P1, { jumpY: p1Jump })
    drawTag(ctx, p1Pos, stageY + 26, p1Out ? '+1 FIRST OUT!' : 'LAVA! JUMP OUT!', p1Out ? '#34d399' : RED)
    if (!solo) {
      const p2Pos = p2Out ? p2X + 68 : p2X
      drawStick(ctx, p2Pos, floorY, figH, P2)
      drawTag(ctx, p2Pos, stageY + 26, p2Out ? 'SAFE' : 'ESCAPE!', p2Out ? P2 : GOLD)
    }
  } else if (gameId === 'punch-lines') {
    const fromLeft = t < 0.5
    const phaseT = fromLeft ? t * 2 : (t - 0.5) * 2
    const stretch = phaseT < 0.25 ? 0 : phaseT < 0.55 ? (phaseT - 0.25) / 0.3 : phaseT < 0.8 ? 1 : Math.max(0, 1 - (phaseT - 0.8) / 0.2)
    const lineY = fromLeft ? floorY - figH * 0.72 : floorY - figH * 0.48
    const startX = fromLeft ? stageX + 8 : stageX + stageW - 8
    const endX = fromLeft ? stageX + 8 + (cx - stageX - 8) * stretch : stageX + stageW - 8 - (stageX + stageW - 8 - cx) * stretch

    if (stretch > 0.02) {
      ctx.save()
      ctx.strokeStyle = RED
      ctx.lineWidth = 10
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(startX, lineY)
      ctx.lineTo(endX, lineY)
      ctx.stroke()
      ctx.fillStyle = GOLD
      ctx.beginPath()
      ctx.arc(endX, lineY, 12, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    const dodgeX = fromLeft ? cx + 48 : cx - 48
    drawStick(ctx, stretch > 0.15 ? dodgeX : cx, floorY, figH, P1)
    drawTag(ctx, cx, stageY + 26, fromLeft ? 'CROUCH / DODGE!' : 'JUMP / DODGE!', RED)
  } else if (gameId === 'bug-smash') {
    const swat = t > 0.45 && t < 0.7
    drawStick(ctx, p1X, floorY, figH, P1, { punchDir: swat ? 1 : 0 })
    // Green bug
    if (!swat) {
      ctx.fillStyle = '#34d399'
      ctx.beginPath()
      ctx.arc(p1X + 54, floorY - figH * 0.65, 13, 0, Math.PI * 2)
      ctx.fill()
    }
    drawTag(ctx, p1X, stageY + 26, swat ? '+10 SMASH!' : 'SWAT BUGS!', '#34d399')
    // Butterfly trap
    const bx = p2X + Math.sin(t * Math.PI * 2) * 24
    ctx.fillStyle = '#f472b6'
    ctx.beginPath()
    ctx.arc(bx - 10, floorY - figH * 0.6, 10, 0, Math.PI * 2)
    ctx.arc(bx + 10, floorY - figH * 0.6, 10, 0, Math.PI * 2)
    ctx.fill()
    drawTag(ctx, p2X, stageY + 26, '✕ AVOID BUTTERFLY', RED)
  } else if (gameId === 'sky-juggle') {
    const b1y = floorY - figH * 0.55 - Math.abs(Math.sin(t * Math.PI * 2)) * figH * 0.55
    const b2y = floorY - figH * 0.55 - Math.abs(Math.cos(t * Math.PI * 2)) * figH * 0.45
    drawStick(ctx, cx, floorY, figH, P1, { lArmAngle: 1.8, rArmAngle: 1.3 })
    ctx.fillStyle = '#34d399'
    ctx.beginPath()
    ctx.arc(cx - 42, b1y, 13, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = GOLD
    ctx.beginPath()
    ctx.arc(cx + 42, b2y, 13, 0, Math.PI * 2)
    ctx.fill()
    drawTag(ctx, cx, stageY + 26, 'KEEP BALLS IN AIR!', GOLD)
  } else if (gameId === 'pose-memory') {
    drawStepStrip(
      ctx,
      cx,
      stageY + 22,
      pt ? ['1. MEMORIZA 6 POSES', '2. CARTÃO VIRA', '3. REPETE AS POSES!'] : ['1. STUDY 6 POSES', '2. CARD FLIPS', '3. STRIKE FROM MEMORY'],
      phase,
    )
    if (phase === 0) {
      const miniPoses = [
        { lArmAngle: 2.35, rArmAngle: 0.78 },
        { lArmAngle: 2.0, rArmAngle: 1.1 },
        { lArmAngle: 3.1, rArmAngle: 0.05 },
        { lArmAngle: 2.6, rArmAngle: -0.9 },
        { lArmAngle: -2.2, rArmAngle: 0.5 },
        { lArmAngle: 1.8, rArmAngle: 1.3, crouch: 0.6 },
      ]
      ctx.strokeStyle = P1
      ctx.lineWidth = 2.5
      for (let i = 0; i < 6; i++) {
        const col = i % 3
        const row = Math.floor(i / 3)
        const bx = cx - 126 + col * 86
        const by = stageY + 48 + row * 72
        ctx.fillStyle = 'rgba(15,23,42,0.9)'
        ctx.beginPath()
        ctx.roundRect(bx, by, 76, 62, 10)
        ctx.fill()
        ctx.stroke()
        drawStick(ctx, bx + 38, by + 54, 42, P1, { ...miniPoses[i], ghost: true })
      }
    } else {
      const poseIdx = phase === 1 ? 0 : 1
      const pOpts = poseIdx === 0 ? { lArmAngle: 2.35, rArmAngle: 0.78, lLegSpread: 0.42, rLegSpread: 0.42 } : { lArmAngle: 2.05, rArmAngle: 1.1, crouch: 0.55 }
      drawStick(ctx, cx, floorY, figH, P1, { ...pOpts, dots: ['hands', 'knees'] })
      drawTag(ctx, cx, stageY + 54, pt ? 'POSE LEMBRADA! +1' : 'RECALLED! +1', '#34d399')
    }
  } else if (gameId === 'jump-tug') {
    const flagX = cx + Math.sin(t * Math.PI) * 52
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(stageX + 20, stageY + 46)
    ctx.lineTo(stageX + stageW - 20, stageY + 46)
    ctx.stroke()
    ctx.fillStyle = GOLD
    ctx.beginPath()
    ctx.moveTo(flagX, stageY + 34)
    ctx.lineTo(flagX + 22, stageY + 46)
    ctx.lineTo(flagX, stageY + 58)
    ctx.closePath()
    ctx.fill()
    const j1 = Math.abs(Math.sin(t * Math.PI * 4)) * 34
    drawStick(ctx, p1X, floorY, figH, P1, { jumpY: j1 })
    if (!solo) drawStick(ctx, p2X, floorY, figH, P2, { jumpY: Math.abs(Math.sin(t * Math.PI * 2)) * 18 })
    drawTag(ctx, cx, stageY + 22, 'JUMP FAST → PUSH FLAG!', GOLD)
  } else if (gameId === 'cyber-hoverboard') {
    const vLabel = pt ? 'HOVERBOARD CYBER' : 'CYBER HOVERBOARD'
    const accent = '#f472b6'
    // Perspective 3-lane highway preview
    const hY = stageY + stageH * 0.24
    ctx.fillStyle = 'rgba(12, 18, 36, 0.72)'
    ctx.strokeStyle = accent
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(cx - stageW * 0.08, hY)
    ctx.lineTo(cx + stageW * 0.08, hY)
    ctx.lineTo(cx + stageW * 0.36, floorY + 6)
    ctx.lineTo(cx - stageW * 0.36, floorY + 6)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    const laneOffset = phase === 0 ? -stageW * 0.16 : phase === 1 ? 0 : stageW * 0.16
    const jY = phase === 1 ? Math.sin(t * Math.PI) * figH * 0.34 : 0
    const cr = phase === 2 ? 0.9 : 0
    drawStick(ctx, cx + laneOffset, floorY, figH * 0.92, accent, { jumpY: jY, crouch: cr, dots: ['hands', 'feet'] })
    drawTag(ctx, cx, stageY + 22, vLabel, accent)
    drawTag(
      ctx,
      cx,
      stageY + 52,
      phase === 0 ? (pt ? '◀ MUDA DE FAIXA ▶' : '◀ SWITCH LANES ▶') : phase === 1 ? (pt ? '▲ SALTA BARREIRAS!' : '▲ JUMP BARRIERS!') : (pt ? '▼ BAIXA NOS PORTÕES!' : '▼ DUCK GATES!'),
      GOLD,
    )
  } else if (gameId === 'fruit-slice') {
    const slashX = cx - stageW * 0.28 + t * stageW * 0.56
    const slashY = stageY + stageH * 0.62 - t * stageH * 0.32
    ctx.strokeStyle = P1
    ctx.lineWidth = 8
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(cx - stageW * 0.28, stageY + stageH * 0.62)
    ctx.lineTo(slashX, slashY)
    ctx.stroke()
    ctx.fillStyle = '#22c55e'
    ctx.beginPath()
    ctx.arc(cx - 28, stageY + stageH * 0.48, 18, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fb923c'
    ctx.beginPath()
    ctx.arc(cx + 34, stageY + stageH * 0.38, 16, 0, Math.PI * 2)
    ctx.fill()
    drawStick(ctx, p1X, floorY, figH, P1, { lArmAngle: -1.8 + t * 2.4, rArmAngle: -0.4 + t * 1.8, dots: ['hands'] })
    if (!solo) drawStick(ctx, p2X, floorY, figH, P2, { lArmAngle: -2.2, rArmAngle: 0.4 - t * 1.6, dots: ['hands'] })
    drawTag(ctx, cx, stageY + 22, pt ? '🍉 CORTA FRUTA · EVITA 💣!' : '🍉 SLICE FRUIT · AVOID 💣!', GOLD)
  }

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
 * Compact 16:9 live How-to-Play animation used on mouse hover over game cards
 * on the landing page and on each game's Choose / Rule Card screen.
 */
export function drawGamePreview(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  gameId: GameId,
  elapsedMs: number,
) {
  const t = (elapsedMs % 2000) / 2000
  const floorY = h - 14
  const figH = Math.min(h * 0.62, 110)
  const cx = w / 2
  const p1X = w * 0.28
  const p2X = w * 0.72

  ctx.save()
  ctx.fillStyle = '#080e1c'
  ctx.fillRect(0, 0, w, h)

  if (gameId === 'pose-wall') {
    const scale = 0.55 + 0.45 * t
    const match = t > 0.35
    ctx.save()
    ctx.translate(p1X, floorY - figH * 0.48)
    ctx.scale(scale, scale)
    ctx.translate(-p1X, -(floorY - figH * 0.48))
    drawStick(ctx, p1X, floorY, figH * 1.05, 'rgba(34,229,255,0.45)', { lArmAngle: 2.35, rArmAngle: 0.78, lLegSpread: 0.42, rLegSpread: 0.42 })
    ctx.restore()
    drawStick(ctx, p1X, floorY, figH, P1, {
      lArmAngle: match ? 2.35 : -2.2,
      rArmAngle: match ? 0.78 : -0.9,
      lLegSpread: match ? 0.42 : 0.2,
      rLegSpread: match ? 0.42 : 0.2,
    })
    drawStick(ctx, p2X, floorY, figH, P2, { lArmAngle: 2.35, rArmAngle: 0.78, lLegSpread: 0.42, rLegSpread: 0.42 })
    drawTag(ctx, cx, 18, match ? 'HOLD STILL!' : 'MATCH SHAPE', match ? GOLD : P1)
  } else if (gameId === 'laser-dodge') {
    const beamActive = t > 0.45 && t < 0.8
    const beamY = floorY - figH * 0.78
    ctx.strokeStyle = RED
    ctx.lineWidth = beamActive ? 6 : 2.5
    if (!beamActive) ctx.setLineDash([8, 6])
    ctx.beginPath()
    ctx.moveTo(8, beamY)
    ctx.lineTo(w - 8, beamY)
    ctx.stroke()
    ctx.setLineDash([])
    drawStick(ctx, p1X, floorY, figH, P1, { crouch: t > 0.35 && t < 0.85 ? 1 : 0 })
    const jumpY = t > 0.35 && t < 0.75 ? Math.sin(((t - 0.35) / 0.4) * Math.PI) * figH * 0.35 : 0
    drawStick(ctx, p2X, floorY, figH, P2, { jumpY })
    drawTag(ctx, p1X, 18, '▼ DUCK', RED)
    drawTag(ctx, p2X, 18, '▲ JUMP', P2)
  } else if (gameId === 'rhythm-strike') {
    const ringR = 11 + 26 * (1 - t)
    const tx = p1X + figH * 0.36
    const ty = floorY - figH * 0.68
    ctx.strokeStyle = P1
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(tx, ty, 12, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(tx, ty, ringR, 0, Math.PI * 2)
    ctx.stroke()
    const hit = t > 0.8
    drawStick(ctx, p1X, floorY, figH, P1, { punchDir: hit ? 1 : 0 })
    drawStick(ctx, p2X, floorY, figH, P2, { punchDir: hit ? -1 : 0 })
    drawTag(ctx, cx, 18, hit ? 'PERFECT!' : 'HIT ON BEAT', hit ? GOLD : P1)
  } else if (gameId === 'puppet-volley') {
    ctx.strokeStyle = P1
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(cx, floorY)
    ctx.lineTo(cx, floorY - figH * 0.65)
    ctx.stroke()
    const bx = p1X + (p2X - p1X) * t
    const by = floorY - figH * 0.58 - Math.sin(t * Math.PI) * figH * 0.62
    ctx.fillStyle = LIME
    ctx.beginPath()
    ctx.arc(bx, by, 9, 0, Math.PI * 2)
    ctx.fill()
    drawStick(ctx, p1X, floorY, figH, P1, { rArmAngle: t < 0.25 ? 1.1 : -0.9 })
    drawStick(ctx, p2X, floorY, figH, P2, { lArmAngle: t > 0.75 ? 2.0 : -2.2 })
    drawTag(ctx, cx, 18, 'OVER NET', LIME)
  } else if (gameId === 'avatar-brawl') {
    const f1X = cx - 48 + Math.sin(t * Math.PI * 2) * 12
    const f2X = cx + 48 - Math.sin(t * Math.PI * 2) * 12
    const p1Punch = t > 0.2 && t < 0.45
    const p2Kick = t > 0.65 && t < 0.9
    drawStick(ctx, f1X, floorY, figH, P1, { punchDir: p1Punch ? 1 : 0, shield: p2Kick })
    drawStick(ctx, f2X, floorY, figH, P2, { kickDir: p2Kick ? -1 : 0, shield: p1Punch })
    drawTag(ctx, f1X, 18, p1Punch ? 'PUNCH!' : p2Kick ? 'BLOCK' : 'MOVE', P1)
    drawTag(ctx, f2X, 18, p2Kick ? 'KICK!' : p1Punch ? 'BLOCK' : 'FIGHT', P2)
  } else if (gameId === 'lava-circle') {
    const erupt = t > 0.3
    const p1Out = t > 0.42
    for (const lx of [p1X, p2X]) {
      ctx.fillStyle = erupt ? 'rgba(255,68,20,0.55)' : 'rgba(255,138,31,0.25)'
      ctx.strokeStyle = erupt ? '#ff4411' : GOLD
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.ellipse(lx, floorY, 34, 9, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
    drawStick(ctx, p1Out ? p1X + 42 : p1X, floorY, figH, P1, { jumpY: t > 0.35 && t < 0.52 ? 18 : 0 })
    drawStick(ctx, p2X, floorY, figH, P2)
    drawTag(ctx, cx, 18, p1Out ? '+1 FIRST OUT!' : 'JUMP OUT!', p1Out ? '#34d399' : RED)
  } else if (gameId === 'punch-lines') {
    const fromLeft = t < 0.5
    const phaseT = fromLeft ? t * 2 : (t - 0.5) * 2
    const stretch = phaseT < 0.25 ? 0 : phaseT < 0.6 ? Math.min(1, (phaseT - 0.25) / 0.35) : Math.max(0, 1 - (phaseT - 0.6) / 0.4)
    const lineY = fromLeft ? floorY - figH * 0.72 : floorY - figH * 0.46
    const startX = fromLeft ? 6 : w - 6
    const endX = fromLeft ? 6 + (cx - 6) * stretch : w - 6 - (w - 6 - cx) * stretch
    if (stretch > 0.02) {
      ctx.strokeStyle = RED
      ctx.lineWidth = 7
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(startX, lineY)
      ctx.lineTo(endX, lineY)
      ctx.stroke()
      ctx.fillStyle = GOLD
      ctx.beginPath()
      ctx.arc(endX, lineY, 8, 0, Math.PI * 2)
      ctx.fill()
    }
    drawStick(ctx, stretch > 0.15 ? (fromLeft ? cx + 32 : cx - 32) : cx, floorY, figH, P1)
    drawTag(ctx, cx, 18, fromLeft ? 'CROUCH / DODGE!' : 'JUMP / DODGE!', RED)
  } else if (gameId === 'bug-smash') {
    const swat = t > 0.45 && t < 0.7
    drawStick(ctx, p1X, floorY, figH, P1, { punchDir: swat ? 1 : 0 })
    if (!swat) {
      ctx.fillStyle = '#34d399'
      ctx.beginPath()
      ctx.arc(p1X + 34, floorY - figH * 0.65, 9, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.fillStyle = '#f472b6'
    ctx.beginPath()
    ctx.arc(p2X, floorY - figH * 0.6, 9, 0, Math.PI * 2)
    ctx.fill()
    drawTag(ctx, cx, 18, 'SMASH BUGS · NO 🦋', '#34d399')
  } else if (gameId === 'sky-juggle') {
    const b1y = floorY - figH * 0.55 - Math.abs(Math.sin(t * Math.PI * 2)) * figH * 0.5
    drawStick(ctx, cx, floorY, figH, P1, { lArmAngle: 1.8, rArmAngle: 1.3 })
    ctx.fillStyle = GOLD
    ctx.beginPath()
    ctx.arc(cx + 26, b1y, 9, 0, Math.PI * 2)
    ctx.fill()
    drawTag(ctx, cx, 18, 'KEEP BALLS UP!', GOLD)
  } else if (gameId === 'pose-memory') {
    drawStick(ctx, cx, floorY, figH, P1, { lArmAngle: t > 0.5 ? 2.3 : -2.2, rArmAngle: t > 0.5 ? 0.8 : -0.9 })
    drawTag(ctx, cx, 18, t < 0.5 ? 'MEMORIZE 6 POSES' : 'RECALL!', P1)
  } else if (gameId === 'jump-tug') {
    const flagX = cx + Math.sin(t * Math.PI) * 34
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(14, 34)
    ctx.lineTo(w - 14, 34)
    ctx.stroke()
    ctx.fillStyle = GOLD
    ctx.beginPath()
    ctx.arc(flagX, 34, 7, 0, Math.PI * 2)
    ctx.fill()
    drawStick(ctx, p1X, floorY, figH, P1, { jumpY: Math.abs(Math.sin(t * Math.PI * 4)) * 22 })
    drawStick(ctx, p2X, floorY, figH, P2)
    drawTag(ctx, cx, 16, 'JUMP TO PUSH FLAG!', GOLD)
  } else if (gameId === 'cyber-hoverboard') {
    const accent = '#f472b6'
    const tag = 'LEAN & JUMP!'
    ctx.strokeStyle = accent
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(cx - 22, 30)
    ctx.lineTo(24, floorY)
    ctx.moveTo(cx + 22, 30)
    ctx.lineTo(w - 24, floorY)
    ctx.stroke()
    drawStick(ctx, cx + Math.sin(t * Math.PI * 2) * 34, floorY, figH * 0.85, accent, { jumpY: Math.abs(Math.sin(t * Math.PI * 2)) * 16 })
    drawTag(ctx, cx, 16, tag, accent)
  } else if (gameId === 'fruit-slice') {
    ctx.strokeStyle = P1
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(22, floorY - 20)
    ctx.lineTo(w - 22, 26)
    ctx.stroke()
    ctx.fillStyle = '#22c55e'
    ctx.beginPath()
    ctx.arc(cx - 18, floorY - 44, 10, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fb923c'
    ctx.beginPath()
    ctx.arc(cx + 22, floorY - 62, 9, 0, Math.PI * 2)
    ctx.fill()
    drawTag(ctx, cx, 16, 'SLICE FRUIT!', GOLD)
  }
  ctx.restore()
}
