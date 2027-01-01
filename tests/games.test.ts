import { describe, expect, it } from 'vitest'
import { evaluateWallHold, poseWallGame, POSE_WALL_TUNING, replayCurrentWall, targetForLane, WALL_POSES } from '../src/games/pose-wall'
import { barBoundaryBefore, buildRhythmChart, cueTargetPx, judgeRhythmError, rhythmStrikeGame } from '../src/games/rhythm-strike'
import { computeReturnVelocity, courtToDisplay, forecastBall, puppetVolleyGame, VOLLEY_TUNING } from '../src/games/puppet-volley'
import { avatarBrawlGame, BRAWL_TUNING } from '../src/games/avatar-brawl'
import { lavaCircleGame, LAVA_TUNING } from '../src/games/lava-circle'
import { punchLinesGame, PUNCH_TUNING } from '../src/games/punch-lines'
import { bugSmashGame, BUG_TUNING } from '../src/games/bug-smash'
import { skyJuggleGame } from '../src/games/sky-juggle'
import { poseMemoryGame, MEMORY_TUNING } from '../src/games/pose-memory'
import { jumpTugGame } from '../src/games/jump-tug'
import { depthRushGame, DEPTH_RUSH_TUNING } from '../src/games/depth-rush'
import { fruitSliceGame, FRUIT_TUNING } from '../src/games/fruit-slice'
import { goofyDanceGame, GOOFY_DANCE_TUNING } from '../src/games/goofy-dance'
import { freezeStatueGame } from '../src/games/freeze-statue'
import { createTournament, getActiveMatch, recordTournamentGame } from '../src/core/tournament'
import { fromLocal } from '../src/core/calibration'
import { LaneTracker } from '../src/core/lanes'
import { ReadinessController } from '../src/core/readiness'
import { TrackFilter } from '../src/core/filter'
import { buildSyntheticPose, SYNTH_H, SYNTH_W, type SyntheticAction } from '../src/providers/synthetic'
import { makeTestCalibration } from './core.test'
import type { FrameInput, JointName, Vec } from '../src/core/types'
import type { Descriptor } from '../src/core/similarity'

function frameFromActions(
  t: number,
  p1: { action: SyntheticAction; descriptor?: Descriptor; override?: Partial<Record<JointName, Vec & { confidence?: number }>>; scale?: number },
  p2: { action: SyntheticAction; descriptor?: Descriptor; override?: Partial<Record<JointName, Vec & { confidence?: number }>>; scale?: number },
  f1: TrackFilter,
  f2: TrackFilter,
): FrameInput {
  const j1 = buildSyntheticPose('P1', { action: p1.action, descriptor: p1.descriptor, override: p1.override, scale: p1.scale ?? 1, confidence: 0.95 })
  const j2 = buildSyntheticPose('P2', { action: p2.action, descriptor: p2.descriptor, override: p2.override, scale: p2.scale ?? 1, confidence: 0.95 })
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

describe('G1 · Pose Wall', () => {
  it('A06: 74.9 fails and 75.0 passes on Standard (checked before rounding)', () => {
    const fail = evaluateWallHold(74.9 * 500, 500, 4000, 74.9, 4000, POSE_WALL_TUNING.threshold.standard)
    const pass = evaluateWallHold(75.0 * 500, 500, 4000, 75.0, 4000, POSE_WALL_TUNING.threshold.standard)
    expect(fail.passed).toBe(false)
    expect(fail.points).toBe(0)
    expect(pass.passed).toBe(true)
    expect(pass.points).toBe(75)
  })

  it('fails a player who matches early but drops arms before impact', () => {
    // High mean during early hold, but final sample at impact dropped to 40
    const dropped = evaluateWallHold(85 * 450 + 40 * 50, 500, 4000, 40, 4000, 75)
    expect(dropped.passed).toBe(false)
    expect(dropped.points).toBe(0)
  })

  it('plays through walls, awards points on match, removes lives on miss, and replays cleanly on loss (A15)', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = poseWallGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 11)
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const target = targetForLane(st, 'P1').desc

    // P1 matches target, P2 stays relaxed
    for (let t = 16; t <= 4100; t += 16) {
      const fr = frameFromActions(t, { action: 'relaxed', descriptor: target }, { action: 'relaxed' }, f1, f2)
      const out = poseWallGame.tick(st, { frames: [fr] }, t, 16)
      st = out.state
    }
    expect(st.phase).toBe('feedback')
    expect(st.lanes.P1.score).toBeGreaterThanOrEqual(90)
    expect(st.lanes.P1.lives).toBe(3)
    expect(st.lanes.P2.lives).toBe(2)

    // Replay current wall restores pre-wall snapshot (cannot be farmed)
    const replayed = replayCurrentWall(st, 4200)
    expect(replayed.lanes.P1.score).toBe(0)
    expect(replayed.lanes.P2.lives).toBe(3)
  })

  it('passes walls reliably at 30 FPS camera cadence when engine ticks at 60 Hz', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = poseWallGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 11)
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const target = targetForLane(st, 'P1').desc

    let tickCount = 0
    for (let t = 16; t <= 4100; t += 16) {
      tickCount++
      // Only push a camera frame on every 2nd 60 Hz tick (~30 FPS)
      const frames =
        tickCount % 2 === 0
          ? [frameFromActions(t, { action: 'relaxed', descriptor: target }, { action: 'relaxed' }, f1, f2)]
          : []
      st = poseWallGame.tick(st, { frames }, t, 16).state
    }
    expect(st.phase).toBe('feedback')
    expect(st.lanes.P1.lastOutcome?.passed).toBe(true)
    expect(st.lanes.P1.score).toBeGreaterThanOrEqual(90)
    expect(st.lanes.P1.lives).toBe(3)
    expect(st.lanes.P2.lastOutcome?.passed).toBe(false)
    expect(st.lanes.P2.lives).toBe(2)
  })

  it('has 8 authored skeletons with Low Impact variants for lunges & squat (A13)', () => {
    expect(WALL_POSES.length).toBe(8)
    for (const id of ['shallow-squat', 'left-lunge', 'right-lunge']) {
      expect(WALL_POSES.find((p) => p.id === id)?.lowImpactDesc).toBeDefined()
    }
  })
})

