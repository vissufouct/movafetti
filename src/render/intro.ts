import type { ContentRect } from '../core/transform'
import type { ReadyState } from '../core/readiness'
import type { GameId } from '../core/types'
import { GAMES } from '../core/strings'

const P1 = '#22e5ff'
const P2 = '#ff8a1f'
const RED = '#ff3355'
const GOLD = '#ffd84d'
const LIME = '#a3e635'

export const INTRO_DURATION_MS = 4000

const SHORT_SUB: Record<GameId, string> = {
  'pose-wall': 'Match the shape & hold still',
  'laser-dodge': 'Dodge red · Grab gold',
  'rhythm-strike': 'Hit rings on the beat',
  'pose-copycat': 'Freeze a pose · Copy it',
  'puppet-volley': 'Keep it up · Over the net',
  'avatar-brawl': 'Move · Punch · Kick · Block',
  'lava-circle': 'Jump outside lava first!',
  'punch-lines': 'Jump · Crouch · Side-Dodge',
  'bug-smash': 'Smash bugs · Spare butterflies',
  'sky-juggle': 'Keep most balls in the air',
  'pose-memory': 'Memorize 6 poses · Recall them',
  'jump-tug': 'Jump fast to push the rope flag',
}

function drawTag(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string) {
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
    lArmAngle?: number
    rArmAngle?: number
    lLegSpread?: number
    rLegSpread?: number
    kickDir?: number
    punchDir?: number
    shield?: boolean
  } = {},
) {
  const crouch = opts.crouch ?? 0
  const jy = opts.jumpY ?? 0
  const hipY = floorY - h * (0.48 - crouch * 0.2) - jy
  const shY = hipY - h * 0.3
  const headY = shY - h * 0.14
  const armLen = h * 0.28
  const legLen = h * 0.45

  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = Math.max(4, h * 0.045)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  ctx.beginPath()
  ctx.arc(x, headY, h * 0.085, 0, Math.PI * 2)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(x, shY)
  ctx.lineTo(x, hipY)
  ctx.stroke()

  const la = opts.lArmAngle ?? -2.2
  const ra = opts.rArmAngle ?? -0.9
  const lx = opts.punchDir && opts.punchDir < 0 ? x - armLen * 1.35 : x + Math.cos(la) * armLen
  const ly = opts.punchDir && opts.punchDir < 0 ? shY : shY - Math.sin(la) * armLen
  const rx = opts.punchDir && opts.punchDir > 0 ? x + armLen * 1.35 : x + Math.cos(ra) * armLen
  const ry = opts.punchDir && opts.punchDir > 0 ? shY : shY - Math.sin(ra) * armLen
  ctx.beginPath()
  ctx.moveTo(x, shY + h * 0.04)
  ctx.lineTo(lx, ly)
  ctx.moveTo(x, shY + h * 0.04)
  ctx.lineTo(rx, ry)
  ctx.stroke()

  const ls = opts.lLegSpread ?? 0.22
  const rs = opts.rLegSpread ?? 0.22
  const lFootX = opts.kickDir && opts.kickDir < 0 ? x - legLen * 0.95 : x - legLen * ls
  const lFootY = opts.kickDir && opts.kickDir < 0 ? hipY + h * 0.05 : floorY - jy
  const rFootX = opts.kickDir && opts.kickDir > 0 ? x + legLen * 0.95 : x + legLen * rs
  const rFootY = opts.kickDir && opts.kickDir > 0 ? hipY + h * 0.05 : floorY - jy
  ctx.beginPath()
  ctx.moveTo(x, hipY)
  ctx.lineTo(lFootX, lFootY)
  ctx.moveTo(x, hipY)
  ctx.lineTo(rFootX, rFootY)
  ctx.stroke()

  if (opts.shield) {
    ctx.strokeStyle = color
    ctx.globalAlpha = 0.75
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(x, (shY + hipY) / 2, h * 0.36, 0, Math.PI * 2)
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
  const g = GAMES[gameId]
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
  ctx.fillText(SHORT_SUB[gameId], cx, y0 + headerH * 0.78)

  const stageX = x0 + pad
  const stageY = y0 + headerH
  const stageW = cw - pad * 2
  const stageH = ch - headerH - footerH
  const floorY = stageY + stageH - Math.max(20, Math.round(stageH * 0.08))
  const figH = Math.min(stageH * 0.68, stageW * 0.26)

  ctx.fillStyle = '#080e1c'
  ctx.beginPath()
  ctx.roundRect(stageX, stageY, stageW, stageH, Math.max(14, Math.round(cw * 0.015)))
  ctx.fill()

  const p1X = solo && (gameId === 'pose-wall' || gameId === 'laser-dodge' || gameId === 'rhythm-strike') ? cx : stageX + stageW * 0.28
  const p2X = stageX + stageW * 0.72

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
    drawTag(ctx, p1X, stageY + 26, match ? 'HOLD STILL!' : 'FIT OUTLINE', match ? GOLD : P1)
    if (!solo) {
      drawStick(ctx, p2X, floorY, figH, P2, { lArmAngle: 2.35, rArmAngle: 0.78, lLegSpread: 0.42, rLegSpread: 0.42 })
      drawTag(ctx, p2X, stageY + 26, 'PASS +95', '#34d399')
    }
  } else if (gameId === 'laser-dodge') {
    const beamActive = t > 0.45 && t < 0.8
    const beamY = floorY - figH * 0.78
    ctx.strokeStyle = RED
    ctx.lineWidth = beamActive ? 8 : 3
    if (!beamActive) ctx.setLineDash([10, 8])
    ctx.beginPath()
    ctx.moveTo(stageX + 12, beamY)
    ctx.lineTo(stageX + stageW - 12, beamY)
    ctx.stroke()
    ctx.setLineDash([])
    const duck = t > 0.35 && t < 0.85 ? 1 : 0
    drawStick(ctx, p1X, floorY, figH, P1, { crouch: duck })
    drawTag(ctx, p1X, stageY + 26, '▼ DUCK', RED)
    if (!solo) {
      const jumpY = t > 0.35 && t < 0.75 ? Math.sin(((t - 0.35) / 0.4) * Math.PI) * figH * 0.35 : 0
      drawStick(ctx, p2X, floorY, figH, P2, { jumpY })
      drawTag(ctx, p2X, stageY + 26, '▲ JUMP', P2)
    }
    drawTag(ctx, cx, stageY + stageH - 16, '⚡ GOLD = ATTACK', GOLD)
  } else if (gameId === 'rhythm-strike') {
    const ringR = 16 + 38 * (1 - t)
    const tx = p1X + figH * 0.34
    const ty = floorY - figH * 0.72
    ctx.strokeStyle = P1
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(tx, ty, 18, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(tx, ty, ringR, 0, Math.PI * 2)
    ctx.stroke()
    const hit = t > 0.8
    drawStick(ctx, p1X, floorY, figH, P1, { punchDir: hit ? 1 : 0 })
    drawTag(ctx, tx, ty - 34, hit ? 'PERFECT!' : 'STRIKE!', hit ? GOLD : P1)
    if (!solo) {
      drawStick(ctx, p2X, floorY, figH, P2, { punchDir: hit ? -1 : 0 })
      drawTag(ctx, p2X, stageY + 26, 'ON THE BEAT', P2)
    }
  } else if (gameId === 'pose-copycat') {
    const copied = t > 0.45
    drawStick(ctx, p1X, floorY, figH, P1, { lArmAngle: 2.6, rArmAngle: 0.2, rLegSpread: 0.5 })
    drawStick(ctx, p2X, floorY, figH, P2, {
      lArmAngle: copied ? 2.6 : -2.2,
      rArmAngle: copied ? 0.2 : -0.9,
      rLegSpread: copied ? 0.5 : 0.2,
    })
    drawTag(ctx, p1X, stageY + 26, '1. FREEZE POSE', P1)
    drawTag(ctx, p2X, stageY + 26, copied ? '2. MATCH!' : '2. COPY IT', copied ? '#34d399' : P2)
  } else if (gameId === 'puppet-volley') {
    ctx.strokeStyle = P1
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(cx, floorY)
    ctx.lineTo(cx, floorY - figH * 0.65)
    ctx.stroke()
    const bx = p1X + (p2X - p1X) * t
    const by = floorY - figH * 0.6 - Math.sin(t * Math.PI) * figH * 0.65
    ctx.fillStyle = LIME
    ctx.beginPath()
    ctx.arc(bx, by, 14, 0, Math.PI * 2)
    ctx.fill()
    drawStick(ctx, p1X, floorY, figH, P1, { rArmAngle: t < 0.25 ? 1.1 : -0.9 })
    drawStick(ctx, p2X, floorY, figH, P2, { lArmAngle: t > 0.75 ? 2.0 : -2.2 })
    drawTag(ctx, p1X, stageY + 26, 'HIT BALL', P1)
    drawTag(ctx, cx, stageY + 26, 'OVER NET', LIME)
    drawTag(ctx, p2X, stageY + 26, 'FIRST TO 5', P2)
  } else if (gameId === 'avatar-brawl') {
    const f1X = cx - 86 + Math.sin(t * Math.PI * 2) * 18
    const f2X = cx + 86 - Math.sin(t * Math.PI * 2) * 18
    const p1Punch = t > 0.2 && t < 0.45
    const p2Kick = t > 0.65 && t < 0.9
    drawStick(ctx, f1X, floorY, figH, P1, { punchDir: p1Punch ? 1 : 0, shield: p2Kick })
    drawStick(ctx, f2X, floorY, figH, P2, { kickDir: p2Kick ? -1 : 0, shield: p1Punch })
    if (p1Punch || p2Kick) {
      ctx.fillStyle = GOLD
      ctx.beginPath()
      ctx.arc(cx, floorY - figH * 0.6, 16, 0, Math.PI * 2)
      ctx.fill()
    }
    drawTag(ctx, f1X, stageY + 26, p1Punch ? 'PUNCH!' : p2Kick ? 'HANDS UP = BLOCK' : 'STEP TO MOVE', P1)
    drawTag(ctx, f2X, stageY + 26, p2Kick ? 'KICK!' : p1Punch ? 'BLOCK!' : 'FIGHT!', P2)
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
    const showCard = t < 0.5
    if (showCard) {
      ctx.strokeStyle = P1
      ctx.lineWidth = 2
      for (let i = 0; i < 6; i++) {
        const col = i % 3
        const row = Math.floor(i / 3)
        ctx.strokeRect(cx - 110 + col * 76, stageY + 46 + row * 56, 66, 46)
      }
      drawTag(ctx, cx, stageY + 26, '1. MEMORIZE 6 POSES', P1)
    } else {
      drawStick(ctx, cx, floorY, figH, P1, { lArmAngle: 2.3, rArmAngle: 0.8 })
      drawTag(ctx, cx, stageY + 26, '2. STRIKE FROM MEMORY!', '#34d399')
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
      ctx.fillText(`STARTING IN ${readyState.countdownDigit}…`, cx, footerTop + footerH * 0.42)
      ctx.font = `italic 900 ${Math.round(stageH * 0.56)}px "Arial Black", Impact, system-ui, sans-serif`
      ctx.fillStyle = GOLD
      ctx.fillText(String(readyState.countdownDigit), cx, stageY + stageH * 0.52)
      ctx.shadowBlur = 0
    } else {
      const p1Ready = readyState.lanes.P1.latched
      const p2Ready = readyState.lanes.P2.latched
      const msg = solo
        ? p1Ready
          ? '✓ READY!'
          : '✋ RAISE YOUR HAND TO START COUNTDOWN!'
        : p1Ready && !p2Ready
          ? 'P1 READY ✓  ·  ✋ P2 RAISE HAND TO START!'
          : !p1Ready && p2Ready
            ? '✋ P1 RAISE HAND TO START!  ·  P2 READY ✓'
            : '✋ BOTH PLAYERS: RAISE HAND TO START COUNTDOWN!'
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
  } else if (gameId === 'pose-copycat') {
    const copied = t > 0.45
    drawStick(ctx, p1X, floorY, figH, P1, { lArmAngle: 2.6, rArmAngle: 0.2, rLegSpread: 0.5 })
    drawStick(ctx, p2X, floorY, figH, P2, {
      lArmAngle: copied ? 2.6 : -2.2,
      rArmAngle: copied ? 0.2 : -0.9,
      rLegSpread: copied ? 0.5 : 0.2,
    })
    drawTag(ctx, p1X, 18, 'FREEZE', P1)
    drawTag(ctx, p2X, 18, copied ? 'MATCH!' : 'COPY', copied ? '#34d399' : P2)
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
  }
  ctx.restore()
}
