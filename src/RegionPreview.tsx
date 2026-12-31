import { useRef, type PointerEvent } from 'react'
import { views, type Region } from './model'

type Point = { x: number; y: number }
const clamp = (n: number, max: number) => Math.max(0, Math.min(n, max))

export function RegionPreview({
  id,
  device,
  region,
  onChange,
}: {
  id: string
  device: Region['device']
  region?: Region
  onChange?: (region: Region) => void
}) {
  const { width, height } = views[device]
  const origin = useRef<Point | null>(null)

  function point(e: PointerEvent<HTMLButtonElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: clamp(Math.round(((e.clientX - rect.left) / rect.width) * width), width),
      y: clamp(Math.round(((e.clientY - rect.top) / rect.height) * height), height),
    }
  }

  // A tap gives a small target even when a precise drag is difficult.
  function target({ x, y }: Point): Region {
    return {
      device,
      x: clamp(x - 48, width - 96),
      y: clamp(y - 36, height - 72),
      width: 96,
      height: 72,
    }
  }

  function draw(event: PointerEvent<HTMLButtonElement>) {
    const start = origin.current
    if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    const end = point(event)
    const w = Math.abs(start.x - end.x)
    const h = Math.abs(start.y - end.y)
    onChange?.(
      w < 5 || h < 5
        ? target(start)
        : {
            device,
            x: Math.min(start.x, end.x),
            y: Math.min(start.y, end.y),
            width: w,
            height: h,
          },
    )
  }
  const image = (
    <>
      <img
        draggable={false}
        src={'./api/media/' + id + '/' + device + '-after.png'}
        alt={device + ' candidate screenshot'}
      />
      {region && (
        <span
          className="region-box"
          style={{
            left: (region.x / width) * 100 + '%',
            top: (region.y / height) * 100 + '%',
            width: (region.width / width) * 100 + '%',
            height: (region.height / height) * 100 + '%',
          }}
        />
      )}
    </>
  )
  const orientation = device === 'mobile' ? 'mobile' : 'desktop'
  const layout = { aspectRatio: width + '/' + height }
  if (!onChange)
    return (
      <div className={'region-image ' + orientation} style={layout}>
        {image}
      </div>
    )
  return (
    <button
      type="button"
      className={'region-image ' + orientation}
      style={layout}
      aria-label="Mark a region on the screenshot"
      aria-description="Drag or tap to select an area. Use arrow keys to move it and Shift with arrow keys to resize."
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        origin.current = point(e)
        draw(e)
      }}
      onPointerMove={draw}
      onPointerUp={(e) => {
        draw(e)
        origin.current = null
      }}
      onLostPointerCapture={() => {
        origin.current = null
      }}
      onClick={(e) => {
        if (e.detail === 0) onChange(target({ x: width / 2, y: height / 2 }))
      }}
      onKeyDown={(e) => {
        const dx = e.key === 'ArrowRight' ? 8 : e.key === 'ArrowLeft' ? -8 : 0
        const dy = e.key === 'ArrowDown' ? 8 : e.key === 'ArrowUp' ? -8 : 0
        if (!dx && !dy) return
        e.preventDefault()
        const box = region ?? target({ x: width / 2, y: height / 2 })
        onChange(
          e.shiftKey
            ? {
                ...box,
                width: Math.max(5, clamp(box.width + dx, width - box.x)),
                height: Math.max(5, clamp(box.height + dy, height - box.y)),
              }
            : {
                ...box,
                x: clamp(box.x + dx, width - box.width),
                y: clamp(box.y + dy, height - box.height),
              },
        )
      }}
    >
      {image}
    </button>
  )
}
