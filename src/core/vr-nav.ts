import type { FrameInput, Lane } from './types'

export type VrSwipeDir = 'next' | 'prev'

export type VrSwitchMode = 'idle' | 'engaged' | 'locked'

export type VrSwipeConfig = {
  /** Max elbow drop below shoulders (in shoulderWidths) to engage Switch Mode at chest level (smaller = higher). */
  engageMaxDrop: number
  /** Elbow drop below shoulders (in shoulderWidths) required to release/unlatch Switch Mode. */
  releaseDrop: number
  /** Brief confirmation time (ms) with elbow & wrist raised at chest level to engage Switch Mode. */
  engageHoldMs: number
  /** Continuous grace window (ms) before dropping out of Switch Mode (prevents ON/OFF flickering). */
  releaseGraceMs: number
  /** Horizontal deadzone (in shoulderWidths) before the card-slide animation starts. */
  deadzoneBody: number
  /** Horizontal hand travel (in shoulderWidths) beyond deadzone to complete the 100% switch animation. */
  slideTravelBody: number
}

export const DEFAULT_VR_SWIPE_CONFIG: VrSwipeConfig = {
  engageMaxDrop: 0.55,
  releaseDrop: 0.82,
  engageHoldMs: 90,
  releaseGraceMs: 220,
  deadzoneBody: 0.06,
  slideTravelBody: 0.34,
}

export type VrNavUpdate = {
  swipe: VrSwipeDir | null
  swipeLane: Lane | null
  /** Live card-slide progress (-1 = full drag left/next, 0 = centered, +1 = full drag right/prev). */
  slideProgress: number
  /** Alias for subtle directional UI bias (-1..+1). */
  hintX: number
  /** Current 2-stage clutch state: idle -> engaged (Switch Mode) -> locked (pull hand back or drop elbow). */
  mode: VrSwitchMode
  /** Non-null warning when the player lifts both elbows at once (Switch Mode disabled). */
  warning: 'both-elbows' | null
  /** Which hand (left or right) engaged Switch Mode, or null when idle. */
  clutchHand: 'left' | 'right' | null
  /** Active direction being scrubbed ('next' when sliding left, 'prev' when sliding right). */
  activeZone: VrSwipeDir | null
  /** 0..1 absolute completion progress of the current switch animation. */
  zoneProgress: number
  /** Display-frame Y coordinate of the chest-level engage threshold line (for silhouette feedback). */
  chestLineY: number | null
  /** Locked anchor point in display-frame px when engaged (for live Anchor -> Wrist drag vector). */
  anchor: { x: number; y: number } | null
  /** Current clutch hand point in display-frame px when engaged. */
  clutchPoint: { x: number; y: number } | null
  /** Live P1 elbow drop below shoulder in shoulderWidths (lower = higher up; ~1.05 relaxed, <=0.65 chest). */
  leftElbowDrop: number
  rightElbowDrop: number
  /** Which lane steers (always P1 for single-driver accuracy). */
  driverLane: Lane
}

/**
 * Single-driver 2-Stage Shoulder-Anchored Chest-Elbow Clutch + Live Card-Slide Navigator.
 *
 * Why shoulder-anchored (zero hipY dependency):
 * - Shoulders, elbows, and wrists stay visible even in tight rooms where hips clip.
 * - Standing relaxed: elbows hang ~1.05× shoulderW below shoulders AND wrists hang below elbows.
 * - Engaging Switch Mode requires BOTH elbow lifted to chest height (<= 0.65× shW below shoulders)
 *   AND wrist raised up near/above elbow height — mathematically impossible while standing still!
 * - A 220 ms release grace window prevents ON/OFF flickering from brief tracking dips.
 * - Dragging hand LEFT slides the card left to pull NEXT ▶ in; dragging RIGHT pulls ◀ PREV in.
 * - Reaching 100% completes the switch and LOCKS until the elbow drops below releaseDrop (0.88× shW).
 */
export class VrSwipeDetector {
  private cfg: VrSwipeConfig
  private mode: VrSwitchMode = 'idle'
  private clutchHand: 'left' | 'right' | null = null
  private engageCandHand: 'left' | 'right' | null = null
  private engageMs = 0
  private releaseMs = 0
  private anchorX = 0
  private anchorY = 0
  private peakX = 0
  private lastTickMs: number | null = null

  constructor(config?: Partial<VrSwipeConfig>) {
    this.cfg = { ...DEFAULT_VR_SWIPE_CONFIG, ...config }
  }

  getConfig(): VrSwipeConfig {
    return { ...this.cfg }
  }

