import type { Difficulty } from './types'

export type PoseModelVariant = 'lite' | 'full'
export type ProviderMode = 'full-frame' | 'split-crop'

export type Settings = {
  difficulty: Difficulty
  lowImpact: boolean
  reducedMotion: boolean
  highContrast: boolean
  musicVolume: number
  sfxVolume: number
  muted: boolean
  /** User-adjustable rhythm timing offset in ms (−200..+200). Positive adds time to measured onset. */
  timingOffsetMs: number
  /** Developer diagnostic overlay (FPS, pose age, dropped samples, pause reasons). */
  diagnostics: boolean
  /** Small Room Mode: calibrate & play using head-to-hips when ankles don't fit in frame. */
  smallRoom: boolean
  /** Tall Frame (4:3): request uncropped 4:3 vertical FOV for ~25% more headroom & legroom. */
  tallFrame: boolean
  modelVariant: PoseModelVariant
  providerMode: ProviderMode
}

export const DEFAULT_SETTINGS: Settings = {
  difficulty: 'standard',
  lowImpact: false,
  reducedMotion: false,
  highContrast: false,
  musicVolume: 0.7,
  sfxVolume: 0.85,
  muted: false,
  timingOffsetMs: 0,
  diagnostics: false,
  smallRoom: false,
  tallFrame: false,
  modelVariant: 'full',
  providerMode: 'full-frame',
}

const STORAGE_KEY = 'motion-party:prefs:v1'

function clampSettings(raw: Partial<Settings>): Settings {
  const difficulty: Difficulty =
    raw.difficulty === 'easy' || raw.difficulty === 'standard' || raw.difficulty === 'expert'
      ? raw.difficulty
      : DEFAULT_SETTINGS.difficulty
  const num = (v: unknown, def: number, lo: number, hi: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def
  return {
    difficulty,
    lowImpact: Boolean(raw.lowImpact ?? DEFAULT_SETTINGS.lowImpact),
    reducedMotion: Boolean(raw.reducedMotion ?? DEFAULT_SETTINGS.reducedMotion),
    highContrast: Boolean(raw.highContrast ?? DEFAULT_SETTINGS.highContrast),
    musicVolume: num(raw.musicVolume, DEFAULT_SETTINGS.musicVolume, 0, 1),
    sfxVolume: num(raw.sfxVolume, DEFAULT_SETTINGS.sfxVolume, 0, 1),
    muted: Boolean(raw.muted ?? DEFAULT_SETTINGS.muted),
    timingOffsetMs: Math.round(num(raw.timingOffsetMs, DEFAULT_SETTINGS.timingOffsetMs, -200, 200)),
    diagnostics: Boolean(raw.diagnostics ?? DEFAULT_SETTINGS.diagnostics),
    smallRoom: Boolean(raw.smallRoom ?? DEFAULT_SETTINGS.smallRoom),
    tallFrame: Boolean(raw.tallFrame ?? DEFAULT_SETTINGS.tallFrame),
    modelVariant: raw.modelVariant === 'lite' ? 'lite' : 'full',
    providerMode: raw.providerMode === 'split-crop' ? 'split-crop' : 'full-frame',
  }
}

/**
 * Only non-sensitive preferences are persisted. If browser storage is blocked
 * or unavailable, falls back cleanly to in-memory preferences (PRD §6).
 */
export class SettingsStore {
  private value: Settings
  private listeners = new Set<(s: Settings) => void>()

  constructor() {
    this.value = this.load()
  }

  private load(): Settings {
    try {
      if (typeof localStorage === 'undefined') return { ...DEFAULT_SETTINGS }
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return { ...DEFAULT_SETTINGS }
      return clampSettings(JSON.parse(raw) as Partial<Settings>)
    } catch {
      return { ...DEFAULT_SETTINGS }
    }
  }

  private save() {
    try {
      if (typeof localStorage === 'undefined') return
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.value))
    } catch {
      // Storage blocked: continue with in-memory preferences.
    }
  }

  get(): Settings {
    return this.value
  }

  update(patch: Partial<Settings>): Settings {
    this.value = clampSettings({ ...this.value, ...patch })
    this.save()
    for (const fn of this.listeners) fn(this.value)
    return this.value
  }

  reset(): Settings {
    this.value = { ...DEFAULT_SETTINGS }
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY)
    } catch {
      // ignore
    }
    for (const fn of this.listeners) fn(this.value)
    return this.value
  }

  subscribe(fn: (s: Settings) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
}
