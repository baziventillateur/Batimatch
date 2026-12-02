import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

// Données structurées (application, tarifs, questions fréquentes) injectées dans index.html
function donneesStructurees(): Plugin {
  return {
    name: 'batimatch-jsonld',
    transformIndexHtml(html) {
      const faq = JSON.parse(readFileSync(new URL('./src/lib/faq.json', import.meta.url), 'utf-8')) as { q: string; a: string }[]
      const app = {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: 'Batimatch',
        url: 'https://batimatch.paceapp.fr/',
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        inLanguage: 'fr',
        description: 'Consultation d’entreprises du bâtiment : DPGF, offres en prix unitaires et comparatif automatique.',
        publisher: { '@type': 'Organization', name: 'PaceApp', url: 'https://paceapp.fr' },
        offers: [
          { '@type': 'Offer', name: 'Gratuit', price: '0', priceCurrency: 'EUR' },
          { '@type': 'Offer', name: 'Batimatch Pro mensuel', price: '49', priceCurrency: 'EUR' },
          { '@type': 'Offer', name: 'Batimatch Pro annuel', price: '490', priceCurrency: 'EUR' },
        ],
      }
      const page = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }
      const tag = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`
      return html.replace('<!--JSONLD-->', tag(app) + '\n    ' + tag(page))
    },
  }
}

// Numéro de version : 1.<nombre de publications>, avec la date et les dernières nouveautés
// (titres des publications), lus dans l'historique git au moment du build.
function version() {
  const git = (cmd: string) => execSync(`git ${cmd}`, { encoding: 'utf-8' }).trim()
  try {
    const total = Number(git('rev-list --count --no-merges HEAD'))
    const lines = git('log -15 --no-merges --date=iso-strict --pretty=format:%cd%x09%s').split('\n')
    return {
      numero: `1.${total}`,
      date: new Date().toISOString(),
      historique: lines.map((line, i) => {
        const [date, ...titre] = line.split('\t')
        return { numero: `1.${total - i}`, date, titre: titre.join(' ') }
      }),
    }
  } catch {
    return { numero: 'locale', date: new Date().toISOString(), historique: [] }
  }
}

// base: './' permet de servir l'app depuis n'importe quel sous-dossier
// (GitHub Pages, Netlify, ouverture locale du dossier dist).
export default defineConfig({
  base: './',
  define: { __VERSION__: JSON.stringify(version()) },
  plugins: [react(), tailwindcss(), donneesStructurees()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
} as Parameters<typeof defineConfig>[0])