describe('G3 · Rhythm Strike', () => {
  it('A08: awards 100 at 80ms, 60 at 81ms and 180ms, 0 at 181ms on Standard', () => {
    expect(judgeRhythmError(80, 'standard').points).toBe(100)
    expect(judgeRhythmError(-80, 'standard').points).toBe(100)
    expect(judgeRhythmError(81, 'standard').points).toBe(60)
    expect(judgeRhythmError(180, 'standard').points).toBe(60)
    expect(judgeRhythmError(181, 'standard').points).toBe(0)
    expect(judgeRhythmError(-181, 'standard').points).toBe(0)
    // Easy allows ±230ms, Expert ±140ms; Perfect stays 80ms
    expect(judgeRhythmError(220, 'easy').points).toBe(60)
    expect(judgeRhythmError(150, 'expert').points).toBe(0)
    expect(judgeRhythmError(80, 'expert').points).toBe(100)
  })

  it('builds a 48-cue chart with exact counts (24 punch, 12 kick, 6 clap, 6 duck) and Low Impact swaps', () => {
    const std = buildRhythmChart('standard', false, 7)
    expect(std.length).toBe(48)
    expect(std.filter((c) => c.kind === 'punch').length).toBe(24)
    expect(std.filter((c) => c.kind === 'kick').length).toBe(12)
    expect(std.filter((c) => c.kind === 'clap').length).toBe(6)
    expect(std.filter((c) => c.kind === 'duck').length).toBe(6)

    const low = buildRhythmChart('standard', true, 7)
    expect(low.filter((c) => c.kind === 'kick').length).toBe(0)
    expect(low.filter((c) => c.kind === 'duck').length).toBe(0)
    expect(low.filter((c) => c.kind === 'low-touch').length).toBe(6)
  })

  it('A08 co-op: increments shared streak only when both hit and resets on either miss', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = rhythmStrikeGame.start({ difficulty: 'standard', lowImpact: false, coop: true, timingOffsetMs: 0, calibrations: cal }, 1)
    // Simplify first 2 cues to punches so we can hit them precisely
    st.chart[0] = { ...st.chart[0], kind: 'punch', side: 'r' }
    st.chart[1] = { ...st.chart[1], kind: 'punch', side: 'r' }
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const t0 = st.chart[0].beatMs
    const t1 = st.chart[1].beatMs

    // Cue 0: both hit right on beat
    const p1Target0 = cueTargetPx(st.chart[0], 'P1', cal.P1)
    const p2Target0 = cueTargetPx(st.chart[0], 'P2', cal.P2)
    // Cue 1: P1 hits, P2 misses
    const p1Target1 = cueTargetPx(st.chart[1], 'P1', cal.P1)

    for (let t = 16; t <= t1 + 300; t += 16) {
      const hit0 = t >= t0 - 110 && t <= t0 + 40
      const hit1 = t >= t1 - 110 && t <= t1 + 40
      const fr = frameFromActions(
        t,
        { action: 'relaxed', override: hit0 ? { rWrist: p1Target0 } : hit1 ? { rWrist: p1Target1 } : undefined },
        { action: 'relaxed', override: hit0 ? { lWrist: p2Target0 } : undefined },
        f1,
        f2,
      )
      st = rhythmStrikeGame.tick(st, { frames: [fr] }, t, 16).state
    }
    expect(st.bestSharedStreak).toBe(1)
    expect(st.sharedStreak).toBe(0) // Reset because P2 missed cue 1
    expect(barBoundaryBefore(5000, 100)).toBe(4800)
  })
})

