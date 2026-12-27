export type ConfettiTarget = 'left' | 'right' | 'both'

type Piece = {
  x: number
  y: number
  vx: number
  vy: number
  w: number
  h: number
  rot: number
  vrot: number
  color: string
  life: number
  maxLife: number
  shape: 'rect' | 'circle' | 'ribbon'
}

const COLORS = ['#22e5ff', '#ff8a1f', '#ffd84d', '#f472b6', '#34d399', '#a855f7', '#ffffff']

/**
 * Lightweight, pointer-events-none Canvas 2D confetti cannon for MOVAFETTI
 * match winners, Circuit Champions, and Tournament Champions.
 * Automatically respects Reduced Motion and cleans up when done.
 */
export function launchWinnerConfetti(
  container: HTMLElement,
  target: ConfettiTarget,
  reducedMotion = false,
): () => void {
  if (reducedMotion || typeof window === 'undefined') return () => {}

  const canvas = document.createElement('canvas')
  canvas.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:60;'
  container.append(canvas)

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const resize = () => {
    canvas.width = Math.round(window.innerWidth * dpr)
    canvas.height = Math.round(window.innerHeight * dpr)
  }
  resize()

  const ctx = canvas.getContext('2d')
  if (!ctx) {
    canvas.remove()
    return () => {}
  }

  const W = canvas.width
  const H = canvas.height
  const pieces: Piece[] = []

  const spawnBurst = (originX: number, originY: number, count: number, spreadAngle: number, baseAngle: number) => {
    for (let i = 0; i < count; i++) {
      const a = baseAngle + (Math.random() - 0.5) * spreadAngle
      const speed = (360 + Math.random() * 520) * dpr
      const shapes: Piece['shape'][] = ['rect', 'rect', 'ribbon', 'circle']
      pieces.push({
        x: originX + (Math.random() - 0.5) * 40 * dpr,
        y: originY + (Math.random() - 0.5) * 20 * dpr,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        w: (7 + Math.random() * 7) * dpr,
        h: (4 + Math.random() * 6) * dpr,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 11,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        life: 0,
        maxLife: 2.3 + Math.random() * 1.4,
        shape: shapes[Math.floor(Math.random() * shapes.length)],
      })
    }
  }

  // Aim confetti cannons directly at the winner's side (or both sides for champions)
  if (target === 'left') {
    spawnBurst(W * 0.32, H * 0.56, 75, Math.PI * 1.25, -Math.PI / 2)
    spawnBurst(W * 0.14, H * 0.18, 45, Math.PI * 0.85, Math.PI * 0.3)
  } else if (target === 'right') {
    spawnBurst(W * 0.68, H * 0.56, 75, Math.PI * 1.25, -Math.PI / 2)
    spawnBurst(W * 0.86, H * 0.18, 45, Math.PI * 0.85, Math.PI * 0.7)
  } else {
    spawnBurst(W * 0.25, H * 0.55, 65, Math.PI * 1.15, -Math.PI * 0.45)
    spawnBurst(W * 0.75, H * 0.55, 65, Math.PI * 1.15, -Math.PI * 0.55)
    spawnBurst(W * 0.5, H * 0.12, 40, Math.PI * 1.2, Math.PI / 2)
  }

  let rafId = 0
  let lastT = performance.now()
  let stopped = false

  const stop = () => {
    if (stopped) return
    stopped = true
    if (rafId) cancelAnimationFrame(rafId)
    window.removeEventListener('resize', resize)
    canvas.remove()
  }

  window.addEventListener('resize', resize)

  const tick = (now: number) => {
    if (stopped) return
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000))
    lastT = now

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    let alive = 0
    const gravity = 620 * dpr

    for (const p of pieces) {
      p.life += dt
      if (p.life >= p.maxLife) continue
      alive += 1

      p.vy += gravity * dt
      p.vx *= 0.985
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.rot += p.vrot * dt

      const fade = p.life > p.maxLife - 0.6 ? Math.max(0, (p.maxLife - p.life) / 0.6) : 1
      ctx.save()
      ctx.globalAlpha = fade
      ctx.translate(p.x, p.y)
      ctx.rotate(p.rot)
      ctx.fillStyle = p.color
      if (p.shape === 'circle') {
        ctx.beginPath()
        ctx.arc(0, 0, p.w * 0.42, 0, Math.PI * 2)
        ctx.fill()
      } else if (p.shape === 'ribbon') {
        ctx.fillRect(-p.w * 0.8, -p.h * 0.35, p.w * 1.6, p.h * 0.7)
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h)
      }
      ctx.restore()
    }

    if (alive > 0) {
      rafId = requestAnimationFrame(tick)
    } else {
      stop()
    }
  }

  rafId = requestAnimationFrame(tick)
  return stop
}
