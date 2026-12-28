import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, PenLine, X } from 'lucide-react'
import { api, errorMessage } from '../data'
import { fmtSize, kindOf, type FileRow } from '../lib/files'
import { downloadOne } from '../lib/zip'
import { embedPdfConfig, imageToPdf, loadEmbedPdf, viewableKind } from '../lib/embedPdf'
import { readCachedDoc, storeCachedDoc } from '../lib/docCache'
import { Button, IconButton, Spinner, cx } from './ui'
import { notice } from './confirm'

/**
 * Visionneuse plein écran des pièces du dossier.
 * PDF, plans et images : la visionneuse de PaceApp (EmbedPDF, moteur PDFium) avec zoom au doigt,
 * recherche dans le texte et vignettes. Word .docx (docx-preview), Excel .xlsx (ExcelJS) et texte
 * gardent leur lecteur. Les autres formats se téléchargent.
 */
export default function FileViewer({
  file,
  files,
  onClose,
  onOpen,
  getUrl = (f) => api.fileUrl(f),
  container,
  onEdit,
  onDownload,
}: {
  /** PDF ou image modifiable : bouton « Annoter » (éditeur repris de PaceApp) */
  onEdit?: (f: FileRow) => void
  /** Téléchargement depuis un autre stockage que les pièces du dossier */
  onDownload?: (f: FileRow) => void
  file: FileRow
  files: FileRow[]
  onClose: () => void
  onOpen: (f: FileRow) => void
  /** Lien de lecture : pièces du dossier par défaut, autre stockage sinon (pièces jointes des mails reçus) */
  getUrl?: (f: FileRow) => Promise<string>
  /** Où afficher la visionneuse : dans une fenêtre modale ouverte, sinon elle passerait dessous */
  container?: Element | null
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState('')
  const kind = kindOf(file)
  const idx = files.findIndex((f) => f.id === file.id)
  const prev = idx > 0 ? files[idx - 1] : null
  const next = idx >= 0 && idx < files.length - 1 ? files[idx + 1] : null

  useEffect(() => {
    let alive = true
    setUrl(null)
    setError(null)
    setInfo('')
    getUrl(file).then(
      (u) => alive && setUrl(u),
      (e) => alive && setError(errorMessage(e)),
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- le lien ne dépend que du fichier ouvert
  }, [file])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      // Dans un PDF, les flèches servent à la visionneuse
      if (e.key === 'ArrowLeft' && prev && kind !== 'pdf' && kind !== 'image') onOpen(prev)
      if (e.key === 'ArrowRight' && next && kind !== 'pdf' && kind !== 'image') onOpen(next)
    }
    window.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [onClose, onOpen, prev, next, kind])

  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col bg-[#11161d] text-white" role="dialog" aria-modal="true" aria-label={file.name}>
      <header className="flex items-center gap-2 border-b border-white/10 bg-[#0b1018] px-2 py-1.5 sm:px-3">
        <IconButton label="Fermer" className="text-white/80 hover:bg-white/10 hover:text-white" onClick={onClose}>
          <X size={18} />
        </IconButton>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.9375rem] font-semibold">{file.name}</p>
          <p className="truncate text-[0.75rem] text-white/55">
            {[file.folder, file.size > 0 && fmtSize(file.size), info].filter(Boolean).join('  |  ')}
          </p>
        </div>
        {onEdit && (kind === 'pdf' || kind === 'image') && (
          <button
            type="button"
            title="Annoter : stylo, surligneur, texte"
            aria-label="Annoter"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-plan px-2.5 text-[0.8125rem] font-semibold text-white hover:bg-plan-dark"
            onClick={() => onEdit(file)}
          >
            <PenLine size={14} /> Annoter
          </button>
        )}
        {(files.length > 1 || prev || next) && (
          <>
            <IconButton label="Pièce précédente" className="text-white/80 hover:bg-white/10 hover:text-white" disabled={!prev} onClick={() => prev && onOpen(prev)}>
              <ChevronLeft size={18} />
            </IconButton>
            <IconButton label="Pièce suivante" className="text-white/80 hover:bg-white/10 hover:text-white" disabled={!next} onClick={() => next && onOpen(next)}>
              <ChevronRight size={18} />
            </IconButton>
          </>
        )}
        <IconButton label="Télécharger" className="text-white/80 hover:bg-white/10 hover:text-white" onClick={() => (onDownload ? onDownload(file) : downloadOne(file).catch((e) => notice(errorMessage(e))))}>
          <Download size={18} />
        </IconButton>
      </header>
      <div className="relative min-h-0 flex-1">
        {error && <Unreadable file={file} message={error} />}
        {!error && !url && <Centered><Spinner /> Ouverture…</Centered>}
        {!error && url && (kind === 'pdf' || kind === 'image') && <DocSurface key={file.id} file={file} url={url} onInfo={setInfo} onError={setError} />}
        {!error && url && kind === 'word' && <DocxView url={url} onError={setError} />}
        {!error && url && kind === 'excel' && <XlsxView url={url} onError={setError} onInfo={setInfo} />}
        {!error && url && kind === 'text' && <TextView url={url} onError={setError} />}
        {!error && url && kind === 'other' && <Unreadable file={file} message="Ce format ne s’affiche pas dans Batimatch." />}
      </div>
    </div>,
    container ?? document.body,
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
        <Button variant="primary" icon={<Download size={16} />} onClick={() => downloadOne(file).catch((e) => notice(errorMessage(e)))}>
          Télécharger {file.name.split('.').pop()?.toUpperCase()}
        </Button>
      </div>
    </Centered>
  )
}

