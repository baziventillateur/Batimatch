// En-tête : le projet dans lequel on travaille, et le passage à un autre projet sans quitter l'outil ouvert
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronDown, FolderOpen, LayoutGrid } from 'lucide-react'
import { useAuth } from '../data/auth'
import { useMyProjects } from '../lib/overview'
import { cx } from './ui'

export function ProjectPicker({ current, tool }: { current: { pid: string; name: string } | null; tool: 'consult' | 'cprd' | 'fqr' }) {
  const { userId } = useAuth()
  const { list, load } = useMyProjects()
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const [q, setQ] = useState('')
  const btn = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (userId) load(userId).catch(() => {})
  }, [userId, load])
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      btn.current?.focus()
    }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', out)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  const to = (p: { id: string; consult: boolean; fqr: boolean }) => (tool === 'fqr' && p.fqr ? `/fqr/p/${p.id}` : tool === 'cprd' || !p.consult ? `/cprd/p/${p.id}` : `/p/${p.id}`)
  const fold = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
  const found = q.trim() ? (list ?? []).filter((p) => fold(`${p.name} ${p.reference}`).includes(fold(q.trim()))) : null
  const shown = found ?? (all ? (list ?? []) : (list ?? []).filter((p) => !p.example || p.id === current?.pid).slice(0, 8))
  const more = found ? 0 : (list?.length ?? 0) - shown.length
  return (
    <div ref={box} className="relative min-w-0">
      <button
        type="button"
        className={cx('project-picker', !current && 'is-empty')}
        ref={btn}
        aria-expanded={open}
        aria-label={current ? `Projet ouvert : ${current.name}. Changer de projet` : 'Choisir un projet'}
        title={current ? `Projet : ${current.name}` : undefined}
        onClick={() => {
          setAll(false)
          setQ('')
          setOpen(!open)
          // Liste relue à l'ouverture : un projet créé entre-temps y figure
          if (!open && userId) load(userId).catch(() => {})
        }}
      >
        <FolderOpen size={14} className="shrink-0" aria-hidden />
        <span className="truncate">{current?.name ?? 'Choisir un projet'}</span>
        <ChevronDown size={13} className="shrink-0 opacity-60" aria-hidden />
      </button>
      {open && (
        <nav aria-label="Mes projets" className="absolute left-0 z-40 mt-1 w-[min(86vw,300px)] rounded-md border border-line bg-sheet py-1 shadow-xl">
          <Link to="/" onClick={() => setOpen(false)} className="flex items-center gap-2 border-b border-line-2 px-3 py-2 text-[0.8438rem] font-semibold text-plan hover:bg-paper">
            <LayoutGrid size={14} aria-hidden /> Tous mes projets
          </Link>
          {(list?.length ?? 0) > 8 && (
            <div className="border-b border-line-2 p-1.5">
              <input type="search" className="field h-8 w-full text-[0.8438rem]" placeholder="🔍 Nom ou référence" aria-label="Rechercher un projet" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          )}
          <div className="max-h-[min(60vh,340px)] overflow-y-auto">
            {shown.map((p) => (
              <Link
                key={p.id}
                to={to(p)}
                onClick={() => setOpen(false)}
                aria-current={p.id === current?.pid ? 'true' : undefined}
                className={cx('flex items-center gap-2 px-3 py-1.5 text-[0.8438rem] hover:bg-paper', p.id === current?.pid && 'bg-plan-soft/60 font-semibold')}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{p.name}</span>
                  {p.reference && <span className="block truncate text-[0.7188rem] font-normal text-ink-3">{p.reference}</span>}
                </span>
                {p.id === current?.pid && <Check size={14} className="shrink-0 text-plan" aria-hidden />}
              </Link>
            ))}
            {list && !list.length && <p className="px-3 py-2 text-[0.8125rem] text-ink-3">Aucun projet pour l’instant.</p>}
            {found && !found.length && <p className="px-3 py-2 text-[0.8125rem] text-ink-3">Aucun projet trouvé.</p>}
          </div>
          {more > 0 && (
            <button type="button" className="w-full border-t border-line-2 px-3 py-1.5 text-left text-[0.8125rem] font-semibold text-plan hover:bg-paper" onClick={() => setAll(true)}>
              Tout voir (+{more})
            </button>
          )}
        </nav>
      )}
    </div>
  )
}
