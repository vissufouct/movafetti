import { describe as suite, expect, it } from 'vitest'
import { angleDiff, circularMean, roundHalfUp } from '../src/core/geometry'
import { AR_POSE_OPTS, describe, reflect, similarity } from '../src/core/similarity'
import { LaneTracker } from '../src/core/lanes'
import { TrackFilter } from '../src/core/filter'
import { adaptCalibrationDepth, Calibrator, evaluateSpotLock, makeAutoCalibration, safeguardProportion, STANDARD_PROPORTIONS, toLocal } from '../src/core/calibration'
import { standardDimsForHeight } from '../src/core/body'
import { inferLowerBody } from '../src/core/lower-body-infer'
import { analyzeWorldDepthAndTilt, AntiTeleportGuard, OneEuroTrackFilter } from '../src/core/accuracy-lab'
import { evaluateMoveDetector, extractFeatureRow, summarizeClip } from '../src/core/rehearsal-features'
import { getGameMeta, getLanguage, getUiStrings, setLanguage, t } from '../src/core/i18n'
import { ReadinessController } from '../src/core/readiness'
import { VrSwipeDetector } from '../src/core/vr-nav'
import { RandomLoopTelemetry } from '../src/core/telemetry'
import { advanceCircuit, circuitChampion, commitCircuitMatch, createCircuit, isCircuitFinished } from '../src/core/session'
import { toDisplayPose } from '../src/core/landmarks'
import { buildSyntheticPose, SYNTH_H, SYNTH_W } from '../src/providers/synthetic'
import { fromDisplayPose } from '../src/core/landmarks'
import type { Calibration } from '../src/core/calibration'
import type { FrameInput, Game, GameInput, Lane, PlayerFrame } from '../src/core/types'
import { MatchEngine } from '../src/core/engine'
import { HighScoreStore } from '../src/core/highscores'
import { CIRCUIT_ORDER, GAME_ORDER } from '../src/core/types'

export function makeTestCalibration(lane: Lane, scale = 1): Calibration {
  const cal = new Calibrator(lane)
  const filter = new TrackFilter(lane)
  const mkFrame = (action: 'relaxed' | 'wide' | 'overhead', t: number): PlayerFrame => {
    const pose = buildSyntheticPose(lane, { action, scale, confidence: 0.95 })!
    return filter.update({ lane, valid: true, joints: pose }, t)
  }
  let t = 0
  for (let i = 0; i < 60; i++, t += 33) cal.update(mkFrame('relaxed', t), t, SYNTH_W, SYNTH_H)
  for (let i = 0; i < 45; i++, t += 33) cal.update(mkFrame('wide', t), t, SYNTH_W, SYNTH_H)
  for (let i = 0; i < 45; i++, t += 33) cal.update(mkFrame('overhead', t), t, SYNTH_W, SYNTH_H)
  const res = cal.result(SYNTH_W, SYNTH_H)
  if (!res) throw new Error('Test calibration failed to finish')
  return res
}

suite('PRD §3.4 geometry & pose similarity', () => {
  it('handles circular angle difference (359° vs 1° = 2°) and halves-up rounding', () => {
    expect(angleDiff(359, 1)).toBeCloseTo(2, 6)
    expect(angleDiff(1, 359)).toBeCloseTo(2, 6)
    expect(circularMean([359, 1])).toBeCloseTo(0, 4)
    expect(roundHalfUp(74.5)).toBe(75)
    expect(roundHalfUp(74.49)).toBe(74)
  })

  it('matches PRD example checks: identical=100, one limb 90° off=90', () => {
    const base = {
      torso: 90,
      lUpperArm: 180, lForearm: 180,
      rUpperArm: 0, rForearm: 0,
      lThigh: 270, lShin: 270,
      rThigh: 270, rShin: 270,
    }
    expect(similarity(base, base).score).toBe(100)
    const oneOff = { ...base, lForearm: 90 }
    expect(similarity(base, oneOff).score).toBeCloseTo(90, 6)
  })

  it('is scale- and translation-invariant and reflects cleanly', () => {
    const p1 = buildSyntheticPose('P1', { action: 'star', scale: 0.85, confidence: 0.95 })!
    const p2 = buildSyntheticPose('P2', { action: 'star', scale: 1.15, confidence: 0.95 })!
    const d1 = describe(p1, 5).desc
    const d2 = describe(p2, 5).desc
    expect(similarity(d1, d2).score).toBeCloseTo(100, 4)
    const ref = reflect(d1)
    expect(similarity(ref, d2).score).toBeCloseTo(100, 4)
  })
})

