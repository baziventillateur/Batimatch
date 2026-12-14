import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, RotateCcw, Trash2 } from 'lucide-react'
import { api, errorMessage } from '../data'
import type { TrashItems } from '../data/backend'
import { fmtDate } from '../lib/format'
import { Button, EmptyState, ErrorBox, Loading } from '../components/ui'
import { ask, notice } from '../components/confirm'

const RETENTION_DAYS = 30

/** Le délai de conservation court à partir de la mise à la corbeille */
function purgeIn(deletedAt: string | null | undefined): string {
  if (!deletedAt) return ''
  const end = new Date(deletedAt).getTime() + RETENTION_DAYS * 86_400_000
  const days = Math.max(0, Math.ceil((end - Date.now()) / 86_400_000))
  return days <= 1 ? 'supprimé demain' : `supprimé dans ${days} jours`
}

export default function TrashPage() {
  const [items, setItems] = useState<TrashItems | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      setItems(await api.listTrash())
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    try {
      await fn()
      await load()
    } catch (e) {
      notice(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const empty = items && !items.projects.length && !items.lots.length

  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-5">
      <Link to="/" className="inline-flex items-center gap-1 text-[0.875rem] text-ink-2 hover:text-ink">
        <ChevronLeft size={16} /> Accueil
      </Link>
      <div>
        <h1 className="font-title text-[2rem] leading-none font-bold">Corbeille</h1>
        <p className="mt-2 text-ink-2">
          Les projets et lots supprimés restent ici {RETENTION_DAYS} jours, puis disparaissent. Vous pouvez les restaurer avant.
        </p>
      </div>

      {error && <ErrorBox message={error} onRetry={load} />}
      {!items && !error && <Loading />}
      {empty && <EmptyState title="La corbeille est vide" />}

      {!!items?.projects.length && (
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">Projets</h2>
          {items.projects.map((p) => (
            <div key={p.id} className="panel flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="truncate font-semibold">{p.name}</p>
                <p className="text-[0.8438rem] text-ink-2">{purgeIn(p.deleted_at)}</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="primary" icon={<RotateCcw size={15} />} disabled={busy !== null} onClick={() => act(`p${p.id}`, () => api.restoreProject(p.id))}>
                  Restaurer
                </Button>
                <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} disabled={busy !== null} onClick={async () => (await ask(`Supprimer « ${p.name} » définitivement ? Impossible à annuler.`)) && act(`pp${p.id}`, () => api.purgeProject(p.id))}>
                  Supprimer définitivement
                </Button>
              </div>
            </div>
          ))}
        </section>
      )}

      {!!items?.lots.length && (
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">Lots</h2>
          {items.lots.map((l) => (
            <div key={l.id} className="panel flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="truncate font-semibold">{l.name}</p>
                <p className="text-[0.8438rem] text-ink-2">
                  Dans « {l.project_name} » · {purgeIn(l.deleted_at)}
                  {l.deleted_at ? ` (${fmtDate(l.deleted_at)})` : ''}
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="primary" icon={<RotateCcw size={15} />} disabled={busy !== null} onClick={() => act(`l${l.id}`, () => api.restoreLot(l.id))}>
                  Restaurer
                </Button>
                <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} disabled={busy !== null} onClick={async () => (await ask(`Supprimer « ${l.name} » définitivement ? Impossible à annuler.`)) && act(`ll${l.id}`, () => api.purgeLot(l.id))}>
                  Supprimer définitivement
                </Button>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
