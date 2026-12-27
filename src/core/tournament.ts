import { makeRng, newSeed, shuffle } from './rng'
import type { Difficulty, GameId, Lane, Result } from './types'
import { GAME_ORDER } from './types'

export const TOURNAMENT_MIN_PLAYERS = 3
export const TOURNAMENT_MAX_PLAYERS = 16

export type TournamentMatch = {
  id: string
  round: number // 0 = first round, up to rounds-1 = Final
  slot: number
  p1: string | null // null = TBD or BYE
  p2: string | null
  isBye: boolean
  games: GameId[]
  gameIndex: number
  scores: Record<Lane, number>
  suddenDeath: boolean
  winner: string | null
}

export type TournamentState = {
  players: string[]
  gamesPerMatch: number
  selectedGames: GameId[]
  perGameMs: number
  shuffleGames: boolean
  difficulty: Difficulty
  lowImpact: boolean
  rounds: number
  matches: TournamentMatch[]
  activeMatchId: string | null
  champion: string | null
  seed: number
}

function nextPowerOf2(n: number): number {
  let p = 1
  while (p < n) p *= 2
  return p
}

function pickMatchGames(pool: readonly GameId[], count: number, doShuffle: boolean, seed: number): GameId[] {
  const src = pool.length > 0 ? [...pool] : [...GAME_ORDER]
  const ordered = doShuffle ? shuffle(src, makeRng(seed)) : src
  return ordered.slice(0, Math.min(count, ordered.length))
}

/**
 * Generates a single-elimination tournament bracket tree for 3–16 players,
 * using the games, duration split, shuffle, and difficulty chosen on the
 * Circuit configuration screen.
 */
export function createTournament(
  rawNames: string[],
  gamesPerMatch: number,
  difficulty: Difficulty,
  lowImpact: boolean,
  seed = newSeed(),
  opts?: { selectedGames?: readonly GameId[]; perGameMs?: number; shuffleGames?: boolean },
): TournamentState {
  const players = rawNames.map((n) => n.trim()).filter(Boolean)
  if (players.length < TOURNAMENT_MIN_PLAYERS) {
    throw new Error(`Tournament requires at least ${TOURNAMENT_MIN_PLAYERS} players.`)
  }
  const rng = makeRng(seed)
  const seeded = shuffle(players, rng)
  const size = nextPowerOf2(seeded.length)
  const rounds = Math.log2(size)
  const pool = opts?.selectedGames && opts.selectedGames.length > 0 ? [...opts.selectedGames] : [...GAME_ORDER]
  const doShuffle = opts?.shuffleGames ?? true
  const clampedGames = Math.max(1, Math.min(pool.length, Math.round(gamesPerMatch)))
  const perGameMs = opts?.perGameMs ?? 60_000

  const matches: TournamentMatch[] = []
  let gameSeed = seed + 101

  // Build Round 0
  const r0Count = size / 2
  for (let i = 0; i < r0Count; i++) {
    const p1 = seeded[i] ?? null
    const p2 = seeded[i + r0Count] ?? null
    const isBye = p1 !== null && p2 === null
    matches.push({
      id: `R0-M${i}`,
      round: 0,
      slot: i,
      p1,
      p2,
      isBye,
      games: pickMatchGames(pool, clampedGames, doShuffle, gameSeed++),
      gameIndex: 0,
      scores: { P1: 0, P2: 0 },
      suddenDeath: false,
      winner: isBye ? p1 : null,
    })
  }

  // Build subsequent rounds
  for (let r = 1; r < rounds; r++) {
    const count = size / 2 ** (r + 1)
    for (let s = 0; s < count; s++) {
      matches.push({
        id: `R${r}-M${s}`,
        round: r,
        slot: s,
        p1: null,
        p2: null,
        isBye: false,
        games: pickMatchGames(pool, clampedGames, doShuffle, gameSeed++),
        gameIndex: 0,
        scores: { P1: 0, P2: 0 },
        suddenDeath: false,
        winner: null,
      })
    }
  }

  let st: TournamentState = {
    players: seeded,
    gamesPerMatch: clampedGames,
    selectedGames: pool,
    perGameMs,
    shuffleGames: doShuffle,
    difficulty,
    lowImpact,
    rounds,
    matches,
    activeMatchId: null,
    champion: null,
    seed,
  }
  st = propagateWinners(st)
  return st
}

function propagateWinners(st: TournamentState): TournamentState {
  const matches = st.matches.map((m) => ({ ...m, scores: { ...m.scores }, games: [...m.games] }))
  const byKey = new Map(matches.map((m) => [`${m.round}-${m.slot}`, m]))

  for (const m of matches) {
    if (m.winner && m.round + 1 < st.rounds) {
      const next = byKey.get(`${m.round + 1}-${Math.floor(m.slot / 2)}`)
      if (next) {
        if (m.slot % 2 === 0) next.p1 = m.winner
        else next.p2 = m.winner
      }
    }
  }

  const finalMatch = byKey.get(`${st.rounds - 1}-0`)
  const champion = finalMatch?.winner ?? null
  const nextPlayable = matches.find((m) => !m.winner && m.p1 !== null && m.p2 !== null) ?? null
  return { ...st, matches, activeMatchId: nextPlayable?.id ?? null, champion }
}

export function getActiveMatch(st: TournamentState): TournamentMatch | null {
  return st.matches.find((m) => m.id === st.activeMatchId) ?? null
}

/**
 * Record one game result within the active tournament match (2 pts win, 1 draw).
 * If all games finish in a tie, automatically appends a 1-game Sudden Death
 * tiebreaker so a single winner always advances up the bracket!
 */
export function recordTournamentGame(st: TournamentState, result: Result): TournamentState {
  const active = getActiveMatch(st)
  if (!active || active.winner) return st

  const pts: Record<Lane, number> =
    result.winner === 'P1' ? { P1: 2, P2: 0 } : result.winner === 'P2' ? { P1: 0, P2: 2 } : { P1: 1, P2: 1 }

  const matches = st.matches.map((m) => {
    if (m.id !== active.id) return m
    const scores = { P1: m.scores.P1 + pts.P1, P2: m.scores.P2 + pts.P2 }
    const nextIdx = m.gameIndex + 1
    let winner: string | null = null
    let suddenDeath = m.suddenDeath
    const games = [...m.games]

    if (nextIdx >= games.length) {
      if (scores.P1 > scores.P2) winner = m.p1
      else if (scores.P2 > scores.P1) winner = m.p2
      else {
        // Sudden Death tiebreaker: pick another random game from selected pool
        suddenDeath = true
        const extra = pickMatchGames(st.selectedGames, 1, true, st.seed + nextIdx * 31 + m.slot * 7)[0]
        games.push(extra)
      }
    }
    return { ...m, scores, gameIndex: nextIdx, games, suddenDeath, winner }
  })

  return propagateWinners({ ...st, matches })
}
