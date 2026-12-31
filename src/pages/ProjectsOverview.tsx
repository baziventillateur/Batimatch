// Accueil de l'acheteur : tous les projets avec leurs indicateurs (consultations, CPRD, FQR), pour voir où agir avant d'entrer
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ClipboardList, FileQuestion, FolderKanban, Lock } from 'lucide-react'
import { fmtShort } from '../lib/cprd'
import type { ProjectOverview } from '../lib/overview'
import { cx } from '../components/ui'
import { DocBar } from './cprd/parts'

type Tone = 'bad' | 'warn' | 'plan' | 'good' | 'mute'
const TONE: Record<Tone, string> = { bad: 'bg-bad-soft text-bad', warn: 'bg-warn-soft text-warn', plan: 'bg-plan-soft text-plan', good: 'bg-good-soft text-good', mute: 'bg-paper text-ink-3' }
const Chip = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className={cx('num inline-flex items-center rounded-full px-1.5 py-px text-[0.7188rem] font-semibold whitespace-nowrap', TONE[tone])}>{children}</span>
)
const s = (n: number) => (n > 1 ? 's' : '')

/** Bandeau : le total de ce qui attend, tous projets confondus (hors exemples) */
export function GlobalStrip({ list }: { list: ProjectOverview[] }) {
  const sum = (fn: (p: ProjectOverview) => number) => list.reduce((n, p) => n + fn(p), 0)
  const tiles = [
    { n: sum((p) => p.cprd?.late ?? 0), label: 'docs en retard', tool: 'CPRD', tone: 'text-bad' },
    { n: sum((p) => p.cprd?.review ?? 0), label: 'en visa', tool: 'CPRD', tone: 'text-plan' },
    { n: sum((p) => p.cprd?.refused ?? 0), label: 'refusés', tool: 'CPRD', tone: 'text-bad' },
    { n: sum((p) => p.fqr?.late ?? 0), label: 'en retard', tool: 'FQR', tone: 'text-bad' },
    { n: sum((p) => (p.fqr ? p.fqr.waiting - p.fqr.late : 0)), label: 'en attente', tool: 'FQR', tone: 'text-plan' },
    { n: sum((p) => p.fqr?.answered ?? 0), label: 'à clôturer', tool: 'FQR', tone: 'text-warn' },
  ]
  return (
    <dl className="panel grid grid-cols-3 gap-px overflow-hidden bg-line-2 sm:grid-cols-6" aria-label="Tous projets confondus">
      {tiles.map((t) => (
        <div key={t.tool + t.label} className="flex items-center gap-2 bg-sheet px-2.5 py-2 sm:px-3">
          <dd className={cx('num text-[1.375rem] leading-none font-bold', t.n ? t.tone : 'text-ink-3')}>{t.n}</dd>
          <dt className="min-w-0 text-[0.75rem] leading-tight text-ink-2">
            <b className="block text-ink">{t.tool}</b>
            {t.label}
          </dt>
        </div>
      ))}
    </dl>
  )
}

function Row({ to, icon, name, empty, children }: { to: string; icon: ReactNode; name: string; empty?: string | false; children?: ReactNode }) {
  return (
    <li>
      <Link to={to} className="group/row flex min-h-9 items-center gap-2 px-3.5 py-1.5 pl-4 hover:bg-paper sm:px-4 sm:pl-5">
        <span className="flex w-[6.25rem] shrink-0 items-center gap-1.5 text-[0.8125rem] font-semibold text-ink-2 group-hover/row:text-plan">
          {icon} {name}
        </span>
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 text-[0.7813rem] text-ink-2">{empty ? <span className="text-ink-3">{empty}</span> : children}</span>
        <ArrowRight size={13} className="shrink-0 text-ink-3 opacity-40 group-hover/row:text-plan group-hover/row:opacity-100" aria-hidden />
      </Link>
    </li>
  )
}

