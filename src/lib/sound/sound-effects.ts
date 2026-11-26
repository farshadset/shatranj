import { isSoundEnabled } from './sound-preference'

/**
 * The site's sound effects, and the one place that decides which file a move gets.
 *
 * The files are the designer's own, normalised to the same peak so a soft hint does
 * not disappear under a capture. Two elements per sound are kept: a move chain can
 * deliver two sounds inside one poll, and restarting the first would clip it.
 */

export type SoundName =
  | 'move'
  | 'capture'
  | 'castle'
  | 'promotion'
  | 'check'
  | 'checkmate'
  | 'win-draw'
  | 'lose'
  | 'game-start'
  | 'low-time'
  | 'chat'
  | 'notification'
  | 'puzzle-hint'
  | 'puzzle-solution'

const SOURCES: Record<SoundName, string> = {
  move: '/sounds/chess/move.mp3',
  capture: '/sounds/chess/capture.mp3',
  castle: '/sounds/chess/castle.mp3',
  promotion: '/sounds/chess/promotion.mp3',
  check: '/sounds/chess/check.mp3',
  checkmate: '/sounds/chess/checkmate.mp3',
  'win-draw': '/sounds/chess/win-draw.mp3',
  lose: '/sounds/chess/lose.mp3',
  'game-start': '/sounds/chess/game-start.mp3',
  'low-time': '/sounds/chess/low-time.mp3',
  chat: '/sounds/chess/chat.mp3',
  notification: '/sounds/chess/notification.mp3',
  'puzzle-hint': '/sounds/chess/puzzle-hint.mp3',
  'puzzle-solution': '/sounds/chess/puzzle-solution.mp3',
}

const POOL_SIZE = 2
const BASE_VOLUME = 0.85

/**
 * The mate cue is a full second and lands after the final move; played a little
 * faster it sits beside the move instead of trailing it.
 */
const PLAYBACK_RATES: Partial<Record<SoundName, number>> = {
  checkmate: 1.35,
}

const pools = new Map<SoundName, HTMLAudioElement[]>()
const cursors = new Map<SoundName, number>()
let unlocked = false
/** The last sound a browser refused for lack of a gesture, replayed on the next one. */
let pending: SoundName | null = null

function createAudio(name: SoundName): HTMLAudioElement {
  const audio = new Audio(SOURCES[name])
  audio.preload = 'auto'
  audio.volume = BASE_VOLUME
  audio.playbackRate = PLAYBACK_RATES[name] ?? 1
  return audio
}

function poolFor(name: SoundName): HTMLAudioElement[] {
  let pool = pools.get(name)
  if (!pool) {
    pool = Array.from({ length: POOL_SIZE }, () => createAudio(name))
    pools.set(name, pool)
  }
  return pool
}

function warmPools(): void {
  ;(Object.keys(SOURCES) as SoundName[]).forEach(poolFor)
}

/** Plays one named effect, if sound is on and this browser can start media. */
export function playSound(name: SoundName): void {
  if (typeof window === 'undefined' || !isSoundEnabled()) return

  const pool = poolFor(name)
  const index = cursors.get(name) ?? 0
  cursors.set(name, (index + 1) % pool.length)
  const audio = pool[index]
  if (!audio) return

  try {
    audio.currentTime = 0
  } catch {
    // A file that has not buffered yet cannot seek; playing it from the start is
    // still the right thing to do.
  }
  void audio.play().catch((error: unknown) => {
    // Autoplay refusal is not an error worth logging: the first gesture unlocks it,
    // and this is the one case where the sound is worth repeating afterwards.
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      pending = name
    }
  })
}

/**
 * The sound a move earns.
 *
 * Algebraic notation already carries everything the choice needs: `#` is mate, `O-O`
 * is castling, `=` is a promotion, `+` is check and `x` is a capture. Ordered by what
 * the player most needs to hear, so a capture that gives check reads as a check rather
 * than as a capture — and a mating capture reads as mate, not as either.
 */
export function playMoveSound(san: string): void {
  if (!san) return
  if (san.includes('#')) {
    playSound('checkmate')
    return
  }
  if (san.startsWith('O-O')) {
    playSound('castle')
    return
  }
  if (san.includes('=')) {
    playSound('promotion')
    return
  }
  if (san.includes('+')) {
    playSound('check')
    return
  }
  if (san.includes('x')) {
    playSound('capture')
    return
  }
  playSound('move')
}

/**
 * The sound of landing on a position in a game's history.
 *
 * Walking the moves is a reading gesture, not a move: nothing is appended to the
 * snapshot, so the live-move effect never sees it and the board used to jump in
 * silence. The position's own last move is what sounds, in both directions — it is
 * the move the board highlights after the step. Index zero is the start position and
 * has no move; `null` is the live position, whose last move is the newest one.
 */
export function playHistoryMoveSound(
  moves: readonly { san: string }[],
  index: number | null,
): void {
  const plies = index === null ? moves.length : index
  if (plies <= 0) return
  const move = moves[plies - 1]
  if (move) playMoveSound(move.san)
}

/** A finished game's sound, from the seat that is listening. */
export function playResultSound(
  outcome: 'won' | 'lost' | 'drawn' | 'aborted',
): void {
  if (outcome === 'aborted') return
  playSound(outcome === 'lost' ? 'lose' : 'win-draw')
}

/**
 * Grants this page permission to play media later, and warms the files.
 *
 * Browsers only allow a page to start audio from a user gesture. The sounds that matter
 * most arrive without one — the opponent's move over a poll, a friend request on a
 * timer — so the first tap or key anywhere is spent starting a silent element. After
 * that the same document may play whenever it likes.
 *
 * The files are fetched at that moment rather than on page load: a visitor reading the
 * home page has not asked for a chess board's sounds, and the first move is always
 * seconds after the gesture that starts a game.
 */
export function installSoundEffects(): () => void {
  if (typeof window === 'undefined') return () => {}

  const remove = () => {
    window.removeEventListener('pointerdown', unlock, true)
    window.removeEventListener('keydown', unlock, true)
    window.removeEventListener('touchstart', unlock, true)
  }

  const unlock = () => {
    warmPools()
    if (unlocked) {
      remove()
      return
    }
    const primer = createAudio('move')
    primer.volume = 0
    void primer
      .play()
      .then(() => {
        primer.pause()
        unlocked = true
        remove()
        // A game that started while the page loaded, or a notification that landed
        // before the visitor touched anything, was refused with the rest. It is the
        // reason this primer exists, so it goes first.
        const replay = pending
        pending = null
        if (replay) playSound(replay)
      })
      .catch(() => {
        // The gesture was not enough for this browser; the next one tries again.
      })
  }

  window.addEventListener('pointerdown', unlock, true)
  window.addEventListener('keydown', unlock, true)
  window.addEventListener('touchstart', unlock, true)

  return remove
}
