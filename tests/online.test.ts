import { describe, expect, it } from 'vitest'
import {
  decodeTrackPacket,
  deserializeCalibration,
  encodeTrackPacket,
  formatRoomCode,
  generateRoomCode,
  normalizeRoomCode,
  POSE_PACKET_BYTES,
  remapTrackToLane,
  resolveNickname,
  serializeCalibration,
} from '../src/online/codec'
import { JOINTS, type Track } from '../src/core/types'
import type { Calibration } from '../src/core/calibration'

describe('Online Mode codec & room helpers', () => {
  it('generates and validates 6-digit numeric-only room codes', () => {
    for (let i = 0; i < 20; i++) {
      const code = generateRoomCode()
      expect(code).toMatch(/^\d{6}$/)
      expect(Number(code)).toBeGreaterThanOrEqual(100000)
      expect(Number(code)).toBeLessThanOrEqual(999999)
    }
    expect(normalizeRoomCode('482 915')).toBe('482915')
    expect(normalizeRoomCode('482-915')).toBe('482915')
    expect(normalizeRoomCode('abc123456xyz')).toBe('123456')
    expect(normalizeRoomCode('12345')).toBeNull()
    expect(normalizeRoomCode('1234567')).toBeNull()
    expect(formatRoomCode('482915')).toBe('482 915')
  })

  it('auto-generates a nickname when blank and preserves custom nicknames', () => {
    const auto = resolveNickname('   ')
    expect(auto.length).toBeGreaterThanOrEqual(5)
    expect(resolveNickname('  Vali  ')).toBe('Vali')
    expect(resolveNickname('SuperLongPlayerNickname12345').length).toBeLessThanOrEqual(18)
  })

  it('round-trips a 13-joint Track in exactly 60 bytes (~1.5 KB/s at 25 Hz)', () => {
    const joints = {} as Track['joints']
    JOINTS.forEach((name, idx) => {
      joints[name] = {
        x: 100 + idx * 75,
        y: 80 + idx * 45,
        confidence: idx === 5 ? 0.1 : 0.95,
      }
    })
    const track: Track = { lane: 'P1', valid: true, joints }
    const buf = encodeTrackPacket(track, 1280, 720, 1234.5)
    expect(buf.byteLength).toBe(POSE_PACKET_BYTES)
    expect(POSE_PACKET_BYTES).toBe(60)

    const decoded = decodeTrackPacket(buf, 'P2', 1280, 720)
    expect(decoded).not.toBeNull()
    expect(decoded!.lane).toBe('P2')
    expect(decoded!.valid).toBe(true)
    for (let i = 0; i < JOINTS.length; i++) {
      const name = JOINTS[i]
      expect(decoded!.joints[name].x).toBeCloseTo(joints[name].x, 0)
      expect(decoded!.joints[name].y).toBeCloseTo(joints[name].y, 0)
      if (i === 5) expect(decoded!.joints[name].confidence).toBe(0)
      else expect(decoded!.joints[name].confidence).toBeGreaterThan(0.9)
    }
  })

  it('remaps a centered solo track cleanly into P1 or P2 lane', () => {
    const joints = {} as Track['joints']
    for (const name of JOINTS) joints[name] = { x: 640, y: 360, confidence: 0.95 }
    const solo: Track = { lane: 'P1', valid: true, joints }
    const p1 = remapTrackToLane(solo, 'P1', 1280)
    const p2 = remapTrackToLane(solo, 'P2', 1280)
    expect(p1.joints.nose.x).toBeCloseTo(320, 1)
    expect(p2.joints.nose.x).toBeCloseTo(960, 1)
  })

  it('serializes and deserializes Calibration across different resolutions', () => {
    const cal: Calibration = {
      lane: 'P1',
      frameW: 1280,
      frameH: 720,
      neutralHipX: 320,
      neutralHipY: 420,
      F: 640,
      H: 500,
      W: 160,
      hipWidth: 110,
      limbs: { upperArm: 90, forearm: 85, thigh: 120, shin: 115, torso: 150, neck: 40 },
      envelope: { uMin: -0.7, uMax: 0.7, vMin: 0.1, vMax: 1.2 },
      reduced: false,
      neutralDesc: { lUpperArm: 1.5, rUpperArm: 1.5 },
    }
    const wire = serializeCalibration(cal)
    const remote = deserializeCalibration(wire, 'P2', 640, 360)
    expect(remote.lane).toBe('P2')
    expect(remote.neutralHipX).toBeCloseTo(480, 1)
    expect(remote.H).toBeCloseTo(250, 1)
    expect(remote.F).toBeCloseTo(320, 1)
  })
})
