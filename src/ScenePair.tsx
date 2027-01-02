import { useEffect, useRef, useState } from 'react'
import { captureUrl, type Scene } from './model'

export function ScenePair({
  run,
  scene,
  playing,
  position,
  onFailure,
}: {
  run: string
  scene: Scene
  playing: boolean
  position: number
  onFailure: () => void
}) {
  const before = useRef<HTMLVideoElement>(null)
  const after = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const a = before.current,
      b = after.current
    if (!a || !b || !playing) return
    let disposed = false
    Promise.all([a.play(), b.play()]).catch(() => {
      if (!disposed) setFailed(true)
    })
    return () => {
      disposed = true
      a.pause()
      b.pause()
    }
  }, [playing, failed])
  useEffect(() => {
    if (failed && playing) onFailure()
  }, [failed, playing, onFailure])
  return (
    <>
      {(['before', 'after'] as const).map((side, i) => {
        const url = captureUrl(run, `scene-${scene.id}`, side)
        const style = { clipPath: i ? 'inset(0 0 0 ' + position + '%)' : 'none' }
        const label = scene.label + ' · ' + side
        return scene.video && !failed ? (
          <video
            key={side}
            ref={i ? after : before}
            aria-label={label}
            muted
            playsInline
            loop
            preload="auto"
            style={style}
            poster={url + '.png'}
            src={url + '.webm'}
            onError={() => setFailed(true)}
            onTimeUpdate={
              i
                ? undefined
                : (e) => {
                    const follower = after.current
                    const time = e.currentTarget.currentTime
                    if (
                      follower &&
                      follower.readyState >= 2 &&
                      Math.abs(time - follower.currentTime) > 0.075
                    )
                      follower.currentTime = time
                  }
            }
          />
        ) : (
          <img key={side} draggable={false} alt={label} style={style} src={url + '.png'} />
        )
      })}
      {failed && (
        <span className="absolute bottom-2 left-2 bg-black p-1 text-white">
          Playback unavailable · Showing stills
        </span>
      )}
    </>
  )
}
