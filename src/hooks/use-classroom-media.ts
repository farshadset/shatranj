'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import type { ClassroomController } from '@/hooks/use-classroom'
import { ClassroomClientError } from '@/lib/classroom/client'
import { classroomCallLimit } from '@/lib/classroom/limits'
import type { ClassroomEvent, ClassroomSession, ClassroomSignal } from '@/lib/classroom/types'

const STUN_SERVERS: RTCIceServer[] = [
  {
    urls: [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun2.l.google.com:19302',
      'stun:stun3.l.google.com:19302',
      'stun:stun4.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
      'stun:stun.nextcloud.com:443',
    ],
  },
]

/**
 * TURN is what carries a call when both peers are behind a symmetric NAT, which
 * is common on mobile networks. STUN alone can discover an address but cannot
 * relay through one. The credentials are minted per call by the classroom route
 * rather than baked into the bundle, and the first ICE attempt still uses the
 * direct/STUN path: a relay is only selected when that path fails.
 */

/**
 * Recovery ladder for one peer connection.
 *
 * `disconnected` is usually transient, so it gets a grace window. A `failed`
 * connection is first asked to restart ICE in place; if that does not bring it
 * back the peer is rebuilt from scratch. Backoff keeps a flapping link from
 * flooding the signal table, and the total (~37s) stays under the 45s presence
 * window so a participant who closed their tab is pruned before it can trigger
 * a reload for everyone still in the call.
 */
const PEER_DISCONNECT_GRACE_MS = 4_000
const PEER_RECOVERY_BACKOFF_MS = [2_000, 5_000, 10_000, 20_000] as const
const CALL_WATCHDOG_MS = 3_000
const CALL_STUCK_RELOAD_MS = 50_000
const CALL_RELOAD_GUARD_MS = 120_000
const CALL_REJOIN_PREFIX = 'chillichess.classroom.call-rejoin.'
const CALL_RELOAD_PREFIX = 'chillichess.classroom.call-reload.'

export interface ClassroomMedia {
  inCall: boolean
  joining: boolean
  micOn: boolean
  permissionError: string | null
  localStream: MediaStream | null
  remoteStreams: Record<string, MediaStream>
  remoteAudio: Record<string, boolean>
  joinCall: () => Promise<void>
  leaveCall: () => Promise<void>
  toggleMic: () => void
}

function signalOf(event: ClassroomEvent): ClassroomSignal | null {
  const type = event.payload.type
  if (type === 'offer' || type === 'answer') {
    const sdp = event.payload.sdp
    return typeof sdp === 'string' && sdp ? { type, sdp } : null
  }
  if (type === 'ice') {
    const raw = event.payload.candidates
    if (!Array.isArray(raw)) return null
    const candidates = raw.filter(
      (candidate): candidate is RTCIceCandidateInit =>
        Boolean(candidate) && typeof candidate === 'object',
    )
    return candidates.length > 0 ? { type: 'ice', candidates } : null
  }
  if (type === 'media') {
    return {
      type: 'media',
      audio: Boolean(event.payload.audio),
    }
  }
  if (type === 'hangup') return { type: 'hangup' }
  return null
}

/**
 * The mesh call that runs beside the board.
 *
 * Every participant who joins the call connects to every other participant who is in
 * it. The smaller participant id always makes the offer, which removes the glare that
 * two simultaneous offers would otherwise produce; the larger id waits for it. The
 * first `media` broadcast announces that this tab is in the call, and any peer that
 * hears it replies with its own, so a person who joins late learns who was already
 * there without a roster of calls in the database.
 */
