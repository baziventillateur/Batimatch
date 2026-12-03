import { useOutletContext, useParams } from 'react-router-dom'
import type { Consultation } from '../lib/types'
import { Dossier } from '../components/Dossier'

/** Acheteur : pièces du dossier de consultation d'un lot */
export default function DossierTab() {
  const c = useOutletContext<Consultation>()
  const { pid = '' } = useParams()
  return <Dossier projectId={c.projectId || pid} lotId={c.id} editable={!c.locked} lotName={[c.lot, c.name].filter(Boolean).join(' ')} projectName={c.affaire} />
}
