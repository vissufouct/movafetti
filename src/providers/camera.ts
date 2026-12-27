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

  async start(videoEl: HTMLVideoElement, deviceId?: string): Promise<void> {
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

    const videoConstraints: MediaTrackConstraints = {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }),
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false })
      this.stream = stream
      this.video = videoEl
      const track = stream.getVideoTracks()[0]
      this.activeDeviceId = track?.getSettings?.().deviceId ?? deviceId ?? null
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

  stop() {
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
