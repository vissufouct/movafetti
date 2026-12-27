import type { Vec } from './types'

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
export const mid = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y })
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y })
export const scale = (a: Vec, s: number): Vec => ({ x: a.x * s, y: a.y * s })
export const len = (a: Vec) => Math.hypot(a.x, a.y)

/** The single rounding convention: nearest integer, halves up. */
export const roundHalfUp = (x: number) => Math.floor(x + 0.5)

export const DEG = 180 / Math.PI

/** Normalise degrees to [0, 360). */
export const norm360 = (a: number) => ((a % 360) + 360) % 360

/** Shortest circular difference in degrees, in [0, 180]. 359 vs 1 → 2. */
export const angleDiff = (a: number, b: number) => {
  const d = Math.abs(norm360(a) - norm360(b))
  return d > 180 ? 360 - d : d
}

/** Screen-space direction from a to b in degrees, with up positive (y flipped). */
export const direction = (a: Vec, b: Vec) => norm360(Math.atan2(-(b.y - a.y), b.x - a.x) * DEG)

/** Circular mean of angles in degrees. */
export const circularMean = (angles: number[]) => {
  let s = 0
  let c = 0
  for (const a of angles) {
    s += Math.sin(a / DEG)
    c += Math.cos(a / DEG)
  }
  return norm360(Math.atan2(s, c) * DEG)
}

/** Interior angle at b (degrees, 0–180) formed by a-b-c. */
export const jointAngle = (a: Vec, b: Vec, c: Vec) => {
  const v1 = sub(a, b)
  const v2 = sub(c, b)
  const d = len(v1) * len(v2)
  if (d === 0) return 180
  return Math.acos(clamp((v1.x * v2.x + v1.y * v2.y) / d, -1, 1)) * DEG
}

export const median = (xs: number[]) => {
  if (xs.length === 0) return NaN
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Earliest t in [0,1] where |p0 + (p1-p0) t| <= r, or null. Used for swept tests and entry onsets. */
export const segmentCircleEntry = (p0: Vec, p1: Vec, r: number): number | null => {
  const dx = p1.x - p0.x
  const dy = p1.y - p0.y
  const a = dx * dx + dy * dy
  const b = 2 * (p0.x * dx + p0.y * dy)
  const c = p0.x * p0.x + p0.y * p0.y - r * r
  if (c <= 0) return 0
  if (a === 0) return null
  const disc = b * b - 4 * a * c
  if (disc < 0) return null
  const t = (-b - Math.sqrt(disc)) / (2 * a)
  return t >= 0 && t <= 1 ? t : null
}
