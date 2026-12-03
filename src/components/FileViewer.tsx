import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, Maximize2, Minus, Plus, X } from 'lucide-react'
import * as pdfjs from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { api, errorMessage } from '../data'
import { fmtSize, kindOf, type FileRow } from '../lib/files'
import { downloadOne } from '../lib/zip'
import { Button, IconButton, Spinner, cx } from './ui'

// Lecteur PDF de Mozilla (pdf.js), dans son propre fil d'exécution
pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker

/**
 * Visionneuse plein écran des pièces du dossier : PDF et plans (pdf.js, zoom jusqu'à 600 %),
 * Word .docx (docx-preview), Excel .xlsx (ExcelJS), images et texte. Les autres formats se téléchargent.
 */
export default function FileViewer({ file, files, onClose, onOpen }: { file: FileRow; files: FileRow[]; onClose: () => void; onOpen: (f: FileRow) => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState<number | null>(null)
  const [info, setInfo] = useState('')
  const kind = kindOf(file)
  const idx = files.findIndex((f) => f.id === file.id)
  const prev = idx > 0 ? files[idx - 1] : null
  const next = idx >= 0 && idx < files.length - 1 ? files[idx + 1] : null

  useEffect(() => {
    let alive = true
    setUrl(null)
    setError(null)
    setZoom(null)
    setInfo('')
    api.fileUrl(file).then(
      (u) => alive && setUrl(u),
      (e) => alive && setError(errorMessage(e)),
    )
    return () => {
      alive = false
    }
  }, [file])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft' && prev && kind !== 'pdf') onOpen(prev)
      if (e.key === 'ArrowRight' && next && kind !== 'pdf') onOpen(next)
    }
    window.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [onClose, onOpen, prev, next, kind])

  const zoomable = kind === 'pdf' || kind === 'image'
  const step = (k: number) => setZoom((z) => Math.min(6, Math.max(0.25, Math.round((z ?? 1) * k * 100) / 100)))

  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col bg-[#11161d] text-white" role="dialog" aria-modal="true" aria-label={file.name}>
      <header className="flex items-center gap-2 border-b border-white/10 bg-[#0b1018] px-2 py-1.5 sm:px-3">
        <IconButton label="Fermer" className="text-white/80 hover:bg-white/10 hover:text-white" onClick={onClose}>
          <X size={18} />
        </IconButton>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.9375rem] font-semibold">{file.name}</p>
          <p className="truncate text-[0.75rem] text-white/55">
            {[file.folder, fmtSize(file.size), info].filter(Boolean).join('  |  ')}
          </p>
        </div>
        {zoomable && (
          <div className="flex items-center gap-0.5 rounded-md bg-white/8 p-0.5">
            <IconButton label="Dézoomer" className="size-8 text-white/80 hover:bg-white/10 hover:text-white" onClick={() => step(1 / 1.25)}>
              <Minus size={16} />
            </IconButton>
            <button type="button" className="num w-12 text-center text-[0.8125rem] text-white/80" onClick={() => setZoom(null)} title="Ajuster à la largeur">
              {zoom ? `${Math.round(zoom * 100)} %` : 'Ajusté'}
            </button>
            <IconButton label="Zoomer" className="size-8 text-white/80 hover:bg-white/10 hover:text-white" onClick={() => step(1.25)}>
              <Plus size={16} />
            </IconButton>
            <IconButton label="Ajuster à la largeur" className="hidden size-8 text-white/80 hover:bg-white/10 hover:text-white sm:inline-flex" onClick={() => setZoom(null)}>
              <Maximize2 size={15} />
            </IconButton>
          </div>
        )}
        <IconButton label="Pièce précédente" className="text-white/80 hover:bg-white/10 hover:text-white" disabled={!prev} onClick={() => prev && onOpen(prev)}>
          <ChevronLeft size={18} />
        </IconButton>
        <IconButton label="Pièce suivante" className="text-white/80 hover:bg-white/10 hover:text-white" disabled={!next} onClick={() => next && onOpen(next)}>
          <ChevronRight size={18} />
        </IconButton>
        <IconButton label="Télécharger" className="text-white/80 hover:bg-white/10 hover:text-white" onClick={() => downloadOne(file).catch((e) => alert(errorMessage(e)))}>
          <Download size={18} />
        </IconButton>
      </header>
      <div className="relative min-h-0 flex-1">
        {error && <Unreadable file={file} message={error} />}
        {!error && !url && <Centered><Spinner /> Ouverture…</Centered>}
        {!error && url && kind === 'pdf' && <PdfView key={file.id} url={url} zoom={zoom} setZoom={setZoom} onInfo={setInfo} onError={setError} />}
        {!error && url && kind === 'image' && <ImageView url={url} zoom={zoom} name={file.name} />}
        {!error && url && kind === 'word' && <DocxView url={url} onError={setError} />}
        {!error && url && kind === 'excel' && <XlsxView url={url} onError={setError} onInfo={setInfo} />}
        {!error && url && kind === 'text' && <TextView url={url} onError={setError} />}
        {!error && url && kind === 'other' && <Unreadable file={file} message="Ce format ne s’affiche pas dans Batimatch." />}
      </div>
    </div>,
    document.body,
  )
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="absolute inset-0 flex items-center justify-center gap-2 text-white/70">{children}</div>
}

