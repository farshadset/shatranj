'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import {
  ClassroomClientError,
  fetchClassroomSession,
  heartbeatClassroomRoom,
  leaveClassroomRoom,
  sendClassroomAction,
  sendClassroomChat,
  sendClassroomSignal,
  waitForClassroomChange,
} from '@/lib/classroom/client'
import type {
  ClassroomEvent,
  ClassroomSession,
  ClassroomSignal,
  ClassroomStateAction,
} from '@/lib/classroom/types'

export type ClassroomConnection = 'connecting' | 'live' | 'retrying'

export interface ClassroomController {
  session: ClassroomSession | null
  loading: boolean
  error: string | null
  errorCode: string | null
  connection: ClassroomConnection
  refresh: () => Promise<void>
  act: (action: ClassroomStateAction, options?: { silent?: boolean }) => Promise<boolean>
  chat: (text: string) => Promise<boolean>
  signal: (targetId: string | null, signal: ClassroomSignal) => Promise<void>
  loadOlderChats: () => Promise<boolean>
  loadingOlderChats: boolean
  hasOlderChats: boolean
  leave: () => Promise<void>
  close: () => Promise<void>
}

function messageOf(error: unknown): string {
  if (error instanceof ClassroomClientError) return error.message
  if (error instanceof Error && error.message) return error.message
  return 'ارتباط با کلاس قطع شد.'
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

/**
 * How much history one tab keeps in memory.
 *
 * A lesson can run for hours and the chat list renders every event it holds, so
 * the automatic window is deliberately small. Explicitly loading older messages
 * raises the ceiling: the reader asked for them, but it is still a ceiling.
 */
const MAX_CHAT_EVENTS = 200
const MAX_OTHER_EVENTS = 200
const MAX_BROWSED_CHAT_EVENTS = 1_000

function boundedEvents(events: ClassroomEvent[], chatLimit: number): ClassroomEvent[] {
  const chats: ClassroomEvent[] = []
  const others: ClassroomEvent[] = []
  for (const event of events) {
    if (event.kind === 'chat') chats.push(event)
    else others.push(event)
  }
  const keptChats = chats.length > chatLimit ? chats.slice(-chatLimit) : chats
  const keptOthers = others.length > MAX_OTHER_EVENTS ? others.slice(-MAX_OTHER_EVENTS) : others
  if (keptChats.length === chats.length && keptOthers.length === others.length) return events
  return [...keptChats, ...keptOthers].sort((left, right) => left.id - right.id)
}

/**
 * Owns one classroom tab's copy of the room.
 *
 * The room is refreshed by the same held-request doorbell the game rooms use: a write
 * wakes the request, and the answer is followed by one authenticated snapshot read.
 * The timeout is not an error — it is the heartbeat, and it is also what keeps the
 * participant row's `last_seen_at` fresh.
 */
export function useClassroom(roomId: string, token: string | null): ClassroomController {
  const [session, setSession] = useState<ClassroomSession | null>(null)
  const [loading, setLoading] = useState(Boolean(roomId && token))
  const [error, setError] = useState<string | null>(null)
  const [errorCode, setErrorCode] = useState<string | null>(null)
  const [connection, setConnection] = useState<ClassroomConnection>('connecting')
  const [loadingOlderChats, setLoadingOlderChats] = useState(false)
  const [hasOlderChats, setHasOlderChats] = useState(true)

  const sessionRef = useRef<ClassroomSession | null>(null)
  const lastEventId = useRef<number | undefined>(undefined)
  const tokenRef = useRef(token)
  const browsedOlderRef = useRef(false)

  useEffect(() => {
    tokenRef.current = token
  }, [token])

  const commit = useCallback((next: ClassroomSession, replaceEvents: boolean) => {
    const previous = sessionRef.current
    let events = next.events
    if (previous && previous.room.roomId === next.room.roomId) {
      if (replaceEvents) {
        const nonChat = previous.events.filter(
          (event) => event.kind !== 'chat' && !next.events.some((entry) => entry.id === event.id),
        )
        events = [...next.events, ...nonChat].sort((left, right) => left.id - right.id)
      } else {
        const byId = new Map(previous.events.map((event) => [event.id, event]))
        for (const event of next.events) byId.set(event.id, event)
        events = [...byId.values()].sort((left, right) => left.id - right.id)
      }
    }

    for (const event of events) {
      lastEventId.current = Math.max(lastEventId.current ?? 0, event.id)
    }
    const chatLimit = browsedOlderRef.current ? MAX_BROWSED_CHAT_EVENTS : MAX_CHAT_EVENTS
    const merged: ClassroomSession = { ...next, events: boundedEvents(events, chatLimit) }
    sessionRef.current = merged
    setSession(merged)
  }, [])

  const refresh = useCallback(async () => {
    const currentToken = tokenRef.current
    if (!roomId || !currentToken) return
    const next = await fetchClassroomSession(roomId, currentToken)
    commit(next, false)
    setError(null)
    setErrorCode(null)
    setConnection('live')
  }, [roomId, commit])

  useEffect(() => {
    if (!roomId || !token) {
      sessionRef.current = null
      lastEventId.current = undefined
      browsedOlderRef.current = false
      setSession(null)
      setLoading(false)
      setError(null)
      setErrorCode(null)
      setHasOlderChats(true)
      setLoadingOlderChats(false)
      setConnection('connecting')
      return
    }

    let stopped = false
    let controller: AbortController | null = null
    sessionRef.current = null
    lastEventId.current = undefined
    browsedOlderRef.current = false
    setSession(null)
    setLoading(true)
    setError(null)
    setHasOlderChats(true)
    setLoadingOlderChats(false)
    setConnection('connecting')

    const loop = async () => {
      try {
        const first = await fetchClassroomSession(roomId, token)
        if (stopped) return
        commit(first, true)
        setLoading(false)
        setErrorCode(null)
        setConnection('live')
      } catch (firstError: unknown) {
        if (stopped) return
        setLoading(false)
        setError(messageOf(firstError))
        setErrorCode(firstError instanceof ClassroomClientError ? firstError.code : null)
        setConnection('retrying')
        if (
          firstError instanceof ClassroomClientError &&
          (firstError.status === 401 || firstError.code === 'CLASSROOM_BANNED')
        ) {
          return
        }
      }

      let idleTurns = 0
      while (!stopped) {
        controller = new AbortController()
        try {
          const { changed } = await waitForClassroomChange(roomId, token, controller.signal)
          if (stopped) break
          if (changed) {
            idleTurns = 0
            const next = await fetchClassroomSession(roomId, token, lastEventId.current)
            if (stopped) break
            commit(next, false)
          } else {
            idleTurns += 1
            // The held request already refreshed presence. A periodic snapshot is
            // the recovery path for a doorbell that was missed, not the idle path:
            // fetching the whole room every fifteen seconds was the idle cost.
            if (idleTurns >= 4) {
              idleTurns = 0
              const next = await fetchClassroomSession(roomId, token, lastEventId.current)
              if (stopped) break
              commit(next, false)
            }
          }
          setError(null)
          setErrorCode(null)
          setConnection('live')
        } catch (loopError: unknown) {
          if (stopped) break
          if (loopError instanceof DOMException && loopError.name === 'AbortError') break
          if (
            loopError instanceof ClassroomClientError &&
            (loopError.status === 401 || loopError.code === 'CLASSROOM_BANNED')
          ) {
            setError(loopError.message)
            setErrorCode(loopError.code)
            setConnection('retrying')
            break
          }
          setConnection('retrying')
          setError(messageOf(loopError))
          setErrorCode(loopError instanceof ClassroomClientError ? loopError.code : null)
          await wait(2_500)
          try {
            await heartbeatClassroomRoom(roomId, token)
            const next = await fetchClassroomSession(roomId, token, lastEventId.current)
            if (stopped) break
            commit(next, false)
            setError(null)
            setErrorCode(null)
            setConnection('live')
          } catch {
            // The next turn of the loop tries the doorbell again; a second failure is
            // reported by that turn, not by a second copy of the same message.
          }
        } finally {
          controller = null
        }
      }
    }

    void loop()

    return () => {
      stopped = true
      controller?.abort()
    }
  }, [roomId, token, commit])

  const act = useCallback(
    async (
      action: ClassroomStateAction,
      options?: { silent?: boolean },
    ): Promise<boolean> => {
      const currentToken = tokenRef.current
      if (!roomId || !currentToken) return false
      try {
        const next = await sendClassroomAction(roomId, currentToken, action)
        commit(next, false)
        setError(null)
        setErrorCode(null)
        return true
      } catch (actionError: unknown) {
        if (
          actionError instanceof ClassroomClientError &&
          actionError.status === 409 &&
          actionError.code === 'STALE_VERSION'
        ) {
          try {
            const next = await fetchClassroomSession(roomId, currentToken)
            commit(next, false)
          } catch {
            // The poll loop will retry; the message below still explains the rejection.
          }
        }
        if (!options?.silent) {
          setError(messageOf(actionError))
          setErrorCode(actionError instanceof ClassroomClientError ? actionError.code : null)
        }
        return false
      }
    },
    [roomId, commit],
  )

  const chat = useCallback(
    async (text: string): Promise<boolean> => {
      const currentToken = tokenRef.current
      if (!roomId || !currentToken) return false
      try {
        const { event } = await sendClassroomChat(roomId, currentToken, text)
        setSession((previous) => {
          if (!previous || previous.events.some((entry) => entry.id === event.id)) return previous
          const events: ClassroomEvent[] = [...previous.events, event].sort(
            (left, right) => left.id - right.id,
          )
          lastEventId.current = Math.max(lastEventId.current ?? 0, event.id)
          const chatLimit = browsedOlderRef.current ? MAX_BROWSED_CHAT_EVENTS : MAX_CHAT_EVENTS
          const next = { ...previous, events: boundedEvents(events, chatLimit) }
          sessionRef.current = next
          return next
        })
        return true
      } catch (chatError: unknown) {
        setError(messageOf(chatError))
        setErrorCode(chatError instanceof ClassroomClientError ? chatError.code : null)
        return false
      }
    },
    [roomId],
  )

  const signal = useCallback(
    async (targetId: string | null, payload: ClassroomSignal): Promise<void> => {
      const currentToken = tokenRef.current
      if (!roomId || !currentToken) return
      try {
        await sendClassroomSignal(roomId, currentToken, targetId, payload)
      } catch (signalError: unknown) {
        // A full call is the caller's problem to show; a dropped ICE candidate is not.
        if (
          signalError instanceof ClassroomClientError &&
          signalError.code === 'CLASSROOM_CALL_FULL'
        ) {
          throw signalError
        }
        // Signaling is best-effort by nature: the peer connection reports its own
        // failure, and a dropped ICE candidate is not worth a page-level error.
        console.warn('[classroom] signal failed', signalError)
      }
    },
    [roomId],
  )

  const loadOlderChats = useCallback(async (): Promise<boolean> => {
    const currentToken = tokenRef.current
    const current = sessionRef.current
    if (!roomId || !currentToken || !current || loadingOlderChats) return false
    const oldestChat = current.events.find((event) => event.kind === 'chat')
    if (!oldestChat) {
      setHasOlderChats(false)
      return false
    }
    setLoadingOlderChats(true)
    try {
      const next = await fetchClassroomSession(roomId, currentToken, undefined, oldestChat.id)
      const older = next.events.filter((event) => event.kind === 'chat')
      browsedOlderRef.current = true
      if (older.length === 0) setHasOlderChats(false)
      commit(next, false)
      setError(null)
      setErrorCode(null)
      return older.length > 0
    } catch (loadError: unknown) {
      setError(messageOf(loadError))
      setErrorCode(loadError instanceof ClassroomClientError ? loadError.code : null)
      return false
    } finally {
      setLoadingOlderChats(false)
    }
  }, [roomId, commit, loadingOlderChats])

  const leave = useCallback(async (): Promise<void> => {
    const currentToken = tokenRef.current
    if (!roomId || !currentToken) return
    try {
      await leaveClassroomRoom(roomId, currentToken, 'leave')
    } catch (leaveError: unknown) {
      console.warn('[classroom] leave failed', leaveError)
    }
  }, [roomId])

  const close = useCallback(async (): Promise<void> => {
    const currentToken = tokenRef.current
    if (!roomId || !currentToken) return
    await leaveClassroomRoom(roomId, currentToken, 'close')
  }, [roomId])

  return {
    session,
    loading,
    error,
    errorCode,
    connection,
    refresh,
    act,
    chat,
    signal,
    loadOlderChats,
    loadingOlderChats,
    hasOlderChats,
    leave,
    close,
  }
}
