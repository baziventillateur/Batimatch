import { useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { FolderKanban } from 'lucide-react'
import { useAuth } from '../data/auth'
import { crossLink, placeOf, useProjectContext } from '../lib/projectContext'
import { MODES } from './ModeSwitch'
import { cx } from './ui'

/** Les deux outils de Batimatch : les consultations (mode Consultation ou Chiffrage) et le CPRD */
export const isCprdPath = (path: string) => path === '/cprd' || path.startsWith('/cprd/')

export function ToolSwitch() {
  const { mode } = useAuth()
  const { pathname, search } = useLocation()
  const cprd = isCprdPath(pathname)
  // Dans un projet, le sélecteur reste dans ce projet (sinon : accueil de chaque outil)
  const ctx = useProjectContext((x) => x.ctx)
  const last = useProjectContext((x) => x.last)
  const remember = useProjectContext((x) => x.remember)
  const mine = mode === 'buyer' ? ctx : null
  const cross = crossLink(pathname, mine, last)
  const at = placeOf(pathname, mine)
  useEffect(() => {
    if (mine && at) remember(mine.pid, at, pathname + search)
  }, [mine, at, pathname, search, remember])
  const m = MODES[mode]
  const Icon = m.icon
  return (
    <nav aria-label="Outils Batimatch" className="tool-switch">
      <Link to={cross.consult ?? '/'} aria-current={cprd ? undefined : 'page'} className={mode === 'buyer' ? 'mode-buyer' : 'mode-company'} title={cross.consult && ctx ? `Consultation du projet ${ctx.name}` : `Consultations, mode ${m.label} : ${m.desc}`}>
        <Icon size={13} strokeWidth={2.4} aria-hidden="true" />
        {m.label}
      </Link>
      <Link to={cross.cprd ?? '/cprd'} aria-current={cprd ? 'page' : undefined} className={cx('tool-cprd')} title={cross.cprd && ctx ? `CPRD du projet ${ctx.name}` : 'CPRD : calendrier prévisionnel de remise des documents'}>
        <FolderKanban size={13} strokeWidth={2.4} aria-hidden="true" />
        CPRD
      </Link>
    </nav>
  )
}
