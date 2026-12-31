// Test des règles d'accès du schéma sur un Postgres local (PGlite) qui simule Supabase.
// Lancer : node supabase/test/rls.test.mjs
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const db = new PGlite()
const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')
const example = readFileSync(new URL('../example.sql', import.meta.url), 'utf8')

// — Simulation minimale de Supabase : rôles, auth.users, auth.uid(), stockage —
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', email_confirmed_at timestamptz default now(),
    instance_id uuid, aud text, role text, encrypted_password text, raw_app_meta_data jsonb, created_at timestamptz, updated_at timestamptz,
    banned_until timestamptz, confirmation_token text, recovery_token text, email_change_token_new text, email_change text);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon;
  grant execute on function auth.uid() to authenticated, anon;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant usage on schema storage to authenticated, anon;
  grant select, insert, update, delete on storage.objects to authenticated;
`)

await db.exec(schema)
await db.exec(schema) // le script doit pouvoir être relancé
console.log('✓ schéma appliqué deux fois sans erreur')

const B = '11111111-1111-1111-1111-111111111111'
const C1 = '22222222-2222-2222-2222-222222222222'
const C2 = '33333333-3333-3333-3333-333333333333'
await db.exec(`
  insert into auth.users (id, email, raw_user_meta_data) values
  ('${B}', 'acheteur@test.fr', '{"role":"buyer","first_name":"Émir","last_name":"K","company_name":"Léon Grosse"}'),
  ('${C1}', 'c1@test.fr', '{"role":"company","company_name":"TP Val-de-Seine","phone":"0102030405"}'),
  ('${C2}', 'c2@test.fr', '{"role":"company","company_name":"Bitumes & Bordures"}');
`)
const roles = await db.query(`select id, role, company_name from public.profiles order by email`)
assert.equal(roles.rows.length, 3)
assert.equal(roles.rows.find((r) => r.id === B).role, 'buyer')
console.log('✓ profils créés à l’inscription')

// Exécute une requête en tant qu'utilisateur connecté
async function as(user, sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`)
  try {
    return await db.query(sql, params)
  } finally {
    await db.exec('reset role')
  }
}
async function fails(user, sql, label) {
  let ok = false
  try {
    await as(user, sql)
  } catch {
    ok = true
  }
  assert.ok(ok, `devrait échouer : ${label}`)
}

// Acheteur : projet, lot, données privées
const p = await as(B, `insert into public.projects (name, reference) values ('Résidence des Tilleuls', '24-017') returning id, access_code`)
const { id: pid, access_code: code } = p.rows[0]
assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/)
const lot = await as(B, `insert into public.lots (project_id, name, due_date, items) values ($1, 'Lot VRD', current_date + 7, '[{"id":"a","kind":"line"}]') returning id`, [pid])
const lid = lot.rows[0].id
await as(B, `insert into public.lot_private (lot_id, budget, budget_prices) values ($1, 375000, '{"a": 12.5}')`, [lid])
console.log('✓ acheteur : projet (code ' + code + '), lot et budget')

// Entreprise : rien avant d'avoir rejoint
assert.equal((await as(C1, `select * from public.projects`)).rows.length, 0)
assert.equal((await as(C1, `select * from public.lots`)).rows.length, 0)
await fails(C1, `insert into public.offers (lot_id, company_id) values ('${lid}', '${C1}')`, 'offre sans avoir rejoint')
await fails(C1, `select public.join_project('ZZZZZZ')`, 'code inconnu')
const joined = await as(C1, `select public.join_project($1) as pid`, [code.toLowerCase()])
assert.equal(joined.rows[0].pid, pid)
// Lot en brouillon : invisible, même dans la liste
assert.equal((await as(C1, `select * from public.lots`)).rows.length, 0)
assert.equal((await as(C1, `select * from public.project_lot_catalog($1)`, [pid])).rows.length, 0)
await fails(C1, `insert into public.lot_access (lot_id, user_id) values ('${lid}', '${C1}')`, 'demande sur un lot non publié')
// Publié : visible dans la liste (sans le DPGF), accès à demander
await as(B, `update public.lots set status = 'published' where id = $1`, [lid])
const cat = await as(C1, `select * from public.project_lot_catalog($1)`, [pid])
assert.equal(cat.rows.length, 1)
assert.equal(cat.rows[0].access, null)
assert.equal(cat.rows[0].line_count, 1)
assert.ok(!('items' in cat.rows[0]))
assert.equal((await as(C1, `select * from public.lots`)).rows.length, 0)
await fails(C1, `insert into public.offers (lot_id, company_id) values ('${lid}', '${C1}')`, 'offre sans accès au lot')
await fails(C1, `insert into public.lot_access (lot_id, user_id, status) values ('${lid}', '${C1}', 'approved')`, 'accès auto-accordé')
await as(C1, `insert into public.lot_access (lot_id, user_id) values ($1, $2)`, [lid, C1])
assert.equal((await as(C1, `update public.lot_access set status = 'approved' where lot_id = $1 returning lot_id`, [lid])).rows.length, 0)
assert.equal((await as(C1, `select * from public.lots`)).rows.length, 0)
assert.equal((await as(B, `select * from public.lot_access`)).rows.length, 1)
await as(B, `update public.lot_access set status = 'approved', decided_at = now() where lot_id = $1 and user_id = $2`, [lid, C1])
assert.equal((await as(C1, `select * from public.lots`)).rows.length, 1)
assert.equal((await as(C1, `select * from public.lot_private`)).rows.length, 0)
console.log('✓ lot : brouillon invisible, publié listé sans DPGF, accès sur demande validée par l’acheteur')
assert.equal((await as(C1, `select budget_prices from public.lot_private`)).rows.length, 0, 'prix budgets invisibles')
console.log('✓ entreprise : accès par code, lot visible, budget invisible')

// Ne pas répondre : motif obligatoire, visible de l'acheteur, réversible par l'entreprise
await fails(C1, `update public.lot_access set status = 'declined', comment = '  ' where lot_id = '${lid}' and user_id = '${C1}'`, 'ne pas répondre sans motif')
assert.equal((await as(C1, `update public.lot_access set status = 'declined', comment = 'Charge de travail' where lot_id = $1 and user_id = $2 returning lot_id`, [lid, C1])).rows.length, 1)
assert.equal((await as(B, `select comment from public.lot_access where lot_id = $1 and status = 'declined'`, [lid])).rows[0].comment, 'Charge de travail')
assert.equal((await as(C2, `update public.lot_access set status = 'declined', comment = 'intrus' where lot_id = $1 and user_id = $2 returning lot_id`, [lid, C2])).rows.length, 0, 'décliner sans accès')
assert.equal((await as(C1, `update public.lot_access set status = 'approved', comment = null where lot_id = $1 and user_id = $2 returning lot_id`, [lid, C1])).rows.length, 1, 'revenir sur sa décision')
console.log('✓ ne pas répondre : motif obligatoire, visible de l’acheteur, réversible')

// Offre de l'entreprise : brouillon invisible de l'acheteur, puis envoyée
const o = await as(C1, `insert into public.offers (lot_id, company_id, company_name, prices) values ($1, $2, 'TP Val-de-Seine', '{"a": 12}') returning id`, [lid, C1])
const oid = o.rows[0].id
assert.equal((await as(B, `select * from public.offers`)).rows.length, 0)
await as(C1, `update public.offers set status = 'submitted', submitted_at = now() where id = $1`, [oid])
assert.equal((await as(B, `select * from public.offers`)).rows.length, 1)
await fails(C1, `insert into public.offers (lot_id, company_id) values ('${lid}', '${C1}')`, 'deuxième offre sur le même lot')
console.log('✓ offre : brouillon privé, visible une fois envoyée, une seule par lot')

// L'acheteur ne peut pas modifier l'offre d'une entreprise
const upd = await as(B, `update public.offers set prices = '{"a": 1}' where id = $1 returning id`, [oid])
assert.equal(upd.rows.length, 0)
// …mais peut saisir une offre manuelle
await as(B, `insert into public.offers (lot_id, source, status, company_name) values ($1, 'manual', 'submitted', 'Réseaux IDF')`, [lid])
await fails(B, `insert into public.offers (lot_id, source, company_id) values ('${lid}', 'manual', '${C1}')`, 'offre manuelle au nom d’une entreprise inscrite')
console.log('✓ acheteur : offres des entreprises en lecture seule, offres manuelles possibles')

// Concurrence : C2 ne voit pas l'offre de C1 ni son profil, ni la demande d'accès de C1
await as(C2, `select public.join_project($1)`, [code])
assert.equal((await as(C2, `select * from public.lot_access`)).rows.length, 0)
assert.equal((await as(C2, `select * from public.lots`)).rows.length, 0)
assert.equal((await as(C2, `select * from public.offers`)).rows.length, 0)
assert.equal((await as(C2, `select * from public.profiles where id = '${C1}'`)).rows.length, 0)
assert.equal((await as(C2, `select * from public.project_members`)).rows.length, 1)
assert.equal((await as(B, `select * from public.profiles`)).rows.length, 3)
assert.equal((await as(C1, `select company_name from public.profiles where id = '${B}'`)).rows[0].company_name, 'Léon Grosse')
console.log('✓ cloisonnement entre entreprises, profils visibles par l’acheteur')

// Évaluation et commentaires internes
await as(B, `insert into public.offer_reviews (offer_id, lot_id, scores, verdict) values ($1, $2, '{"tech": 16}', 'favori')`, [oid, lid])
await as(B, `insert into public.offer_comments (offer_id, lot_id, author_id, body) values ($1, $2, $3, 'Très bon mémoire')`, [oid, lid, B])
assert.equal((await as(C1, `select * from public.offer_reviews`)).rows.length, 0)
assert.equal((await as(C1, `select * from public.offer_comments`)).rows.length, 0)
await fails(C1, `insert into public.offer_comments (offer_id, lot_id, author_id, body) values ('${oid}', '${lid}', '${C1}', 'x')`, 'commentaire par une entreprise')
console.log('✓ évaluation et commentaires réservés à l’acheteur')

// Date de rendu dépassée : l'offre est verrouillée
await as(B, `update public.lots set due_date = current_date - 1 where id = $1`, [lid])
const locked = await as(C1, `update public.offers set prices = '{"a": 9}' where id = $1 returning id`, [oid])
assert.equal(locked.rows.length, 0)
await as(B, `update public.lots set due_date = current_date + 3 where id = $1`, [lid])
const reopened = await as(C1, `update public.offers set prices = '{"a": 9}' where id = $1 returning id`, [oid])
assert.equal(reopened.rows.length, 1)
console.log('✓ offre verrouillée après la date de rendu, rouverte si l’acheteur la repousse')

// Lot suspendu : offre gelée ; accès refusé : le lot redevient invisible
await as(B, `update public.lots set status = 'suspended' where id = $1`, [lid])
assert.equal((await as(C1, `update public.offers set prices = '{"a": 8}' where id = $1 returning id`, [oid])).rows.length, 0)
assert.equal((await as(C1, `select * from public.lots`)).rows.length, 1)
await fails(C2, `insert into public.lot_access (lot_id, user_id) values ('${lid}', '${C2}')`, 'demande sur un lot suspendu')
await as(B, `update public.lots set status = 'published' where id = $1`, [lid])
await as(B, `update public.lot_access set status = 'refused' where lot_id = $1 and user_id = $2`, [lid, C1])
assert.equal((await as(C1, `select * from public.lots`)).rows.length, 0)
await as(B, `update public.lot_access set status = 'approved' where lot_id = $1 and user_id = $2`, [lid, C1])
console.log('✓ lot suspendu gelé, accès révocable par l’acheteur')

// Une entreprise ne peut pas modifier le lot ni créer de projet au nom d'un autre
const lotUpd = await as(C1, `update public.lots set name = 'pirate' where id = $1 returning id`, [lid])
assert.equal(lotUpd.rows.length, 0)
await fails(C1, `insert into public.projects (owner_id, name) values ('${B}', 'x')`, 'projet au nom d’un autre')
console.log('✓ lot non modifiable par une entreprise')

