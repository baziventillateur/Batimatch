// Ouvre une session Stripe Checkout (abonnement Batimatch Pro) pour l'utilisateur connecté.
// Clé Stripe côté serveur uniquement (secret STRIPE_SECRET_KEY). Prix TTC, mode réel.
import { createClient } from 'jsr:@supabase/supabase-js@2'

const PRICES = new Set(['price_1UiJIOIxnFq79wwOTWK6JARK', 'price_1UiJIQIxnFq79wwO2CMOgA9K'])
const ORIGIN = 'https://batimatch.paceapp.fr'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY')
  if (!stripeKey) return json({ error: 'stripe_not_configured' }, 503)

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: auth } = await sb.auth.getUser(token)
  const user = auth?.user
  if (!user || !user.email) return json({ error: 'auth' }, 401)

  const body = await req.json().catch(() => null)
  const priceId = body?.price_id
  if (typeof priceId !== 'string' || !PRICES.has(priceId)) return json({ error: 'price' }, 400)

  const { data: existing } = await sb.from('subscriptions').select('stripe_customer_id, status, current_period_end').eq('user_id', user.id).maybeSingle()
  if (existing && ['active', 'trialing'].includes(existing.status) && existing.current_period_end && new Date(existing.current_period_end) > new Date()) {
    return json({ error: 'already_pro' }, 409)
  }

  const form = new URLSearchParams()
  form.set('mode', 'subscription')
  form.set('line_items[0][price]', priceId)
  form.set('line_items[0][quantity]', '1')
  form.set('success_url', `${ORIGIN}/#/?abonnement=ok`)
  form.set('cancel_url', `${ORIGIN}/#/?abonnement=annule`)
  form.set('client_reference_id', user.id)
  form.set('metadata[user_id]', user.id)
  form.set('subscription_data[metadata][user_id]', user.id)
  if (existing?.stripe_customer_id) form.set('customer', existing.stripe_customer_id)
  else form.set('customer_email', user.email)

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${stripeKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  })
  if (!res.ok) {
    console.error('stripe checkout', res.status, (await res.text()).slice(0, 300))
    return json({ error: 'stripe_failed' }, 502)
  }
  const session = await res.json()
  return json({ url: session.url })
})
