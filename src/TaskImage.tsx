import { useRef, useState } from 'react'
import { ImagePlus, LoaderCircle, X } from 'lucide-react'

// Re-encode the selected frame locally. This keeps camera metadata and the
// original file name off the wire and fits the existing feedback upload limit.
async function prepare(file: File) {
  const image = new Image()
  image.src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
  await image.decode()
  const canvas = document.createElement('canvas')
  for (const edge of [1800, 1200, 800]) {
    const ratio = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio))
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    const result = canvas.toDataURL('image/png')
    if (result.startsWith('data:image/png;base64,') && result.length <= 5_000_000) return result
  }
  throw Error('Image too large')
}

export function useTaskImage(disabled: boolean) {
  const input = useRef<HTMLInputElement>(null)
  const [image, setImage] = useState<string>()
  const [reading, setReading] = useState(false)
  const [error, setError] = useState(false)
  const clear = () => {
    setImage(undefined)
    setError(false)
  }
  async function attach(file?: File) {
    if (!file || disabled || reading) return
    clear()
    setReading(true)
    try {
      setImage(await prepare(file))
    } catch {
      setError(true)
    } finally {
      setReading(false)
    }
  }
  return {
    image,
    reading,
    clear,
    paste(e: React.ClipboardEvent) {
      const file = e.clipboardData.files[0]
      if (file?.type.startsWith('image/')) {
        e.preventDefault()
        void attach(file)
      }
    },
    picker: (
      <>
        <input
          ref={input}
          hidden
          type="file"
          accept="image/*"
          aria-label="Reference image"
          onChange={(e) => {
            void attach(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <button
          type="button"
          className="task-attach"
          aria-label="Attach image"
          title="Attach image"
          disabled={disabled || reading}
          onClick={() => input.current?.click()}
        >
          {reading ? <LoaderCircle className="spin" /> : <ImagePlus />}
        </button>
      </>
    ),
    preview: error ? (
      <p role="alert">Couldn’t open this image. Try a screenshot.</p>
    ) : (
      image && (
        <div className="task-image">
          <img src={image} alt="Attached reference" />
          <button type="button" aria-label="Remove image" disabled={disabled} onClick={clear}>
            <X />
          </button>
        </div>
      )
    ),
  }
}
