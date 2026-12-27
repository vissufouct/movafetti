import type { Calibration } from '../core/calibration'
import { clamp, dist, segmentCircleEntry } from '../core/geometry'
import type { Difficulty, FrameInput, Game, GameInput, JointName, Lane, PlayerFrame, Result, Vec } from '../core/types'
import { LANES, other } from '../core/types'

export const VOLLEY_TUNING = {
  courtW: 16,
  courtH: 9,
  netX: 8,
  netH: 3.2,
  ballRadius: 0.32,
  gravity: { easy: 12, standard: 15, expert: 18 } as Record<Difficulty, number>,
  radiusScale: { easy: 1.25, standard: 1.0, expert: 0.9 } as Record<Difficulty, number>,
  baseRadii: { head: 0.42, wrist: 0.35, knee: 0.38, ankle: 0.35 },
  physicsStepS: 1 / 120,
  feedWarnMs: 2000,
  pointFreezeMs: 1500,
  feedDropY: 7.5,
  lowImpactFeedDropY: 6.2,
  flightTimeS: 1.35,
  lateralAdjustMax: 1.2,
  upwardBoostMax: 1.5,
  maxJointSpeed: 12, // court units/s
  wallRestitution: 0.85,
  ceilingRestitution: 0.8,
  netRestitution: 0.55,
  netRestReplayMs: 1000,
  playerCooldownMs: 180,
  winScore: 5,
  durationMs: 60_000,
  /** Extra ball spawns every 10 s of match time (up to maxBalls) during rallies. */
  extraBallIntervalMs: 10_000,
  staggerDropMs: 2200,
  maxBalls: 4,
}

export type CourtTransform = {
  /** Display px of court origin (x=0, y=0 is bottom-left). */
  originX: number
  originY: number
  /** Uniform display px per court unit. */
  pxPerUnit: number
}

/**
 * Fit the largest 16×9 court inside the camera frame with its bottom edge at
 * the mean neutral ankle line F and its centre on the lane divider (PRD §4 G6).
 */
export function makeCourtTransform(calP1: Calibration, calP2: Calibration): CourtTransform {
  const frameW = calP1.frameW
  const meanF = (calP1.F + calP2.F) / 2
  const pxPerUnit = Math.min(frameW / VOLLEY_TUNING.courtW, meanF / VOLLEY_TUNING.courtH)
  const courtPxW = VOLLEY_TUNING.courtW * pxPerUnit
  return {
    originX: frameW / 2 - courtPxW / 2,
    originY: meanF,
    pxPerUnit,
  }
}

export const courtToDisplay = (ct: CourtTransform, p: Vec): Vec => ({
  x: ct.originX + p.x * ct.pxPerUnit,
  y: ct.originY - p.y * ct.pxPerUnit,
})

export const displayToCourt = (ct: CourtTransform, p: Vec): Vec => ({
  x: (p.x - ct.originX) / ct.pxPerUnit,
  y: (ct.originY - p.y) / ct.pxPerUnit,
})

export type VolleyConfig = {
  difficulty: Difficulty
  lowImpact: boolean
  calibrations: Record<Lane, Calibration>
  timeLimitMs?: number
}

export type VolleyBall = {
  x: number
  y: number
  vx: number
  vy: number
  lastHalf: Lane
}

export type VolleyEvent =
  | { type: 'feed'; receiver: Lane }
  | { type: 'hit'; lane: Lane; joint: JointName; x: number; y: number }
  | { type: 'net-replay' }
  | { type: 'point'; scorer: Lane; scores: Record<Lane, number> }
  | { type: 'finish'; result: Result }

export type VolleyPhase = 'feed-warn' | 'rally' | 'point-freeze'

export type VolleyState = {
  config: VolleyConfig
  court: CourtTransform
  neutralX: Record<Lane, number>
  gravity: number
  phase: VolleyPhase
  phaseStartMs: number
  timeMs: number
  receiver: Lane
  ball: VolleyBall
  /** All active balls in play (escalates from 1 up to 4 over match time). */
  balls: VolleyBall[]
  /** Next timestamp when an additional ball can drop in during a rally. */
  nextExtraBallMs: number
  lastExtraBallAtMs: number
  scores: Record<Lane, number>
  returns: Record<Lane, number>
  currentRally: number
  longestRally: number
  cooldownUntilMs: Record<Lane, number>
  lastHit: { lane: Lane; joint: JointName; atMs: number } | null
  lastScorer: Lane | null
  netRestMs: number
  /** Previous reliable joint positions in court coordinates for swept tests. */
  prevJoints: Record<Lane, Partial<Record<JointName, Vec>>>
  physAccumS: number
  finished: boolean
}

