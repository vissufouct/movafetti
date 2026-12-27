import Peer, { type DataConnection } from 'peerjs'
import { generateRoomCode, normalizeRoomCode, POSE_PACKET_BYTES, type OnlineControlMessage } from './codec'

export type OnlineRole = 'host' | 'guest'
export type OnlineConnectionState = 'idle' | 'creating' | 'waiting' | 'joining' | 'connected' | 'error'

export type OnlineMetrics = {
  rttMs: number | null
  kbPerSec: number
}

export type OnlinePeerCallbacks = {
  onStateChange: (state: OnlineConnectionState, message?: string) => void
  onControl: (msg: OnlineControlMessage) => void
  onPosePacket: (bytes: Uint8Array) => void
  onMetrics: (metrics: OnlineMetrics) => void
}

const PEER_PREFIX = 'mp-room-'
const POSE_MIN_INTERVAL_MS = 40 // 25 Hz (~1.5 KB/s)

/**
 * Zero-setup PeerJS P2P WebRTC DataChannel transport for Motion Party Online.
 * Connects ONLY when the user creates or joins an online room (zero network
 * traffic during offline/local play). Pose-only — no video or audio tracks.
 */
export class OnlinePeerSession {
  role: OnlineRole = 'host'
  roomCode = ''
  state: OnlineConnectionState = 'idle'
  errorMessage: string | null = null
  rttMs: number | null = null
  kbPerSec = 0

  private peer: Peer | null = null
  private conn: DataConnection | null = null
  private lastPoseSentMs = 0
  private bytesInWindow = 0
  private metricsTimer: number | null = null
  private pingTimer: number | null = null
  private disposed = false

  constructor(private readonly cb: OnlinePeerCallbacks) {}

  private setState(next: OnlineConnectionState, msg?: string) {
    this.state = next
    this.errorMessage = next === 'error' ? (msg ?? 'Connection error') : null
    this.cb.onStateChange(next, msg)
  }

  /** Host: create a new 6-digit numeric room and wait for a guest. */
  createRoom(preferredCode?: string): string {
    this.close()
    this.disposed = false
    this.role = 'host'
    this.roomCode = normalizeRoomCode(preferredCode ?? '') ?? generateRoomCode()
    this.setState('creating', 'Creating room…')

    const peerId = `${PEER_PREFIX}${this.roomCode}`
    const peer = new Peer(peerId, { debug: 0 })
    this.peer = peer

    peer.on('open', () => {
      if (this.disposed) return
      this.setState('waiting', `Room ${this.roomCode} ready — waiting for Player 2`)
    })

    peer.on('connection', (conn) => {
      if (this.disposed) {
        conn.close()
        return
      }
      if (this.conn && this.conn.open) {
        // Room already full (1v1)
        conn.on('open', () => conn.close())
        return
      }
      this.attachConnection(conn)
    })

    peer.on('error', (err: { type?: string; message?: string }) => {
      if (this.disposed) return
      if (err.type === 'unavailable-id') {
        // Extremely rare 6-digit collision — regenerate once
        this.createRoom(generateRoomCode())
        return
      }
      this.setState('error', this.friendlyError(err))
    })

    peer.on('disconnected', () => {
      if (this.disposed) return
      if (this.state === 'waiting') {
        this.setState('error', 'Lost connection to signaling server. Please retry.')
      }
    })

    return this.roomCode
  }

  /** Guest: join an existing 6-digit numeric room. */
  joinRoom(rawCode: string): boolean {
    const code = normalizeRoomCode(rawCode)
    if (!code) {
      this.setState('error', 'Enter a 6-digit room number (e.g. 482915).')
      return false
    }
    this.close()
    this.disposed = false
    this.role = 'guest'
    this.roomCode = code
    this.setState('joining', `Connecting to room ${code}…`)

    const peer = new Peer({ debug: 0 })
    this.peer = peer

    peer.on('open', () => {
      if (this.disposed) return
      const conn = peer.connect(`${PEER_PREFIX}${code}`, {
        reliable: false,
        serialization: 'binary',
      })
      this.attachConnection(conn)
    })

    peer.on('error', (err: { type?: string; message?: string }) => {
      if (this.disposed) return
      this.setState('error', this.friendlyError(err))
    })

    return true
  }

