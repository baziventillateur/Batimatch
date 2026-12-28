// Assemble le connecteur Claude (mcp/server.ts + la logique partagée de src/lib) en un seul fichier
// pour la fonction Supabase « mcp ». À relancer après toute modification : node scripts/build-mcp.mjs
import { build } from 'esbuild'
import { copyFileSync } from 'node:fs'

const common = { bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', charset: 'utf8', legalComments: 'none', banner: { js: '// FICHIER GÉNÉRÉ par scripts/build-mcp.mjs — ne pas modifier ici.\n// deno-lint-ignore-file\n// @ts-nocheck' } }
// Deux fichiers : lib.ts (la logique partagée de src/lib, assemblée et compactée) et index.ts (le serveur, copie de
// mcp/server.ts : Supabase exécute le TypeScript tel quel).
await build({ ...common, entryPoints: ['mcp/lib.ts'], minify: true, outfile: 'supabase/functions/mcp/lib.ts' })
copyFileSync('mcp/server.ts', 'supabase/functions/mcp/index.ts')
copyFileSync('mcp/remind.ts', 'supabase/functions/mcp/remind.ts')
console.log('supabase/functions/mcp : index.ts et lib.ts prêts')
