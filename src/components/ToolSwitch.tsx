import { useEffect, useMemo } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { FileQuestion, FolderKanban } from 'lucide-react'
import { useAuth } from '../data/auth'
import { crossLink, placeOf, useProjectContext } from '../lib/projectContext'
import { MODES } from './ModeSwitch'
import { useMyProjects } from '../lib/overview'
import { ProjectPicker } from './ProjectPicker'
import { cx } from './ui'

/** Les outils de Batimatch : les consultations (mode Consultation ou Chiffrage), le CPRD et les FQR */
export const isCprdPath = (path: string) => path === '/cprd' || path.startsWith('/cprd/')
export const isFqrPath = (path: string) => path === '/fqr' || path.startsWith('/fqr/')

export function ToolSwitch() {
  const { mode } = useAuth()
  const { pathname, search } = useLocation()
  const cprd = isCprdPath(pathname)
  const fqr = isFqrPath(pathname)
  // Dans un projet, le sélecteur reste dans ce projet (sinon : accueil de chaque outil)
  const ctx = useProjectContext((x) => x.ctx)
  const last = useProjectContext((x) => x.last)
  const remember = useProjectContext((x) => x.remember)
  const owned = useMyProjects((x) => x.list)
  // Page d'un projet encore en chargement : son nom vient de la liste des projets, l'en-tête ne clignote pas
  const urlPid = /^\/(?:p|cprd\/p|fqr\/p)\/([^/]+)/.exec(pathname)?.[1]
  const fromUrl = useMemo(() => {
    const p = urlPid ? owned?.find((x) => x.id === urlPid) : undefined
    return p ? { pid: p.id, name: p.name, consult: p.consult, cprd: true } : null
  }, [urlPid, owned])
  const mine = useMemo(() => {
    if (mode !== 'buyer') return null
    const c = placeOf(pathname, ctx) ? ctx : (fromUrl ?? ctx)
    // Le côté Consultation ne s'ouvre que pour ses propres projets : la liste fait foi
    const p = c && owned?.find((x) => x.id === c.pid)
    return c && p && p.consult !== c.consult ? { ...c, consult: p.consult } : c
  }, [mode, pathname, ctx, fromUrl, owned])
  const cross = crossLink(pathname, mine, last)
  const at = placeOf(pathname, mine)
  useEffect(() => {
    if (mine && at) remember(mine.pid, at, pathname + search)
  }, [mine, at, pathname, search, remember])
  const m = MODES[mode]
  const Icon = m.icon
  // Mode Consultation : le projet d'abord, puis ses outils. Hors d'un projet, pas d'outils : on commence par choisir.
  const buyer = mode === 'buyer'
  const inProject = !!at && !!mine
  const known = owned?.find((p) => p.id === mine?.pid)
  const consult = !buyer || !!cross.consult
  return (
    <>
      {buyer && <ProjectPicker current={inProject ? mine : null} tool={fqr ? 'fqr' : cprd ? 'cprd' : 'consult'} />}
      {(!buyer || inProject) && (
        <nav aria-label={buyer ? 'Outils du projet' : 'Outils Batimatch'} className="tool-switch">
          {consult && (
            <Link
              to={cross.consult ?? '/'}
              aria-current={cprd || fqr ? undefined : 'page'}
              className={mode === 'buyer' ? 'mode-buyer' : 'mode-company'}
              aria-label={m.label}
              title={cross.consult && mine ? `Consultation du projet ${mine.name}` : `Consultations, mode ${m.label} : ${m.desc}`}
            >
              <Icon size={13} strokeWidth={2.4} aria-hidden="true" />
              <span className="tool-label">
                {buyer ? (
                  <>
                    <span className="max-[479px]:hidden">{m.label}</span>
                    <span className="min-[480px]:hidden">Consult.</span>
                  </>
                ) : (
                  m.label
                )}
              </span>
            </Link>
          )}
          <Link
            to={cross.cprd ?? '/cprd'}
            aria-current={cprd ? 'page' : undefined}
            className={cx('tool-cprd')}
            aria-label="CPRD"
            title={cross.cprd && mine ? `CPRD du projet ${mine.name}` : 'CPRD : calendrier prévisionnel de remise des documents'}
          >
            <FolderKanban size={13} strokeWidth={2.4} aria-hidden="true" />
            <span className="tool-label">CPRD</span>
          </Link>
          {(!buyer || known?.fqr !== false) && (
            <Link
              to={cross.fqr ?? '/fqr'}
              aria-current={fqr ? 'page' : undefined}
              className="tool-fqr"
              aria-label="FQR"
              title={cross.fqr && mine ? `FQR du projet ${mine.name}` : 'FQR : fiches question réponse à la maîtrise d’œuvre et au maître d’ouvrage'}
            >
              <FileQuestion size={13} strokeWidth={2.4} aria-hidden="true" />
              <span className="tool-label">FQR</span>
            </Link>
          )}
        </nav>
      )}
    </>
  )
}