const CONTACT_JOINTS: readonly { name: JointName; kind: keyof typeof VOLLEY_TUNING.baseRadii }[] = [
  { name: 'lWrist', kind: 'wrist' },
  { name: 'rWrist', kind: 'wrist' },
  { name: 'lKnee', kind: 'knee' },
  { name: 'rKnee', kind: 'knee' },
  { name: 'lAnkle', kind: 'ankle' },
  { name: 'rAnkle', kind: 'ankle' },
]

export function contactRadius(kind: keyof typeof VOLLEY_TUNING.baseRadii, cfg: VolleyConfig): number {
  let r = VOLLEY_TUNING.baseRadii[kind] * VOLLEY_TUNING.radiusScale[cfg.difficulty]
  if (cfg.lowImpact && kind === 'wrist') r *= 1.25
  return r
}

/**
 * Compute return velocity with distinct trajectories per mapped contact joint
 * (wrists = fast angled drive, knees = high defensive lob, ankles = deep booming kick),
 * always clamped to the ceiling: sqrt(2 * g * max(0, 9 - r - y)).
 */
export function computeReturnVelocity(
  ballX: number,
  ballY: number,
  targetX: number,
  jointVx: number,
  jointVy: number,
  gravity: number,
  joint?: JointName,
): { vx: number; vy: number } {
  const toRight = targetX > ballX ? 1 : -1
  let T = VOLLEY_TUNING.flightTimeS
  let targetBias = 0
  let arcBoost = 0
  if (joint === 'lWrist' || joint === 'rWrist') {
    // Crisp, fast drive: left wrist drives deeper, right wrist hits a sharper cross/drop angle
    T = 1.22
    targetBias = joint === 'lWrist' ? 0.45 * toRight : -0.55 * toRight
  } else if (joint === 'lKnee' || joint === 'rKnee') {
    // High defensive lob into mid-court
    T = 1.62
    targetBias = -0.35 * toRight
    arcBoost = 1.15
  } else if (joint === 'lAnkle' || joint === 'rAnkle') {
    // Deep, sky-high kick toward the opponent's back corner
    T = 1.78
    targetBias = 1.25 * toRight
    arcBoost = 1.75
  }

  const clampedVx = clamp(jointVx, -VOLLEY_TUNING.maxJointSpeed, VOLLEY_TUNING.maxJointSpeed)
  const clampedVy = clamp(jointVy, -VOLLEY_TUNING.maxJointSpeed, VOLLEY_TUNING.maxJointSpeed)
  const latAdj = clamp((clampedVx / VOLLEY_TUNING.maxJointSpeed) * VOLLEY_TUNING.lateralAdjustMax, -VOLLEY_TUNING.lateralAdjustMax, VOLLEY_TUNING.lateralAdjustMax)
  const landX = clamp(targetX + targetBias + latAdj, 1.2, VOLLEY_TUNING.courtW - 1.2)
  const vx = (landX - ballX) / T
  const upBoost = clamp(Math.max(0, clampedVy) * 0.25, 0, VOLLEY_TUNING.upwardBoostMax) + arcBoost
  const rawVy = (1.8 - ballY + 0.5 * gravity * T * T) / T + upBoost
  const maxVy = Math.sqrt(2 * gravity * Math.max(0, VOLLEY_TUNING.courtH - VOLLEY_TUNING.ballRadius - ballY))
  return { vx, vy: Math.min(rawVy, maxVy) }
}

