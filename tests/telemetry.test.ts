import { beforeEach, describe, expect, it } from 'vitest'
import {
  AppTelemetryCollector,
  buildMovementAccuracyExport,
  buildSummaryExport,
  clearAppTelemetryStore,
  extractAccuracyPct,
  importAndMergeTelemetryStore,
  loadAppTelemetryStore,
  TELEMETRY_STORAGE_KEY,
} from '../src/core/app-telemetry'
import { isLabUnlocked, lockLabs, setLabUnlocked, sha256Hex, verifyLabPassword } from '../src/core/lab-gate'
import type { Calibration } from '../src/core/calibration'
import type { FrameInput, JointName, PJoint, PlayerFrame } from '../src/core/types'
import { JOINTS } from '../src/core/types'

function installMemoryStorage() {
  const map = new Map<string, string>()
  const storage: Storage = {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null
    },
    key(i: number) {
      return [...map.keys()][i] ?? null
    },
    removeItem(k: string) {
      map.delete(k)
    },
    setItem(k: string, v: string) {
      map.set(k, String(v))
    },
  }
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: storage, sessionStorage: storage },
    configurable: true,
    writable: true,
  })
}

function makeCal(H = 400, neutralHipY = 420): Calibration {
  return {
    lane: 'P1',
    frameW: 1280,
    frameH: 720,
    neutralHipX: 320,
    neutralHipY,
    F: neutralHipY + 0.45 * H,
    H,
    W: 0.25 * H,
    hipWidth: 0.16 * H,
    limbs: { neck: 0.12 * H, torso: 0.3 * H, upperArm: 0.17 * H, forearm: 0.15 * H, thigh: 0.23 * H, shin: 0.22 * H },
    envelope: { uMin: -0.45, uMax: 0.45, vMin: 0.1, vMax: 1.15 },
    reduced: false,
    neutralDesc: {},
  }
}

function makePlayerFrame(overrides: Partial<Record<JointName, { x: number; y: number }>> = {}): PlayerFrame {
  const base: Record<JointName, PJoint> = {} as Record<JointName, PJoint>
  for (const name of JOINTS) {
    const o = overrides[name]
    base[name] = { x: o?.x ?? 320, y: o?.y ?? 420, ok: true }
  }
  return {
    lane: 'P1',
    valid: true,
    j: base,
    hold: base,
    vel: {},
    display: base,
  }
}