function Unreadable({ file, message }: { file: FileRow; message: string }) {
  return (
    <Centered>
      <div className="flex max-w-sm flex-col items-center gap-3 px-6 text-center">
        <p>{message}</p>
        <Button variant="primary" icon={<Download size={16} />} onClick={() => downloadOne(file).catch((e) => alert(errorMessage(e)))}>
          Télécharger {file.name.split('.').pop()?.toUpperCase()}
        </Button>
      </div>
    </Centered>
  )
}

// ————————————————————————— PDF et plans —————————————————————————

function PdfView({ url, zoom, setZoom, onInfo, onError }: { url: string; zoom: number | null; setZoom: (z: number | null) => void; onInfo: (s: string) => void; onError: (e: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [base, setBase] = useState<{ w: number; h: number } | null>(null)
  const [width, setWidth] = useState(800)
  const [current, setCurrent] = useState(1)

  useEffect(() => {
    // Lecture par plages : un gros plan s'affiche sans attendre le téléchargement complet
    const task = pdfjs.getDocument({ url, rangeChunkSize: 1 << 20, disableAutoFetch: true, disableStream: false })
    let alive = true
    task.promise.then(
      async (d) => {
        if (!alive) return
        const p1 = await d.getPage(1)
        const vp = p1.getViewport({ scale: 1 })
        setBase({ w: vp.width, h: vp.height })
        setDoc(d)
      },
      (e) => alive && onError(/password/i.test(String(e)) ? 'Ce PDF est protégé par un mot de passe.' : 'Ce PDF ne s’ouvre pas. Téléchargez-le pour le lire.'),
    )
    return () => {
      alive = false
      task.destroy()
    }
  }, [url, onError])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fit = base ? Math.max(0.1, (width - 32) / base.w) : 1
  const scale = zoom ?? fit

  useEffect(() => {
    if (doc) onInfo(`Page ${current} / ${doc.numPages}`)
  }, [doc, current, onInfo])

  // Ctrl + molette (ou pincement sur pavé tactile) pour zoomer
  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setZoom(Math.min(6, Math.max(0.25, scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1))))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [scale, setZoom])

  return (
    <div ref={box} className="absolute inset-0 overflow-auto bg-[#2a313b]">
      {!doc && (
        <Centered>
          <Spinner /> Chargement du PDF…
        </Centered>
      )}
      {doc && base && (
        <div className="flex min-w-fit flex-col items-center gap-4 p-4">
          {Array.from({ length: doc.numPages }, (_, i) => (
            <PdfPage key={i} doc={doc} n={i + 1} scale={scale} base={base} onVisible={setCurrent} />
          ))}
        </div>
      )}
    </div>
  )
}

/** Limite de pixels d'un canevas (les grands plans A0 dépassent vite) */
const MAX_PIXELS = 16_000_000

