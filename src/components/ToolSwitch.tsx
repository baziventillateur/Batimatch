import { Link, useLocation } from 'react-router-dom'
import { FolderKanban } from 'lucide-react'
import { useAuth } from '../data/auth'
import { MODES } from './ModeSwitch'
import { cx } from './ui'

/** Les deux outils de Batimatch : les consultations (mode Consultation ou Chiffrage) et le CPRD */
export const isCprdPath = (path: string) => path === '/cprd' || path.startsWith('/cprd/')

export function ToolSwitch() {
  const { mode } = useAuth()
  const { pathname } = useLocation()
  const cprd = isCprdPath(pathname)
  const m = MODES[mode]
  const Icon = m.icon
  return (
    <nav aria-label="Outils Batimatch" className="tool-switch">
      <Link to="/" aria-current={cprd ? undefined : 'page'} className={mode === 'buyer' ? 'mode-buyer' : 'mode-company'} title={`Consultations, mode ${m.label} : ${m.desc}`}>
        <Icon size={13} strokeWidth={2.4} aria-hidden="true" />
        {m.label}
      </Link>
      <Link to="/cprd" aria-current={cprd ? 'page' : undefined} className={cx('tool-cprd')} title="CPRD : calendrier prévisionnel de remise des documents">
        <FolderKanban size={13} strokeWidth={2.4} aria-hidden="true" />
        CPRD
      </Link>
    </nav>
  )
}