  private attachConnection(conn: DataConnection) {
    this.conn = conn

    conn.on('open', () => {
      if (this.disposed) return
      this.setState('connected', 'Connected (Pose-Only P2P)')
      this.startMetricsLoop()
    })

    conn.on('data', (raw: unknown) => {
      if (this.disposed) return
      if (raw instanceof ArrayBuffer) {
        this.bytesInWindow += raw.byteLength
        this.cb.onPosePacket(new Uint8Array(raw))
        return
      }
      if (raw instanceof Uint8Array) {
        this.bytesInWindow += raw.byteLength
        this.cb.onPosePacket(raw)
        return
      }
      if (raw && typeof raw === 'object' && 'type' in raw) {
        const msg = raw as OnlineControlMessage
        this.bytesInWindow += 64
        if (msg.type === 'ping') {
          this.sendControl({ type: 'pong', t: msg.t })
          return
        }
        if (msg.type === 'pong') {
          this.rttMs = Math.max(1, Math.round(performance.now() - msg.t))
          return
        }
        this.cb.onControl(msg)
      }
    })

    conn.on('close', () => {
      if (this.disposed) return
      this.stopMetricsLoop()
      this.conn = null
      if (this.role === 'host') {
        this.setState('waiting', 'Opponent disconnected. Waiting for a player to join…')
      } else {
        this.setState('error', 'Host closed the room or disconnected.')
      }
    })

    conn.on('error', (err) => {
      if (this.disposed) return
      this.setState('error', err instanceof Error ? err.message : 'Peer connection error')
    })
  }

  sendControl(msg: OnlineControlMessage): boolean {
    if (!this.conn || !this.conn.open) return false
    try {
      this.conn.send(msg)
      this.bytesInWindow += 64
      return true
    } catch {
      return false
    }
  }

  sendPosePacket(buf: ArrayBuffer, nowMs: number): boolean {
    if (!this.conn || !this.conn.open) return false
    if (nowMs - this.lastPoseSentMs < POSE_MIN_INTERVAL_MS) return false
    this.lastPoseSentMs = nowMs
    try {
      this.conn.send(buf)
      this.bytesInWindow += POSE_PACKET_BYTES
      return true
    } catch {
      return false
    }
  }

  isConnected(): boolean {
    return this.state === 'connected' && !!this.conn && this.conn.open
  }

  private startMetricsLoop() {
    this.stopMetricsLoop()
    this.bytesInWindow = 0
    this.metricsTimer = window.setInterval(() => {
      this.kbPerSec = Math.round((this.bytesInWindow / 1024) * 10) / 10
      this.bytesInWindow = 0
      this.cb.onMetrics({ rttMs: this.rttMs, kbPerSec: this.kbPerSec })
    }, 1000)
    this.pingTimer = window.setInterval(() => {
      if (this.conn?.open) {
        this.sendControl({ type: 'ping', t: performance.now() })
      }
    }, 1500)
    // Immediate first ping
    if (this.conn?.open) {
      this.sendControl({ type: 'ping', t: performance.now() })
    }
  }

  private stopMetricsLoop() {
    if (this.metricsTimer !== null) {
      clearInterval(this.metricsTimer)
      this.metricsTimer = null
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }

  private friendlyError(err: { type?: string; message?: string }): string {
    switch (err.type) {
      case 'peer-unavailable':
        return `Room ${this.roomCode} not found. Check the 6-digit number and make sure the Host has it open.`
      case 'network':
      case 'server-error':
      case 'socket-error':
        return 'Could not reach the PeerJS signaling server. Check your internet connection and retry.'
      case 'webrtc':
        return 'WebRTC peer connection was blocked by a strict network/firewall.'
      default:
        return err.message || 'Online connection failed.'
    }
  }

  close() {
    this.disposed = true
    this.stopMetricsLoop()
    try {
      this.conn?.close()
    } catch {
      /* ignore */
    }
    this.conn = null
    try {
      this.peer?.destroy()
    } catch {
      /* ignore */
    }
    this.peer = null
    this.rttMs = null
    this.kbPerSec = 0
    this.state = 'idle'
    this.errorMessage = null
  }
}
