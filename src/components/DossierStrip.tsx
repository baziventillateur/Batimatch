import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { FolderOpen, FolderPlus } from 'lucide-react'
import { api } from '../data'
import { fmtSize } from '../lib/files'
import { FILES_EVENT } from '../lib/uploads'

/**
 * Rappel du dossier de consultation en tête de la DPGF (acheteur) :
 * les entreprises reçoivent ces pièces avec la DPGF.
 */
export function DossierStrip({ projectId, lotId }: { projectId: string; lotId: string }) {
  const [stat, setStat] = useState<{ n: number; size: number } | null>(null)
  useEffect(() => {
    const load = () =>
      api.listFiles(projectId, lotId).then(
        (r) => setStat({ n: r.length, size: r.reduce((s, f) => s + f.size, 0) }),
        () => setStat(null),
      )
    load()
    window.addEventListener(FILES_EVENT, load)
    return () => window.removeEventListener(FILES_EVENT, load)
  }, [projectId, lotId])
  if (!stat) return null
  const has = stat.n > 0
  return (
    <div className="no-print flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-line bg-sheet px-3 py-2">
      <span className={has ? 'text-[#c9a400]' : 'text-ink-3'}>{has ? <FolderOpen size={20} /> : <FolderPlus size={20} />}</span>
      <p className="min-w-0 flex-1 text-[0.875rem]">
        <span className="font-semibold">Dossier de consultation</span>
        <span className="text-ink-2">
          {has
            ? ` : ${stat.n} pièce${stat.n > 1 ? 's' : ''}, ${fmtSize(stat.size)}, joint${stat.n > 1 ? 's' : ''} à la DPGF pour les entreprises.`
            : ' : ajoutez les plans, le CCTP et les pièces du DCE. Les entreprises les consultent et les téléchargent avec la DPGF.'}
        </span>
      </p>
      <Link to="../dossier" relative="path" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-sheet px-2.5 text-[0.8125rem] font-medium hover:border-plan hover:text-plan">
        {has ? 'Ouvrir le dossier' : 'Ajouter le dossier'}
      </Link>
    </div>
  )
}
