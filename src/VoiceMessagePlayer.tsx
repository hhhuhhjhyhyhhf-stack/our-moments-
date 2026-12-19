import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react'
import { useRef, useState } from 'react'

function formatTime(seconds: number) {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return `${Math.floor(safeSeconds / 60)}:${String(safeSeconds % 60).padStart(2, '0')}`
}

export function VoiceMessagePlayer({ src, label = 'Voice message' }: { src: string; label?: string }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0

  const togglePlayback = async () => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) {
      try {
        await audio.play()
      } catch (error) {
        console.error('Could not play voice message:', error)
        setPlaying(false)
      }
    } else {
      audio.pause()
    }
  }
  const jump = (seconds: number) => {
    const audio = audioRef.current
    if (audio) audio.currentTime = Math.max(0, Math.min(duration, audio.currentTime + seconds))
  }

  return <div className="voice-player">
    <audio
      ref={audioRef}
      src={src}
      preload="metadata"
      aria-label={label}
      onLoadedMetadata={(event) => setDuration(event.currentTarget.duration || 0)}
      onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
      onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onEnded={() => { setPlaying(false); setCurrentTime(0) }}
      onError={() => { setPlaying(false); console.error('Voice message audio could not be loaded.') }}
    />
    <button type="button" className="voice-player-toggle" onClick={() => void togglePlayback()} aria-label={playing ? 'Pause voice message' : 'Play voice message'}>
      {playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
    </button>
    <div className="voice-player-main">
      <input
        className="voice-player-waveform"
        type="range"
        min={0}
        max={Math.max(duration, 0.1)}
        step={0.1}
        value={Math.min(currentTime, duration || 0)}
        onChange={(event) => {
          const nextTime = Number(event.currentTarget.value)
          if (audioRef.current) audioRef.current.currentTime = nextTime
          setCurrentTime(nextTime)
        }}
        aria-label="Seek voice message"
        aria-valuetext={`${formatTime(currentTime)} of ${formatTime(duration)}`}
        style={{
          backgroundImage: `linear-gradient(to right, var(--orange) ${progress}%, var(--line) ${progress}%), repeating-linear-gradient(90deg, transparent 0 2px, var(--muted) 2px 4px, transparent 4px 7px)`,
          backgroundSize: '100% 2px, auto 55%',
          backgroundPosition: 'center, center',
          backgroundRepeat: 'no-repeat, repeat-x',
        }}
      />
      <div className="voice-player-time"><span>{formatTime(currentTime || duration)}</span><span>{formatTime(duration)}</span></div>
    </div>
    <button type="button" className="voice-player-skip" onClick={() => jump(-5)} aria-label="Go back 5 seconds"><RotateCcw size={14} /></button>
    <button type="button" className="voice-player-skip" onClick={() => jump(5)} aria-label="Go forward 5 seconds"><RotateCw size={14} /></button>
  </div>
}
