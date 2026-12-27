import type { Calibration } from '../core/calibration'
import type { RhythmMode } from '../core/session'
import type { Descriptor } from '../core/similarity'
import { JOINTS, type Difficulty, type GameId, type JointName, type Lane, type Result, type Track } from '../core/types'

/** 6-digit numeric-only room code (100000–999999). */
export function generateRoomCode(rand = Math.random): string {
  const n = 100000 + Math.floor(rand() * 900000)
  return String(n)
}

/** Strip non-digits and validate as a 6-digit numeric room code. */
export function normalizeRoomCode(raw: string): string | null {
  const digits = raw.replace(/\D/g, '')
  return digits.length === 6 ? digits : null
}

/** Format a 6-digit code nicely for display: "482 915". */
export function formatRoomCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code
}

const ADJECTIVES = [
  'Neon', 'Turbo', 'Cyber', 'Laser', 'Hyper', 'Sonic', 'Pixel', 'Cosmic', 'Flash', 'Nova', 'Pulse', 'Electro',
]
const NOUNS = [
  'Fox', 'Panda', 'Hawk', 'Tiger', 'Wolf', 'Ninja', 'Frog', 'Bear', 'Spark', 'Viper', 'Lynx', 'Comet',
]

export function generateNickname(rand = Math.random): string {
  const a = ADJECTIVES[Math.floor(rand() * ADJECTIVES.length)]
  const b = NOUNS[Math.floor(rand() * NOUNS.length)]
  const num = 10 + Math.floor(rand() * 89)
  return `${a}${b}${num}`
}

export function resolveNickname(raw: string | null | undefined, rand = Math.random): string {
  const cleaned = (raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 18)
  return cleaned.length > 0 ? cleaned : generateNickname(rand)
}

/**
 * Compact 60-byte binary pose frame codec (no video, movement joints only):
 *  - byte 0: packet type (0x01 = pose)
 *  - byte 1: flags (bit 0 = valid)
 *  - bytes 2..3: Uint16 visibility bitmask for the 13 JOINTS (confidence >= 0.5)
 *  - bytes 4..7: Float32 sender timestamp (ms)
 *  - bytes 8..59: 13 joints × (Uint16 x, Uint16 y) normalized to [-0.25, 1.25] of frame W×H
 * Total = 60 bytes/frame (~1.5 KB/s at 25 Hz).
 */
export const POSE_PACKET_BYTES = 8 + JOINTS.length * 4
const NORM_MIN = -0.25
const NORM_SPAN = 1.5

function quantize(norm: number): number {
  const t = Math.max(0, Math.min(1, (norm - NORM_MIN) / NORM_SPAN))
  return Math.round(t * 65535)
}

function dequantize(q: number): number {
  return NORM_MIN + (q / 65535) * NORM_SPAN
}

export function encodeTrackPacket(track: Track, frameW: number, frameH: number, timestampMs: number): ArrayBuffer {
  const buf = new ArrayBuffer(POSE_PACKET_BYTES)
  const view = new DataView(buf)
  view.setUint8(0, 0x01)
  view.setUint8(1, track.valid ? 1 : 0)

  let mask = 0
  for (let i = 0; i < JOINTS.length; i++) {
    const j = track.joints[JOINTS[i]]
    if (j.confidence >= 0.5) mask |= 1 << i
    const nx = frameW > 0 ? j.x / frameW : 0.5
    const ny = frameH > 0 ? j.y / frameH : 0.5
    view.setUint16(8 + i * 4, quantize(nx), true)
    view.setUint16(10 + i * 4, quantize(ny), true)
  }
  view.setUint16(2, mask, true)
  view.setFloat32(4, timestampMs, true)
  return buf
}

export function decodeTrackPacket(
  buf: ArrayBuffer | Uint8Array,
  lane: Lane,
  frameW: number,
  frameH: number,
): Track | null {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  if (bytes.byteLength < POSE_PACKET_BYTES) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint8(0) !== 0x01) return null

  const valid = (view.getUint8(1) & 1) !== 0
  const mask = view.getUint16(2, true)
  const joints = {} as Track['joints']
  for (let i = 0; i < JOINTS.length; i++) {
    const name: JointName = JOINTS[i]
    const ok = (mask & (1 << i)) !== 0
    const nx = dequantize(view.getUint16(8 + i * 4, true))
    const ny = dequantize(view.getUint16(10 + i * 4, true))
    joints[name] = {
      x: nx * frameW,
      y: ny * frameH,
      confidence: ok ? 0.95 : 0,
    }
  }
  return { lane, valid, joints }
}

