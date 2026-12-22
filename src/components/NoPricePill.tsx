// Pastille d'une ligne sans prix (SO, PM, compris) : même rendu dans le DPGF, la saisie des offres et chez l'entreprise.
import { NO_PRICE_LABEL, noPriceOf } from '../lib/calc'
import type { DpgfItem } from '../lib/types'
import { cx } from './ui'

const ICON = { SO: '∅', PM: '📝', Compris: '✓' } as const

/** « ∅ Sans objet », « 📝 Pour mémoire », « ✓ Compris en 2.1.4 » (la précision écrite dans l'unité est gardée) */
export function noPriceText(it: DpgfItem): string {
  const np = noPriceOf(it)
  if (!np) return ''
  const unit = it.unit.trim()
  // « compris en 2.1.4 », « PM voir art concerné » : on garde la précision, première lettre en capitale
  const detail = unit.split(/\s+/).length > 1 ? unit.charAt(0).toUpperCase() + unit.slice(1) : NO_PRICE_LABEL[np]
  return `${ICON[np]} ${detail}`
}

export function NoPricePill({ item, className }: { item: DpgfItem; className?: string }) {
  const np = noPriceOf(item)
  if (!np) return null
  return (
    <span
      className={cx('inline-flex h-7 max-w-full items-center truncate rounded-[5px] bg-paper px-2 text-[0.75rem] font-semibold whitespace-nowrap text-ink-3 ring-1 ring-line-2', className)}
      title={`${NO_PRICE_LABEL[np]} (unité « ${item.unit} ») : rien à chiffrer, la ligne ne compte pas dans les lignes à remplir.`}
    >
      <span className="truncate">{noPriceText(item)}</span>
    </span>
  )
}