// Logos : chacun dans son dossier
await as(C1, `insert into storage.objects (bucket_id, name) values ('logos', '${C1}/logo.png')`)
await fails(C1, `insert into storage.objects (bucket_id, name) values ('logos', '${C2}/logo.png')`, 'logo dans le dossier d’un autre')
console.log('✓ stockage des logos cloisonné')

// Notice technique : dépôt dans son dossier sur un lot accessible, lecture par l'acheteur une fois l'offre envoyée
const f1 = `${lid}/${C1}/${oid}.pdf`
await as(C1, `insert into storage.objects (bucket_id, name) values ('offer-files', $1)`, [f1])
await fails(C2, `insert into storage.objects (bucket_id, name) values ('offer-files', '${lid}/${C2}/x.pdf')`, 'notice sans accès au lot')
await fails(C2, `insert into storage.objects (bucket_id, name) values ('offer-files', '${lid}/${C1}/x.pdf')`, 'notice dans le dossier d’un autre')
await fails(C1, `insert into storage.objects (bucket_id, name) values ('offer-files', '${lid}/manual/x.pdf')`, 'notice au nom de l’acheteur')
assert.equal((await as(C1, `select name from storage.objects where bucket_id = 'offer-files'`)).rows.length, 1)
assert.equal((await as(C2, `select name from storage.objects where bucket_id = 'offer-files'`)).rows.length, 0, 'notice invisible des concurrents')
const st = (await as(B, `select status from public.offers where id = $1`, [oid])).rows[0]?.status
assert.equal((await as(B, `select name from storage.objects where bucket_id = 'offer-files'`)).rows.length, st === 'submitted' ? 1 : 0)
await as(B, `insert into storage.objects (bucket_id, name) values ('offer-files', '${lid}/manual/y.pdf')`)
await as(C1, `update public.offers set tech_note = '{"path":"p","name":"n.pdf","size":1,"at":"x"}' where id = $1`, [oid])
console.log('✓ notice technique : dépôt cloisonné, lecture par l’acheteur après envoi')

// Plusieurs fichiers par offre ; commentaires par ligne réservés à l'acheteur, pièces comprises
await as(C1, `update public.offers set files = '[{"kind":"devis","path":"p","name":"d.pdf","size":1,"at":"x"},{"kind":"notice","path":"q","name":"n.png","size":1,"at":"x"}]' where id = $1`, [oid])
await fails(C1, `update public.offers set files = '{}' where id = '${oid}'`, 'fichiers : une liste')
await as(B, `insert into public.offer_comments (offer_id, lot_id, author_id, body, item_id, files) values ($1, $2, $3, 'PU élevé', 'ligne-1', '[{"path":"z","name":"photo.webp","size":9}]')`, [oid, lid, B])
await as(B, `insert into storage.objects (bucket_id, name) values ('offer-files', '${lid}/manual/note-1.webp')`)
assert.equal((await as(C1, `select * from public.offer_comments`)).rows.length, 0)
assert.equal((await as(C1, `select name from storage.objects where name like '%/manual/%'`)).rows.length, 0, 'pièces des commentaires invisibles de l’entreprise')
await fails(C1, `insert into public.offer_comments (offer_id, lot_id, author_id, body, item_id) values ('${oid}', '${lid}', '${C1}', 'x', 'ligne-1')`, 'commentaire de ligne par une entreprise')
console.log('✓ fichiers multiples et commentaires par ligne internes à l’acheteur')

// Notifications : créées par la base, lisibles par leur seul destinataire, non falsifiables
const nB = (await as(B, `select kind, read_at, data from public.notifications order by created_at`)).rows
assert.ok(nB.some((n) => n.kind === 'access_requested' && n.data.company === 'TP Val-de-Seine'), 'demande d’accès notifiée à l’acheteur')
assert.ok(nB.filter((n) => n.kind === 'access_requested').every((n) => n.read_at), 'demandes traitées : alertes soldées')
assert.ok(nB.some((n) => n.kind === 'lot_declined' && n.data.comment), 'refus de répondre notifié avec son motif')
const nC1 = (await as(C1, `select kind, user_id from public.notifications`)).rows
assert.ok(nC1.some((n) => n.kind === 'access_approved'), 'accès accepté notifié à l’entreprise')
assert.ok(nC1.some((n) => n.kind === 'access_refused'), 'accès refusé notifié à l’entreprise')
assert.ok(nC1.every((n) => n.user_id === C1), 'aucune alerte d’un autre compte')
await fails(C1, `insert into public.notifications (user_id, kind) values ('${B}', 'access_requested')`, 'alerte fabriquée')
await fails(C1, `update public.notifications set data = '{}' where user_id = '${C1}'`, 'contenu d’alerte modifié')
await as(C1, `update public.notifications set read_at = now() where user_id = $1`, [C1])
const stolen = await as(C2, `update public.notifications set read_at = now() where user_id = $1 returning id`, [C1])
assert.equal(stolen.rows.length, 0)
console.log('✓ notifications : créées par la base, cloisonnées, non falsifiables')

// Demandes SSO : déposées sans compte par request_sso(), lues et traitées par le seul administrateur
const A = '44444444-4444-4444-4444-444444444444'
await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${A}', 'baziventillateur@gmail.com', '{"role":"buyer","company_name":"Batimatch"}')`)
async function anon(sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role anon;`)
  try {
    return await db.query(sql, params)
  } finally {
    await db.exec('reset role')
  }
}
await anon(`select public.request_sso('Grand Groupe BTP', 'Claire Martin', ' Claire.Martin@GrandGroupe.fr ', '01 02 03 04 05', '51 à 200', 'microsoft', 'Nous utilisons Microsoft 365.')`)
await anon(`select public.request_sso('Grand Groupe BTP', 'Claire Martin', 'claire.martin@grandgroupe.fr')`) // doublon du jour : ignoré
let anonFails = 0
for (const sql of [
  `select public.request_sso('G', 'Claire Martin', 'a@b.fr')`,
  `select public.request_sso('Grand Groupe', 'Claire Martin', 'pas-un-email')`,
  `select * from public.sso_requests`,
  `insert into public.sso_requests (company_name, email) values ('x', 'x@y.fr')`,
  `select public.admin_ids()`,
]) {
  try {
    await anon(sql)
  } catch {
    anonFails++
  }
}
assert.equal(anonFails, 5, 'sans compte : seule request_sso() avec des données valides est possible')
const reqs = (await as(A, `select * from public.sso_requests`)).rows
assert.equal(reqs.length, 1, 'une seule demande malgré le doublon')
assert.equal(reqs[0].email, 'claire.martin@grandgroupe.fr')
assert.equal(reqs[0].status, 'new')
const rid = reqs[0].id
assert.equal((await as(B, `select * from public.sso_requests`)).rows.length, 0, 'demandes invisibles des autres comptes')
assert.equal((await as(C1, `select * from public.sso_messages`)).rows.length, 0)
assert.equal((await as(B, `update public.sso_requests set status = 'activated' returning id`)).rows.length, 0)
await fails(C1, `insert into public.sso_messages (request_id, kind, subject, body) values ('${rid}', 'reply', 'Bonjour', 'Message pirate')`, 'réponse envoyée par un non-admin')
const nA = (await as(A, `select kind, data, read_at from public.notifications`)).rows
assert.equal(nA.length, 1)
assert.equal(nA[0].kind, 'sso_requested')
assert.equal(nA[0].data.company, 'Grand Groupe BTP')
assert.equal((await as(B, `select * from public.notifications where kind = 'sso_requested'`)).rows.length, 0)
assert.deepEqual((await as(A, `select kind from public.sso_messages`)).rows.map((m) => m.kind), ['ack'])
await fails(A, `insert into public.sso_messages (request_id, kind) values ('${rid}', 'ack')`, 'accusé de réception fabriqué')
await fails(A, `insert into public.sso_messages (request_id, kind, subject, body) values ('${rid}', 'reply', '', '')`, 'réponse vide')
await as(A, `insert into public.sso_messages (request_id, kind, subject, body) values ($1, 'reply', 'Votre demande', 'Bonjour, parlons-en.')`, [rid])
assert.equal((await as(A, `select status from public.sso_requests`)).rows[0].status, 'contacted', 'répondre fait passer la demande à « contactée »')
assert.ok((await as(A, `select read_at from public.notifications`)).rows[0].read_at, 'alerte soldée une fois la réponse envoyée')
await as(A, `update public.sso_requests set status = 'activated', admin_note = 'Tenant reçu' where id = $1`, [rid])
await fails(A, `update public.sso_requests set email = 'autre@x.fr' where id = '${rid}'`, 'coordonnées de la demande modifiées')
await as(A, `delete from public.sso_requests where id = $1`, [rid])
assert.equal((await as(A, `select * from public.sso_messages`)).rows.length, 0)
console.log('✓ demandes SSO : dépôt sans compte encadré, traitement réservé à l’administrateur')

// Copie et verrouillage
await fails(C1, `select public.copy_project('${pid}')`, 'copie par un autre compte')
const cp = (await as(B, `select public.copy_project($1) as id`, [pid])).rows[0].id
const cpLots = (await as(B, `select id, status from public.lots where project_id = $1`, [cp])).rows
const srcLots = (await as(B, `select id from public.lots where project_id = $1`, [pid])).rows
assert.equal(cpLots.length, srcLots.length, 'tous les lots copiés')
assert.ok(cpLots.every((l) => l.status === 'draft'), 'lots de la copie en brouillon')
const cpOffers = (await as(B, `select company_id, source from public.offers where lot_id = any($1)`, [cpLots.map((l) => l.id)])).rows
assert.ok(cpOffers.length > 0 && cpOffers.every((o) => o.company_id === null && o.source === 'manual'), 'offres copiées détachées des entreprises')
assert.equal((await as(C1, `select * from public.projects where id = $1`, [cp])).rows.length, 0, 'copie invisible des entreprises')
assert.equal((await as(B, `select count(*)::int n from public.project_members where project_id = $1`, [cp])).rows[0].n, 0)

await fails(C1, `select public.lock_project('${cp}', '1234')`, 'verrouillage par un autre compte')
await fails(B, `select public.lock_project('${cp}')`, 'premier verrouillage sans code')
await fails(B, `select public.lock_project('${cp}', '12')`, 'code trop court')
await as(B, `select public.lock_project($1, $2)`, [cp, 'trame-2026'])
assert.ok((await as(B, `select locked_at from public.projects where id = $1`, [cp])).rows[0].locked_at, 'projet verrouillé')
assert.ok((await as(B, `select * from public.lots where project_id = $1`, [cp])).rows.length > 0, 'consultation toujours possible')
await fails(B, `update public.projects set name = 'x' where id = '${cp}'`, 'modifier un projet verrouillé')
await fails(B, `delete from public.projects where id = '${cp}'`, 'supprimer un projet verrouillé')
await fails(B, `update public.projects set locked_at = null where id = '${cp}'`, 'déverrouiller sans le code')
await fails(B, `update public.lots set name = 'x' where project_id = '${cp}'`, 'modifier un lot verrouillé')
await fails(B, `insert into public.lots (project_id, name) values ('${cp}', 'Nouveau')`, 'ajouter un lot à un projet verrouillé')
await fails(B, `update public.offers set discount_pct = 5 where lot_id = '${cpLots[0].id}'`, 'modifier une offre verrouillée')
await fails(B, `update public.lot_private set budget = 1 where lot_id = '${cpLots[0].id}'`, 'modifier un budget verrouillé')
await fails(B, `select * from public.project_locks`, 'lecture du code de verrouillage')
assert.equal((await as(B, `select public.unlock_project($1, $2) as r`, [cp, 'faux'])).rows[0].r, 'wrong')
assert.ok((await as(B, `select locked_at from public.projects where id = $1`, [cp])).rows[0].locked_at, 'toujours verrouillé après un code faux')
await fails(C1, `select public.unlock_project('${cp}', 'trame-2026')`, 'déverrouillage par un autre compte')
for (let i = 0; i < 4; i++) await as(B, `select public.unlock_project($1, 'faux')`, [cp])
assert.equal((await as(B, `select public.unlock_project($1, $2) as r`, [cp, 'trame-2026'])).rows[0].r, 'blocked', 'cinq codes faux bloquent les essais')
await db.exec(`update public.project_locks set failed_at = now() - interval '20 minutes'`)
assert.equal((await as(B, `select public.unlock_project($1, $2) as r`, [cp, 'trame-2026'])).rows[0].r, 'ok')
await as(B, `update public.lots set name = name where project_id = $1`, [cp])
await as(B, `select public.lock_project($1)`, [cp]) // le code existe déjà : un appel suffit
// Code oublié : code à usage unique, puis nouveau code
await as(B, `select public.request_lock_reset($1)`, [cp])
await fails(B, `select public.request_lock_reset('${cp}')`, 'deuxième demande de code trop rapprochée')
const reset = (await db.query(`select reset_code from public.project_locks where project_id = $1`, [cp])).rows[0].reset_code
assert.match(reset, /^\d{6}$/)
assert.equal((await as(B, `select public.reset_lock_code($1, '000000x', 'nouveau1') as r`, [cp])).rows[0].r, 'wrong')
assert.equal((await as(B, `select public.reset_lock_code($1, $2, 'nouveau1') as r`, [cp, reset])).rows[0].r, 'ok')
assert.equal((await as(B, `select locked_at from public.projects where id = $1`, [cp])).rows[0].locked_at, null)
await as(B, `select public.lock_project($1)`, [cp])
assert.equal((await as(B, `select public.unlock_project($1, 'trame-2026') as r`, [cp])).rows[0].r, 'wrong', 'ancien code refusé')
assert.equal((await as(B, `select public.unlock_project($1, 'nouveau1') as r`, [cp])).rows[0].r, 'ok')
// Un projet verrouillé gèle aussi les entreprises
await as(B, `select public.lock_project($1, 'gel-projet')`, [pid])
let frozen = 0
try { frozen = (await as(C1, `update public.offers set discount_pct = 1 where company_id = $1 returning id`, [C1])).rows.length } catch { frozen = 0 }
assert.equal(frozen, 0, 'offre d’une entreprise gelée sur un projet verrouillé')
assert.equal((await as(B, `select public.unlock_project($1, 'gel-projet') as r`, [pid])).rows[0].r, 'ok')
await as(B, `delete from public.projects where id = $1`, [cp])
console.log('✓ copie de projet, verrouillage par code, code oublié')

// Invitation par l'acheteur : compte existant accepté d'office, adresse inconnue rattachée à sa première connexion
const il1 = (await as(B, `insert into public.lots (project_id, name, due_date, status, items) values ($1, 'Lot invité 1', current_date + 9, 'published', '[]') returning id`, [pid])).rows[0].id
const il2 = (await as(B, `insert into public.lots (project_id, name, due_date, status, items) values ($1, 'Lot invité 2', current_date + 9, 'draft', '[]') returning id`, [pid])).rows[0].id
const c2mail = (await db.query(`select email from auth.users where id = $1`, [C2])).rows[0].email
await fails(C1, `select public.invite_company('${pid}', 'x@test.fr', array['${il1}']::uuid[])`, 'invitation par une entreprise')
await fails(B, `select public.invite_company('${pid}', 'pas-une-adresse', array['${il1}']::uuid[])`, 'adresse invalide')
await fails(B, `select public.invite_company('${pid}', 'x@test.fr', array[]::uuid[])`, 'invitation sans lot')
assert.equal((await as(B, `select public.invite_company($1, $2, array['${il1}', '${il2}']::uuid[]) as r`, [pid, c2mail.toUpperCase()])).rows[0].r, 'sent')
assert.equal((await as(C2, `select status from public.lot_access where lot_id = $1 and user_id = $2`, [il1, C2])).rows[0].status, 'approved', 'compte existant accepté d’office')
assert.equal((await as(B, `select public.invite_company($1, 'nouvelle@entreprise.fr', array['${il2}']::uuid[]) as r`, [pid])).rows[0].r, 'sent')
assert.equal((await as(B, `select public.invite_company($1, 'nouvelle@entreprise.fr', array['${il1}']::uuid[]) as r`, [pid])).rows[0].r, 'sent')
const invs = (await as(B, `select email, lot_ids, user_id from public.project_invitations where project_id = $1 order by email`, [pid])).rows
assert.equal(invs.length, 2)
assert.equal(invs.find((i) => i.email === 'nouvelle@entreprise.fr').lot_ids.length, 2, 'lots cumulés sur la même adresse')
assert.equal((await as(C1, `select * from public.project_invitations`)).rows.length, 0, 'invitations invisibles des entreprises')
await fails(C1, `insert into public.project_invitations (project_id, email) values ('${pid}', 'pirate@test.fr')`, 'invitation fabriquée à la main')
const NV = '99999999-0000-4000-8000-000000000001'
await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${NV}', 'nouvelle@entreprise.fr', '{"role":"company","company_name":"Nouvelle SARL"}')`)
assert.equal((await as(NV, `select public.claim_invitations() as n`)).rows[0].n, 1)
assert.equal((await as(NV, `select count(*)::int as n from public.lot_access where user_id = $1 and status = 'approved'`, [NV])).rows[0].n, 2)
assert.equal((await as(C1, `select public.claim_invitations() as n`)).rows[0].n, 0, 'aucune invitation pour une autre adresse')
// Publication d'un lot en brouillon : les entreprises invitées sont prévenues
await as(B, `update public.lots set status = 'published' where id = $1`, [il2])
assert.equal((await as(NV, `select * from public.notifications where kind = 'lot_published'`)).rows.length, 1)
assert.equal((await as(C2, `select * from public.notifications where kind = 'lot_published'`)).rows.length, 1)
assert.equal((await as(C1, `select * from public.notifications where kind = 'lot_published'`)).rows.length, 0)
console.log('✓ invitation : acheteur seulement, lots ouverts d’office, rattachement à la connexion, alerte à la publication')