suite('A02: lane identity, order reversal, crossed hands and torso loss', () => {
  it('keeps P1/P2 fixed when detector output order reverses or hands cross divider', () => {
    const tracker = new LaneTracker()
    const p1 = buildSyntheticPose('P1', { action: 'relaxed', scale: 1, confidence: 0.95 })!
    const p2 = buildSyntheticPose('P2', { action: 'relaxed', scale: 1, confidence: 0.95 })!

    // Acquire both lanes over 800 ms
    let out = tracker.update([p1, p2], 0, SYNTH_W, SYNTH_H)
    for (let t = 50; t <= 850; t += 50) {
      out = tracker.update([p1, p2], t, SYNTH_W, SYNTH_H)
    }
    expect(out.report.ok).toBe(true)
    expect(out.tracks.P1?.valid).toBe(true)
    expect(out.tracks.P2?.valid).toBe(true)

    // Reverse detector array order
    const rev = tracker.update([p2, p1], 900, SYNTH_W, SYNTH_H)
    expect(rev.report.ok).toBe(true)
    expect(rev.tracks.P1!.joints.lHip.x).toBeLessThan(SYNTH_W * 0.5)
    expect(rev.tracks.P2!.joints.rHip.x).toBeGreaterThan(SYNTH_W * 0.5)

    // Cross hands across centre line — torsos stay on their own side
    const p1Cross = buildSyntheticPose('P1', { action: 'cross-hands', scale: 1, confidence: 0.95 })!
    const p2Cross = buildSyntheticPose('P2', { action: 'cross-hands', scale: 1, confidence: 0.95 })!
    const crossed = tracker.update([p2Cross, p1Cross], 950, SYNTH_W, SYNTH_H)
    expect(crossed.report.ok).toBe(true)
    expect(crossed.report.frozen).toBe(false)

    // Lose P2 torso -> P2 missing, report.ok false
    const lost = tracker.update([p1], 1000, SYNTH_W, SYNTH_H)
    expect(lost.report.ok).toBe(false)
    expect(lost.tracks.P2).toBeUndefined()
    expect(lost.tracks.P1?.valid).toBe(true)

    // Return P2 -> recovers cleanly
    const back = tracker.update([p1, p2], 1100, SYNTH_W, SYNTH_H)
    expect(back.report.ok).toBe(true)
  })

  it('freezes if a torso enters the centre band for 250 ms', () => {
    const tracker = new LaneTracker()
    const p1 = buildSyntheticPose('P1', { action: 'relaxed', scale: 1, confidence: 0.95 })!
    const p2 = buildSyntheticPose('P2', { action: 'relaxed', scale: 1, confidence: 0.95 })!
    for (let t = 0; t <= 850; t += 50) tracker.update([p1, p2], t, SYNTH_W, SYNTH_H)

    const p1Centre = buildSyntheticPose('P1', { action: 'centre', scale: 1, confidence: 0.95 })!
    // Move P1 gradually into centre band so proximity still matches
    const midPose = buildSyntheticPose('P1', { action: 'step-right', scale: 1, confidence: 0.95 })!
    tracker.update([midPose, p2], 900, SYNTH_W, SYNTH_H)
    tracker.update([p1Centre, p2], 950, SYNTH_W, SYNTH_H)
    const frozen = tracker.update([p1Centre, p2], 1250, SYNTH_W, SYNTH_H)
    expect(frozen.report.frozen).toBe(true)
  })

  it('mirrors raw coordinates once via toDisplayPose', () => {
    const p1 = buildSyntheticPose('P1', { action: 'relaxed', scale: 1, confidence: 0.95 })!
    const raw = fromDisplayPose(p1, SYNTH_W, SYNTH_H)
    const back = toDisplayPose(raw, SYNTH_W, SYNTH_H)
    expect(back.nose.x).toBeCloseTo(p1.nose.x, 3)
    expect(back.nose.y).toBeCloseTo(p1.nose.y, 3)
  })
})

suite('Calibration & readiness', () => {
  it('calibrates both players independently with local coordinates', () => {
    const c1 = makeTestCalibration('P1', 1.0)
    const c2 = makeTestCalibration('P2', 0.85)
    expect(c1.H).toBeGreaterThan(c2.H)
    const loc = toLocal(c1, { x: c1.neutralHipX, y: c1.F })
    expect(loc.u).toBeCloseTo(0, 4)
    expect(loc.v).toBeCloseTo(0, 4)
  })

  it('latches ready badges after 800 ms and counts down 3-2-1', () => {
    const rc = new ReadinessController()
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const readyP1 = buildSyntheticPose('P1', { action: 'ready', scale: 1, confidence: 0.95 })!
    const readyP2 = buildSyntheticPose('P2', { action: 'ready', scale: 1, confidence: 0.95 })!
    let st = rc.update({ P1: null, P2: null }, 0)
    for (let t = 50; t <= 1000; t += 50) {
      st = rc.update(
        {
          P1: f1.update({ lane: 'P1', valid: true, joints: readyP1 }, t),
          P2: f2.update({ lane: 'P2', valid: true, joints: readyP2 }, t),
        },
        t,
      )
    }
    expect(st.lanes.P1.latched).toBe(true)
    expect(st.lanes.P2.latched).toBe(true)
    expect(st.countingDown).toBe(true)
    expect(st.countdownDigit).toBe(3)
  })
})

