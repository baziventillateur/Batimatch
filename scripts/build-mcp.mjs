// Assemble le connecteur Claude (mcp/server.ts + la logique partagée de src/lib) en un seul fichier
// pour la fonction Supabase « mcp ». À relancer après toute modification : node scripts/build-mcp.mjs
import { build } from 'esbuild'

const common = { bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', charset: 'utf8', legalComments: 'none', banner: { js: '// FICHIER GÉNÉRÉ par scripts/build-mcp.mjs — ne pas modifier ici.\n// deno-lint-ignore-file\n// @ts-nocheck' } }
// Deux fichiers (l'envoi d'une fonction est limité à 64 Ko par fichier) : la logique partagée, puis le serveur
await build({ ...common, entryPoints: ['mcp/lib.ts'], minify: true, outfile: 'supabase/functions/mcp/lib.ts' })
await build({ ...common, entryPoints: ['mcp/server.ts'], minifyWhitespace: true, outfile: 'supabase/functions/mcp/index.ts', external: ['npm:*', 'jsr:*', './lib.ts'] })
console.log('supabase/functions/mcp : index.ts et lib.ts assemblés')