// Relance : réservée à l'acheteur, pour une entreprise acceptée sans offre sur un lot ouvert, une fois par 24 h
const rl = (await as(B, `insert into public.lots (project_id, name, due_date, status, items) values ($1, 'Lot relance', current_date + 5, 'published', '[]') returning id`, [pid])).rows[0].id
await fails(B, `select public.remind_company('${rl}', '${C2}')`, 'relance sans accès accepté')
await as(C2, `insert into public.lot_access (lot_id, user_id) values ($1, $2)`, [rl, C2])
await as(B, `update public.lot_access set status = 'approved', decided_at = now() where lot_id = $1 and user_id = $2`, [rl, C2])
await fails(C1, `select public.remind_company('${rl}', '${C2}')`, 'relance par un autre compte')
await fails(C2, `select public.remind_company('${rl}', '${C2}')`, 'relance par l’entreprise elle-même')
assert.equal((await as(B, `select public.remind_company($1, $2) as r`, [rl, C2])).rows[0].r, 'sent')
await fails(B, `select public.remind_company('${rl}', '${C2}')`, 'deuxième relance dans les 24 h')
const rem = (await as(C2, `select kind, data, actor_id from public.notifications where kind = 'offer_reminder'`)).rows
assert.equal(rem.length, 1)
assert.equal(rem[0].data.lot, 'Lot relance')
assert.equal(rem[0].data.buyer, 'Léon Grosse')
assert.equal((await as(C1, `select * from public.notifications where kind = 'offer_reminder'`)).rows.length, 0)
assert.equal((await as(B, `select * from public.lot_reminders($1)`, [rl])).rows.length, 1)
assert.equal((await as(C1, `select * from public.lot_reminders($1)`, [rl])).rows.length, 0, 'relances invisibles des autres comptes')
await db.exec(`update public.notifications set created_at = now() - interval '2 days' where kind = 'offer_reminder'`)
await as(C2, `insert into public.offers (lot_id, company_id, status, submitted_at) values ($1, $2, 'submitted', now())`, [rl, C2])
await fails(B, `select public.remind_company('${rl}', '${C2}')`, 'relance d’une entreprise qui a répondu')
await as(B, `update public.lots set due_date = current_date - 1 where id = $1`, [rl])
await fails(B, `select public.remind_company('${rl}', '${C1}')`, 'relance sur un lot clôturé')
console.log('✓ relance : acheteur seulement, entreprise acceptée sans offre, une par 24 h')

// Projet exemple : copie du modèle dans le compte de l'acheteur, sans alerte ni accès pour les autres
await fails(B, `select public.open_example_project()`, 'exemple avant installation du modèle')
await db.exec(example)
await db.exec(example) // relançable
const demoAccounts = (await db.query(`select id, banned_until, encrypted_password from auth.users where email like '%.example'`)).rows
assert.ok(demoAccounts.length >= 10 && demoAccounts.every((u) => u.banned_until > new Date('2900-01-01') && u.encrypted_password === ''), 'comptes fictifs bloqués')
// Le mode Consultation est ouvert à chaque compte : l'exemple n'est plus réservé aux comptes créés en « acheteur »
const notifBefore = (await db.query(`select count(*)::int as n from public.notifications`)).rows[0].n
const ex = (await as(B, `select public.open_example_project() as id`)).rows[0].id
assert.equal((await as(B, `select public.open_example_project() as id`)).rows[0].id, ex, 'un seul exemple par acheteur')
const exProject = (await as(B, `select * from public.projects where id = $1`, [ex])).rows[0]
assert.equal(exProject.is_example, true)
assert.equal(exProject.owner_id, B)
const exLots = (await as(B, `select id, status, due_date from public.lots where project_id = $1`, [ex])).rows
assert.ok(exLots.length >= 5, 'au moins 5 lots')
const exIds = exLots.map((l) => l.id)
const exOffers = (await as(B, `select * from public.offers where lot_id = any($1)`, [exIds])).rows
assert.ok(exOffers.length >= 8, 'offres visibles de l’acheteur')
assert.ok(exOffers.some((o) => o.source === 'manual') && exOffers.some((o) => o.source === 'platform'))
const exAccess = (await as(B, `select status from public.lot_access where lot_id = any($1)`, [exIds])).rows.map((a) => a.status)
for (const st of ['pending', 'approved', 'refused', 'declined']) assert.ok(exAccess.includes(st), `accès « ${st} » présent`)
const awarded = (await as(B, `select awarded_offer_id from public.lot_private where lot_id = any($1) and awarded_offer_id is not null`, [exIds])).rows
assert.equal(awarded.length, 1)
assert.ok(exOffers.some((o) => o.id === awarded[0].awarded_offer_id), 'offre retenue présente')
assert.ok((await as(B, `select * from public.offer_reviews where lot_id = any($1)`, [exIds])).rows.length > 0)
assert.ok((await as(B, `select * from public.offer_comments where lot_id = any($1)`, [exIds])).rows.length > 0)
const exMembers = (await as(B, `select m.user_id, p.logo_url from public.project_members m join public.profiles p on p.id = m.user_id where m.project_id = $1`, [ex])).rows
assert.ok(exMembers.length >= 10 && exMembers.every((m) => m.logo_url?.startsWith('exemple/logos/')), 'entreprises visibles avec leur logo')
// CPRD de l'exemple : visibles de l'acheteur, dates calculées au jour de la copie, remarques signées par lui
const exCprd = (await as(B, `select public.cprd_list() as l`)).rows[0].l.filter((x) => x.project_id === ex)
assert.ok(exCprd.length >= 5, 'CPRD de l’exemple')
assert.deepEqual([...new Set(exCprd.map((x) => x.status))].sort(), ['draft', 'proposed', 'validated'])
assert.ok(exCprd.every((x) => x.lot_id && x.role === 'owner'))
const goSheet = exCprd.find((x) => x.trigram === 'BDO')
assert.ok(goSheet.rows.length >= 15 && /^\d{4}-\d{2}-\d{2}$/.test(goSheet.rows[0].planned) && /Z$/.test(goSheet.rows[0].mod), 'lignes datées')
assert.ok(goSheet.members >= 1, 'entreprise fictive rattachée')
const exNotes = (await as(B, `select author_id from public.cprd_notes where sheet_id = $1`, [goSheet.id])).rows
assert.ok(exNotes.length >= 2 && exNotes.every((n) => n.author_id === B), 'remarques signées par l’acheteur')
assert.equal((await as(C1, `select * from public.cprd_sheets where project_id = $1`, [ex])).rows.length, 0)
// Un exemple ouvert avant les CPRD les reçoit en relançant example.sql, une seule fois
await db.exec(`delete from public.cprd_sheets where project_id = '${ex}'`)
await db.exec(example)
await db.exec(example)
assert.equal((await db.query(`select count(*)::int as n from public.cprd_sheets where project_id = $1`, [ex])).rows[0].n, exCprd.length, 'CPRD ajoutés à un exemple existant')
assert.ok((await db.query(`select count(*)::int as n from public.cprd_notes n join public.cprd_sheets s on s.id = n.sheet_id where s.project_id = $1 and n.author_id = $2`, [ex, B])).rows[0].n >= 2)
// Accepter la demande en attente ne crée ni alerte ni e-mail
const pendingRow = (await as(B, `select lot_id, user_id from public.lot_access where lot_id = any($1) and status = 'pending'`, [exIds])).rows[0]
await as(B, `update public.lot_access set status = 'approved', decided_at = now() where lot_id = $1 and user_id = $2`, [pendingRow.lot_id, pendingRow.user_id])
assert.equal((await db.query(`select count(*)::int as n from public.notifications`)).rows[0].n, notifBefore, 'aucune alerte pour l’exemple')
// Relancer une entreprise fictive : accepté, mais rien n'est envoyé
const exOpen = (await as(B, `select a.lot_id, a.user_id from public.lot_access a join public.lots l on l.id = a.lot_id where l.project_id = $1 and a.status = 'approved' and l.due_date >= current_date and not exists (select 1 from public.offers o where o.lot_id = a.lot_id and o.company_id = a.user_id) limit 1`, [ex])).rows[0]
assert.equal((await as(B, `select public.remind_company($1, $2) as r`, [exOpen.lot_id, exOpen.user_id])).rows[0].r, 'example')
assert.equal((await db.query(`select count(*)::int as n from public.notifications`)).rows[0].n, notifBefore, 'aucune relance réelle dans l’exemple')
// Les autres comptes ne voient rien, et le code du projet exemple ne permet pas de le rejoindre
assert.equal((await as(C1, `select * from public.projects where id = $1`, [ex])).rows.length, 0)
assert.equal((await as(C2, `select * from public.offers where lot_id = any($1)`, [exIds])).rows.length, 0)
await fails(C1, `select public.join_project('${exProject.access_code}')`, 'rejoindre un projet exemple')
await fails(B, `select * from public.example_template`, 'lecture directe du modèle')
const B2 = '55555555-5555-5555-5555-555555555555'
await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${B2}', 'acheteur2@test.fr', '{"role":"buyer"}')`)
const ex2 = (await as(B2, `select public.open_example_project() as id`)).rows[0].id
assert.notEqual(ex2, ex)
assert.equal((await as(B2, `select * from public.projects where id = $1`, [ex])).rows.length, 0, 'exemple d’un autre acheteur invisible')
assert.equal((await as(B2, `select * from public.offers where lot_id = any($1)`, [exIds])).rows.length, 0)
// Supprimer l'exemple puis le rouvrir en donne un neuf
await as(B, `delete from public.projects where id = $1`, [ex])
const ex3 = (await as(B, `select public.open_example_project() as id`)).rows[0].id
assert.notEqual(ex3, ex)
assert.equal((await as(B, `select count(*)::int as n from public.lot_access where status = 'pending' and lot_id in (select id from public.lots where project_id = $1)`, [ex3])).rows[0].n, 1)
console.log('✓ projet exemple : copie privée par acheteur, comptes fictifs bloqués, aucune alerte')