function Card({ p, partial }: { p: ProjectOverview; partial: boolean }) {
  const project = p.item?.project
  const home = p.item ? `/p/${p.id}` : p.cprd || !p.fqr ? `/cprd/p/${p.id}` : `/fqr/p/${p.id}`
  const c = p.cprd
  const f = p.fqr
  // « À jour » seulement s'il y a vraiment quelque chose de suivi, et rien qui coince
  const clean = !partial && !p.actions && !c?.beyond && !!(c?.total || f?.sent)
  const none = (text: string) => (partial ? 'Non chargé' : text)
  return (
    <li className="panel relative flex min-w-0 flex-col overflow-hidden">
      <span aria-hidden className={cx('absolute inset-y-0 left-0 w-1', p.actions ? 'bg-bad' : project?.locked_at ? 'bg-warn' : p.example ? 'bg-plan/50' : 'bg-plan')} />
      <Link to={home} className="group flex items-start gap-2 px-3.5 pt-3 pb-2 pl-4 sm:px-4 sm:pl-5">
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-[1.0625rem] leading-tight font-semibold break-words group-hover:text-plan">{p.name}</span>
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-[0.7813rem] text-ink-3">
            {project?.locked_at && (
              <span className="inline-flex items-center gap-1 font-semibold text-warn">
                <Lock size={11} /> Verrouillé
              </span>
            )}
            {!p.item && <span className="font-semibold text-plan">👥 Équipe</span>}
            {p.reference && <span className="min-w-0 truncate">{p.reference}</span>}
            {project && !project.is_example && (
              <span className="num tracking-[0.08em]" title="Code du projet, à donner aux entreprises consultées">
                · {project.access_code}
              </span>
            )}
          </span>
        </span>
        {p.actions > 0 ? <Chip tone="bad">⚠️ {p.actions} à traiter</Chip> : clean && <Chip tone="good">✓ À jour</Chip>}
      </Link>
      <ul className="mt-auto divide-y divide-line-2 border-t border-line-2">
        {p.item && (
          <Row to={`/p/${p.id}`} icon={<ClipboardList size={14} />} name="Consultation" empty={!p.lots && 'Aucun lot'}>
            <span>
              <b className="num text-ink">{p.lots}</b> lot{s(p.lots)} · <b className="num text-ink">{p.offers}</b> offre{s(p.offers)}
            </span>
            {p.nextDue != null && <Chip tone={p.nextDue <= 3 ? 'warn' : 'plan'}>{p.nextDue === 0 ? 'remise ce soir' : `remise J−${p.nextDue}`}</Chip>}
          </Row>
        )}
        <Row
          to={`/cprd/p/${p.id}`}
          icon={<FolderKanban size={14} />}
          name="CPRD"
          empty={!c ? none(p.mineOnly ? 'Aucune entreprise affectée' : 'Pas encore démarré') : !c.total && !c.toValidate && `${c.companies} entreprise${s(c.companies)}, aucun document`}
        >
          {c && (
            <>
              {p.mineOnly && <span title="Vous voyez les entreprises dont vous êtes responsable">👤 Mes entreprises</span>}
              <span className="flex items-center gap-1.5 whitespace-nowrap" title={`${c.ok} document${s(c.ok)} visé${s(c.ok)} sur ${c.total}, ${c.companies} entreprise${s(c.companies)}`}>
                <span className="w-10 shrink-0 sm:w-16">
                  <DocBar k={c} />
                </span>
                <span>
                  <b className="num text-ink">{c.ok}</b>/{c.total} visés
                </span>
              </span>
              {c.late > 0 && <Chip tone="bad">{c.late} en retard</Chip>}
              {c.refused > 0 && (
                <Chip tone="bad">
                  {c.refused} refusé{s(c.refused)}
                </Chip>
              )}
              {c.review > 0 && <Chip tone="plan">{c.review} en visa</Chip>}
              {c.beyond > 0 && <Chip tone="warn">{c.beyond} hors délai</Chip>}
              {c.toValidate > 0 && <Chip tone="warn">{c.toValidate} CPRD à valider</Chip>}
              {!c.late && c.next && <span className="text-ink-3">prochain le {fmtShort(c.next)}</span>}
            </>
          )}
        </Row>
        {p.hasFqr && (
          <Row to={`/fqr/p/${p.id}`} icon={<FileQuestion size={14} />} name="FQR" empty={!f && none('Aucune FQR')}>
            {f && (
              <>
                <span>
                  <b className="num text-ink">{f.total}</b> FQR
                </span>
                {f.late > 0 && <Chip tone="bad">{f.late} en retard</Chip>}
                {f.waiting - f.late > 0 && <Chip tone="plan">{f.waiting - f.late} en attente</Chip>}
                {f.answered > 0 && <Chip tone="warn">{f.answered} à clôturer</Chip>}
                {f.draft > 0 && (
                  <Chip tone="mute">
                    {f.draft} brouillon{s(f.draft)}
                  </Chip>
                )}
                {f.soon > 0 && !f.late && <span className="text-ink-3">{f.soon} sous 7 j</span>}
              </>
            )}
          </Row>
        )}
      </ul>
    </li>
  )
}

export function ProjectsOverview({ list, partial }: { list: ProjectOverview[]; partial: boolean }) {
  const [all, setAll] = useState(false)
  const real = list.filter((p) => !p.example)
  const examples = list.filter((p) => p.example)
  const shown = all ? real : real.slice(0, 8)
  const grid = 'grid grid-cols-1 gap-2.5 md:grid-cols-2 md:gap-3 2xl:grid-cols-3'
  return (
    <>
      {real.some((p) => p.cprd || p.fqr) && <GlobalStrip list={real} />}
      {real.length > 0 && (
        <ul className={grid}>
          {shown.map((p) => (
            <Card key={p.id} p={p} partial={partial} />
          ))}
        </ul>
      )}
      {real.length > shown.length && (
        <button type="button" className="self-start text-[0.875rem] font-semibold text-plan hover:underline" onClick={() => setAll(true)}>
          Tout voir ({real.length})
        </button>
      )}
      {examples.length > 0 && (
        <details open={!real.length}>
          <summary className="cursor-pointer text-[0.875rem] font-semibold text-ink-2">Projets exemples ({examples.length})</summary>
          <ul className={cx(grid, 'mt-2.5')}>
            {examples.map((p) => (
              <Card key={p.id} p={p} partial={partial} />
            ))}
          </ul>
        </details>
      )}
    </>
  )
}