/**
 * Shift a solo-camera track horizontally so it sits cleanly inside `targetLane`
 * (P1 = centered at 0.25 * frameW, P2 = centered at 0.75 * frameW).
 */
export function remapTrackToLane(track: Track, targetLane: Lane, frameW: number, srcAnchorX?: number): Track {
  const laneCenterX = frameW * (targetLane === 'P1' ? 0.25 : 0.75)
  const srcCenter = srcAnchorX ?? frameW * 0.5
  const dx = laneCenterX - srcCenter
  const joints = {} as Track['joints']
  for (const name of JOINTS) {
    const j = track.joints[name]
    joints[name] = { ...j, x: j.x + dx }
  }
  return { lane: targetLane, valid: track.valid, joints }
}

/** Resolution-independent calibration payload (~180 bytes JSON, sent once after calibrating). */
export type WireCalibration = {
  neutralHipYn: number
  Fn: number
  Hn: number
  Wn: number
  hipWidthN: number
  upperArmN: number
  forearmN: number
  thighN: number
  shinN: number
  torsoN: number
  neckN: number
  envelope: { uMin: number; uMax: number; vMin: number; vMax: number }
  reduced: boolean
  neutralDesc: Descriptor
}

export function serializeCalibration(cal: Calibration): WireCalibration {
  const h = cal.frameH || 720
  const w = cal.frameW || 1280
  return {
    neutralHipYn: cal.neutralHipY / h,
    Fn: cal.F / h,
    Hn: cal.H / h,
    Wn: cal.W / w,
    hipWidthN: cal.hipWidth / w,
    upperArmN: cal.limbs.upperArm / h,
    forearmN: cal.limbs.forearm / h,
    thighN: cal.limbs.thigh / h,
    shinN: cal.limbs.shin / h,
    torsoN: cal.limbs.torso / h,
    neckN: cal.limbs.neck / h,
    envelope: { ...cal.envelope },
    reduced: cal.reduced,
    neutralDesc: { ...cal.neutralDesc },
  }
}

export function deserializeCalibration(wc: WireCalibration, targetLane: Lane, frameW: number, frameH: number): Calibration {
  const h = frameH || 720
  const w = frameW || 1280
  return {
    lane: targetLane,
    frameW: w,
    frameH: h,
    neutralHipX: w * (targetLane === 'P1' ? 0.25 : 0.75),
    neutralHipY: wc.neutralHipYn * h,
    F: wc.Fn * h,
    H: wc.Hn * h,
    W: wc.Wn * w,
    hipWidth: wc.hipWidthN * w,
    limbs: {
      upperArm: wc.upperArmN * h,
      forearm: wc.forearmN * h,
      thigh: wc.thighN * h,
      shin: wc.shinN * h,
      torso: wc.torsoN * h,
      neck: wc.neckN * h,
    },
    envelope: { ...wc.envelope },
    reduced: wc.reduced,
    neutralDesc: { ...wc.neutralDesc },
  }
}

export type OnlineCircuitSync = {
  games: GameId[]
  index: number
  totalDurationMin: number
  perGameMs: number
  standings: Record<Lane, number>
}

/** Reliable control messages exchanged over the PeerJS DataChannel. */
export type OnlineControlMessage =
  | { type: 'hello'; nickname: string; role: 'host' | 'guest' }
  | { type: 'cal'; cal: WireCalibration }
  | { type: 'ready'; ready: boolean }
  | { type: 'mode-preview'; mode: 'quick' | 'circuit'; summary: string }
  | {
      type: 'start-match'
      gameId: GameId
      seed: number
      difficulty: Difficulty
      lowImpact: boolean
      rhythmMode: RhythmMode
      timeLimitMs?: number
      matchId: string
      circuit?: OnlineCircuitSync
    }
  | { type: 'pause'; paused: boolean }
  | { type: 'result'; result: Result; standings?: Record<Lane, number> }
  | { type: 'circuit-done'; standings: Record<Lane, number> }
  | { type: 'rematch' }
  | { type: 'back-to-lobby' }
  | { type: 'ping'; t: number }
  | { type: 'pong'; t: number }