describe('G6 · Puppet Volley', () => {
  it('A11: high-speed wrist contact produces one return; floor bounce at 4–4 ends match with no new serve', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = puppetVolleyGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 1)
    st.scores = { P1: 4, P2: 4 }
    st.phase = 'rally'
    st.ball = { x: st.neutralX.P1, y: 3.5, vx: 0, vy: -4, lastHalf: 'P1' }

    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')

    // Sweep P1's right wrist fast across the ball position -> exactly one return (180ms cooldown)
    const hitDisplay = courtToDisplay(st.court, { x: st.ball.x, y: st.ball.y })
    let hits = 0
    let t = 0
    for (let i = 0; i < 6; i++) {
      t += 16
      const fr = frameFromActions(t, { action: 'relaxed', override: { rWrist: hitDisplay } }, { action: 'relaxed' }, f1, f2)
      const out = puppetVolleyGame.tick(st, { frames: [fr] }, t, 16)
      st = out.state
      hits += out.events.filter((e) => e.type === 'hit' && e.lane === 'P1').length
    }
    expect(hits).toBe(1)
    expect(st.ball.vx).toBeGreaterThan(0) // Headed over the net toward P2

    // Forecast returns valid trajectory points
    const fc = forecastBall(st.ball, st.gravity)
    expect(fc.length).toBeGreaterThan(2)

    // Let ball land on P2's floor (P2 stays out of the way) -> P1 wins 5–4 immediately, no new serve!
    let finalRes = undefined
    let feedAfterWin = false
    for (let i = 0; i < 200; i++) {
      t += 16
      const fr = frameFromActions(t, { action: 'relaxed' }, { action: 'step-right' }, f1, f2)
      const out = puppetVolleyGame.tick(st, { frames: [fr] }, t, 16)
      st = out.state
      if (out.result) finalRes = out.result
      if (finalRes && out.events.some((e) => e.type === 'feed')) feedAfterWin = true
    }
    expect(finalRes?.winner).toBe('P1')
    expect(finalRes?.scores).toEqual({ P1: 5, P2: 4 })
    expect(st.finished).toBe(true)
    expect(feedAfterWin).toBe(false)
  })

  it('clamps upward return speed so apex never exceeds ceiling', () => {
    const ret = computeReturnVelocity(4, 7.5, 12, 20, 50, VOLLEY_TUNING.gravity.standard)
    const maxVy = Math.sqrt(2 * 15 * (9 - VOLLEY_TUNING.ballRadius - 7.5))
    expect(ret.vy).toBeLessThanOrEqual(maxVy + 1e-6)
  })

  it('escalates the number of balls in play over match time and keeps rallying until the last ball lands', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = puppetVolleyGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 7)
    expect(st.balls.length).toBe(1)
    // Enter rally past extraBallIntervalMs -> a 2nd ball spawns
    st = { ...st, phase: 'rally', phaseStartMs: 2000, nextExtraBallMs: VOLLEY_TUNING.extraBallIntervalMs }
    const out = puppetVolleyGame.tick(st, { frames: [] }, VOLLEY_TUNING.extraBallIntervalMs + 50, 16)
    expect(out.state.balls.length).toBe(2)

    // Drop the 2nd ball onto P2's floor while ball 1 is still high in the air -> rally MUST continue with 1 ball!
    const multi = {
      ...out.state,
      ball: { x: 4, y: 7.0, vx: 0, vy: 0, lastHalf: 'P1' as const },
      balls: [
        { x: 4, y: 7.0, vx: 0, vy: 0, lastHalf: 'P1' as const },
        { x: 12, y: VOLLEY_TUNING.ballRadius + 0.01, vx: 0, vy: -5, lastHalf: 'P2' as const },
      ],
    }
    const afterOne = puppetVolleyGame.tick(multi, { frames: [] }, VOLLEY_TUNING.extraBallIntervalMs + 80, 16)
    expect(afterOne.state.phase).toBe('rally')
    expect(afterOne.state.balls.length).toBe(1)
    expect(afterOne.state.scores.P1).toBe(1)
  })

  it('produces distinct return trajectories per joint (wrist vs knee vs ankle) and ignores head contact', () => {
    const wristL = computeReturnVelocity(4, 3.0, 12, 0, 0, VOLLEY_TUNING.gravity.standard, 'lWrist')
    const wristR = computeReturnVelocity(4, 3.0, 12, 0, 0, VOLLEY_TUNING.gravity.standard, 'rWrist')
    const knee = computeReturnVelocity(4, 3.0, 12, 0, 0, VOLLEY_TUNING.gravity.standard, 'rKnee')
    const ankle = computeReturnVelocity(4, 3.0, 12, 0, 0, VOLLEY_TUNING.gravity.standard, 'rAnkle')
    // Left vs right wrist steer differently; knee & ankle launch progressively higher lobs
    expect(wristL.vx).toBeGreaterThan(wristR.vx)
    expect(knee.vy).toBeGreaterThan(wristR.vy)
    expect(ankle.vy).toBeGreaterThan(knee.vy)

    // Head contact must NOT register a hit
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = puppetVolleyGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 8)
    st = { ...st, phase: 'rally', phaseStartMs: 2000 }
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const headScreen = { x: cal.P1.neutralHipX, y: cal.P1.F - cal.P1.H }
    const headCourt = {
      x: (headScreen.x - st.court.originX) / st.court.pxPerUnit,
      y: (st.court.originY - headScreen.y) / st.court.pxPerUnit,
    }
    st.ball = { x: headCourt.x, y: headCourt.y, vx: 0, vy: -1, lastHalf: 'P1' }
    const fr = frameFromActions(2016, { action: 'relaxed', override: { nose: headScreen } }, { action: 'relaxed' }, f1, f2)
    const out = puppetVolleyGame.tick(st, { frames: [fr] }, 2016, 16)
    expect(out.events.filter((e) => e.type === 'hit')).toHaveLength(0)
  })
})

