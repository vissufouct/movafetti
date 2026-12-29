import type { Calibration } from '../core/calibration'
import { toLocal } from '../core/calibration'
import { mid } from '../core/geometry'
import { makeRng, shuffle } from '../core/rng'
import type { Difficulty, FrameInput, Game, GameInput, JointName, Lane, PlayerFrame, Result } from '../core/types'
import { LANES } from '../core/types'

export const PUNCH_TUNING = {
  durationMs: 60_000,
  lives: 3,
  warnMs: { easy: 1050, standard: 750, expert: 520 } as Record<Difficulty, number>,
  extendMs: { easy: 320, standard: 240, expert: 180 } as Record<Difficulty, number>,
  holdMs: 360,
  retractMs: 220,
  gapMs: { easy: 850, standard: 600, expert: 420 } as Record<Difficulty, number>,
  lineHalfH: 0.065,
  bodyRadiusH: 0.035,
  tipRadiusH: 0.04,
  invulnMs: 900,
  /** Edge u-coordinate of a lane's playable space (in H units from neutralHipX). */
  edgeU: 0.55,
  /** Reach fraction of a mid punch toward the middle (1.12 = slightly past half of the player's arena). */
  dodgeReach: 1.12,
  crouchBeamV: 0.78,
  crouchHeadAllowance: 0.1,
  jumpSweepV: 0.08,
}

export type PunchSide = 'left' | 'right'
export type PunchKind = 'crouch' | 'dodge' | 'jump'

export type PunchLine = {
  id: string
  lane: Lane
  kind: PunchKind
  side: PunchSide
  /** Height in local v units (crouch = 0.78, dodge = 0.52..0.68, jump = 0.08). */
  v: number
  warnStartMs: number
  extendStartMs: number
  holdStartMs: number
  retractStartMs: number
  endMs: number
  /** Current stretched progress 0..1 (dodge stretches to middle u=0; crouch/jump sweep full lane). */
  stretch: number
  hitApplied: boolean
}

export type PunchConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type PunchEvent =
  | { type: 'warn'; lane: Lane; kind: PunchKind; side: PunchSide; v: number }
  | { type: 'punch'; lane: Lane; kind: PunchKind; side: PunchSide; v: number }
  | { type: 'hit'; lane: Lane; punchesTaken: number }
  | { type: 'dodge'; lane: Lane }
  | { type: 'finish'; result: Result }

export type PunchLaneState = {
  punchesTaken: number
  dodges: number
  invulnUntilMs: number
  lastHitMs: number
  lastHitV: number
  lastHitSide: PunchSide
  nextSpawnMs: number
  index: number
  bag: PunchKind[]
  active: PunchLine | null
}

export type PunchState = {
  config: PunchConfig
  seed: number
  rngState: number
  timeMs: number
  lanes: Record<Lane, PunchLaneState>
  finished: boolean
}

const CHECK_JOINTS: readonly JointName[] = ['nose', 'lShoulder', 'rShoulder', 'lHip', 'rHip', 'lKnee', 'rKnee']

function nextPunchBag(rng: ReturnType<typeof makeRng>, lowImpact: boolean): PunchKind[] {
  const kinds: PunchKind[] = lowImpact ? ['crouch', 'dodge', 'dodge'] : ['crouch', 'dodge', 'jump']
  return shuffle(kinds, rng)
}

/**
 * Evaluate whether the player is touched by the **actual fist tip** of the active punch:
 * - 'crouch' (high sweep): hits only when the tip passes horizontally over an uncrouched head
 * - 'jump' (low sweep): hits only when the tip passes horizontally over a grounded ankle
 * - 'dodge' (mid punch from left/right): tests joints + torso/leg segments against the tip radius only
 */