suite('A12: Party Circuit scoring & idempotency', () => {
  it('scores 3 wins, 2 losses, 1 draw for P1 as 7–5 and commits each match ID once', () => {
    const sixGames = [...CIRCUIT_ORDER, 'avatar-brawl' as const]
    let c = createCircuit('standard', false, 6, false, 1, sixGames)
    const outcomes: ('P1' | 'P2' | 'draw')[] = ['P1', 'P1', 'P1', 'P2', 'P2', 'draw']
    c.games.forEach((g, idx) => {
      const w = outcomes[idx]
      const res = { winner: w, reason: 'test', scores: { P1: 1, P2: 0 }, stats: { P1: {}, P2: {} } }
      const id = `match-${idx}`
      c = commitCircuitMatch(c, id, g, res)
      // Re-entering results with the same match ID must not double-count
      c = commitCircuitMatch(c, id, g, res)
      c = advanceCircuit(c)
    })
    expect(isCircuitFinished(c)).toBe(true)
    expect(c.standings).toEqual({ P1: 7, P2: 5 })
    expect(circuitChampion(c)).toBe('P1')
  })

  it('declares joint champions on equal totals', () => {
    const sixGames = [...CIRCUIT_ORDER, 'avatar-brawl' as const]
    let c = createCircuit('standard', false, 6, false, 1, sixGames)
    const outcomes: ('P1' | 'P2' | 'draw')[] = ['P1', 'P2', 'P1', 'P2', 'draw', 'draw']
    c.games.forEach((g, idx) => {
      c = commitCircuitMatch(c, `m-${idx}`, g, {
        winner: outcomes[idx],
        reason: 'test',
        scores: { P1: 0, P2: 0 },
        stats: { P1: {}, P2: {} },
      })
    })
    expect(c.standings).toEqual({ P1: 6, P2: 6 })
    expect(circuitChampion(c)).toBe('joint')
  })

  it('includes all games by default, enforces 30s min per game, and supports custom selection + shuffling', () => {
    const cAll = createCircuit('standard', false, 2, false) // 2 min is too low for 12 games -> clamped to >= 30s each
    expect(cAll.games.length).toBe(GAME_ORDER.length)
    expect(cAll.perGameMs).toBeGreaterThanOrEqual(30_000)
    expect(cAll.perGameMs % 5000).toBe(0)
    expect(cAll.totalDurationMin).toBe(Math.ceil(((cAll.perGameMs / 1000) * cAll.games.length) / 60))
    const sixGames = [...CIRCUIT_ORDER, 'avatar-brawl' as const]
    const c3 = createCircuit('standard', false, 3, false, 1, sixGames)
    expect(c3.perGameMs).toBe(30_000)
    const cShuf = createCircuit('standard', false, 9, true, 42, sixGames)
    expect(cShuf.perGameMs).toBe(90_000)
    expect(cShuf.games.length).toBe(6)
    expect([...cShuf.games].sort()).toEqual([...c3.games].sort())
    expect(cShuf.games).not.toEqual(c3.games)
  })
})

suite('A04 & A05: MatchEngine FPS independence and pause hygiene', () => {
  it('produces identical outcome at 30 FPS and 60 FPS for the same timestamped trace', () => {
    const counterGame: Game<{ count: number }, GameInput, object, { k: string }> = {
      start: () => ({ count: 0 }),
      tick: (s, inp, timeMs) => {
        const count = s.count + inp.frames.length
        const res =
          timeMs >= 2000
            ? { winner: 'P1' as const, reason: 'done', scores: { P1: count, P2: 0 }, stats: { P1: {}, P2: {} } }
            : undefined
        return { state: { count }, events: inp.frames.map((f) => ({ k: `f-${f.t}` })), result: res }
      },
    }
    const frames: FrameInput[] = Array.from({ length: 40 }, (_, i) => ({
      t: i * 50,
      frameW: SYNTH_W,
      frameH: SYNTH_H,
      players: { P1: null, P2: null },
    }))
    const e30 = new MatchEngine(counterGame, {}, 1)
    const e60 = new MatchEngine(counterGame, {}, 1)
    const r30 = e30.replayTrace(frames, 30, 2100)
    const r60 = e60.replayTrace(frames, 60, 2100)
    expect(r30.result).toEqual(r60.result)
    expect(r30.events.length).toBe(r60.events.length)
  })

  it('does not consume match time while paused (A03/A05)', () => {
    const noop: Game<number, GameInput, object, never> = {
      start: () => 0,
      tick: (s) => ({ state: s + 1, events: [] }),
    }
    const eng = new MatchEngine(noop, {}, 1)
    eng.stepWall(500, true)
    const before = eng.timeMs
    eng.pause('rotated')
    eng.stepWall(5000, true)
    expect(eng.timeMs).toBe(before)
  })
})