// Questions-réponses d'un lot : privées entre l'entreprise et l'acheteur, publiables sans le nom de l'auteur
const qlot = (await as(B, `insert into public.lots (project_id, name, due_date, status) values ($1, 'Lot Q', current_date + 5, 'published') returning id`, [pid])).rows[0].id
try { await as(C2, `select public.join_project($1)`, [code]) } catch { /* déjà membre */ }
for (const c of [C1, C2]) await as(c, `insert into public.lot_access (lot_id, user_id) values ($1, $2) on conflict do nothing`, [qlot, c])
await as(B, `update public.lot_access set status = 'approved', decided_at = now() where lot_id = $1`, [qlot])
const qid = (await as(C1, `select public.ask_lot_question($1, 'Le forage est-il en Ø 64 ?') as id`, [qlot])).rows[0].id
try {
  assert.equal((await as(C1, `select * from public.lot_questions`)).rows.length, 0, 'table illisible en direct')
} catch (e) {
  assert.match(String(e), /permission denied/)
}
assert.equal((await as(C2, `select * from public.list_lot_questions($1)`, [qlot])).rows.length, 0, 'question privée invisible des autres')
const qB = (await as(B, `select * from public.list_lot_questions($1)`, [qlot])).rows
assert.equal(qB.length, 1)
assert.ok(qB[0].company_name, 'l’acheteur voit l’auteur')
await fails(C1, `select public.answer_lot_question('${qid}', 'oui', true)`, 'réponse par une entreprise')
await fails(C2, `select public.ask_lot_question('${lid}', 'Question sur un lot sans accès')`, 'question sans accès au lot')
await as(B, `select public.answer_lot_question($1, 'Oui, Ø 64 mm.', true)`, [qid])
const qC2 = (await as(C2, `select * from public.list_lot_questions($1)`, [qlot])).rows
assert.equal(qC2.length, 1, 'échange publié visible des autres entreprises')
assert.equal(qC2[0].company_name, null, 'sans le nom de l’auteur')
assert.equal(qC2[0].mine, false)
assert.equal((await as(C1, `select * from public.list_lot_questions($1)`, [qlot])).rows[0].mine, true)
const kinds = async (u) => (await as(u, `select kind from public.notifications where lot_id = $1 and kind like 'question%'`, [qlot])).rows.map((r) => r.kind)
assert.deepEqual(await kinds(B), ['question_asked'])
assert.deepEqual(await kinds(C1), ['question_answered'])
assert.deepEqual(await kinds(C2), ['question_published'])
await as(B, `select public.set_lot_question_public($1, false)`, [qid])
assert.equal((await as(C2, `select * from public.list_lot_questions($1)`, [qlot])).rows.length, 0, 'dépublié')
await fails(C1, `select public.delete_lot_question('${qid}')`, 'supprimer une question déjà répondue')
console.log('✓ questions-réponses : privées, réponse par l’acheteur seul, publication anonyme')


// Import des offres par e-mail : réglages et mails reçus lisibles par leur seul destinataire, aucune écriture côté appli
await db.exec(`insert into public.inbox_settings (user_id, token, senders) values ('${B}', 'abcdefgh12', '{"pro@test.fr"}')`)
await db.exec(`insert into public.inbox_items (user_id, resend_id, status, subject) values ('${B}', 're_1', 'questions', 'TR: Offre VRD')`)
assert.equal((await as(B, `select token from public.inbox_settings`)).rows[0].token, 'abcdefgh12')
assert.equal((await as(C1, `select * from public.inbox_settings`)).rows.length, 0)
assert.equal((await as(B, `select subject from public.inbox_items`)).rows.length, 1)
assert.equal((await as(C1, `select * from public.inbox_items`)).rows.length, 0)
await fails(B, `insert into public.inbox_items (user_id, subject) values ('${B}', 'faux')`, 'mail reçu inventé par le client')
await fails(B, `update public.inbox_settings set senders = '{"pirate@x.fr"}'`, 'adresse autorisée ajoutée sans la fonction')
const inboxUpd = await as(B, `update public.inbox_items set status = 'imported' returning id`).catch(() => ({ rows: [] }))
assert.equal(inboxUpd.rows.length, 0)
let dupe = false
try { await db.exec(`insert into public.inbox_items (user_id, resend_id) values ('${B}', 're_1')`) } catch { dupe = true }
assert.ok(dupe, 'un même mail Resend ne crée qu’une ligne')
await db.exec(`insert into storage.objects (bucket_id, name) values ('inbox-files', '${B}/x/offre.pdf'), ('inbox-files', '${C1}/y/offre.pdf')`)
assert.equal((await as(B, `select name from storage.objects where bucket_id = 'inbox-files'`)).rows.length, 1)
assert.equal((await as(C1, `select name from storage.objects where bucket_id = 'inbox-files'`)).rows.length, 1)
await db.exec(`insert into public.notifications (user_id, kind, data) values ('${B}', 'inbox_questions', '{"subject":"TR: Offre VRD"}')`)
console.log('✓ import par e-mail : adresse et mails reçus privés, écritures réservées à la fonction')


// CPRD : feuille par entreprise, lien d'invitation, visas réservés à l'acheteur, remarques et captures
const cprdProject = (await as(B, `insert into public.projects (name) values ('Bureaux Quai Ouest') returning id`)).rows[0].id
const sheet = (await as(B, `insert into public.cprd_sheets (project_id, company_name, company_email, trigram) values ($1, 'TP Val-de-Seine', 'c1@test.fr', 'TPV') returning id, token`, [cprdProject])).rows[0]
assert.match(sheet.token, /^[0-9a-f]{32}$/)
assert.equal((await as(C1, `select * from public.cprd_sheets`)).rows.length, 0)
assert.equal((await as(C1, `select public.cprd_list() as l`)).rows[0].l.length, 0)
await db.exec(`reset role; set role anon;`)
assert.equal((await db.query(`select public.cprd_preview($1) as p`, [sheet.token])).rows[0].p.project_name, 'Bureaux Quai Ouest')
let anonList = false
try { await db.query(`select public.cprd_list()`) } catch { anonList = true }
await db.exec('reset role')
assert.ok(anonList, 'la liste des CPRD demande un compte')
await fails(C1, `select public.cprd_join('inconnu')`, 'lien CPRD inconnu')
assert.equal((await as(C1, `select public.cprd_join($1) as s`, [sheet.token])).rows[0].s, sheet.id)
await as(C1, `select public.cprd_join($1)`, [sheet.token])
const seen = (await as(C1, `select public.cprd_list() as l`)).rows[0].l
assert.equal(seen.length, 1)
assert.equal(seen[0].role, 'company')
assert.equal(seen[0].token, null)
assert.equal(seen[0].project_name, 'Bureaux Quai Ouest')
assert.equal((await as(B, `select count(*)::int as n from public.notifications where kind = 'cprd_joined'`)).rows[0].n, 1)
assert.equal((await as(C2, `select public.cprd_list() as l`)).rows[0].l.length, 0)
await fails(C2, `select public.cprd_save('${sheet.id}', '[]'::jsonb, 1)`, 'enregistrer le CPRD d’une autre entreprise')

const draft = [{ id: 'r1', title: 'Plan de réservations', planned: '2027-01-15', visas: { BC: { s: 'VSO' } } }]
assert.equal((await as(C1, `select public.cprd_save($1, $2::jsonb, 1) as v`, [sheet.id, JSON.stringify(draft)])).rows[0].v, 2)
let stored = (await as(B, `select rows from public.cprd_sheets where id = $1`, [sheet.id])).rows[0].rows
assert.equal(stored[0].visas.BC.s, 'VSO', 'l’entreprise reporte aussi les retours de visa')
await fails(C1, `select public.cprd_save('${sheet.id}', '[]'::jsonb, 1)`, 'version périmée')
await fails(C1, `select public.cprd_save('${sheet.id}', '[1]'::jsonb, 2)`, 'ligne qui n’est pas un objet')
const visa = [{ ...stored[0], visas: { BC: { s: 'VAO', d: '2027-02-01' } } }]
assert.equal((await as(B, `select public.cprd_save($1, $2::jsonb, 2) as v`, [sheet.id, JSON.stringify(visa)])).rows[0].v, 3)
await as(C1, `select public.cprd_save($1, $2::jsonb, 3)`, [sheet.id, JSON.stringify([{ id: 'r1', title: 'Plan de réservations', sent: '2027-01-14', visas: { BC: { s: 'VAO', d: '2027-02-01' } } }])])
stored = (await as(B, `select rows, version from public.cprd_sheets where id = $1`, [sheet.id])).rows[0]
assert.equal(stored.rows[0].visas.BC.s, 'VAO')
assert.equal(stored.rows[0].sent, '2027-01-14')
assert.equal(stored.version, 4)
await fails(C1, `update public.cprd_sheets set rows = '[]' where id = '${sheet.id}'`, 'lignes modifiées sans la fonction')
await fails(B, `update public.cprd_sheets set version = 1 where id = '${sheet.id}'`, 'version modifiée à la main')
assert.equal((await as(C1, `update public.cprd_sheets set company_name = 'Pirate' where id = $1 returning id`, [sheet.id])).rows.length, 0)
assert.equal((await as(B, `update public.cprd_sheets set visa_weeks = 5, ged_url = 'https://ged.example.com/projet' where id = $1 returning id`, [sheet.id])).rows.length, 1)
await fails(B, `update public.cprd_sheets set ged_url = 'javascript:alert(1)' where id = '${sheet.id}'`, 'lien de GED qui n’est pas une adresse web')

