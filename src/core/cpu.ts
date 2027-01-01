import { Calibrator, type Calibration } from './calibration'
import { TrackFilter } from './filter'
import type { Difficulty, GameId, JointName, PlayerFrame, Vec } from './types'
import { buildSyntheticPose, SYNTH_H, SYNTH_W, type SyntheticAction } from '../providers/synthetic'
import type { BrawlState } from '../games/avatar-brawl'
import type { VolleyState } from '../games/puppet-volley'
import { courtToDisplay } from '../games/puppet-volley'
import type { LavaState } from '../games/lava-circle'
import type { GoofyDanceState } from '../games/goofy-dance'
import type { FreezeStatueState } from '../games/freeze-statue'

/**
 * Generates a calibrated virtual P2 sparring partner for 1-Player (Solo) mode
 * so every game — including Avatar Brawl, Puppet Volley, and Pose
 * Copycat — is genuinely playable by one person in front of the camera.
 */
export class SoloCpuPartner {
  private filter = new TrackFilter('P2')
  readonly calibration: Calibration

  constructor(frameW = SYNTH_W, frameH = SYNTH_H) {
    const cal = new Calibrator('P2')
    const f = new TrackFilter('P2')
    let t = 0
    const run = (action: SyntheticAction, n: number) => {
      for (let i = 0; i < n; i++, t += 33) {
        const pose = buildSyntheticPose('P2', { action, scale: 1, confidence: 0.95 })!
        cal.update(f.update({ lane: 'P2', valid: true, joints: pose }, t), t, frameW, frameH)
      }
    }
    run('relaxed', 55)
    run('wide', 40)
    run('overhead', 40)
    this.calibration = cal.result(frameW, frameH)!
  }

  reset() {
    this.filter.reset()
  }

  /** Produce a P2 PlayerFrame reacting to the current game state in 1-Player mode. */
  sample(gameId: GameId, state: unknown, t: number, difficulty: Difficulty): PlayerFrame {
    let action: SyntheticAction = 'relaxed'
    let override: Partial<Record<JointName, Vec & { confidence?: number }>> | undefined
    let descriptor = undefined

    const pace = difficulty === 'easy' ? 1.35 : difficulty === 'expert' ? 0.75 : 1.0
    const phase = (t / (1000 * pace)) % 6

    if (gameId === 'avatar-brawl' && state) {
      const st = state as BrawlState
      const f1 = st.fighters.P1
      const f2 = st.fighters.P2
      const gap = Math.abs(f2.x - f1.x)
      if (gap > 2.9) {
        // Step closer to P1
        action = f2.x > f1.x ? 'step-left' : 'step-right'
      } else if (f1.move === 'punch' || f1.move === 'kick' || f1.move === 'special') {
        // Sometimes block incoming strikes
        action = phase < 2.2 ? 'sumo-brace' : 'relaxed'
      } else if (phase < 1.0) {
        action = 'punch-high'
      } else if (phase >= 2.2 && phase < 3.0) {
        action = 'kick'
      } else if (phase >= 4.2 && phase < 5.0) {
        action = 'sumo-brace'
      } else {
        action = 'relaxed'
      }
    } else if (gameId === 'puppet-volley' && state) {
      const st = state as VolleyState
      const balls = st.balls?.length ? st.balls : [st.ball]
      const incoming = balls
        .filter((b) => b.x > 8.1 && b.y < 5.5)
        .sort((a, b) => a.y - b.y)[0]
      if (st.phase === 'rally' && incoming) {
        // Use varied body contact points (ankles low, knees mid, L/R wrists high) to rally it back!
        const target = courtToDisplay(st.court, { x: incoming.x, y: incoming.y })
        const missChance = difficulty === 'easy' ? 0.35 : difficulty === 'expert' ? 0.08 : 0.2
        if (((Math.floor(t / 1500) * 37) % 100) / 100 > missChance) {
          const onRight = target.x >= this.calibration.neutralHipX
          const joint =
            incoming.y < 1.95
              ? onRight
                ? 'rAnkle'
                : 'lAnkle'
              : incoming.y < 3.25
                ? onRight
                  ? 'rKnee'
                  : 'lKnee'
                : onRight
                  ? 'rWrist'
                  : 'lWrist'
          override = { [joint]: target }
        }
      }
    } else if (gameId === 'lava-circle' && state) {
      const st = state as LavaState
      if (st.phase === 'warn' || st.phase === 'erupt') {
        const elapsed = st.timeMs - st.phaseStartMs + (st.phase === 'erupt' ? 850 : 0)
        const cpuReactMs = difficulty === 'easy' ? 1150 : difficulty === 'expert' ? 520 : 800
        if (elapsed >= cpuReactMs) action = 'step-right'
      }
    } else if (gameId === 'jump-tug') {
      // CPU jumps periodically depending on difficulty
      const period = difficulty === 'easy' ? 950 : difficulty === 'expert' ? 420 : 620
      action = (t % period) < period * 0.45 ? 'jump' : 'relaxed'
    } else if (gameId === 'cyber-hoverboard') {
      const cyc = Math.floor(t / 1300) % 4
      action = cyc === 0 ? 'step-left' : cyc === 1 ? 'jump' : cyc === 2 ? 'step-right' : 'duck'
    } else if (gameId === 'fruit-slice') {
      action = Math.floor(t / 450) % 2 === 0 ? 'wide' : 'overhead'
    } else if (gameId === 'goofy-dance' && state) {
      const st = state as GoofyDanceState
      const ls = st.lanes.P2
      if (st.phase === 'dance' && !ls.roundDone && ls.stepIndex < st.routine.length) {
        const reactBeat = difficulty === 'easy' ? 1800 : difficulty === 'expert' ? 750 : 1200
        if ((t % reactBeat) < reactBeat * 0.72) {
          descriptor = st.routine[ls.stepIndex].desc
        }
      }
    } else if (gameId === 'freeze-statue' && state) {
      const st = state as FreezeStatueState
      if (st.phase === 'green') {
        const speed = difficulty === 'easy' ? 420 : difficulty === 'expert' ? 220 : 300
        action = Math.floor(t / speed) % 2 === 0 ? 'overhead' : 'wide'
      } else {
        action = 'relaxed'
      }
    }

    const pose = buildSyntheticPose('P2', { action, descriptor, override, scale: 1, confidence: 0.95 })!
    return this.filter.update({ lane: 'P2', valid: true, joints: pose }, t)
  }
}