  setConfig(patch: Partial<VrSwipeConfig>) {
    this.cfg = { ...this.cfg, ...patch }
  }

  reset() {
    this.mode = 'idle'
    this.clutchHand = null
    this.engageCandHand = null
    this.engageMs = 0
    this.releaseMs = 0
    this.anchorX = 0
    this.anchorY = 0
    this.peakX = 0
    this.lastTickMs = null
  }

  update(frame: FrameInput | null, nowMs: number, _solo: boolean): VrNavUpdate {
    const dtMs = this.lastTickMs !== null ? Math.max(0, Math.min(100, nowMs - this.lastTickMs)) : 0
    this.lastTickMs = nowMs

    const empty: VrNavUpdate = {
      swipe: null,
      swipeLane: null,
      slideProgress: 0,
      hintX: 0,
      mode: this.mode,
      warning: null,
      clutchHand: this.clutchHand,
      activeZone: null,
      zoneProgress: 0,
      chestLineY: null,
      anchor: this.mode === 'engaged' ? { x: this.anchorX, y: this.anchorY } : null,
      clutchPoint: null,
      leftElbowDrop: 1.2,
      rightElbowDrop: 1.2,
      driverLane: 'P1',
    }
    if (!frame || frame.frameW <= 0 || frame.frameH <= 0) return empty

    // Single-driver steering: always P1
    const pf = frame.players.P1
    if (!pf || !pf.valid) return empty

    const lSh = pf.display.lShoulder.ok ? pf.display.lShoulder : pf.j.lShoulder
    const rSh = pf.display.rShoulder.ok ? pf.display.rShoulder : pf.j.rShoulder
    const nose = pf.display.nose.ok ? pf.display.nose : pf.j.nose
    const lEl = pf.display.lElbow.ok ? pf.display.lElbow : pf.j.lElbow
    const rEl = pf.display.rElbow.ok ? pf.display.rElbow : pf.j.rElbow
    const lWr = pf.display.lWrist.ok ? pf.display.lWrist : pf.j.lWrist
    const rWr = pf.display.rWrist.ok ? pf.display.rWrist : pf.j.rWrist

    if (!lSh.ok || !rSh.ok) return empty

    const shY = (lSh.y + rSh.y) / 2
    const shoulderW = Math.max(24, Math.hypot(rSh.x - lSh.x, rSh.y - lSh.y))
    const noseY = nose.ok ? nose.y : shY - shoulderW * 0.55
    const chestLineY = shY + shoulderW * this.cfg.engageMaxDrop

    // Elbow drop below shoulders in shoulderWidths: ~1.05 when hanging down, <=0.65 when lifted to chest
    const leftElbowDrop = lEl.ok ? (lEl.y - shY) / shoulderW : 1.5
    const rightElbowDrop = rEl.ok ? (rEl.y - shY) / shoulderW : 1.5

    // Overhead check: wrist clearly above head -> player is doing "Raise Hand to Enter"
    const isOverhead = (wr: { y: number; ok: boolean }) => wr.ok && wr.y < noseY - shoulderW * 0.2

    // Forearm raised check: wrist must be near or above elbow height (impossible when arm hangs down!)
    const isForearmRaised = (el: { y: number; ok: boolean }, wr: { y: number; ok: boolean }) => {
      if (!el.ok) return false
      if (!wr.ok) return false
      return (wr.y - el.y) / shoulderW <= 0.22
    }

    const leftAtChest = lEl.ok && leftElbowDrop <= this.cfg.engageMaxDrop && isForearmRaised(lEl, lWr) && !isOverhead(lWr)
    const rightAtChest = rEl.ok && rightElbowDrop <= this.cfg.engageMaxDrop && isForearmRaised(rEl, rWr) && !isOverhead(rWr)

    // BOTH ELBOWS LIFTED -> immediately disable/stop Switch Mode and warn the player!
    if (leftAtChest && rightAtChest) {
      this.mode = 'idle'
      this.clutchHand = null
      this.engageCandHand = null
      this.engageMs = 0
      this.releaseMs = 0
      return {
        swipe: null,
        swipeLane: null,
        slideProgress: 0,
        hintX: 0,
        mode: 'idle',
        warning: 'both-elbows',
        clutchHand: null,
        activeZone: null,
        zoneProgress: 0,
        chestLineY,
        anchor: null,
        clutchPoint: null,
        leftElbowDrop,
        rightElbowDrop,
        driverLane: 'P1',
      }
    }

    // 1. LOCKED state: wait for EITHER:
    //    (a) elbow drops below releaseDrop -> exit Switch Mode back to 'idle'
    //    (b) elbow stays up & hand pulls back inward toward anchor -> re-arm 'engaged' immediately for continuous switching!
    if (this.mode === 'locked') {
      const isLeft = this.clutchHand === 'left'
      const drop = isLeft ? leftElbowDrop : rightElbowDrop
      const el = isLeft ? lEl : rEl
      const wr = isLeft ? lWr : rWr
      const armDropped = !el.ok || drop >= this.cfg.releaseDrop || (wr.ok && (wr.y - el.y) / shoulderW > 0.5)
      if (armDropped) {
        this.releaseMs += dtMs
        if (this.releaseMs >= 120) {
          this.mode = 'idle'
          this.clutchHand = null
          this.engageCandHand = null
          this.engageMs = 0
          this.releaseMs = 0
        }
      } else {
        this.releaseMs = 0
        if (wr.ok) {
          // Track furthest outward follow-through so pulling back slightly (~0.20× shW) immediately re-arms!
          if (isLeft) this.peakX = Math.min(this.peakX, wr.x)
          else this.peakX = Math.max(this.peakX, wr.x)
          const pullbackBody = (isLeft ? wr.x - this.peakX : this.peakX - wr.x) / shoulderW
          const dxBody = (wr.x - this.anchorX) / shoulderW
          const intendedMove = isLeft ? -dxBody : dxBody
          if (pullbackBody >= 0.2 || intendedMove <= this.cfg.deadzoneBody + 0.08) {
            this.mode = 'engaged'
            this.anchorX = wr.x
            this.anchorY = wr.y
          }
        }
      }
      return {
        swipe: null,
        swipeLane: null,
        slideProgress: 0,
        hintX: 0,
        mode: this.mode,
        warning: null,
        clutchHand: this.clutchHand,
        activeZone: null,
        zoneProgress: 0,
        chestLineY,
        anchor: this.mode === 'engaged' ? { x: this.anchorX, y: this.anchorY } : null,
        clutchPoint: this.mode === 'engaged' && wr.ok ? { x: wr.x, y: wr.y } : null,
        leftElbowDrop,
        rightElbowDrop,
        driverLane: 'P1',
      }
    }

    // 2. IDLE state: engage Switch Mode when exactly ONE elbow + wrist rises to chest level
    if (this.mode === 'idle') {
      const cand: 'left' | 'right' | null = leftAtChest ? 'left' : rightAtChest ? 'right' : null

      if (!cand) {
        this.engageCandHand = null
        this.engageMs = 0
        return {
          swipe: null,
          swipeLane: null,
          slideProgress: 0,
          hintX: 0,
          mode: 'idle',
          warning: null,
          clutchHand: null,
          activeZone: null,
          zoneProgress: 0,
          chestLineY,
          anchor: null,
          clutchPoint: null,
          leftElbowDrop,
          rightElbowDrop,
          driverLane: 'P1',
        }
      }

      if (this.engageCandHand === cand) {
        this.engageMs += dtMs
      } else {
        this.engageCandHand = cand
        this.engageMs = dtMs
      }

      if (this.engageMs >= Math.max(30, this.cfg.engageHoldMs)) {
        const wr = cand === 'left' ? lWr : rWr
        if (wr.ok) {
          this.mode = 'engaged'
          this.clutchHand = cand
          this.anchorX = wr.x
          this.anchorY = wr.y
          this.engageMs = 0
          this.releaseMs = 0
        }
      }

      return {
        swipe: null,
        swipeLane: null,
        slideProgress: 0,
        hintX: 0,
        mode: this.mode,
        warning: null,
        clutchHand: this.clutchHand,
        activeZone: null,
        zoneProgress: 0,
        chestLineY,
        anchor: this.mode === 'engaged' ? { x: this.anchorX, y: this.anchorY } : null,
        clutchPoint: this.mode === 'engaged' ? { x: this.anchorX, y: this.anchorY } : null,
        leftElbowDrop,
        rightElbowDrop,
        driverLane: 'P1',
      }
    }

    // 3. ENGAGED state (Switch Mode Active): track live horizontal hand sweep from anchorX
    const isLeft = this.clutchHand === 'left'
    const curDrop = isLeft ? leftElbowDrop : rightElbowDrop
    const curWr = isLeft ? lWr : rWr
    const curEl = isLeft ? lEl : rEl

    // Release grace window (220ms): brief 1-2 frame dips NEVER flicker Switch Mode off or reset anchorX!
    const armClearlyDown =
      (curEl.ok && curDrop >= this.cfg.releaseDrop) ||
      (curEl.ok && curWr.ok && (curWr.y - curEl.y) / shoulderW > 0.55)
    if (armClearlyDown) {
      this.releaseMs += dtMs
      if (this.releaseMs >= this.cfg.releaseGraceMs) {
        this.mode = 'idle'
        this.clutchHand = null
        this.engageCandHand = null
        this.engageMs = 0
        this.releaseMs = 0
        return {
          swipe: null,
          swipeLane: null,
          slideProgress: 0,
          hintX: 0,
          mode: 'idle',
          warning: null,
          clutchHand: null,
          activeZone: null,
          zoneProgress: 0,
          chestLineY,
          anchor: null,
          clutchPoint: null,
          leftElbowDrop,
          rightElbowDrop,
          driverLane: 'P1',
        }
      }
    } else {
      this.releaseMs = 0
    }

    // Strictly require the clutch wrist/hand to be visible to advance & complete the switch
    if (!curWr.ok) {
      return {
        swipe: null,
        swipeLane: null,
        slideProgress: 0,
        hintX: 0,
        mode: 'engaged',
        warning: null,
        clutchHand: this.clutchHand,
        activeZone: isLeft ? 'prev' : 'next',
        zoneProgress: 0,
        chestLineY,
        anchor: { x: this.anchorX, y: this.anchorY },
        clutchPoint: null,
        leftElbowDrop,
        rightElbowDrop,
        driverLane: 'P1',
      }
    }

    let dxBody = (curWr.x - this.anchorX) / shoulderW

    // If player raises hand high overhead without sliding sideways, exit Switch Mode so Enter works
    if (isOverhead(curWr) && Math.abs(dxBody) < this.cfg.deadzoneBody + this.cfg.slideTravelBody * 0.25) {
      this.mode = 'idle'
      this.clutchHand = null
      this.releaseMs = 0
      return {
        swipe: null,
        swipeLane: null,
        slideProgress: 0,
        hintX: 0,
        mode: 'idle',
        warning: null,
        clutchHand: null,
        activeZone: null,
        zoneProgress: 0,
        chestLineY,
        anchor: null,
        clutchPoint: null,
        leftElbowDrop,
        rightElbowDrop,
        driverLane: 'P1',
      }
    }

    // Strict arm-to-side locking (outward hand sweep ONLY; NEVER triggers the opposite side!):
    // - RIGHT elbow engaged -> ONLY controls NEXT ▶ (right hand sweeps OUTWARD to the right: dxBody > 0)
    // - LEFT elbow engaged  -> ONLY controls ◀ PREV (left hand sweeps OUTWARD to the left: dxBody < 0)
    const targetDir: VrSwipeDir = isLeft ? 'prev' : 'next'
    let intendedMove = isLeft ? -dxBody : dxBody
    // Ratchet anchor inward if the player pulls their hand back further before flicking outward,
    // so the outward flick immediately starts from 0% with zero dead travel!
    if (intendedMove < 0) {
      this.anchorX = curWr.x
      this.anchorY = curWr.y
      dxBody = 0
      intendedMove = 0
    }
    let zoneProgress = 0
    if (intendedMove > this.cfg.deadzoneBody) {
      zoneProgress = Math.max(0, Math.min(1, (intendedMove - this.cfg.deadzoneBody) / Math.max(0.2, this.cfg.slideTravelBody)))
    }
    const slideProgress = targetDir === 'next' ? zoneProgress : -zoneProgress
    const activeZone: VrSwipeDir | null = zoneProgress > 0.02 ? targetDir : null

    if (zoneProgress >= 1) {
      this.mode = 'locked'
      this.peakX = curWr.x
      this.releaseMs = 0
      return {
        swipe: targetDir,
        swipeLane: 'P1',
        slideProgress: targetDir === 'next' ? 1 : -1,
        hintX: targetDir === 'next' ? 1 : -1,
        mode: 'locked',
        warning: null,
        clutchHand: this.clutchHand,
        activeZone: targetDir,
        zoneProgress: 1,
        chestLineY,
        anchor: { x: this.anchorX, y: this.anchorY },
        clutchPoint: { x: curWr.x, y: curWr.y },
        leftElbowDrop,
        rightElbowDrop,
        driverLane: 'P1',
      }
    }

    return {
      swipe: null,
      swipeLane: null,
      slideProgress,
      hintX: slideProgress,
      mode: 'engaged',
      warning: null,
      clutchHand: this.clutchHand,
      activeZone,
      zoneProgress,
      chestLineY,
      anchor: { x: this.anchorX, y: this.anchorY },
      clutchPoint: { x: curWr.x, y: curWr.y },
      leftElbowDrop,
      rightElbowDrop,
      driverLane: 'P1',
    }
  }
}