suite('Small Room Mode calibration', () => {
  it('calibrates cleanly without ankles visible by estimating height and floor from head-to-hips', () => {
    const cal = new Calibrator('P1')
    const filter = new TrackFilter('P1')
    const mkUpperFrame = (action: 'relaxed' | 'wide' | 'overhead', t: number): PlayerFrame => {
      const pose = buildSyntheticPose('P1', { action, scale: 1, confidence: 0.95 })!
      // Simulate ankles cut off below desk/frame
      pose.lAnkle = { x: pose.lAnkle.x, y: SYNTH_H + 80, confidence: 0 }
      pose.rAnkle = { x: pose.rAnkle.x, y: SYNTH_H + 80, confidence: 0 }
      return filter.update({ lane: 'P1', valid: true, joints: pose }, t)
    }
    let t = 0
    for (let i = 0; i < 60; i++, t += 33) cal.update(mkUpperFrame('relaxed', t), t, SYNTH_W, SYNTH_H, true, true)
    for (let i = 0; i < 45; i++, t += 33) cal.update(mkUpperFrame('wide', t), t, SYNTH_W, SYNTH_H, true, true)
    for (let i = 0; i < 45; i++, t += 33) cal.update(mkUpperFrame('overhead', t), t, SYNTH_W, SYNTH_H, true, true)
    const res = cal.result(SYNTH_W, SYNTH_H, true)
    expect(res).not.toBeNull()
    expect(res!.H).toBeGreaterThan(250)
    expect(res!.F).toBeGreaterThan(res!.neutralHipY)

    // Test Lower-Body Inference when knees & ankles are clipped off-screen
    const makeClipped = (hipDy: number, shDy = hipDy): PlayerFrame => {
      const f = mkUpperFrame('relaxed', t)
      t += 33
      const j = { ...f.j }
      j.lHip = { ...j.lHip, y: res!.neutralHipY + hipDy }
      j.rHip = { ...j.rHip, y: res!.neutralHipY + hipDy }
      j.lShoulder = { ...j.lShoulder, y: res!.neutralHipY - res!.limbs.torso + shDy }
      j.rShoulder = { ...j.rShoulder, y: res!.neutralHipY - res!.limbs.torso + shDy }
      j.lKnee = { x: j.lHip.x, y: SYNTH_H + 40, ok: false }
      j.rKnee = { x: j.rHip.x, y: SYNTH_H + 40, ok: false }
      j.lAnkle = { x: j.lHip.x, y: SYNTH_H + 100, ok: false }
      j.rAnkle = { x: j.rHip.x, y: SYNTH_H + 100, ok: false }
      return { ...f, j, display: { ...j } }
    }

    const squatRes = inferLowerBody(makeClipped(res!.H * 0.12), res!, SYNTH_W, SYNTH_H)
    expect(squatRes.state.posture).toBe('squat')
    expect(squatRes.state.inferredJoints).toEqual(['lKnee', 'lAnkle', 'rKnee', 'rAnkle'])
    expect(squatRes.frame.j.lKnee.ok).toBe(true)
    expect(squatRes.frame.j.lAnkle.ok).toBe(true)

    const jumpRes = inferLowerBody(makeClipped(-res!.H * 0.08), res!, SYNTH_W, SYNTH_H)
    expect(jumpRes.state.posture).toBe('jump')
    expect(jumpRes.frame.j.lAnkle.y).toBeLessThan(res!.F)

    const bowRes = inferLowerBody(makeClipped(0, res!.H * 0.15), res!, SYNTH_W, SYNTH_H)
    expect(bowRes.state.posture).toBe('bow')
  })
})

suite('Pure Solo HighScoreStore', () => {
  it('tracks personal bests for higher-is-better and lower-is-better games', () => {
    const store = new HighScoreStore()
    const r1 = store.record('laser-dodge', 450)
    expect(r1.isNewBest).toBe(true)
    expect(r1.best).toBe(450)
    const r2 = store.record('laser-dodge', 300)
    expect(r2.isNewBest).toBe(false)
    expect(r2.best).toBe(450)
    const r3 = store.record('laser-dodge', 620)
    expect(r3.isNewBest).toBe(true)
    expect(r3.previousBest).toBe(450)

    // Punch Lines: lower hits taken is better
    const p1 = store.record('punch-lines', 4)
    expect(p1.isNewBest).toBe(true)
    const p2 = store.record('punch-lines', 6)
    expect(p2.isNewBest).toBe(false)
    const p3 = store.record('punch-lines', 1)
    expect(p3.isNewBest).toBe(true)
    expect(p3.best).toBe(1)
  })
})