/** Step ball physics by one 1/120 s increment, resolving walls, ceiling and net. */
function stepBallPhysics(ball: VolleyBall, gravity: number, dtS: number): { hitFloor: boolean; touchingNet: boolean } {
  const r = VOLLEY_TUNING.ballRadius
  const prevX = ball.x
  ball.vy -= gravity * dtS
  ball.x += ball.vx * dtS
  ball.y += ball.vy * dtS

  if (ball.x < VOLLEY_TUNING.netX - 0.01) ball.lastHalf = 'P1'
  else if (ball.x > VOLLEY_TUNING.netX + 0.01) ball.lastHalf = 'P2'

  // Side walls (restitution 0.85)
  if (ball.x < r) {
    ball.x = r
    ball.vx = Math.abs(ball.vx) * VOLLEY_TUNING.wallRestitution
  } else if (ball.x > VOLLEY_TUNING.courtW - r) {
    ball.x = VOLLEY_TUNING.courtW - r
    ball.vx = -Math.abs(ball.vx) * VOLLEY_TUNING.wallRestitution
  }

  // Ceiling (restitution 0.8)
  if (ball.y > VOLLEY_TUNING.courtH - r) {
    ball.y = VOLLEY_TUNING.courtH - r
    ball.vy = -Math.abs(ball.vy) * VOLLEY_TUNING.ceilingRestitution
  }

  // Net collision (x = 8, y in [0, 3.2]) — never teleport through
  let touchingNet = false
  const nx = VOLLEY_TUNING.netX
  const nh = VOLLEY_TUNING.netH
  const crossedNet = (prevX < nx && ball.x >= nx - r) || (prevX > nx && ball.x <= nx + r)
  if (ball.y <= nh && (Math.abs(ball.x - nx) < r || crossedNet)) {
    touchingNet = true
    const side = prevX <= nx ? -1 : 1
    ball.x = nx + side * (r + 0.005)
    ball.vx = side * Math.abs(ball.vx) * VOLLEY_TUNING.netRestitution
  } else if (ball.y > nh) {
    // Top edge circle resolution by contact normal
    const dx = ball.x - nx
    const dy = ball.y - nh
    const d = Math.hypot(dx, dy)
    if (d < r && d > 1e-6) {
      touchingNet = true
      const nxn = dx / d
      const nyn = dy / d
      ball.x = nx + nxn * (r + 0.005)
      ball.y = nh + nyn * (r + 0.005)
      const vn = ball.vx * nxn + ball.vy * nyn
      if (vn < 0) {
        ball.vx -= (1 + VOLLEY_TUNING.netRestitution) * vn * nxn
        ball.vy -= (1 + VOLLEY_TUNING.netRestitution) * vn * nyn
      }
    }
  }

  if (ball.y <= r) {
    ball.y = r
    return { hitFloor: true, touchingNet }
  }
  return { hitFloor: false, touchingNet }
}

/** Dotted forecast using actual 1/120 s physics, ending at the next predicted collision. */
export function forecastBall(ball: VolleyBall, gravity: number, maxSteps = 90): Vec[] {
  const sim: VolleyBall = { ...ball }
  const pts: Vec[] = [{ x: sim.x, y: sim.y }]
  for (let i = 0; i < maxSteps; i++) {
    const prevVx = sim.vx
    const prevVy = sim.vy
    const res = stepBallPhysics(sim, gravity, VOLLEY_TUNING.physicsStepS)
    if (i % 4 === 0) pts.push({ x: sim.x, y: sim.y })
    if (res.hitFloor || res.touchingNet || Math.sign(sim.vx) !== Math.sign(prevVx) || (prevVy > 0 && sim.vy < 0 && sim.y >= VOLLEY_TUNING.courtH - VOLLEY_TUNING.ballRadius - 0.05)) {
      pts.push({ x: sim.x, y: sim.y })
      break
    }
  }
  return pts
}

export function validateVolleyPractice(frame: PlayerFrame | null, cal: Calibration): boolean {
  if (!frame || !frame.valid) return false
  const j = frame.j
  const shY = j.lShoulder.ok && j.rShoulder.ok ? (j.lShoulder.y + j.rShoulder.y) / 2 : cal.neutralHipY - cal.limbs.torso
  return (j.lWrist.ok && j.lWrist.y < shY) || (j.rWrist.ok && j.rWrist.y < shY)
}

function makeFeedBall(receiver: Lane, neutralX: Record<Lane, number>, lowImpact: boolean): VolleyBall {
  return {
    x: neutralX[receiver],
    y: lowImpact ? VOLLEY_TUNING.lowImpactFeedDropY : VOLLEY_TUNING.feedDropY,
    vx: 0,
    vy: 0,
    lastHalf: receiver,
  }
}

