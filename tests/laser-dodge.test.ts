import { describe, expect, it } from 'vitest'
import { laserDodgeGame, LASER_TUNING, replayInterruptedCues } from '../src/games/laser-dodge'
import { MatchEngine } from '../src/core/engine'
import { TrackFilter } from '../src/core/filter'
import { buildSyntheticPose, SYNTH_H, SYNTH_W, type SyntheticAction } from '../src/providers/synthetic'
import { makeTestCalibration } from './core.test'
import type { FrameInput, Lane } from '../src/core/types'

function makeFrame(t: number, p1: SyntheticAction, p2: SyntheticAction, f1: TrackFilter, f2: TrackFilter): FrameInput {
  const j1 = buildSyntheticPose('P1', { action: p1, scale: 1, confidence: 0.95 })
  const j2 = buildSyntheticPose('P2', { action: p2, scale: 1, confidence: 0.95 })
  return {
    t,
    frameW: SYNTH_W,
    frameH: SYNTH_H,
    players: {
      P1: f1.update(j1 ? { lane: 'P1', valid: true, joints: j1 } : undefined, t),
      P2: f2.update(j2 ? { lane: 'P2', valid: true, joints: j2 } : undefined, t),
    },
  }
}

describe('G2 · Laser Dodge', () => {
  it('A07: prolonged overlap counts only one hit per hazard; simultaneous final hits draw', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    const state0 = laserDodgeGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 42)
    // Put both players at 1 heart with identical simultaneous duck beams active right now
    state0.lanes.P1.lives = 1
    state0.lanes.P2.lives = 1
    const mkCue = (lane: Lane) => ({
      id: `${lane}-sim-1`,
      lane,
      kind: 'duck' as const,
      safeSide: 'left' as const,
      strip: LASER_TUNING.stepStripLeft,
      warnStartMs: 0,
      activeStartMs: 100,
      activeEndMs: 400,
      isCounterattack: false,
      unsafeMs: 0,
      reliableMs: 0,
      hitApplied: false,
      settled: false,
    })
    state0.lanes.P1.activeCue = mkCue('P1')
    state0.lanes.P2.activeCue = mkCue('P2')

    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    let st = state0
    let hitCountP1 = 0
    let hitCountP2 = 0
    let result = undefined
    for (let t = 16; t <= 420; t += 16) {
      const fr = makeFrame(t, 'relaxed', 'relaxed', f1, f2)
      const out = laserDodgeGame.tick(st, { frames: [fr] }, t, 16)
      st = out.state
      for (const e of out.events) {
        if (e.type === 'hit' && e.lane === 'P1') hitCountP1++
        if (e.type === 'hit' && e.lane === 'P2') hitCountP2++
      }
      if (out.result) {
        result = out.result
        break
      }
    }
    expect(hitCountP1).toBe(1)
    expect(hitCountP2).toBe(1)
    expect(result?.winner).toBe('draw')
  })

  it('counts at most one hit across a full 300ms active window when player stands in beam', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = laserDodgeGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 7)
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    st.lanes.P1.activeCue = {
      id: 'P1-cue-test',
      lane: 'P1',
      kind: 'duck',
      safeSide: 'left',
      strip: LASER_TUNING.stepStripLeft,
      warnStartMs: 0,
      activeStartMs: 100,
      activeEndMs: 400,
      isCounterattack: false,
      unsafeMs: 0,
      reliableMs: 0,
      hitApplied: false,
      settled: false,
    }
    let hits = 0
    for (let t = 16; t <= 450; t += 16) {
      const fr = makeFrame(t, 'relaxed', 'duck', f1, f2)
      const out = laserDodgeGame.tick(st, { frames: [fr] }, t, 16)
      st = out.state
      hits += out.events.filter((e) => e.type === 'hit' && e.lane === 'P1').length
    }
    expect(hits).toBe(1)
    expect(st.lanes.P1.lives).toBe(2)
  })

  it('A13: Low Impact replaces Jump with Step', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = laserDodgeGame.start({ difficulty: 'standard', lowImpact: true, calibrations: cal }, 123)
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const seenKinds = new Set<string>()
    for (let t = 16; t <= 20_000; t += 16) {
      const fr = makeFrame(t, 'duck', 'duck', f1, f2)
      const out = laserDodgeGame.tick(st, { frames: [fr] }, t, 16)
      st = out.state
      for (const e of out.events) if (e.type === 'warn') seenKinds.add(e.kind)
      if (out.result) break
    }
    expect(seenKinds.has('jump')).toBe(false)
    expect(seenKinds.has('step')).toBe(true)
  })

  it('A15: replaying an interrupted cue restores pre-cue lives and dodges and cannot be farmed', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = laserDodgeGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 99)
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    st.lanes.P1.activeCue = {
      id: 'P1-replay-1',
      lane: 'P1',
      kind: 'duck',
      safeSide: 'left',
      strip: LASER_TUNING.stepStripLeft,
      warnStartMs: 0,
      activeStartMs: 100,
      activeEndMs: 400,
      isCounterattack: false,
      unsafeMs: 0,
      reliableMs: 0,
      hitApplied: false,
      settled: false,
    }
    // Stand in beam until hit occurs at ~180 ms
    for (let t = 16; t <= 220; t += 16) {
      const out = laserDodgeGame.tick(st, { frames: [makeFrame(t, 'relaxed', 'duck', f1, f2)] }, t, 16)
      st = out.state
    }
    expect(st.lanes.P1.lives).toBe(2)
    // Tracking lost before cue settled -> replay restores pre-cue lives (3) and restarts warning
    const rep = replayInterruptedCues(st, 240)
    expect(rep.replayed).toContain('P1')
    expect(rep.state.lanes.P1.lives).toBe(3)
    expect(rep.state.lanes.P1.activeCue?.hitApplied).toBe(false)
    expect(rep.state.lanes.P1.activeCue?.warnStartMs).toBe(240)
  })

  it('A04: identical Laser Dodge trace at 30 FPS and 60 FPS produces identical scores and winner', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const trace: FrameInput[] = []
    for (let t = 0; t <= 12_000; t += 33) {
      // P1 ducks everything (survives ducks, gets hit on jumps/steps); P2 stays relaxed
      trace.push(makeFrame(t, 'duck', 'relaxed', f1, f2))
    }
    const e30 = new MatchEngine(laserDodgeGame, { difficulty: 'standard', lowImpact: false, calibrations: cal }, 55)
    const e60 = new MatchEngine(laserDodgeGame, { difficulty: 'standard', lowImpact: false, calibrations: cal }, 55)
    const r30 = e30.replayTrace(trace, 30, 12_000)
    const r60 = e60.replayTrace(trace, 60, 12_000)
    expect(r30.result).toEqual(r60.result)
  })
})
