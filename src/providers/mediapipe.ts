import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import type { RawFrame, RawPose } from '../core/types'
import type { PoseModelVariant, ProviderMode } from '../core/settings'
import type { PoseProvider, ProviderKind, ProviderStatus } from './types'

export type MediaPipeConfig = {
  modelVariant: PoseModelVariant
  mode: ProviderMode
}

/**
 * Local MediaPipe Pose Landmarker provider (VIDEO mode, 2 poses).
 * Serves WASM from ./mediapipe/wasm and models from ./models/*.task — zero
 * remote fetches or CDN calls. Keeps at most one inference job in flight and
 * drops obsolete frames.
 *
 * Also supports `split-crop` mode (PRD §3.1) which runs two half-frame crops
 * and remaps crop coordinates back to full image coordinates before mirroring.
 */
export class MediaPipePoseProvider implements PoseProvider {
  readonly kind: ProviderKind
  readonly isTestMode = false

  private landmarker: PoseLandmarker | null = null
  private ready = false
  private busy = false
  private error: string | null = null
  private lastVideoTime = -1
  private lastTimestampMs = 0
  private inferenceMs = 0
  private sampleTimes: number[] = []
  private qualityTier: 0 | 1 | 2 | 3 = 0
  private cropCanvas: HTMLCanvasElement | null = null
  private cropCtx: CanvasRenderingContext2D | null = null
  private dynamicRoi: { x: number; y: number; w: number; h: number } | null = null
  private _lastWorldPoses: RawPose[] = []

  constructor(private readonly cfg: MediaPipeConfig) {
    this.kind = cfg.mode === 'split-crop' ? 'mediapipe-split' : 'mediapipe-full'
  }

  /** Optional normalized ROI in raw (unmirrored) video coordinates [0..1] for higher effective pixel detail. */
  setDynamicRoi(roi: { x: number; y: number; w: number; h: number } | null) {
    this.dynamicRoi = roi
  }

  /** Latest metric 3D worldLandmarks (in meters, hip-centered) from the same inference pass (zero extra cost). */
  get lastWorldPoses(): RawPose[] {
    return this._lastWorldPoses
  }

