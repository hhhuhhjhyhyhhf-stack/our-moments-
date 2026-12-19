import { Camera, CameraOff, Mic, MicOff, PhoneOff } from 'lucide-react'
import { Room, RoomEvent, Track } from 'livekit-client'
import { useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabase'

type CallMediaType = 'audio' | 'video'
type CallTokenResponse = { serverUrl: string; token: string; mediaType: CallMediaType }

function isCallTokenResponse(value: unknown): value is CallTokenResponse {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.serverUrl === 'string'
    && typeof row.token === 'string'
    && (row.mediaType === 'audio' || row.mediaType === 'video')
}

export function LiveKitCall({ callId, mediaType, names, onEnd }: {
  callId: string
  mediaType: CallMediaType
  names: Record<string, string>
  onEnd: () => void
}) {
  const videoGridRef = useRef<HTMLDivElement>(null)
  const audioTracksRef = useRef<HTMLDivElement>(null)
  const roomRef = useRef<Room | null>(null)
  const namesRef = useRef(names)
  const [status, setStatus] = useState('Connecting…')
  const [microphoneEnabled, setMicrophoneEnabled] = useState(true)
  const [cameraEnabled, setCameraEnabled] = useState(mediaType === 'video')
  const [audioBlocked, setAudioBlocked] = useState(false)

  useEffect(() => {
    namesRef.current = names
  }, [names])

  useEffect(() => {
    let active = true
    const room = new Room({ adaptiveStream: true, dynacast: true })
    roomRef.current = room
    const renderTracks = () => {
      if (!active || !videoGridRef.current || !audioTracksRef.current) return
      const videoGrid = videoGridRef.current
      const audioTracks = audioTracksRef.current
      for (const participant of [room.localParticipant, ...room.remoteParticipants.values()]) {
        for (const publication of participant.videoTrackPublications.values()) publication.track?.detach()
        for (const publication of participant.audioTrackPublications.values()) publication.track?.detach()
      }
      videoGrid.replaceChildren()
      audioTracks.replaceChildren()
      const participants = [room.localParticipant, ...room.remoteParticipants.values()]
      for (const participant of participants) {
        const label = participant === room.localParticipant ? 'You' : namesRef.current[participant.identity] || 'Participant'
        for (const publication of participant.videoTrackPublications.values()) {
          const track = publication.track
          if (!track || track.kind !== Track.Kind.Video) continue
          const tile = document.createElement('div')
          tile.className = 'call-video-tile'
          const video = track.attach() as HTMLVideoElement
          video.autoplay = true
          video.playsInline = true
          video.muted = participant === room.localParticipant
          const name = document.createElement('span')
          name.textContent = label
          tile.append(video, name)
          videoGrid.append(tile)
        }
        for (const publication of participant.audioTrackPublications.values()) {
          const track = publication.track
          if (!track || track.kind !== Track.Kind.Audio) continue
          const audio = track.attach() as HTMLAudioElement
          audio.autoplay = true
          audioTracks.append(audio)
        }
      }
    }
    const updateStatus = () => {
      if (room.state === 'reconnecting') setStatus('Reconnecting…')
      else if (room.state === 'connected') setStatus('Connected')
    }
    room
      .on(RoomEvent.TrackSubscribed, renderTracks)
      .on(RoomEvent.TrackUnsubscribed, renderTracks)
      .on(RoomEvent.TrackPublished, renderTracks)
      .on(RoomEvent.TrackUnpublished, renderTracks)
      .on(RoomEvent.ParticipantConnected, renderTracks)
      .on(RoomEvent.ParticipantDisconnected, renderTracks)
      .on(RoomEvent.LocalTrackPublished, renderTracks)
      .on(RoomEvent.LocalTrackUnpublished, renderTracks)
      .on(RoomEvent.Reconnecting, () => setStatus('Reconnecting…'))
      .on(RoomEvent.Reconnected, () => setStatus('Connected'))
      .on(RoomEvent.ConnectionStateChanged, updateStatus)
      .on(RoomEvent.AudioPlaybackStatusChanged, () => setAudioBlocked(!room.canPlaybackAudio))

    const connect = async () => {
      if (!supabase) throw new Error('Authentication is unavailable.')
      const { data, error } = await supabase.auth.getSession()
      if (error || !data.session?.access_token) throw new Error('Sign in again to join this call.')
      const response = await fetch('/api/chat/calls/token', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ callId }),
      })
      const payload: unknown = await response.json()
      if (!response.ok || !isCallTokenResponse(payload)) {
        throw new Error(payload && typeof payload === 'object' && 'message' in payload && typeof payload.message === 'string'
          ? payload.message
          : 'Could not connect to the call service. Please try again.')
      }
      if (!active) return
      await room.connect(payload.serverUrl, payload.token)
      if (!active) {
        await room.disconnect()
        return
      }
      setStatus('Connected')
      await room.localParticipant.setMicrophoneEnabled(true)
      if (!active) {
        await room.disconnect()
        return
      }
      if (mediaType === 'video') {
        try {
          await room.localParticipant.setCameraEnabled(true)
        } catch (error) {
          console.error('Could not enable the camera:', error)
          setCameraEnabled(false)
          setStatus('Connected without camera access')
        }
      }
      renderTracks()
    }
    void connect().catch((error) => {
      console.error('Could not join the LiveKit call:', error)
      if (active) setStatus(error instanceof Error ? error.message : 'Could not connect to this call. Please try again.')
    })

    return () => {
      active = false
      room.removeAllListeners()
      void room.disconnect()
      roomRef.current = null
    }
  }, [callId, mediaType])

  const toggleMicrophone = async () => {
    const room = roomRef.current
    if (!room) return
    try {
      await room.localParticipant.setMicrophoneEnabled(!microphoneEnabled)
      setMicrophoneEnabled((enabled) => !enabled)
    } catch (error) {
      console.error('Could not change microphone state:', error)
      setStatus('Microphone access is unavailable.')
    }
  }
  const toggleCamera = async () => {
    const room = roomRef.current
    if (!room) return
    try {
      await room.localParticipant.setCameraEnabled(!cameraEnabled)
      setCameraEnabled((enabled) => !enabled)
    } catch (error) {
      console.error('Could not change camera state:', error)
      setStatus('Camera access is unavailable.')
    }
  }

  return <div className="livekit-call">
    <p className="livekit-call-status" role="status">{status}</p>
    <div className={`call-video-grid${mediaType === 'audio' ? ' audio-only' : ''}`} ref={videoGridRef} />
    <div className="call-audio-tracks" ref={audioTracksRef} />
    {audioBlocked && <button type="button" className="secondary-btn" onClick={() => { void roomRef.current?.startAudio().then(() => setAudioBlocked(false)) }}>Enable call audio</button>}
    <div className="call-controls">
      <button type="button" className={microphoneEnabled ? 'secondary-btn' : 'danger-btn'} onClick={() => void toggleMicrophone()} aria-label={microphoneEnabled ? 'Mute microphone' : 'Unmute microphone'} title={microphoneEnabled ? 'Mute microphone' : 'Unmute microphone'}>{microphoneEnabled ? <Mic size={17} /> : <MicOff size={17} />}</button>
      {mediaType === 'video' && <button type="button" className={cameraEnabled ? 'secondary-btn' : 'danger-btn'} onClick={() => void toggleCamera()} aria-label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'} title={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}>{cameraEnabled ? <Camera size={17} /> : <CameraOff size={17} />}</button>}
      <button type="button" className="danger-btn" onClick={onEnd} aria-label="End call" title="End call"><PhoneOff size={17} /></button>
    </div>
  </div>
}
