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
import type { VolleyState } from '../games/puppet-volley'
import { courtToDisplay } from '../games/puppet-volley'
import type { BrawlState } from '../games/avatar-brawl'
import type { LavaState } from '../games/lava-circle'
import type { PunchState } from '../games/punch-lines'
import type { BugState } from '../games/bug-smash'
import type { JuggleState } from '../games/sky-juggle'
import type { MemoryState } from '../games/pose-memory'
import type { DepthRushState } from '../games/depth-rush'
import type { FruitState } from '../games/fruit-slice'
import type { GoofyDanceState } from '../games/goofy-dance'
import type { FreezeStatueState } from '../games/freeze-statue'

export type SimCommand = {
  action: SyntheticAction
  descriptor?: Descriptor
  override?: Partial<Record<JointName, Vec & { confidence?: number }>>
}

/**
 * Smart per-game simulator bot that drives either P1 or P2 during a live match
 * so you can watch, stress-test, and refine every one of the 12 games hands-free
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

    case 'puppet-volley': {
      const st = state as VolleyState
      const balls = st.balls?.length ? st.balls : [st.ball]
      const incoming = balls
        .filter((b) => (lane === 'P1' ? b.x < 7.9 : b.x > 8.1) && b.y < 5.9)
        .sort((a, b) => a.y - b.y)[0]
      if (st.phase === 'rally' && incoming) {
        const pt = courtToDisplay(st.court, { x: incoming.x, y: incoming.y })
        const onRight = pt.x >= cal.neutralHipX
        // Choose natural body contact point based on ball height + rally variety:
        // low -> ankle kick, mid-low -> knee lob, mid/high -> left or right wrist drive/drop
        const mix = (st.currentRally + Math.floor(tSec * 2) + (lane === 'P1' ? 0 : 1)) % 3
        let joint: JointName
        if (incoming.y < 1.95 || (incoming.y < 2.6 && mix === 0)) {
          joint = onRight ? 'rAnkle' : 'lAnkle'
        } else if (incoming.y < 3.25 || (incoming.y < 4.0 && mix === 1)) {
          joint = onRight ? 'rKnee' : 'lKnee'
        } else {
          joint = onRight ? 'rWrist' : 'lWrist'
        }
        return { action: 'relaxed', override: { [joint]: pt } }
      }
      return { action: 'relaxed' }
    }

    case 'avatar-brawl': {
      const st = state as BrawlState
      const me = st.fighters[lane]
      const opp = st.fighters[lane === 'P1' ? 'P2' : 'P1']
      const gap = Math.abs(me.x - opp.x)
      // Varied non-repetitive fighting mix (steps, blocks, high/low punches, kicks, jumps)
      const beat = Math.floor(tSec * 2.1 + laneBias * 3)
      const pick = (beat * 7 + Math.floor(tSec * 0.7)) % 9
      if (gap > 2.8) return { action: me.x < opp.x ? 'step-right' : 'step-left' }
      if (opp.move === 'punch' || opp.move === 'kick' || opp.move === 'special') {
        if (pick < 4) return { action: 'sumo-brace' }
        if (pick === 4) return { action: 'jump' }
      }
      if (pick === 0 || pick === 5) return { action: 'punch-high' }
      if (pick === 1 || pick === 6) return { action: 'kick' }
      if (pick === 2) return { action: 'punch-low' }
      if (pick === 3) return { action: me.x < opp.x ? 'step-left' : 'step-right' }
      if (pick === 7) return { action: 'sumo-brace' }
      return { action: 'relaxed' }
    }

    case 'lava-circle': {
      const st = state as LavaState
      if (st.phase === 'warn' || st.phase === 'erupt') {
        const elapsed = st.timeMs - st.phaseStartMs + (st.phase === 'erupt' ? 850 : 0)
        const react = skill === 'good' ? (lane === 'P1' ? 320 : 440) : 720
        if (elapsed >= react) {
          const z = st.lanes[lane].circleZone
          if (z === 0) return { action: 'step-right' }
          if (z === 2) return { action: 'step-left' }
          const v = (st.round + (lane === 'P1' ? 0 : 1)) % 3
          return { action: v === 0 ? 'step-left' : v === 1 ? 'step-right' : 'jump' }
        }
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
        const joint: JointName =
          bug.v < 0.35
            ? bug.u >= 0
              ? 'rAnkle'
              : 'lAnkle'
            : bug.u >= 0
              ? 'rWrist'
              : 'lWrist'
        return { action: 'relaxed', override: { [joint]: pt } }
      }
      return { action: 'relaxed' }
    }

    case 'sky-juggle': {
      const st = state as JuggleState
      // Chase the lowest falling ball in my lane using varied joints (ankles/knees low, L/R wrists high)
      const lowest = [...st.lanes[lane].balls].sort((a, b) => a.v - b.v)[0]
      if (lowest && lowest.v < 0.85) {
        const pt = fromLocal(cal, lowest.u, lowest.v)
        const joint: JointName =
          lowest.v < 0.28
            ? lowest.u >= 0
              ? 'rAnkle'
              : 'lAnkle'
            : lowest.v < 0.45
              ? lowest.u >= 0
                ? 'rKnee'
                : 'lKnee'
              : lowest.u >= 0
                ? 'rWrist'
                : 'lWrist'
        return { action: 'relaxed', override: { [joint]: pt } }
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

    case 'cyber-hoverboard': {
      const st = state as DepthRushState
      const ls = st.lanes[lane]
      const reactZ = skill === 'good' ? 0.44 : 0.28
      const upcoming = ls.entities
        .filter((e) => !e.resolved && e.z > 0.02 && e.z <= reactZ)
        .sort((a, b) => a.z - b.z)
      const steerTo = (targetLane: -1 | 0 | 1): SimCommand => {
        // V1 & V3 steer by tilting torso (lean left = 108°, center = 90°, lean right = 72°)
        if (targetLane === 0) return { action: 'relaxed' }
        return {
          action: 'relaxed',
          descriptor: {
            torso: targetLane === -1 ? 108 : 72,
            lUpperArm: 225,
            lForearm: 245,
            rUpperArm: 315,
            rForearm: 295,
            lThigh: 266,
            lShin: 270,
            rThigh: 274,
            rShin: 270,
          },
        }
      }
      const wideJump = upcoming.find((e) => e.kind === 'wide-jump')
      if (wideJump) return { action: 'jump' }
      const hazardInMyLane = upcoming.find(
        (e) => e.laneIdx === ls.laneIdx && (e.kind === 'low-barrier' || e.kind === 'high-gate' || e.kind === 'full-pillar'),
      )
      if (hazardInMyLane) {
        if (hazardInMyLane.kind === 'low-barrier') return { action: 'jump' }
        if (hazardInMyLane.kind === 'high-gate') return { action: 'duck' }
        const blockedLanes = new Set(
          upcoming.filter((e) => e.kind === 'full-pillar' || e.kind === 'low-barrier' || e.kind === 'high-gate').map((e) => e.laneIdx),
        )
        if (!blockedLanes.has(0)) return steerTo(0)
        if (!blockedLanes.has(-1)) return steerTo(-1)
        if (!blockedLanes.has(1)) return steerTo(1)
        return steerTo(ls.laneIdx <= 0 ? 1 : -1)
      }
      const target = upcoming.find((e) => e.kind === 'ramp' || e.kind === 'boost' || e.kind === 'coin')
      if (target) return steerTo(target.laneIdx)
      return steerTo(0)
    }

    case 'fruit-slice': {
      const st = state as FruitState
      const fruits = st.lanes[lane].items.filter((it) => !it.sliced && it.kind !== 'bomb' && it.v > 0.15)
      if (fruits.length > 0) {
        // Pick highest/most reachable fruit and swipe across it with the nearest wrist
        const target = fruits.sort((a, b) => b.v - a.v)[0]
        const pt = fromLocal(cal, target.u, target.v)
        const swingOffset = Math.sin(tSec * 14) * 38
        const joint = target.u >= 0 ? 'rWrist' : 'lWrist'
        return { action: 'relaxed', override: { [joint]: { x: pt.x + swingOffset, y: pt.y } } }
      }
      return { action: 'relaxed' }
    }

    case 'goofy-dance': {
      const st = state as GoofyDanceState
      const ls = st.lanes[lane]
      if (st.phase === 'dance' && !ls.roundDone && ls.stepIndex < st.routine.length) {
        return { action: 'relaxed', descriptor: st.routine[ls.stepIndex].desc }
      }
      return { action: 'relaxed' }
    }

    case 'freeze-statue': {
      const st = state as FreezeStatueState
      if (st.phase === 'green') {
        return { action: Math.floor(tSec * 4) % 2 === 0 ? 'overhead' : 'wide' }
      }
      return { action: 'relaxed' }
    }
  }
}
