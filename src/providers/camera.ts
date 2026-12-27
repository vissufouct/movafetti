export type CameraErrorKind = 'insecure-origin' | 'permission-denied' | 'not-found' | 'busy' | 'unsupported' | 'unknown'

export type CameraError = {
  kind: CameraErrorKind
  message: string
  hint: string
}

export type CameraDevice = {
  deviceId: string
  label: string
}

export type ZoomCapabilities = {
  min: number
  max: number
  step: number
}

export function classifyCameraError(err: unknown): CameraError {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return {
      kind: 'insecure-origin',
      message: 'Camera requires a secure origin (HTTPS or localhost).',
      hint: 'Open this page on localhost or over HTTPS (see README for LAN HTTPS setup).',
    }
  }
  const name = (err as { name?: string })?.name ?? ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      kind: 'permission-denied',
      message: 'Camera permission was denied.',
      hint: 'Allow camera access in your browser site settings, then click Retry Camera.',
    }
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return {
      kind: 'not-found',
      message: 'No usable camera was found.',
      hint: 'Connect a webcam or select another camera, then click Retry Camera.',
    }
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      kind: 'busy',
      message: 'Camera is busy or used by another app.',
      hint: 'Close other apps using the camera and click Retry Camera.',
    }
  }
  return {
    kind: 'unknown',
    message: err instanceof Error ? err.message : 'Unable to start camera.',
    hint: 'Check your camera connection and browser permissions, then try again.',
  }
}

export class CameraManager {
  private stream: MediaStream | null = null
  private video: HTMLVideoElement | null = null
  private activeDeviceId: string | null = null
  private onEndedCb: (() => void) | null = null
  lastError: CameraError | null = null
  zoomCapabilities: ZoomCapabilities | null = null
  zoomValue: number | null = null

  get isActive(): boolean {
    return Boolean(this.stream && this.stream.getVideoTracks().some((t) => t.readyState === 'live'))
  }

  get videoElement(): HTMLVideoElement | null {
    return this.video
  }

  get deviceId(): string | null {
    return this.activeDeviceId
  }

  onStreamEnded(cb: (() => void) | null) {
    this.onEndedCb = cb
  }

  async listDevices(): Promise<CameraDevice[]> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return []
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      return all
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }))
    } catch {
      return []
    }
  }

  async start(videoEl: HTMLVideoElement, deviceId?: string, opts?: { tallFrame?: boolean }): Promise<void> {
    this.lastError = null
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      this.lastError = classifyCameraError(null)
      throw this.lastError
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.lastError = {
        kind: 'unsupported',
        message: 'This browser does not support camera capture.',
        hint: 'Use a modern desktop or mobile browser such as Chrome or Safari.',
      }
      throw this.lastError
    }

    // Stop any previous stream before opening a new one (guarantees single active stream).
    this.stop()

    const tall = Boolean(opts?.tallFrame)
    const videoConstraints: MediaTrackConstraints = {
      width: { ideal: tall ? 960 : 1280 },
      height: { ideal: 720 },
      ...(tall ? { aspectRatio: { ideal: 4 / 3 } } : {}),
      frameRate: { ideal: 30 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }),
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false })
      this.stream = stream
      this.video = videoEl
      const track = stream.getVideoTracks()[0]
      this.activeDeviceId = track?.getSettings?.().deviceId ?? deviceId ?? null
      this.readZoomCapabilities(track)
      if (track) {
        track.addEventListener('ended', () => {
          if (this.stream === stream) {
            this.onEndedCb?.()
          }
        })
      }
      videoEl.srcObject = stream
      videoEl.muted = true
      videoEl.playsInline = true
      await videoEl.play()
    } catch (err) {
      this.stop()
      this.lastError = classifyCameraError(err)
      throw this.lastError
    }
  }

  private readZoomCapabilities(track?: MediaStreamTrack) {
    this.zoomCapabilities = null
    this.zoomValue = null
    if (!track || typeof track.getCapabilities !== 'function') return
    try {
      const caps = track.getCapabilities() as MediaTrackCapabilities & {
        zoom?: { min?: number; max?: number; step?: number }
      }
      const z = caps.zoom
      if (z && typeof z.min === 'number' && typeof z.max === 'number' && z.max > z.min) {
        this.zoomCapabilities = {
          min: z.min,
          max: z.max,
          step: typeof z.step === 'number' && z.step > 0 ? z.step : 0.1,
        }
        const st = track.getSettings?.() as MediaTrackSettings & { zoom?: number }
        this.zoomValue = typeof st?.zoom === 'number' ? st.zoom : z.min
      }
    } catch {
      // Browser/device does not expose zoom capabilities
    }
  }

  /** Apply real hardware zoom on devices that expose MediaTrackCapabilities.zoom. */
  async setZoom(value: number): Promise<number | null> {
    const track = this.stream?.getVideoTracks()[0]
    if (!track || !this.zoomCapabilities) return null
    const clamped = Math.max(this.zoomCapabilities.min, Math.min(this.zoomCapabilities.max, value))
    try {
      await track.applyConstraints({
        advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
      })
      this.zoomValue = clamped
      return clamped
    } catch {
      return this.zoomValue
    }
  }

  stop() {
    this.zoomCapabilities = null
    this.zoomValue = null
    if (this.stream) {
      for (const t of this.stream.getTracks()) {
        try {
          t.stop()
        } catch {
          // ignore
        }
      }
      this.stream = null
    }
    if (this.video) {
      try {
        this.video.pause()
        this.video.srcObject = null
      } catch {
        // ignore
      }
      this.video = null
    }
  }
}