describe('AppTelemetryCollector & cumulative dashboard exports', () => {
  beforeEach(() => {
    installMemoryStorage()
    clearAppTelemetryStore()
  })

  it('extracts genuine accuracy percentages and returns null when a game has no ratio', () => {
    expect(extractAccuracyPct('rhythm-strike', { accuracy: 88, perfects: 12 })).toBe(88)
    expect(extractAccuracyPct('pose-wall', { bestPose: 92, wallsPassed: 5 })).toBe(92)
    expect(extractAccuracyPct('goofy-dance', { grooveBarPct: 76, movesNailed: 9 })).toBe(76)
    expect(extractAccuracyPct('fruit-slice', { fruitsSliced: 18, bombsHit: 2 })).toBe(90)
    expect(extractAccuracyPct('bug-smash', { bugsSmashed: 15, butterfliesHit: 5 })).toBe(75)
    expect(extractAccuracyPct('punch-lines', { dodges: 8, punchesTaken: 2 })).toBe(80)
    expect(extractAccuracyPct('freeze-statue', { cleanFreezes: 4, caught: 1 })).toBe(80)
    expect(extractAccuracyPct('jump-tug', { jumps: 20 })).toBeNull()
  })

  it('records privacy-safe movement kinematics, choices, screen time, and accuracy cumulatively', () => {
    const collector = new AppTelemetryCollector({ language: 'en', viewport: { w: 1280, h: 720, dpr: 2 } })
    collector.enterScreen('home', 1000)
    collector.recordChoice('impact_filter', 'high')
    collector.recordChoice('game_select', 'fruit-slice', { source: 'home' })
    collector.enterScreen('choose', 4000) // 3s on home

    const cal = makeCal(400, 420)
    collector.beginMatch({
      matchId: 'm-1',
      mode: 'quick',
      gameId: 'fruit-slice',
      difficulty: 'standard',
      playerCount: 1,
      soloMode: 'pure',
      lowImpact: false,
      introDurationSec: 4.5,
      manualStartUsed: false,
      calibrations: { P1: cal },
    })

    const mkFrame = (t: number, lwY: number, hipY: number): FrameInput => ({
      t,
      frameW: 1280,
      frameH: 720,
      players: {
        P1: makePlayerFrame({
          lShoulder: { x: 290, y: 300 },
          rShoulder: { x: 350, y: 300 },
          lWrist: { x: 260, y: lwY },
          rWrist: { x: 380, y: 340 },
          lHip: { x: 300, y: hipY },
          rHip: { x: 340, y: hipY },
          lAnkle: { x: 300, y: hipY + 180 },
          rAnkle: { x: 340, y: hipY + 180 },
        }),
        P2: null,
      },
    })

    const perf = {
      renderFps: 60,
      poseHz: 30,
      inferenceMs: 12,
      poseAgeMs: 16,
      droppedSamples: 0,
      qualityTier: 0,
      pauseReasons: [] as string[],
    }

    // Baseline, then arm swing + jump (hip rises 60px = 0.15 H), then land, then duck (hip drops 60px = 0.15 H)
    collector.samplePlayFrame(1000, mkFrame(0, 340, 420), { P1: cal }, perf)
    collector.samplePlayFrame(1300, mkFrame(300, 220, 360), { P1: cal }, perf)
    collector.samplePlayFrame(1600, mkFrame(600, 320, 420), { P1: cal }, perf)
    collector.samplePlayFrame(1900, mkFrame(900, 350, 480), { P1: cal }, perf)

    collector.recordMatchResult({
      winner: 'P1',
      reason: 'Time up',
      scores: { P1: 180, P2: 0 },
      stats: {
        P1: { fruitsSliced: 18, bestCombo: 6, bombsHit: 2 },
        P2: { fruitsSliced: 0, bestCombo: 0, bombsHit: 0 },
      },
    })
    collector.dispose()

    const store = loadAppTelemetryStore()
    expect(store.privacy).toEqual({
      videoRecorded: false,
      imagesCaptured: false,
      piiCollected: false,
      storage: 'local-browser-only',
    })
    expect(store.lifetime.totalSessions).toBe(1)
    expect(store.lifetime.totalMatchesStarted).toBe(1)
    expect(store.lifetime.totalMatchesCompleted).toBe(1)
    expect(store.lifetime.screenTimeSec.home).toBe(3)
    expect(store.lifetime.filterCounts.high).toBe(1)
    expect(store.lifetime.totalJumps).toBe(1)
    expect(store.lifetime.totalDucks).toBe(1)
    expect(store.lifetime.totalHandDistanceH).toBeGreaterThan(0.4)

    const match = store.matches[0]
    expect(match.accuracyPct.P1).toBe(90)
    expect(match.movement.P1.jumpsDetected).toBe(1)
    expect(match.movement.P1.ducksDetected).toBe(1)
    expect(match.movement.P1.handsRaisedPct).toBeGreaterThan(0)

    // Summary & movement export helpers produce clean JSON with zero image/video keys
    const summary = buildSummaryExport(store)
    const movement = buildMovementAccuracyExport(store)
    expect(summary.games.find((g) => g.gameId === 'fruit-slice')?.avgAccuracyPct).toBe(90)
    expect(movement.totalMatches).toBe(1)
    const raw = window.localStorage.getItem(TELEMETRY_STORAGE_KEY)!
    expect(raw).not.toContain('data:image')
    expect(raw).not.toContain('video/webm')
  })

  it('merges imported JSON files without duplicating existing match or session IDs', () => {
    const c1 = new AppTelemetryCollector({ language: 'en', viewport: { w: 1280, h: 720, dpr: 1 } })
    c1.beginMatch({
      matchId: 'm-keep',
      mode: 'circuit',
      gameId: 'rhythm-strike',
      difficulty: 'easy',
      playerCount: 1,
      soloMode: 'cpu',
      lowImpact: false,
      introDurationSec: 2,
      manualStartUsed: false,
      calibrations: { P1: makeCal() },
    })
    c1.recordMatchResult({
      winner: 'P1',
      reason: 'Done',
      scores: { P1: 120, P2: 90 },
      stats: { P1: { accuracy: 85, perfects: 10 }, P2: { accuracy: 70, perfects: 5 } },
    })
    c1.dispose()

    const exported = loadAppTelemetryStore()
    // Re-importing the exact same export should not duplicate matches
    const res1 = importAndMergeTelemetryStore(exported)
    expect(res1.ok).toBe(true)
    expect(res1.store?.matches.length).toBe(1)

    // Importing a new match from another device merges cleanly
    const incoming = {
      ...exported,
      sessions: [{ ...exported.sessions[0], sessionId: 'sess-other' }],
      matches: [{ ...exported.matches[0], matchId: 'm-other', sessionId: 'sess-other' }],
    }
    const res2 = importAndMergeTelemetryStore(incoming)
    expect(res2.ok).toBe(true)
    expect(res2.store?.matches.length).toBe(2)
    expect(res2.store?.lifetime.totalMatchesCompleted).toBe(2)
  })

  it('verifies lab gate SHA-256 hashing and manages session unlock state', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(verifyLabPassword('wrong-password')).toBe(false)
    expect(verifyLabPassword('')).toBe(false)

    expect(isLabUnlocked()).toBe(false)
    setLabUnlocked(true)
    expect(isLabUnlocked()).toBe(true)
    lockLabs()
    expect(isLabUnlocked()).toBe(false)
  })
})
