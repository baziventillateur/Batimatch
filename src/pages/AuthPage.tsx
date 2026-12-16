import { useEffect, useRef, useState, type ReactNode, type CSSProperties, type FormEvent, type PointerEvent } from 'react'
import { Building2, CalendarClock, HardHat, MailCheck, ShieldCheck } from 'lucide-react'
import { DEMO_CODE } from '../data/mock'
import { api, errorMessage } from '../data'
import { pendingCode, useAuth } from '../data/auth'
import type { Role } from '../lib/types'
import { Button, Field, Spinner, cx } from '../components/ui'
import { SsoRequestDialog } from '../components/SsoRequestDialog'
import { InviteCard } from '../components/InviteCard'
import { Landing, LegalLinks } from '../components/Landing'

const standalone = () => window.matchMedia('(display-mode: standalone)').matches

type Mode = 'login' | 'password' | 'signup' | 'code' | 'reset' | 'reset-sent'

/** `invite` : carte affichée au-dessus du formulaire pour une invitation autre qu'un code projet (CPRD) */
export default function AuthPage({ invite }: { invite?: ReactNode } = {}) {
  const { userId, profile } = useAuth()
  const code = pendingCode.get()
  const invited = !!code || !!invite
  const [mode, setMode] = useState<Mode>(invited ? 'signup' : 'password')
  const [role, setRole] = useState<Role>(invited ? 'company' : 'buyer')
  const [form, setForm] = useState({ email: '', password: '', firstName: '', lastName: '', companyName: '', phone: '' })
  const [code6, setCode6] = useState('')
  const [resent, setResent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sso, setSso] = useState(false)
  // Piège à robots : un champ invisible qu'une personne ne remplit jamais
  const [trap, setTrap] = useState('')
  const cardRef = useRef<HTMLElement>(null)
  const installed = standalone()
  useEffect(() => {
    let src = ''
    try {
      src = document.referrer && new URL(document.referrer).host !== location.host ? new URL(document.referrer).host : ''
    } catch {
      /* ignoré */
    }
    api.trackVisit(invited ? 'invitation' : 'accueil', src, window.innerWidth < 700, installed).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const startSignup = () => {
    setMode('signup')
    setError(null)
    cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setTimeout(() => document.getElementById('a-email')?.focus({ preventScroll: true }), 450)
  }
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))

  // Connecté mais sans profil : on le complète
  if (userId && !profile) return <CompleteProfile />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const email = form.email.trim()
      if (mode === 'login') {
        await api.requestCode(email)
        goCode()
      } else if (mode === 'signup') {
        if (trap) return goCode()
        const { needsConfirmation } = await api.signUp({ ...form, email, role })
        if (needsConfirmation) goCode()
      } else if (mode === 'code') await api.verifyCode(email, code6)
      else if (mode === 'password') await api.signIn(email, form.password)
      else if (mode === 'reset') {
        await api.resetPassword(email)
        setMode('reset-sent')
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const goCode = () => {
    setCode6('')
    setResent(false)
    setMode('code')
  }
  const go = (m: Mode) => {
    setMode(m)
    setError(null)
  }
  const resend = async () => {
    setError(null)
    try {
      await api.requestCode(form.email.trim())
      setResent(true)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  // Parallaxe légère : la scène suit le pointeur (souris uniquement)
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return
    const el = e.currentTarget
    const r = el.getBoundingClientRect()
    el.style.setProperty('--px', (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3))
    el.style.setProperty('--py', (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3))
  }

  return (
    <>
    <div className="auth-bg relative min-h-dvh overflow-hidden bg-night text-white" onPointerMove={onMove}>
      <div className="auth-glow" aria-hidden="true" />
      <div className="auth-grid" aria-hidden="true" />

      <div className="relative mx-auto flex min-h-dvh w-full max-w-[1200px] flex-col px-4 sm:px-8 lg:px-12">
        <header className="auth-in flex items-center gap-2.5 py-5 lg:py-8">
          <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="6" fill="#F3F5F8" />
            <rect x="6" y="19" width="5" height="7" fill="#1B2A3A" />
            <rect x="13.5" y="13" width="5" height="13" fill="#1B2A3A" />
            <rect x="21" y="8" width="5" height="18" fill="#F8E04E" />
          </svg>
          <span className="grid leading-none">
            <span className="font-title text-[1.625rem] leading-none font-bold">Batimatch</span>
            <a href="https://paceapp.fr" target="_blank" rel="noreferrer" className="auth-by mt-1 text-[0.75rem] text-white/55 hover:text-white">
              by <span className="font-semibold text-white/85">PaceApp</span>
            </a>
          </span>
        </header>

        <div className="grid flex-1 content-start items-center gap-5 pb-8 lg:grid-cols-[minmax(0,1fr)_440px] lg:content-center lg:gap-16 lg:pb-16 xl:gap-24">
          {/* Présentation */}
          <section className="hidden lg:block">
            <h1 className="auth-in max-w-[34rem] font-title text-[3.25rem] leading-[1.02] font-bold xl:text-[3.625rem]" style={{ animationDelay: '0.08s' }}>
              Vos consultations d’entreprises, de la DPGF au <span className="marker marker-strong anim-marker">bon choix</span>.
            </h1>
            <ol className="auth-steps mt-7 grid max-w-[31rem] gap-3 text-[1rem] text-white/85">
              <li className="auth-in" style={{ animationDelay: '0.22s' }}>
                L’acheteur publie ses lots avec une date de rendu et partage un code projet.
              </li>
              <li className="auth-in" style={{ animationDelay: '0.34s' }}>
                Les entreprises répondent en ligne, prix unitaires, variantes et options.
              </li>
              <li className="auth-in" style={{ animationDelay: '0.46s' }}>
                Le comparatif et l’aide à la décision se construisent tout seuls.
              </li>
            </ol>
            <Scene />
          </section>

          <p className="auth-in text-[1rem] text-white/80 lg:hidden">Vos consultations d’entreprises, de la DPGF au bon choix.</p>

          {/* Formulaire */}
          <main ref={cardRef} className="auth-card w-full max-w-[440px] justify-self-center rounded-xl bg-sheet p-5 text-ink sm:p-8 lg:justify-self-end">
          {code ? <InviteCard code={code} /> : invite}

          {mode === 'reset-sent' ? (
            <div className="anim-pop flex flex-col items-start gap-4">
              <MailCheck size={40} className="text-plan" />
              <h2 className="font-title text-[2rem] leading-tight font-bold">Vérifiez votre boîte mail</h2>
              <p className="text-ink-2">Si un compte existe pour {form.email}, un lien pour choisir un nouveau mot de passe vient d’être envoyé.</p>
              <Button onClick={() => go('password')}>Revenir à la connexion</Button>
            </div>
          ) : mode === 'code' ? (
            <form onSubmit={submit} className="anim-fade grid gap-4">
              <div>
                <MailCheck size={36} className="mb-2 text-plan" />
                <h2 className="font-title text-[2.125rem] leading-tight font-bold">Saisissez votre code</h2>
                <p className="mt-1 text-ink-2">
                  Un code vient d’être envoyé à <strong className="font-semibold text-ink">{form.email.trim()}</strong>. Pensez à regarder dans les indésirables.
                </p>
                {api.kind === 'mock' && <p className="mt-2 rounded-md bg-warn-soft px-3 py-2 text-[0.875rem] text-warn">Démo : aucun email n’est envoyé, le code est {DEMO_CODE}.</p>}
              </div>
              <Field label="Code reçu par email" htmlFor="a-code">
                <input
                  id="a-code"
                  className="field num h-14 text-center text-[1.75rem] font-semibold tracking-[0.3em]"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  maxLength={8}
                  value={code6}
                  onChange={(e) => setCode6(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
              {error && (
                <p className="anim-shake rounded-md bg-bad-soft px-3 py-2 text-[0.875rem] text-bad" role="alert">
                  {error}
                </p>
              )}
              <Button type="submit" variant="primary" disabled={busy || code6.length < 6} className="h-11">
                {busy && <Spinner />}
                Valider
              </Button>
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-[0.875rem] text-ink-2">
                {resent ? (
                  <span className="text-good">Nouveau code envoyé.</span>
                ) : (
                  <button type="button" className="hover:text-ink" onClick={resend}>
                    Renvoyer un code
                  </button>
                )}
                <button type="button" className="hover:text-ink" onClick={() => go('password')}>
                  Changer d’email
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="mb-6">
                <h2 className="font-title text-[2.125rem] leading-tight font-bold">
                  {mode === 'signup' ? (invited ? 'Répondre en 1 minute' : 'Créer un compte') : mode === 'reset' ? 'Mot de passe oublié' : 'Connexion'}
                </h2>
                {mode !== 'reset' && (
                  <p className="mt-1 text-ink-2">
                    {mode === 'signup' ? 'Déjà inscrit ? ' : 'Pas encore de compte ? '}
                    <button type="button" className="font-medium text-plan underline-offset-2 hover:underline" onClick={() => go(mode === 'signup' ? 'password' : 'signup')}>
                      {mode === 'signup' ? 'Se connecter' : 'Créer un compte'}
                    </button>
                  </p>
                )}
              </div>

              <form onSubmit={submit} className="grid gap-4">
                {mode === 'signup' && !invited && (
                  <fieldset className="grid grid-cols-2 gap-2.5">
                    <legend className="mb-2 text-[0.8438rem] font-medium text-ink-2">Pour commencer (modifiable ensuite)</legend>
                    {(
                      [
                        { v: 'buyer', icon: <HardHat size={22} />, t: 'Je consulte', d: 'Je lance des consultations d’entreprises' },
                        { v: 'company', icon: <Building2 size={22} />, t: 'Je chiffre', d: 'Je réponds à des consultations' },
                      ] as const
                    ).map((o) => (
                      <label
                        key={o.v}
                        className={cx(
                          'flex cursor-pointer flex-col gap-1 rounded-md border-2 p-3 transition-colors',
                          role === o.v ? 'border-ink bg-sheet' : 'border-line bg-sheet/60 hover:border-ink-3',
                        )}
                      >
                        <input type="radio" name="role" value={o.v} checked={role === o.v} onChange={() => setRole(o.v)} className="sr-only" />
                        <span className={cx('transition-transform', role === o.v && 'scale-110 text-plan')}>{o.icon}</span>
                        <span className="font-semibold">{o.t}</span>
                        <span className="text-[0.8125rem] leading-snug text-ink-2">{o.d}</span>
                      </label>
                    ))}
                  </fieldset>
                )}

                {mode === 'signup' && (
                  <>
                    <Field label="Entreprise" htmlFor="a-company">
                      <input id="a-company" className="field" required autoComplete="organization" value={form.companyName} onChange={(e) => set({ companyName: e.target.value })} />
                    </Field>
                    <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={trap} onChange={(e) => setTrap(e.target.value)} className="absolute -left-[9999px] h-0 w-0 opacity-0" />
                  </>
                )}

                <Field
                  label="Email"
                  htmlFor="a-email"
                  hint={mode === 'login' ? 'Vous recevrez un code à saisir ici. L’email peut mettre quelques minutes à arriver.' : undefined}
                >
                  <input id="a-email" className="field" type="email" required autoComplete="email" value={form.email} onChange={(e) => set({ email: e.target.value })} />
                </Field>
                {(mode === 'password' || mode === 'signup') && (
                  <Field label="Mot de passe" htmlFor="a-pass" hint={mode === 'signup' ? '6 caractères minimum.' : undefined}>
                    <input id="a-pass" className="field" type="password" required minLength={6} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={form.password} onChange={(e) => set({ password: e.target.value })} />
                  </Field>
                )}

                {error && (
                  <p className="anim-shake rounded-md bg-bad-soft px-3 py-2 text-[0.875rem] text-bad" role="alert">
                    {error}
                    {mode === 'signup' && /existe déjà/.test(error) && (
                      <button type="button" className="ml-1 font-semibold underline underline-offset-2" onClick={() => go('password')}>
                        Me connecter
                      </button>
                    )}
                  </p>
                )}

                <Button type="submit" variant="primary" disabled={busy} className={cx('mt-1 h-12 text-[1rem] font-semibold', mode === 'signup' && 'cta-pulse')}>
                  {busy && <Spinner />}
                  {mode === 'login' ? 'Recevoir mon code' : mode === 'password' ? 'Se connecter' : mode === 'signup' ? (code ? 'Accéder au projet' : 'Créer mon compte') : 'Recevoir le lien'}
                </Button>
                {mode === 'signup' && (
                  <p className="-mt-1 text-[0.75rem] leading-snug text-ink-3">
                    Le reste (nom, téléphone, logo) se complète plus tard. En continuant, vous acceptez les{' '}
                    <a href="./conditions/" className="underline underline-offset-2 hover:text-ink">conditions générales</a> et la{' '}
                    <a href="./confidentialite/" className="underline underline-offset-2 hover:text-ink">politique de confidentialité</a>.
                  </p>
                )}
                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-[0.875rem] text-ink-2">
                  {mode === 'login' && (
                    <button type="button" className="hover:text-ink" onClick={() => go('password')}>
                      Me connecter avec un mot de passe
                    </button>
                  )}
                  {mode === 'password' && (
                    <>
                      <button type="button" className="hover:text-ink" onClick={() => go('reset')}>
                        Mot de passe oublié ?
                      </button>
                      <button type="button" className="hover:text-ink" onClick={() => go('login')}>
                        Me connecter avec un code reçu par email
                      </button>
                    </>
                  )}
                  {mode === 'reset' && (
                    <button type="button" className="hover:text-ink" onClick={() => go('password')}>
                      Revenir à la connexion
                    </button>
                  )}
                </div>
              </form>

              {/* Grandes entreprises : connexion avec les comptes professionnels, activée sur demande */}
              <div className="mt-5 flex justify-center border-t border-line-2 pt-3.5">
                <button type="button" className="inline-flex items-center gap-1.5 rounded-sm text-[0.75rem] text-ink-3 underline-offset-2 hover:text-ink hover:underline" onClick={() => setSso(true)}>
                  <ShieldCheck size={14} aria-hidden="true" />
                  Connexion entreprise par SSO (Microsoft)
                </button>
              </div>
            </>
          )}
          </main>
        </div>
      </div>
      <SsoRequestDialog open={sso} onClose={() => setSso(false)} />
      {installed && <LegalLinks className="relative flex flex-wrap justify-center gap-x-5 gap-y-1 px-4 pb-5 text-[0.75rem] text-white/55" />}
    </div>
    {!installed && <Landing onStart={startSignup} />}
    </>
  )
}

const OFFERS = [
  { name: 'Entreprise A', amount: 412300 },
  { name: 'Entreprise B', amount: 386900 },
  { name: 'Entreprise C', amount: 428750 },
]

/** Montant qui défile jusqu'à sa valeur, une seule fois à l'arrivée sur la page */
function CountUp({ to, delay }: { to: number; delay: number }) {
  const [v, setV] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setV(to)
    let raf = 0
    const start = performance.now() + delay
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 900))
      setV(Math.round(to * (1 - Math.pow(1 - t, 3))))
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [to, delay])
  return <>{v.toLocaleString('fr-FR')} €</>
}

/** Aperçu d'un comparatif : trois offres, le surligneur passe sur la moins-disante */
function Scene() {
  const max = Math.max(...OFFERS.map((o) => o.amount))
  const min = Math.min(...OFFERS.map((o) => o.amount))
  return (
    <div className="auth-scene relative mt-10 h-[15rem] max-w-[33rem]" aria-hidden="true">
      <div className="auth-layer absolute -top-3 right-0" style={{ '--depth': '22px' } as CSSProperties}>
        <div className="auth-chip auth-float anim-pop" style={{ animationDelay: '1.1s, 1.6s' }}>
          <span className="text-[0.75rem] text-white/60">Code projet</span>
          <span className="num text-[1rem] font-semibold tracking-[0.14em]">BM-4F7K</span>
        </div>
      </div>

      <div className="auth-layer auth-tilt absolute top-5 left-0 w-[27rem]" style={{ '--depth': '10px' } as CSSProperties}>
        <div className="auth-glass anim-pop rounded-lg p-4" style={{ animationDelay: '0.55s' }}>
          <div className="mb-3 flex items-baseline justify-between">
            <span className="font-title text-[1.1875rem] font-bold">Lot 03, gros œuvre</span>
            <span className="text-[0.8125rem] text-white/60">3 offres reçues</span>
          </div>
          <div className="grid gap-2.5">
            {OFFERS.map((o, i) => {
              const best = o.amount === min
              const d = 0.8 + i * 0.14
              return (
                <div key={o.name} className="grid grid-cols-[6.25rem_1fr_7rem] items-center gap-3 text-[0.875rem]">
                  <span className={best ? 'font-semibold' : 'text-white/75'}>{o.name}</span>
                  <span className="h-2.5 overflow-hidden rounded-full bg-white/10">
                    <span
                      className="anim-grow block h-full rounded-full"
                      style={{ width: `${(o.amount / max) * 100}%`, background: best ? 'var(--color-marker)' : 'rgb(255 255 255 / 0.32)', animationDelay: `${d}s` }}
                    />
                  </span>
                  <span className="num pr-1 text-right">
                    {best ? (
                      <span className="marker anim-marker font-semibold" style={{ animationDelay: '2s' }}>
                        <CountUp to={o.amount} delay={d * 1000} />
                      </span>
                    ) : (
                      <span className="text-white/75">
                        <CountUp to={o.amount} delay={d * 1000} />
                      </span>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      <div className="auth-layer absolute bottom-0 left-[17.5rem]" style={{ '--depth': '30px' } as CSSProperties}>
        <div className="auth-chip auth-float anim-pop" style={{ animationDelay: '1.3s, 2.4s' }}>
          <span className="text-[0.75rem] text-white/60">Rendu des offres</span>
          <span className="flex items-center gap-1.5 text-[1rem] font-semibold">
            <CalendarClock size={16} className="text-marker" /> J−3
          </span>
        </div>
      </div>
    </div>
  )
}

function CompleteProfile() {
  const { userId, setProfile } = useAuth()
  const [form, setForm] = useState({ firstName: '', lastName: '', companyName: '', phone: '', role: 'buyer' as Role })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <main className="mx-auto flex min-h-dvh max-w-[440px] flex-col justify-center gap-5 px-4">
      <h1 className="font-title text-[2rem] font-bold">Complétez votre profil</h1>
      <form
        className="grid gap-3"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          try {
            const { toProfile } = await import('../data/rows')
            const row = await api.updateProfile(userId!, {
              role: form.role,
              first_name: form.firstName,
              last_name: form.lastName,
              company_name: form.companyName,
              phone: form.phone,
            })
            setProfile(toProfile(row))
          } catch (err) {
            setError(errorMessage(err))
          } finally {
            setBusy(false)
          }
        }}
      >
        <label htmlFor="cp-role" className="-mb-2 text-[0.8438rem] font-medium text-ink-2">Type de compte</label>
        <select id="cp-role" className="field" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
          <option value="buyer">Je consulte : je lance des consultations</option>
          <option value="company">Je chiffre : je réponds aux consultations</option>
        </select>
        <label htmlFor="cp-company" className="-mb-2 text-[0.8438rem] font-medium text-ink-2">Entreprise</label>
        <input id="cp-company" className="field" autoComplete="organization" required value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
        {error && <p className="text-[0.875rem] text-bad">{error}</p>}
        <Button type="submit" variant="primary" disabled={busy}>
          Enregistrer
        </Button>
        <Button variant="ghost" onClick={() => api.signOut()}>
          Se déconnecter
        </Button>
      </form>
    </main>
  )
}