export function touchesPunchLine(
  line: PunchLine,
  pf: PlayerFrame | null,
  cal: Calibration,
): boolean | null {
  if (!pf || !pf.valid) return null
  if (line.stretch <= 0.05) return false

  const edge = PUNCH_TUNING.edgeU
  const tipReach = PUNCH_TUNING.tipRadiusH + PUNCH_TUNING.bodyRadiusH

  if (line.kind === 'crouch') {
    if (!pf.j.nose.ok) return null
    const nose = toLocal(cal, pf.j.nose)
    const tipU = line.side === 'left' ? -edge + 2 * edge * line.stretch : edge - 2 * edge * line.stretch
    return Math.abs(nose.u - tipU) <= tipReach && nose.v + PUNCH_TUNING.crouchHeadAllowance > PUNCH_TUNING.crouchBeamV
  }

  if (line.kind === 'jump') {
    if (!pf.j.lAnkle.ok || !pf.j.rAnkle.ok) return null
    const la = toLocal(cal, pf.j.lAnkle)
    const ra = toLocal(cal, pf.j.rAnkle)
    const tipU = line.side === 'left' ? -edge + 2 * edge * line.stretch : edge - 2 * edge * line.stretch
    const lHit = Math.abs(la.u - tipU) <= tipReach && la.v <= PUNCH_TUNING.jumpSweepV
    const rHit = Math.abs(ra.u - tipU) <= tipReach && ra.v <= PUNCH_TUNING.jumpSweepV
    return lHit || rHit
  }

  // 'dodge': only the actual fist tip (tipU ± tipRadiusH) counts — not the trailing beam
  const effStretch = line.stretch * PUNCH_TUNING.dodgeReach
  const tipU = line.side === 'left' ? -(1 - effStretch) * edge : (1 - effStretch) * edge
  const uMin = tipU - PUNCH_TUNING.tipRadiusH
  const uMax = tipU + PUNCH_TUNING.tipRadiusH
  const padX = PUNCH_TUNING.bodyRadiusH
  const padY = PUNCH_TUNING.lineHalfH

  const hitPt = (u: number, v: number) =>
    u >= uMin - padX && u <= uMax + padX && Math.abs(v - line.v) <= padY

  const hitSeg = (a: { u: number; v: number }, b: { u: number; v: number }) => {
    const loV = Math.min(a.v, b.v) - padY
    const hiV = Math.max(a.v, b.v) + padY
    if (line.v < loV || line.v > hiV) return false
    const dv = b.v - a.v
    const t = Math.abs(dv) < 1e-4 ? 0.5 : Math.max(0, Math.min(1, (line.v - a.v) / dv))
    const uAt = a.u + (b.u - a.u) * t
    return uAt >= uMin - padX && uAt <= uMax + padX
  }

  let sawAny = false
  const locs: Partial<Record<JointName, { u: number; v: number }>> = {}
  for (const jn of CHECK_JOINTS) {
    const pt = pf.j[jn]
    if (!pt.ok) continue
    sawAny = true
    const loc = toLocal(cal, pt)
    locs[jn] = loc
    if (hitPt(loc.u, loc.v)) return true
  }

  const segs: [JointName, JointName][] = [
    ['lHip', 'lShoulder'],
    ['rHip', 'rShoulder'],
    ['lHip', 'lKnee'],
    ['rHip', 'rKnee'],
  ]
  for (const [a, b] of segs) {
    if (locs[a] && locs[b] && hitSeg(locs[a]!, locs[b]!)) return true
  }
  return sawAny ? false : null
}

export function validatePunchPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  if (frame.j.lHip.ok && frame.j.rHip.ok) {
    const u = toLocal(cal, mid(frame.j.lHip, frame.j.rHip)).u
    if (Math.abs(u) >= 0.16) return true
  }
  if (frame.j.nose.ok && toLocal(cal, frame.j.nose).v <= 0.72) return true
  if (frame.j.lAnkle.ok && frame.j.rAnkle.ok) {
    if (toLocal(cal, frame.j.lAnkle).v > PUNCH_TUNING.jumpSweepV && toLocal(cal, frame.j.rAnkle).v > PUNCH_TUNING.jumpSweepV) return true
  }
  return false
}

