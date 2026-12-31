import { useEffect, useRef } from 'react'
import { views, type View } from './model'

export function Recording({
  id,
  device,
  before = false,
  start = 0,
  onTime,
}: {
  id: string
  device: View
  before?: boolean
  start?: number
  onTime?: (seconds: number) => void
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const base = './api/media/' + id + '/' + device + (before ? '-before' : '-after')
  const { width, height } = views[device]
  useEffect(() => {
    const video = ref.current!
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) video.pause()
    })
    observer.observe(video)
    return () => observer.disconnect()
  }, [base])
  return (
    <video
      ref={ref}
      key={base}
      aria-label={device + (before ? ' before' : ' after') + ' recording'}
      playsInline
      controls
      muted
      preload="metadata"
      poster={base + '.png'}
      src={base + '.webm'}
      style={{ aspectRatio: width + '/' + height }}
      onLoadedMetadata={(event) => {
        if (start) event.currentTarget.currentTime = start
      }}
      onSeeked={(event) => onTime?.(event.currentTarget.currentTime)}
      onPause={(event) => onTime?.(event.currentTarget.currentTime)}
      onTimeUpdate={(event) => onTime?.(event.currentTarget.currentTime)}
    />
  )
}