function PdfPage({ doc, n, scale, base, onVisible }: { doc: PDFDocumentProxy; n: number; scale: number; base: { w: number; h: number }; onVisible: (n: number) => void }) {
  const holder = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(n <= 2)
  const [size, setSize] = useState(base)

  useEffect(() => {
    const el = holder.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '800px 0px' })
    const seen = new IntersectionObserver(([e]) => e.isIntersecting && onVisible(n), { threshold: 0.5 })
    io.observe(el)
    seen.observe(el)
    return () => {
      io.disconnect()
      seen.disconnect()
    }
  }, [n, onVisible])

  useEffect(() => {
    if (!near || !canvas.current) return
    let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | null = null
    let alive = true
    doc.getPage(n).then((page) => {
      if (!alive || !canvas.current) return
      const vp = page.getViewport({ scale })
      const one = page.getViewport({ scale: 1 })
      setSize({ w: one.width, h: one.height })
      let ratio = Math.min(window.devicePixelRatio || 1, 2)
      if (vp.width * vp.height * ratio * ratio > MAX_PIXELS) ratio = Math.sqrt(MAX_PIXELS / (vp.width * vp.height))
      const c = canvas.current
      c.width = Math.floor(vp.width * ratio)
      c.height = Math.floor(vp.height * ratio)
      task = page.render({ canvas: c, viewport: vp, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined })
      task.promise.catch(() => {})
    })
    return () => {
      alive = false
      task?.cancel()
    }
  }, [near, scale, doc, n])

  return (
    <div ref={holder} className="relative shrink-0 bg-white shadow-[0_8px_30px_rgb(0_0_0/0.45)]" style={{ width: size.w * scale, height: size.h * scale }}>
      {near && <canvas ref={canvas} className="block size-full" />}
      <span className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 translate-y-full pt-1 text-[0.6875rem] text-white/45">{n}</span>
    </div>
  )
}

// ————————————————————————— Images, Word, Excel, texte —————————————————————————

function ImageView({ url, zoom, name }: { url: string; zoom: number | null; name: string }) {
  return (
    <div className="absolute inset-0 overflow-auto bg-[#2a313b]">
      <div className={cx('flex min-h-full min-w-fit items-center justify-center p-4')}>
        <img src={url} alt={name} className={zoom ? 'max-w-none' : 'max-h-full max-w-full object-contain'} style={zoom ? { width: `${zoom * 100}%` } : { maxHeight: 'calc(100dvh - 5rem)' }} />
      </div>
    </div>
  )
}

function useBuffer(url: string, onError: (e: string) => void) {
  const [buf, setBuf] = useState<ArrayBuffer | null>(null)
  useEffect(() => {
    let alive = true
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error())))
      .then((b) => alive && setBuf(b))
      .catch(() => alive && onError('Le fichier n’a pas pu être lu.'))
    return () => {
      alive = false
    }
  }, [url, onError])
  return buf
}

function DocxView({ url, onError }: { url: string; onError: (e: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const buf = useBuffer(url, onError)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!buf || !box.current) return
    let alive = true
    import('docx-preview')
      .then(({ renderAsync }) => renderAsync(buf, box.current!, undefined, { inWrapper: true, ignoreLastRenderedPageBreak: true, breakPages: true }))
      .then(() => alive && setReady(true))
      .catch(() => alive && onError('Ce document Word ne s’affiche pas. Téléchargez-le pour le lire.'))
    return () => {
      alive = false
    }
  }, [buf, onError])
  return (
    <div className="absolute inset-0 overflow-auto bg-[#2a313b] text-black">
      {!ready && (
        <Centered>
          <Spinner /> Mise en page du document…
        </Centered>
      )}
      <div ref={box} className="docx-host" />
    </div>
  )
}

interface Sheet {
  name: string
  widths: number[]
  rows: { text: string; bold: boolean; fill: string | null; num: boolean }[][]
  truncated: boolean
}

const MAX_ROWS = 2000
const MAX_COLS = 60

