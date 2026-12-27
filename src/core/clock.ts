/**
 * Monotonic clock for capture timestamps and match timing. In the
 * development-only synthetic test mode a time scale may be applied so
 * automated smoke tests can play full matches quickly; live camera play
 * always runs at scale 1.
 */
let scale = 1
let base = 0

export const clock = {
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) * scale - base,
  setScale(s: number) {
    const real = typeof performance !== 'undefined' ? performance.now() : Date.now()
    // keep now() continuous across the change
    const current = real * scale - base
    scale = s
    base = real * s - current
  },
  get scale() {
    return scale
  },
}