describe('G7 · Avatar Brawl & 1-Player Solo mode', () => {
  it('deals full damage on unblocked punch, reduces damage 75% on block, and ends on K.O.', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = avatarBrawlGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 1)
    // Bring fighters within punch range
    st.fighters.P1.x = 7.0
    st.fighters.P2.x = 9.0
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const p1PunchX = cal.P1.neutralHipX + 0.4 * cal.P1.H

    let t = 0
    for (let i = 0; i < 12; i++) {
      t += 16
      const fr = frameFromActions(
        t,
        { action: 'relaxed', override: { rWrist: { x: p1PunchX, y: cal.P1.neutralHipY - 0.25 * cal.P1.H } } },
        { action: 'relaxed' },
        f1,
        f2,
      )
      st = avatarBrawlGame.tick(st, { frames: [fr] }, t, 16).state
    }
    expect(st.fighters.P2.hp).toBe(BRAWL_TUNING.maxHp - BRAWL_TUNING.punchDmg.standard)

    // Test K.O. finish when HP reaches 0
    st.fighters.P2.hp = 5
    st.fighters.P1.x = 7.0
    st.fighters.P2.x = 9.0
    st.fighters.P1.cooldownUntilMs = -Infinity
    st.fighters.P1.rPunchArmed = true
    let res = undefined
    for (let i = 0; i < 12; i++) {
      t += 16
      const fr = frameFromActions(
        t,
        { action: 'relaxed', override: { rWrist: { x: p1PunchX, y: cal.P1.neutralHipY - 0.25 * cal.P1.H } } },
        { action: 'relaxed' },
        f1,
        f2,
      )
      const out = avatarBrawlGame.tick(st, { frames: [fr] }, t, 16)
      st = out.state
      if (out.result) res = out.result
    }
    expect(res?.winner).toBe('P1')
    expect(st.finished).toBe(true)
  })

  it('keeps avatars moving toward each other in the middle area and lets the hitter gain terrain', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = avatarBrawlGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 11)
    const initialGap = st.fighters.P2.x - st.fighters.P1.x
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    let t = 0
    // Even without attacking, both avatars walk toward each other to meet in the middle
    for (let i = 0; i < 90; i++) {
      t += 16
      const fr = frameFromActions(t, { action: 'relaxed' }, { action: 'relaxed' }, f1, f2)
      st = avatarBrawlGame.tick(st, { frames: [fr] }, t, 16).state
    }
    const afterWalkGap = st.fighters.P2.x - st.fighters.P1.x
    const midBeforeHits = (st.fighters.P1.x + st.fighters.P2.x) / 2
    expect(afterWalkGap).toBeLessThan(initialGap - 1.0)
    expect(Math.abs(midBeforeHits - BRAWL_TUNING.arenaCenterX)).toBeLessThan(0.6)

    // P1 lands punches while P2 stays passive -> P2 gets knocked back and P1 gains terrain
    const p1PunchX = cal.P1.neutralHipX + 0.4 * cal.P1.H
    for (let i = 0; i < 70; i++) {
      t += 16
      // Alternate punch / retract so edge-triggered punches fire multiple times
      const punching = i % 30 < 10
      const fr = frameFromActions(
        t,
        punching
          ? { action: 'relaxed', override: { rWrist: { x: p1PunchX, y: cal.P1.neutralHipY - 0.25 * cal.P1.H } } }
          : { action: 'relaxed' },
        { action: 'relaxed' },
        f1,
        f2,
      )
      st = avatarBrawlGame.tick(st, { frames: [fr] }, t, 16).state
    }
    const midAfterHits = (st.fighters.P1.x + st.fighters.P2.x) / 2
    expect(st.fighters.P1.hitsLanded).toBeGreaterThanOrEqual(2)
    expect(midAfterHits).toBeGreaterThan(midBeforeHits + 0.5)
    // Fight still stays in the middle region of the arena
    expect(st.fighters.P1.x).toBeGreaterThan(4.0)
    expect(st.fighters.P2.x).toBeLessThan(13.8)
  })

  it('tracks a single player anywhere in frame and readies with one hand in 1-Player solo mode', () => {
    const tracker = new LaneTracker()
    const p1 = buildSyntheticPose('P1', { action: 'centre', scale: 1, confidence: 0.95 })!
    let out = tracker.update([p1], 0, SYNTH_W, SYNTH_H, true)
    for (let t = 50; t <= 850; t += 50) out = tracker.update([p1], t, SYNTH_W, SYNTH_H, true)
    expect(out.report.ok).toBe(true)
    expect(out.report.frozen).toBe(false)

    const rc = new ReadinessController()
    const f1 = new TrackFilter('P1')
    const readyP1 = buildSyntheticPose('P1', { action: 'ready', scale: 1, confidence: 0.95 })!
    let rs = rc.update({ P1: null, P2: null }, 0, true)
    for (let t = 50; t <= 1000; t += 50) {
      rs = rc.update({ P1: f1.update({ lane: 'P1', valid: true, joints: readyP1 }, t), P2: null }, t, true)
    }
    expect(rs.lanes.P1.latched).toBe(true)
    expect(rs.countingDown).toBe(true)
  })
})

describe('G8 · Lava Circle', () => {
  it('awards +1 point to the first player who jumps/steps outside the lava circle', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = lavaCircleGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 1)
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')

    // Advance past wait phase (900ms) into warn phase
    let t = 0
    for (let i = 0; i < 62; i++) {
      t += 16
      const fr = frameFromActions(t, { action: 'relaxed' }, { action: 'relaxed' }, f1, f2)
      st = lavaCircleGame.tick(st, { frames: [fr] }, t, 16).state
    }
    expect(st.phase).toBe('warn')
    expect([0, 1, 2]).toContain(st.lanes.P1.circleZone)
    expect(st.lanes.P1.circleU).toBe(LAVA_TUNING.floorZones[st.lanes.P1.circleZone])

    // Pin both lanes to center zone (1) to verify first-out scoring deterministically
    st.lanes.P1.circleZone = 1
    st.lanes.P1.circleU = 0
    st.lanes.P2.circleZone = 1
    st.lanes.P2.circleU = 0
    st.lanes.P1.escapedAtMs = null
    st.lanes.P2.escapedAtMs = null
    st.roundWinner = null
    st.lanes.P1.score = 0
    st.lanes.P2.score = 0

    // P1 jumps/steps outside immediately while P2 stays inside -> P1 earns +1 first out!
    for (let i = 0; i < 15; i++) {
      t += 16
      const fr = frameFromActions(t, { action: 'step-left' }, { action: 'relaxed' }, f1, f2)
      st = lavaCircleGame.tick(st, { frames: [fr] }, t, 16).state
    }
    expect(st.roundWinner).toBe('P1')
    expect(st.lanes.P1.score).toBe(1)
    expect(st.lanes.P2.score).toBe(0)
    expect(LAVA_TUNING.winScore).toBe(5)
  })
})

