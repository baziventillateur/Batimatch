import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { HashRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeftRight, LogOut, Moon, Shield, Sun, UserRound } from 'lucide-react'
import { AuthProvider, useAuth } from './data/auth'
import { api, errorMessage } from './data'
import { Button, CompanyLogo, Dialog, Field, IconButton, Loading, Menu, MenuItem, cx } from './components/ui'
import { useTheme } from './lib/theme'
import { Version } from './components/Version'
import { LockedToast } from './components/ProjectLock'
import { Bell } from './components/Bell'
import { Onboarding } from './components/Onboarding'
import { MODES, useModeSwitch } from './components/ModeSwitch'
import { ToolSwitch, isCprdPath, isFqrPath } from './components/ToolSwitch'
import { pendingFqr } from './lib/fqr'
import { pendingCprd } from './lib/cprd'
import AuthPage from './pages/AuthPage'
import Home from './pages/Home'
import ProfilePage from './pages/ProfilePage'
import OAuthConsent, { oauthRequestId } from './pages/OAuthConsent'
import TrashPage from './pages/TrashPage'

// La carte charge MapLibre (environ 250 ko) : seulement à l'ouverture
const MissionMapPage = lazy(() => import('./pages/MissionMapPage'))
const InboxPage = lazy(() => import('./pages/InboxPage'))
// CPRD : deuxième outil, chargé à la première visite (la grille pèse une centaine de ko)
const CprdHome = lazy(() => import('./pages/cprd/CprdHome'))
const CprdProject = lazy(() => import('./pages/cprd/CprdProject'))
const CprdSheetPage = lazy(() => import('./pages/cprd/CprdSheetPage'))
const CprdJoin = lazy(() => import('./pages/cprd/CprdJoin'))
const CprdTeamJoin = lazy(() => import('./pages/cprd/CprdTeamJoin'))
const FqrHome = lazy(() => import('./pages/fqr/FqrHome'))
const FqrProject = lazy(() => import('./pages/fqr/FqrProject'))
const FqrSheet = lazy(() => import('./pages/fqr/FqrSheet'))
const FqrOpen = lazy(() => import('./pages/fqr/FqrOpen'))

const lazyPage = (el: ReactNode, label?: string) => <Suspense fallback={<Loading label={label} />}>{el}</Suspense>

/** Après connexion, retour au lien d'invitation CPRD ouvert avant */
function CprdResume() {
  const nav = useNavigate()
  const { pathname } = useLocation()
  useEffect(() => {
    const t = pendingCprd.get()
    if (t && !pathname.startsWith('/cprd/rejoindre/')) nav(`/cprd/rejoindre/${t}`, { replace: true })
    let team: string | null = null
    try {
      team = sessionStorage.getItem('batimatch:cprd-team')
    } catch {
      /* ignoré */
    }
    if (!t && team && !pathname.startsWith('/cprd/equipe/')) nav(`/cprd/equipe/${team}`, { replace: true })
    // FQR ouverte depuis l'e-mail avant la connexion : elle s'ouvre une fois connecté
    const fqr = pendingFqr.get()
    if (!t && !team && fqr) {
      pendingFqr.clear()
      if (pathname !== `/fqr/f/${fqr}`) nav(`/fqr/f/${fqr}`, { replace: true })
    }
  }, [nav, pathname])
  return null
}
import ProjectPage from './pages/ProjectPage'
import JoinPage from './pages/JoinPage'
import ConsultationLayout from './pages/ConsultationLayout'
import DpgfTab from './pages/DpgfTab'
import DossierTab from './pages/DossierTab'
import QuestionsTab from './pages/QuestionsTab'
import OffersTab from './pages/OffersTab'
import OfferEditor from './pages/OfferEditor'
import CompareTab from './pages/CompareTab'
import DecisionTab from './pages/DecisionTab'
import SynthesePage from './pages/SynthesePage'
import ResponsePage from './pages/ResponsePage'
import AdminPage from './pages/AdminPage'
import { isAdminEmail } from './lib/admin'
import { ConfirmHost } from './components/confirm'

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5 rounded-sm" aria-label="Batimatch, retour à l’accueil">
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="6" fill="var(--color-ink)" />
        <rect x="6" y="19" width="5" height="7" fill="var(--color-sheet)" />
        <rect x="13.5" y="13" width="5" height="13" fill="var(--color-sheet)" />
        <rect x="21" y="8" width="5" height="18" fill="#F8E04E" />
      </svg>
      <span className="font-title text-[1.4375rem] leading-none font-bold tracking-[0.01em] max-[440px]:hidden">Batimatch</span>
    </Link>
  )
}

