import { Check, Sparkles, X } from 'lucide-react'
import { cx } from './ui'

export const PRICE_ANNUAL = 'price_1UiJIOIxnFq79wwOTWK6JARK'
export const PRICE_MONTHLY = 'price_1UiJIQIxnFq79wwO2CMOgA9K'

const BENEFITS = [
  'Import de DPGF par IA, sans limite d’essais',
  'Comparatif, offres et invitations inchangés',
  'Paiement sécurisé par Stripe',
]

/**
 * Fenêtre affichée quand les essais gratuits de l'IA sont épuisés.
 * Se superpose à la fenêtre courante ; le bouton principal ouvre le paiement Stripe.
 */
export function ProPaywall({
  open,
  onClose,
  onChoose,
  busy,
}: {
  open: boolean
  onClose: () => void
  onChoose: (priceId: string) => void
  busy: boolean
}) {
  if (!open) return null
  return (
    <div
      className="pw-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pw-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div className="pw-glow pw-glow-a" aria-hidden="true" />
      <div className="pw-glow pw-glow-b" aria-hidden="true" />

      <div className="pw-card relative w-full max-w-md overflow-hidden rounded-2xl bg-night text-white">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label="Fermer"
          className="absolute top-3 right-3 z-[2] rounded-full p-1.5 text-white/60 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40"
        >
          <X size={18} />
        </button>

        <div className="relative px-6 pt-8 pb-6 sm:px-8">
          <div className="pw-step inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[0.75rem] font-semibold tracking-wide text-white/90" style={{ ['--d' as string]: '0ms' }}>
            <Sparkles size={13} /> Batimatch Pro
          </div>

          <h2 id="pw-title" className="pw-step font-title mt-4 text-[1.75rem] leading-[1.1] font-bold" style={{ ['--d' as string]: '90ms' }}>
            Vos 2 essais gratuits de l’IA sont utilisés
          </h2>
          <p className="pw-step mt-2 text-[0.9375rem] leading-relaxed text-white/70" style={{ ['--d' as string]: '160ms' }}>
            Pour continuer à importer vos DPGF par IA, passez à Batimatch Pro.
          </p>

          <ul className="mt-5 space-y-2.5">
            {BENEFITS.map((b, i) => (
              <li key={b} className="pw-step flex items-start gap-2.5 text-[0.9rem] text-white/85" style={{ ['--d' as string]: `${240 + i * 70}ms` }}>
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-good/25 text-good">
                  <Check size={13} strokeWidth={3} />
                </span>
                {b}
              </li>
            ))}
          </ul>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onChoose(PRICE_ANNUAL)}
              className={cx(
                'pw-step pw-plan relative rounded-xl border border-plan/70 bg-white/[0.06] p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/[0.1] disabled:opacity-60',
              )}
              style={{ ['--d' as string]: '430ms' }}
            >
              <span className="absolute -top-2.5 right-3 rounded-full bg-warn px-2 py-0.5 text-[0.6875rem] font-bold text-white">2 mois offerts</span>
              <span className="block text-[0.8125rem] text-white/70">Annuel</span>
              <span className="num mt-1 block text-[1.5rem] font-bold">490 € TTC</span>
              <span className="num block text-[0.8125rem] text-white/60">soit 40,83 € / mois</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onChoose(PRICE_MONTHLY)}
              className="pw-step pw-plan rounded-xl border border-white/15 bg-transparent p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/[0.06] disabled:opacity-60"
              style={{ ['--d' as string]: '500ms' }}
            >
              <span className="block text-[0.8125rem] text-white/70">Mensuel</span>
              <span className="num mt-1 block text-[1.5rem] font-bold">49 € TTC</span>
              <span className="num block text-[0.8125rem] text-white/60">par mois</span>
            </button>
          </div>

          <p className="pw-step mt-4 text-center text-[0.8125rem] text-white/60" style={{ ['--d' as string]: '560ms' }}>
            {busy ? 'Redirection vers le paiement…' : 'Vous serez redirigé vers une page de paiement sécurisée.'}
          </p>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="pw-step mt-2 w-full rounded-lg py-2 text-[0.875rem] text-white/60 transition-colors hover:text-white disabled:opacity-40"
            style={{ ['--d' as string]: '600ms' }}
          >
            Plus tard
          </button>
        </div>
      </div>
    </div>
  )
}
