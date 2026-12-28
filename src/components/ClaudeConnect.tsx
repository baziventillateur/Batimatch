// Profil › Connecter Claude : adresse du connecteur, lecture seule, dernières actions (réservé à l'administrateur)
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Copy } from 'lucide-react'
import { api, errorMessage, type McpStatus } from '../data'
import { Button, Toggle } from './ui'

export const MCP_URL = 'https://mcp-batimatch.paceapp.fr'
const TOOL: Record<string, string> = {
  list_projects: 'Projets lus',
  search_fqr: 'Recherche de FQR',
  get_fqr: 'FQR lue',
  fqr_overview: 'Suivi des FQR',
  list_fqr_templates: 'Modèles lus',
  list_fqr_contacts: 'Intervenants lus',
  search_cprd: 'Recherche de CPRD',
  get_cprd: 'CPRD lu',
  create_fqr_draft: '📝 Brouillon créé',
  update_fqr_draft: '✏️ Brouillon modifié',
  add_fqr_attachment: '📎 Pièce ajoutée',
  create_fqr_indice: '↻ Nouvel indice',
  prepare_fqr_send: 'Envoi préparé',
  send_fqr: '📨 FQR envoyée',
  prepare_reminders: 'Relances préparées',
  send_reminders: '🔔 Relances envoyées',
}
const STATUS: Record<string, string> = { ok: '', refused: 'refusé', rate_limited: 'débit', blocked: 'bloqué', error: 'erreur' }
const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

export function ClaudeConnect() {
  const [s, setS] = useState<McpStatus | null>(null)
  const [all, setAll] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = (limit: number) => api.mcpStatus(limit).then(setS, () => setS(null))
  useEffect(() => {
    void load(5)
  }, [])
  if (!s?.allowed) return null
  return (
    <section className="panel grid gap-3 p-5">
      <div>
        <h2 className="font-title text-[1.25rem] leading-none font-bold">🤖 Connecter Claude</h2>
        <p className="mt-1 text-[0.8125rem] text-ink-2">Claude consulte vos FQR et vos CPRD, et peut rédiger une FQR avec vous. Il agit avec vos droits, sans jamais rien supprimer.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md bg-paper px-2.5 py-1.5 text-[0.8125rem]">{MCP_URL}</code>
        <Button
          size="sm"
          icon={copied ? <Check size={14} /> : <Copy size={14} />}
          onClick={() => void navigator.clipboard.writeText(MCP_URL).then(() => (setCopied(true), window.setTimeout(() => setCopied(false), 1500)))}
        >
          {copied ? 'Copié' : 'Copier'}
        </Button>
      </div>
      <p className="text-[0.75rem] text-ink-3">Dans Claude : Paramètres › Connecteurs › Ajouter un connecteur personnalisé › collez l’adresse › connectez-vous avec ce compte.</p>
      <div title="Activée : Claude lit seulement. Désactivée : il peut créer des brouillons de FQR, y joindre des pièces, envoyer et relancer après votre « oui » sur un récapitulatif.">
        <Toggle
          checked={s.read_only}
          onChange={(on) => {
            setError(null)
            setS({ ...s, read_only: on })
            api.setMcpReadOnly(on).catch((e) => (setError(errorMessage(e)), void load(all ? 50 : 5)))
          }}
          label={
            <span>
              🔒 Lecture seule <span className="text-ink-3">· {s.read_only ? 'Claude lit, sans rien créer' : 'Claude peut créer des FQR, les envoyer et relancer, après votre accord'}</span>
            </span>
          }
        />
      </div>
      {error && <p className="text-[0.75rem] text-bad">{error}</p>}
      <div className="text-[0.8125rem]">
        <p className="mb-1 font-semibold text-ink-2">
          Dernières actions{' '}
          <span className="font-normal text-ink-3">
            · aujourd’hui : {s.drafts_today} brouillon{s.drafts_today > 1 ? 's' : ''}, {s.sends_today} envoi{s.sends_today > 1 ? 's' : ''}
          </span>
        </p>
        {s.recent.length === 0 ? (
          <p className="text-ink-3">Aucune pour l’instant.</p>
        ) : (
          <ul className="grid gap-0.5">
            {s.recent.map((r, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-2">
                <span className="num w-24 shrink-0 text-ink-3">{when(r.at)}</span>
                <span>{TOOL[r.tool] ?? r.tool}</span>
                {r.fqr && (
                  <Link to={`/fqr/f/${r.fqr.id}`} className="text-plan hover:underline">
                    FQR N°{String(r.fqr.number).padStart(2, '0')} ind. {r.fqr.indice}
                  </Link>
                )}
                {STATUS[r.status] && <span className="text-warn">({STATUS[r.status]})</span>}
              </li>
            ))}
          </ul>
        )}
        {!all && s.recent.length >= 5 && (
          <button type="button" className="mt-1 font-semibold text-plan hover:underline" onClick={() => (setAll(true), void load(50))}>
            Tout voir
          </button>
        )}
      </div>
    </section>
  )
}