export function useClassroomMedia(
  session: ClassroomSession | null,
  controller: ClassroomController,
  roomToken: string | null,
): ClassroomMedia {
  const [inCall, setInCall] = useState(false)
  const [joining, setJoining] = useState(false)
  const [micOn, setMicOn] = useState(true)
  const [permissionError, setPermissionError] = useState<string | null>(null)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({})
  const [remoteAudio, setRemoteAudio] = useState<Record<string, boolean>>({})

  const inCallRef = useRef(false)
  const micOnRef = useRef(true)
  const iceServersRef = useRef<RTCIceServer[]>(STUN_SERVERS)
  const turnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const turnTtlRef = useRef(0)
  const refreshTurnRef = useRef<() => void>(() => {})
  const localStreamRef = useRef<MediaStream | null>(null)
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map())
  const remoteCallsRef = useRef<Set<string>>(new Set())
  const processedSignalsRef = useRef<Set<number>>(new Set())
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const outgoingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const outgoingIceTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const recoveryAttemptsRef = useRef<Map<string, number>>(new Map())
  const recoveryTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const unhealthySinceRef = useRef<Map<string, number>>(new Map())
  const recoverPeerRef = useRef<(participantId: string, attempt: number) => Promise<void>>(
    async () => {},
  )
  const refreshCallbackRef = useRef<() => Promise<void>>(async () => {})
  const stuckRefreshRequestedRef = useRef<Set<string>>(new Set())
  const reloadRequestedRef = useRef(false)
  const rejoinAttemptedRef = useRef(false)
  const sessionRef = useRef(session)
  const signalRef = useRef(controller.signal)

  useEffect(() => {
    sessionRef.current = session
  }, [session])

  useEffect(() => {
    signalRef.current = controller.signal
  }, [controller.signal])

  useEffect(() => {
    refreshCallbackRef.current = controller.refresh
  }, [controller.refresh])

  useEffect(() => {
    const timers = outgoingIceTimersRef.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const clearTurnTimer = useCallback(() => {
    if (turnTimerRef.current) {
      clearTimeout(turnTimerRef.current)
      turnTimerRef.current = null
    }
  }, [])

  const scheduleTurnRefresh = useCallback(() => {
    clearTurnTimer()
    const ttl = turnTtlRef.current
    if (!inCallRef.current || ttl <= 0) return
    const delay = Math.max(60_000, (ttl - 300) * 1000)
    turnTimerRef.current = setTimeout(() => {
      turnTimerRef.current = null
      refreshTurnRef.current()
    }, delay)
  }, [clearTurnTimer])

  useEffect(() => {
    const stream = localStreamRef.current
    if (!stream || session?.me.micMuted !== true || !micOnRef.current) return
    for (const track of stream.getAudioTracks()) track.enabled = false
    micOnRef.current = false
    setMicOn(false)
    void signalRef.current(null, { type: 'media', audio: false })
  }, [session?.me.micMuted])

  /**
   * Sends the candidates collected for one peer as one signal.
   *
   * A candidate is a few hundred bytes and arrives in bursts; one row and one
   * doorbell per candidate made the database the busiest part of a call. The
   * batch is capped so a pathological burst still fits the signal size limit.
   */
  const flushOutgoingIce = useCallback((participantId: string) => {
    const timer = outgoingIceTimersRef.current.get(participantId)
    if (timer) {
      clearTimeout(timer)
      outgoingIceTimersRef.current.delete(participantId)
    }
    const buffered = outgoingIceRef.current.get(participantId)
    if (!buffered?.length) return
    outgoingIceRef.current.delete(participantId)
    void signalRef.current(participantId, { type: 'ice', candidates: buffered })
  }, [])

  const queueOutgoingIce = useCallback(
    (participantId: string, candidate: RTCIceCandidateInit) => {
      const buffered = outgoingIceRef.current.get(participantId) ?? []
      buffered.push(candidate)
      outgoingIceRef.current.set(participantId, buffered)
      if (buffered.length >= 20) {
        flushOutgoingIce(participantId)
        return
      }
      if (outgoingIceTimersRef.current.has(participantId)) return
      outgoingIceTimersRef.current.set(
        participantId,
        setTimeout(() => flushOutgoingIce(participantId), 250),
      )
    },
    [flushOutgoingIce],
  )

  const clearPeerRecovery = useCallback((participantId: string) => {
    const timer = recoveryTimersRef.current.get(participantId)
    if (timer) {
      clearTimeout(timer)
      recoveryTimersRef.current.delete(participantId)
    }
    recoveryAttemptsRef.current.delete(participantId)
    unhealthySinceRef.current.delete(participantId)
    stuckRefreshRequestedRef.current.delete(participantId)
  }, [])

  /**
   * Last resort when every in-place repair failed.
   *
   * The reload is guarded per tab: if this tab already reloaded recently and the
   * call is still broken, reloading again would only loop. A one-shot flag tells
   * the fresh page to rejoin the call it was in.
   */
  const requestPageReload = useCallback(() => {
    if (reloadRequestedRef.current || typeof window === 'undefined') return
    const roomId = sessionRef.current?.room.roomId
    if (!roomId) return
    reloadRequestedRef.current = true
    try {
      const last = Number(window.sessionStorage.getItem(`${CALL_RELOAD_PREFIX}${roomId}`) ?? 0)
      if (Number.isFinite(last) && last > 0 && Date.now() - last < CALL_RELOAD_GUARD_MS) {
        console.warn('[classroom] call recovery exhausted; reload guard is active')
        return
      }
      window.sessionStorage.setItem(`${CALL_RELOAD_PREFIX}${roomId}`, String(Date.now()))
      window.sessionStorage.setItem(`${CALL_REJOIN_PREFIX}${roomId}`, '1')
    } catch {
      return
    }
    console.warn('[classroom] call could not be recovered; reloading the page')
    window.location.reload()
  }, [])

  const scheduleRecovery = useCallback(
    (participantId: string, immediate = false) => {
      if (!inCallRef.current || !localStreamRef.current) return
      if (!remoteCallsRef.current.has(participantId)) return
      if (recoveryTimersRef.current.has(participantId)) return
      const attempt = recoveryAttemptsRef.current.get(participantId) ?? 0
      if (attempt >= PEER_RECOVERY_BACKOFF_MS.length) return
      recoveryAttemptsRef.current.set(participantId, attempt + 1)
      const delay = immediate ? 0 : PEER_RECOVERY_BACKOFF_MS[attempt]
      const timer = setTimeout(() => {
        recoveryTimersRef.current.delete(participantId)
        void recoverPeerRef.current(participantId, attempt)
      }, delay)
      recoveryTimersRef.current.set(participantId, timer)
    },
    [],
  )

  const closePeer = useCallback((participantId: string) => {
    const peer = peersRef.current.get(participantId)
    if (peer) {
      peer.onicecandidate = null
      peer.ontrack = null
      peer.onconnectionstatechange = null
      peer.close()
      peersRef.current.delete(participantId)
    }
    const timer = outgoingIceTimersRef.current.get(participantId)
    if (timer) {
      clearTimeout(timer)
      outgoingIceTimersRef.current.delete(participantId)
    }
    outgoingIceRef.current.delete(participantId)
    pendingIceRef.current.delete(participantId)
    setRemoteStreams((previous) => {
      if (!(participantId in previous)) return previous
      const next = { ...previous }
      delete next[participantId]
      return next
    })
  }, [])

  const ensurePeer = useCallback(
    (participantId: string): RTCPeerConnection | null => {
      const existing = peersRef.current.get(participantId)
      if (existing) return existing
      const stream = localStreamRef.current
      if (!stream) return null

      const peer = new RTCPeerConnection({ iceServers: iceServersRef.current })
      for (const track of stream.getTracks()) {
        peer.addTrack(track, stream)
      }
      peer.onicecandidate = (event) => {
        if (!event.candidate) {
          flushOutgoingIce(participantId)
          return
        }
        queueOutgoingIce(
          participantId,
          event.candidate.toJSON() as RTCIceCandidateInit,
        )
      }
      peer.ontrack = (event) => {
        const incoming = event.streams[0] ?? new MediaStream([event.track])
        setRemoteStreams((previous) => ({ ...previous, [participantId]: incoming }))
      }
      peer.onconnectionstatechange = () => {
        const state = peer.connectionState
        if (state === 'connected') {
          clearPeerRecovery(participantId)
          return
        }
        if (state === 'disconnected') {
          if (recoveryTimersRef.current.has(participantId)) return
          const timer = setTimeout(() => {
            recoveryTimersRef.current.delete(participantId)
            const current = peersRef.current.get(participantId)
            if (current?.connectionState === 'connected') {
              clearPeerRecovery(participantId)
              return
            }
            scheduleRecovery(participantId, true)
          }, PEER_DISCONNECT_GRACE_MS)
          recoveryTimersRef.current.set(participantId, timer)
          return
        }
        if (state === 'failed' || state === 'closed') {
          scheduleRecovery(participantId)
        }
      }
      peersRef.current.set(participantId, peer)
      return peer
    },
    [clearPeerRecovery, flushOutgoingIce, queueOutgoingIce, scheduleRecovery],
  )

  const makeOffer = useCallback(
    async (participantId: string): Promise<void> => {
      const existing = peersRef.current.get(participantId)
      if (existing) {
        const state = existing.connectionState
        if (state !== 'failed' && state !== 'closed') return
        closePeer(participantId)
      }
      const peer = ensurePeer(participantId)
      if (!peer) return
      try {
        const offer = await peer.createOffer()
        await peer.setLocalDescription(offer)
        if (!peer.localDescription) return
        await signalRef.current(participantId, {
          type: 'offer',
          sdp: peer.localDescription.sdp,
        })
      } catch (error: unknown) {
        console.warn('[classroom] could not offer', participantId, error)
        closePeer(participantId)
      }
    },
    [ensurePeer, closePeer],
  )

  /**
   * Repairs one dead peer connection in place, or rebuilds it from scratch.
   *
   * The smaller id owns negotiation, so only it can restart ICE. The larger id
   * cannot send an offer; it drops its half and sends a targeted hangup followed
   * by a media announcement, which makes the offerer discard its stale peer and
   * negotiate a fresh one. The announcement also re-claims the answerer's seat,
   * which the server released on the hangup signal.
   */
  const recoverPeer = useCallback(
    async (participantId: string, attempt: number): Promise<void> => {
      if (!inCallRef.current || !localStreamRef.current) return
      if (!remoteCallsRef.current.has(participantId)) return
      const me = sessionRef.current?.me
      if (!me) return
      const peer = peersRef.current.get(participantId)
      const state = peer?.connectionState
      if (state === 'connected') {
        clearPeerRecovery(participantId)
        return
      }
      if (peer && attempt === 0 && (state === 'new' || state === 'connecting')) {
        scheduleRecovery(participantId)
        return
      }
      if (peer && attempt === 0 && me.id < participantId && peer.signalingState === 'stable') {
        try {
          const offer = await peer.createOffer({ iceRestart: true })
          await peer.setLocalDescription(offer)
          if (peer.localDescription) {
            await signalRef.current(participantId, {
              type: 'offer',
              sdp: peer.localDescription.sdp,
            })
            scheduleRecovery(participantId)
            return
          }
        } catch (error: unknown) {
          console.warn('[classroom] ice restart failed', participantId, error)
        }
      }
      if (!unhealthySinceRef.current.has(participantId)) {
        unhealthySinceRef.current.set(participantId, Date.now())
      }
      closePeer(participantId)
      try {
        if (me.id < participantId) {
          await makeOffer(participantId)
        } else {
          await signalRef.current(participantId, { type: 'hangup' })
          await signalRef.current(participantId, {
            type: 'media',
            audio: micOnRef.current,
          })
        }
      } catch (error: unknown) {
        console.warn('[classroom] could not recover peer', participantId, error)
      }
      scheduleRecovery(participantId)
    },
    [clearPeerRecovery, closePeer, makeOffer, scheduleRecovery],
  )

  useEffect(() => {
    recoverPeerRef.current = recoverPeer
  }, [recoverPeer])

  const flushIce = useCallback(async (participantId: string, peer: RTCPeerConnection) => {
    const queued = pendingIceRef.current.get(participantId)
    if (!queued) return
    pendingIceRef.current.delete(participantId)
    for (const candidate of queued) {
      try {
        await peer.addIceCandidate(candidate)
      } catch (error: unknown) {
        console.warn('[classroom] could not add queued ice', error)
      }
    }
  }, [])

  const handleSignal = useCallback(
    async (senderId: string, signal: ClassroomSignal): Promise<void> => {
      const me = sessionRef.current?.me
      if (!me || senderId === me.id) return

      if (signal.type === 'media') {
        setRemoteAudio((previous) =>
          previous[senderId] === signal.audio
            ? previous
            : { ...previous, [senderId]: signal.audio },
        )
        const wasKnown = remoteCallsRef.current.has(senderId)
        remoteCallsRef.current.add(senderId)
        if (!inCallRef.current || !localStreamRef.current) return
        if (!wasKnown) {
          await signalRef.current(senderId, {
            type: 'media',
            audio: micOnRef.current,
          })
        }
        if (me.id < senderId) {
          await makeOffer(senderId)
        }
        return
      }

      if (signal.type === 'hangup') {
        remoteCallsRef.current.delete(senderId)
        clearPeerRecovery(senderId)
        setRemoteAudio((previous) => {
          if (!(senderId in previous)) return previous
          const next = { ...previous }
          delete next[senderId]
          return next
        })
        closePeer(senderId)
        return
      }

      if (!inCallRef.current || !localStreamRef.current) return

      if (signal.type === 'offer') {
        if (me.id < senderId) return
        const existing = peersRef.current.get(senderId)
        if (
          existing &&
          (existing.connectionState === 'failed' || existing.connectionState === 'closed')
        ) {
          closePeer(senderId)
        }
        const peer = ensurePeer(senderId)
        if (!peer) return
        try {
          await peer.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
          await flushIce(senderId, peer)
          const answer = await peer.createAnswer()
          await peer.setLocalDescription(answer)
          if (!peer.localDescription) return
          await signalRef.current(senderId, {
            type: 'answer',
            sdp: peer.localDescription.sdp,
          })
        } catch (error: unknown) {
          console.warn('[classroom] could not answer', senderId, error)
          closePeer(senderId)
        }
        return
      }

      if (signal.type === 'answer') {
        const peer = peersRef.current.get(senderId)
        if (!peer || peer.signalingState === 'stable') return
        try {
          await peer.setRemoteDescription({ type: 'answer', sdp: signal.sdp })
          await flushIce(senderId, peer)
        } catch (error: unknown) {
          console.warn('[classroom] could not accept answer', senderId, error)
          closePeer(senderId)
        }
        return
      }

      if (signal.type === 'ice') {
        const peer = peersRef.current.get(senderId)
        if (!peer) return
        if (!peer.remoteDescription) {
          const queue = pendingIceRef.current.get(senderId) ?? []
          queue.push(...signal.candidates)
          pendingIceRef.current.set(senderId, queue)
          return
        }
        for (const candidate of signal.candidates) {
          try {
            await peer.addIceCandidate(candidate)
          } catch (error: unknown) {
            console.warn('[classroom] could not add ice', error)
          }
        }
      }
    },
    [ensurePeer, makeOffer, flushIce, closePeer, clearPeerRecovery],
  )

  useEffect(() => {
    if (!session) return
    for (const event of session.events) {
      if (event.kind !== 'signal' || !event.senderId) continue
      if (event.senderId === session.me.id) continue
      if (processedSignalsRef.current.has(event.id)) continue
      processedSignalsRef.current.add(event.id)
      const signal = signalOf(event)
      if (signal) void handleSignal(event.senderId, signal)
    }
  }, [session, handleSignal])

  useEffect(() => {
    if (!inCall) return
    const me = session?.me
    if (!me) return
    const online = new Set(
      (session?.participants ?? []).filter((entry) => entry.online && entry.id !== me.id).map((entry) => entry.id),
    )
    for (const participantId of [...remoteCallsRef.current]) {
      if (!online.has(participantId)) {
        remoteCallsRef.current.delete(participantId)
        clearPeerRecovery(participantId)
        setRemoteAudio((previous) => {
          if (!(participantId in previous)) return previous
          const next = { ...previous }
          delete next[participantId]
          return next
        })
        closePeer(participantId)
      }
    }
    for (const participantId of remoteCallsRef.current) {
      if (me.id < participantId) void makeOffer(participantId)
    }
  }, [inCall, session, makeOffer, closePeer, clearPeerRecovery])

  const stopLocal = useCallback(() => {
    const stream = localStreamRef.current
    if (stream) {
      for (const track of stream.getTracks()) track.stop()
    }
    localStreamRef.current = null
    setLocalStream(null)
  }, [])

  const cleanupCall = useCallback(() => {
    for (const participantId of [...peersRef.current.keys()]) closePeer(participantId)
    for (const timer of recoveryTimersRef.current.values()) clearTimeout(timer)
    recoveryTimersRef.current.clear()
    recoveryAttemptsRef.current.clear()
    unhealthySinceRef.current.clear()
    reloadRequestedRef.current = false
    remoteCallsRef.current.clear()
    pendingIceRef.current.clear()
    setRemoteStreams({})
    setRemoteAudio({})
    stopLocal()
    clearTurnTimer()
    turnTtlRef.current = 0
    inCallRef.current = false
    setInCall(false)
  }, [clearTurnTimer, closePeer, stopLocal])

  const loadTurnServers = useCallback(async (): Promise<void> => {
    const roomId = sessionRef.current?.room.roomId
    if (!roomId || !roomToken) return
    clearTurnTimer()
    try {
      const response = await fetch(
        `/api/classroom/rooms/${encodeURIComponent(roomId)}/turn`,
        {
          headers: { 'x-classroom-token': roomToken },
          cache: 'no-store',
        },
      )
      if (!response.ok) throw new Error(`turn credentials: ${response.status}`)
      const data = (await response.json()) as {
        urls?: unknown
        username?: unknown
        credential?: unknown
        ttl?: unknown
      }
      const urls = Array.isArray(data.urls)
        ? data.urls.filter((value): value is string => typeof value === 'string' && Boolean(value))
        : []
      if (
        urls.length > 0 &&
        typeof data.username === 'string' &&
        typeof data.credential === 'string'
      ) {
        const ttl =
          typeof data.ttl === 'number' && Number.isFinite(data.ttl) && data.ttl > 0
            ? data.ttl
            : 14_400
        iceServersRef.current = [
          ...STUN_SERVERS,
          { urls, username: data.username, credential: data.credential },
        ]
        turnTtlRef.current = ttl
        scheduleTurnRefresh()
      } else {
        turnTtlRef.current = 0
      }
    } catch (error: unknown) {
      // The direct/STUN path is the free default; a TURN outage must not stop the
      // call from being attempted where a peer-to-peer route exists.
      console.warn('[classroom] turn credentials unavailable', error)
      if (inCallRef.current) {
        clearTurnTimer()
        turnTimerRef.current = setTimeout(() => {
          turnTimerRef.current = null
          refreshTurnRef.current()
        }, 300_000)
      }
    }
  }, [clearTurnTimer, roomToken, scheduleTurnRefresh])

  useEffect(() => {
    refreshTurnRef.current = () => {
      void loadTurnServers()
    }
  }, [loadTurnServers])

  const joinCall = useCallback(async () => {
    if (inCallRef.current || joining) return
    const current = sessionRef.current
    const callLimit = classroomCallLimit(current?.room.maxParticipants)
    const inCallCount =
      current?.participants.filter((entry) => entry.online && entry.inCall).length ?? 0
    if (!current?.me.inCall && inCallCount >= callLimit) {
      setPermissionError(
        `ظرفیت تماس صوتی این کلاس (${callLimit.toLocaleString('fa-IR')} نفر) پر است.`,
      )
      return
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setPermissionError('مرورگر شما از تماس صوتی پشتیبانی نمی‌کند.')
      return
    }
    setJoining(true)
    setPermissionError(null)
    try {
      await loadTurnServers()
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      const micBlocked = sessionRef.current?.me.micMuted === true
      if (micBlocked) {
        for (const track of stream.getAudioTracks()) track.enabled = false
      }
      localStreamRef.current = stream
      setLocalStream(stream)
      micOnRef.current = !micBlocked
      setMicOn(!micBlocked)
      try {
        await signalRef.current(null, {
          type: 'media',
          audio: !micBlocked,
        })
        inCallRef.current = true
        setInCall(true)
        scheduleTurnRefresh()
      } catch (signalError: unknown) {
        cleanupCall()
        throw signalError
      }
    } catch (error: unknown) {
      if (error instanceof ClassroomClientError && error.code === 'CLASSROOM_CALL_FULL') {
        setPermissionError(error.message)
      } else {
        console.warn('[classroom] could not open media', error)
        setPermissionError('دسترسی به میکروفون داده نشد. از تنظیمات مرورگر اجازه بدهید.')
      }
    } finally {
      setJoining(false)
    }
  }, [cleanupCall, joining, loadTurnServers, scheduleTurnRefresh])

  /**
   * Rejoins the call after the reload triggered by `requestPageReload`. The room
   * itself comes back by itself (the seat token is in localStorage); the one-shot
   * session flag is the only thing that says this page load was a call recovery.
   */
  useEffect(() => {
    if (!session || !roomToken || inCall || joining) return
    if (rejoinAttemptedRef.current || typeof window === 'undefined') return
    let pending = false
    try {
      const key = `${CALL_REJOIN_PREFIX}${session.room.roomId}`
      pending = window.sessionStorage.getItem(key) === '1'
      if (pending) window.sessionStorage.removeItem(key)
    } catch {
      return
    }
    if (!pending) return
    rejoinAttemptedRef.current = true
    void joinCall()
  }, [session, roomToken, inCall, joining, joinCall])

  const leaveCall = useCallback(async () => {
    await signalRef.current(null, { type: 'hangup' })
    cleanupCall()
  }, [cleanupCall])

  const toggleMic = useCallback(() => {
    if (sessionRef.current?.me.micMuted) return
    const stream = localStreamRef.current
    if (!stream) return
    const enabled = !micOnRef.current
    for (const track of stream.getAudioTracks()) track.enabled = enabled
    micOnRef.current = enabled
    setMicOn(enabled)
    void signalRef.current(null, {
      type: 'media',
      audio: enabled,
    })
  }, [])

  /**
   * Periodic health check for the call.
   *
   * It reads only the room snapshot already in memory, so it adds no requests:
   * every few seconds it reconciles the local peers with the server's roster
   * (`online && inCall`), re-arms recovery for any peer that is not connected, and
   * drops peers whose participant has left the call. A call that stays
   * unrecoverable past the presence window is handed to the reload path.
   */
  useEffect(() => {
    const timer = setInterval(() => {
      if (!inCallRef.current || !localStreamRef.current) return
      const current = sessionRef.current
      const me = current?.me
      if (!current || !me) return
      const inCallNow = new Set(
        current.participants
          .filter((entry) => entry.id !== me.id && entry.online && entry.inCall)
          .map((entry) => entry.id),
      )
      for (const participantId of inCallNow) {
        if (remoteCallsRef.current.has(participantId)) continue
        remoteCallsRef.current.add(participantId)
        void signalRef
          .current(participantId, {
            type: 'media',
            audio: micOnRef.current,
          })
          .catch((error: unknown) => {
            console.warn('[classroom] could not announce call presence', error)
          })
        if (me.id < participantId) void makeOffer(participantId)
      }
      for (const participantId of [...remoteCallsRef.current]) {
        if (!inCallNow.has(participantId)) {
          remoteCallsRef.current.delete(participantId)
          clearPeerRecovery(participantId)
          setRemoteAudio((previous) => {
            if (!(participantId in previous)) return previous
            const next = { ...previous }
            delete next[participantId]
            return next
          })
          closePeer(participantId)
          continue
        }
        const peer = peersRef.current.get(participantId)
        if (peer?.connectionState === 'connected') {
          unhealthySinceRef.current.delete(participantId)
          stuckRefreshRequestedRef.current.delete(participantId)
          continue
        }
        const since = unhealthySinceRef.current.get(participantId) ?? Date.now()
        unhealthySinceRef.current.set(participantId, since)
        if (Date.now() - since >= CALL_STUCK_RELOAD_MS) {
          if (!stuckRefreshRequestedRef.current.has(participantId)) {
            // Make sure the peer is still in the call on a fresh snapshot before
            // reloading; a stale roster can list someone whose tab is long gone.
            stuckRefreshRequestedRef.current.add(participantId)
            void refreshCallbackRef.current().catch(() => {})
            continue
          }
          requestPageReload()
          return
        }
        if (!peer || peer.connectionState === 'failed' || peer.connectionState === 'closed') {
          scheduleRecovery(participantId)
        }
      }
    }, CALL_WATCHDOG_MS)
    return () => clearInterval(timer)
  }, [clearPeerRecovery, closePeer, makeOffer, requestPageReload, scheduleRecovery])

  useEffect(() => {
    const peers = peersRef.current
    const calls = remoteCallsRef.current
    const recoveryTimers = recoveryTimersRef.current
    return () => {
      if (inCallRef.current) {
        void signalRef.current(null, { type: 'hangup' })
      }
      clearTurnTimer()
      for (const timer of recoveryTimers.values()) clearTimeout(timer)
      recoveryTimers.clear()
      for (const peer of peers.values()) {
        peer.close()
      }
      peers.clear()
      calls.clear()
      const stream = localStreamRef.current
      if (stream) {
        for (const track of stream.getTracks()) track.stop()
      }
      localStreamRef.current = null
    }
  }, [clearTurnTimer])

  return {
    inCall,
    joining,
    micOn,
    permissionError,
    localStream,
    remoteStreams,
    remoteAudio,
    joinCall,
    leaveCall,
    toggleMic,
  }
}
