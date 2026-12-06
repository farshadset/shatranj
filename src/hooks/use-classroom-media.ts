'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import type { ClassroomController } from '@/hooks/use-classroom'
import type { ClassroomEvent, ClassroomSession, ClassroomSignal } from '@/lib/classroom/types'

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]

export interface ClassroomMedia {
  inCall: boolean
  joining: boolean
  micOn: boolean
  cameraOn: boolean
  permissionError: string | null
  localStream: MediaStream | null
  remoteStreams: Record<string, MediaStream>
  joinCall: () => Promise<void>
  leaveCall: () => Promise<void>
  toggleMic: () => void
  toggleCamera: () => void
}

function signalOf(event: ClassroomEvent): ClassroomSignal | null {
  const type = event.payload.type
  if (type === 'offer' || type === 'answer') {
    const sdp = event.payload.sdp
    return typeof sdp === 'string' && sdp ? { type, sdp } : null
  }
  if (type === 'ice') {
    const candidate = event.payload.candidate
    if (!candidate || typeof candidate !== 'object') return null
    return { type: 'ice', candidate: candidate as RTCIceCandidateInit }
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
): ClassroomMedia {
  const [inCall, setInCall] = useState(false)
  const [joining, setJoining] = useState(false)
  const [micOn, setMicOn] = useState(true)
  const [cameraOn, setCameraOn] = useState(true)
  const [permissionError, setPermissionError] = useState<string | null>(null)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({})

  const inCallRef = useRef(false)
  const micOnRef = useRef(true)
  const cameraOnRef = useRef(true)
  const localStreamRef = useRef<MediaStream | null>(null)
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map())
  const remoteCallsRef = useRef<Set<string>>(new Set())
  const processedSignalsRef = useRef<Set<number>>(new Set())
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const sessionRef = useRef(session)
  const signalRef = useRef(controller.signal)

  useEffect(() => {
    sessionRef.current = session
  }, [session])

  useEffect(() => {
    signalRef.current = controller.signal
  }, [controller.signal])

  useEffect(() => {
    const stream = localStreamRef.current
    if (!stream) return
    const micBlocked = session?.me.micMuted === true
    const cameraBlocked = session?.me.cameraMuted === true
    let changed = false
    if (micBlocked && micOnRef.current) {
      for (const track of stream.getAudioTracks()) track.enabled = false
      micOnRef.current = false
      setMicOn(false)
      changed = true
    }
    if (cameraBlocked && cameraOnRef.current) {
      for (const track of stream.getVideoTracks()) track.enabled = false
      cameraOnRef.current = false
      setCameraOn(false)
      changed = true
    }
    if (changed) {
      void signalRef.current(null, {
        type: 'media',
        audio: micOnRef.current,
        video: cameraOnRef.current,
      })
    }
  }, [session?.me.micMuted, session?.me.cameraMuted])

  const closePeer = useCallback((participantId: string) => {
    const peer = peersRef.current.get(participantId)
    if (peer) {
      peer.onicecandidate = null
      peer.ontrack = null
      peer.onconnectionstatechange = null
      peer.close()
      peersRef.current.delete(participantId)
    }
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

      const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS })
      for (const track of stream.getTracks()) {
        peer.addTrack(track, stream)
      }
      peer.onicecandidate = (event) => {
        if (!event.candidate) return
        void signalRef.current(participantId, {
          type: 'ice',
          candidate: event.candidate.toJSON() as RTCIceCandidateInit,
        })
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
    [closePeer],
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
            video: cameraOnRef.current,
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
          queue.push(signal.candidate)
          pendingIceRef.current.set(senderId, queue)
          return
        }
        try {
          await peer.addIceCandidate(signal.candidate)
        } catch (error: unknown) {
          console.warn('[classroom] could not add ice', error)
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

  const joinCall = useCallback(async () => {
    if (inCallRef.current || joining) return
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setPermissionError('مرورگر شما از تماس تصویری پشتیبانی نمی‌کند.')
      return
    }
    setJoining(true)
    setPermissionError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' },
      })
      const micBlocked = sessionRef.current?.me.micMuted === true
      const cameraBlocked = sessionRef.current?.me.cameraMuted === true
      if (micBlocked) {
        for (const track of stream.getAudioTracks()) track.enabled = false
      }
      if (cameraBlocked) {
        for (const track of stream.getVideoTracks()) track.enabled = false
      }
      localStreamRef.current = stream
      setLocalStream(stream)
      micOnRef.current = !micBlocked
      cameraOnRef.current = !cameraBlocked
      setMicOn(!micBlocked)
      setCameraOn(!cameraBlocked)
      inCallRef.current = true
      setInCall(true)
      await signalRef.current(null, {
        type: 'media',
        audio: !micBlocked,
        video: !cameraBlocked,
      })
    } catch (error: unknown) {
      console.warn('[classroom] could not open media', error)
      setPermissionError('دسترسی به میکروفون یا دوربین داده نشد. از تنظیمات مرورگر اجازه بدهید.')
    } finally {
      setJoining(false)
    }
  }, [joining])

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
      video: cameraOnRef.current,
    })
  }, [])

  const toggleCamera = useCallback(() => {
    if (sessionRef.current?.me.cameraMuted) return
    const stream = localStreamRef.current
    if (!stream) return
    const enabled = !cameraOnRef.current
    for (const track of stream.getVideoTracks()) track.enabled = enabled
    cameraOnRef.current = enabled
    setCameraOn(enabled)
    void signalRef.current(null, {
      type: 'media',
      audio: micOnRef.current,
      video: enabled,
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
    cameraOn,
    permissionError,
    localStream,
    remoteStreams,
    joinCall,
    leaveCall,
    toggleMic,
    toggleCamera,
  }
}
