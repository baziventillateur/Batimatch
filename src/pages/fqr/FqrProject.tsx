// FQR d'un projet : le registre (n°, code, objet, destinataires, dates, état) avec ses indicateurs et filtres,
// et les réglages (codification GED, modèles de fiche).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ChevronRight, FileQuestion, FileSpreadsheet, Info, Plus, Settings2, X } from 'lucide-react'
import { api, errorMessage } from '../../data'
import type { FqrProjectInfo } from '../../data/backend'
import { todayIso, fmtFr } from '../../lib/cprd'
import {
  BASE_TEMPLATE,
  DEFAULT_FQR_CODES,
  defaultDueDate,
  fqrKpis,
  fqrRef,
  fqrState,
  matchesFqrFilter,
  partyLabel,
  partyStates,
  waitingByRecipient,
  type FqrFilter,
  type FqrItem,
  type FqrTemplate,
} from '../../lib/fqr'
import { useProjectContext } from '../../lib/projectContext'
import { Button, EmptyState, ErrorBox, Loading, Menu, MenuItem, cx } from '../../components/ui'
import { StateMark } from '../cprd/parts'
import { FqrMark, FqrStatePill } from './parts'
import FqrSettings from './FqrSettings'

export default function FqrProject() {
  const { pid = '' } = useParams()
  const nav = useNavigate()
  const [search, setSearch] = useSearchParams()
  const tab = search.get('tab') === 'reglages' ? 'reglages' : 'registre'
  const today = todayIso()
  const [info, setInfo] = useState<FqrProjectInfo | null | undefined>(undefined)
  const [items, setItems] = useState<FqrItem[] | null>(null)
  const [templates, setTemplates] = useState<FqrTemplate[]>([])
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<FqrFilter | null>(null)
  const [showOld, setShowOld] = useState(false)
  const [creating, setCreating] = useState(false)

  const load = useCallback(() => {
    api.fqrProjects().then(
      (ps) => setInfo(ps.find((p) => p.id === pid) ?? null),
      (e) => setError(errorMessage(e)),
    )
    api.listFqr(pid).then(setItems, (e) => setError(errorMessage(e)))
    api.listFqrTemplates().then(setTemplates, () => {})
  }, [pid])
  useEffect(load, [load])

  const setCtx = useProjectContext((x) => x.set)
  useEffect(() => {
    if (info) setCtx({ pid: info.id, name: info.name, consult: true, cprd: true })
  }, [info, setCtx])

  const k = useMemo(() => fqrKpis(items ?? [], today), [items, today])
  const rows = useMemo(() => (items ?? []).filter((f) => (showOld || !f.replaced_by) && matchesFqrFilter(f, filter, today)), [items, showOld, filter, today])
  const olds = (items ?? []).filter((f) => f.replaced_by).length

  const create = async (t: FqrTemplate) => {
    if (!info) return
    setCreating(true)
    try {
      const next = Math.max(0, ...(items ?? []).map((f) => f.number)) + 1
      const id = await api.createFqr(info.id, t, fqrRef(info.codes ?? DEFAULT_FQR_CODES, next, '1'))
      // Retour demandé sous 8 jours (modifiable sur la fiche)
      await api.saveFqr(id, { due_date: defaultDueDate(today) }, 1).catch(() => {})
      nav(`/fqr/f/${id}`)
    } catch (e) {
      setError(errorMessage(e))
      setCreating(false)
    }
  }

  if (error && !items) return <ErrorBox message={error} onRetry={load} />
  if (info === undefined || !items) return <Loading label="Ouverture des FQR" />
  if (info === null)
    return (
      <EmptyState title="Projet introuvable" action={<Button onClick={() => nav('/fqr')}>Voir mes FQR</Button>}>
        Ce projet n’existe plus, ou vous ne faites pas partie de son équipe.
      </EmptyState>
    )

  const choices = [BASE_TEMPLATE, ...templates]
  return (
    <div className="mx-auto flex max-w-[1100px] flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <Link to="/fqr" className="text-[0.8125rem] text-ink-3 hover:text-ink">
            ‹ FQR
          </Link>
          <h1 className="truncate font-title text-[1.625rem] leading-tight font-bold sm:text-[1.875rem]">{info.name}</h1>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="seg-tabs flex rounded-full border border-line-2 bg-paper p-0.5 text-[0.8125rem]" role="tablist">
            {(['registre', 'reglages'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold', tab === t ? 'bg-sheet text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}
                onClick={() => setSearch(t === 'registre' ? {} : { tab: t }, { replace: true })}
              >
                {t === 'registre' ? (
                  <>
                    <FileQuestion size={13} /> Registre
                  </>
                ) : (
                  <>
                    <Settings2 size={13} /> Réglages
                  </>
                )}
              </button>
            ))}
          </div>
          {tab === 'registre' &&
            items.length > 0 &&
            (choices.length > 1 ? (
              <Menu
                label="Nouvelle FQR"
                wide
                icon={
                  <span className="btn-primary inline-flex h-10 items-center gap-1.5 rounded-[5px] border border-plan-dark/50 bg-plan px-3.5 text-[0.9375rem] font-medium text-sheet">
                    <Plus size={16} /> Nouvelle FQR
                  </span>
                }
              >
                {(close) => (
                  <>
                    <p className="px-3 pt-1 pb-1.5 text-[0.75rem] text-ink-3">Choisir le modèle</p>
                    {choices.map((t) => (
                      <MenuItem key={t.id} onClick={() => (close(), void create(t))}>
                        {t.name}
                      </MenuItem>
                    ))}
                  </>
                )}
              </Menu>
            ) : (
              <Button variant="primary" icon={<Plus size={16} />} disabled={creating} onClick={() => void create(BASE_TEMPLATE)}>
                Nouvelle FQR
              </Button>
            ))}
        </div>
      </div>

      {tab === 'reglages' ? (
        <FqrSettings info={info} templates={templates} onChange={load} />
      ) : (
        <>
          {items.length > 0 && <FqrChips k={k} active={filter} onPick={setFilter} />}
          {items.length > 0 && (
            <WaitingLine items={items} today={today} avgDays={k.avgDays} onExport={() => void import('../../lib/fqrExport').then((m) => m.exportFqrRegister(info.name, items, today))} />
          )}
          {!items.length ? (
            <div className="rounded-lg border border-dashed border-line bg-sheet px-5 py-8 text-center">
              <p className="font-title text-[1.25rem] font-bold">Première FQR</p>
              <p className="mx-auto mt-1 max-w-[52ch] text-[0.875rem] text-ink-2">
                Rédigez la question (constat, documents de référence, images), choisissez les destinataires (maîtrise d’œuvre, maître d’ouvrage…) et envoyez : ils répondent directement dans la fiche.
              </p>
              <Button className="mt-4" variant="primary" icon={<Plus size={16} />} disabled={creating} onClick={() => void create(BASE_TEMPLATE)}>
                Rédiger la FQR N°01
              </Button>
            </div>
          ) : !rows.length ? (
            <p className="rounded-md border border-line-2 bg-sheet px-4 py-6 text-center text-[0.875rem] text-ink-2">
              Aucune FQR dans ce filtre.{' '}
              <button type="button" className="font-semibold text-plan hover:underline" onClick={() => setFilter(null)}>
                Tout afficher
              </button>
            </p>
          ) : (
            <Register rows={rows} today={today} />
          )}
          {olds > 0 && (
            <button type="button" className="justify-self-start text-[0.8125rem] text-ink-3 hover:text-ink" onClick={() => setShowOld((v) => !v)}>
              {showOld ? 'Masquer' : 'Afficher'} les anciens indices ({olds})
            </button>
          )}
        </>
      )}
    </div>
  )
}

