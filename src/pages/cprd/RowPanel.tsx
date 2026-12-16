// Fiche d'un document du CPRD : diffusion, visa de chaque intervenant, remarques avec captures collées
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ExternalLink, FileText, ImagePlus, Paperclip, RotateCcw, Send, Trash2, X } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { VISA_LABEL, currentVisa, docState, fmtFr, nextIndice, type CprdNote, type CprdRow, type CprdSheet, type VisaCode } from '../../lib/cprd'
import { Button, Dialog, Spinner, cx } from '../../components/ui'
import { notice } from '../../components/confirm'
import { StatePill } from './parts'
import { setVisa } from './CprdGrid'

const MAX_IMAGES = 8
const MAX_SIZE = 10 * 1024 * 1024
const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })

function NoteImage({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    api.cprdFileUrl(path).then((u) => alive && setUrl(u), () => {})
    return () => {
      alive = false
    }
  }, [path])
  const pdf = /\.pdf$/i.test(path) || path.startsWith('data:application/pdf')
  if (!url) return <span className="block h-16 w-24 animate-pulse rounded-[6px] bg-paper" />
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-[6px] border border-line-2 hover:border-plan" title="Ouvrir en grand">
      {pdf ? (
        <span className="flex h-16 w-24 items-center justify-center gap-1 text-[0.75rem] text-ink-2">
          <FileText size={16} /> PDF
        </span>
      ) : (
        <img src={url} alt="Capture jointe" className="h-16 w-24 object-cover" />
      )}
    </a>
  )
}

const VISA_BTN: Record<Exclude<VisaCode, ''>, string> = {
  VSO: 'border-good text-good bg-good-soft',
  VAO: 'border-good text-good bg-good-soft',
  REF: 'border-bad text-bad bg-bad-soft',
  SO: 'border-line text-ink-2 bg-paper',
}

