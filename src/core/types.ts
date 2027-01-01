// Shared contracts. Coordinates in Joint/Track are in *display space*: the
// camera frame mirrored once (x = (1 - inputX) * frameWidth, y = inputY *
// frameHeight), measured in source pixels. The on-screen image is a uniform
// (aspect-preserving, contain-fit) scaling of this space, so every distance,
// angle and H-relative quantity is identical in screen pixels.

export type Lane = 'P1' | 'P2'
export const LANES: readonly Lane[] = ['P1', 'P2']
export const other = (l: Lane): Lane => (l === 'P1' ? 'P2' : 'P1')

/** 'l' / 'r' are screen-left / screen-right in the mirrored view. */
export type JointName =
  | 'nose'
  | 'lShoulder' | 'rShoulder'
  | 'lElbow' | 'rElbow'
  | 'lWrist' | 'rWrist'
  | 'lHip' | 'rHip'
  | 'lKnee' | 'rKnee'
  | 'lAnkle' | 'rAnkle'

export const JOINTS: readonly JointName[] = [
  'nose', 'lShoulder', 'rShoulder', 'lElbow', 'rElbow', 'lWrist', 'rWrist',
  'lHip', 'rHip', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle',
]

export type Vec = { x: number; y: number }
export type Joint = { x: number; y: number; confidence: number }
export type Track = { lane: Lane; valid: boolean; joints: Record<JointName, Joint> }
export type Sample = { captureMs: number; tracks: Partial<Record<Lane, Track>> }

export type Winner = Lane | 'draw' | 'team-success' | 'team-retry'
export type Result = {
  winner: Winner
  reason: string
  scores: Record<Lane, number>
  stats: Record<Lane, Record<string, number>>
}

export interface Game<State, Input, Config, Event> {
  start(config: Config, seed: number): State
  tick(state: State, input: Input, timeMs: number, dtMs: number): { state: State; events: Event[]; result?: Result }
}

/** One landmark as produced by a pose provider: normalised, unmirrored. */
export type RawLandmark = { x: number; y: number; z?: number; visibility?: number; presence?: number }
export type RawPose = RawLandmark[]
export type RawFrame = { captureMs: number; width: number; height: number; poses: RawPose[] }

/** A display-space joint after filtering, as seen by game logic. */
export type PJoint = { x: number; y: number; ok: boolean }

/** Per-player, per-sample input handed to games. */
export type PlayerFrame = {
  lane: Lane
  /** Track exists, lane identity is unambiguous. */
  valid: boolean
  /** Motion-filtered joints (55 ms time constant). ok=false means unreliable: never adjudicate it. */
  j: Record<JointName, PJoint>
  /** Hold-filtered joints (100 ms time constant). */
  hold: Record<JointName, PJoint>
  /** Velocity over the last 100 ms in display px/s, only when reliable throughout. */
  vel: Partial<Record<JointName, Vec>>
  /** Display-only joints: gaps up to 150 ms are bridged with the last value. Never adjudicate these. */
  display: Record<JointName, PJoint>
}

export type FrameInput = {
  /** Match time of capture in ms. */
  t: number
  frameW: number
  frameH: number
  players: Record<Lane, PlayerFrame | null>
}

export type GameInput = { frames: FrameInput[] }

export type Difficulty = 'easy' | 'standard' | 'expert'
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'standard', 'expert']

export type GameId =
  | 'pose-wall'
  | 'laser-dodge'
  | 'rhythm-strike'
  | 'puppet-volley'
  | 'avatar-brawl'
  | 'lava-circle'
  | 'punch-lines'
  | 'bug-smash'
  | 'sky-juggle'
  | 'pose-memory'
  | 'jump-tug'
  | 'cyber-hoverboard'
  | 'fruit-slice'
  | 'goofy-dance'
  | 'freeze-statue'

/** All 15 playable games. */
export const GAME_ORDER: readonly GameId[] = [
  'pose-wall', 'laser-dodge', 'rhythm-strike', 'puppet-volley',
  'avatar-brawl', 'lava-circle', 'punch-lines', 'bug-smash', 'sky-juggle', 'pose-memory', 'jump-tug',
  'cyber-hoverboard', 'fruit-slice', 'goofy-dance', 'freeze-statue',
]

/** Default 5-game classic circuit subset. */
export const CIRCUIT_ORDER: readonly GameId[] = [
  'pose-wall', 'laser-dodge', 'rhythm-strike', 'puppet-volley', 'avatar-brawl',
]