// ————————————————————————— PDF, plans et images (visionneuse PaceApp) —————————————————————————

/** Au-delà, la pièce n'est pas gardée dans le cache de l'appareil (gros plans) */
const CACHE_MAX_BYTES = 40 * 1024 * 1024

/** Téléchargement avec progression : les plans lourds affichent un pourcentage */
async function fetchWithProgress(url: string, onProgress: (ratio: number) => void): Promise<Blob> {
  const res = await fetch(url)
  if (!res.ok) throw new Error('FILE_UNAVAILABLE')
  const total = Number(res.headers.get('content-length')) || 0
  if (!res.body || !total) return res.blob()
  const reader = res.body.getReader()
  const chunks: BlobPart[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    got += value.byteLength
    onProgress(got / total)
  }
  return new Blob(chunks, { type: res.headers.get('content-type') ?? '' })
}

function DocSurface({ file, url, onInfo, onError }: { file: FileRow; url: string; onInfo: (s: string) => void; onError: (e: string) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<'loading' | 'ready'>('loading')
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    let cancelled = false
    let viewer: HTMLElement | null = null
    const el = host.current
    setPhase('loading')
    setProgress(0)
    void (async () => {
      const engine = loadEmbedPdf()
      let blob = await readCachedDoc(file.path)
      if (!blob) {
        blob = await fetchWithProgress(url, (r) => !cancelled && setProgress(r))
        if (blob.size <= CACHE_MAX_BYTES) void storeCachedDoc(file.path, blob)
      }
      if (cancelled) return
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const kind = viewableKind(bytes, file.name)
      if (kind === 'other') throw new Error('UNSUPPORTED')
      const pdf = kind === 'pdf' ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : await imageToPdf(blob, bytes)
      const runtime = await engine
      if (cancelled || !el) return
      const dark = document.documentElement.classList.contains('dark')
      viewer = runtime.initViewer({ target: el, ...embedPdfConfig(pdf as ArrayBuffer, 'fr', dark) })
      onInfo(kind === 'image' ? 'Image' : '')
      setPhase('ready')
    })().catch((e) => {
      console.warn('[visionneuse]', e)
      if (!cancelled) onError(e instanceof Error && e.message === 'UNSUPPORTED' ? 'Ce format ne s’affiche pas dans Batimatch.' : 'La pièce ne s’ouvre pas. Téléchargez-la pour la lire.')
    })
    return () => {
      cancelled = true
      viewer?.remove()
      el?.replaceChildren()
    }
  }, [file.path, file.name, url, onInfo, onError])

  return (
    <div className="absolute inset-0 bg-white">
      <div ref={host} className="absolute inset-0 [&>*]:block [&>*]:h-full [&>*]:w-full" />
      {phase === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#11161d] text-white/75">
          <span className="flex items-center gap-2">
            <Spinner /> {progress > 0 && progress < 1 ? `Téléchargement ${Math.round(progress * 100)} %` : 'Ouverture…'}
          </span>
          {progress > 0 && progress < 1 && (
            <span className="h-1 w-48 overflow-hidden rounded-full bg-white/15">
              <span className="block h-full bg-[#f8e04e]" style={{ width: `${progress * 100}%` }} />
            </span>
          )}
          {file.size > 30 * 1024 * 1024 && <span className="text-[0.8125rem] text-white/50">Plan lourd ({fmtSize(file.size)}) : l’ouverture peut prendre un moment.</span>}
        </div>
      )}
    </div>
  )
}

// ————————————————————————— Word, Excel, texte —————————————————————————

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