export const punchLinesGame: Game<PunchState, GameInput, PunchConfig, PunchEvent> = {
  start(config, seed) {
    const rng = makeRng(seed)
    const mkLane = (delayMs: number): PunchLaneState => ({
      punchesTaken: 0,
      dodges: 0,
      invulnUntilMs: -Infinity,
      lastHitMs: -Infinity,
      lastHitV: 0.55,
      lastHitSide: 'left',
      nextSpawnMs: delayMs,
      index: 0,
      bag: nextPunchBag(rng, config.lowImpact),
      active: null,
    })
    return {
      config,
      seed,
      rngState: rng.state(),
      timeMs: 0,
      lanes: { P1: mkLane(450), P2: mkLane(850) },
      finished: false,
    }
  },

  tick(prev, input, timeMs, _dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const rng = makeRng(prev.rngState)
    const events: PunchEvent[] = []
    const diff = prev.config.difficulty
    const durationMs = prev.config.timeLimitMs ?? PUNCH_TUNING.durationMs
    const warnMs = PUNCH_TUNING.warnMs[diff]
    const extendMs = PUNCH_TUNING.extendMs[diff]
    const gapMs = PUNCH_TUNING.gapMs[diff]

    const lanes: Record<Lane, PunchLaneState> = {
      P1: { ...prev.lanes.P1, bag: [...prev.lanes.P1.bag] },
      P2: { ...prev.lanes.P2, bag: [...prev.lanes.P2.bag] },
    }
    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null

    for (const lane of LANES) {
      const ls = lanes[lane]

      if (!ls.active && timeMs >= ls.nextSpawnMs) {
        const totalMs = warnMs + extendMs + PUNCH_TUNING.holdMs + PUNCH_TUNING.retractMs
        if (timeMs + totalMs <= durationMs) {
          if (ls.bag.length === 0) ls.bag = nextPunchBag(rng, prev.config.lowImpact)
          const kind = ls.bag.shift()!
          const side: PunchSide = rng.next() < 0.5 ? 'left' : 'right'
          const v =
            kind === 'crouch'
              ? PUNCH_TUNING.crouchBeamV
              : kind === 'jump'
                ? PUNCH_TUNING.jumpSweepV
                : 0.48 + rng.next() * 0.22
          ls.index += 1
          const line: PunchLine = {
            id: `${lane}-punch-${ls.index}`,
            lane,
            kind,
            side,
            v,
            warnStartMs: timeMs,
            extendStartMs: timeMs + warnMs,
            holdStartMs: timeMs + warnMs + extendMs,
            retractStartMs: timeMs + warnMs + extendMs + PUNCH_TUNING.holdMs,
            endMs: timeMs + totalMs,
            stretch: 0,
            hitApplied: false,
          }
          ls.active = line
          events.push({ type: 'warn', lane, kind, side, v })
        }
      }

      if (ls.active) {
        const line = { ...ls.active }
        if (prev.timeMs < line.extendStartMs && timeMs >= line.extendStartMs) {
          events.push({ type: 'punch', lane, kind: line.kind, side: line.side, v: line.v })
        }

        if (timeMs < line.extendStartMs) {
          line.stretch = 0
        } else if (timeMs < line.holdStartMs) {
          line.stretch = Math.min(1, (timeMs - line.extendStartMs) / extendMs)
        } else if (timeMs < line.retractStartMs) {
          line.stretch = 1
        } else if (timeMs < line.endMs) {
          line.stretch = Math.max(0, 1 - (timeMs - line.retractStartMs) / PUNCH_TUNING.retractMs)
        } else {
          line.stretch = 0
        }

        const isRetracting = timeMs >= line.retractStartMs
        if (!line.hitApplied && !isRetracting && line.stretch > 0.2 && timeMs >= ls.invulnUntilMs) {
          const pf = latestFrame?.players[lane] ?? null
          const touched = touchesPunchLine(line, pf, prev.config.calibrations[lane])
          if (touched === true) {
            line.hitApplied = true
            ls.punchesTaken += 1
            ls.invulnUntilMs = timeMs + PUNCH_TUNING.invulnMs
            ls.lastHitMs = timeMs
            ls.lastHitV = line.v
            ls.lastHitSide = line.side
            events.push({ type: 'hit', lane, punchesTaken: ls.punchesTaken })
          }
        }

        if (timeMs >= line.endMs) {
          if (!line.hitApplied) {
            ls.dodges += 1
            events.push({ type: 'dodge', lane })
          }
          ls.active = null
          ls.nextSpawnMs = timeMs + gapMs
        } else {
          ls.active = line
        }
      }
    }

    const timeUp = timeMs >= durationMs

    let result: Result | undefined
    let finished = false
    if (timeUp) {
      finished = true
      let winner: Result['winner'] = 'draw'
      let reason = ''
      if (lanes.P1.punchesTaken < lanes.P2.punchesTaken) {
        winner = 'P1'
        reason = `P1 took fewer punches (${lanes.P1.punchesTaken} vs ${lanes.P2.punchesTaken}).`
      } else if (lanes.P2.punchesTaken < lanes.P1.punchesTaken) {
        winner = 'P2'
        reason = `P2 took fewer punches (${lanes.P2.punchesTaken} vs ${lanes.P1.punchesTaken}).`
      } else if (lanes.P1.dodges > lanes.P2.dodges) {
        winner = 'P1'
        reason = `Punches taken tied (${lanes.P1.punchesTaken}); P1 dodged more (${lanes.P1.dodges}–${lanes.P2.dodges}).`
      } else if (lanes.P2.dodges > lanes.P1.dodges) {
        winner = 'P2'
        reason = `Punches taken tied (${lanes.P1.punchesTaken}); P2 dodged more (${lanes.P2.dodges}–${lanes.P1.dodges}).`
      } else {
        winner = 'draw'
        reason = `Time up — tied at ${lanes.P1.punchesTaken} punches taken each.`
      }
      result = {
        winner,
        reason,
        scores: { P1: lanes.P1.punchesTaken, P2: lanes.P2.punchesTaken },
        stats: {
          P1: { punchesTaken: lanes.P1.punchesTaken, dodges: lanes.P1.dodges },
          P2: { punchesTaken: lanes.P2.punchesTaken, dodges: lanes.P2.dodges },
        },
      }
      events.push({ type: 'finish', result })
    }

    return { state: { ...prev, rngState: rng.state(), timeMs, lanes, finished }, events, result }
  },
}
