import type { JointName, Joint, RawPose } from './types'
import { JOINTS } from './types'

/**
 * MediaPipe Pose Landmarker indices. MediaPipe "left" is the person's left,
 * which appears on screen-left once the image is mirrored, so it maps to our
 * screen-side 'l' joints.
 */
export const MP_INDEX: Record<JointName, number> = {
  nose: 0,
  lShoulder: 11, rShoulder: 12,
  lElbow: 13, rElbow: 14,
  lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24,
  lKnee: 25, rKnee: 26,
  lAnkle: 27, rAnkle: 28,
}

export const MP_LANDMARK_COUNT = 33

export type DisplayPose = Record<JointName, Joint>

/**
 * The one and only conversion from model coordinates to mirrored display
 * space: x = (1 - inputX) * width, y = inputY * height.
 */
export function toDisplayPose(raw: RawPose, width: number, height: number): DisplayPose {
  const out = {} as DisplayPose
  for (const name of JOINTS) {
    const lm = raw[MP_INDEX[name]]
    if (!lm) {
      out[name] = { x: 0, y: 0, confidence: 0 }
      continue
    }
    const vis = lm.visibility ?? 1
    const pres = lm.presence ?? 1
    // MediaPipe's `presence` drops prematurely at far distances (3-5 m) even when `visibility`
    // and (x, y) coordinates are accurate; only reject if presence is near zero (< 0.15).
    out[name] = { x: (1 - lm.x) * width, y: lm.y * height, confidence: pres < 0.15 ? 0 : vis }
  }
  return out
}

/** Inverse of toDisplayPose, used only by the synthetic provider to emit raw frames. */
export function fromDisplayPose(
  pose: Record<JointName, { x: number; y: number; confidence?: number }>,
  width: number,
  height: number,
): RawPose {
  const raw: RawPose = Array.from({ length: MP_LANDMARK_COUNT }, () => ({ x: 0.5, y: 0.5, visibility: 0 }))
  for (const name of JOINTS) {
    const p = pose[name]
    raw[MP_INDEX[name]] = { x: 1 - p.x / width, y: p.y / height, visibility: p.confidence ?? 0.95 }
  }
  return raw
}