export function RowPanel({
  row,
  sheet,
  today,
  notes,
  meId,
  onChange,
  onNote,
  onDeleteNote,
  onClose,
}: {
  row: CprdRow
  sheet: CprdSheet
  today: string
  notes: CprdNote[]
  meId: string | undefined
  onChange: (row: CprdRow) => void
  onNote: (n: CprdNote) => void
  onDeleteNote: (id: string) => void
  onClose: () => void
}) {
  const { state, done, needed } = docState(row, sheet.parties, today)
  const [body, setBody] = useState('')
  const [party, setParty] = useState('')
  const [images, setImages] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const previews = useMemo(() => images.map((f) => URL.createObjectURL(f)), [images])
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews])
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [notes.length])

  const add = (files: File[]) => {
    const ok = files.filter((f) => (f.type.startsWith('image/') || f.type === 'application/pdf') && f.size <= MAX_SIZE)
    if (ok.length < files.length) notice('Seules les images et les PDF de 10 Mo au plus peuvent être joints.')
    setImages((xs) => [...xs, ...ok].slice(0, MAX_IMAGES))
  }

  const publish = async () => {
    if (!body.trim() && !images.length) return
    setBusy(true)
    try {
      onNote(await api.addCprdNote({ sheetId: sheet.id, rowId: row.id, party: party || null, body: body.trim(), images }))
      setBody('')
      setImages([])
    } catch (e) {
      notice(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const byParty = (key: string) => notes.filter((n) => n.party === key).length

  return (
    <Dialog open onClose={onClose} wide title={[row.ref, row.title || 'Document sans titre'].filter(Boolean).join(' · ')}>
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.8125rem] text-ink-2">
          <StatePill state={state} extra={state === 'review' ? `${done}/${needed}` : undefined} />
          {row.kind && <span>{row.kind}</span>}
          {row.trigram && <span>Émetteur {row.trigram}</span>}
          {row.indice && <span>Indice {row.indice}</span>}
          {row.planned && <span>Prévu le {fmtFr(row.planned)}</span>}
          {row.sent && <span className="font-medium text-ink">Diffusé le {fmtFr(row.sent)}</span>}
          <span className="ml-auto flex flex-wrap gap-1.5">
            {sheet.ged_url && !row.sent && (
              <a href={sheet.ged_url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-line px-2.5 text-[0.8438rem] font-medium text-ink hover:border-plan hover:text-plan">
                <ExternalLink size={15} /> Diffuser dans la GED
              </a>
            )}
            {!row.sent && (
              <Button size="sm" variant="primary" icon={<Check size={15} />} onClick={() => onChange({ ...row, sent: today })}>
                Marquer diffusé
              </Button>
            )}
            {row.sent && (
              <Button size="sm" icon={<RotateCcw size={15} />} title="Nouvel indice diffusé : les visas repartent de zéro" onClick={() => onChange({ ...row, sent: today, indice: nextIndice(row.indice) })}>
                Rediffuser à l’indice {nextIndice(row.indice)}
              </Button>
            )}
          </span>
        </div>

        <section aria-labelledby="rp-visas" className="grid gap-1">
          <h3 id="rp-visas" className="text-[0.8125rem] font-semibold">
            Retours de visa <span className="font-normal text-ink-3">(cliquez le statut, puis joignez le retour ou une capture)</span>
          </h3>
          <ul className="divide-y divide-line-2 rounded-[8px] border border-line-2">
            {sheet.parties.map((p) => {
              const v = row.visas[p.key]
              const cur = currentVisa(row, p.key)
              const outdated = !!v?.s && !cur
              const n = byParty(p.key)
              return (
                <li key={p.key} className="flex flex-wrap items-center gap-2 px-2.5 py-1.5">
                  <span className="w-12 shrink-0 text-[0.75rem] font-bold text-ink-3">{p.key}</span>
                  <span className="min-w-0 flex-1 truncate text-[0.8438rem]">
                    {p.label}
                    {n > 0 && (
                      <button type="button" className="ml-1.5 text-[0.75rem] text-plan hover:underline" onClick={() => setParty(p.key)}>
                        {n} remarque{n > 1 ? 's' : ''}
                      </button>
                    )}
                  </span>
                  {
                    <span className="flex items-center gap-1">
                      {(['VSO', 'VAO', 'REF', 'SO'] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          title={VISA_LABEL[s]}
                          aria-pressed={v?.s === s}
                          className={cx('h-6 rounded-[4px] border px-1.5 text-[0.7188rem] font-bold', v?.s === s ? VISA_BTN[s] : 'border-line-2 text-ink-3 hover:border-line hover:text-ink')}
                          onClick={() => onChange(setVisa(row, p.key, v?.s === s ? '' : s, today))}
                        >
                          {s}
                        </button>
                      ))}
                      <input
                        type="date"
                        aria-label={`Date du visa ${p.label}`}
                        className="field h-6 w-[8.5rem] px-1.5 py-0 text-[0.75rem]"
                        value={v?.d ?? ''}
                        disabled={!v?.s}
                        onChange={(e) => v?.s && onChange({ ...row, visas: { ...row.visas, [p.key]: { s: v.s, d: e.target.value || null } } })}
                      />
                      <button
                        type="button"
                        title={`Joindre le retour de visa ${p.label} (document ou capture)`}
                        aria-label={`Joindre le retour de visa ${p.label}`}
                        className="grid size-6 place-items-center rounded-[4px] border border-line-2 text-ink-3 hover:border-plan hover:text-plan"
                        onClick={() => {
                          setParty(p.key)
                          fileRef.current?.click()
                        }}
                      >
                        <Paperclip size={13} />
                      </button>
                    </span>
                  }
                  {outdated && <span className="w-full pl-14 text-[0.7188rem] text-ink-3">Visa de l’indice précédent : à reposer pour la nouvelle diffusion.</span>}
                </li>
              )
            })}
          </ul>
        </section>

        <section aria-labelledby="rp-notes" className="grid gap-2">
          <h3 id="rp-notes" className="text-[0.8125rem] font-semibold">
            Remarques
          </h3>
          {notes.length > 0 ? (
            <ul ref={listRef} className="flex max-h-[38vh] flex-col gap-2 overflow-y-auto pr-1">
              {notes.map((n) => (
                <li key={n.id} className="rounded-[8px] border border-line-2 bg-paper/60 px-2.5 py-2">
                  <p className="flex items-center gap-2 text-[0.75rem] text-ink-3">
                    <span className="font-semibold text-ink-2">{n.author_name || 'Quelqu’un'}</span>
                    {n.party && <span className="rounded bg-plan-soft px-1 font-bold text-plan">{n.party}</span>}
                    <span>{when(n.created_at)}</span>
                    {n.author_id === meId && (
                      <button type="button" className="ml-auto text-ink-3 hover:text-bad" aria-label="Supprimer ma remarque" onClick={() => onDeleteNote(n.id)}>
                        <Trash2 size={13} />
                      </button>
                    )}
                  </p>
                  {n.body && <p className="mt-0.5 text-[0.875rem] whitespace-pre-wrap">{n.body}</p>}
                  {n.images.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {n.images.map((p) => (
                        <NoteImage key={p} path={p} />
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[0.8125rem] text-ink-3">Aucune remarque. Les observations des visas, les échanges et les captures se rangent ici.</p>
          )}

          <div className="grid gap-1.5 rounded-[8px] border border-line p-2">
            <textarea
              className="min-h-[3.5rem] w-full resize-y bg-transparent text-[0.875rem] outline-none placeholder:text-ink-3"
              placeholder="Écrire une remarque… Collez une capture avec Ctrl+V."
              value={body}
              maxLength={4000}
              onChange={(e) => setBody(e.target.value)}
              onPaste={(e) => {
                const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
                if (files.length) {
                  e.preventDefault()
                  add(files)
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) publish()
              }}
            />
            {images.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {images.map((f, i) => (
                  <span key={i} className="relative">
                    {f.type.startsWith('image/') ? (
                      <img src={previews[i]} alt="" className="h-14 w-20 rounded-[6px] border border-line-2 object-cover" />
                    ) : (
                      <span className="flex h-14 w-20 items-center justify-center rounded-[6px] border border-line-2 text-[0.75rem] text-ink-2">PDF</span>
                    )}
                    <button type="button" aria-label="Retirer la capture" className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-ink text-sheet" onClick={() => setImages((xs) => xs.filter((_, j) => j !== i))}>
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              <select className="field h-8 w-auto py-0 text-[0.8125rem]" value={party} onChange={(e) => setParty(e.target.value)} aria-label="La remarque concerne">
                <option value="">Remarque générale</option>
                {sheet.parties.map((p) => (
                  <option key={p.key} value={p.key}>
                    Visa {p.key} · {p.label}
                  </option>
                ))}
              </select>
              <Button size="sm" variant="ghost" icon={<ImagePlus size={15} />} onClick={() => fileRef.current?.click()}>
                Joindre
              </Button>
              <input
                ref={fileRef}
                type="file"
                hidden
                multiple
                accept="image/*,application/pdf"
                onChange={(e) => {
                  add([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
              <Button size="sm" variant="primary" className="ml-auto" icon={busy ? <Spinner /> : <Send size={15} />} disabled={busy || (!body.trim() && !images.length)} onClick={publish}>
                Publier
              </Button>
            </div>
          </div>
        </section>
      </div>
    </Dialog>
  )
}
