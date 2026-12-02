import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from '.'
import { toProfile } from './rows'
import type { Profile, Role } from '../lib/types'

/** Mode choisi sur cet appareil ; sans choix, c'est le rôle de l'inscription. Effacé à la déconnexion. */
const MODE = 'batimatch:mode'
const readMode = (uid: string | null | undefined): Role | null => {
  try {
    const v = JSON.parse(localStorage.getItem(MODE) ?? 'null')
    return v && v.uid === uid && (v.mode === 'buyer' || v.mode === 'company') ? v.mode : null
  } catch {
    return null
  }
}

interface AuthState {
  /** undefined = chargement en cours */
  userId: string | null | undefined
  profile: Profile | null
  refreshProfile: () => Promise<void>
  setProfile: (p: Profile) => void
  /** Mode d'affichage en cours : « buyer » = je consulte, « company » = je chiffre */
  mode: Role
  setMode: (m: Role) => void
}

const Ctx = createContext<AuthState>({ userId: undefined, profile: null, refreshProfile: async () => {}, setProfile: () => {}, mode: 'company', setMode: () => {} })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [userId, setUserId] = useState<string | null | undefined>(undefined)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [override, setOverride] = useState<Role | null>(null)

  const loadProfile = useCallback(async (id: string | null) => {
    if (!id) {
      setProfile(null)
      return
    }
    try {
      const row = await api.getProfile(id)
      setProfile(row ? toProfile(row) : null)
    } catch {
      setProfile(null)
    }
  }, [])

  useEffect(() => {
    let alive = true
    api.getUserId().then(async (id) => {
      if (!alive) return
      await loadProfile(id)
      setUserId(id)
    })
    const off = api.onAuthChange(async (id) => {
      await loadProfile(id)
      setUserId(id)
      if (!id) {
        try {
          localStorage.removeItem(MODE)
        } catch {
          /* ignoré */
        }
      }
    })
    return () => {
      alive = false
      off()
    }
  }, [loadProfile])

  const refreshProfile = useCallback(() => loadProfile(userId ?? null), [loadProfile, userId])

  useEffect(() => setOverride(readMode(userId)), [userId])
  const mode: Role = override ?? profile?.role ?? 'company'
  const setMode = useCallback(
    (m: Role) => {
      setOverride(m)
      try {
        localStorage.setItem(MODE, JSON.stringify({ uid: userId, mode: m }))
      } catch {
        /* ignoré */
      }
    },
    [userId],
  )

  return <Ctx.Provider value={{ userId, profile, refreshProfile, setProfile, mode, setMode }}>{children}</Ctx.Provider>
}

export const useAuth = () => useContext(Ctx)

/** Code projet mémorisé quand une entreprise arrive par un lien d'invitation avant d'être connectée */
const PENDING = 'batimatch:pending-code'
export const pendingCode = {
  get: () => {
    try {
      return sessionStorage.getItem(PENDING)
    } catch {
      return null
    }
  },
  set: (c: string) => {
    try {
      sessionStorage.setItem(PENDING, c)
    } catch {
      /* ignoré */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(PENDING)
    } catch {
      /* ignoré */
    }
  },
}
