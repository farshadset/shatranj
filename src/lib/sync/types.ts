/**
 * The vocabulary shared by the two platforms, the store, and the interface.
 *
 * One set of names rather than each provider's, because everything downstream — the
 * database, the list the reader scrolls, the opening breakdown — is the same question
 * asked of two sources. Translating at the boundary is what keeps a chess.com import
 * from being a second thing to maintain in every layer below.
 */

/** The platforms a profile can be attached from. */
export type SyncProvider = 'lichess' | 'chesscom'

/**
 * How ownership was established.
 *
 * `oauth` means the person proved it by signing in at the provider. `profile_token`
 * means they put a one-time code in a public profile field and we read it back through
 * the provider's API. `username_only` means we asked for their word and the platform
 * publishes no way to check it. Recorded on the link rather than left implicit, because a
 * reader of the interface is owed the difference between "verified" and "believed".
 */
export type VerificationMethod = 'oauth' | 'username_only' | 'profile_token'

/**
 * The speed a rating belongs to, after each platform's own categories are collapsed.
 *
 * lichess publishes six speeds and chess.com four. Bullet and correspondence are kept as
 * their own classes rather than folded into a neighbour, because a correspondence rating
 * reported as a classical one would be a number that is simply wrong.
 */
export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'classical' | 'daily' | 'correspondence'

/** The outcome as the player who owns the link sees it, never as the PGN does. */
export type GameResult = 'win' | 'loss' | 'draw' | 'unknown'

/** One speed's standing: the rating, and what it is made of. */
export interface LinkedRating {
  rating: number
  /** Each platform publishes its own uncertainty; chess.com calls it Glicko RD. */
  deviation: number | null
  games: number
  record: { win: number; loss: number; draw: number }
}

/** What a profile looks like to a reader, whichever platform it came from. */
export interface LinkedAccountProfile {
  username: string
  displayName: string | null
  avatarUrl: string | null
  country: string | null
  title: string | null
  joinedAt: string | null
  lastOnlineAt: string | null
  followCount: number | null
}

/**
 * A profile attached to one of our own players, as the interface receives it.
 *
 * Built for reading rather than for storage: the ratings are already objects, the
 * timestamps already ISO strings, and no column name appears in it. The token is not on
 * this type at all — it has no way to be returned to a browser by accident.
 */
export interface LinkedAccount {
  id: string
  provider: SyncProvider
  externalUsername: string
  verified: boolean
  verificationMethod: VerificationMethod
  profile: LinkedAccountProfile
  ratings: Partial<Record<TimeClass, LinkedRating>>
  totalGames: number | null
  importedGameCount: number
  lastSyncedAt: string | null
  lastImportedAt: string | null
  lastSyncError: string | null
  /** Whether the server should bring new games in by itself, once a day. */
  autoSync: boolean
  /** Whether these games count as this player's own history and rating here. */
  mergeHistory: boolean
}

/** One rating's movement through the imported games, oldest first. */
export interface RatingSeries {
  history: number[]
  historyDates: string[]
}

/** The sync overview's link: the attached account plus the series its cards draw. */
export interface LinkedAccountOverview extends LinkedAccount {
  ratingHistory: Partial<Record<TimeClass, RatingSeries>>
}

/** One imported game, in the shape the list and the aggregation both read. */
export interface ImportedGame {
  externalGameId: string
  provider: SyncProvider
  playedAt: string | null
  rated: boolean | null
  timeClass: TimeClass | null
  timeControl: string | null
  result: GameResult
  ownerColor: 'white' | 'black' | null
  opponentUsername: string | null
  opponentRating: number | null
  ownerRating: number | null
  opening: string | null
  eco: string | null
  accuracy: number | null
  moveCount: number | null
  url: string | null
  /**
   * The game as the provider published it, on the object that came off the wire.
   *
   * chess.com's monthly archive always carries it, and its parser reads the clock, the
   * result, the ECO and the opening out of its headers; lichess's metadata export does not
   * include it. It is never stored: `imported_games` has no `pgn` column, because both
   * platforms publish the text again without a token and a stored copy costs three times
   * as much as everything else about the row.
   */
  pgn: string | null
}

/** What a finished import did, and what it brought in. */
export interface ImportSummary {
  provider: SyncProvider
  /** Games the provider returned that this could use. */
  scanned: number
  /** New rows written. A game already stored is left untouched. */
  stored: number
  inserted: number
  updated: number
  /** Games the provider had that this cannot replay — other variants, and unfinished ones. */
  skipped: number
  startedAt: string
  finishedAt: string
}

/**
 * How far an import has got, as the reader watching the card sees it.
 *
 * `scanned` grows while the provider is being read and `stored` while rows are written;
 * neither is a total, because the provider's history has no known size until it has been
 * read.
 */
export interface ImportProgress {
  scanned: number
  stored: number
  skipped: number
}

export type ImportJobStatus = 'queued' | 'running' | 'done' | 'error'

/** A finite number of games, or the whole history the provider will serve. */
export type ImportLimit = number | 'all'

/**
 * One background import of a link's latest games.
 *
 * The row is the run, not the games: `imported_games` is the history, and a job that
 * fails leaves the rows brought in before the failure where they are.
 */
export interface ImportJob extends ImportProgress {
  id: string
  linkId: string
  ownerUsername: string
  provider: SyncProvider
  /**
   * What the job was asked to read. `null` is a row written before the ceiling existed;
   * the worker reads it at the same 300-game cap as every other run. `all` means the
   * whole history and is stored as a sentinel because the column is an integer.
   */
  maxGames: ImportLimit | null
  status: ImportJobStatus
  error: string | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
}