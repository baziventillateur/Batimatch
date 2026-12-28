// Worker Cloudflare « batimatch-mcp » : donne au connecteur Claude l'adresse https://mcp-batimatch.paceapp.fr
// et renvoie chaque appel à la fonction Supabase « mcp ». Aucun secret ici : l'accès se fait avec le jeton de
// l'utilisateur, vérifié par la fonction.
const UPSTREAM = 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/mcp'
const ISSUER = 'https://uhdanxctslncwwmcziba.supabase.co/auth/v1'
const APP = 'https://batimatch.paceapp.fr'
const ICONS = { '/favicon.ico': '/icons/icon-192.png', '/favicon.png': '/icons/icon-192.png', '/favicon.svg': '/favicon.svg', '/apple-touch-icon.png': '/icons/icon-192.png', '/apple-touch-icon-precomposed.png': '/icons/icon-192.png' }

export default {
  async fetch(request) {
    const url = new URL(request.url)
    const origin = url.origin
    const meta = `${origin}/.well-known/oauth-protected-resource`
    // Carte d'identité du connecteur : son adresse publique et le serveur de connexion (Supabase Auth)
    if (request.method === 'GET' && url.pathname.startsWith('/.well-known/oauth-protected-resource'))
      return Response.json({ resource: origin, authorization_servers: [ISSUER], bearer_methods_supported: ['header'], resource_name: 'Batimatch' }, { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' } })
    // Icône et page d'accueil du connecteur : celles de Batimatch (Claude affiche l'icône de cette adresse)
    if (request.method === 'GET' && ICONS[url.pathname]) return fetch(APP + ICONS[url.pathname])
    if (request.method === 'GET' && url.pathname === '/' && (request.headers.get('accept') || '').includes('text/html'))
      return new Response(
        `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Batimatch</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon.png" type="image/png" sizes="192x192"><link rel="apple-touch-icon" href="/apple-touch-icon.png"></head><body><p>Connecteur Claude de <a href="${APP}">Batimatch</a>.</p></body></html>`,
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      )
    const headers = new Headers(request.headers)
    headers.set('x-forwarded-host', url.hostname)
    const res = await fetch(UPSTREAM + (url.pathname === '/' ? '' : url.pathname) + url.search, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      redirect: 'manual',
    })
    // Non connecté : la réponse indique où trouver la carte d'identité, à l'adresse publique
    if (res.status !== 401) return res
    const out = new Headers(res.headers)
    out.set('WWW-Authenticate', `Bearer resource_metadata="${meta}"`)
    return new Response(res.body, { status: 401, headers: out })
  },
}
