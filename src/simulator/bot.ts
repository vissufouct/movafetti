import type { Calibration } from '../core/calibration'
import { fromLocal } from '../core/calibration'
import type { GameId, JointName, Lane, Vec } from '../core/types'
import type { Descriptor } from '../core/similarity'
import type { SyntheticAction } from '../providers/synthetic'
import type { PoseWallState } from '../games/pose-wall'
import { targetForLane } from '../games/pose-wall'
import type { LaserState } from '../games/laser-dodge'
import type { RhythmState } from '../games/rhythm-strike'
import { cueSideForLane, cueTargetPx } from '../games/rhythm-strike'
import type { CopycatState } from '../games/pose-copycat'
import { WALL_POSES } from '../games/pose-wall'
import type { VolleyState } from '../games/puppet-volley'
import { courtToDisplay } from '../games/puppet-volley'
import type { BrawlState } from '../games/avatar-brawl'
import type { LavaState } from '../games/lava-circle'
import type { PunchState } from '../games/punch-lines'
import type { BugState } from '../games/bug-smash'
import type { JuggleState } from '../games/sky-juggle'
import type { MemoryState } from '../games/pose-memory'

export type SimCommand = {
  action: SyntheticAction
  descriptor?: Descriptor
  override?: Partial<Record<JointName, Vec & { confidence?: number }>>
}

/**
 * Smart per-game simulator bot that drives either P1 or P2 during a live match
 * so you can watch, stress-test, and refine every one of the 13 games hands-free
 * without standing in front of a camera.
 */
