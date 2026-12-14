import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { ArrowRight, CalendarClock, Check, Download, MailPlus, Sparkles } from 'lucide-react'
import { api } from '../data'
import { useAuth } from '../data/auth'
import { toProfile } from '../data/rows'
import { cx } from './ui'

const KEY = (uid: string) => `batimatch:onboarding:${uid}`
const done = (uid: string) => {
  try {
    return localStorage.getItem(KEY(uid)) === '1'
  } catch {
    return true
  }
}

/** Invite d'installation du navigateur, retenue dès qu'elle est proposée */
interface InstallEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
let installEvent: InstallEvent | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    installEvent = e as InstallEvent
  })
}
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent)

const dl = (s: number) => ({ '--d': `${s}s` }) as CSSProperties

// ───────── Scènes animées ─────────

function Sheet({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="ob-sheet">
      <p className="mb-1 font-title text-[0.875rem] font-bold">{title}</p>
      {children}
    </div>
  )
}

/** Entreprise : les prix se posent ligne après ligne */
function ScenePrices() {
  const rows = [
    ['Installation de chantier', '3 000'],
    ['Fondations, semelles', '185,50'],
    ['Voiles béton armé', '212,00'],
    ['Dallage', 'Inclus'],
  ]
  return (
    <div className="ob-scene">
      <Sheet title="Lot 03, gros œuvre">
        {rows.map(([l, p], i) => (
          <div className="ob-row" key={l}>
            <span className="truncate">{l}</span>
            <span className="ob-price" style={{ ...dl(0.4 + i * 0.55), color: p === 'Inclus' ? '#1d7344' : undefined }}>
              {p}
            </span>
          </div>
        ))}
      </Sheet>
      <span className="ob-chip top-4 right-5">PU HT</span>
    </div>
  )
}

/** Entreprise : l'offre part, elle reste modifiable jusqu'à la date */
function SceneSend() {
  return (
    <div className="ob-scene">
      <Sheet title="Votre offre">
        <div className="ob-row">
          <span>Base nette HT</span>
          <span className="ob-price" style={dl(0.3)}>
            327 240 €
          </span>
        </div>
        <div className="ob-row">
          <span>Variante béton bas carbone</span>
          <span className="ob-price" style={dl(0.9)}>
            −4 200 €
          </span>
        </div>
        <p className="mt-1.5 flex items-center gap-1 rounded bg-[#e3f3ea] px-1.5 py-1 text-[0.6875rem] font-semibold text-[#1d7344]">
          <Check size={12} strokeWidth={3} /> Offre envoyée, version 1
        </p>
      </Sheet>
      <span className="ob-chip bottom-5 left-5 flex items-center gap-1.5">
        <CalendarClock size={13} className="text-marker" /> Modifiable jusqu’au rendu
      </span>
    </div>
  )
}

/** Acheteur : la DPGF se construit à partir du fichier */
function SceneDpgf() {
  return (
    <div className="ob-scene">
      <Sheet title="DPGF, lot 03">
        {[78, 62, 88, 54].map((w, i) => (
          <div className="ob-row" key={i}>
            <span className="ob-bar ob-grow" style={{ width: `${w}%`, ...dl(0.25 + i * 0.3) }} />
            <span className="ob-price" style={{ ...dl(0.6 + i * 0.3), color: '#1d62b8' }}>
              {['1 ens', '42 m³', '310 m²', '96 ml'][i]}
            </span>
          </div>
        ))}
      </Sheet>
      <span className="ob-chip top-4 right-4 flex items-center gap-1.5">
        <Sparkles size={13} className="text-marker" /> PDF ou Excel lu par l’IA
      </span>
    </div>
  )
}

/** Acheteur : les entreprises sont invitées */
function SceneInvite() {
  return (
    <div className="ob-scene">
      <Sheet title="Entreprises consultées">
        {['Maçonnerie Durand', 'SBTP Île-de-France', 'Bâti Ouest'].map((n, i) => (
          <div className="ob-row" key={n}>
            <span className="truncate">{n}</span>
            <span className="ob-price" style={{ ...dl(0.4 + i * 0.6), color: i === 2 ? '#995c00' : '#1d7344' }}>
              {i === 2 ? 'Invitée' : 'A répondu'}
            </span>
          </div>
        ))}
      </Sheet>
      <span className="ob-chip top-5 right-5 flex items-center gap-1.5">
        <MailPlus size={13} className="text-marker" /> Lien direct par e-mail
      </span>
      <span className="ob-chip bottom-5 left-6 num tracking-[0.14em]" style={{ animationDelay: '1.2s' }}>
        BM-4F7K
      </span>
    </div>
  )
}

