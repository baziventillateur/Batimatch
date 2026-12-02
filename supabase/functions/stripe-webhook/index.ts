// Reçoit les événements Stripe et tient à jour la table subscriptions.
// Vérifie la signature (secret STRIPE_WEBHOOK_SECRET) avant tout. Sans JWT : c'est Stripe qui appelle.
import { createClient } from 'jsr:@supabase/supabase-js@2'

const TOLERANCE = 300

async function verify(payload: string, header: string, secret: string): Promise<boolean> {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]))
  const t = Number(parts['t'])
  const sigs = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3))
  if (!t || !sigs.length) return false
  if (Math.abs(Date.now() / 1000 - t) > TOLERANCE) return false
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${t}.${payload}`))
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return sigs.includes(hex)
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method', { status: 405 })
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET')
  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY')
  if (!secret || !stripeKey) return new Response('not_configured', { status: 503 })

  const payload = await req.text()
  const sig = req.headers.get('Stripe-Signature') ?? ''
  if (!(await verify(payload, sig, secret))) return new Response('bad_signature', { status: 400 })

  const event = JSON.parse(payload)
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  // Abonnement : on récupère l'état complet auprès de Stripe, plus fiable que le contenu de l'événement.
  const syncSub = async (subId: string, userId?: string) => {
    const r = await fetch(`https://api.stripe.com/v1/subscriptions/${subId}`, { headers: { Authorization: `Bearer ${stripeKey}` } })
    if (!r.ok) return
    const sub = await r.json()
    const uid = userId ?? sub.metadata?.user_id
    if (!uid) return
    const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end
    await sb.from('subscriptions').upsert({
      user_id: uid,
      stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id,
      stripe_subscription_id: sub.id,
      price_id: sub.items?.data?.[0]?.price?.id ?? null,
      status: sub.status,
      current_period_end: end ? new Date(end * 1000).toISOString() : null,
      updated_at: new Date().toISOString(),
    })
  }

  if (event.type === 'checkout.session.completed') {
    const s = event.data.object
    if (s.mode === 'subscription' && s.subscription) await syncSub(s.subscription, s.client_reference_id ?? undefined)
  } else if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    await syncSub(event.data.object.id)
  }
  return new Response('ok', { status: 200 })
})