function ThemeToggle() {
  const { theme, toggle } = useTheme()
  return (
    <IconButton label={theme === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre'} onClick={toggle}>
      <span key={theme} className="anim-turn inline-flex">
        {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
      </span>
    </IconButton>
  )
}

function UserMenu() {
  const { profile, mode } = useAuth()
  const nav = useNavigate()
  const sw = useModeSwitch()
  if (!profile) return null
  const name = profile.companyName || [profile.firstName, profile.lastName].filter(Boolean).join(' ') || profile.email
  return (
    <div className="flex items-center gap-1.5">
      <ThemeToggle />
      <Bell />
      <span className="hidden text-right leading-tight sm:block">
        <span className="block text-[0.875rem] font-medium">{name}</span>
        <span className="block text-[0.75rem] text-ink-3">{MODES[mode].verb}</span>
      </span>
      <CompanyLogo name={name} url={profile.logoUrl} size={32} />
      <Menu label="Mon compte" icon={<UserRound size={18} />}>
        {(close) => (
          <>
            <MenuItem icon={<UserRound />} onClick={() => (close(), nav('/profil'))}>
              Mon profil et mon logo
            </MenuItem>
            <MenuItem icon={<ArrowLeftRight />} onClick={() => (close(), sw.ask())}>
              Passer en mode {MODES[sw.target].label}
            </MenuItem>
            {isAdminEmail(profile.email) && (
              <MenuItem icon={<Shield />} onClick={() => (close(), nav('/admin'))}>
                Panneau admin
              </MenuItem>
            )}
            <MenuItem
              icon={<LogOut />}
              onClick={async () => {
                close()
                await api.signOut()
                nav('/')
              }}
            >
              Se déconnecter
            </MenuItem>
          </>
        )}
      </Menu>
      {sw.ui}
    </div>
  )
}

/** Choix d'un nouveau mot de passe après le lien « mot de passe oublié » */
function PasswordRecovery() {
  const [open, setOpen] = useState(false)
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => api.onPasswordRecovery(() => setOpen(true)), [])
  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="Nouveau mot de passe">
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            await api.updatePassword(pw)
            setOpen(false)
          } catch (err) {
            setMsg(errorMessage(err))
          }
        }}
      >
        <Field label="Choisissez un nouveau mot de passe" htmlFor="np">
          <input id="np" type="password" minLength={6} required className="field" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
        {msg && <p className="text-[0.875rem] text-bad">{msg}</p>}
        <Button type="submit" variant="primary">
          Enregistrer le mot de passe
        </Button>
      </form>
    </Dialog>
  )
}