describe('G9 · Punch Lines', () => {
  it('hits a standing player when a punch line stretches to the middle and counts a dodge when stepping clear', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = punchLinesGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 7)
    const mkLine = (lane: 'P1' | 'P2') => ({
      id: `${lane}-test-1`,
      lane,
      kind: 'dodge' as const,
      side: 'left' as const,
      v: 0.65,
      warnStartMs: 0,
      extendStartMs: 100,
      holdStartMs: 340,
      retractStartMs: 700,
      endMs: 920,
      stretch: 0,
      hitApplied: false,
    })
    st.lanes.P1.active = mkLine('P1')
    st.lanes.P2.active = mkLine('P2')

    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    for (let t = 16; t <= 960; t += 16) {
      const fr = frameFromActions(t, { action: 'relaxed' }, { action: 'step-right' }, f1, f2)
      st = punchLinesGame.tick(st, { frames: [fr] }, t, 16).state
    }
    expect(st.lanes.P1.punchesTaken).toBe(1)
    expect(st.lanes.P2.punchesTaken).toBe(0)
    expect(st.lanes.P2.dodges).toBe(1)
    // Least punches taken wins when time expires
    const end = punchLinesGame.tick(st, { frames: [] }, PUNCH_TUNING.durationMs, 16)
    expect(end.result?.winner).toBe('P2')
  })

  it('does not count a hit while the punch is retracting', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = punchLinesGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 7)
    st = {
      ...st,
      lanes: {
        ...st.lanes,
        P1: {
          ...st.lanes.P1,
          active: {
            id: 'P1-retract-1',
            lane: 'P1',
            kind: 'dodge',
            side: 'left',
            v: 0.55,
            warnStartMs: 0,
            extendStartMs: 100,
            holdStartMs: 340,
            retractStartMs: 700,
            endMs: 920,
            stretch: 0,
            hitApplied: false,
          },
        },
      },
    }
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    for (let t = 16; t <= 940; t += 16) {
      // Dodge clear until retractStartMs (700 ms), then step straight back into the retracting punch
      const p1Action = t < 700 ? 'step-right' : 'relaxed'
      const fr = frameFromActions(t, { action: p1Action }, { action: 'step-right' }, f1, f2)
      st = punchLinesGame.tick(st, { frames: [fr] }, t, 16).state
    }
    expect(st.lanes.P1.punchesTaken).toBe(0)
    expect(st.lanes.P1.dodges).toBe(1)
  })

  it('only counts hits from the actual fist tip, not the trailing beam behind it', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = punchLinesGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 7)
    // High crouch sweep already extended past center (stretch = 0.95 -> tip is at far right edge, beam trails behind)
    st = {
      ...st,
      lanes: {
        ...st.lanes,
        P1: {
          ...st.lanes.P1,
          active: {
            id: 'P1-tip-only',
            lane: 'P1',
            kind: 'crouch',
            side: 'left',
            v: PUNCH_TUNING.crouchBeamV,
            warnStartMs: 0,
            extendStartMs: 100,
            holdStartMs: 340,
            retractStartMs: 700,
            endMs: 920,
            stretch: 1,
            hitApplied: false,
          },
        },
      },
    }
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    // At t = 400 (hold phase, tip is at +edge far to the right of a centered player), standing at center should NOT be hit by the trailing beam
    const fr = frameFromActions(400, { action: 'relaxed' }, { action: 'relaxed' }, f1, f2)
    st = punchLinesGame.tick(st, { frames: [fr] }, 400, 16).state
    expect(st.lanes.P1.punchesTaken).toBe(0)
  })
})