suite('Accuracy Lab engines ($0 local)', () => {
  it('OneEuroTrackFilter smooths stationary jitter and AntiTeleportGuard blocks single-frame spikes', () => {
    const cal = makeTestCalibration('P1', 1)
    const oe = new OneEuroTrackFilter('P1')
    const guard = new AntiTeleportGuard()
    const basePose = buildSyntheticPose('P1', { action: 'relaxed', scale: 1, confidence: 0.95 })!

    const f1 = oe.update({ lane: 'P1', valid: true, joints: basePose }, 100)
    const c1 = guard.apply(f1, cal, 100)
    expect(c1.valid).toBe(true)

    // Inject a 260 px single-frame teleport on lWrist -> should be blocked
    const glitchPose = { ...basePose, lWrist: { ...basePose.lWrist, x: basePose.lWrist.x + 260 } }
    const f2 = oe.update({ lane: 'P1', valid: true, joints: glitchPose }, 133)
    const c2 = guard.apply(f2, cal, 133)
    expect(guard.glitchesBlocked).toBeGreaterThanOrEqual(1)
    expect(Math.abs(c2.j.lWrist.x - c1.j.lWrist.x)).toBeLessThan(150)

    // 3D world depth & tilt analysis
    const world = Array.from({ length: 25 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }))
    world[11] = { x: -0.2, y: -0.4, z: 0.05, visibility: 1 } // lShoulder
    world[12] = { x: 0.2, y: -0.4, z: 0.05, visibility: 1 } // rShoulder
    world[15] = { x: -0.2, y: -0.4, z: -0.42, visibility: 1 } // lWrist punched forward toward camera
    world[23] = { x: -0.1, y: 0.1, z: -0.08, visibility: 1 } // lHip
    world[24] = { x: 0.1, y: 0.1, z: -0.08, visibility: 1 } // rHip
    const dt = analyzeWorldDepthAndTilt(world)
    expect(dt.hasWorld).toBe(true)
    expect(dt.zPunchPct).toBe(100)
    expect(dt.pitchDeg).toBeGreaterThan(5)
    expect(dt.verticalComp).toBeGreaterThan(1)
  })

  it('evaluateSpotLock detects 2P crowding, off-center shifts, and valid spacing', () => {
    const mk = (lane: Lane, xOffset: number): PlayerFrame => {
      const f = new TrackFilter(lane)
      const p = buildSyntheticPose(lane, { action: 'relaxed', scale: 1, confidence: 0.95 })!
      for (const k of Object.keys(p) as Array<keyof typeof p>) {
        p[k] = { ...p[k], x: p[k].x + xOffset }
      }
      return f.update({ lane, valid: true, joints: p }, 100)
    }

    // Well-spaced P1 (25%) and P2 (75%) -> OK
    const good = evaluateSpotLock({ P1: mk('P1', 0), P2: mk('P2', 0) }, SYNTH_W, SYNTH_H, false, true)
    expect(good.ok).toBe(true)
    expect(good.issue).toBeNull()

    // Crowded P1 & P2 pushed right next to each other -> too-close
    const close = evaluateSpotLock({ P1: mk('P1', 260), P2: mk('P2', -260) }, SYNTH_W, SYNTH_H, false, true)
    expect(close.ok).toBe(false)
    expect(close.issue).toBe('too-close')

    // Solo player centered -> OK
    const soloCentered = evaluateSpotLock({ P1: mk('P1', 320), P2: null }, SYNTH_W, SYNTH_H, true, true)
    expect(soloCentered.ok).toBe(true)
  })

  it('rehearsal-features extracts normalized 16-number rows, detects moves, and summarizes clips', () => {
    const cal = makeTestCalibration('P1', 1)
    const f = new TrackFilter('P1')
    const duckPose = buildSyntheticPose('P1', { action: 'duck', scale: 1, confidence: 0.95 })!
    const pf = f.update({ lane: 'P1', valid: true, joints: duckPose }, 100)
    const row = extractFeatureRow(
      pf,
      cal,
      { forwardReachM: 0.45, zPunchPct: 100, pitchDeg: 0, verticalComp: 1, hasWorld: true },
      2,
      250,
    )
    expect(row.noseDropH).toBeGreaterThan(0.14)
    expect(evaluateMoveDetector('duck', row).fired).toBe(true)
    expect(evaluateMoveDetector('punch', row).fired).toBe(true) // 0.45m 3D Z-punch
    const sum = summarizeClip([row])
    expect(sum.frameCount).toBe(1)
    expect(sum.maxNoseDropH).toBeGreaterThan(0.14)
    expect(sum.maxInferredCount).toBe(2)
  })

  it('multilanguage i18n switches cleanly between English and Portuguese for all 12 games', () => {
    setLanguage('en')
    expect(getLanguage()).toBe('en')
    expect(t('quickPlay')).toBe('Quick Play')
    expect(getUiStrings().tagline).toBe('Move more. Have more fun.')

    setLanguage('pt')
    expect(getLanguage()).toBe('pt')
    expect(t('quickPlay')).toBe('Jogo Rápido')
    expect(getUiStrings().tagline).toBe('Move mais. Diverte-te mais.')
    for (const id of GAME_ORDER) {
      expect(getGameMeta(id).title.length).toBeGreaterThan(2)
      expect(getGameMeta(id).practicePrompt.length).toBeGreaterThan(5)
    }
    setLanguage('en')
  })

  it('hybrid proportion safeguard clamps distorted outliers while keeping standardized card ratios identical across heights', () => {
    const H = 400
    const stdForearm = H * STANDARD_PROPORTIONS.forearm
    // Extreme distortion (2.5x too long or 0.2x too short) is safely clamped
    expect(safeguardProportion(stdForearm * 2.5, H, STANDARD_PROPORTIONS.forearm)).toBeLessThan(stdForearm * 1.25)
    expect(safeguardProportion(stdForearm * 0.2, H, STANDARD_PROPORTIONS.forearm)).toBeGreaterThan(stdForearm * 0.78)
    // Normal player variation is preserved (narrower vs broader shoulders stay distinct)
    const narrow = safeguardProportion(H * 0.22, H, STANDARD_PROPORTIONS.W)
    const broad = safeguardProportion(H * 0.3, H, STANDARD_PROPORTIONS.W)
    expect(broad).toBeGreaterThan(narrow)
    // Standardized dims scale identically regardless of height
    const dShort = standardDimsForHeight(300)
    const dTall = standardDimsForHeight(600)
    expect(dTall.limbs.upperArm / dShort.limbs.upperArm).toBeCloseTo(2, 5)
    expect(dTall.W / dShort.W).toBeCloseTo(2, 5)
  })

  it('AR_POSE_OPTS gives 14deg grace deadzone, softer shin weighting, and passes with 5 visible limbs', () => {
    const target = {
      torso: 90,
      lUpperArm: 140, lForearm: 140,
      rUpperArm: 40, rForearm: 40,
      lThigh: 250, lShin: 250,
      rThigh: 290, rShin: 290,
    }
    // 12deg natural AR wobble on every limb -> still scores 100% with AR_POSE_OPTS!
    const wobbled = {
      torso: 98,
      lUpperArm: 152, lForearm: 128,
      rUpperArm: 52, rForearm: 28,
      lThigh: 262, lShin: 238,
      rThigh: 302, rShin: 278,
    }
    expect(similarity(target, wobbled, AR_POSE_OPTS).score).toBe(100)

    // Missing both shins (e.g. Small Room) -> still valid with minLimbs: 5
    const noShins = {
      torso: 90,
      lUpperArm: 140, lForearm: 140,
      rUpperArm: 40, rForearm: 40,
      lThigh: 250, rThigh: 290,
    }
    const res = similarity(target, noShins, AR_POSE_OPTS)
    expect(res.valid).toBe(true)
    expect(res.score).toBe(100)
  })

  it('makeAutoCalibration builds instant calibration and adaptCalibrationDepth compensates forward/backward drift', () => {
    const auto = makeAutoCalibration('P1', SYNTH_W, SYNTH_H, null, false, true)
    expect(auto.H).toBeGreaterThan(250)
    expect(auto.neutralHipX).toBeCloseTo(SYNTH_W * 0.25, 0)

    // Simulate player stepping closer to camera (scale 1.18 -> larger torso) while upright
    const f = new TrackFilter('P1')
    const closerPose = buildSyntheticPose('P1', { action: 'relaxed', scale: 1.18, confidence: 0.95 })!
    const pfCloser = f.update({ lane: 'P1', valid: true, joints: closerPose }, 100)
    let cur = makeTestCalibration('P1', 1.0)
    const startH = cur.H
    for (let i = 0; i < 40; i++) {
      cur = adaptCalibrationDepth(cur, pfCloser, 0.05, startH)
    }
    expect(cur.H).toBeGreaterThan(startH * 1.08)
    expect(cur.H).toBeLessThanOrEqual(startH * 1.28)
  })

  it('VrSwipeDetector uses shoulder-anchored chest clutch (both hands, 220ms grace, zero idle triggers) -> live slide -> lock', () => {
    const det = new VrSwipeDetector()
    const f1 = new TrackFilter('P1')
    // Synthetic P1 shoulders y≈210, shW≈110.
    // Relaxed arm: elbow y≈335 (drop≈1.13× shW), wrist y≈415 (below elbow).
    // Chest-level clutch: elbow y≈255 (drop≈0.41× shW <= 0.65), wrist y≈245 (above elbow).
    const mkFrame = (
      t: number,
      p1LEl: { x: number; y: number },
      p1LWr: { x: number; y: number },
      p1REl: { x: number; y: number },
      p1RWr: { x: number; y: number },
    ): FrameInput => {
      const p1 = buildSyntheticPose('P1', {
        action: 'relaxed',
        override: { lElbow: p1LEl, lWrist: p1LWr, rElbow: p1REl, rWrist: p1RWr },
        scale: 1,
        confidence: 0.95,
      })!
      // Prove zero hipY dependency: even with hips off-screen, chest-elbow clutch works cleanly!
      p1.lHip = { x: 0, y: 0, confidence: 0 }
      p1.rHip = { x: 0, y: 0, confidence: 0 }
      return {
        t,
        frameW: SYNTH_W,
        frameH: SYNTH_H,
        players: { P1: f1.update({ lane: 'P1', valid: true, joints: p1 }, t), P2: null },
      }
    }

    const elDownL = { x: 255, y: 335 }
    const wrDownL = { x: 255, y: 415 }
    const elDownR = { x: 385, y: 335 }
    const wrDownR = { x: 385, y: 415 }

    // 1. Standing relaxed with arms down -> NEVER engages even with wrist sway
    for (let i = 0; i < 6; i++) {
      const t = 50 + i * 32
      const res = det.update(mkFrame(t, elDownL, wrDownL, elDownR, { x: 385 - i * 30, y: 415 }), t, true)
      expect(res.mode).toBe('idle')
      expect(res.swipe).toBeNull()
    }

    // 2. Lift RIGHT elbow + wrist to chest level -> engages Switch Mode
    let engaged = false
    for (let i = 0; i < 6; i++) {
      const t = 300 + i * 32
      const res = det.update(mkFrame(t, elDownL, wrDownL, { x: 400, y: 255 }, { x: 420, y: 245 }), t, true)
      if (res.mode === 'engaged' && res.clutchHand === 'right') engaged = true
    }
    expect(engaged).toBe(true)

    // 3. Brief 1-frame elbow dip (< 220ms grace) MUST NOT turn Switch Mode off or reset anchor!
    const dipRes = det.update(mkFrame(520, elDownL, wrDownL, elDownR, { x: 415, y: 345 }), 520, true)
    expect(dipRes.mode).toBe('engaged')

    // 3b. Strict arm-to-side locking: moving RIGHT wrist INWARD (left) MUST NOT trigger 'prev'!
    for (let i = 1; i <= 5; i++) {
      const t = 540 + i * 20
      const wrongDir = det.update(mkFrame(t, elDownL, wrDownL, { x: 400, y: 255 }, { x: 380 - i * 25, y: 245 }), t, true)
      expect(wrongDir.swipe).toBeNull()
      if (i >= 3) expect(wrongDir.zoneProgress).toBe(0)
    }

    // 4. Sweep right hand OUTWARD (right) -> completes 'next' cleanly with short sweep, then locks!
    let sawNext = false
    for (let i = 1; i <= 8; i++) {
      const t = 660 + i * 32
      const res = det.update(mkFrame(t, elDownL, wrDownL, { x: 400, y: 255 }, { x: 420 + i * 14, y: 245 }), t, true)
      if (res.swipe === 'next') {
        sawNext = true
        expect(res.mode).toBe('locked')
      }
    }
    expect(sawNext).toBe(true)

    // 5. Keep RIGHT elbow UP, pull hand back inward -> re-arms 'engaged' automatically (zero reverse misfire) and allows a 2nd 'next'!
    let rearmed = false
    for (let i = 1; i <= 6; i++) {
      const t = 960 + i * 32
      const res = det.update(mkFrame(t, elDownL, wrDownL, { x: 400, y: 255 }, { x: 520 - i * 24, y: 245 }), t, true)
      expect(res.swipe).toBeNull()
      if (res.mode === 'engaged') rearmed = true
    }
    expect(rearmed).toBe(true)

    let sawSecondNext = false
    for (let i = 1; i <= 8; i++) {
      const t = 1180 + i * 32
      const res = det.update(mkFrame(t, elDownL, wrDownL, { x: 400, y: 255 }, { x: 390 + i * 16, y: 245 }), t, true)
      if (res.swipe === 'next') sawSecondNext = true
    }
    expect(sawSecondNext).toBe(true)

    // 6. Lower right elbow -> unlocks back to idle (after 220ms release grace)
    let relMode = 'locked'
    for (let i = 0; i < 12; i++) {
      const t = 1480 + i * 32
      relMode = det.update(mkFrame(t, elDownL, wrDownL, elDownR, wrDownR), t, true).mode
    }
    expect(relMode).toBe('idle')

    // 7. LEFT elbow ONLY controls 'prev': moving left wrist inward/right must NOT trigger 'next', sweeping OUTWARD/left triggers 'prev'
    for (let i = 0; i < 6; i++) {
      const t = 1920 + i * 32
      det.update(mkFrame(t, { x: 240, y: 255 }, { x: 220, y: 245 }, elDownR, wrDownR), t, true)
    }
    for (let i = 1; i <= 5; i++) {
      const t = 2140 + i * 20
      const wrongLeft = det.update(mkFrame(t, { x: 240, y: 255 }, { x: 240 + i * 25, y: 245 }, elDownR, wrDownR), t, true)
      expect(wrongLeft.swipe).toBeNull()
      if (i >= 3) expect(wrongLeft.zoneProgress).toBe(0)
    }
    let sawPrev = false
    for (let i = 1; i <= 10; i++) {
      const t = 2280 + i * 32
      const res = det.update(mkFrame(t, { x: 240, y: 255 }, { x: 220 - i * 14, y: 245 }, elDownR, wrDownR), t, true)
      if (res.swipe === 'prev') sawPrev = true
    }
    expect(sawPrev).toBe(true)

    // 8. Lifting BOTH elbows simultaneously immediately disables Switch Mode and emits 'both-elbows' warning
    let sawBothWarning = false
    for (let i = 0; i < 6; i++) {
      const t = 2700 + i * 32
      const bothRes = det.update(mkFrame(t, { x: 240, y: 255 }, { x: 220, y: 245 }, { x: 400, y: 255 }, { x: 420, y: 245 }), t, true)
      expect(bothRes.swipe).toBeNull()
      if (bothRes.warning === 'both-elbows') {
        sawBothWarning = true
        expect(bothRes.mode).toBe('idle')
      }
    }
    expect(sawBothWarning).toBe(true)
  })

  it('RandomLoopTelemetry silently collects per-match metrics, auto-flags issues, and builds a clean JSON report', () => {
    const tel = new RandomLoopTelemetry({
      playerCount: 2,
      soloMode: 'pure',
      difficulty: 'standard',
      lowImpact: false,
      practiceBeforeGame: true,
      language: 'en',
      modelVariant: 'lite',
      perGameSec: 60,
      gamesInPool: ['laser-dodge', 'goofy-dance'],
      viewport: { w: 1280, h: 800, dpr: 2 },
      cameraFrame: { w: 640, h: 480 },
    })
    expect(tel.hasData()).toBe(false)
    tel.beginMatch('laser-dodge', 4.2, false, { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') })
    tel.sampleTick({ nowMs: 1000, renderFps: 60, poseHz: 30, inferenceMs: 12, poseAgeMs: 18, p1Valid: true, p2Valid: true, droppedSamples: 0, qualityTier: 0, pauseReasons: [] })
    tel.sampleTick({ nowMs: 1600, renderFps: 58, poseHz: 28, inferenceMs: 14, poseAgeMs: 22, p1Valid: true, p2Valid: true, droppedSamples: 0, qualityTier: 0, pauseReasons: [] })
    tel.recordMatchResult({ winner: 'P1', reason: 'P1 survived', scores: { P1: 3, P2: 1 }, stats: { P1: { dodges: 8 }, P2: { dodges: 5 } } }, { P1: 2, P2: 0 })

    // Second match aborted mid-game with low P2 tracking
    tel.beginMatch('goofy-dance', 3.0, true, { P1: makeTestCalibration('P1') })
    for (let i = 0; i < 4; i++) {
      tel.sampleTick({ nowMs: 3000 + i * 600, renderFps: 55, poseHz: 26, inferenceMs: 16, poseAgeMs: 30, p1Valid: true, p2Valid: false, droppedSamples: 1, qualityTier: 0, pauseReasons: ['lane-lost'] })
    }
    const report = tel.buildReport()
    expect(report.schemaVersion).toBe('1.0')
    expect(report.summary.gamesStarted).toBe(2)
    expect(report.summary.gamesCompleted).toBe(1)
    expect(report.summary.gamesAbortedMidMatch).toBe(1)
    expect(report.summary.standings).toEqual({ P1: 2, P2: 0 })
    expect(report.summary.flaggedGames.length).toBe(1)
    expect(report.summary.flaggedGames[0].gameId).toBe('goofy-dance')
    expect(report.summary.flaggedGames[0].flags).toContain('aborted-mid-match')
    expect(report.summary.flaggedGames[0].flags).toContain('manual-start-used')
  })
})
