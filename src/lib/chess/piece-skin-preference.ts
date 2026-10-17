/**
 * Remembers which chess piece set the player picked.
 *
 * A preference rather than part of the URL or the room, for the reason the board colour
 * is: the choice is about how this browser draws a board everywhere, not about one game,
 * and asking again on every visit would be a question with one obvious answer.
 *
 * The current value is held in the module rather than in each hook's own state, and that
 * is not tidiness. Two components asking for it is the normal case, not an edge case:
 * the settings panel holds it to drive the picker and the board asks for it to paint
 * itself. With a copy in each, the board keeps drawing the set it read when it mounted
 * while the panel believes the choice changed — which is the bug that made the first
 * version of the board-skin picker look like it saved nothing until the page reloaded.
 */

import { useCallback, useEffect, useState } from 'react'

import { DEFAULT_PIECE_SKIN_ID, isKnownPieceSkin } from './piece-skins'

const PIECE_SKIN_STORAGE_KEY = 'realtime-chess-piece-skin'

/** Null until something reads it, so the value comes from storage rather than a guess. */
let currentSkinId: string | null = null
const listeners = new Set<(skinId: string) => void>()

/** Falls back to the default for a missing, unreadable or unknown stored value. */
export function readPreferredPieceSkin(): string {
  try {
    const stored = window.localStorage.getItem(PIECE_SKIN_STORAGE_KEY)?.trim()
    if (stored && isKnownPieceSkin(stored)) return stored
  } catch {
    // Storage can be unavailable. The default set is still a set.
  }
  return DEFAULT_PIECE_SKIN_ID
}

function writePreferredPieceSkin(id: string): void {
  try {
    window.localStorage.setItem(PIECE_SKIN_STORAGE_KEY, id)
  } catch {
    // Nothing to do: the choice still applies even if it will not be remembered.
  }
}

/**
 * The chosen set, and a way to change it.
 *
 * Starts at the default rather than reading storage during the first render, because these
 * components render on the server too and the server has no storage to read. Reading
 * after mount would paint a board in one set and then switch it under the player, which
 * looks like a glitch on the piece they were looking at.
 */
export function usePieceSkin(): { skinId: string; setSkinId: (id: string) => void } {
  const [skinId, setSkinIdState] = useState<string | null>(null)

  useEffect(() => {
    if (currentSkinId === null) currentSkinId = readPreferredPieceSkin()
    setSkinIdState(currentSkinId)
    const listener = (next: string) => setSkinIdState(next)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  const setSkinId = useCallback((id: string) => {
    // An unknown id is refused rather than stored, so a caller with a bad value cannot
    // leave the site with no readable preference and every piece a broken image.
    if (!isKnownPieceSkin(id)) return
    // Told to everyone before being stored, so the board follows the click even where
    // storage refuses to write.
    currentSkinId = id
    listeners.forEach((listener) => listener(id))
    writePreferredPieceSkin(id)
  }, [])

  return { skinId: skinId ?? DEFAULT_PIECE_SKIN_ID, setSkinId }
}