describe('G10–G13 & Tournament Mode', () => {
  it('G10 Bug Smash: awards points for bugs and deducts points for butterflies', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = bugSmashGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 1)
    st.lanes.P1.critters = [
      { id: 'b1', kind: 'bug', u: 0.2, v: 0.7, vu: 0, vv: 0, spawnMs: 0, expireMs: 5000, alive: true },
    ]
    st.lanes.P2.critters = [
      { id: 'bf1', kind: 'butterfly', u: -0.2, v: 0.7, vu: 0, vv: 0, spawnMs: 0, expireMs: 5000, alive: true },
    ]
    st.lanes.P2.score = 20
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const p1Hit = fromLocal(cal.P1, 0.2, 0.7)
    const p2Hit = fromLocal(cal.P2, -0.2, 0.7)
    let t = 0
    for (let i = 0; i < 10; i++) {
      t += 16
      const fr = frameFromActions(
        t,
        { action: 'relaxed', override: { rWrist: p1Hit } },
        { action: 'relaxed', override: { lWrist: p2Hit } },
        f1,
        f2,
      )
      st = bugSmashGame.tick(st, { frames: [fr] }, t, 16).state
    }
    expect(st.lanes.P1.score).toBe(BUG_TUNING.pointsBug)
    expect(st.lanes.P2.score).toBe(20 - BUG_TUNING.penaltyButterfly)
    expect(st.lanes.P2.butterfliesHit).toBe(1)
  })

  it('G11 Sky Juggle: counts surviving balls in air when time expires', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = skyJuggleGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal, timeLimitMs: 1000 }, 2)
    // Give P1 2 active balls and P2 0 active balls right before time up
    st.lanes.P1.balls.push({
      id: 'extra',
      tier: 1,
      u: 0.1,
      v: 0.9,
      vu: 0,
      vv: 0,
      wobblePhase: 0,
      lastTapMs: -Infinity,
      cooldownUntilMs: -Infinity,
      alive: true,
    })
    st.lanes.P2.balls = []
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const out = skyJuggleGame.tick(st, { frames: [frameFromActions(1000, { action: 'relaxed' }, { action: 'relaxed' }, f1, f2)] }, 1000, 16)
    expect(out.result?.winner).toBe('P1')
    expect(out.result?.scores.P1).toBe(2)
    expect(out.result?.scores.P2).toBe(0)
  })

  it('G12 Pose Memory: recalls matching poses from the 6-pose card without double counting', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = poseMemoryGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 3)
    const target0 = st.card[0].desc
    st.phase = 'recall'
    st.phaseStartMs = 0
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    let t = 0
    for (let i = 0; i < 50; i++) {
      t += 16
      const fr = frameFromActions(t, { action: 'relaxed', descriptor: target0 }, { action: 'relaxed' }, f1, f2)
      st = poseMemoryGame.tick(st, { frames: [fr] }, t, 16).state
    }
    expect(st.lanes.P1.recalledTotal).toBe(1)
    expect(st.lanes.P1.score).toBe(MEMORY_TUNING.pointsPerPose)
  })

  it('G13 Jump Tug: jumping pushes the top rope flag into opponent field', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = jumpTugGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 4)
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    let t = 0
    // P1 jumps twice while P2 stays relaxed
    for (let rep = 0; rep < 2; rep++) {
      for (let i = 0; i < 12; i++) {
        t += 16
        st = jumpTugGame.tick(st, { frames: [frameFromActions(t, { action: 'jump' }, { action: 'relaxed' }, f1, f2)] }, t, 16).state
      }
      for (let i = 0; i < 12; i++) {
        t += 16
        st = jumpTugGame.tick(st, { frames: [frameFromActions(t, { action: 'relaxed' }, { action: 'relaxed' }, f1, f2)] }, t, 16).state
      }
    }
    expect(st.lanes.P1.jumps).toBe(2)
    expect(st.flag).toBeGreaterThan(0)
  })

  it('G13 Jump Tug: height-fair (short vs tall player equal push; raising hands overhead does not count as jump)', () => {
    const cal = { P1: makeTestCalibration('P1', 0.7), P2: makeTestCalibration('P2', 1.0) }
    let st = jumpTugGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 5)
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    let t = 0
    // Tall P2 raises hands overhead without jumping -> 0 jumps!
    for (let i = 0; i < 15; i++) {
      t += 16
      st = jumpTugGame.tick(
        st,
        { frames: [frameFromActions(t, { action: 'relaxed', scale: 0.7 }, { action: 'overhead', scale: 1.0 }, f1, f2)] },
        t,
        16,
      ).state
    }
    expect(st.lanes.P2.jumps).toBe(0)

    // Both short P1 and tall P2 do 1 real jump -> equal pull, flag stays balanced at 0
    for (let i = 0; i < 12; i++) {
      t += 16
      st = jumpTugGame.tick(
        st,
        { frames: [frameFromActions(t, { action: 'jump', scale: 0.7 }, { action: 'jump', scale: 1.0 }, f1, f2)] },
        t,
        16,
      ).state
    }
    expect(st.lanes.P1.jumps).toBe(1)
    expect(st.lanes.P2.jumps).toBe(1)
    expect(st.flag).toBe(0)
  })

  it('Tournament Mode: enforces min 3 players, handles BYEs, sudden death tiebreaker, and crowns Champion', () => {
    expect(() => createTournament(['A', 'B'], 3, 'standard', false, 1)).toThrow()
    let tr = createTournament(['Alex', 'Sam', 'Jordan'], 3, 'standard', false, 10)
    expect(tr.rounds).toBe(2)
    // With 3 players, Round 0 has 1 BYE and 1 playable match
    expect(tr.matches.filter((m) => m.round === 0 && m.isBye).length).toBe(1)
    expect(getActiveMatch(tr)).not.toBeNull()

    // Tie the first match 1W-1L-1D -> must trigger Sudden Death!
    const mkRes = (w: 'P1' | 'P2' | 'draw') => ({ winner: w, reason: 'test', scores: { P1: 1, P2: 0 }, stats: { P1: {}, P2: {} } })
    tr = recordTournamentGame(tr, mkRes('P1'))
    tr = recordTournamentGame(tr, mkRes('P2'))
    tr = recordTournamentGame(tr, mkRes('draw'))
    expect(getActiveMatch(tr)?.suddenDeath).toBe(true)
    // P1 wins sudden death -> advances to Final!
    tr = recordTournamentGame(tr, mkRes('P1'))
    expect(getActiveMatch(tr)?.round).toBe(1)

    // Play Final (3 wins for P2) -> crowns Champion!
    tr = recordTournamentGame(tr, mkRes('P2'))
    tr = recordTournamentGame(tr, mkRes('P2'))
    tr = recordTournamentGame(tr, mkRes('P2'))
    expect(tr.champion).not.toBeNull()
    expect(getActiveMatch(tr)).toBeNull()
  })

  it('G14 Cyber Hoverboard: steers by leaning left/center/right, clears full-track hurdles by jumping, collects coins, and docks hearts on crash', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = depthRushGame.start({ variant: 'v3-hover', difficulty: 'standard', lowImpact: false, calibrations: cal }, 5)
    // Inject a coin in lane -1 for P1, and a low-barrier in lane 0 for P2 right at collision depth
    st.lanes.P1.entities = [{ id: 'c1', laneIdx: -1, kind: 'coin', z: 0.06, resolved: false }]
    st.lanes.P2.entities = [{ id: 'b1', laneIdx: 0, kind: 'low-barrier', z: 0.06, resolved: false }]
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const leanLeftX = cal.P1.neutralHipX - 0.07 * cal.P1.H
    const shY0 = cal.P1.neutralHipY - cal.P1.limbs.torso
    let t = 0
    for (let i = 0; i < 6; i++) {
      t += 16
      const fr = frameFromActions(
        t,
        { action: 'relaxed', override: { lShoulder: { x: leanLeftX - 40, y: shY0 }, rShoulder: { x: leanLeftX + 40, y: shY0 } } },
        { action: 'relaxed' },
        f1,
        f2,
      )
      st = depthRushGame.tick(st, { frames: [fr] }, t, 16).state
    }
    expect(st.lanes.P1.laneIdx).toBe(-1)
    expect(st.lanes.P1.coins).toBe(1)
    expect(st.lanes.P1.lives).toBe(DEPTH_RUSH_TUNING.lives)
    expect(st.lanes.P2.lives).toBe(DEPTH_RUSH_TUNING.lives - 1)

    // V3 Cyber Hoverboard: lean left -> -1, upright -> 0, lean right -> +1 (even if feet are slightly off-center)
    let stLean = depthRushGame.start({ variant: 'v3-hover', difficulty: 'standard', lowImpact: false, calibrations: cal }, 6)
    const fLean = new TrackFilter('P1')
    const fIdle = new TrackFilter('P2')
    const shY = cal.P1.neutralHipY - cal.P1.limbs.torso
    let tt = 0
    const runLean = (offsetH: number) => {
      const shX = cal.P1.neutralHipX + offsetH * cal.P1.H
      for (let i = 0; i < 10; i++) {
        tt += 16
        const fr = frameFromActions(
          tt,
          { action: 'relaxed', override: { lShoulder: { x: shX - 40, y: shY }, rShoulder: { x: shX + 40, y: shY } } },
          { action: 'relaxed' },
          fLean,
          fIdle,
        )
        stLean = depthRushGame.tick(stLean, { frames: [fr] }, tt, 16).state
      }
    }
    runLean(-0.07)
    expect(stLean.lanes.P1.laneIdx).toBe(-1)
    runLean(0)
    expect(stLean.lanes.P1.laneIdx).toBe(0)
    runLean(0.07)
    expect(stLean.lanes.P1.laneIdx).toBe(1)

    // Full-track wide-jump hurdle hits a grounded player in ANY lane and is cleared by jumping
    stLean.lanes.P1.entities = [{ id: 'wj1', laneIdx: 0, kind: 'wide-jump', z: 0.14, resolved: false }]
    stLean.lanes.P2.entities = [{ id: 'wj2', laneIdx: 0, kind: 'wide-jump', z: 0.14, resolved: false }]
    stLean.lanes.P1.lives = DEPTH_RUSH_TUNING.lives
    stLean.lanes.P2.lives = DEPTH_RUSH_TUNING.lives
    for (let i = 0; i < 12; i++) {
      tt += 16
      const fr = frameFromActions(tt, { action: 'jump' }, { action: 'relaxed' }, fLean, fIdle)
      stLean = depthRushGame.tick(stLean, { frames: [fr] }, tt, 16).state
    }
    expect(stLean.lanes.P1.lives).toBe(DEPTH_RUSH_TUNING.lives)
    expect(stLean.lanes.P2.lives).toBe(DEPTH_RUSH_TUNING.lives - 1)
  })

  it('G15 Fruit Slice: fast wrist swipe slices fruits into two halves and deducts points on bombs', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = fruitSliceGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 9)
    // Put a watermelon at center for P1 and a bomb at center for P2
    st.lanes.P1.items = [{ id: 'f1', kind: 'watermelon', u: 0, v: 0.72, vu: 0, vv: 0.1, rot: 0, vrot: 1, sliced: false }]
    st.lanes.P2.items = [{ id: 'b1', kind: 'bomb', u: 0, v: 0.72, vu: 0, vv: 0.1, rot: 0, vrot: 1, sliced: false }]
    st.lanes.P2.score = 50
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    const p1Y = fromLocal(cal.P1, 0, 0.72).y
    const p2Y = fromLocal(cal.P2, 0, 0.72).y
    // Swipe both players' right wrists across u = -0.25 -> +0.25
    let t = 0
    for (let i = 0; i < 8; i++) {
      t += 16
      const frac = -0.25 + (i / 7) * 0.5
      const fr = frameFromActions(
        t,
        { action: 'relaxed', override: { rWrist: { x: cal.P1.neutralHipX + frac * cal.P1.H, y: p1Y } } },
        { action: 'relaxed', override: { rWrist: { x: cal.P2.neutralHipX + frac * cal.P2.H, y: p2Y } } },
        f1,
        f2,
      )
      st = fruitSliceGame.tick(st, { frames: [fr] }, t, 16).state
    }
    expect(st.lanes.P1.fruitsSliced).toBe(1)
    expect(st.lanes.P1.score).toBe(10)
    expect(st.lanes.P1.halves.length).toBe(2)
    expect(st.lanes.P2.bombsHit).toBe(1)
    expect(st.lanes.P2.score).toBe(50 - FRUIT_TUNING.bombPenalty)
  })

  it('G16 Groove Goof: watch -> own-pace dance memory, Groove Bar grows on match & lowers on pause (score only, no KO), brand-new routine per round', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = goofyDanceGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 11)
    expect(st.phase).toBe('watch')
    expect(st.routine.length).toBe(3)
    const r1Ids = st.routine.map((m) => m.id)

    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    let t = 0
    // Advance past watch phase
    const watchMs = st.routine.length * GOOFY_DANCE_TUNING.moveShowMs.standard + 50
    while (t < watchMs) {
      t += 50
      st = goofyDanceGame.tick(st, { frames: [] }, t, 50).state
    }
    expect(st.phase).toBe('dance')

    // P1 nails move 0 -> Groove Bar grows & scores; P2 stays relaxed -> Groove Bar lowers (never KO)
    const targetDesc = st.routine[0].desc
    const startMeterP1 = st.lanes.P1.meter
    const startMeterP2 = st.lanes.P2.meter
    for (let i = 0; i < 25; i++) {
      t += 20
      const fr = frameFromActions(t, { action: 'relaxed', descriptor: targetDesc }, { action: 'relaxed' }, f1, f2)
      st = goofyDanceGame.tick(st, { frames: [fr] }, t, 20).state
    }
    expect(st.lanes.P1.movesNailed).toBe(1)
    expect(st.lanes.P1.score).toBeGreaterThan(0)
    expect(st.lanes.P1.meter).toBeGreaterThan(startMeterP1)
    expect(st.lanes.P2.meter).toBeLessThan(startMeterP2)
    expect(st.finished).toBe(false)

    // Complete remaining moves for both -> advances to Round 2 with a brand-new 4-move routine!
    for (let step = 0; step < 3; step++) {
      for (let i = 0; i < 25; i++) {
        t += 20
        const d1 = st.lanes.P1.stepIndex < st.routine.length ? st.routine[st.lanes.P1.stepIndex].desc : undefined
        const d2 = st.lanes.P2.stepIndex < st.routine.length ? st.routine[st.lanes.P2.stepIndex].desc : undefined
        const fr = frameFromActions(
          t,
          { action: 'relaxed', descriptor: d1 },
          { action: 'relaxed', descriptor: d2 },
          f1,
          f2,
        )
        st = goofyDanceGame.tick(st, { frames: [fr] }, t, 20).state
      }
    }
    // Wait out round-clear banner
    for (let i = 0; i < 40; i++) {
      t += 50
      st = goofyDanceGame.tick(st, { frames: [] }, t, 50).state
    }
    expect(st.round).toBe(2)
    expect(st.phase).toBe('watch')
    expect(st.routine.length).toBe(4)
    expect(st.routine.map((m) => m.signature)).not.toEqual(r1Ids)

    // Procedural freshness: different match seeds generate distinct goofy routines & respect Low Impact
    const stA = goofyDanceGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 101)
    const stB = goofyDanceGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 202)
    expect(stA.routine.map((m) => m.signature)).not.toEqual(stB.routine.map((m) => m.signature))
    const stLow = goofyDanceGame.start({ difficulty: 'standard', lowImpact: true, calibrations: cal }, 303)
    expect(stLow.routine.every((m) => !m.signature.endsWith(':squat'))).toBe(true)
  })

  it('G17 Freeze Statue: advances on Green Light motion, stays safe when frozen on Red, and knocks back on Red twitch', () => {
    const cal = { P1: makeTestCalibration('P1'), P2: makeTestCalibration('P2') }
    let st = freezeStatueGame.start({ difficulty: 'standard', lowImpact: false, calibrations: cal }, 42)
    expect(st.phase).toBe('green')
    const f1 = new TrackFilter('P1')
    const f2 = new TrackFilter('P2')
    let t = 0
    // Sprint both players during Green Light
    for (let i = 0; i < 40; i++) {
      t += 40
      const act = i % 2 === 0 ? 'overhead' : 'wide'
      const fr = frameFromActions(t, { action: act }, { action: act }, f1, f2)
      st = freezeStatueGame.tick(st, { frames: [fr] }, t, 40).state
    }
    expect(st.lanes.P1.progress).toBeGreaterThan(5)
    expect(st.lanes.P2.progress).toBeGreaterThan(5)

    // Enter Red Light cleanly (P1 freezes still during grace window, P2 keeps pumping -> P2 gets caught & pushed back!)
    st = { ...st, phase: 'red', phaseStartMs: t, phaseDurationMs: 4000 }
    const p1Before = st.lanes.P1.progress
    const p2Before = st.lanes.P2.progress
    for (let i = 0; i < 24; i++) {
      t += 40
      const p2Act = i % 2 === 0 ? 'overhead' : 'wide'
      const fr = frameFromActions(t, { action: 'relaxed' }, { action: p2Act }, f1, f2)
      st = freezeStatueGame.tick(st, { frames: [fr] }, t, 40).state
    }
    expect(st.lanes.P1.caughtCount).toBe(0)
    expect(st.lanes.P1.progress).toBe(p1Before)
    expect(st.lanes.P2.caughtCount).toBeGreaterThanOrEqual(1)
    expect(st.lanes.P2.progress).toBeLessThan(p2Before)
  })
})