export function computeSimCommand(
  gameId: GameId,
  lane: Lane,
  state: unknown,
  cal: Calibration | undefined,
  nowMs: number,
  skill: 'good' | 'casual' = 'good',
): SimCommand {
  if (!state || !cal) return { action: 'relaxed' }
  const tSec = nowMs / 1000
  const laneBias = lane === 'P1' ? 0 : 1.7

  switch (gameId) {
    case 'pose-wall': {
      const st = state as PoseWallState
      if (st.phase === 'approach') {
        const target = targetForLane(st, lane).desc
        if (skill === 'casual' && st.wallIndex % 3 === 2) return { action: 'relaxed' }
        return { action: 'relaxed', descriptor: target }
      }
      return { action: 'relaxed' }
    }

    case 'laser-dodge': {
      const st = state as LaserState
      const ls = st.lanes[lane]
      if (ls.orb && !ls.orb.consumed && !ls.activeCue) {
        const pos = fromLocal(cal, ls.orb.u, ls.orb.v)
        return { action: 'relaxed', override: { [lane === 'P1' ? 'rWrist' : 'lWrist']: pos } }
      }
      if (ls.activeCue) {
        const cue = ls.activeCue
        if (st.timeMs >= cue.warnStartMs + 350 && st.timeMs <= cue.activeEndMs + 80) {
          if (cue.kind === 'duck') return { action: 'duck' }
          if (cue.kind === 'jump') return { action: 'jump' }
          return { action: cue.safeSide === 'left' ? 'step-left' : 'step-right' }
        }
      }
      return { action: 'relaxed' }
    }

    case 'rhythm-strike': {
      const st = state as RhythmState
      const ls = st.lanes[lane]
      for (const cue of st.chart) {
        if (ls.settled[cue.id]) continue
        const dt = cue.beatMs - st.timeMs
        if (dt <= 95 && dt >= -40) {
          if (cue.kind === 'duck') return { action: 'duck' }
          if (cue.kind === 'clap') return { action: 'clap' }
          if (cue.kind === 'low-touch') {
            const p = fromLocal(cal, 0, 0.35)
            return { action: 'relaxed', override: { lWrist: p, rWrist: p } }
          }
          const side = cueSideForLane(cue, lane)
          const pt = cueTargetPx(cue, lane, cal)
          const joint: JointName =
            cue.kind === 'punch' ? (side === 'l' ? 'lWrist' : 'rWrist') : (side === 'l' ? 'lAnkle' : 'rAnkle')
          return { action: 'relaxed', override: { [joint]: pt } }
        }
      }
      return { action: 'relaxed' }
    }

    case 'pose-copycat': {
      const st = state as CopycatState
      if (st.phase === 'leader-hold' && st.leader === lane) {
        return { action: 'relaxed', descriptor: WALL_POSES[(st.turn + 1) % WALL_POSES.length].desc }
      }
      if (st.phase === 'follower-copy' && st.follower === lane && st.lockedTarget) {
        return { action: 'relaxed', descriptor: st.lockedTarget }
      }
      return { action: 'relaxed' }
    }

    case 'puppet-volley': {
      const st = state as VolleyState
      const onMySide = lane === 'P1' ? st.ball.x < 7.9 : st.ball.x > 8.1
      if (st.phase === 'rally' && onMySide && st.ball.y < 5.6) {
        const pt = courtToDisplay(st.court, { x: st.ball.x, y: st.ball.y })
        const w: JointName = lane === 'P1' ? 'rWrist' : 'lWrist'
        return { action: 'relaxed', override: { [w]: pt } }
      }
      return { action: 'relaxed' }
    }

    case 'avatar-brawl': {
      const st = state as BrawlState
      const me = st.fighters[lane]
      const opp = st.fighters[lane === 'P1' ? 'P2' : 'P1']
      const gap = Math.abs(me.x - opp.x)
      const cyc = (tSec + laneBias) % 3.2
      if (gap > 2.8) return { action: me.x < opp.x ? 'step-right' : 'step-left' }
      if (opp.move === 'punch' || opp.move === 'kick' || opp.move === 'special') {
        if (cyc < 1.4) return { action: 'sumo-brace' }
      }
      if (cyc < 0.6) return { action: 'punch-high' }
      if (cyc >= 1.4 && cyc < 2.0) return { action: 'kick' }
      return { action: 'relaxed' }
    }

    case 'lava-circle': {
      const st = state as LavaState
      if (st.phase === 'warn' || st.phase === 'erupt') {
        const elapsed = st.timeMs - st.phaseStartMs + (st.phase === 'erupt' ? 850 : 0)
        const react = skill === 'good' ? (lane === 'P1' ? 360 : 480) : 780
        if (elapsed >= react) return { action: lane === 'P1' ? 'step-left' : 'step-right' }
      }
      return { action: 'relaxed' }
    }

    case 'punch-lines': {
      const st = state as PunchState
      const line = st.lanes[lane].active
      if (line && st.timeMs >= line.warnStartMs + 260) {
        if (line.kind === 'crouch') return { action: 'duck' }
        if (line.kind === 'jump') return { action: 'jump' }
        return { action: line.side === 'left' ? 'step-right' : 'step-left' }
      }
      return { action: 'relaxed' }
    }

    case 'bug-smash': {
      const st = state as BugState
      const bug = st.lanes[lane].critters.find((c) => c.alive && c.kind !== 'butterfly')
      if (bug) {
        const pt = fromLocal(cal, bug.u, bug.v)
        const w: JointName = bug.u >= 0 ? 'rWrist' : 'lWrist'
        return { action: 'relaxed', override: { [w]: pt } }
      }
      return { action: 'relaxed' }
    }

    case 'sky-juggle': {
      const st = state as JuggleState
      // Chase the lowest falling ball in my lane
      const lowest = [...st.lanes[lane].balls].sort((a, b) => a.v - b.v)[0]
      if (lowest && lowest.v < 0.85) {
        const pt = fromLocal(cal, lowest.u, lowest.v)
        const w: JointName = lowest.u >= 0 ? 'rWrist' : 'lWrist'
        return { action: 'relaxed', override: { [w]: pt } }
      }
      return { action: 'relaxed' }
    }

    case 'pose-memory': {
      const st = state as MemoryState
      if (st.phase === 'recall') {
        const ls = st.lanes[lane]
        const nextIdx = ls.matched.findIndex((m) => !m)
        if (nextIdx !== -1 && st.card[nextIdx]) {
          return { action: 'relaxed', descriptor: st.card[nextIdx].desc }
        }
      }
      return { action: 'relaxed' }
    }

    case 'jump-tug': {
      const period = skill === 'good' ? (lane === 'P1' ? 0.38 : 0.44) : 0.65
      return { action: (tSec + laneBias) % period < period * 0.45 ? 'jump' : 'relaxed' }
    }
  }
}