/** Acheteur : le comparatif, le surligneur sur le moins-disant */
function SceneCompare() {
  const rows = [
    ['Entreprise A', 92, '412 300 €'],
    ['Entreprise B', 80, '386 900 €'],
    ['Entreprise C', 100, '428 750 €'],
  ] as const
  return (
    <div className="ob-scene">
      <Sheet title="Comparatif">
        {rows.map(([n, w, v], i) => (
          <div key={n} className="grid grid-cols-[4.25rem_1fr_4rem] items-center gap-1.5 py-1 text-[0.6875rem]">
            <span className={i === 1 ? 'font-bold' : ''}>{n}</span>
            <span className="ob-bar ob-grow" style={{ width: `${w}%`, background: i === 1 ? '#f8e04e' : undefined, ...dl(0.2 + i * 0.25) }} />
            <span className={cx('num text-right font-semibold', i === 1 && 'rounded-sm bg-[#f8e04e] px-0.5')}>{v}</span>
          </div>
        ))}
      </Sheet>
      <span className="ob-chip right-5 bottom-5">Moins-disant repéré</span>
    </div>
  )
}

function SceneLast({ icon }: { icon: ReactNode }) {
  return (
    <div className="ob-scene">
      <span className="grid h-20 w-20 place-items-center rounded-[1.25rem] bg-white text-night shadow-[0_26px_40px_-18px_rgb(0_0_0/0.7)]" style={{ animation: 'auth-float 5s ease-in-out infinite' }}>
        {icon}
      </span>
    </div>
  )
}

interface Step {
  scene: ReactNode
  title: string
  text: string
  /** Étape facultative : champs à compléter ou installation */
  kind?: 'profile' | 'install'
}

/**
 * Accueil des nouveaux comptes : quelques écrans animés, puis les informations facultatives.
 * Tout peut être passé ; rien n'est redemandé ensuite.
 */