await as(C1, `select public.cprd_set_status($1, 'proposed')`, [sheet.id])
assert.equal((await as(B, `select count(*)::int as n from public.notifications where kind = 'cprd_proposed'`)).rows[0].n, 1)
await fails(C1, `select public.cprd_set_status('${sheet.id}', 'validated')`, 'l’entreprise valide elle-même')
await as(B, `select public.cprd_set_status($1, 'validated')`, [sheet.id])
assert.equal((await as(C1, `select count(*)::int as n from public.notifications where kind = 'cprd_validated'`)).rows[0].n, 1)
await fails(C1, `select public.cprd_set_status('${sheet.id}', 'draft')`, 'l’entreprise rouvre un CPRD validé')

const note = await as(C1, `insert into public.cprd_notes (sheet_id, row_id, party, body, images) values ($1, 'r1', 'BC', 'Indice B diffusé', '[]') returning author_id, author_name`, [sheet.id])
assert.equal(note.rows[0].author_id, C1)
assert.ok(note.rows[0].author_name)
assert.equal((await as(B, `select * from public.cprd_notes where sheet_id = $1`, [sheet.id])).rows.length, 1)
assert.equal((await as(C2, `select * from public.cprd_notes`)).rows.length, 0)
await fails(C2, `insert into public.cprd_notes (sheet_id, row_id, body) values ('${sheet.id}', 'r1', 'intrus')`, 'remarque sur un CPRD étranger')
await as(C1, `insert into storage.objects (bucket_id, name) values ('cprd-files', '${sheet.id}/capture.png')`)
await fails(C2, `insert into storage.objects (bucket_id, name) values ('cprd-files', '${sheet.id}/intrus.png')`, 'capture sur un CPRD étranger')
assert.equal((await as(C2, `select * from storage.objects where bucket_id = 'cprd-files'`)).rows.length, 0)
assert.equal((await as(B, `select * from storage.objects where bucket_id = 'cprd-files'`)).rows.length, 1)
assert.equal((await as(C1, `delete from public.cprd_sheets where id = $1 returning id`, [sheet.id])).rows.length, 0, 'l’entreprise ne supprime pas le CPRD')
console.log('✓ CPRD : invitation par lien, versions, visas reportés par les deux parties, lien GED, remarques et captures privées')

// CPRD : équipe de l'entreprise générale (administrateur, collaborateur responsable), envois, relances
const E = '77777777-7777-7777-7777-777777777777'
const A2 = '88888888-8888-8888-8888-888888888888'
await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${E}', 'paul@eg.fr', '{"role":"buyer","first_name":"Paul","last_name":"Martin"}')`)
const sheet2 = (await as(B, `insert into public.cprd_sheets (project_id, company_name, contacts, trigram) values ($1, 'Plomberie Durand', '{" Durand@Plomb.fr ","durand@plomb.fr","pas-un-mail"}', 'PLD') returning id, token, contacts, company_email, lead_id`, [cprdProject])).rows[0]
assert.deepEqual(sheet2.contacts, ['durand@plomb.fr'], 'contacts nettoyés')
assert.equal(sheet2.company_email, 'durand@plomb.fr')
assert.ok(sheet2.lead_id, 'le créateur est responsable')
await fails(E, `select public.cprd_team_list('${cprdProject}')`, 'équipe d’un projet étranger')
await fails(C1, `select public.cprd_team_invite('${cprdProject}', 'x@eg.fr', 'member')`, 'une entreprise invite dans l’équipe')
const eId = (await as(B, `select public.cprd_team_invite($1, 'Paul@EG.fr', 'member') as id`, [cprdProject])).rows[0].id
const a2Id = (await as(B, `select public.cprd_team_invite($1, 'sophie@eg.fr', 'admin') as id`, [cprdProject])).rows[0].id
await fails(B, `select public.cprd_team_invite('${cprdProject}', 'acheteur@test.fr', 'admin')`, 's’inviter soi-même')
let team = (await as(B, `select public.cprd_team_list($1) as l`, [cprdProject])).rows[0].l
assert.equal(team.length, 3)
assert.equal(team.find((t) => t.email === 'paul@eg.fr').user_id, E, 'compte existant : accès immédiat')
assert.equal(team.find((t) => t.email === 'sophie@eg.fr').user_id, null)
assert.equal((await db.query(`select count(*)::int as n from public.cprd_mails where kind = 'team'`)).rows[0].n, 2, 'invitations mises en file')
assert.equal((await as(E, `select public.cprd_role($1) as r`, [cprdProject])).rows[0].r, 'member')
assert.equal((await as(E, `select public.cprd_list() as l`)).rows[0].l.length, 0, 'collaborateur : rien tant qu’on ne lui attribue rien')
assert.equal((await as(E, `select * from public.cprd_sheets`)).rows.length, 0)
assert.equal((await as(E, `update public.cprd_sheets set lead_id = $1 where id = $2 returning id`, [eId, sheet2.id])).rows.length, 0, 'collaborateur qui s’attribue un CPRD')
await as(B, `update public.cprd_sheets set lead_id = $1 where id = $2`, [eId, sheet2.id])
assert.equal((await as(E, `select count(*)::int as n from public.notifications where kind = 'cprd_assigned'`)).rows[0].n, 1)
const eList = (await as(E, `select public.cprd_list() as l`)).rows[0].l
await fails(E, `update public.cprd_sheets set lead_id = '${a2Id}' where id = '${sheet2.id}'`, 'collaborateur qui réattribue')
assert.equal(eList.length, 1)
assert.equal(eList[0].role, 'owner')
assert.equal(eList[0].access, 'member')
assert.equal(eList[0].lead.name, 'Paul Martin')
assert.equal((await as(E, `select public.cprd_save($1, '[{"id":"p1","ref":"PLD-001","planned":"2027-03-01","visas":{}}]'::jsonb, 1) as v`, [sheet2.id])).rows[0].v, 2)
assert.equal((await as(E, `delete from public.cprd_sheets where id = $1 returning id`, [sheet2.id])).rows.length, 0, 'le collaborateur ne supprime pas')
await fails(E, `select public.cprd_team_invite('${cprdProject}', 'z@eg.fr', 'member')`, 'collaborateur qui invite')
assert.equal((await as(E, `select public.cprd_join($1) as s`, [sheet2.token])).rows[0].s, sheet2.id)
assert.equal((await db.query(`select count(*)::int as n from public.cprd_members where sheet_id = $1`, [sheet2.id])).rows[0].n, 0, 'l’équipe qui ouvre le lien ne devient pas l’entreprise')
// Collaborateur qui ajoute une entreprise : il en devient responsable
const sheet3 = (await as(E, `insert into public.cprd_sheets (project_id, company_name, lead_id) values ($1, 'Peintures Vexin', $2) returning id, lead_id`, [cprdProject, a2Id])).rows[0]
assert.equal(sheet3.lead_id, eId)
// Administratrice invitée avant d'avoir un compte : rattachée à la première ouverture
await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${A2}', 'sophie@eg.fr', '{"role":"buyer","first_name":"Sophie"}')`)
assert.equal((await as(A2, `select public.cprd_team_claim() as n`)).rows[0].n, 1)
assert.equal((await as(A2, `select public.cprd_list() as l`)).rows[0].l.filter((x) => x.project_id === cprdProject).length, 3, 'administratrice : tous les CPRD')
await fails(A2, `select public.cprd_team_remove('${team.find((t) => t.is_owner).id}', null)`, 'retirer le propriétaire')
// Envoi : file d'attente, 30 minutes entre deux envois à la même entreprise
await as(C2, `select public.cprd_join($1)`, [sheet2.token])
let sent = (await as(E, `select public.cprd_send($1::uuid[], 'Merci de compléter') as r`, [[sheet2.id]])).rows[0].r
assert.equal(sent.sent, 1)
sent = (await as(E, `select public.cprd_send($1::uuid[], '') as r`, [[sheet2.id]])).rows[0].r
assert.equal(sent.sent, 0)
assert.equal(sent.skipped[0].reason, 'recent')
assert.equal((await as(C2, `select public.cprd_send($1::uuid[], '') as r`, [[sheet2.id]])).rows[0].r.skipped[0].reason, 'forbidden')
await fails(C2, `select * from public.cprd_mails`, 'journal lu par l’entreprise')
// À reprendre : motif obligatoire, l'entreprise est prévenue
await as(C2, `select public.cprd_set_status($1, 'proposed')`, [sheet2.id])
assert.equal((await as(E, `select count(*)::int as n from public.notifications where kind = 'cprd_proposed'`)).rows[0].n, 1, 'le responsable est prévenu')
assert.equal((await as(B, `select count(*)::int as n from public.notifications where kind = 'cprd_proposed' and data->>'sheet' = $1`, [sheet2.id])).rows[0].n, 0, 'pas l’administrateur quand il y a un responsable')
await fails(E, `select public.cprd_set_status('${sheet2.id}', 'draft')`, 'renvoyer sans motif')
await as(E, `select public.cprd_set_status($1, 'draft', 'Ajoutez les notes de calcul')`, [sheet2.id])
assert.equal((await as(C2, `select data->>'reason' as r from public.notifications where kind = 'cprd_rework'`)).rows[0].r, 'Ajoutez les notes de calcul')
assert.equal((await db.query(`select message from public.cprd_mails where kind = 'rework'`)).rows[0].message, 'Ajoutez les notes de calcul')
// Validation : date de référence figée ; refus regroupés pour l'entreprise
await as(E, `select public.cprd_set_status($1, 'validated')`, [sheet2.id])
let v2 = (await as(E, `select rows, version from public.cprd_sheets where id = $1`, [sheet2.id])).rows[0]
assert.equal(v2.rows[0].base, '2027-03-01')
await as(C2, `select public.cprd_save($1, $2::jsonb, $3)`, [sheet2.id, JSON.stringify([{ ...v2.rows[0], planned: '2027-04-01', base: '2027-04-01', sent: '2027-03-30' }]), v2.version])
v2 = (await as(E, `select rows, version from public.cprd_sheets where id = $1`, [sheet2.id])).rows[0]
assert.equal(v2.rows[0].planned, '2027-04-01')
assert.equal(v2.rows[0].base, '2027-03-01', 'la date de référence ne bouge pas')
assert.equal((await as(E, `select count(*)::int as n from public.notifications where kind = 'cprd_diffused'`)).rows[0].n, 1, 'diffusion signalée au responsable')
await as(E, `select public.cprd_save($1, $2::jsonb, $3)`, [sheet2.id, JSON.stringify([{ ...v2.rows[0], visas: { BC: { s: 'REF', d: '2027-04-05' } } }]), v2.version])
assert.equal((await db.query(`select data->'refs' as r from public.cprd_mails where kind = 'refused'`)).rows[0].r[0], 'PLD-001')
assert.equal((await as(C2, `select count(*)::int as n from public.notifications where kind = 'cprd_refused'`)).rows[0].n, 1)
await as(C2, `insert into public.cprd_notes (sheet_id, row_id, body) values ($1, 'p1', 'Indice B en cours')`, [sheet2.id])
assert.equal((await as(E, `select data->'refs'->>0 as r from public.notifications where kind = 'cprd_remark'`)).rows[0].r, 'PLD-001', 'remarque de l’entreprise signalée au responsable')
assert.equal((await as(E, `select public.cprd_send($1::uuid[], '') as r`, [[sheet2.id]])).rows[0].r.sent, 0, 'pas d’envoi juste après la validation (30 min)')
const sheet4 = (await as(B, `insert into public.cprd_sheets (project_id, company_name, lead_id) values ($1, 'Serrurerie Oise', $2) returning id`, [cprdProject, eId])).rows[0]
assert.equal((await as(E, `select count(*)::int as n from public.notifications where kind = 'cprd_assigned' and data->>'sheet' = $1`, [sheet4.id])).rows[0].n, 1, 'responsable choisi à l’ajout prévenu')
await fails(B, `select public.cprd_team_invite('${cprdProject}', 'sophie@eg.fr', 'admin')`, 'invitation renvoyée trop tôt')
// Plusieurs responsables : l'administratrice interlocutrice, le collaborateur co-responsable (mêmes droits, mêmes alertes)
const sheet5 = (await as(B, `insert into public.cprd_sheets (project_id, company_name, lead_id, helpers) values ($1, 'Carrelages Oise', $2, $3::uuid[]) returning id, token, helpers`, [cprdProject, a2Id, [eId, eId, a2Id]])).rows[0]
assert.deepEqual(sheet5.helpers, [eId], 'co-responsables sans doublon ni l’interlocuteur')
assert.equal((await as(E, `select count(*)::int as n from public.notifications where kind = 'cprd_assigned' and data->>'sheet' = $1`, [sheet5.id])).rows[0].n, 1, 'co-responsable prévenu')
const l5 = (await as(E, `select public.cprd_list($1) as l`, [sheet5.id])).rows[0].l
assert.equal(l5.length, 1, 'le co-responsable voit l’entreprise')
assert.equal(l5[0].access, 'member')
assert.equal(l5[0].helpers[0].name, 'Paul Martin')
assert.equal((await as(E, `select public.cprd_save($1, '[]'::jsonb, 1) as v`, [sheet5.id])).rows[0].v, 2, 'le co-responsable modifie le CPRD')
await fails(E, `update public.cprd_sheets set helpers = '{}' where id = '${sheet5.id}'`, 'collaborateur qui change les co-responsables')
await fails(B, `update public.cprd_sheets set helpers = array['99999999-9999-4999-8999-999999999999']::uuid[] where id = '${sheet5.id}'`, 'co-responsable hors de l’équipe')
await as(C1, `select public.cprd_join($1)`, [sheet5.token])
assert.equal((await as(C1, `select public.cprd_list($1) as l`, [sheet5.id])).rows[0].l[0].helpers.length, 0, 'l’entreprise ne voit que son interlocutrice')
await as(C1, `select public.cprd_set_status($1, 'proposed')`, [sheet5.id])
for (const u of [E, A2]) assert.equal((await as(u, `select count(*)::int as n from public.notifications where kind = 'cprd_proposed' and data->>'sheet' = $1`, [sheet5.id])).rows[0].n, 1, 'interlocutrice et co-responsable prévenus')
assert.equal((await db.query(`select count(*)::int as n from public.cprd_mails where kind = 'to_validate' and sheet_id = $1`, [sheet5.id])).rows[0].n, 2)
await db.query(`update public.cprd_sheets set weekly = false where id = $1`, [sheet5.id])
// Retirer un collaborateur : ses CPRD passent à l'administratrice, il quitte ceux où il est co-responsable
await as(B, `select public.cprd_team_remove($1, $2)`, [eId, a2Id])
assert.equal((await db.query(`select count(*)::int as n from public.cprd_sheets where lead_id = $1`, [a2Id])).rows[0].n, 4)
assert.deepEqual((await db.query(`select helpers from public.cprd_sheets where id = $1`, [sheet5.id])).rows[0].helpers, [])
assert.equal((await as(E, `select public.cprd_list() as l`)).rows[0].l.length, 0, 'plus d’accès après retrait')
// Relance du lundi : pas d'e-mail moins de 3 jours après un envoi
await db.query(`update public.cprd_mails set created_at = now() - interval '4 days'`)
assert.equal((await db.query(`select public.cprd_weekly(true) as n`)).rows[0].n, 2, 'seules les entreprises contactées (lien ouvert) sont relancées')
assert.equal((await db.query(`select public.cprd_weekly(true) as n`)).rows[0].n, 0, 'pas deux relances')
console.log('✓ CPRD équipe : rôles, responsables (plusieurs par entreprise), attribution, envois, à reprendre, date de référence, refus, relance du lundi')

