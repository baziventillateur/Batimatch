import { useEffect, useState } from 'react'
import { CalendarClock, Check, Layers } from 'lucide-react'
import { api } from '../data'
import type { ProjectPreview } from '../data/backend'

const fmtDay = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })

/** Carton d'invitation : le projet est reconnu à partir du code du lien, avant même la connexion */
export function InviteCard({ code }: { code: string }) {
  // undefined = recherche en cours ; null = code inconnu
  const [p, setP] = useState<ProjectPreview | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    api
      .projectPreview(code)
      .then((r) => alive && setP(r))
      .catch(() => alive && setP(null))
    return () => {
      alive = false
    }
  }, [code])

  if (p === null) {
    return (
      <p className="mb-5 rounded-md border border-warn/30 bg-warn-soft px-4 py-3 text-[0.9062rem] text-warn" role="status">
        Le code <strong className="num tracking-wider">{code}</strong> ne correspond à aucun projet. Vérifiez le lien transmis par l’acheteur ; vous pouvez tout de même créer votre compte.
      </p>
    )
  }

  const initial = (p?.buyer || p?.name || '?').trim().charAt(0).toUpperCase()
  return (
    <div className="invite mb-5 p-3.5" role="status" aria-live="polite">
      <div className="relative z-[1] flex items-center gap-3">
        <span className="invite-logo">{p?.logo_url ? <img src={p.logo_url} alt={`Logo ${p.buyer}`} /> : p ? initial : ''}</span>
        <div className="min-w-0 flex-1">
          {p ? (
            <>
              <p className="flex items-center gap-1.5 text-[0.75rem] font-semibold text-marker">
                <span className="invite-check">
                  <Check size={12} strokeWidth={3.5} />
                </span>
                Projet trouvé
              </p>
              <p className="truncate font-title text-[1.3125rem] leading-tight font-bold">{p.name}</p>
              {p.buyer.trim() && <p className="truncate text-[0.8438rem] text-white/75">{p.buyer.trim()} vous invite à répondre</p>}
            </>
          ) : (
            <>
              <p className="text-[0.75rem] text-white/70">Recherche du projet {code}…</p>
              <span className="invite-skel mt-1.5 block h-4 w-40" />
              <span className="invite-skel mt-1.5 block h-3 w-28" />
            </>
          )}
        </div>
      </div>
      {p && (
        <div className="relative z-[1] mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-white/10 pt-2.5 text-[0.8125rem] text-white/80">
          <span className="inline-flex items-center gap-1.5">
            <Layers size={14} className="text-white/60" />
            {p.lots > 0 ? `${p.lots} lot${p.lots > 1 ? 's' : ''} en consultation` : 'Lots bientôt en ligne'}
          </span>
          {p.due && (
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock size={14} className="text-marker" />
              Rendu le {fmtDay(p.due)}
            </span>
          )}
          <span className="num ml-auto tracking-[0.14em] text-white/55">{code}</span>
        </div>
      )}
    </div>
  )
}
