'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import type { ClassroomController } from '@/hooks/use-classroom'
import { ClassroomClientError } from '@/lib/classroom/client'
import { classroomCallLimit } from '@/lib/classroom/limits'
import type { ClassroomEvent, ClassroomSession, ClassroomSignal } from '@/lib/classroom/types'

const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]

/**
 * TURN is what carries a call when both peers are behind a symmetric NAT, which
 * is common on mobile networks. STUN alone can discover an address but cannot
 * relay through one. The credentials are minted per call by the classroom route
 * rather than baked into the bundle, and the first ICE attempt still uses the
 * direct/STUN path: a relay is only selected when that path fails.
 */

export interface ClassroomMedia {
  inCall: boolean
  joining: boolean
  micOn: boolean
  permissionError: string | null
  localStream: MediaStream | null
  remoteStreams: Record<string, MediaStream>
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
      video: Boolean(event.payload.video),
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

  const inCallRef = useRef(false)
  const micOnRef = useRef(true)
  const iceServersRef = useRef<RTCIceServer[]>(STUN_SERVERS)
  const localStreamRef = useRef<MediaStream | null>(null)
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map())
  const remoteCallsRef = useRef<Set<string>>(new Set())
  const processedSignalsRef = useRef<Set<number>>(new Set())
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const outgoingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const outgoingIceTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const sessionRef = useRef(session)
  const signalRef = useRef(controller.signal)

  useEffect(() => {
    sessionRef.current = session
  }, [session])

  useEffect(() => {
    signalRef.current = controller.signal
  }, [controller.signal])

  useEffect(() => {
    const timers = outgoingIceTimersRef.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  useEffect(() => {
    const stream = localStreamRef.current
    if (!stream || session?.me.micMuted !== true || !micOnRef.current) return
    for (const track of stream.getAudioTracks()) track.enabled = false
    micOnRef.current = false
    setMicOn(false)
    void signalRef.current(null, { type: 'media', audio: false, video: false })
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
        if (peer.connectionState === 'failed' || peer.connectionState === 'closed') {
          remoteCallsRef.current.delete(participantId)
          closePeer(participantId)
        }
      }
      peersRef.current.set(participantId, peer)
      return peer
    },
    [closePeer, flushOutgoingIce, queueOutgoingIce],
  )

  const makeOffer = useCallback(
    async (participantId: string): Promise<void> => {
      if (peersRef.current.has(participantId)) return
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
        const wasKnown = remoteCallsRef.current.has(senderId)
        remoteCallsRef.current.add(senderId)
        if (!inCallRef.current || !localStreamRef.current) return
        if (!wasKnown) {
          await signalRef.current(senderId, {
            type: 'media',
            audio: micOnRef.current,
            video: false,
          })
        }
        if (me.id < senderId) {
          await makeOffer(senderId)
        }
        return
      }

      if (signal.type === 'hangup') {
        remoteCallsRef.current.delete(senderId)
        closePeer(senderId)
        return
      }

      if (!inCallRef.current || !localStreamRef.current) return

      if (signal.type === 'offer') {
        if (me.id < senderId) return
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
    [ensurePeer, makeOffer, flushIce, closePeer],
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
        closePeer(participantId)
      }
    }
    for (const participantId of remoteCallsRef.current) {
      if (me.id < participantId) void makeOffer(participantId)
    }
  }, [inCall, session, makeOffer, closePeer])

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
    remoteCallsRef.current.clear()
    pendingIceRef.current.clear()
    setRemoteStreams({})
    stopLocal()
    inCallRef.current = false
    setInCall(false)
  }, [closePeer, stopLocal])

  const loadTurnServers = useCallback(async (): Promise<void> => {
    const roomId = sessionRef.current?.room.roomId
    if (!roomId || !roomToken) return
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
      }
      const urls = Array.isArray(data.urls)
        ? data.urls.filter((value): value is string => typeof value === 'string' && Boolean(value))
        : []
      if (
        urls.length > 0 &&
        typeof data.username === 'string' &&
        typeof data.credential === 'string'
      ) {
        iceServersRef.current = [
          ...STUN_SERVERS,
          { urls, username: data.username, credential: data.credential },
        ]
      }
    } catch (error: unknown) {
      // The direct/STUN path is the free default; a TURN outage must not stop the
      // call from being attempted where a peer-to-peer route exists.
      console.warn('[classroom] turn credentials unavailable', error)
    }
  }, [roomToken])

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
          video: false,
        })
        inCallRef.current = true
        setInCall(true)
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
  }, [cleanupCall, joining, loadTurnServers])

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
      video: false,
    })
  }, [])

  useEffect(() => {
    const peers = peersRef.current
    const calls = remoteCallsRef.current
    return () => {
      if (inCallRef.current) {
        void signalRef.current(null, { type: 'hangup' })
      }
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
  }, [])

  return {
    inCall,
    joining,
    micOn,
    permissionError,
    localStream,
    remoteStreams,
    joinCall,
    leaveCall,
    toggleMic,
  }
}
