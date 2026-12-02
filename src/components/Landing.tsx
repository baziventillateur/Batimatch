import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import faq from '../lib/faq.json'
import { Building2, EyeOff, FileUp, HardHat, MailPlus, Scale, Smartphone } from 'lucide-react'

/** Questions fréquentes : reprises telles quelles dans les données structurées de index.html */
export const FAQ: { q: string; a: string }[] = faq

const BUYER = ['Créez le projet et un lot par corps d’état, avec sa date de rendu.', 'Déposez la DPGF : collée depuis Excel ou lue par l’IA.', 'Invitez les entreprises par e-mail ou avec le code projet.', 'Le comparatif se remplit à chaque offre reçue : écarts, oublis, moins-disant.']
const COMPANY = ['Ouvrez le lien reçu : le projet est reconnu, un e-mail et un mot de passe suffisent.', 'Saisissez vos prix unitaires ligne par ligne, ou collez votre colonne Excel.', 'Ajoutez vos variantes, vos réserves et votre notice technique.', 'Envoyez. L’offre reste modifiable jusqu’à la date de rendu.']

const POINTS: { icon: ReactNode; t: string; d: string }[] = [
  { icon: <FileUp size={20} />, t: 'DPGF en deux minutes', d: 'Collage Excel ou lecture du PDF par l’IA, avec relecture avant validation.' },
  { icon: <EyeOff size={20} />, t: 'Budget confidentiel', d: 'Vos prix budget restent chez vous. Vous les affichez d’un clic pour situer une offre.' },
  { icon: <Scale size={20} />, t: 'Comparatif qui se fait seul', d: 'Écart à la médiane, lignes non chiffrées remises à niveau, prix anormaux signalés.' },
  { icon: <MailPlus size={20} />, t: 'Invitations et relances', d: 'Un e-mail avec le lien direct vers la DPGF, et une relance en un clic avant la date.' },
  { icon: <Smartphone size={20} />, t: 'Pensé pour le chantier', d: 'Interface condensée, lisible sur un petit téléphone, installable comme une appli.' },
]

/** Fait apparaître chaque bloc quand il entre à l'écran */
function useReveal() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const els = Array.from(root.querySelectorAll<HTMLElement>('.land-reveal'))
    if (!('IntersectionObserver' in window)) return els.forEach((e) => e.classList.add('is-in'))
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('is-in')
            io.unobserve(e.target)
          }
        }),
      { threshold: 0.15 },
    )
    els.forEach((e) => io.observe(e))
    return () => io.disconnect()
  }, [])
  return ref
}

const d = (ms: number) => ({ '--d': `${ms}ms` }) as CSSProperties

