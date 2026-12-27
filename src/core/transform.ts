import type { Vec } from './types'

export type ContentRect = { x: number; y: number; w: number; h: number; scale: number }

/** Aspect-preserving contain fit of a srcW×srcH frame inside a viewW×viewH box. */
export function containRect(viewW: number, viewH: number, srcW: number, srcH: number): ContentRect {
  if (srcW <= 0 || srcH <= 0) return { x: 0, y: 0, w: viewW, h: viewH, scale: 1 }
  const scale = Math.min(viewW / srcW, viewH / srcH)
  const w = srcW * scale
  const h = srcH * scale
  return { x: (viewW - w) / 2, y: (viewH - h) / 2, w, h, scale }
}

/** Display space (mirrored source px) → screen CSS px. Uniform: no stretching. */
export const toScreen = (r: ContentRect, p: Vec): Vec => ({ x: r.x + p.x * r.scale, y: r.y + p.y * r.scale })
export const toFrame = (r: ContentRect, p: Vec): Vec => ({ x: (p.x - r.x) / r.scale, y: (p.y - r.y) / r.scale })