// Codification du projet : posée par l'administrateur, lue par l'équipe et par l'entreprise, nettoyée
await as(B, `select public.cprd_codes_set($1, $2::jsonb)`, [cprdProject, JSON.stringify({ types: [{ code: ' pla ', label: 'Plan' }, { code: 'PLA', label: 'doublon' }, { code: '', label: 'vide' }], lots: [{ code: 'LOT04', label: 'Gros œuvre' }], levels: [{ code: 'r1' }], autre: [1] })])
const codes = (await as(C1, `select public.cprd_list($1) as l`, [sheet5.id])).rows[0].l[0].codes
assert.deepEqual(codes, { types: [{ code: 'PLA', label: 'Plan' }], lots: [{ code: 'LOT04', label: 'Gros œuvre' }], levels: [{ code: 'R1', label: '' }] }, 'l’entreprise lit la codification nettoyée')
assert.deepEqual((await as(B, `select public.cprd_projects() as l`)).rows[0].l.find((p) => p.id === cprdProject).codes.lots[0].code, 'LOT04')
await fails(C1, `select public.cprd_codes_set('${cprdProject}', '{}'::jsonb)`, 'entreprise qui change la codification')
await as(B, `select public.cprd_codes_set($1, $2::jsonb)`, [cprdProject, JSON.stringify({ types: [], lots: [], levels: [], format: { parts: ['trigram', 'kind', 'kind', 'evil'], sep: ';', digits: '9', prefix: "til'; drop", joker: 'xx', count: 'sheet' } })])
await as(B, `select public.cprd_codes_set($1, $2::jsonb)`, [cprdProject, JSON.stringify({ types: [], lots: [], levels: [], fields: [
  { key: 'cproj', label: '  Ptvx  ', mode: 'fixed', value: "75npar2'; --", inRef: true },
  { key: 'lot', label: 'Lot', mode: 'fixed', inRef: true },
  { key: 'cbat', label: 'Bat', mode: 'list', codes: [{ code: ' 001 ', label: 'A' }, { code: '001' }, 'x'], inRef: false },
  { key: 'num', label: 'Num', inRef: false },
  { key: 'indice', label: 'Ind', mode: 'fixed', value: 'A', inRef: true },
  { key: 'Evil', label: 'x' },
  { key: 'cproj', label: 'doublon' },
], format: { sep: '_' } })])
assert.deepEqual((await as(C1, `select public.cprd_list($1) as l`, [sheet5.id])).rows[0].l[0].codes.fields, [
  { key: 'cproj', label: 'Ptvx', mode: 'fixed', value: '75NPAR2--', inRef: true },
  { key: 'lot', label: 'Lot', mode: 'list', inRef: true },
  { key: 'cbat', label: 'Bat', mode: 'list', codes: [{ code: '001', label: 'A' }], inRef: false },
  { key: 'num', label: 'Num', mode: 'num', inRef: true },
  { key: 'indice', label: 'Ind', mode: 'indice', inRef: true },
], 'champs de la codification nettoyés')
await as(B, `select public.cprd_codes_set($1, $2::jsonb)`, [cprdProject, JSON.stringify({ types: [], lots: [], levels: [], format: { parts: ['trigram', 'kind', 'kind', 'evil'], sep: ';', digits: '9', prefix: "til'; drop", joker: 'xx', count: 'sheet' } })])
assert.deepEqual((await as(C1, `select public.cprd_list($1) as l`, [sheet5.id])).rows[0].l[0].codes.format, { parts: ['trigram', 'kind'], sep: '-', digits: 3, prefix: 'TILDROP', joker: 'XX', count: 'sheet' }, 'format de numérotation nettoyé')
await fails(B, `select public.cprd_codes_set('${cprdProject}', '{"types": "PLA"}'::jsonb)`, 'liste mal formée')
console.log('✓ CPRD codification : administrateur seul, lue par l’entreprise, codes nettoyés')

// Lots du projet : une seule liste pour la Consultation et le CPRD
assert.deepEqual((await db.query(`select array_agg(public.lot_key(x) order by o) as k from unnest(array['Lot 04', 'L04', 'LOT4', '04', 'lot n°4', 'L10A', 'VRD', 'Lot VRD', 'L00', '']) with ordinality u(x, o)`)).rows[0].k, ['4', '4', '4', '4', '4', '10A', 'VRD', 'VRD', '0', ''])
await as(B, `select public.cprd_codes_set($1, $2::jsonb)`, [cprdProject, JSON.stringify({ types: [], lots: [{ code: 'L00', label: 'Généralités' }, { code: 'L04', label: 'Gros œuvre' }], levels: [] })])
const lotsOf = async () => (await db.query(`select codes -> 'lots' as l from public.cprd_settings where project_id = $1`, [cprdProject])).rows[0].l
await as(B, `insert into public.lots (project_id, name, code) values ($1, 'GO bis', 'Lot 4'), ($1, 'Sans numéro', '')`, [cprdProject])
assert.equal((await lotsOf()).length, 2, 'un lot déjà dans la liste (écrit autrement) ne s’ajoute pas')
const l12 = (await as(B, `insert into public.lots (project_id, name, code) values ($1, 'Peinture', 'Lot 12') returning id`, [cprdProject])).rows[0].id
await as(B, `insert into public.lots (project_id, name, code) values ($1, 'Voirie', 'Lot VRD'), ($1, 'Électricité', 'Électricité')`, [cprdProject])
await as(B, `update public.lots set code = 'Lot 13', name = 'Peinture intérieure' where id = $1`, [l12])
assert.deepEqual((await lotsOf()).slice(2), [{ code: 'L12', label: 'Peinture' }, { code: 'VRD', label: 'Voirie' }, { code: 'L13', label: 'Peinture intérieure' }], 'nouveaux lots ajoutés, écrits comme la liste ; un nom sans numéro n’y entre pas')
// Lot d'une entreprise du CPRD choisi dans la liste
await as(B, `update public.cprd_sheets set lot_code = ' l04 ', lot_id = null where id = $1`, [sheet5.id])
const s5 = (await as(B, `select public.cprd_list($1) as l`, [sheet5.id])).rows[0].l[0]
assert.deepEqual([s5.lot_code, s5.lot_name], ['L04', 'L04 – Gros œuvre'], 'lot de l’entreprise pris dans la liste du projet')
// Une consultation du même numéro s'y relie ; renumérotée, l'entreprise suit
const l14 = (await as(B, `insert into public.lots (project_id, name, code) values ($1, 'Charpente', '4') returning id`, [cprdProject])).rows[0].id
assert.equal((await db.query(`select lot_id from public.cprd_sheets where id = $1`, [sheet5.id])).rows[0].lot_id, l14, 'consultation du même numéro reliée à l’entreprise')
await as(B, `update public.lots set code = 'Lot 13' where id = $1`, [l14])
assert.equal((await db.query(`select lot_code from public.cprd_sheets where id = $1`, [sheet5.id])).rows[0].lot_code, 'L13', 'l’entreprise suit le nouveau numéro de sa consultation')
await as(B, `update public.cprd_sheets set lot_code = '', lot_id = null where id = $1`, [sheet5.id])
console.log('✓ Lots du projet : liste commune Consultation / CPRD, lots ajoutés et reliés')

