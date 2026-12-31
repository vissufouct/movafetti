import type { Difficulty, GameId, Lane, Result } from './types'
import { GAME_ORDER } from './types'
import { makeRng, newSeed, shuffle } from './rng'

export type PlayMode = 'quick' | 'circuit'
export type PlayerCount = 1 | 2
export type SoloMode = 'pure' | 'cpu'
export type RhythmMode = 'versus' | 'coop'

export type CircuitEntry = {
  matchId: string
  gameId: GameId
  result: Result
  points: Record<Lane, number>
}

export type CircuitState = {
  active: boolean
  lockedDifficulty: Difficulty
  lockedLowImpact: boolean
  /** Total circuit duration in minutes chosen by players, split equally across games. */
  totalDurationMin: number
  /** Equal per-game duration in ms = (totalDurationMin * 60_000) / games.length. */
  perGameMs: number
  index: number
  games: readonly GameId[]
  entries: CircuitEntry[]
  committedIds: Set<string>
  standings: Record<Lane, number>
}

export const CIRCUIT_MIN_PER_GAME_S = 30

export function minCircuitMinutes(gameCount: number): number {
  return Math.max(1, Math.ceil((Math.max(1, gameCount) * CIRCUIT_MIN_PER_GAME_S) / 60))
}

export function createCircuit(
  difficulty: Difficulty,
  lowImpact: boolean,
  totalDurationMin = 6,
  shuffleGames = false,
  seed?: number,
  selectedGames: readonly GameId[] = GAME_ORDER,
): CircuitState {
  const pool = selectedGames.length > 0 ? [...selectedGames] : [...GAME_ORDER]
  const minMins = minCircuitMinutes(pool.length)
  const requestedMins = Math.max(minMins, Math.min(30, totalDurationMin))
  const games = shuffleGames ? shuffle(pool, makeRng(seed ?? newSeed())) : pool
  // Give every game the exact same clean duration, rounding UP to 5-second increments (min 30 s)
  const rawPerGameS = (requestedMins * 60) / games.length
  const perGameS = Math.max(CIRCUIT_MIN_PER_GAME_S, Math.ceil(rawPerGameS / 5) * 5)
  const perGameMs = perGameS * 1000
  const mins = Math.ceil((perGameS * games.length) / 60)
  return {
    active: true,
    lockedDifficulty: difficulty,
    lockedLowImpact: lowImpact,
    totalDurationMin: mins,
    perGameMs,
    index: 0,
    games,
    entries: [],
    committedIds: new Set(),
    standings: { P1: 0, P2: 0 },
  }
}

/**
 * Standings points (PRD §2.7): 2 for a win, 1 each for a draw, 0 for a loss.
 * Each match ID is committed at most once (idempotent on re-entering results).
 */
export function commitCircuitMatch(
  circuit: CircuitState,
  matchId: string,
  gameId: GameId,
  result: Result,
): CircuitState {
  if (circuit.committedIds.has(matchId)) return circuit
  const points: Record<Lane, number> =
    result.winner === 'P1'
      ? { P1: 2, P2: 0 }
      : result.winner === 'P2'
        ? { P1: 0, P2: 2 }
        : { P1: 1, P2: 1 }

  const committedIds = new Set(circuit.committedIds)
  committedIds.add(matchId)

  const standings: Record<Lane, number> = {
    P1: circuit.standings.P1 + points.P1,
    P2: circuit.standings.P2 + points.P2,
  }

  return {
    ...circuit,
    entries: [...circuit.entries, { matchId, gameId, result, points }],
    committedIds,
    standings,
  }
}

export function advanceCircuit(circuit: CircuitState): CircuitState {
  return { ...circuit, index: Math.min(circuit.games.length, circuit.index + 1) }
}

export function isCircuitFinished(circuit: CircuitState): boolean {
  return circuit.entries.length >= circuit.games.length
}

export function circuitChampion(circuit: CircuitState): Lane | 'joint' {
  if (circuit.standings.P1 > circuit.standings.P2) return 'P1'
  if (circuit.standings.P2 > circuit.standings.P1) return 'P2'
  return 'joint'
}

let matchCounter = 0
export function nextMatchId(gameId: GameId): string {
  matchCounter += 1
  return `${gameId}-${Date.now().toString(36)}-${matchCounter}`
}