function Shell() {
  const { userId, profile, mode } = useAuth()
  const loc = useLocation()

  if (userId === undefined) return <Loading label="Connexion" />

  // Pages accessibles sans compte : connexion et lien d'invitation
  if (!userId || !profile) {
    if (loc.pathname.startsWith('/cprd/rejoindre/')) {
      return (
        <Routes>
          <Route path="/cprd/rejoindre/:token" element={lazyPage(<CprdJoin />)} />
        </Routes>
      )
    }
    if (loc.pathname.startsWith('/fqr/f/')) {
      return (
        <Routes>
          <Route path="/fqr/f/:id" element={lazyPage(<FqrOpen />)} />
        </Routes>
      )
    }
    if (loc.pathname.startsWith('/cprd/equipe/')) {
      return (
        <Routes>
          <Route path="/cprd/equipe/:token" element={lazyPage(<CprdTeamJoin />)} />
        </Routes>
      )
    }
    if (loc.pathname.startsWith('/rejoindre/')) {
      return (
        <Routes>
          <Route path="/rejoindre/:code" element={<JoinPage />} />
        </Routes>
      )
    }
    return <AuthPage />
  }

  // Un connecteur (Claude) demande l'accès à ce compte : écran d'accord, avant tout le reste
  if (oauthRequestId()) return <OAuthConsent email={profile.email} />

  const isBuyer = mode === 'buyer'
  const cprd = isCprdPath(loc.pathname)
  const fqr = isFqrPath(loc.pathname)
  return (
    <div className="flex min-h-dvh flex-col">
      {api.kind === 'mock' && (
        <p className="no-print bg-marker px-4 py-1 text-center text-night text-[0.8125rem] font-medium">
          Mode démonstration : les données restent dans ce navigateur.
        </p>
      )}
      <CprdResume />
      <header className={cx('app-bar no-print', cprd ? 'tool-cprd' : fqr ? 'tool-fqr' : isBuyer ? 'mode-buyer' : 'mode-company')} data-mode={cprd ? 'cprd' : fqr ? 'fqr' : mode}>
        <div className="mx-auto flex h-12 max-w-[1320px] sm:h-14 items-center justify-between gap-4 px-3 sm:px-6">
          <span className="flex min-w-0 items-center gap-2.5">
            <Logo />
            <ToolSwitch />
          </span>
          <UserMenu />
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1320px] flex-1 px-3 pt-3 pb-24 sm:px-6 sm:pt-7">
        <div key={loc.pathname.split('/').slice(0, 5).join('/')} className="anim-fade">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/profil" element={<ProfilePage />} />
          <Route path="/corbeille" element={<TrashPage />} />
          <Route
            path="/carte"
            element={
              <Suspense fallback={<Loading label="Ouverture de la carte" />}>
                <MissionMapPage />
              </Suspense>
            }
          />
          <Route
            path="/offres-recues"
            element={
              <Suspense fallback={<Loading />}>
                <InboxPage />
              </Suspense>
            }
          />
          <Route path="/fqr" element={lazyPage(<FqrHome />, 'Ouverture des FQR')} />
          <Route path="/fqr/p/:pid" element={lazyPage(<FqrProject />, 'Ouverture des FQR')} />
          <Route path="/fqr/f/:id" element={lazyPage(<FqrSheet />, 'Ouverture de la FQR')} />
          <Route path="/cprd" element={lazyPage(<CprdHome />, 'Ouverture du CPRD')} />
          <Route path="/cprd/p/:pid" element={lazyPage(<CprdProject />, 'Ouverture du CPRD')} />
          <Route path="/cprd/s/:sid" element={lazyPage(<CprdSheetPage />, 'Ouverture du CPRD')} />
          <Route path="/cprd/rejoindre/:token" element={lazyPage(<CprdJoin />)} />
          <Route path="/cprd/equipe/:token" element={lazyPage(<CprdTeamJoin />)} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/rejoindre/:code" element={<JoinPage />} />
          <Route path="/p/:pid" element={<ProjectPage />} />
          {isBuyer ? (
            <>
              <Route path="/p/:pid/l/:cid" element={<ConsultationLayout />}>
                <Route index element={<Navigate to="dpgf" replace />} />
                <Route path="dossier" element={<DossierTab />} />
                <Route path="dpgf" element={<DpgfTab />} />
                <Route path="offres" element={<OffersTab />} />
                <Route path="offres/:oid" element={<OfferEditor />} />
                <Route path="comparatif" element={<CompareTab />} />
                <Route path="decision" element={<DecisionTab />} />
                <Route path="questions" element={<QuestionsTab />} />
                <Route path="synthese" element={<SynthesePage />} />
              </Route>
            </>
          ) : (
            <Route path="/p/:pid/l/:cid" element={<ResponsePage />} />
          )}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </div>
      </main>
    </div>
  )
}

export default function App() {
  return (
    <HashRouter>
      <AuthProvider>
        <Shell />
        <LockedToast />
        <Version />
        <PasswordRecovery />
        <Onboarding />
        <ConfirmHost />
      </AuthProvider>
    </HashRouter>
  )
}