// Contacts détaillés de l'entreprise : nettoyés, e-mails reçus et droit sur le CPRD
const c1mail = (await db.query(`select email from auth.users where id = $1`, [C1])).rows[0].email
const people = [
  { email: ' Directeur@Carrelages.fr ', first_name: ' Jean ', last_name: 'Dupont', role: 'Directeur', notify: 'none', access: 'edit' },
  { email: c1mail.toUpperCase(), first_name: 'Chloé', phone: '06 12 34 56 78<script>', notify: 'key', access: 'read', main: true },
  { email: 'pas-une-adresse', first_name: 'X' },
  { email: 'directeur@carrelages.fr', first_name: 'doublon' },
]
await as(B, `update public.cprd_sheets set people = $2::jsonb where id = $1`, [sheet5.id, JSON.stringify(people)])
const pst = (await db.query(`select people, contacts, company_email from public.cprd_sheets where id = $1`, [sheet5.id])).rows[0]
assert.deepEqual(pst.people, [
  { email: 'directeur@carrelages.fr', first_name: 'Jean', last_name: 'Dupont', role: 'Directeur', notify: 'none', access: 'edit' },
  { email: c1mail.toLowerCase(), first_name: 'Chloé', phone: '06 12 34 56 78', notify: 'key', access: 'read', main: true },
], 'contacts nettoyés, sans doublon')
assert.deepEqual(pst.contacts, [c1mail.toLowerCase()], 'seuls ceux qui veulent des e-mails, interlocuteur principal d’abord')
assert.equal(pst.company_email, c1mail.toLowerCase())
const l6 = (await as(C1, `select public.cprd_list($1) as l`, [sheet5.id])).rows[0].l[0]
assert.equal(l6.readonly, true, 'contact en lecture seule')
assert.equal(l6.people ?? null, null, 'l’entreprise ne lit pas la fiche de ses contacts')
const v6 = (await db.query(`select version from public.cprd_sheets where id = $1`, [sheet5.id])).rows[0].version
await fails(C1, `select public.cprd_save('${sheet5.id}', '[]'::jsonb, ${v6})`, 'contact en lecture seule qui enregistre')
await fails(C1, `select public.cprd_set_status('${sheet5.id}', 'draft')`, 'contact en lecture seule qui change le statut')
const le = (await as(B, `select public.cprd_list($1) as l`, [sheet5.id])).rows[0].l[0]
assert.deepEqual(le.joined, [c1mail.toLowerCase()], 'l’équipe voit qui a rejoint')
// Ancienne version : seules les adresses changent, les fiches connues sont gardées ; une sauvegarde ne vide rien
await as(B, `update public.cprd_sheets set contacts = array['directeur@carrelages.fr', 'nouveau@carrelages.fr'] where id = $1`, [sheet5.id])
const st2 = (await db.query(`select people, contacts from public.cprd_sheets where id = $1`, [sheet5.id])).rows[0]
assert.deepEqual(st2.people.map((p) => [p.email, p.first_name ?? null, p.notify]), [['directeur@carrelages.fr', 'Jean', 'none'], ['nouveau@carrelages.fr', null, 'all']])
await db.exec(`alter table public.cprd_sheets disable trigger cprd_sheets_guard`)
await db.query(`update public.cprd_sheets set people = '[]'::jsonb, contacts = array['ancien@carrelages.fr'] where id = $1`, [sheet5.id])
await db.exec(`alter table public.cprd_sheets enable trigger cprd_sheets_guard`)
await as(B, `select public.cprd_save($1, '[]'::jsonb, (select version from public.cprd_sheets where id = $1))`, [sheet5.id])
assert.deepEqual((await db.query(`select contacts from public.cprd_sheets where id = $1`, [sheet5.id])).rows[0].contacts, ['ancien@carrelages.fr'], 'une feuille d’avant garde ses adresses')
console.log('✓ CPRD contacts : fiches nettoyées, e-mails choisis, lecture seule tenue')

