import type { Difficulty } from './types'
import { setLanguage, type Language } from './i18n'

export type PoseModelVariant = 'lite' | 'full'
export type ProviderMode = 'full-frame' | 'split-crop'
export type CameraProfile = 'small-room' | 'full-room' | 'fast-device'

export type CameraProfileMeta = {
  id: CameraProfile
  label: string
  shortDesc: string
  badge: string
  smallRoom: boolean
  modelVariant: PoseModelVariant
  dynamicRoi: boolean
}

/**
 * Simple everyday camera profiles (R3 = Small Room is the default).
 * Every profile uses One-Euro Adaptive smoothing, Anti-Teleport, and tuned Auto-Scale.
 */
export const CAMERA_PROFILES: readonly CameraProfileMeta[] = [
  {
    id: 'small-room',
    label: 'Small Room',
    shortDesc: 'Close to screen (1–2 m) · Works even if legs are cut off',
    badge: 'Recommended',
    smallRoom: true,
    modelVariant: 'full',
    dynamicRoi: false,
  },
  {
    id: 'full-room',
    label: 'Full Room',
    shortDesc: 'Plenty of space (2–3 m) · Full head-to-toe tracking',
    badge: 'Wide Space',
    smallRoom: false,
    modelVariant: 'full',
    dynamicRoi: true,
  },
  {
    id: 'fast-device',
    label: 'Older / Slower Device',
    shortDesc: 'Lighter mode for phones or older laptops',
    badge: 'Fastest',
    smallRoom: true,
    modelVariant: 'lite',
    dynamicRoi: false,
  },
]

export function profileToSettingsPatch(profile: CameraProfile): Partial<Settings> {
  const meta = CAMERA_PROFILES.find((p) => p.id === profile) ?? CAMERA_PROFILES[0]
  return {
    cameraProfile: meta.id,
    smallRoom: meta.smallRoom,
    modelVariant: meta.modelVariant,
  }
}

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
  /** Simple everyday camera profile (defaults to R3 winning stack: 'small-room'). */
  cameraProfile: CameraProfile
  /** Small Room Mode: calibrate & play using head-to-hips + lower-body inference. */
  smallRoom: boolean
  /** Tall Frame (4:3): request uncropped 4:3 vertical FOV for ~25% more headroom & legroom. */
  tallFrame: boolean
  /** Warm-Up Practice: let players try the game's movement before each match, then raise hands when ready. */
  practiceBeforeGame: boolean
  /** Interface & voice cue language ('en' | 'pt'). */
  language: Language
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
  cameraProfile: 'small-room',
  smallRoom: true,
  tallFrame: false,
  practiceBeforeGame: true,
  language: 'en',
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
  const cameraProfile: CameraProfile =
    raw.cameraProfile === 'full-room' || raw.cameraProfile === 'fast-device' || raw.cameraProfile === 'small-room'
      ? raw.cameraProfile
      : DEFAULT_SETTINGS.cameraProfile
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
    cameraProfile,
    smallRoom: Boolean(raw.smallRoom ?? DEFAULT_SETTINGS.smallRoom),
    tallFrame: Boolean(raw.tallFrame ?? DEFAULT_SETTINGS.tallFrame),
    practiceBeforeGame: Boolean(raw.practiceBeforeGame ?? DEFAULT_SETTINGS.practiceBeforeGame),
    language: raw.language === 'pt' ? 'pt' : 'en',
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
    setLanguage(this.value.language)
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
    setLanguage(this.value.language)
    this.save()
    for (const fn of this.listeners) fn(this.value)
    return this.value
  }

  reset(): Settings {
    this.value = { ...DEFAULT_SETTINGS }
    setLanguage(this.value.language)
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