function Steps({ icon, title, steps, delay }: { icon: ReactNode; title: string; steps: string[]; delay: number }) {
  return (
    <div className="land-card land-reveal p-4 sm:p-5" style={d(delay)}>
      <h3 className="flex items-center gap-2 font-title text-[1.375rem] leading-tight font-bold">
        <span className="text-plan">{icon}</span>
        {title}
      </h3>
      <ol className="mt-3 grid gap-2.5 text-[0.9375rem] text-ink-2">
        {steps.map((s, i) => (
          <li key={s} className="flex gap-2.5">
            <span className="land-num">{i + 1}</span>
            <span className="pt-0.5">{s}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Informations légales" className={className}>
      <a href="./conditions/" className="hover:underline">Conditions générales</a>
      <a href="./confidentialite/" className="hover:underline">Confidentialité</a>
      <a href="./mentions-legales/" className="hover:underline">Mentions légales</a>
      <a href="mailto:contact@paceapp.fr" className="hover:underline">contact@paceapp.fr</a>
    </nav>
  )
}

/** Bas de la page d'accueil : fonctionnement, points forts, tarifs, questions, pied de page */
export function Landing({ onStart }: { onStart: () => void }) {
  const ref = useReveal()
  return (
    <div ref={ref} className="land">
      <div className="mx-auto grid max-w-[1100px] gap-12 px-4 py-12 sm:px-8 sm:py-16 lg:gap-16">
        <section aria-labelledby="l-how">
          <h2 id="l-how" className="land-reveal font-title text-[1.875rem] leading-tight font-bold sm:text-[2.375rem]">
            Un dossier, deux côtés de la table
          </h2>
          <p className="land-reveal mt-1 max-w-[60ch] text-ink-2">L’acheteur prépare la consultation, les entreprises répondent dans le même cadre. Personne ne ressaisit rien.</p>
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <Steps icon={<HardHat size={22} />} title="Vous lancez la consultation" steps={BUYER} delay={0} />
            <Steps icon={<Building2 size={22} />} title="Vous répondez à une consultation" steps={COMPANY} delay={120} />
          </div>
        </section>

        <section aria-labelledby="l-points">
          <h2 id="l-points" className="land-reveal font-title text-[1.875rem] leading-tight font-bold sm:text-[2.375rem]">
            Ce qui vous fait gagner du temps
          </h2>
          <ul className="mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            {POINTS.map((p, i) => (
              <li key={p.t} className="land-reveal flex gap-3" style={d(i * 70)}>
                <span className="mt-0.5 grid h-9 w-9 flex-none place-items-center rounded-lg bg-plan-soft text-plan">{p.icon}</span>
                <span>
                  <span className="block font-semibold">{p.t}</span>
                  <span className="block text-[0.9062rem] leading-snug text-ink-2">{p.d}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="l-prix">
          <h2 id="l-prix" className="land-reveal font-title text-[1.875rem] leading-tight font-bold sm:text-[2.375rem]">
            Tarifs
          </h2>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <div className="land-card land-reveal p-4 sm:p-5">
              <h3 className="font-title text-[1.25rem] font-bold">Entreprise qui répond</h3>
              <p className="num mt-1 text-[1.75rem] leading-none font-bold">0 €</p>
              <p className="mt-2 text-[0.9062rem] text-ink-2">Répondre aux consultations est gratuit, sans limite.</p>
            </div>
            <div className="land-card land-reveal p-4 sm:p-5" style={d(90)}>
              <h3 className="font-title text-[1.25rem] font-bold">Acheteur</h3>
              <p className="num mt-1 text-[1.75rem] leading-none font-bold">0 €</p>
              <p className="mt-2 text-[0.9062rem] text-ink-2">Projets, lots, offres, comparatif et aide à la décision. 2 imports de DPGF par IA offerts.</p>
            </div>
            <div className="land-reveal rounded-xl bg-night p-4 text-white shadow-[var(--shadow-3)] sm:p-5" style={d(180)}>
              <h3 className="font-title text-[1.25rem] font-bold">Batimatch Pro</h3>
              <p className="num mt-1 text-[1.75rem] leading-none font-bold">
                49 € <span className="text-[0.875rem] font-medium text-white/70">TTC par mois</span>
              </p>
              <p className="num mt-1 text-[0.9062rem] text-white/80">
                ou <span className="marker px-1 font-semibold text-night">490 € TTC par an</span>
              </p>
              <p className="mt-2 text-[0.9062rem] text-white/75">Import de DPGF par IA sans limite d’essais. Paiement par carte, sécurisé par Stripe.</p>
            </div>
          </div>
        </section>

        <section aria-labelledby="l-faq" className="grid gap-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-10">
          <div className="land-reveal">
            <h2 id="l-faq" className="font-title text-[1.875rem] leading-tight font-bold sm:text-[2.375rem]">
              Questions fréquentes
            </h2>
            <p className="mt-1 text-ink-2">
              Une autre question ? Écrivez à{' '}
              <a className="font-medium text-plan underline-offset-2 hover:underline" href="mailto:contact@paceapp.fr">
                contact@paceapp.fr
              </a>
              .
            </p>
            <button type="button" onClick={onStart} className="cta-pulse mt-5 inline-flex h-11 items-center rounded-[6px] bg-plan px-5 font-semibold text-white transition-transform hover:-translate-y-0.5">
              Créer mon compte
            </button>
          </div>
          <div className="land-card land-faq land-reveal" style={d(100)}>
            {FAQ.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      </div>

      <footer className="border-t border-line bg-sheet">
        <div className="mx-auto flex max-w-[1100px] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-5 text-[0.8438rem] text-ink-2 sm:px-8">
          <span>
            <span className="font-title text-[1.0625rem] font-bold text-ink">Batimatch</span> by{' '}
            <a href="https://paceapp.fr" target="_blank" rel="noreferrer" className="font-semibold hover:underline">
              PaceApp
            </a>
          </span>
          <LegalLinks className="flex flex-wrap gap-x-5 gap-y-1" />
        </div>
      </footer>
    </div>
  )
}
