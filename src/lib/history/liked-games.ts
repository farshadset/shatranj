'use client'

import {
  GUEST_OWNER_PATTERN,
  PROFILE_USERNAME_STORAGE_KEY,
  isStoredUsername,
  normalizeUsername,
} from '@/lib/profile/constants'
import type { HistorySource } from './types'

/**
 * The liked-games list, kept in localStorage exactly as the history panel has
 * always stored it — one JSON array of "source:id" keys per owner — so the
 * likes the rooms add and the ones added in the panel land in the same list.
 */

const GUEST_OWNER_STORAGE_KEY = 'chess-sync-guest-owner'
const LIKED_GAMES_STORAGE_KEY = 'chess-liked-games'

export interface LikedOwner {
  username: string
  kind: 'account' | 'guest'
}

/** The same owner key the sync screen keeps, so every view reads one history. */
export function readLikedOwner(): LikedOwner | null {
  const storedName = normalizeUsername(
    localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY) ?? '',
  )
  if (isStoredUsername(storedName)) {
    return { username: storedName, kind: 'account' }
  }

  let guest = localStorage.getItem(GUEST_OWNER_STORAGE_KEY)?.trim() ?? ''
  if (!GUEST_OWNER_PATTERN.test(guest)) return null
  return { username: guest, kind: 'guest' }
}

/** One liked list per owner, so a name change never shows the old likes. */
export function likedStorageKey(owner: LikedOwner | null): string {
  return owner ? `${LIKED_GAMES_STORAGE_KEY}:${owner.username}` : LIKED_GAMES_STORAGE_KEY
}

export function readLikedIds(owner: LikedOwner | null): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(likedStorageKey(owner)) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

const listeners = new Set<() => void>()

/** Every storage write pings these, so a panel open elsewhere refreshes itself. */
export function subscribeLikedGames(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notify() {
  for (const listener of listeners) listener()
}

/** Adds a game's key to the owner's liked list. Idempotent. */
export function addLikedGame(key: string, owner: LikedOwner | null): void {
  const scopedKey = likedStorageKey(owner)
  const current = readLikedIds(owner)
  if (current.includes(key)) return
  try {
    localStorage.setItem(scopedKey, JSON.stringify([...current, key]))
    notify()
  } catch (cause) {
    console.warn('[liked-games] could not save the like', cause)
  }
}

/** Removes a game's key from the owner's liked list. */
export function removeLikedGame(key: string, owner: LikedOwner | null): void {
  const current = readLikedIds(owner)
  if (!current.includes(key)) return
  try {
    localStorage.setItem(
      likedStorageKey(owner),
      JSON.stringify(current.filter((id) => id !== key))
    )
    notify()
  } catch (cause) {
    console.warn('[liked-games] could not remove the like', cause)
  }
}

/** The key a history entry lives under, and what a room composes for its own game. */
export function likedKeyOf(source: HistorySource, id: string): string {
  return `${source}:${id}`
}
