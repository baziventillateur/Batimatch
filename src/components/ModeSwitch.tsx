import { useEffect, useState } from 'react'
import { ArrowLeftRight, Calculator, ClipboardList } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../data/auth'
import type { Role } from '../lib/types'
import { Button, Dialog, cx } from './ui'

/** Les deux modes de Batimatch : un compte peut consulter des entreprises et répondre à des consultations */
export const MODES: Record<Role, { label: string; verb: string; desc: string; icon: typeof Calculator }> = {
  buyer: { label: 'Consultation', verb: 'Je consulte', desc: 'Vos projets, vos DPGF, les offres reçues et le comparatif.', icon: ClipboardList },
  company: { label: 'Chiffrage', verb: 'Je chiffre', desc: 'Les consultations où vous êtes invité et vos offres.', icon: Calculator },
}

/** Pastille à côté du logo : on sait toujours dans quel mode on travaille */
export function ModeBadge() {
  const { mode } = useAuth()
  const m = MODES[mode]
  const Icon = m.icon
  return (
    <span key={mode} className={cx('mode-badge anim-pop', mode === 'buyer' ? 'mode-buyer' : 'mode-company')} title={`Mode ${m.label} : ${m.desc}`}>
      <Icon size={13} strokeWidth={2.4} aria-hidden="true" />
      {m.label}
    </span>
  )
}

/**
 * Changement de mode : confirmation, puis un rideau plein écran aux couleurs du mode d'arrivée.
 * Rendu une seule fois dans l'application ; `ask` l'ouvre depuis le menu.
 */
export function useModeSwitch() {
  const { mode, setMode } = useAuth()
  const nav = useNavigate()
  const [asking, setAsking] = useState(false)
  const [curtain, setCurtain] = useState<Role | null>(null)
  const target: Role = mode === 'buyer' ? 'company' : 'buyer'

  useEffect(() => {
    if (!curtain) return
    // Le mode bascule quand le rideau couvre l'écran, puis le rideau se lève
    const a = setTimeout(() => {
      setMode(curtain)
      nav('/')
    }, 650)
    const b = setTimeout(() => setCurtain(null), 1900)
    return () => {
      clearTimeout(a)
      clearTimeout(b)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curtain])

  const go = (to: Role = target) => {
    setAsking(false)
    setCurtain(to)
  }
  const T = MODES[target]
  const C = curtain ? MODES[curtain] : null
  const CIcon = C?.icon

  const ui = (
    <>
      <Dialog open={asking} onClose={() => setAsking(false)} title={`Passer en mode ${T.label} ?`}>
        <div className="grid gap-4">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            {([mode, target] as const).map((r, k) => {
              const M = MODES[r]
              const I = M.icon
              return (
                <div key={r} className={cx('rounded-lg border-2 p-3', k === 1 ? (r === 'buyer' ? 'border-plan bg-plan-soft' : 'border-sst bg-warn-soft') : 'border-line opacity-60', k === 1 && 'order-3')}>
                  <I size={20} className={r === 'buyer' ? 'text-plan' : 'text-sst'} />
                  <p className="mt-1 font-title text-[1.125rem] leading-tight font-bold">{M.label}</p>
                  <p className="text-[0.8125rem] leading-snug text-ink-2">{M.verb}</p>
                </div>
              )
            })}
            <ArrowLeftRight size={18} className="order-2 text-ink-3" />
          </div>
          <p className="text-[0.9375rem] text-ink-2">
            {T.desc} Vos données ne bougent pas : vous retrouverez le mode {MODES[mode].label} quand vous voulez depuis le menu « Mon compte ».
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setAsking(false)}>
              Rester en mode {MODES[mode].label}
            </Button>
            <Button variant="primary" onClick={() => go()}>
              Passer en mode {T.label}
            </Button>
          </div>
        </div>
      </Dialog>
      {curtain && C && CIcon && (
        <div className={cx('mode-curtain', curtain === 'buyer' ? 'mode-buyer' : 'mode-company')} role="status" aria-live="polite">
          <div className="mode-curtain-in">
            <span className="mode-curtain-icon">
              <CIcon size={38} strokeWidth={2} />
            </span>
            <p className="mt-4 text-[0.875rem] tracking-wide text-white/70">Batimatch</p>
            <p className="font-title text-[2.5rem] leading-none font-bold">Mode {C.label}</p>
            <p className="mt-2 text-white/75">{C.verb}</p>
          </div>
        </div>
      )}
    </>
  )
  return { ask: () => setAsking(true), go, target, ui }
}
