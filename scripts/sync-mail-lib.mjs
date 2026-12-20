// Embarque le contenu des e-mails du CPRD (src/lib/cprdMail.ts, le même que l'aperçu dans l'appli) dans la
// fonction d'envoi : un seul fichier ESM minifié, sans dépendance. À relancer après toute modification.
import { build } from 'esbuild'
await build({
  stdin: {
    contents: "export { composeCprdMail, handOf, pointOf } from './cprdMail'\nexport { normalizeRows } from './cprd'\n",
    resolveDir: new URL('../src/lib/', import.meta.url).pathname,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  legalComments: 'none',
  banner: { js: '// Généré par scripts/sync-mail-lib.mjs à partir de src/lib/cprdMail.ts et src/lib/cprd.ts : ne pas modifier ici.' },
  outfile: new URL('../supabase/functions/notify-email/cprd-mail.js', import.meta.url).pathname,
})
console.log('supabase/functions/notify-email/cprd-mail.js à jour')
