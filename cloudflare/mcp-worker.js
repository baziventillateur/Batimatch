// Worker Cloudflare « batimatch-mcp » : donne au connecteur Claude l'adresse https://mcp-batimatch.paceapp.fr
// et renvoie chaque appel à la fonction Supabase « mcp ». Aucun secret ici : l'accès se fait avec le jeton de
// l'utilisateur, vérifié par la fonction.
const UPSTREAM = 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/mcp'
const ISSUER = 'https://uhdanxctslncwwmcziba.supabase.co/auth/v1'

export default {
  async fetch(request) {
    const url = new URL(request.url)
    const origin = url.origin
    const meta = `${origin}/.well-known/oauth-protected-resource`
    // Carte d'identité du connecteur : son adresse publique et le serveur de connexion (Supabase Auth)
    if (request.method === 'GET' && url.pathname.startsWith('/.well-known/oauth-protected-resource'))
      return Response.json({ resource: origin, authorization_servers: [ISSUER], bearer_methods_supported: ['header'], resource_name: 'Batimatch' }, { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' } })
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