function XlsxView({ url, onError, onInfo }: { url: string; onError: (e: string) => void; onInfo: (s: string) => void }) {
  const buf = useBuffer(url, onError)
  const [sheets, setSheets] = useState<Sheet[] | null>(null)
  const [active, setActive] = useState(0)

  useEffect(() => {
    if (!buf) return
    let alive = true
    import('exceljs')
      .then(async ({ default: ExcelJS }) => {
        const wb = new ExcelJS.Workbook()
        await wb.xlsx.load(buf)
        const out: Sheet[] = []
        wb.eachSheet((ws) => {
          if (ws.state && ws.state !== 'visible') return
          const cols = Math.min(MAX_COLS, ws.actualColumnCount || ws.columnCount || 0)
          const rows: Sheet['rows'] = []
          const last = Math.min(ws.rowCount, MAX_ROWS)
          for (let r = 1; r <= last; r++) {
            const row = ws.getRow(r)
            const cells: Sheet['rows'][number] = []
            for (let c = 1; c <= cols; c++) {
              const cell = row.getCell(c)
              const fg = (cell.fill as { fgColor?: { argb?: string } } | undefined)?.fgColor?.argb
              cells.push({ text: cell.text ?? '', bold: !!cell.font?.bold, fill: fg && fg.length === 8 ? `#${fg.slice(2)}` : null, num: typeof cell.value === 'number' })
            }
            rows.push(cells)
          }
          const widths = Array.from({ length: cols }, (_, i) => Math.round(Math.min(60, Math.max(6, ws.getColumn(i + 1).width ?? 10)) * 7.5))
          out.push({ name: ws.name, rows, widths, truncated: ws.rowCount > MAX_ROWS })
        })
        if (alive) setSheets(out)
      })
      .catch(() => alive && onError('Ce classeur Excel ne s’affiche pas. Téléchargez-le pour le lire.'))
    return () => {
      alive = false
    }
  }, [buf, onError])

  const sheet = sheets?.[active]
  useEffect(() => {
    if (sheets) onInfo(`${sheets.length} feuille${sheets.length > 1 ? 's' : ''}`)
  }, [sheets, onInfo])

  if (!sheets)
    return (
      <Centered>
        <Spinner /> Lecture du classeur…
      </Centered>
    )
  return (
    <div className="absolute inset-0 flex flex-col bg-white text-ink">
      <div className="min-h-0 flex-1 overflow-auto">
        {sheet && (
          <table className="border-collapse text-[0.8125rem]">
            <tbody>
              {sheet.rows.map((r, i) => (
                <tr key={i}>
                  <th className="sticky left-0 border border-line bg-paper px-1.5 text-right font-normal text-ink-3">{i + 1}</th>
                  {r.map((c, j) => (
                    <td
                      key={j}
                      className={cx('border border-line-2 px-1.5 py-0.5 whitespace-pre-wrap', c.num && 'num text-right', c.bold && 'font-semibold')}
                      style={{ minWidth: sheet.widths[j], maxWidth: sheet.widths[j] * 2, background: c.fill ?? undefined }}
                    >
                      {c.text}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {sheet?.truncated && <p className="p-3 text-[0.8125rem] text-ink-2">Seules les {MAX_ROWS} premières lignes sont affichées : téléchargez le classeur pour le reste.</p>}
      </div>
      {sheets.length > 1 && (
        <nav className="flex shrink-0 gap-1 overflow-x-auto border-t border-line bg-paper px-2 py-1">
          {sheets.map((s, i) => (
            <button key={s.name} type="button" onClick={() => setActive(i)} className={cx('rounded px-2.5 py-1 text-[0.8125rem] whitespace-nowrap', i === active ? 'bg-sheet font-semibold shadow-[var(--shadow-1)]' : 'text-ink-2 hover:text-ink')}>
              {s.name}
            </button>
          ))}
        </nav>
      )}
    </div>
  )
}

function TextView({ url, onError }: { url: string; onError: (e: string) => void }) {
  const [text, setText] = useState<string | null>(null)
  const load = useCallback(() => {
    fetch(url)
      .then((r) => r.text())
      .then(setText, () => onError('Le fichier n’a pas pu être lu.'))
  }, [url, onError])
  useEffect(load, [load])
  return <pre className="absolute inset-0 overflow-auto bg-white p-4 text-[0.8125rem] whitespace-pre-wrap text-ink">{text ?? 'Chargement…'}</pre>
}