// ─── FQR : l'équipe du projet pose la question, les destinataires répondent dans leur bloc ───
{
  const tpl = { name: 'Base', title: 'FQR', logo: '', blocks: [{ id: 'q', type: 'text', label: 'Question' }, { id: 'moe', type: 'answer', label: 'Réponse MOE', party: 'MOE' }, { id: 'moa', type: 'answer', label: 'Réponse MOA', party: 'MOA' }] }
  const f1 = (await as(B, `select public.fqr_create($1, $2::jsonb, 'EXE-FQR-0001-1') as id`, [cprdProject, JSON.stringify(tpl)])).rows[0].id
  const f2 = (await as(B, `select public.fqr_create($1, $2::jsonb) as id`, [cprdProject, JSON.stringify(tpl)])).rows[0].id
  assert.deepEqual((await db.query(`select number from public.fqr_items where project_id = $1 order by number`, [cprdProject])).rows.map((r) => r.number), [1, 2], 'n° suivant du projet')
  await fails(C1, `select public.fqr_create('${cprdProject}', '{}'::jsonb)`, 'FQR créée hors de l’équipe du projet')
  // Brouillon : invisible des destinataires
  const v1 = (await as(B, `select public.fqr_save($1, $2::jsonb, 1) as v`, [f1, JSON.stringify({ values: { q: { text: 'Limite de propriété ?' } }, subject: 'Limite de propriété', due_date: '2026-12-26', recipients: [{ email: ' C1@Test.fr ', name: 'Jean', company: 'NOVE', party: 'moe' }, { email: 'c1@test.fr' }, { email: 'pas-un-mail' }, { email: 'c2@test.fr', name: 'Marie', party: 'MOA' }] })])).rows[0].v
  assert.equal(v1, 2)
  const r1 = (await db.query(`select recipients from public.fqr_items where id = $1`, [f1])).rows[0].recipients
  assert.deepEqual(r1.map((r) => [r.email, r.party]), [['c1@test.fr', 'MOE'], ['c2@test.fr', 'MOA']], 'destinataires nettoyés')
  assert.equal((await as(C1, `select public.fqr_list() as l`)).rows[0].l.length, 0, 'brouillon caché aux destinataires')
  await fails(B, `select public.fqr_save('${f1}', '{"subject":"x"}'::jsonb, 1)`, 'enregistrement sur une version dépassée')
  // Envoi : un e-mail par destinataire ; ensuite la question ne bouge plus
  assert.equal((await as(B, `select public.fqr_send($1, 'Merci') as n`, [f1])).rows[0].n, 2)
  assert.equal((await db.query(`select count(*)::int as n from public.fqr_mails where fqr_id = $1 and kind = 'sent'`, [f1])).rows[0].n, 2)
  await as(B, `select public.fqr_save($1, $2::jsonb, 3)`, [f1, JSON.stringify({ values: { q: { text: 'Changée' } }, due_date: '2027-01-05' })])
  const after = (await db.query(`select data, due_date::text as due from public.fqr_items where id = $1`, [f1])).rows[0]
  assert.deepEqual([after.data.q.text, after.due], ['Limite de propriété ?', '2027-01-05'], 'question figée une fois envoyée, date de retour modifiable')
  // Destinataire : voit sa FQR, répond dans son bloc, pas dans celui d'un autre
  const seen = (await as(C1, `select public.fqr_list() as l`)).rows[0].l
  assert.deepEqual([seen.length, seen[0].role, seen[0].my_parties], [1, 'recipient', ['MOE']])
  await fails(C1, `select public.fqr_answer('${f1}', 'moa', '{"text":"pas mon bloc"}'::jsonb)`, 'réponse dans le bloc d’un autre rôle')
  await fails(C1, `select public.fqr_save('${f1}', '{"due_date":"2027-02-01"}'::jsonb, 4)`, 'destinataire qui modifie la FQR')
  await as(C1, `select public.fqr_answer($1, 'moe', $2::jsonb)`, [f1, JSON.stringify({ text: 'Reprendre les têtes de pieux', images: [`${cprdProject}/${f1}/a.png`, 'autre/x.png'], annex: [`${cprdProject}/${f1}/a.png`, 'autre/x.png'], check: true })])
  assert.deepEqual((await db.query(`select data -> 'moe' -> 'annex' as a from public.fqr_items where id = $1`, [f1])).rows[0].a, [`${cprdProject}/${f1}/a.png`], 'annexe : images de la réponse seulement')
  const a1 = (await db.query(`select status, data -> 'moe' as moe from public.fqr_items where id = $1`, [f1])).rows[0]
  assert.deepEqual([a1.status, a1.moe.text, a1.moe.images, a1.moe.check, a1.moe.by_email], ['sent', 'Reprendre les têtes de pieux', [`${cprdProject}/${f1}/a.png`], undefined, 'c1@test.fr'], 'réponse partielle, images de la FQR seulement, case ignorée sans question oui / non')
  assert.equal((await db.query(`select count(*)::int as n from public.fqr_mails where fqr_id = $1 and kind = 'answered'`, [f1])).rows[0].n, 1, 'auteur prévenu de la réponse')
  await as(C2, `select public.fqr_answer($1, 'moa', '{"text":"OK pour la solution"}'::jsonb)`, [f1])
  assert.equal((await db.query(`select status from public.fqr_items where id = $1`, [f1])).rows[0].status, 'answered', 'répondue quand chaque rôle a répondu')
  // FQR 2 : avis du client non sollicité (case « non ») → la réponse du maître d'ouvrage n'est plus attendue ; réponse reportée par l'équipe
  const tpl2 = { ...tpl, blocks: [tpl.blocks[0], { ...tpl.blocks[1], ask: 'Avis du client à solliciter' }, tpl.blocks[2]] }
  await as(B, `select public.fqr_save($1, $2::jsonb, 1)`, [f2, JSON.stringify({ template: tpl2, recipients: [{ email: 'c1@test.fr', party: 'MOE' }, { email: 'c2@test.fr', party: 'MOA' }] })])
  assert.equal((await as(B, `select public.fqr_send_dated($1, '', '2026-12-01') as n`, [f2])).rows[0].n, 2)
  assert.equal((await db.query(`select (sent_at at time zone 'Europe/Paris')::date::text as d from public.fqr_items where id = $1`, [f2])).rows[0].d, '2026-12-01', 'date d’envoi choisie')
  await fails(C1, `select public.fqr_set_pdf('${f2}', '${cprdProject}/${f2}/fqr.pdf')`, 'PDF déposé par un destinataire')
  await fails(B, `select public.fqr_set_pdf('${f2}', 'autre/fqr.pdf')`, 'PDF hors du dossier de la FQR')
  await as(B, `select public.fqr_set_pdf($1, $2)`, [f2, `${cprdProject}/${f2}/fqr.pdf`])
  await as(B, `select public.fqr_answer($1, 'moe', $2::jsonb)`, [f2, JSON.stringify({ text: 'Réponse reçue par mail', check: false, by_name: 'Jean Durand (NOVE)', received: '2026-12-20', files: [{ path: `${cprdProject}/${f2}/plan.pdf`, name: 'Plan.pdf', size: 1200 }, { path: 'autre/x.pdf', name: 'x' }] })])
  const a2 = (await db.query(`select status, data -> 'moe' as moe from public.fqr_items where id = $1`, [f2])).rows[0]
  assert.deepEqual([a2.status, a2.moe.by, a2.moe.at.slice(0, 10), a2.moe.entered_by, a2.moe.check, a2.moe.files.map((x) => x.name)], ['answered', 'Jean Durand (NOVE)', '2026-12-20', 'Émir K (Léon Grosse)', false, ['Plan.pdf']], 'réponse reportée, avis non sollicité : répondue')
  assert.equal((await db.query(`select count(*)::int as n from public.fqr_mails where fqr_id = $1 and kind = 'answered'`, [f2])).rows[0].n, 0, 'pas d’avis de réponse pour une saisie de l’équipe')
  await as(B, `select public.fqr_answer($1, 'moe', '{"text":"Finalement oui","check":true}'::jsonb)`, [f2])
  assert.equal((await db.query(`select status from public.fqr_items where id = $1`, [f2])).rows[0].status, 'sent', 'avis sollicité : réponse du maître d’ouvrage attendue')
  assert.equal((await db.query(`select count(*)::int as n from public.fqr_mails where fqr_id = $1 and kind = 'reminder' and to_email = 'c2@test.fr' and data ->> 'opinion' = 'true'`, [f2])).rows[0].n, 1, 'maître d’ouvrage prévenu que son avis est sollicité')
  // Fichiers : l'équipe et les destinataires de la FQR ; pas un tiers
  const fd = (await as(B, `select public.fqr_create($1, $2::jsonb) as id`, [cprdProject, JSON.stringify(tpl)])).rows[0].id
  await as(C1, `insert into storage.objects (bucket_id, name) values ('fqr-files', $1)`, [`${cprdProject}/${f1}/b.png`])
  await fails(C1, `insert into storage.objects (bucket_id, name) values ('fqr-files', '${cprdProject}/${fd}/c.png')`, 'image déposée dans une FQR non reçue')
  await fails(NV, `insert into storage.objects (bucket_id, name) values ('fqr-files', '${cprdProject}/${f1}/d.png')`, 'image déposée par un tiers')
  await as(C1, `insert into storage.objects (bucket_id, name) values ('fqr-files', $1)`, [`tpl/${C1}/logo.png`])
  await fails(C1, `insert into storage.objects (bucket_id, name) values ('fqr-files', 'tpl/${B}/logo.png')`, 'logo déposé chez un autre compte')
  // Rouvrir pour modification : l'équipe corrige la question (case datée), les réponses reçues ne bougent pas ; puis on refige
  await fails(C1, `select public.fqr_reopen('${f1}', true)`, 'destinataire qui rouvre pour modification')
  const ro = (await as(B, `select public.fqr_reopen($1, true) as v`, [f1])).rows[0].v
  assert.equal((await as(B, `select public.fqr_list(null, $1) as l`, [f1])).rows[0].l[0].reopened, true)
  await as(B, `select public.fqr_save($1, $2::jsonb, $3)`, [f1, JSON.stringify({ values: { q: { text: 'Limite corrigée ?' }, moe: { text: 'réponse trafiquée' }, n: { text: '' } } }), ro])
  const re = (await db.query(`select data from public.fqr_items where id = $1`, [f1])).rows[0].data
  assert.deepEqual([re.q.text, /^\d{4}-\d{2}-\d{2}$/.test(re.q.edited), re.moe.text, re.moa.text, re.n.edited === undefined || typeof re.n.edited === 'string'], ['Limite corrigée ?', true, 'Reprendre les têtes de pieux', 'OK pour la solution', true], 'case modifiée datée, réponses intactes')
  await db.query(`update public.fqr_items set data = jsonb_set(data, '{q,edited}', '"2026-01-01"') where id = $1`, [f1])
  await as(B, `select public.fqr_save($1, $2::jsonb, $3)`, [f1, JSON.stringify({ values: { q: { text: 'Limite corrigée ?', edited: '2030-01-01' } } }), ro + 1])
  assert.equal((await db.query(`select data -> 'q' ->> 'edited' as e from public.fqr_items where id = $1`, [f1])).rows[0].e, '2026-01-01', 'case inchangée : date de modification gardée')
  await as(B, `select public.fqr_reopen($1, false, true)`, [f1])
  assert.deepEqual((await db.query(`select count(*)::int as n, min(data -> 'fields' ->> 0) as l from public.fqr_mails where fqr_id = $1 and data ->> 'modified' = 'true'`, [f1])).rows[0], { n: 2, l: 'Question' }, 'destinataires prévenus de la correction')
  await as(B, `select public.fqr_save($1, $2::jsonb, $3)`, [f1, JSON.stringify({ values: { q: { text: 'Encore changée' } } }), ro + 3])
  assert.equal((await db.query(`select data -> 'q' ->> 'text' as t from public.fqr_items where id = $1`, [f1])).rows[0].t, 'Limite corrigée ?', 'refigée après la modification')
  // Nouvel indice : question reprise sans les réponses ; l'indice envoyé reste actif jusqu'à l'envoi du suivant
  const f3 = (await as(B, `select public.fqr_new_indice($1) as id`, [f1])).rows[0].id
  const n3 = (await db.query(`select indice, number, status, data from public.fqr_items where id = $1`, [f3])).rows[0]
  assert.deepEqual([n3.indice, n3.number, n3.status, Object.keys(n3.data)], ['2', 1, 'draft', ['q']], 'indice 2 en brouillon, sans réponses')
  assert.equal((await db.query(`select replaced_by from public.fqr_items where id = $1`, [f1])).rows[0].replaced_by, null, 'indice 1 actif tant que le 2 n’est pas envoyé')
  assert.equal((await as(B, `select public.fqr_new_indice($1) as id`, [f1])).rows[0].id, f3, 'brouillon d’indice existant repris')
  await as(B, `select public.fqr_delete($1)`, [f3])
  // Indice suivant envoyé : l'ancien est remplacé, on n'y répond plus
  const f4 = (await as(B, `select public.fqr_new_indice($1) as id`, [f2])).rows[0].id
  await as(B, `select public.fqr_send($1)`, [f4])
  assert.equal((await db.query(`select replaced_by from public.fqr_items where id = $1`, [f2])).rows[0].replaced_by, f4, 'indice précédent remplacé à l’envoi')
  await fails(C1, `select public.fqr_answer('${f2}', 'moe', '{"text":"x"}'::jsonb)`, 'réponse sur un ancien indice')
  await fails(C1, `select public.fqr_close('${f1}', true)`, 'destinataire qui clôture')
  assert.equal((await as(B, `select public.fqr_close($1, true) as n`, [f1])).rows[0].n, 2, 'fiche finale envoyée aux destinataires')
  await fails(C2, `select public.fqr_answer('${f1}', 'moa', '{"text":"x"}'::jsonb)`, 'réponse sur une FQR clôturée')
  await fails(C1, `select public.fqr_set_status('${f1}', 'open')`, 'destinataire qui rouvre')
  // Connecteur Claude : réservé à l'administrateur, lecture seule par défaut, envoi en deux temps lié à la version
  assert.equal((await as(B, `select public.mcp_rate_hit(true) as w`)).rows[0].w, -2, 'connecteur réservé à l’administrateur')
  const fm = (await as(B, `select public.fqr_create($1, $2::jsonb) as id`, [cprdProject, JSON.stringify(tpl)])).rows[0].id
  await as(B, `select public.fqr_save($1, $2::jsonb, 1)`, [fm, JSON.stringify({ values: { q: { text: 'Q ?' } }, recipients: [{ email: 'c1@test.fr', party: 'MOE' }] })])
  await fails(B, `select public.fqr_mcp_prepare('${fm}', 'Bonjour')`, 'préparation d’envoi en lecture seule')
  await db.query(`insert into public.mcp_settings (user_id, read_only) values ($1, false)`, [B])
  await fails(C1, `select public.fqr_mcp_prepare('${fm}', 'x')`, 'préparation par un destinataire')
  const tk = (await as(B, `select public.fqr_mcp_prepare($1, 'Bonjour') as t`, [fm])).rows[0].t
  await fails(B, `select public.fqr_mcp_send('${fm}', 'faux-jeton')`, 'envoi avec un mauvais jeton')
  await as(B, `select public.fqr_save($1, $2::jsonb, 2)`, [fm, JSON.stringify({ values: { q: { text: 'Q changée ?' } } })])
  await fails(B, `select public.fqr_mcp_send('${fm}', '${tk.token}')`, 'envoi après une modification de la fiche')
  const tk2 = (await as(B, `select public.fqr_mcp_prepare($1, 'Bonjour') as t`, [fm])).rows[0].t
  assert.deepEqual((await as(B, `select public.fqr_mcp_send($1, $2) as r`, [fm, tk2.token])).rows[0].r, { already: false, mails: 1 })
  assert.deepEqual((await as(B, `select public.fqr_mcp_send($1, $2) as r`, [fm, tk2.token])).rows[0].r, { already: true, mails: 0 }, 'second appel : aucun second envoi ni relance')
  assert.equal((await db.query(`select count(*)::int as n from public.fqr_mails where fqr_id = $1`, [fm])).rows[0].n, 1)
  await fails(B, `select public.fqr_mcp_prepare('${fm}', 'x')`, 'préparation sur une fiche déjà envoyée')
  await as(B, `select public.mcp_log('send_fqr', 'ok', 12, true, $1)`, [fm])
  assert.equal((await as(B, `select public.mcp_status() as s`)).rows[0].s.recent[0].tool, 'send_fqr')
  assert.equal((await as(C1, `select public.mcp_status() as s`)).rows[0].s.recent.length, 0, 'journal du connecteur : chacun le sien')
  await db.query(`update public.mcp_settings set allowed = true where user_id = $1`, [B])
  assert.equal((await as(B, `select public.mcp_rate_hit(false) as w`)).rows[0].w, 0, 'compte autorisé en base : connecteur ouvert')
  assert.equal((await as(C1, `select public.mcp_rate_hit(false) as w`)).rows[0].w, -2, 'les autres comptes restent refusés')
  // Relances par le connecteur : deux temps, seulement ceux qui n'ont pas répondu, une fiche modifiée est sautée
  const prep = async (u, f, c, m = '') => (await as(u, `select public.mcp_remind_prepare($1::uuid[], $2::uuid[], $3) as r`, [f, c, m])).rows[0].r
  const go = async (u, t) => (await as(u, `select public.mcp_remind_send($1) as r`, [t])).rows[0].r
  await fails(C1, `select public.mcp_remind_prepare(array['${fm}']::uuid[], '{}', '')`, 'relance par un compte non autorisé')
  assert.equal((await prep(B, [fm], [])).items[0].reason, 'recent', 'pas de relance dans l’heure qui suit l’envoi')
  await db.query(`update public.fqr_mails set created_at = created_at - interval '3 hours' where fqr_id = $1`, [fm])
  await db.query(`update public.cprd_mails set created_at = created_at - interval '3 hours'`)
  const dr = (await as(B, `select public.fqr_create($1, $2::jsonb) as id`, [cprdProject, JSON.stringify(tpl)])).rows[0].id
  const rp = await prep(B, [fm, dr], [sheet2.id], 'Merci de répondre')
  assert.deepEqual(rp.items.map((x) => [x.id === fm ? 'fm' : x.id === dr ? 'dr' : 'cprd', x.reason]).sort(), [['cprd', null], ['dr', 'draft'], ['fm', null]], 'brouillon écarté')
  assert.deepEqual(rp.items.find((x) => x.id === fm).to, ['c1@test.fr'])
  await fails(B, `select public.mcp_remind_send('faux')`, 'relance avec un mauvais jeton')
  await db.query(`update public.cprd_sheets set version = version + 1 where id = $1`, [sheet2.id])
  const rs = await go(B, rp.token)
  assert.deepEqual([rs.sent, rs.items.find((x) => x.id === fm).sent, rs.items.find((x) => x.id === sheet2.id).reason], [1, true, 'changed'], 'FQR relancée, CPRD modifié entre-temps sauté')
  assert.deepEqual((await go(B, rp.token)).already, true, 'second appel : rien ne repart')
  assert.deepEqual((await db.query(`select count(*)::int as n, min(message) as m from public.fqr_mails where fqr_id = $1 and kind = 'reminder'`, [fm])).rows[0], { n: 1, m: 'Merci de répondre' })
  const rc = await prep(B, [], [sheet2.id])
  assert.equal((await go(B, rc.token)).sent, 1, 'CPRD relancé')
  assert.equal((await prep(B, [], [sheet2.id])).items[0].reason, 'recent', 'pas deux relances CPRD dans l’heure')
  assert.equal((await db.query(`select status from public.fqr_items where id = $1`, [dr])).rows[0].status, 'draft', 'un brouillon n’est jamais envoyé par une relance')
  // Modèles : chacun les siens ; codification : administrateur
  await as(B, `insert into public.fqr_templates (name, blocks) values ('Mon modèle', '[]'::jsonb)`)
  assert.equal((await as(C1, `select count(*)::int as n from public.fqr_templates`)).rows[0].n, 0, 'modèles d’un autre compte invisibles')
  await as(B, `select public.fqr_codes_set($1, '{"segments":[],"sep":"-","digits":4}'::jsonb)`, [cprdProject])
  await fails(C1, `select public.fqr_codes_set('${cprdProject}', '{}'::jsonb)`, 'codification changée hors administrateur')
  assert.deepEqual((await db.query(`select public.fqr_preview($1) as p`, [f1])).rows[0].p, { project_name: (await db.query(`select name from public.projects where id = $1`, [cprdProject])).rows[0].name, number: 1 })
  assert.equal((await db.query(`select public.fqr_preview($1) as p`, [fd])).rows[0].p, null, 'brouillon : rien avant connexion')
  console.log('✓ FQR : création, envoi, réponses par rôle, images, indices, clôture, modèles')
}

console.log('\nTous les tests de sécurité passent.')