  async init(): Promise<void> {
    this.error = null
    this.ready = false
    try {
      const vision = await FilesetResolver.forVisionTasks('./mediapipe/wasm')
      const modelPath =
        this.cfg.modelVariant === 'lite'
          ? './models/pose_landmarker_lite.task'
          : './models/pose_landmarker_full.task'
      const numPoses = this.cfg.mode === 'split-crop' ? 1 : 2

      // Try GPU first, fall back to CPU cleanly if WebGL delegate fails.
      // 0.30 detection/presence lets BlazePose detect players even at 3.5-5 m far distance;
      // LaneTracker filters out any spurious low-joint phantom detections downstream.
      try {
        this.landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: modelPath, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numPoses,
          minPoseDetectionConfidence: 0.3,
          minPosePresenceConfidence: 0.3,
          minTrackingConfidence: 0.35,
          outputSegmentationMasks: false,
        })
      } catch {
        this.landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: modelPath, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numPoses,
          minPoseDetectionConfidence: 0.3,
          minPosePresenceConfidence: 0.3,
          minTrackingConfidence: 0.35,
          outputSegmentationMasks: false,
        })
      }

      if (typeof document !== 'undefined') {
        this.cropCanvas = document.createElement('canvas')
        this.cropCtx = this.cropCanvas.getContext('2d', { willReadFrequently: false })
      }
      this.ready = true
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Failed to load pose model'
      this.dispose()
      throw err
    }
  }

  setQualityTier(tier: 0 | 1 | 2 | 3) {
    this.qualityTier = tier
  }

  process(video: HTMLVideoElement | null, nowMs: number): RawFrame | null {
    if (!this.ready || !this.landmarker || !video || this.busy) return null
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return null
    if (video.currentTime === this.lastVideoTime) return null

    // Monotonic timestamp strictly increasing for MediaPipe VIDEO mode
    const ts = Math.max(Math.floor(nowMs), this.lastTimestampMs + 1)
    this.lastTimestampMs = ts
    this.lastVideoTime = video.currentTime

    this.busy = true
    const t0 = performance.now()
    try {
      const w = video.videoWidth
      const h = video.videoHeight
      let poses: RawPose[] = []

      if (this.cfg.mode === 'split-crop' && this.cropCanvas && this.cropCtx) {
        // Two half-frame crops remapped to full-image normalised coordinates before mirroring.
        const scale = this.qualityTier >= 3 ? 0.5 : 0.75
        const cw = Math.max(160, Math.round((w / 2) * scale))
        const ch = Math.max(120, Math.round(h * scale))
        if (this.cropCanvas.width !== cw || this.cropCanvas.height !== ch) {
          this.cropCanvas.width = cw
          this.cropCanvas.height = ch
        }
        // Left half of raw image (x in [0, 0.5]) -> becomes screen-right after mirror
        this.cropCtx.drawImage(video, 0, 0, w / 2, h, 0, 0, cw, ch)
        const rLeft = this.landmarker.detectForVideo(this.cropCanvas, ts)
        if (rLeft.landmarks[0]) {
          poses.push(rLeft.landmarks[0].map((lm) => ({ ...lm, x: lm.x * 0.5 })))
        }
        // Right half of raw image (x in [0.5, 1.0]) -> becomes screen-left after mirror
        this.cropCtx.drawImage(video, w / 2, 0, w / 2, h, 0, 0, cw, ch)
        const rRight = this.landmarker.detectForVideo(this.cropCanvas, ts + 1)
        this.lastTimestampMs = ts + 1
        if (rRight.landmarks[0]) {
          poses.push(rRight.landmarks[0].map((lm) => ({ ...lm, x: 0.5 + lm.x * 0.5 })))
        }
      } else if (this.dynamicRoi && this.cropCanvas && this.cropCtx) {
        // Dynamic Player ROI Crop: use FIXED 640x480 canvas dimensions so MediaPipe VIDEO
        // temporal tracker never resets due to frame-to-frame canvas resizing.
        const roi = this.dynamicRoi
        const sx = Math.max(0, Math.min(w - 64, Math.round(roi.x * w)))
        const sy = Math.max(0, Math.min(h - 64, Math.round(roi.y * h)))
        const sw = Math.max(64, Math.min(w - sx, Math.round(roi.w * w)))
        const sh = Math.max(64, Math.min(h - sy, Math.round(roi.h * h)))
        const cw = 640
        const ch = 480
        if (this.cropCanvas.width !== cw || this.cropCanvas.height !== ch) {
          this.cropCanvas.width = cw
          this.cropCanvas.height = ch
        }
        this.cropCtx.drawImage(video, sx, sy, sw, sh, 0, 0, cw, ch)
        const res = this.landmarker.detectForVideo(this.cropCanvas, ts)
        poses = res.landmarks.map((pose) =>
          pose.map((lm) => ({
            ...lm,
            x: (sx + lm.x * sw) / w,
            y: (sy + lm.y * sh) / h,
          })),
        )
        this._lastWorldPoses = res.worldLandmarks ?? []
      } else if (this.qualityTier >= 3 && this.cropCanvas && this.cropCtx) {
        // Downscaled full-frame inference input when sustained slowdown triggers tier 3
        const cw = Math.max(320, Math.round(w * 0.5))
        const ch = Math.max(180, Math.round(h * 0.5))
        if (this.cropCanvas.width !== cw || this.cropCanvas.height !== ch) {
          this.cropCanvas.width = cw
          this.cropCanvas.height = ch
        }
        this.cropCtx.drawImage(video, 0, 0, cw, ch)
        const res = this.landmarker.detectForVideo(this.cropCanvas, ts)
        poses = res.landmarks
        this._lastWorldPoses = res.worldLandmarks ?? []
      } else {
        // Pass native video frame directly to WebGL GPU delegate (preserves full far-range detail with zero 2D canvas copy)
        const res = this.landmarker.detectForVideo(video, ts)
        poses = res.landmarks
        this._lastWorldPoses = res.worldLandmarks ?? []
      }

      const dt = performance.now() - t0
      this.inferenceMs = this.inferenceMs === 0 ? dt : this.inferenceMs * 0.8 + dt * 0.2
      this.sampleTimes.push(nowMs)
      while (this.sampleTimes.length > 0 && nowMs - this.sampleTimes[0] > 1000) this.sampleTimes.shift()

      return { captureMs: nowMs, width: w, height: h, poses }
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Pose inference failed'
      return null
    } finally {
      this.busy = false
    }
  }

  status(): ProviderStatus {
    return {
      kind: this.kind,
      ready: this.ready,
      busy: this.busy,
      error: this.error,
      inferenceMs: this.inferenceMs,
      poseHz: this.sampleTimes.length,
      isTestMode: false,
    }
  }

  dispose() {
    this.ready = false
    this.busy = false
    try {
      this.landmarker?.close()
    } catch {
      // ignore
    }
    this.landmarker = null
    this.cropCanvas = null
    this.cropCtx = null
    this.sampleTimes = []
  }
}
