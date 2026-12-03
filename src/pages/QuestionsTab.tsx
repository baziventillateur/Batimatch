import { useOutletContext } from 'react-router-dom'
import type { Consultation } from '../lib/types'
import { Questions } from '../components/Questions'

/** Acheteur : questions des entreprises sur le lot, réponses privées ou publiées */
export default function QuestionsTab() {
  const c = useOutletContext<Consultation>()
  return <Questions lotId={c.id} buyer />
}