export const puppetVolleyGame: Game<VolleyState, GameInput, VolleyConfig, VolleyEvent> = {
  start(config, _seed) {
    const court = makeCourtTransform(config.calibrations.P1, config.calibrations.P2)
    const n1 = clamp(displayToCourt(court, { x: config.calibrations.P1.neutralHipX, y: config.calibrations.P1.F }).x, 1.5, 6.5)
    const n2 = clamp(displayToCourt(court, { x: config.calibrations.P2.neutralHipX, y: config.calibrations.P2.F }).x, 9.5, 14.5)
    const neutralX: Record<Lane, number> = { P1: n1, P2: n2 }
    const firstBall = makeFeedBall('P1', neutralX, config.lowImpact)
    return {
      config,
      court,
      neutralX,
      gravity: VOLLEY_TUNING.gravity[config.difficulty],
      phase: 'feed-warn',
      phaseStartMs: 0,
      timeMs: 0,
      receiver: 'P1',
      ball: firstBall,
      balls: [firstBall],
      nextExtraBallMs: VOLLEY_TUNING.extraBallIntervalMs,
      lastExtraBallAtMs: -Infinity,
      scores: { P1: 0, P2: 0 },
      returns: { P1: 0, P2: 0 },
      currentRally: 0,
      longestRally: 0,
      cooldownUntilMs: { P1: -Infinity, P2: -Infinity },
      lastHit: null,
      lastScorer: null,
      netRestMs: 0,
      prevJoints: { P1: {}, P2: {} },
      physAccumS: 0,
      finished: false,
    }
  },

  tick(prev, input, timeMs, dtMs) {
    if (prev.finished) return { state: prev, events: [] }
    const durationMs = prev.config.timeLimitMs ?? VOLLEY_TUNING.durationMs
    if (timeMs >= durationMs) {
      const winner: Result['winner'] =
        prev.scores.P1 > prev.scores.P2 ? 'P1' : prev.scores.P2 > prev.scores.P1 ? 'P2' : 'draw'
      const reason =
        winner === 'draw'
          ? `Time up — tied at ${prev.scores.P1}–${prev.scores.P2}.`
          : `Time up — ${winner} led ${prev.scores.P1}–${prev.scores.P2}.`
      const result: Result = {
        winner,
        reason,
        scores: { ...prev.scores },
        stats: {
          P1: { longestRally: prev.longestRally, returns: prev.returns.P1 },
          P2: { longestRally: prev.longestRally, returns: prev.returns.P2 },
        },
      }
      return { state: { ...prev, timeMs, finished: true }, events: [{ type: 'finish', result }], result }
    }
    const events: VolleyEvent[] = []
    const balls: VolleyBall[] =
      prev.balls && prev.balls.length > 1
        ? [{ ...prev.ball }, ...prev.balls.slice(1).map((b) => ({ ...b }))]
        : [{ ...prev.ball }]
    const scores = { ...prev.scores }
    const returns = { ...prev.returns }
    const cooldownUntilMs = { ...prev.cooldownUntilMs }
    const prevJoints: Record<Lane, Partial<Record<JointName, Vec>>> = {
      P1: { ...prev.prevJoints.P1 },
      P2: { ...prev.prevJoints.P2 },
    }
    let lastHit = prev.lastHit
    let lastScorer = prev.lastScorer
    let currentRally = prev.currentRally
    let longestRally = prev.longestRally
    let netRestMs = prev.netRestMs
    let nextExtraBallMs = prev.nextExtraBallMs
    let lastExtraBallAtMs = prev.lastExtraBallAtMs

    const latestFrame: FrameInput | null = input.frames.length > 0 ? input.frames[input.frames.length - 1] : null

    if (prev.phase === 'feed-warn') {
      if (timeMs - prev.phaseStartMs >= VOLLEY_TUNING.feedWarnMs) {
        events.push({ type: 'feed', receiver: prev.receiver })
        return {
          state: {
            ...prev,
            phase: 'rally',
            phaseStartMs: timeMs,
            timeMs,
            physAccumS: 0,
            nextExtraBallMs: Math.max(timeMs + VOLLEY_TUNING.staggerDropMs, prev.nextExtraBallMs),
          },
          events,
        }
      }
      return { state: { ...prev, timeMs }, events }
    }

    if (prev.phase === 'point-freeze') {
      if (timeMs - prev.phaseStartMs >= VOLLEY_TUNING.pointFreezeMs) {
        const nextBall = makeFeedBall(prev.receiver, prev.neutralX, prev.config.lowImpact)
        return {
          state: {
            ...prev,
            phase: 'feed-warn',
            phaseStartMs: timeMs,
            timeMs,
            ball: nextBall,
            balls: [nextBall],
            currentRally: 0,
            netRestMs: 0,
            physAccumS: 0,
            lastHit: null,
            prevJoints: { P1: {}, P2: {} },
          },
          events,
        }
      }
      return { state: { ...prev, timeMs }, events }
    }

    // Escalate number of active balls over match time (1 -> 2 -> 3 -> 4)
    const targetBalls = Math.min(
      VOLLEY_TUNING.maxBalls,
      1 + Math.floor(timeMs / VOLLEY_TUNING.extraBallIntervalMs),
    )
    if (balls.length < targetBalls && timeMs >= nextExtraBallMs) {
      const dropLane: Lane = balls.length % 2 === 1 ? other(prev.receiver) : prev.receiver
      const extra = makeFeedBall(dropLane, prev.neutralX, prev.config.lowImpact)
      // Slight horizontal offset so multiple balls don't overlap identically
      extra.x = clamp(extra.x + (balls.length % 2 === 0 ? -0.7 : 0.7), 1.5, VOLLEY_TUNING.courtW - 1.5)
      balls.push(extra)
      lastExtraBallAtMs = timeMs
      nextExtraBallMs = timeMs + VOLLEY_TUNING.staggerDropMs
      events.push({ type: 'feed', receiver: dropLane })
    }

    // Rally phase: fixed 1/120 s physics substeps + swept joint circle contacts for ALL active balls
    let physAccumS = prev.physAccumS + dtMs / 1000
    const stepS = VOLLEY_TUNING.physicsStepS
    const jointsToTest = prev.config.lowImpact
      ? CONTACT_JOINTS.filter((c) => c.kind === 'wrist')
      : CONTACT_JOINTS

    // Pre-extract current joint positions in court coordinates for this tick
    const curJoints: Record<Lane, Partial<Record<JointName, { p: Vec; v: Vec }>>> = { P1: {}, P2: {} }
    if (latestFrame) {
      for (const lane of LANES) {
        const pf = latestFrame.players[lane]
        if (!pf || !pf.valid) continue
        for (const cj of jointsToTest) {
          const j = pf.j[cj.name]
          if (!j.ok) continue
          const cp = displayToCourt(prev.court, j)
          const rawV = pf.vel[cj.name]
          const cv = rawV
            ? { x: rawV.x / prev.court.pxPerUnit, y: -rawV.y / prev.court.pxPerUnit }
            : { x: 0, y: 0 }
          curJoints[lane][cj.name] = { p: cp, v: cv }
        }
      }
    }

    while (physAccumS >= stepS) {
      physAccumS -= stepS
      let anyTouchingNet = false

      for (let bi = balls.length - 1; bi >= 0; bi--) {
        const ball = balls[bi]
        const prevBallX = ball.x
        const prevBallY = ball.y
        const stepRes = stepBallPhysics(ball, prev.gravity, stepS)

        // Check swept circle contacts for earliest valid contact in owner's lane
        let earliest: { t: number; lane: Lane; joint: JointName; v: Vec; p: Vec; r: number } | null = null
        for (const lane of LANES) {
          if (timeMs < cooldownUntilMs[lane]) continue
          const inOwnerHalf = lane === 'P1' ? ball.x < VOLLEY_TUNING.netX : ball.x > VOLLEY_TUNING.netX
          if (!inOwnerHalf) continue
          for (const cj of jointsToTest) {
            const cur = curJoints[lane][cj.name]
            if (!cur) continue
            // Restrict contact point to owner's lane
            if (lane === 'P1' && cur.p.x >= VOLLEY_TUNING.netX) continue
            if (lane === 'P2' && cur.p.x <= VOLLEY_TUNING.netX) continue
            const prevP = prevJoints[lane][cj.name] ?? cur.p
            const rSum = VOLLEY_TUNING.ballRadius + contactRadius(cj.kind, prev.config)
            const p0 = { x: prevBallX - prevP.x, y: prevBallY - prevP.y }
            const p1 = { x: ball.x - cur.p.x, y: ball.y - cur.p.y }
            const hitT = segmentCircleEntry(p0, p1, rSum)
            if (hitT !== null && (!earliest || hitT < earliest.t)) {
              earliest = { t: hitT, lane, joint: cj.name, v: cur.v, p: cur.p, r: rSum }
            }
          }
        }

        if (earliest) {
          const opp = other(earliest.lane)
          const ret = computeReturnVelocity(ball.x, ball.y, prev.neutralX[opp], earliest.v.x, earliest.v.y, prev.gravity, earliest.joint)
          ball.vx = ret.vx
          ball.vy = ret.vy
          const d = dist(ball, earliest.p)
          if (d < earliest.r && d > 1e-6) {
            ball.x = earliest.p.x + ((ball.x - earliest.p.x) / d) * (earliest.r + 0.02)
            ball.y = earliest.p.y + ((ball.y - earliest.p.y) / d) * (earliest.r + 0.02)
          }
          cooldownUntilMs[earliest.lane] = timeMs + VOLLEY_TUNING.playerCooldownMs
          returns[earliest.lane] += 1
          currentRally += 1
          longestRally = Math.max(longestRally, currentRally)
          lastHit = { lane: earliest.lane, joint: earliest.joint, atMs: timeMs }
          netRestMs = 0
          events.push({ type: 'hit', lane: earliest.lane, joint: earliest.joint, x: ball.x, y: ball.y })
          continue
        }

        if (stepRes.touchingNet) anyTouchingNet = true

        if (stepRes.hitFloor) {
          const landedHalf: Lane =
            ball.x < VOLLEY_TUNING.netX - 1e-4
              ? 'P1'
              : ball.x > VOLLEY_TUNING.netX + 1e-4
                ? 'P2'
                : ball.lastHalf
          const scorer = other(landedHalf)
          scores[scorer] += 1
          lastScorer = scorer
          events.push({ type: 'point', scorer, scores: { ...scores } })

          if (scores[scorer] >= VOLLEY_TUNING.winScore) {
            const result: Result = {
              winner: scorer,
              reason: `${scorer} reached ${VOLLEY_TUNING.winScore} points (${scores.P1}–${scores.P2}).`,
              scores: { ...scores },
              stats: {
                P1: { longestRally, returns: returns.P1 },
                P2: { longestRally, returns: returns.P2 },
              },
            }
            events.push({ type: 'finish', result })
            return {
              state: {
                ...prev,
                timeMs,
                ball: balls[0],
                balls,
                nextExtraBallMs,
                lastExtraBallAtMs,
                scores,
                returns,
                currentRally,
                longestRally,
                lastScorer: scorer,
                finished: true,
              },
              events,
              result,
            }
          }

          // Multi-ball rule: if other balls are still in the air, remove ONLY this
          // grounded ball and keep the rally going until the LAST ball hits the ground!
          if (balls.length > 1) {
            balls.splice(bi, 1)
            continue
          }

          return {
            state: {
              ...prev,
              phase: 'point-freeze',
              phaseStartMs: timeMs,
              timeMs,
              receiver: landedHalf,
              ball: balls[0],
              balls,
              nextExtraBallMs,
              lastExtraBallAtMs,
              scores,
              returns,
              currentRally,
              longestRally,
              cooldownUntilMs,
              lastHit,
              lastScorer: scorer,
              netRestMs: 0,
              physAccumS: 0,
            },
            events,
          }
        }
      }

      if (anyTouchingNet) {
        netRestMs += stepS * 1000
        if (netRestMs >= VOLLEY_TUNING.netRestReplayMs) {
          events.push({ type: 'net-replay' })
          const replayBall = makeFeedBall(prev.receiver, prev.neutralX, prev.config.lowImpact)
          return {
            state: {
              ...prev,
              phase: 'feed-warn',
              phaseStartMs: timeMs,
              timeMs,
              ball: replayBall,
              balls: [replayBall],
              netRestMs: 0,
              physAccumS: 0,
            },
            events,
          }
        }
      } else {
        netRestMs = 0
      }
    }

    // Store current joints for next tick's swept test
    for (const lane of LANES) {
      for (const cj of jointsToTest) {
        const c = curJoints[lane][cj.name]
        if (c) prevJoints[lane][cj.name] = c.p
      }
    }

    return {
      state: {
        ...prev,
        timeMs,
        ball: balls[0],
        balls,
        nextExtraBallMs,
        lastExtraBallAtMs,
        scores,
        returns,
        currentRally,
        longestRally,
        cooldownUntilMs,
        lastHit,
        lastScorer,
        netRestMs,
        prevJoints,
        physAccumS,
      },
      events,
    }
  },
}
