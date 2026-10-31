/**
 * Remembers which board colours the player picked.
 *
 * A preference rather than part of the URL or the room, on the reasoning already used
 * for the bot level: the choice is about how this browser shows a board everywhere, not
 * about one game, and asking again on every visit would be a question with one obvious
 * answer.
 *
 * Kept apart from `board-skins.ts` for the same reason the bot level is kept apart from
 * its level list: that module describes the schemes and is safe to import from anywhere,
 * while this one talks to `window` and cannot.
 *
 * The current choice is held in the module rather than in each hook's own state. Two
 * components asking for it are the normal case, not an edge case: the page holds it to
 * drive the picker and the board asks for it to paint itself. With a copy in each, the
 * board keeps painting the colour it read when it mounted and the page believes the
 * choice changed, which is exactly the bug that made the first version of the picker
 * look like it saved nothing until the page was reloaded.
 */

import { useCallback, useEffect, useState } from 'react'

import { BOARD_SKINS, DEFAULT_BOARD_SKIN_ID } from './board-skins'

// Bumped from `realtime-chess-board-skin` so the old value cannot outrank the new
// petrol default: every browser that still had `olive` saved from the classic era
// would otherwise keep painting classic and the default would never be seen. The
// next choice each player makes is stored under this key and honoured as before.
const BOARD_SKIN_STORAGE_KEY = 'realtime-chess-board-skin:v2'

/** Null until something reads it, so the value comes from storage rather than a guess. */
let currentSkinId: string | null = null
const listeners = new Set<(skinId: string) => void>()

/** Falls back to the default for a missing, unreadable or unknown stored value. */
export function readPreferredBoardSkin(): string {
  try {
    const stored = window.localStorage.getItem(BOARD_SKIN_STORAGE_KEY)?.trim()
    if (stored && BOARD_SKINS.some((skin) => skin.id === stored)) return stored
  } catch {
    // Storage can be unavailable. A board in the default colours is still a board.
  }
  return DEFAULT_BOARD_SKIN_ID
}

function writePreferredBoardSkin(id: string): void {
  try {
    window.localStorage.setItem(BOARD_SKIN_STORAGE_KEY, id)
  } catch {
    // Nothing to do: the choice still applies even if it will not be remembered.
  }
}

/**
 * The chosen scheme, and a way to change it.
 *
 * Starts at the default rather than reading storage during the first render, because
 * these components render on the server too and the server has no storage to read.
 * Reading after mount would paint a board in one colour and then switch it under the
 * player, which looks like a glitch on the square they are looking at.
 */
export function useBoardSkin(): { skinId: string; setSkinId: (id: string) => void } {
  const [skinId, setSkinIdState] = useState<string | null>(null)

  useEffect(() => {
    if (currentSkinId === null) currentSkinId = readPreferredBoardSkin()
    setSkinIdState(currentSkinId)
    const listener = (next: string) => setSkinIdState(next)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  const setSkinId = useCallback((id: string) => {
    // An unknown id is refused rather than stored, so a caller with a bad value cannot
    // leave the site with no readable preference.
    if (!BOARD_SKINS.some((skin) => skin.id === id)) return
    // Told to everyone before being stored, so the board follows the click even where
    // storage refuses to write.
    currentSkinId = id
    listeners.forEach((listener) => listener(id))
    writePreferredBoardSkin(id)
  }, [])

  return { skinId: skinId ?? DEFAULT_BOARD_SKIN_ID, setSkinId }
}