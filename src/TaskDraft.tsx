import { useRef, useState, type ComponentProps } from 'react'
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

type Attachment =
  { status: 'empty' | 'reading' | 'error'; image?: never } | { status: 'ready'; image: string }

export function useTaskDraft(busy: boolean, optional = false, marked = false) {
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [{ status, image }, set] = useState<Attachment>({ status: 'empty' })
  const reading = status === 'reading'
  const clearImage = () => set({ status: 'empty' })
  async function attach(file?: File) {
    if (!file || busy || reading) return
    set({ status: 'reading' })
    try {
      set({ status: 'ready', image: await prepare(file) })
    } catch {
      set({ status: 'error' })
    }
  }
  const field: ComponentProps<'textarea'> = {
    value: text,
    readOnly: busy,
    required: !optional,
    maxLength: 32000,
    onChange: (e) => setText(e.currentTarget.value),
    onKeyDown(e) {
      if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.shiftKey) return
      if (e.metaKey || e.ctrlKey || (!e.altKey && matchMedia('(pointer: fine)').matches)) {
        e.preventDefault()
        if (!e.repeat) e.currentTarget.form?.requestSubmit()
      }
    },
    onPaste(e) {
      const file = e.clipboardData.files[0]
      if (file?.type.startsWith('image/')) {
        e.preventDefault()
        if (!marked) void attach(file)
      }
    },
  }
  return {
    field,
    body: { text, image },
    disabled: busy || reading || (marked && text.length > 1200) || (!optional && !text.trim()),
    clear() {
      setText('')
      clearImage()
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
          disabled={busy || reading}
          onClick={() => input.current?.click()}
        >
          {reading ? <LoaderCircle className="spin" /> : <ImagePlus />}
        </button>
      </>
    ),
    preview:
      status === 'error' ? (
        <p role="alert">Couldn’t open this image. Try a screenshot.</p>
      ) : (
        image && (
          <div className="task-image">
            <img src={image} alt="Attached reference" />
            <button type="button" aria-label="Remove image" disabled={busy} onClick={clearImage}>
              <X />
            </button>
          </div>
        )
      ),
  }
}