export function Onboarding() {
  const { userId, profile, setProfile, mode } = useAuth()
  const [open, setOpen] = useState(false)
  const [i, setI] = useState(0)
  const [f, setF] = useState({ firstName: '', lastName: '', phone: '' })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (userId && profile && !done(userId)) {
      setF({ firstName: profile.firstName, lastName: profile.lastName, phone: profile.phone })
      setI(0)
      setOpen(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, !!profile])

  if (!open || !userId || !profile) return null
  const buyer = mode === 'buyer'
  const who = profile.companyName.trim()

  const steps: Step[] = buyer
    ? [
        { scene: <SceneDpgf />, title: who ? `Bienvenue, ${who}` : 'Bienvenue sur Batimatch', text: 'Créez un projet, un lot par corps d’état, puis déposez votre DPGF : collée depuis Excel ou lue par l’IA.' },
        { scene: <SceneInvite />, title: 'Invitez vos entreprises', text: 'Par e-mail ou avec le code projet. Elles répondent en ligne, vous voyez qui a répondu et relancez d’un clic.' },
        { scene: <SceneCompare />, title: 'Le comparatif se fait seul', text: 'Écarts, oublis, prix anormaux et moins-disant : tout est prêt pour décider et présenter votre choix.' },
      ]
    : [
        { scene: <ScenePrices />, title: who ? `Bienvenue, ${who}` : 'Bienvenue sur Batimatch', text: 'Vous répondez directement dans la DPGF de l’acheteur : un prix unitaire par ligne, ou « Inclus ».' },
        { scene: <SceneSend />, title: 'Envoyez, puis ajustez', text: 'Variantes, réserves et notice technique s’ajoutent à l’offre. Elle reste modifiable jusqu’à la date de rendu.' },
      ]
  if (!profile.firstName.trim() || !profile.phone.trim()) {
    steps.push({
      kind: 'profile',
      scene: <SceneLast icon={<span className="font-title text-[2.25rem] font-bold">{(who || 'B').charAt(0).toUpperCase()}</span>} />,
      title: 'Qui contacter ?',
      text: buyer ? 'Facultatif : les entreprises sauront à qui s’adresser.' : 'Facultatif : l’acheteur saura qui appeler s’il a une question sur votre offre.',
    })
  }
  if (!isStandalone() && (installEvent || isIos())) {
    steps.push({
      kind: 'install',
      scene: <SceneLast icon={<Download size={34} />} />,
      title: 'Gardez Batimatch sous la main',
      text: installEvent ? 'Installez l’application : elle s’ouvre en plein écran, depuis votre écran d’accueil.' : 'Sur iPhone : touchez Partager, puis « Sur l’écran d’accueil ».',
    })
  }

  const step = steps[Math.min(i, steps.length - 1)]
  const last = i >= steps.length - 1

  const finish = () => {
    try {
      localStorage.setItem(KEY(userId), '1')
    } catch {
      /* ignoré */
    }
    setOpen(false)
  }
  const next = () => (last ? finish() : setI(i + 1))

  const saveProfile = async () => {
    const changed = f.firstName.trim() !== profile.firstName || f.lastName.trim() !== profile.lastName || f.phone.trim() !== profile.phone
    if (changed) {
      setBusy(true)
      try {
        const row = await api.updateProfile(userId, { first_name: f.firstName.trim(), last_name: f.lastName.trim(), phone: f.phone.trim() })
        setProfile(toProfile(row))
      } catch {
        /* facultatif : la fiche se complète aussi depuis « Mon compte » */
      }
      setBusy(false)
    }
    next()
  }
  const install = async () => {
    if (installEvent) {
      await installEvent.prompt()
      await installEvent.userChoice.catch(() => null)
      installEvent = null
    }
    next()
  }

  const primary = step.kind === 'profile' ? { label: 'Enregistrer', act: saveProfile } : step.kind === 'install' && installEvent ? { label: 'Installer l’application', act: install } : { label: last ? 'C’est parti' : 'Continuer', act: next }

  return (
    <div className="ob-overlay" role="dialog" aria-modal="true" aria-labelledby="ob-title">
      <div className="pw-glow pw-glow-a" aria-hidden="true" />
      <div className="pw-glow pw-glow-b" aria-hidden="true" />
      <div className="ob-card">
        <div className="ob-stage" aria-hidden="true">
          <div key={i} className="contents">
            {step.scene}
          </div>
        </div>
        <button type="button" onClick={finish} className="absolute top-3 right-3 rounded-full bg-black/25 px-2.5 py-1 text-[0.75rem] text-white/75 backdrop-blur transition-colors hover:text-white">
          Passer
        </button>

        <div className="px-5 pt-5 pb-5 sm:px-7">
          <div key={i} className="ob-text">
            <h2 id="ob-title" className="font-title text-[1.625rem] leading-[1.1] font-bold">
              {step.title}
            </h2>
            <p className="mt-1.5 text-[0.9375rem] leading-relaxed text-white/75">{step.text}</p>

            {step.kind === 'profile' && (
              <div className="mt-4 grid gap-2">
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex min-w-0 flex-col gap-1 text-[0.75rem] font-medium text-white/65">Prénom<input className="ob-field" aria-label="Prénom" autoComplete="given-name" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></label>
                  <label className="flex min-w-0 flex-col gap-1 text-[0.75rem] font-medium text-white/65">Nom<input className="ob-field" aria-label="Nom" autoComplete="family-name" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></label>
                </div>
                <label className="flex min-w-0 flex-col gap-1 text-[0.75rem] font-medium text-white/65">Téléphone<input className="ob-field" aria-label="Téléphone" type="tel" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
              </div>
            )}
          </div>

          <div className="mt-5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5" aria-label={`Étape ${i + 1} sur ${steps.length}`}>
              {steps.map((_, k) => (
                <span key={k} className={cx('ob-dot', k === i && 'is-on')} />
              ))}
            </div>
            <div className="flex items-center gap-1">
              {step.kind && (
                <button type="button" onClick={next} className="px-2 py-2 text-[0.8125rem] text-white/60 hover:text-white">
                  Plus tard
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={primary.act}
                className="cta-pulse inline-flex h-11 items-center gap-2 rounded-lg bg-marker px-5 text-[0.9688rem] font-bold text-night transition-transform hover:-translate-y-0.5 active:scale-[0.97] disabled:opacity-60"
              >
                {primary.label}
                {!step.kind && !last && <ArrowRight size={17} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
