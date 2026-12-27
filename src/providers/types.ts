import type { RawFrame } from '../core/types'

export type ProviderKind = 'mediapipe-full' | 'mediapipe-split' | 'synthetic'

export type ProviderStatus = {
  kind: ProviderKind
  ready: boolean
  busy: boolean
  error: string | null
  /** Average inference duration in ms. */
  inferenceMs: number
  /** Reliable pose update rate in Hz. */
  poseHz: number
  /** Whether this is the development-only synthetic provider. */
  isTestMode: boolean
}

export interface PoseProvider {
  readonly kind: ProviderKind
  readonly isTestMode: boolean
  init(): Promise<void>
  /** Poll or process a frame. Returns a new RawFrame or null if none ready / busy. */
  process(video: HTMLVideoElement | null, nowMs: number): RawFrame | null
  /** Optional quality reduction (0 = full, 1 = reduced particles, 2 = reduced render, 3 = reduced inference input). */
  setQualityTier?(tier: 0 | 1 | 2 | 3): void
  status(): ProviderStatus
  dispose(): void
}
