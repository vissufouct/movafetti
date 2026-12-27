import type { Lane, PlayerFrame } from './types'
import { LANES } from './types'

export const READY_TUNING = {
  holdMs: 800,
  latchMs: 5000,
  countdownMs: 3000,
}

export type ReadyLaneState = {
  raised: boolean
  progress: number
  latched: boolean
  latchRemainingMs: number
}

export type ReadyState = {
  lanes: Record<Lane, ReadyLaneState>
  countingDown: boolean
  countdownMs: number
  countdownDigit: 3 | 2 | 1 | null
  started: boolean
}

type LaneInternal = {
  holdMs: number
  latchedUntil: number
}

/**
 * Ready gesture & countdown (PRD §2.5):
 * Each player raises either wrist above shoulder level for 800 ms to light
 * their badge. Latches for 5 s. Both lit starts a 3-2-1 countdown. Start
 * button or Enter can trigger when both tracks are valid. Cancel countdown on
 * tracking loss.
 */
export class ReadinessController {
  private s: Record<Lane, LaneInternal> = {
    P1: { holdMs: 0, latchedUntil: -Infinity },
    P2: { holdMs: 0, latchedUntil: -Infinity },
  }
  private lastT: number | null = null
  private countdownEnd: number | null = null
  private started = false
  private manualTriggered = false

  constructor(private cfg = READY_TUNING) {}

  reset() {
    this.s = { P1: { holdMs: 0, latchedUntil: -Infinity }, P2: { holdMs: 0, latchedUntil: -Infinity } }
    this.lastT = null
    this.countdownEnd = null
    this.started = false
    this.manualTriggered = false
  }

  /** Trigger start via button or Enter when both tracks are valid. */
  triggerStart(bothValid: boolean, t: number): boolean {
    if (!bothValid || this.started) return false
    this.manualTriggered = true
    if (this.countdownEnd === null) this.countdownEnd = t + this.cfg.countdownMs
    return true
  }

  update(players: Record<Lane, PlayerFrame | null>, t: number, solo = false): ReadyState {
    const dt = this.lastT === null ? 0 : Math.min(100, Math.max(0, t - this.lastT))
    this.lastT = t

    const activeLanes: readonly Lane[] = solo ? ['P1'] : LANES
    const bothValid = activeLanes.every((l) => Boolean(players[l]?.valid))
    if (!bothValid) {
      this.countdownEnd = null
      this.manualTriggered = false
    }

    const lanes = {} as Record<Lane, ReadyLaneState>
    for (const lane of LANES) {
      if (solo && lane === 'P2') {
        lanes.P2 = { raised: false, progress: 1, latched: true, latchRemainingMs: 0 }
        continue
      }
      const st = this.s[lane]
      const f = players[lane]
      let raised = false
      if (f && f.valid) {
        const j = f.j
        const shY =
          j.lShoulder.ok && j.rShoulder.ok
            ? (j.lShoulder.y + j.rShoulder.y) / 2
            : j.lShoulder.ok
              ? j.lShoulder.y
              : j.rShoulder.ok
                ? j.rShoulder.y
                : null
        if (shY !== null) {
          raised = (j.lWrist.ok && j.lWrist.y < shY) || (j.rWrist.ok && j.rWrist.y < shY)
        }
      }
      if (raised) {
        st.holdMs = Math.min(this.cfg.holdMs, st.holdMs + dt)
        if (st.holdMs >= this.cfg.holdMs) st.latchedUntil = t + this.cfg.latchMs
      } else {
        st.holdMs = Math.max(0, st.holdMs - dt * 2)
      }
      const latched = t <= st.latchedUntil
      lanes[lane] = {
        raised,
        progress: latched ? 1 : st.holdMs / this.cfg.holdMs,
        latched,
        latchRemainingMs: latched ? Math.max(0, st.latchedUntil - t) : 0,
      }
    }

    const bothLatched = activeLanes.every((l) => lanes[l].latched)
    if (bothValid && (bothLatched || this.manualTriggered)) {
      if (this.countdownEnd === null) this.countdownEnd = t + this.cfg.countdownMs
    } else if (!this.manualTriggered) {
      this.countdownEnd = null
    }

    let countdownMs = 0
    let countdownDigit: 3 | 2 | 1 | null = null
    if (this.countdownEnd !== null) {
      countdownMs = Math.max(0, this.countdownEnd - t)
      if (countdownMs <= 0) {
        this.started = true
        countdownDigit = null
      } else {
        countdownDigit = (Math.min(3, Math.ceil(countdownMs / 1000)) as 3 | 2 | 1)
      }
    }

    return {
      lanes,
      countingDown: this.countdownEnd !== null && !this.started,
      countdownMs,
      countdownDigit,
      started: this.started,
    }
  }
}
