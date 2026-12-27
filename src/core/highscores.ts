import type { GameId } from './types'

const STORAGE_KEY = 'movafetti:highscores:v1'

/** Games where a LOWER score is better (e.g., Punch Lines counts punches taken). */
export function isLowerScoreBetter(gameId: GameId): boolean {
  return gameId === 'punch-lines'
}

/** Games that inherently require an opponent (fight, volley, tug-of-war, copycat). */
export function requiresOpponent(gameId: GameId): boolean {
  return gameId === 'avatar-brawl' || gameId === 'puppet-volley' || gameId === 'jump-tug' || gameId === 'pose-copycat'
}

/**
 * Local-only personal best high score store for Pure Solo mode.
 * Stores only non-sensitive numeric scores per game in localStorage.
 */
export class HighScoreStore {
  private scores: Partial<Record<GameId, number>> = {}

  constructor() {
    this.scores = this.load()
  }

  private load(): Partial<Record<GameId, number>> {
    try {
      if (typeof localStorage === 'undefined') return {}
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return {}
      const parsed = JSON.parse(raw) as Record<string, unknown>
      const clean: Partial<Record<GameId, number>> = {}
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          clean[k as GameId] = v
        }
      }
      return clean
    } catch {
      return {}
    }
  }

  private save() {
    try {
      if (typeof localStorage === 'undefined') return
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.scores))
    } catch {
      // Storage blocked: continue with in-memory scores
    }
  }

  get(gameId: GameId): number | null {
    const v = this.scores[gameId]
    return typeof v === 'number' && Number.isFinite(v) ? v : null
  }

  /**
   * Record a Pure Solo run score. Returns whether this beat the previous personal best
   * (or set the first personal best) along with the previous best.
   */
  record(gameId: GameId, score: number): { isNewBest: boolean; best: number; previousBest: number | null } {
    const prev = this.get(gameId)
    const lowerBetter = isLowerScoreBetter(gameId)
    const isNewBest = prev === null ? true : lowerBetter ? score < prev : score > prev
    const best = isNewBest ? score : prev!
    if (isNewBest) {
      this.scores[gameId] = score
      this.save()
    }
    return { isNewBest, best, previousBest: prev }
  }
}