/** Qui fait attendre (par destinataire, retards d'abord), délai moyen de réponse, export Excel */
function WaitingLine({ items, today, avgDays, onExport }: { items: FqrItem[]; today: string; avgDays: number | null; onExport: () => void }) {
  const who = useMemo(() => waitingByRecipient(items, today), [items, today])
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  return (
    <div className="grid gap-1.5 text-[0.8125rem]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-2">
        {who.length > 0 && (
          <button type="button" className="font-semibold text-ink hover:text-plan" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            👥 Qui fait attendre ({who.length}) {open ? '▴' : '▾'}
          </button>
        )}
        {avgDays != null && <span className="text-ink-3">⏱ réponse {avgDays < 1 ? 'en moins d’un jour' : `en ${String(avgDays).replace('.', ',')} j`} en moyenne</span>}
        <button type="button" className="ml-auto inline-flex items-center gap-1 text-ink-2 hover:text-plan" onClick={onExport}>
          <FileSpreadsheet size={14} /> Export Excel
        </button>
      </div>
      {open && (
        <ul className="grid gap-1 rounded-md border border-line-2 bg-sheet p-2">
          {(all ? who : who.slice(0, 5)).map((w) => (
            <li key={`${w.who}|${w.party}`} className="flex flex-wrap items-center gap-x-2">
              <b>{w.who}</b>
              <span className="text-[0.75rem] text-ink-3">{partyLabel(w.party)}</span>
              <span className="ml-auto">
                {w.waiting} en attente{w.late > 0 && <b className="text-bad"> dont {w.late} en retard</b>}
              </span>
            </li>
          ))}
          {who.length > 5 && !all && (
            <li>
              <button type="button" className="text-[0.8125rem] font-semibold text-plan hover:underline" onClick={() => setAll(true)}>
                Tout voir ({who.length})
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

/** Réponses rôle par rôle : « NOVE ✓ · DTA ⏳ » (en retard en rouge) */
function PartyStates({ f, today }: { f: FqrItem; today: string }) {
  const ps = partyStates(f, today)
  if (!ps.length) return <span className="text-ink-3">{f.status === 'draft' ? 'Brouillon' : '—'}</span>
  return (
    <span className="inline-flex min-w-0 flex-wrap gap-x-1.5">
      {ps.map((p, i) => (
        <span
          key={i}
          className={cx('whitespace-nowrap', p.state === 'late' && 'font-semibold text-bad', p.state === 'skipped' && 'text-ink-3')}
          title={`${partyLabel(p.party)} : ${{ done: 'répondu', waiting: 'en attente', late: 'en retard', skipped: 'sans objet' }[p.state]}`}
        >
          {p.who} {p.state === 'done' ? '✓' : p.state === 'skipped' ? '–' : '⏳'}
          {i < ps.length - 1 && <span className="text-ink-3"> ·</span>}
        </span>
      ))}
    </span>
  )
}

function CopyCode({ code }: { code: string }) {
  const [ok, setOk] = useState(false)
  if (!code) return null
  return (
    <button
      type="button"
      className="ml-1 rounded px-0.5 text-ink-3 opacity-60 hover:text-plan hover:opacity-100"
      aria-label={`Copier le code ${code}`}
      title="Copier le code (pour la GED)"
      onClick={() => void navigator.clipboard?.writeText(code).then(() => (setOk(true), window.setTimeout(() => setOk(false), 1500)))}
    >
      {ok ? '✓' : '📋'}
    </button>
  )
}

/** Puces d'état : légende et filtre du registre */
export function FqrChips({ k, active, onPick }: { k: ReturnType<typeof fqrKpis>; active: FqrFilter | null; onPick: (f: FqrFilter | null) => void }) {
  const [help, setHelp] = useState(false)
  const chips: { key: FqrFilter; mark: 'late' | 'review' | 'ok' | 'todo'; label: string; n: number; alarm?: boolean }[] = [
    { key: 'late', mark: 'late', label: 'En retard', n: k.late, alarm: true },
    { key: 'waiting', mark: 'review', label: 'En attente', n: k.waiting },
    { key: 'answered', mark: 'ok', label: 'Répondues', n: k.answered },
    { key: 'closed', mark: 'ok', label: 'Clôturées', n: k.closed },
    { key: 'draft', mark: 'todo', label: 'Brouillons', n: k.draft },
  ]
  return (
    <div className="grid gap-1">
      <div className="cprd-stchips flex flex-wrap items-center gap-1" role="group" aria-label="Filtrer par état">
        <button type="button" onClick={() => onPick(null)} aria-pressed={!active} className={cx('cprd-chip', !active && 'is-on')}>
          Toutes <b className="num">{k.total}</b>
        </button>
        {chips.map((c) => {
          const on = active === c.key
          return (
            <button
              key={c.key}
              type="button"
              aria-pressed={on}
              disabled={!c.n && !on}
              onClick={() => onPick(on ? null : c.key)}
              className={cx('cprd-chip', on && 'is-on', on && c.alarm && 'is-bad', !c.n && 'is-zero')}
            >
              <StateMark kind={c.mark} label={c.label} />
              {c.label} <b className={cx('num', c.alarm && c.n ? 'text-bad' : '')}>{c.n}</b>
              {on && <X size={11} aria-hidden />}
            </button>
          )
        })}
        <button type="button" className="grid size-6 place-items-center rounded-full text-ink-3 hover:text-ink" aria-expanded={help} aria-label="Légende" onClick={() => setHelp((h) => !h)}>
          <Info size={14} />
        </button>
      </div>
      {help && (
        <p className="text-[0.75rem] text-ink-3">
          En attente : envoyée, réponses attendues · En retard : date de retour dépassée sans toutes les réponses · Répondue : chaque rôle attendu a répondu · Clôturée : traitée, plus de réponse
          possible.
        </p>
      )}
    </div>
  )
}

function Register({ rows, today }: { rows: FqrItem[]; today: string }) {
  return (
    <>
      {/* Ordinateur : tableau */}
      <div className="hidden overflow-hidden rounded-lg border border-line-2 bg-sheet md:block">
        <table className="w-full text-[0.8438rem]">
          <thead className="bg-paper text-left text-[0.75rem] text-ink-2">
            <tr>
              <th className="w-8 py-2 pl-3" aria-label="État" />
              <th className="py-2 pr-2 font-semibold">N°</th>
              <th className="py-2 pr-2 font-semibold">Code</th>
              <th className="py-2 pr-2 font-semibold">Objet</th>
              <th className="py-2 pr-2 font-semibold">Réponses</th>
              <th className="py-2 pr-2 font-semibold">Émise le</th>
              <th className="py-2 pr-2 font-semibold">Retour pour</th>
              <th className="py-2 pr-3 font-semibold">État</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => {
              const { state } = fqrState(f, today)
              return (
                <tr key={f.id} className={cx('fqr-reg-row border-t border-line-2 hover:bg-paper/60', state === 'late' && 'is-late', state === 'old' && 'opacity-55')}>
                  <td className="py-2 pl-3">
                    <FqrMark f={f} today={today} />
                  </td>
                  <td className="py-2 pr-2 font-semibold whitespace-nowrap">
                    <Link to={`/fqr/f/${f.id}`} className="hover:text-plan">
                      {String(f.number).padStart(2, '0')} <span className="text-[0.75rem] font-normal text-ink-3">ind. {f.indice}</span>
                    </Link>
                  </td>
                  <td className="max-w-[15rem] py-2 pr-2 text-[0.75rem] text-ink-2" title={f.ref}>
                    <span className="flex items-center">
                      <span className="truncate">{f.ref}</span>
                      <CopyCode code={f.ref} />
                    </span>
                  </td>
                  <td className="max-w-[20rem] py-2 pr-2">
                    <Link to={`/fqr/f/${f.id}`} className="line-clamp-1 font-medium hover:text-plan">
                      {f.subject || <i className="text-ink-3">Sans objet</i>}
                    </Link>
                  </td>
                  <td className="max-w-[14rem] py-2 pr-2 text-[0.8125rem] text-ink-2">
                    <PartyStates f={f} today={today} />
                  </td>
                  <td className="py-2 pr-2 whitespace-nowrap text-ink-3 tabular-nums">{f.sent_at ? fmtFr(f.sent_at.slice(0, 10)) : '—'}</td>
                  <td className={cx('py-2 pr-2 whitespace-nowrap tabular-nums', state === 'late' ? 'font-semibold text-bad' : 'text-ink-2')}>{f.due_date ? fmtFr(f.due_date) : '—'}</td>
                  <td className="py-2 pr-3">
                    <FqrStatePill f={f} today={today} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {/* Téléphone : cartes */}
      <ul className="grid gap-1.5 md:hidden">
        {rows.map((f) => {
          const { state } = fqrState(f, today)
          return (
            <li key={f.id}>
              <Link
                to={`/fqr/f/${f.id}`}
                className={cx('fqr-card flex items-center gap-2 rounded-md border border-line-2 bg-sheet px-3 py-2', state === 'late' && 'is-late', state === 'old' && 'opacity-55')}
              >
                <FqrMark f={f} today={today} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[0.75rem] text-ink-3">
                    <b className="text-ink">N°{String(f.number).padStart(2, '0')}</b> ind. {f.indice}
                    {f.due_date && <span className={cx('ml-auto tabular-nums', state === 'late' && 'font-semibold text-bad')}>📅 {fmtFr(f.due_date).slice(0, 5)}</span>}
                  </span>
                  <span className="block truncate text-[0.875rem] font-medium">{f.subject || 'Sans objet'}</span>
                  <span className="flex items-center gap-1.5 text-[0.75rem] text-ink-3">
                    <span className="min-w-0 truncate">{f.recipients.length ? <PartyStates f={f} today={today} /> : 'Pas encore de destinataire'}</span>
                    <span className="ml-auto">
                      <FqrStatePill f={f} today={today} />
                    </span>
                  </span>
                </span>
                <ChevronRight size={15} className="shrink-0 text-ink-3" />
              </Link>
            </li>
          )
        })}
      </ul>
    </>
  )
}
