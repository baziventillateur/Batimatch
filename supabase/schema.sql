-- ═══════════════════════════════════════════════════════════════════════════
-- Batimatch : schéma de la base Supabase
-- À coller en une fois dans Supabase → SQL Editor → New query → Run.
-- Le script peut être relancé sans risque (il ne supprime aucune donnée).
--
-- Deux profils d'utilisateurs :
--   • acheteur (buyer)   : crée des projets, des lots (DPGF + date de rendu),
--                          voit les offres envoyées, évalue et commente en interne ;
--   • entreprise (company) : rejoint un projet avec son code d'accès, répond aux lots,
--                          modifie son offre jusqu'à la date de rendu.
-- La sécurité est assurée par les règles RLS ci-dessous : une entreprise ne voit
-- jamais le budget, les offres concurrentes, ni les notes et commentaires internes.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── Profils ────────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'company' check (role in ('buyer', 'company')),
  email text not null default '',
  first_name text not null default '',
  last_name text not null default '',
  company_name text not null default '',
  phone text not null default '',
  logo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Création automatique du profil à l'inscription (données saisies dans le formulaire)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, role, first_name, last_name, company_name, phone)
  values (
    new.id,
    coalesce(new.email, ''),
    case when new.raw_user_meta_data ->> 'role' = 'buyer' then 'buyer' else 'company' end,
    coalesce(new.raw_user_meta_data ->> 'first_name', ''),
    coalesce(new.raw_user_meta_data ->> 'last_name', ''),
    coalesce(new.raw_user_meta_data ->> 'company_name', ''),
    coalesce(new.raw_user_meta_data ->> 'phone', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ─── Projets ────────────────────────────────────────────────────────────────
-- Code d'accès court, sans caractères ambigus (pas de O/0, I/1, L)
create or replace function public.gen_access_code()
returns text
language plpgsql
volatile
set search_path = public
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  candidate text;
begin
  loop
    candidate := '';
    for i in 1..6 loop
      candidate := candidate || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.projects where access_code = candidate);
  end loop;
  return candidate;
end;
$$;

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  reference text not null default '',
  description text not null default '',
  access_code text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Projet exemple : copie du modèle proposé à chaque acheteur (voir open_example_project plus bas)
alter table public.projects add column if not exists is_example boolean not null default false;
-- Projet verrouillé : consultable mais plus modifiable (voir « Copie et verrouillage d'un projet » plus bas)
alter table public.projects add column if not exists locked_at timestamptz;

create or replace function public.set_access_code()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.access_code is null or new.access_code = '' then
    new.access_code := public.gen_access_code();
  end if;
  return new;
end;
$$;

drop trigger if exists projects_access_code on public.projects;
create trigger projects_access_code
  before insert on public.projects
  for each row execute function public.set_access_code();

create table if not exists public.project_members (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

-- ─── Lots (demandes d'offre) ────────────────────────────────────────────────
create table if not exists public.lots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null default '',
  code text not null default '',
  description text not null default '',
  due_date date,
  items jsonb not null default '[]'::jsonb,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lots_project_idx on public.lots (project_id);

-- Publication du lot : draft = invisible des entreprises ; published = visible, demandes d'accès et réponses ouvertes ;
-- suspended = visible mais gelé (plus de demande ni de modification d'offre).
-- Les lots créés avant cette colonne restent publiés ; les nouveaux naissent en brouillon.
alter table public.lots add column if not exists status text not null default 'published';
alter table public.lots alter column status set default 'draft';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'lots_status_check') then
    alter table public.lots add constraint lots_status_check check (status in ('draft', 'published', 'suspended'));
  end if;
end $$;

-- Accès d'une entreprise à un lot : demandé par l'entreprise, validé par l'acheteur
create table if not exists public.lot_access (
  lot_id uuid not null references public.lots (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'refused', 'declined')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  -- Motif de « ne pas répondre » (obligatoire pour declined), visible de l'acheteur
  comment text,
  primary key (lot_id, user_id)
);
create index if not exists lot_access_user_idx on public.lot_access (user_id);

-- Mises à jour pour les bases déjà créées : statut « declined » et motif
alter table public.lot_access add column if not exists comment text;
alter table public.lot_access drop constraint if exists lot_access_status_check;
alter table public.lot_access add constraint lot_access_status_check check (status in ('pending', 'approved', 'refused', 'declined'));

-- ─── Notifications (cloche) ─────────────────────────────────────────────────
-- Une ligne par alerte destinée à un utilisateur. Elles sont créées par la base elle-même
-- (déclencheur sur lot_access), jamais par l'application : personne ne peut en fabriquer.
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('access_requested', 'access_approved', 'access_refused', 'lot_declined', 'sso_requested', 'offer_reminder', 'lot_published')),
  project_id uuid references public.projects (id) on delete cascade,
  lot_id uuid references public.lots (id) on delete cascade,
  -- Celui qui a provoqué l'alerte (l'entreprise qui demande, l'acheteur qui décide)
  actor_id uuid references auth.users (id) on delete set null,
  -- Libellés figés au moment de l'alerte : projet, lot, entreprise, contact, motif
  data jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

-- Mise à jour pour les bases déjà créées : alertes « demande de connexion SSO » (administrateur) et « relance » (entreprise)
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('access_requested', 'access_approved', 'access_refused', 'lot_declined', 'sso_requested', 'offer_reminder', 'lot_published'));

create or replace function public.notify_lot_access()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project public.projects;
  v_lot public.lots;
  v_company public.profiles;
  v_data jsonb;
begin
  select * into v_lot from public.lots where id = new.lot_id;
  select * into v_project from public.projects where id = v_lot.project_id;
  -- Projet exemple : les entreprises sont fictives, aucune alerte ni aucun e-mail
  if v_project.is_example then
    return new;
  end if;
  select * into v_company from public.profiles where id = new.user_id;
  v_data := jsonb_build_object(
    'project', v_project.name,
    'lot', v_lot.name,
    'company', coalesce(nullif(v_company.company_name, ''), trim(v_company.first_name || ' ' || v_company.last_name)),
    'contact', trim(coalesce(v_company.first_name, '') || ' ' || coalesce(v_company.last_name, ''))
  );

  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      insert into public.notifications (user_id, kind, project_id, lot_id, actor_id, data)
      values (v_project.owner_id, 'access_requested', v_project.id, v_lot.id, new.user_id, v_data);
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    -- La demande est traitée : l'alerte « à valider » de l'acheteur n'a plus lieu d'être
    if old.status = 'pending' then
      update public.notifications set read_at = now()
      where kind = 'access_requested' and lot_id = new.lot_id and actor_id = new.user_id and read_at is null;
    end if;
    if new.status = 'approved' and old.status <> 'declined' then
      insert into public.notifications (user_id, kind, project_id, lot_id, actor_id, data)
      values (new.user_id, 'access_approved', v_project.id, v_lot.id, v_project.owner_id, v_data);
    elsif new.status = 'refused' then
      insert into public.notifications (user_id, kind, project_id, lot_id, actor_id, data)
      values (new.user_id, 'access_refused', v_project.id, v_lot.id, v_project.owner_id, v_data);
    elsif new.status = 'declined' then
      insert into public.notifications (user_id, kind, project_id, lot_id, actor_id, data)
      values (v_project.owner_id, 'lot_declined', v_project.id, v_lot.id, new.user_id, v_data || jsonb_build_object('comment', new.comment));
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists lot_access_notify on public.lot_access;
create trigger lot_access_notify
  after insert or update on public.lot_access
  for each row execute function public.notify_lot_access();

-- Envoi de l'e-mail : la base appelle la fonction « notify-email » avec l'identifiant de l'alerte.
-- La fonction relit l'alerte elle-même et ne l'envoie qu'une fois : l'appel ne transporte aucun contenu.
do $$ begin
  create extension if not exists pg_net;
exception when others then null; -- absent hors Supabase (tests locaux)
end $$;

create or replace function public.notification_send_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind in ('access_requested', 'access_approved', 'sso_requested', 'offer_reminder', 'lot_published')
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform net.http_post(
      url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/notify-email',
      body := jsonb_build_object('id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
  return new;
exception when others then
  return new; -- un e-mail qui ne part pas ne doit jamais bloquer la demande d'accès
end;
$$;

drop trigger if exists notifications_email on public.notifications;
create trigger notifications_email
  after insert on public.notifications
  for each row execute function public.notification_send_email();

-- ─── Demandes de connexion SSO (grandes entreprises) ────────────────────────
-- Sur la page de connexion, une entreprise peut demander l'activation de la connexion unique
-- (SSO Microsoft). La demande est créée par request_sso(), seule porte d'entrée ouverte sans compte ;
-- elle est ensuite lue et traitée uniquement par l'administrateur, depuis le panneau admin.

-- Comptes administrateurs de la plateforme (adresse vérifiée)
create or replace function public.admin_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from auth.users
  where lower(email) = 'baziventillateur@gmail.com' and email_confirmed_at is not null
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and auth.uid() in (select public.admin_ids())
$$;

create table if not exists public.sso_requests (
  id uuid primary key default gen_random_uuid(),
  company_name text not null,
  contact_name text not null default '',
  email text not null,
  phone text not null default '',
  -- Tranche indicative saisie par l'entreprise (« 11 à 50 »…)
  user_count text not null default '',
  provider text not null default 'microsoft' check (provider in ('microsoft', 'other')),
  message text not null default '',
  -- new = à traiter ; contacted = réponse envoyée ; in_progress = activation en cours ; activated ; declined = sans suite
  status text not null default 'new' check (status in ('new', 'contacted', 'in_progress', 'activated', 'declined')),
  -- Note interne de l'administrateur, jamais envoyée
  admin_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sso_requests_created_idx on public.sso_requests (created_at desc);
create index if not exists sso_requests_email_idx on public.sso_requests (email, created_at desc);

-- E-mails envoyés à l'entreprise : accusé de réception automatique (ack) et réponses de l'administrateur (reply)
create table if not exists public.sso_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.sso_requests (id) on delete cascade,
  kind text not null check (kind in ('ack', 'reply')),
  subject text not null default '' check (length(subject) <= 200),
  body text not null default '' check (length(body) <= 5000),
  emailed_at timestamptz,
  created_at timestamptz not null default now(),
  check (kind = 'ack' or (length(trim(subject)) > 0 and length(trim(body)) > 0))
);
create index if not exists sso_messages_request_idx on public.sso_messages (request_id, created_at);

-- Dépôt d'une demande, avec ou sans compte. Les garde-fous évitent que le formulaire serve à
-- inonder une boîte mail : une seule demande par adresse et par jour, et un plafond global par heure.
create or replace function public.request_sso(
  p_company text,
  p_contact text,
  p_email text,
  p_phone text default '',
  p_users text default '',
  p_provider text default 'microsoft',
  p_message text default ''
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company text := left(trim(coalesce(p_company, '')), 120);
  v_contact text := left(trim(coalesce(p_contact, '')), 120);
  v_email text := lower(trim(coalesce(p_email, '')));
  v_phone text := left(trim(coalesce(p_phone, '')), 40);
  v_users text := left(trim(coalesce(p_users, '')), 40);
  v_message text := left(trim(coalesce(p_message, '')), 2000);
  v_id uuid;
begin
  if length(v_company) < 2 then raise exception 'sso_company'; end if;
  if length(v_contact) < 2 then raise exception 'sso_contact'; end if;
  if length(v_email) > 200 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' then raise exception 'sso_email'; end if;

  -- Déjà demandé aujourd'hui avec cette adresse : rien de plus à faire, la première demande suit son cours
  if exists (select 1 from public.sso_requests where email = v_email and created_at > now() - interval '24 hours') then
    return;
  end if;
  if (select count(*) from public.sso_requests where created_at > now() - interval '1 hour') >= 10 then
    raise exception 'sso_busy';
  end if;

  insert into public.sso_requests (company_name, contact_name, email, phone, user_count, provider, message)
  values (v_company, v_contact, v_email, v_phone, v_users, case when p_provider = 'other' then 'other' else 'microsoft' end, v_message)
  returning id into v_id;

  -- Accusé de réception pour l'entreprise (texte fixe, composé par la fonction d'envoi)
  insert into public.sso_messages (request_id, kind) values (v_id, 'ack');

  -- Alerte dans la cloche de l'administrateur, doublée d'un e-mail
  insert into public.notifications (user_id, kind, data)
  select a, 'sso_requested', jsonb_build_object(
    'request', v_id, 'company', v_company, 'contact', v_contact, 'email', v_email,
    'phone', v_phone, 'users', v_users, 'provider', case when p_provider = 'other' then 'other' else 'microsoft' end,
    'message', left(v_message, 600))
  from public.admin_ids() a;
end;
$$;

-- À chaque message : envoi de l'e-mail par la fonction « notify-email » (qui relit le message elle-même),
-- et une demande à laquelle l'administrateur vient de répondre n'est plus « à traiter ».
create or replace function public.sso_message_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind = 'reply' then
    update public.sso_requests set status = 'contacted' where id = new.request_id and status = 'new';
    update public.notifications set read_at = now()
    where kind = 'sso_requested' and read_at is null and data ->> 'request' = new.request_id::text;
  end if;
  begin
    if exists (select 1 from pg_extension where extname = 'pg_net') then
      perform net.http_post(
        url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/notify-email',
        body := jsonb_build_object('sso_message', new.id),
        headers := '{"Content-Type": "application/json"}'::jsonb
      );
    end if;
  exception when others then null; -- un e-mail qui ne part pas ne doit pas faire échouer la demande
  end;
  return new;
end;
$$;

drop trigger if exists sso_messages_created on public.sso_messages;
create trigger sso_messages_created
  after insert on public.sso_messages
  for each row execute function public.sso_message_created();

-- Données réservées à l'acheteur : budget, réglages et critères, décision
create table if not exists public.lot_private (
  lot_id uuid primary key references public.lots (id) on delete cascade,
  budget numeric,
  -- Prix unitaires budget par ligne du DPGF : { "<id ligne>": montant }. Jamais visibles des entreprises.
  budget_prices jsonb not null default '{}'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  awarded_offer_id uuid,
  updated_at timestamptz not null default now()
);
-- Pour une base déjà créée avant cette colonne
alter table public.lot_private add column if not exists budget_prices jsonb not null default '{}'::jsonb;

-- ─── Offres ─────────────────────────────────────────────────────────────────
-- source = platform : déposée par l'entreprise elle-même ;
-- source = manual   : saisie par l'acheteur (offre reçue par mail, négociation…)
create table if not exists public.offers (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.lots (id) on delete cascade,
  company_id uuid references auth.users (id) on delete set null,
  source text not null default 'platform' check (source in ('platform', 'manual')),
  status text not null default 'draft' check (status in ('draft', 'submitted')),
  version integer not null default 1,
  company_name text not null default '',
  contact_first_name text not null default '',
  contact_last_name text not null default '',
  contact_email text not null default '',
  contact_phone text not null default '',
  logo_url text,
  received_at date,
  prices jsonb not null default '{}'::jsonb,
  discount_pct numeric not null default 0,
  extras jsonb not null default '[]'::jsonb,
  duration_weeks numeric,
  valid_until date,
  reserves text not null default '',
  message text not null default '',
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists offers_lot_idx on public.offers (lot_id);
-- Une seule offre par entreprise et par lot côté plateforme
create unique index if not exists offers_one_per_company
  on public.offers (lot_id, company_id) where source = 'platform';

-- ─── Évaluation interne (jamais visible des entreprises) ───────────────────
create table if not exists public.offer_reviews (
  offer_id uuid primary key references public.offers (id) on delete cascade,
  lot_id uuid not null references public.lots (id) on delete cascade,
  scores jsonb not null default '{}'::jsonb,
  verdict text check (verdict in ('favori', 'negocier', 'ecarte')),
  updated_at timestamptz not null default now()
);

create table if not exists public.offer_comments (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.offers (id) on delete cascade,
  lot_id uuid not null references public.lots (id) on delete cascade,
  author_id uuid default auth.uid() references auth.users (id) on delete set null,
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
-- Ligne de la DPGF commentée (null : l'offre entière)
alter table public.offer_comments add column if not exists item_id text;
create index if not exists offer_comments_offer_idx on public.offer_comments (offer_id);

-- ─── Mise à jour automatique de updated_at ──────────────────────────────────
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['profiles', 'projects', 'lots', 'lot_private', 'offers', 'offer_reviews', 'sso_requests'] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end;
$$;

-- Les entreprises qui avaient déjà une offre sur un lot gardent leur accès
insert into public.lot_access (lot_id, user_id, status, decided_at)
select distinct lot_id, company_id, 'approved', now() from public.offers
where source = 'platform' and company_id is not null
on conflict do nothing;

-- ─── Fonctions d'aide aux règles d'accès (évitent les récursions RLS) ───────
create or replace function public.is_project_owner(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.projects where id = p_project and owner_id = auth.uid());
$$;

create or replace function public.is_project_member(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.project_members where project_id = p_project and user_id = auth.uid());
$$;

create or replace function public.lot_project(p_lot uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select project_id from public.lots where id = p_lot;
$$;

create or replace function public.is_lot_owner(p_lot uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_project_owner(public.lot_project(p_lot));
$$;

-- Entreprise acceptée sur un lot visible (publié ou suspendu)
create or replace function public.is_lot_member(p_lot uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.lot_access a
    join public.lots l on l.id = a.lot_id
    join public.project_members m on m.project_id = l.project_id and m.user_id = a.user_id
    where a.lot_id = p_lot and a.user_id = auth.uid() and a.status = 'approved' and l.status <> 'draft');
$$;

create or replace function public.lot_published(p_lot uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.lots where id = p_lot and status = 'published');
$$;

-- Liste des lots visibles d'un projet pour une entreprise membre : titre et échéance seulement,
-- jamais le DPGF tant que l'accès n'est pas accepté.
create or replace function public.project_lot_catalog(p_project uuid)
returns table (id uuid, name text, code text, due_date date, status text, line_count integer, access text)
language sql stable security definer set search_path = public as $$
  select l.id, l.name, l.code, l.due_date, l.status,
         (select count(*)::int from jsonb_array_elements(l.items) e where e->>'kind' = 'line'),
         (select a.status from public.lot_access a where a.lot_id = l.id and a.user_id = auth.uid())
  from public.lots l
  where l.project_id = p_project and l.status <> 'draft' and public.is_project_member(p_project)
  order by l.position, l.created_at;
$$;

-- Le lot accepte encore des offres (publié, date de rendu non dépassée, heure de Paris)
create or replace function public.lot_open(p_lot uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select status = 'published' and (due_date is null or due_date >= (now() at time zone 'Europe/Paris')::date)
            and not exists (select 1 from public.projects p where p.id = project_id and p.locked_at is not null)
       from public.lots where id = p_lot),
    false);
$$;

create or replace function public.offer_lot(p_offer uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select lot_id from public.offers where id = p_offer;
$$;

-- Un acheteur voit le profil des entreprises qui ont rejoint ses projets ;
-- une entreprise voit le profil de l'acheteur des projets qu'elle a rejoints.
create or replace function public.can_see_profile(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_user = auth.uid()
    or exists (
      select 1 from public.project_members m
      join public.projects p on p.id = m.project_id
      where m.user_id = p_user and p.owner_id = auth.uid())
    or exists (
      select 1 from public.project_members m
      join public.projects p on p.id = m.project_id
      where p.owner_id = p_user and m.user_id = auth.uid());
$$;

-- Rejoindre un projet avec son code d'accès
create or replace function public.join_project(p_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project uuid;
begin
  if auth.uid() is null then
    raise exception 'Connectez-vous pour rejoindre un projet.';
  end if;
  select id into v_project from public.projects
  where access_code = upper(replace(trim(p_code), ' ', '')) and not is_example;
  if v_project is null then
    raise exception 'Code inconnu : vérifiez le code transmis par l''acheteur.';
  end if;
  if not public.is_project_owner(v_project) then
    insert into public.project_members (project_id, user_id) values (v_project, auth.uid())
    on conflict do nothing;
    -- Invitations de l'acheteur à cette adresse : les lots sont ouverts d'office
    perform public.claim_invitations();
  end if;
  return v_project;
end;
$$;

-- ─── Relance d'une entreprise ───────────────────────────────────────────────
-- L'acheteur relance une entreprise acceptée sur un lot encore ouvert et qui n'a pas envoyé d'offre.
-- La relance est une alerte dans la cloche de l'entreprise, doublée d'un e-mail (texte fixe composé par
-- la fonction d'envoi). Une seule relance par entreprise et par lot toutes les 24 heures.
-- Renvoie 'sent', ou 'example' pour un projet exemple (entreprises fictives : rien n'est envoyé).
create or replace function public.remind_company(p_lot uuid, p_user uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lot public.lots;
  v_project public.projects;
  v_buyer public.profiles;
  v_company public.profiles;
begin
  select * into v_lot from public.lots where id = p_lot;
  if v_lot.id is null or not public.is_project_owner(v_lot.project_id) then
    raise exception 'reminder_forbidden';
  end if;
  select * into v_project from public.projects where id = v_lot.project_id;
  if not public.lot_open(p_lot) then
    raise exception 'reminder_closed';
  end if;
  if not exists (select 1 from public.lot_access where lot_id = p_lot and user_id = p_user and status = 'approved') then
    raise exception 'reminder_no_access';
  end if;
  if exists (select 1 from public.offers where lot_id = p_lot and company_id = p_user and status = 'submitted') then
    raise exception 'reminder_answered';
  end if;
  if v_project.is_example then
    return 'example';
  end if;
  if exists (select 1 from public.notifications
             where kind = 'offer_reminder' and lot_id = p_lot and user_id = p_user and created_at > now() - interval '24 hours') then
    raise exception 'reminder_recent';
  end if;
  select * into v_buyer from public.profiles where id = v_project.owner_id;
  select * into v_company from public.profiles where id = p_user;
  insert into public.notifications (user_id, kind, project_id, lot_id, actor_id, data)
  values (p_user, 'offer_reminder', v_project.id, v_lot.id, v_project.owner_id, jsonb_build_object(
    'project', v_project.name,
    'lot', v_lot.name,
    'company', coalesce(nullif(v_company.company_name, ''), trim(v_company.first_name || ' ' || v_company.last_name)),
    'buyer', coalesce(nullif(v_buyer.company_name, ''), 'L''acheteur'),
    'contact', trim(coalesce(v_buyer.first_name, '') || ' ' || coalesce(v_buyer.last_name, '')),
    'email', v_buyer.email,
    'due', to_char(v_lot.due_date, 'DD/MM/YYYY')
  ));
  return 'sent';
end;
$$;

-- Dernière relance par entreprise sur un lot (l'acheteur ne lit pas les alertes des entreprises)
create or replace function public.lot_reminders(p_lot uuid)
returns table (user_id uuid, last_at timestamptz)
language sql stable security definer set search_path = public as $$
  select n.user_id, max(n.created_at)
  from public.notifications n
  where n.kind = 'offer_reminder' and n.lot_id = p_lot and public.is_lot_owner(p_lot)
  group by n.user_id;
$$;

-- ─── Projet exemple ─────────────────────────────────────────────────────────
-- Un modèle unique (rempli par supabase/example.sql, généré depuis src/lib/example.ts) que chaque acheteur
-- peut copier dans son compte avec le bouton « Projet exemple ». Les entreprises du modèle ont des comptes
-- bloqués : personne ne peut s'y connecter. Les dates du modèle sont des décalages en jours, appliqués
-- au jour de la copie. Le modèle n'est lisible que par la fonction.
create table if not exists public.example_template (
  id integer primary key default 1 check (id = 1),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create or replace function public.open_example_project()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_today date := (now() at time zone 'Europe/Paris')::date;
  v_project uuid;
  v_lot uuid;
  t jsonb;
  l jsonb;
begin
  if v_uid is null then
    raise exception 'Connectez-vous pour ouvrir le projet exemple.';
  end if;
  -- Tout compte peut ouvrir l'exemple : le mode Consultation est accessible à chacun
  -- Un seul exemple par acheteur, même si le bouton est cliqué deux fois de suite
  perform pg_advisory_xact_lock(hashtext('batimatch-example:' || v_uid::text));
  select id into v_project from public.projects where owner_id = v_uid and is_example order by created_at desc limit 1;
  if v_project is not null then
    return v_project;
  end if;
  select data into t from public.example_template where id = 1;
  if t is null then
    raise exception 'example_missing';
  end if;

  insert into public.projects (owner_id, name, reference, description, is_example)
  values (v_uid, t -> 'project' ->> 'name', t -> 'project' ->> 'reference', t -> 'project' ->> 'description', true)
  returning id into v_project;

  insert into public.project_members (project_id, user_id, joined_at)
  select v_project, (m ->> 'user_id')::uuid, v_now + make_interval(days => (m ->> 'joined')::int)
  from jsonb_array_elements(t -> 'members') m;

  -- Identifiants dérivés du projet : les liens entre offres, évaluations et attribution restent cohérents
  for l in select * from jsonb_array_elements(t -> 'lots') loop
    v_lot := md5(v_project::text || ':lot:' || (l ->> 'key'))::uuid;

    insert into public.lots (id, project_id, name, code, description, due_date, status, items, position, created_at, updated_at)
    values (v_lot, v_project, l ->> 'name', l ->> 'code', l ->> 'description', v_today + (l ->> 'due')::int,
            l ->> 'status', l -> 'items', (l ->> 'position')::int, v_now - interval '45 days', v_now - interval '45 days');

    insert into public.lot_private (lot_id, budget, budget_prices, settings, awarded_offer_id)
    values (v_lot, (l ->> 'budget')::numeric, l -> 'budget_prices', l -> 'settings',
            case when l ->> 'awarded' is not null then md5(v_project::text || ':offer:' || (l ->> 'awarded'))::uuid end);

    insert into public.lot_access (lot_id, user_id, status, requested_at, decided_at, comment)
    select v_lot, (a ->> 'user_id')::uuid, a ->> 'status', v_now + make_interval(days => (a ->> 'requested')::int),
           case when a ->> 'decided' is not null then v_now + make_interval(days => (a ->> 'decided')::int) end,
           a ->> 'comment'
    from jsonb_array_elements(l -> 'access') a;

    insert into public.offers (id, lot_id, company_id, source, status, version, company_name, contact_first_name,
                               contact_last_name, contact_email, contact_phone, logo_url, received_at, prices,
                               discount_pct, extras, duration_weeks, valid_until, reserves, message, submitted_at,
                               created_at, updated_at)
    select md5(v_project::text || ':offer:' || (o ->> 'key'))::uuid, v_lot, (o ->> 'company_id')::uuid, o ->> 'source',
           'submitted', (o ->> 'version')::int, o ->> 'company_name', o ->> 'contact_first_name', o ->> 'contact_last_name',
           o ->> 'contact_email', o ->> 'contact_phone', o ->> 'logo_url', v_today + (o ->> 'received')::int, o -> 'prices',
           coalesce((o ->> 'discount_pct')::numeric, 0), o -> 'extras', (o ->> 'duration_weeks')::numeric,
           case when o ->> 'valid' is not null then v_today + (o ->> 'valid')::int end,
           o ->> 'reserves', o ->> 'message',
           case when o ->> 'source' = 'platform' then v_now + make_interval(days => (o ->> 'received')::int) end,
           v_now + make_interval(days => (o ->> 'received')::int), v_now + make_interval(days => (o ->> 'received')::int)
    from jsonb_array_elements(l -> 'offers') o;

    insert into public.offer_reviews (offer_id, lot_id, scores, verdict)
    select md5(v_project::text || ':offer:' || (r ->> 'offer'))::uuid, v_lot, r -> 'scores', r ->> 'verdict'
    from jsonb_array_elements(l -> 'reviews') r;

    insert into public.offer_comments (offer_id, lot_id, author_id, body, created_at)
    select md5(v_project::text || ':offer:' || (c ->> 'offer'))::uuid, v_lot, v_uid, c ->> 'body',
           v_now + make_interval(days => (c ->> 'at')::int)
    from jsonb_array_elements(l -> 'comments') c;
  end loop;

  -- Calendriers de remise des documents (CPRD) des entreprises de l'exemple
  perform public.example_add_cprd(v_project, t, v_today, v_now);

  return v_project;
end;
$$;

-- ─── Copie et verrouillage d'un projet ──────────────────────────────────────
-- Verrouillé, un projet reste consultable mais plus rien ne s'y modifie : ni par l'acheteur, ni par les
-- entreprises. Le blocage est fait ici, dans la base (déclencheurs), pas seulement à l'écran.
-- Le code de déverrouillage est propre au projet ; seule son empreinte salée est conservée, dans une table
-- qu'aucun compte ne peut lire. Cinq codes faux bloquent les essais pendant 15 minutes.
create table if not exists public.project_locks (
  project_id uuid primary key references public.projects (id) on delete cascade,
  salt text not null,
  code_hash text not null,
  failed_count integer not null default 0,
  failed_at timestamptz,
  -- Code oublié : code à usage unique envoyé par e-mail (en clair seulement le temps de l'envoi)
  reset_hash text,
  reset_code text,
  reset_at timestamptz,
  reset_emailed_at timestamptz,
  updated_at timestamptz not null default now()
);

create or replace function public.lock_hash(p_salt text, p_code text)
returns text language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(p_salt || ':' || p_code, 'UTF8')), 'hex');
$$;

create or replace function public.project_locked(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select locked_at is not null from public.projects where id = p_project), false);
$$;

-- Refuse toute écriture cliente dans un projet verrouillé (les opérations d'administration, sans compte
-- connecté, passent : suppression d'un utilisateur, maintenance).
create or replace function public.guard_locked()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  j jsonb;
  v_locked boolean;
begin
  if auth.uid() is null or current_setting('batimatch.lock_bypass', true) = '1' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then j := to_jsonb(old); else j := to_jsonb(new); end if;
  if tg_table_name = 'projects' then
    v_locked := tg_op <> 'INSERT' and old.locked_at is not null;
  elsif tg_table_name in ('lots', 'project_members') then
    v_locked := public.project_locked((j ->> 'project_id')::uuid);
  else
    v_locked := public.project_locked(public.lot_project((j ->> 'lot_id')::uuid));
  end if;
  if v_locked then
    raise exception 'project_locked';
  end if;
  return coalesce(new, old);
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['projects', 'project_members', 'lots', 'lot_private', 'lot_access', 'offers', 'offer_reviews', 'offer_comments'] loop
    execute format('drop trigger if exists %I_locked on public.%I', t, t);
    execute format('create trigger %I_locked before insert or update or delete on public.%I for each row execute function public.guard_locked()', t, t);
  end loop;
end $$;

-- Verrouille un projet. Au premier verrouillage, le code est obligatoire (4 caractères au moins) ;
-- ensuite le même code reste valable et un simple appel suffit.
create or replace function public.lock_project(p_project uuid, p_code text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_salt text;
begin
  if not public.is_project_owner(p_project) then
    raise exception 'lock_forbidden';
  end if;
  if not exists (select 1 from public.project_locks where project_id = p_project) then
    if p_code is null or length(trim(p_code)) < 4 then
      raise exception 'lock_code_required';
    end if;
    v_salt := gen_random_uuid()::text;
    insert into public.project_locks (project_id, salt, code_hash) values (p_project, v_salt, public.lock_hash(v_salt, trim(p_code)));
  end if;
  perform set_config('batimatch.lock_bypass', '1', true);
  update public.projects set locked_at = now() where id = p_project and locked_at is null;
  perform set_config('batimatch.lock_bypass', '', true);
end;
$$;

-- Déverrouille avec le code : 'ok', 'wrong' (code faux) ou 'blocked' (trop d'essais, attendre 15 minutes)
create or replace function public.unlock_project(p_project uuid, p_code text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  k public.project_locks;
begin
  if not public.is_project_owner(p_project) then
    raise exception 'lock_forbidden';
  end if;
  select * into k from public.project_locks where project_id = p_project for update;
  if k.project_id is null then
    raise exception 'lock_missing';
  end if;
  if k.failed_count >= 5 and k.failed_at > now() - interval '15 minutes' then
    return 'blocked';
  end if;
  if public.lock_hash(k.salt, trim(coalesce(p_code, ''))) <> k.code_hash then
    update public.project_locks
       set failed_count = case when failed_at > now() - interval '15 minutes' then failed_count + 1 else 1 end, failed_at = now()
     where project_id = p_project;
    return 'wrong';
  end if;
  update public.project_locks set failed_count = 0, failed_at = null where project_id = p_project;
  perform set_config('batimatch.lock_bypass', '1', true);
  update public.projects set locked_at = null where id = p_project;
  perform set_config('batimatch.lock_bypass', '', true);
  return 'ok';
end;
$$;

-- Code oublié : envoie à l'acheteur, par e-mail, un code à 6 chiffres valable 30 minutes
create or replace function public.request_lock_reset(p_project uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := lpad((abs(('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::int) % 1000000)::text, 6, '0');
  v_salt text;
begin
  if not public.is_project_owner(p_project) then
    raise exception 'lock_forbidden';
  end if;
  select salt into v_salt from public.project_locks where project_id = p_project;
  if v_salt is null then
    raise exception 'lock_missing';
  end if;
  if exists (select 1 from public.project_locks where project_id = p_project and reset_at > now() - interval '2 minutes') then
    raise exception 'lock_reset_recent';
  end if;
  update public.project_locks
     set reset_hash = public.lock_hash(v_salt, v_code), reset_code = v_code, reset_at = now(), reset_emailed_at = null
   where project_id = p_project;
  if exists (select 1 from pg_extension where extname = 'pg_net') then
    perform net.http_post(
      url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/notify-email',
      body := jsonb_build_object('lock_reset', p_project),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
end;
$$;

-- Avec le code reçu par e-mail : enregistre le nouveau code et déverrouille. 'ok', 'wrong', 'expired' ou 'blocked'.
create or replace function public.reset_lock_code(p_project uuid, p_reset text, p_code text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  k public.project_locks;
  v_salt text;
begin
  if not public.is_project_owner(p_project) then
    raise exception 'lock_forbidden';
  end if;
  if p_code is null or length(trim(p_code)) < 4 then
    raise exception 'lock_code_required';
  end if;
  select * into k from public.project_locks where project_id = p_project for update;
  if k.project_id is null then
    raise exception 'lock_missing';
  end if;
  if k.failed_count >= 5 and k.failed_at > now() - interval '15 minutes' then
    return 'blocked';
  end if;
  if k.reset_hash is null or k.reset_at < now() - interval '30 minutes' then
    return 'expired';
  end if;
  if public.lock_hash(k.salt, trim(coalesce(p_reset, ''))) <> k.reset_hash then
    update public.project_locks
       set failed_count = case when failed_at > now() - interval '15 minutes' then failed_count + 1 else 1 end, failed_at = now()
     where project_id = p_project;
    return 'wrong';
  end if;
  v_salt := gen_random_uuid()::text;
  update public.project_locks
     set salt = v_salt, code_hash = public.lock_hash(v_salt, trim(p_code)), failed_count = 0, failed_at = null,
         reset_hash = null, reset_code = null, reset_at = null, updated_at = now()
   where project_id = p_project;
  perform set_config('batimatch.lock_bypass', '1', true);
  update public.projects set locked_at = null where id = p_project;
  perform set_config('batimatch.lock_bypass', '', true);
  return 'ok';
end;
$$;

-- Copie d'un projet pour l'acheteur : lots (repassés en brouillon), DPGF, budgets, offres remises (détachées
-- des comptes des entreprises), notes, commentaires et attribution. Les entreprises inscrites ne suivent pas.
create or replace function public.copy_project(p_project uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  src public.projects;
  v_new uuid;
begin
  if not public.is_project_owner(p_project) then
    raise exception 'copy_forbidden';
  end if;
  select * into src from public.projects where id = p_project;
  insert into public.projects (owner_id, name, reference, description)
  values (v_uid, left(src.name, 180) || ' (copie)', src.reference, src.description)
  returning id into v_new;

  insert into public.lots (id, project_id, name, code, description, due_date, status, items, position)
  select md5(v_new::text || ':' || l.id::text)::uuid, v_new, l.name, l.code, l.description, l.due_date, 'draft', l.items, l.position
  from public.lots l where l.project_id = p_project;

  insert into public.offers (id, lot_id, company_id, source, status, version, company_name, contact_first_name, contact_last_name,
                             contact_email, contact_phone, logo_url, received_at, prices, discount_pct, extras, duration_weeks,
                             valid_until, reserves, message, submitted_at)
  select md5(v_new::text || ':' || o.id::text)::uuid, md5(v_new::text || ':' || o.lot_id::text)::uuid, null, 'manual', 'submitted',
         o.version, o.company_name, o.contact_first_name, o.contact_last_name, o.contact_email, o.contact_phone, o.logo_url,
         o.received_at, o.prices, o.discount_pct, o.extras, o.duration_weeks, o.valid_until, o.reserves, o.message, null
  from public.offers o join public.lots l on l.id = o.lot_id
  where l.project_id = p_project and (o.status = 'submitted' or o.source = 'manual');

  insert into public.lot_private (lot_id, budget, budget_prices, settings, awarded_offer_id)
  select md5(v_new::text || ':' || lp.lot_id::text)::uuid, lp.budget, lp.budget_prices, lp.settings,
         case when exists (select 1 from public.offers o where o.id = lp.awarded_offer_id and (o.status = 'submitted' or o.source = 'manual'))
              then md5(v_new::text || ':' || lp.awarded_offer_id::text)::uuid end
  from public.lot_private lp join public.lots l on l.id = lp.lot_id
  where l.project_id = p_project
  on conflict (lot_id) do update set budget = excluded.budget, budget_prices = excluded.budget_prices,
                                      settings = excluded.settings, awarded_offer_id = excluded.awarded_offer_id;

  insert into public.offer_reviews (offer_id, lot_id, scores, verdict)
  select md5(v_new::text || ':' || r.offer_id::text)::uuid, md5(v_new::text || ':' || r.lot_id::text)::uuid, r.scores, r.verdict
  from public.offer_reviews r join public.lots l on l.id = r.lot_id
  where l.project_id = p_project and exists (select 1 from public.offers o where o.id = md5(v_new::text || ':' || r.offer_id::text)::uuid);

  insert into public.offer_comments (offer_id, lot_id, author_id, body, created_at, item_id)
  select md5(v_new::text || ':' || c.offer_id::text)::uuid, md5(v_new::text || ':' || c.lot_id::text)::uuid, v_uid, c.body, c.created_at, c.item_id
  from public.offer_comments c join public.lots l on l.id = c.lot_id
  where l.project_id = p_project and exists (select 1 from public.offers o where o.id = md5(v_new::text || ':' || c.offer_id::text)::uuid);

  return v_new;
end;
$$;

-- ─── Activation de la sécurité au niveau des lignes ─────────────────────────
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.lots enable row level security;
alter table public.lot_private enable row level security;
alter table public.lot_access enable row level security;
alter table public.notifications enable row level security;
alter table public.sso_requests enable row level security;
alter table public.sso_messages enable row level security;
alter table public.offers enable row level security;
alter table public.offer_reviews enable row level security;
alter table public.offer_comments enable row level security;
alter table public.project_locks enable row level security; -- aucune règle : lue seulement par les fonctions de verrouillage
alter table public.example_template enable row level security; -- aucune règle : lu seulement par open_example_project()

-- On repart de règles propres à chaque exécution
do $$
declare r record;
begin
  for r in
    select policyname, tablename from pg_policies
    where schemaname = 'public'
      and tablename in ('profiles', 'projects', 'project_members', 'lots', 'lot_private', 'lot_access', 'notifications', 'sso_requests', 'sso_messages', 'offers', 'offer_reviews', 'offer_comments')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end;
$$;

-- Profils
create policy profiles_select on public.profiles for select to authenticated
  using (public.can_see_profile(id));
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = auth.uid());
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Projets
create policy projects_select on public.projects for select to authenticated
  using (owner_id = auth.uid() or public.is_project_member(id));
create policy projects_insert on public.projects for insert to authenticated
  with check (owner_id = auth.uid());
create policy projects_update on public.projects for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy projects_delete on public.projects for delete to authenticated
  using (owner_id = auth.uid());

-- Membres (entreprises ayant rejoint un projet)
create policy members_select on public.project_members for select to authenticated
  using (user_id = auth.uid() or public.is_project_owner(project_id));
create policy members_delete on public.project_members for delete to authenticated
  using (user_id = auth.uid() or public.is_project_owner(project_id));

-- Lots : lisibles par l'acheteur et par les entreprises acceptées sur le lot, modifiables par l'acheteur
create policy lots_select on public.lots for select to authenticated
  using (public.is_project_owner(project_id) or public.is_lot_member(id));
create policy lots_insert on public.lots for insert to authenticated
  with check (public.is_project_owner(project_id));
create policy lots_update on public.lots for update to authenticated
  using (public.is_project_owner(project_id)) with check (public.is_project_owner(project_id));
create policy lots_delete on public.lots for delete to authenticated
  using (public.is_project_owner(project_id));

-- Accès aux lots : l'entreprise dépose sa demande (toujours « en attente »), l'acheteur décide
create policy lot_access_select on public.lot_access for select to authenticated
  using (user_id = auth.uid() or public.is_lot_owner(lot_id));
create policy lot_access_insert on public.lot_access for insert to authenticated
  with check (
    user_id = auth.uid() and status = 'pending' and decided_at is null
    and public.is_project_member(public.lot_project(lot_id)) and public.lot_published(lot_id)
  );
create policy lot_access_update on public.lot_access for update to authenticated
  using (public.is_lot_owner(lot_id)) with check (public.is_lot_owner(lot_id));
-- L'entreprise peut ne pas répondre à un lot accessible (motif obligatoire), puis revenir sur sa décision
create policy lot_access_decline on public.lot_access for update to authenticated
  using (user_id = auth.uid() and status in ('approved', 'declined') and public.lot_open(lot_id))
  with check (
    user_id = auth.uid() and public.lot_open(lot_id)
    and (
      (status = 'declined' and char_length(trim(coalesce(comment, ''))) >= 3)
      or (status = 'approved' and comment is null)
    )
  );
create policy lot_access_delete on public.lot_access for delete to authenticated
  using (public.is_lot_owner(lot_id));

-- Notifications : chacun lit les siennes et peut seulement les marquer comme lues ou les effacer
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = auth.uid());
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notifications_delete on public.notifications for delete to authenticated
  using (user_id = auth.uid());

-- Demandes SSO : réservées à l'administrateur. La création passe uniquement par request_sso().
create policy sso_requests_select on public.sso_requests for select to authenticated
  using (public.is_admin());
create policy sso_requests_update on public.sso_requests for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy sso_requests_delete on public.sso_requests for delete to authenticated
  using (public.is_admin());
create policy sso_messages_select on public.sso_messages for select to authenticated
  using (public.is_admin());
create policy sso_messages_insert on public.sso_messages for insert to authenticated
  with check (public.is_admin() and kind = 'reply');

-- Données privées du lot : acheteur uniquement
create policy lot_private_all on public.lot_private for all to authenticated
  using (public.is_lot_owner(lot_id)) with check (public.is_lot_owner(lot_id));

-- Offres
create policy offers_select on public.offers for select to authenticated
  using (
    company_id = auth.uid()
    or (public.is_lot_owner(lot_id) and (status = 'submitted' or source = 'manual'))
  );
create policy offers_insert on public.offers for insert to authenticated
  with check (
    (source = 'platform' and company_id = auth.uid() and public.is_lot_member(lot_id) and public.lot_open(lot_id))
    or (source = 'manual' and company_id is null and public.is_lot_owner(lot_id))
  );
create policy offers_update on public.offers for update to authenticated
  using (
    (source = 'platform' and company_id = auth.uid() and public.lot_open(lot_id))
    or (source = 'manual' and public.is_lot_owner(lot_id))
  )
  with check (
    (source = 'platform' and company_id = auth.uid() and public.is_lot_member(lot_id) and public.lot_open(lot_id))
    or (source = 'manual' and company_id is null and public.is_lot_owner(lot_id))
  );
create policy offers_delete on public.offers for delete to authenticated
  using (
    (source = 'manual' and public.is_lot_owner(lot_id))
    or (source = 'platform' and company_id = auth.uid() and status = 'draft')
  );

-- Évaluation et commentaires internes : acheteur uniquement
create policy reviews_all on public.offer_reviews for all to authenticated
  using (public.is_lot_owner(lot_id))
  with check (public.is_lot_owner(lot_id) and public.offer_lot(offer_id) = lot_id);
create policy comments_select on public.offer_comments for select to authenticated
  using (public.is_lot_owner(lot_id));
create policy comments_insert on public.offer_comments for insert to authenticated
  with check (public.is_lot_owner(lot_id) and public.offer_lot(offer_id) = lot_id and author_id = auth.uid());
create policy comments_delete on public.offer_comments for delete to authenticated
  using (public.is_lot_owner(lot_id) and author_id = auth.uid());

-- ─── Droits d'accès de l'API ────────────────────────────────────────────────
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.profiles, public.projects, public.project_members, public.lots,
  public.lot_private, public.lot_access, public.offers, public.offer_reviews, public.offer_comments
  to authenticated;
revoke all on public.notifications from authenticated, anon;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
revoke all on function public.notify_lot_access() from public, authenticated, anon;
revoke all on function public.notification_send_email() from public, authenticated, anon;
revoke all on public.sso_requests, public.sso_messages from authenticated, anon;
grant select, delete on public.sso_requests to authenticated;
grant update (status, admin_note) on public.sso_requests to authenticated;
grant select on public.sso_messages to authenticated;
grant insert (request_id, kind, subject, body) on public.sso_messages to authenticated;
revoke all on function public.admin_ids() from public, authenticated, anon;
revoke all on function public.sso_message_created() from public, authenticated, anon;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke all on function public.request_sso(text, text, text, text, text, text, text) from public;
grant usage on schema public to anon;
grant execute on function public.request_sso(text, text, text, text, text, text, text) to anon, authenticated;
revoke all on function public.join_project(text) from public;
grant execute on function public.join_project(text) to authenticated;
revoke all on public.project_locks from authenticated, anon;
revoke all on function public.lock_hash(text, text) from public, anon, authenticated;
revoke all on function public.guard_locked() from public, anon, authenticated;
revoke all on function public.lock_project(uuid, text) from public, anon;
grant execute on function public.lock_project(uuid, text) to authenticated;
revoke all on function public.unlock_project(uuid, text) from public, anon;
grant execute on function public.unlock_project(uuid, text) to authenticated;
revoke all on function public.request_lock_reset(uuid) from public, anon;
grant execute on function public.request_lock_reset(uuid) to authenticated;
revoke all on function public.reset_lock_code(uuid, text, text) from public, anon;
grant execute on function public.reset_lock_code(uuid, text, text) to authenticated;
revoke all on function public.copy_project(uuid) from public, anon;
grant execute on function public.copy_project(uuid) to authenticated;
revoke all on function public.remind_company(uuid, uuid) from public, anon;
grant execute on function public.remind_company(uuid, uuid) to authenticated;
revoke all on function public.lot_reminders(uuid) from public, anon;
grant execute on function public.lot_reminders(uuid) to authenticated;
revoke all on public.example_template from authenticated, anon;
revoke all on function public.open_example_project() from public, anon;
grant execute on function public.open_example_project() to authenticated;
revoke all on function public.project_lot_catalog(uuid) from public;
grant execute on function public.project_lot_catalog(uuid) to authenticated;

-- ─── Stockage des logos ─────────────────────────────────────────────────────
-- Dossier public « logos » ; chacun ne peut écrire que dans son propre sous-dossier.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists logos_read on storage.objects;
drop policy if exists logos_insert on storage.objects;
drop policy if exists logos_update on storage.objects;
drop policy if exists logos_delete on storage.objects;

create policy logos_read on storage.objects for select
  using (bucket_id = 'logos');
create policy logos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'logos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy logos_update on storage.objects for update to authenticated
  using (bucket_id = 'logos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy logos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'logos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ─── Notice technique jointe à une offre (PDF facultatif) ───────────────────
-- offers.tech_note = { path, name, size, at } ; le fichier est dans le dossier privé « offer-files ».
-- Chemin : <lot>/<compte entreprise>/<offre>.pdf, ou <lot>/manual/<offre>.pdf pour une offre saisie par l'acheteur.
alter table public.offers add column if not exists tech_note jsonb;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('offer-files', 'offer-files', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

-- Dépôt : l'entreprise acceptée sur un lot ouvert, dans son dossier ; l'acheteur pour ses offres manuelles
create or replace function public.offer_file_writable(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.lots l
    where l.id::text = (storage.foldername(p_name))[1]
      and (
        ((storage.foldername(p_name))[2] = auth.uid()::text and public.is_lot_member(l.id) and public.lot_open(l.id))
        or ((storage.foldername(p_name))[2] = 'manual' and public.is_lot_owner(l.id))
      )
  );
$$;

-- Lecture : l'entreprise pour son dossier ; l'acheteur une fois l'offre envoyée
create or replace function public.offer_file_readable(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.lots l
    where l.id::text = (storage.foldername(p_name))[1]
      and (
        (storage.foldername(p_name))[2] = auth.uid()::text
        or (
          public.is_lot_owner(l.id)
          and (
            (storage.foldername(p_name))[2] = 'manual'
            or exists (
              select 1 from public.offers o
              where o.lot_id = l.id and o.company_id::text = (storage.foldername(p_name))[2] and o.status = 'submitted'
            )
          )
        )
      )
  );
$$;
revoke all on function public.offer_file_writable(text) from public;
revoke all on function public.offer_file_readable(text) from public;
grant execute on function public.offer_file_writable(text) to authenticated;
grant execute on function public.offer_file_readable(text) to authenticated;

drop policy if exists offer_files_read on storage.objects;
drop policy if exists offer_files_insert on storage.objects;
drop policy if exists offer_files_update on storage.objects;
drop policy if exists offer_files_delete on storage.objects;

create policy offer_files_read on storage.objects for select to authenticated
  using (bucket_id = 'offer-files' and public.offer_file_readable(name));
create policy offer_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'offer-files' and public.offer_file_writable(name));
create policy offer_files_update on storage.objects for update to authenticated
  using (bucket_id = 'offer-files' and public.offer_file_writable(name))
  with check (bucket_id = 'offer-files' and public.offer_file_writable(name));
create policy offer_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'offer-files' and public.offer_file_writable(name));

-- ─── Invitation d'une entreprise par l'acheteur ─────────────────────────────
-- L'acheteur invite une adresse e-mail sur un ou plusieurs lots. Un e-mail part vers l'entreprise
-- (texte fixe, composé par la fonction d'envoi). Si elle a déjà un compte, elle est rattachée au projet
-- et acceptée d'office sur ces lots ; sinon l'invitation attend : à sa première connexion avec cette
-- adresse (vérifiée), les lots lui sont ouverts. Un lot encore en brouillon reste invisible : l'entreprise
-- est prévenue par e-mail dès sa publication.
create table if not exists public.project_invitations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  email text not null,
  lot_ids uuid[] not null default '{}',
  invited_by uuid references auth.users (id) on delete set null,
  -- Compte rattaché (null tant que l'entreprise ne s'est pas connectée)
  user_id uuid references auth.users (id) on delete set null,
  emailed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, email)
);
create index if not exists project_invitations_email_idx on public.project_invitations (email);

-- Rattache une invitation à un compte : membre du projet, accepté sur les lots invités
create or replace function public.apply_invitation(p_inv uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  inv public.project_invitations;
begin
  select * into inv from public.project_invitations where id = p_inv;
  if inv.id is null or exists (select 1 from public.projects where id = inv.project_id and owner_id = p_user) then
    return;
  end if;
  perform set_config('batimatch.lock_bypass', '1', true);
  insert into public.project_members (project_id, user_id) values (inv.project_id, p_user) on conflict do nothing;
  insert into public.lot_access (lot_id, user_id, status, decided_at)
  select l.id, p_user, 'approved', now() from public.lots l where l.project_id = inv.project_id and l.id = any (inv.lot_ids)
  on conflict (lot_id, user_id) do update set status = 'approved', decided_at = now()
    where public.lot_access.status in ('pending', 'refused');
  update public.project_invitations set user_id = p_user where id = p_inv;
  perform set_config('batimatch.lock_bypass', '', true);
end;
$$;

-- À la connexion : ouvre les lots des invitations envoyées à l'adresse (vérifiée) du compte. Renvoie leur nombre.
create or replace function public.claim_invitations()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  r record;
  n integer := 0;
begin
  if v_uid is null then
    return 0;
  end if;
  select lower(email) into v_email from auth.users where id = v_uid and email_confirmed_at is not null;
  if v_email is null then
    return 0;
  end if;
  for r in select id from public.project_invitations where email = v_email and user_id is null loop
    perform public.apply_invitation(r.id, v_uid);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Invite une adresse sur des lots du projet. Renvoie 'sent', ou 'example' pour un projet exemple (rien n'est envoyé).
create or replace function public.invite_company(p_project uuid, p_email text, p_lots uuid[])
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project public.projects;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_lots uuid[];
  v_inv uuid;
  v_user uuid;
begin
  select * into v_project from public.projects where id = p_project;
  if v_project.id is null or not public.is_project_owner(p_project) then
    raise exception 'invite_forbidden';
  end if;
  if v_project.locked_at is not null then
    raise exception 'project_locked';
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' or length(v_email) > 200 then
    raise exception 'invite_email';
  end if;
  select array_agg(id) into v_lots from public.lots where project_id = p_project and id = any (coalesce(p_lots, '{}'));
  if v_lots is null then
    raise exception 'invite_no_lot';
  end if;
  if v_project.is_example then
    return 'example';
  end if;
  if exists (select 1 from auth.users where id = auth.uid() and lower(email) = v_email) then
    raise exception 'invite_self';
  end if;
  -- Garde-fou contre l'envoi en masse : 40 invitations par heure et par acheteur
  if (select count(*) from public.project_invitations where invited_by = auth.uid() and updated_at > now() - interval '1 hour') >= 40 then
    raise exception 'invite_limit';
  end if;
  insert into public.project_invitations (project_id, email, lot_ids, invited_by)
  values (p_project, v_email, v_lots, auth.uid())
  on conflict (project_id, email) do update
    set lot_ids = (select array_agg(distinct x) from unnest(public.project_invitations.lot_ids || excluded.lot_ids) x),
        invited_by = excluded.invited_by, emailed_at = null, updated_at = now()
  returning id into v_inv;
  select id into v_user from auth.users where lower(email) = v_email and email_confirmed_at is not null limit 1;
  if v_user is not null then
    perform public.apply_invitation(v_inv, v_user);
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_net') then
    perform net.http_post(
      url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/notify-email',
      body := jsonb_build_object('invitation', v_inv),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
  return 'sent';
end;
$$;

-- Publication d'un lot : les entreprises déjà acceptées (invitées pendant le brouillon) sont prévenues
-- par une alerte et un e-mail ; les invitations pas encore rattachées à un compte sont renvoyées.
create or replace function public.notify_lot_published()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project public.projects;
  v_buyer public.profiles;
  r record;
begin
  if not (new.status = 'published' and old.status = 'draft') then
    return new;
  end if;
  select * into v_project from public.projects where id = new.project_id;
  if v_project.is_example then
    return new;
  end if;
  select * into v_buyer from public.profiles where id = v_project.owner_id;
  insert into public.notifications (user_id, kind, project_id, lot_id, actor_id, data)
  select a.user_id, 'lot_published', v_project.id, new.id, v_project.owner_id, jsonb_build_object(
    'project', v_project.name, 'lot', new.name,
    'buyer', coalesce(nullif(v_buyer.company_name, ''), 'L''acheteur'),
    'contact', trim(coalesce(v_buyer.first_name, '') || ' ' || coalesce(v_buyer.last_name, '')),
    'email', v_buyer.email, 'due', to_char(new.due_date, 'DD/MM/YYYY'))
  from public.lot_access a where a.lot_id = new.id and a.status = 'approved';
  if exists (select 1 from pg_extension where extname = 'pg_net') then
    for r in update public.project_invitations set emailed_at = null, updated_at = now()
             where project_id = new.project_id and user_id is null and new.id = any (lot_ids)
               and (emailed_at is null or emailed_at < now() - interval '1 hour')
             returning id loop
      perform net.http_post(
        url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/notify-email',
        body := jsonb_build_object('invitation', r.id),
        headers := '{"Content-Type": "application/json"}'::jsonb
      );
    end loop;
  end if;
  return new;
exception when others then
  return new; -- une alerte qui échoue ne doit jamais empêcher la publication
end;
$$;

drop trigger if exists lots_published_notify on public.lots;
create trigger lots_published_notify
  after update of status on public.lots
  for each row execute function public.notify_lot_published();

alter table public.project_invitations enable row level security;
drop policy if exists project_invitations_owner_read on public.project_invitations;
create policy project_invitations_owner_read on public.project_invitations
  for select to authenticated using (public.is_project_owner(project_id));
revoke all on public.project_invitations from anon, authenticated;
grant select on public.project_invitations to authenticated;
revoke all on function public.apply_invitation(uuid, uuid) from public, anon, authenticated;
revoke all on function public.notify_lot_published() from public, anon, authenticated;
revoke all on function public.claim_invitations() from public, anon;
grant execute on function public.claim_invitations() to authenticated;
revoke all on function public.invite_company(uuid, text, uuid[]) from public, anon;
grant execute on function public.invite_company(uuid, text, uuid[]) to authenticated;

-- ─── Import d'un DPGF par IA (bêta) ─────────────────────────────────────────
-- Journal des imports : il sert de compteur (15 par compte et par 24 h) et de suivi de consommation.
-- Écrit et lu uniquement par la fonction « dpgf-import » (clé de service) : aucune règle d'accès.
create table if not exists public.ai_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  lot_id uuid references public.lots (id) on delete set null,
  file_name text not null default '',
  bytes integer,
  lines integer,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now()
);
create index if not exists ai_imports_user_idx on public.ai_imports (user_id, created_at desc);
alter table public.ai_imports enable row level security;
revoke all on public.ai_imports from anon, authenticated;

-- ─── Aperçu d'un projet par son code (lien d'invitation, avant connexion) ─────────
-- Donne seulement de quoi reconnaître le projet : son nom, l'entreprise de l'acheteur et son logo.
create or replace function public.project_preview(p_code text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'name', p.name,
    'buyer', coalesce(nullif(pr.company_name, ''), ''),
    'logo_url', pr.logo_url,
    'lots', (select count(*) from public.lots l where l.project_id = p.id and l.status = 'published'),
    'due', (select min(l.due_date) from public.lots l where l.project_id = p.id and l.status = 'published' and l.due_date >= current_date)
  )
  from public.projects p
  left join public.profiles pr on pr.id = p.owner_id
  where p.access_code = upper(replace(trim(p_code), ' ', '')) and not p.is_example
$$;
revoke all on function public.project_preview(text) from public;
grant execute on function public.project_preview(text) to anon, authenticated;

-- ─── Mesure d'audience maison : sans cookie, sans identifiant, sans adresse IP ────
create table if not exists public.visits (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null default 'accueil',
  source text not null default '',
  mobile boolean not null default false,
  installed boolean not null default false
);
create index if not exists visits_at_idx on public.visits (at desc);
alter table public.visits enable row level security;
revoke all on public.visits from anon, authenticated;

create or replace function public.track_visit(p_kind text, p_source text, p_mobile boolean, p_installed boolean)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.visits (kind, source, mobile, installed)
  select case when p_kind in ('accueil', 'invitation', 'appli') then p_kind else 'accueil' end,
         left(coalesce(p_source, ''), 80), coalesce(p_mobile, false), coalesce(p_installed, false)
  where not public.is_admin()
$$;
revoke all on function public.track_visit(text, text, boolean, boolean) from public;
grant execute on function public.track_visit(text, text, boolean, boolean) to anon, authenticated;

create or replace function public.admin_audience()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'd7', (select count(*) from visits where at > now() - interval '7 days'),
    'd30', (select count(*) from visits where at > now() - interval '30 days'),
    'mobile30', (select count(*) from visits where at > now() - interval '30 days' and mobile),
    'installed30', (select count(*) from visits where at > now() - interval '30 days' and installed),
    'invites30', (select count(*) from visits where at > now() - interval '30 days' and kind = 'invitation'),
    'signups30', (select count(*) from profiles p join auth.users u on u.id = p.id where u.created_at > now() - interval '30 days'),
    'accounts', (select count(*) from profiles),
    'buyers', (select count(*) from profiles where role = 'buyer'),
    'projects', (select count(*) from projects where not is_example),
    'pro', (select count(*) from subscriptions where status in ('active', 'trialing')),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('source', s, 'n', n) order by n desc)
                from (select case when source = '' then 'Accès direct' else source end s, count(*) n
                      from visits where at > now() - interval '30 days' group by 1 order by 2 desc limit 8) t), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'n', n) order by d)
                from (select g::date d, (select count(*) from visits v where v.at::date = g::date) n
                      from generate_series(current_date - 13, current_date, interval '1 day') g) t), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_audience() from public, anon;
grant execute on function public.admin_audience() to authenticated;

-- ─── Intention de réponse : l'entreprise dit d'abord si elle répond au lot ───────
alter table public.lot_access add column if not exists intent_at timestamptz;
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('access_requested', 'access_approved', 'access_refused', 'lot_declined', 'lot_intent', 'sso_requested', 'offer_reminder', 'lot_published'));

create or replace function public.confirm_lot_intent(p_lot uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lot public.lots;
  v_project public.projects;
  v_company public.profiles;
begin
  update public.lot_access set intent_at = now()
  where lot_id = p_lot and user_id = auth.uid() and status = 'approved' and intent_at is null;
  if not found then return; end if;
  select * into v_lot from public.lots where id = p_lot;
  select * into v_project from public.projects where id = v_lot.project_id;
  if v_project.is_example then return; end if;
  select * into v_company from public.profiles where id = auth.uid();
  insert into public.notifications (user_id, kind, project_id, lot_id, actor_id, data)
  values (v_project.owner_id, 'lot_intent', v_project.id, v_lot.id, auth.uid(), jsonb_build_object(
    'project', v_project.name, 'lot', v_lot.name,
    'company', coalesce(nullif(v_company.company_name, ''), trim(v_company.first_name || ' ' || v_company.last_name)),
    'contact', trim(coalesce(v_company.first_name, '') || ' ' || coalesce(v_company.last_name, ''))));
end;
$$;
revoke all on function public.confirm_lot_intent(uuid) from public, anon;
grant execute on function public.confirm_lot_intent(uuid) to authenticated;

-- Email du profil synchronisé avec l'adresse de connexion (auth.users)
update public.profiles p set email = u.email, updated_at = now() from auth.users u where u.id = p.id and p.email is distinct from u.email;

create or replace function public.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = coalesce(new.email, ''), updated_at = now() where id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.sync_profile_email() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row execute function public.sync_profile_email();

-- Corbeille : projets et lots supprimés gardés 30 jours, restaurables par l'acheteur
alter table public.projects add column if not exists deleted_at timestamptz;
alter table public.lots add column if not exists deleted_at timestamptz;
drop policy if exists projects_select on public.projects;
create policy projects_select on public.projects for select to authenticated
  using (owner_id = auth.uid() or (deleted_at is null and public.is_project_member(id)));
drop policy if exists lots_select on public.lots;
create policy lots_select on public.lots for select to authenticated
  using (
    public.is_project_owner(project_id)
    or (deleted_at is null and public.is_lot_member(id)
        and exists (select 1 from public.projects p where p.id = project_id and p.deleted_at is null))
  );

-- Vidage de la corbeille après 30 jours, à l'ouverture de la corbeille
create or replace function public.purge_my_trash()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.lots l using public.projects p
   where l.project_id = p.id and p.owner_id = auth.uid()
     and l.deleted_at is not null and l.deleted_at < now() - interval '30 days';
  delete from public.projects
   where owner_id = auth.uid() and deleted_at is not null and deleted_at < now() - interval '30 days';
$$;
revoke all on function public.purge_my_trash() from public, anon;
grant execute on function public.purge_my_trash() to authenticated;

-- Adresses géolocalisées : chantier (projet) et base de l'entreprise (profil)
alter table public.projects
  add column if not exists address text not null default '',
  add column if not exists lat double precision,
  add column if not exists lng double precision;
alter table public.profiles
  add column if not exists address text not null default '',
  add column if not exists lat double precision,
  add column if not exists lng double precision;

-- Remise commerciale en montant (remplace le pourcentage quand elle est renseignée)
alter table public.offers add column if not exists discount_amount numeric not null default 0;

-- Dossier de consultation (DCE) : pièces communes au projet ou propres à un lot.
--   • pièce commune (lot_id null) : visible par toute entreprise acceptée sur au moins un lot du projet ;
--   • pièce de lot : visible seulement par les entreprises acceptées sur ce lot.
-- L'acheteur dépose, renomme et supprime. Fichiers dans le stockage privé « consultation-files » :
--   <projet>/common/<id>/<nom>  ou  <projet>/<lot>/<id>/<nom>
create table if not exists public.consultation_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  lot_id uuid references public.lots (id) on delete cascade,
  path text not null unique,
  name text not null,
  folder text not null default '',
  size bigint not null default 0,
  mime text not null default '',
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists consultation_files_project_idx on public.consultation_files (project_id);
create index if not exists consultation_files_lot_idx on public.consultation_files (lot_id);
alter table public.consultation_files enable row level security;

create or replace function public.try_uuid(p text)
returns uuid language plpgsql immutable as $$
begin
  return p::uuid;
exception when others then
  return null;
end;
$$;

-- Entreprise acceptée sur au moins un lot visible du projet
create or replace function public.has_project_access(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.lots l where l.project_id = p_project and l.deleted_at is null and public.is_lot_member(l.id));
$$;
revoke all on function public.has_project_access(uuid) from public, anon;
grant execute on function public.has_project_access(uuid) to authenticated;

drop policy if exists consultation_files_select on public.consultation_files;
create policy consultation_files_select on public.consultation_files for select to authenticated
  using (
    public.is_project_owner(project_id)
    or (lot_id is null and public.has_project_access(project_id))
    or (lot_id is not null and public.is_lot_member(lot_id))
  );
drop policy if exists consultation_files_insert on public.consultation_files;
create policy consultation_files_insert on public.consultation_files for insert to authenticated
  with check (
    public.is_project_owner(project_id)
    and (lot_id is null or public.lot_project(lot_id) = project_id)
    and path like project_id::text || '/' || coalesce(lot_id::text, 'common') || '/%'
  );
drop policy if exists consultation_files_update on public.consultation_files;
create policy consultation_files_update on public.consultation_files for update to authenticated
  using (public.is_project_owner(project_id)) with check (public.is_project_owner(project_id));
drop policy if exists consultation_files_delete on public.consultation_files;
create policy consultation_files_delete on public.consultation_files for delete to authenticated
  using (public.is_project_owner(project_id));

insert into storage.buckets (id, name, public, file_size_limit)
values ('consultation-files', 'consultation-files', false, 524288000)
on conflict (id) do update set public = false, file_size_limit = 524288000;

drop policy if exists consultation_obj_read on storage.objects;
create policy consultation_obj_read on storage.objects for select to authenticated
  using (
    bucket_id = 'consultation-files' and (
      public.is_project_owner(public.try_uuid((storage.foldername(name))[1]))
      or ((storage.foldername(name))[2] = 'common' and public.has_project_access(public.try_uuid((storage.foldername(name))[1])))
      or public.is_lot_member(public.try_uuid((storage.foldername(name))[2]))
    )
  );
drop policy if exists consultation_obj_insert on storage.objects;
create policy consultation_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'consultation-files' and public.is_project_owner(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists consultation_obj_update on storage.objects;
create policy consultation_obj_update on storage.objects for update to authenticated
  using (bucket_id = 'consultation-files' and public.is_project_owner(public.try_uuid((storage.foldername(name))[1])))
  with check (bucket_id = 'consultation-files' and public.is_project_owner(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists consultation_obj_delete on storage.objects;
create policy consultation_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'consultation-files' and public.is_project_owner(public.try_uuid((storage.foldername(name))[1])));

-- Questions-réponses d'un lot : l'entreprise acceptée pose ses questions pendant le chiffrage,
-- l'acheteur répond et peut publier l'échange pour toutes les entreprises du lot (sans le nom de l'auteur).
-- Tout passe par des fonctions : la table n'est lisible ni modifiable directement.
create table if not exists public.lot_questions (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.lots (id) on delete cascade,
  company_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  question text not null check (char_length(question) between 3 and 4000),
  answer text check (answer is null or char_length(answer) <= 8000),
  is_public boolean not null default false,
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists lot_questions_lot_idx on public.lot_questions (lot_id, created_at);
alter table public.lot_questions enable row level security;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('access_requested', 'access_approved', 'access_refused', 'lot_declined', 'lot_intent', 'sso_requested', 'offer_reminder', 'lot_published',
                  'question_asked', 'question_answered', 'question_published'));

create or replace function public.notification_send_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind in ('access_requested', 'access_approved', 'sso_requested', 'offer_reminder', 'lot_published', 'question_asked', 'question_answered', 'question_published')
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform net.http_post(
      url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/notify-email',
      body := jsonb_build_object('id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
  return new;
exception when others then
  return new; -- un e-mail qui ne part pas ne doit jamais bloquer l'action
end;
$$;

-- Lecture : l'acheteur voit tout (avec le nom de l'entreprise) ; l'entreprise voit ses questions et les échanges publiés
create or replace function public.list_lot_questions(p_lot uuid)
returns table (id uuid, question text, answer text, is_public boolean, answered_at timestamptz, created_at timestamptz, mine boolean, company_name text, company_logo text)
language sql stable security definer set search_path = public as $$
  select q.id, q.question, q.answer, q.is_public, q.answered_at, q.created_at,
         q.company_id = auth.uid(),
         case when public.is_lot_owner(q.lot_id) or q.company_id = auth.uid()
              then coalesce(nullif(p.company_name, ''), trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, ''))) end,
         case when public.is_lot_owner(q.lot_id) or q.company_id = auth.uid() then p.logo_url end
  from public.lot_questions q
  left join public.profiles p on p.id = q.company_id
  where q.lot_id = p_lot
    and (public.is_lot_owner(p_lot)
         or (public.is_lot_member(p_lot) and (q.company_id = auth.uid() or (q.is_public and q.answer is not null))))
  order by q.created_at;
$$;

create or replace function public.ask_lot_question(p_lot uuid, p_question text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_lot public.lots;
  v_project public.projects;
  v_company public.profiles;
begin
  if not public.is_lot_member(p_lot) then raise exception 'Accès au lot requis pour poser une question.'; end if;
  if not public.lot_open(p_lot) then raise exception 'Le lot est clos : les questions sont fermées.'; end if;
  if char_length(trim(coalesce(p_question, ''))) < 3 then raise exception 'Question trop courte.'; end if;
  -- Garde-fou : 30 questions par jour et par entreprise sur un lot
  if (select count(*) from public.lot_questions where lot_id = p_lot and company_id = auth.uid() and created_at > now() - interval '1 day') >= 30 then
    raise exception 'Trop de questions aujourd’hui sur ce lot.';
  end if;
  insert into public.lot_questions (lot_id, company_id, question) values (p_lot, auth.uid(), trim(p_question)) returning id into v_id;
  select * into v_lot from public.lots where id = p_lot;
  select * into v_project from public.projects where id = v_lot.project_id;
  if v_project.is_example then return v_id; end if;
  select * into v_company from public.profiles where id = auth.uid();
  insert into public.notifications (user_id, kind, project_id, lot_id, actor_id, data)
  values (v_project.owner_id, 'question_asked', v_project.id, v_lot.id, auth.uid(), jsonb_build_object(
    'project', v_project.name, 'lot', v_lot.name,
    'company', coalesce(nullif(v_company.company_name, ''), trim(v_company.first_name || ' ' || v_company.last_name)),
    'contact', trim(coalesce(v_company.first_name, '') || ' ' || coalesce(v_company.last_name, '')),
    'email', v_company.email,
    'comment', left(trim(p_question), 600)));
  return v_id;
end;
$$;

-- Alerte aux autres entreprises acceptées sur le lot quand un échange devient public
create or replace function public.notify_question_published(p_q public.lot_questions)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_lot public.lots;
  v_project public.projects;
  v_buyer public.profiles;
begin
  select * into v_lot from public.lots where id = p_q.lot_id;
  select * into v_project from public.projects where id = v_lot.project_id;
  if v_project.is_example then return; end if;
  select * into v_buyer from public.profiles where id = v_project.owner_id;
  insert into public.notifications (user_id, kind, project_id, lot_id, actor_id, data)
  select a.user_id, 'question_published', v_project.id, v_lot.id, auth.uid(), jsonb_build_object(
    'project', v_project.name, 'lot', v_lot.name,
    'buyer', coalesce(nullif(v_buyer.company_name, ''), 'L’acheteur'),
    'comment', left(p_q.question, 600), 'answer', left(p_q.answer, 1200))
  from public.lot_access a
  where a.lot_id = p_q.lot_id and a.status = 'approved' and a.user_id <> p_q.company_id;
end;
$$;
revoke all on function public.notify_question_published(public.lot_questions) from public, anon, authenticated;

create or replace function public.answer_lot_question(p_id uuid, p_answer text, p_public boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_old public.lot_questions;
  v_new public.lot_questions;
  v_lot public.lots;
  v_project public.projects;
  v_buyer public.profiles;
begin
  select * into v_old from public.lot_questions where id = p_id;
  if v_old.id is null or not public.is_lot_owner(v_old.lot_id) then raise exception 'Question introuvable.'; end if;
  if char_length(trim(coalesce(p_answer, ''))) < 1 then raise exception 'Réponse vide.'; end if;
  update public.lot_questions set answer = trim(p_answer), is_public = coalesce(p_public, false), answered_at = coalesce(answered_at, now())
  where id = p_id returning * into v_new;
  select * into v_lot from public.lots where id = v_new.lot_id;
  select * into v_project from public.projects where id = v_lot.project_id;
  if v_project.is_example then return; end if;
  select * into v_buyer from public.profiles where id = v_project.owner_id;
  -- L'auteur est prévenu à la première réponse
  if v_old.answer is null then
    insert into public.notifications (user_id, kind, project_id, lot_id, actor_id, data)
    values (v_new.company_id, 'question_answered', v_project.id, v_lot.id, auth.uid(), jsonb_build_object(
      'project', v_project.name, 'lot', v_lot.name,
      'buyer', coalesce(nullif(v_buyer.company_name, ''), 'L’acheteur'),
      'email', v_buyer.email,
      'comment', left(v_new.question, 600), 'answer', left(v_new.answer, 1200), 'public', v_new.is_public));
  end if;
  if v_new.is_public and not (v_old.is_public and v_old.answer is not null) then
    perform public.notify_question_published(v_new);
  end if;
end;
$$;

create or replace function public.set_lot_question_public(p_id uuid, p_public boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_old public.lot_questions;
  v_new public.lot_questions;
begin
  select * into v_old from public.lot_questions where id = p_id;
  if v_old.id is null or not public.is_lot_owner(v_old.lot_id) then raise exception 'Question introuvable.'; end if;
  if p_public and v_old.answer is null then raise exception 'Répondez avant de publier.'; end if;
  update public.lot_questions set is_public = p_public where id = p_id returning * into v_new;
  if v_new.is_public and not v_old.is_public then perform public.notify_question_published(v_new); end if;
end;
$$;

create or replace function public.delete_lot_question(p_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.lot_questions q
  where q.id = p_id
    and (public.is_lot_owner(q.lot_id) or (q.company_id = auth.uid() and q.answer is null));
  if not found then raise exception 'Suppression impossible.'; end if;
end;
$$;

revoke all on function public.list_lot_questions(uuid) from public, anon;
revoke all on function public.ask_lot_question(uuid, text) from public, anon;
revoke all on function public.answer_lot_question(uuid, text, boolean) from public, anon;
revoke all on function public.set_lot_question_public(uuid, boolean) from public, anon;
revoke all on function public.delete_lot_question(uuid) from public, anon;
grant execute on function public.list_lot_questions(uuid) to authenticated;
grant execute on function public.ask_lot_question(uuid, text) to authenticated;
grant execute on function public.answer_lot_question(uuid, text, boolean) to authenticated;
grant execute on function public.set_lot_question_public(uuid, boolean) to authenticated;
grant execute on function public.delete_lot_question(uuid) to authenticated;

-- Stockage des pièces : Supabase (historique) ou Cloudflare R2 (S3, gros fichiers) via la fonction dce-storage
alter table public.consultation_files add column if not exists storage text not null default 'supabase';
alter table public.consultation_files drop constraint if exists consultation_files_storage_check;
alter table public.consultation_files add constraint consultation_files_storage_check check (storage in ('supabase', 'r2'));

-- ─── Import des offres par e-mail ───────────────────────────────────────────
-- Chaque acheteur a une adresse personnelle (offres-<jeton>@…) : il y transfère le mail d'une entreprise,
-- la fonction « offer-inbox » lit le PDF avec l'IA, retrouve le projet et le lot, puis crée l'offre
-- (source « manual ») ou pose ses questions dans l'appli. Écritures : uniquement par la fonction (clé de service).
create table if not exists public.inbox_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  token text not null unique check (token ~ '^[a-z0-9]{10,32}$'),
  -- Adresses autorisées à transférer, en plus de l'e-mail du compte (en minuscules)
  senders text[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.inbox_settings enable row level security;
revoke all on public.inbox_settings from anon, authenticated;
grant select on public.inbox_settings to authenticated;
drop policy if exists inbox_settings_select on public.inbox_settings;
create policy inbox_settings_select on public.inbox_settings for select to authenticated using (user_id = auth.uid());

create table if not exists public.inbox_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Identifiant Resend du mail reçu : un même webhook reçu deux fois ne crée qu'une ligne
  resend_id text unique,
  -- sender : expéditeur à confirmer ; queued → reading : lecture ; to_price → pricing : prix ;
  -- questions : en attente de l'acheteur ; imported : offre créée
  status text not null default 'queued'
    check (status in ('sender', 'queued', 'reading', 'to_price', 'pricing', 'questions', 'imported', 'ignored', 'error')),
  error text,
  from_email text not null default '',
  from_name text not null default '',
  subject text not null default '',
  message_id text,
  received_at timestamptz not null default now(),
  -- Expéditeur d'origine du mail transféré : { email, name, subject, date }
  original jsonb not null default '{}'::jsonb,
  body text not null default '',
  -- Pièces jointes : [{ path, name, type, size }] dans le dossier « inbox-files »
  files jsonb not null default '[]'::jsonb,
  fetched_at timestamptz,
  -- Ce que l'IA a lu (entreprise, contact, lot reconnu…) puis les prix rapprochés du DPGF
  reading jsonb,
  pricing jsonb,
  lot_id uuid references public.lots (id) on delete set null,
  questions jsonb not null default '[]'::jsonb,
  -- Réponses de l'acheteur : { lot_id, company, first_name, last_name, email, phone, confirmed }
  answers jsonb,
  offer_id uuid references public.offers (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists inbox_items_user_idx on public.inbox_items (user_id, created_at desc);
alter table public.inbox_items enable row level security;
revoke all on public.inbox_items from anon, authenticated;
grant select on public.inbox_items to authenticated;
drop policy if exists inbox_items_select on public.inbox_items;
create policy inbox_items_select on public.inbox_items for select to authenticated using (user_id = auth.uid());

drop trigger if exists inbox_items_touch on public.inbox_items;
create trigger inbox_items_touch before update on public.inbox_items
  for each row execute function public.touch_updated_at();

-- Chaque étape est lancée par la base : la fonction relit la ligne et la « prend » de façon atomique
create or replace function public.inbox_item_run()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status in ('queued', 'to_price')
     and (tg_op = 'INSERT' or old.status is distinct from new.status)
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform net.http_post(
      url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/offer-inbox',
      body := jsonb_build_object('run', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
  return new;
exception when others then
  return new;
end;
$$;
revoke all on function public.inbox_item_run() from public, authenticated, anon;

drop trigger if exists inbox_items_run on public.inbox_items;
create trigger inbox_items_run
  after insert or update of status on public.inbox_items
  for each row execute function public.inbox_item_run();

-- Pièces jointes des mails reçus : dossier privé, lisible par son seul destinataire (<compte>/<mail>/<fichier>)
insert into storage.buckets (id, name, public, file_size_limit)
values ('inbox-files', 'inbox-files', false, 52428800)
on conflict (id) do nothing;
drop policy if exists inbox_files_read on storage.objects;
create policy inbox_files_read on storage.objects for select to authenticated
  using (bucket_id = 'inbox-files' and (storage.foldername(name))[1] = auth.uid()::text);

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('access_requested', 'access_approved', 'access_refused', 'lot_declined', 'lot_intent', 'sso_requested', 'offer_reminder', 'lot_published',
                  'question_asked', 'question_answered', 'question_published',
                  'inbox_imported', 'inbox_questions', 'inbox_sender', 'inbox_error'));

-- ─── CPRD : calendrier prévisionnel de remise des documents ─────────────────
-- Deuxième outil de Batimatch. Sur un projet, l'acheteur ouvre une feuille par entreprise (sous-traitant) ;
-- l'entreprise y liste ses documents (plans, notes de calcul, fiches techniques…) avec leur date de diffusion,
-- les marque « diffusés » (la GED reste extérieure), puis chacun reporte les retours de visa de chaque intervenant.
create table if not exists public.cprd_sheets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  lot_id uuid references public.lots (id) on delete set null,
  company_name text not null check (char_length(company_name) between 1 and 160),
  company_email text not null default '' check (char_length(company_email) <= 200),
  -- Code émetteur (trigramme) proposé par défaut sur les nouvelles lignes
  trigram text not null default '' check (char_length(trigram) <= 12),
  -- Lien d'invitation de l'entreprise : …/#/cprd/rejoindre/<token>
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  status text not null default 'draft' check (status in ('draft', 'proposed', 'validated')),
  -- Durée du circuit de visa, pour la date limite de diffusion (rétroplanning)
  visa_weeks numeric not null default 6 check (visa_weeks between 0 and 52),
  -- Lien de la GED où l'entreprise diffuse ses documents (ID Capture…) : la diffusion se coche ensuite ici
  ged_url text not null default '' check (char_length(ged_url) <= 500 and (ged_url = '' or ged_url ~* '^https?://')),
  -- Intervenants qui visent : [{ key, label }], le dernier étant le visa chapeau de l'entreprise générale
  parties jsonb not null default '[{"key":"ARC","label":"Architecte"},{"key":"BC","label":"Bureau de contrôle"},{"key":"ACO","label":"Acoustique"},{"key":"THE","label":"Thermique"},{"key":"MOEX","label":"Maître d''œuvre d''exécution"},{"key":"EG","label":"Entreprise générale (visa chapeau)"}]'::jsonb
    check (jsonb_typeof(parties) = 'array'),
  -- Lignes du calendrier (voir src/lib/cprd.ts) ; enregistrées par cprd_save (version contrôlée)
  rows jsonb not null default '[]'::jsonb check (jsonb_typeof(rows) = 'array'),
  version integer not null default 1,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cprd_sheets_project_idx on public.cprd_sheets (project_id);

create table if not exists public.cprd_members (
  sheet_id uuid not null references public.cprd_sheets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (sheet_id, user_id)
);
create index if not exists cprd_members_user_idx on public.cprd_members (user_id);

-- Remarques sur un document (visa d'un intervenant ou échange général), avec captures collées
create table if not exists public.cprd_notes (
  id uuid primary key default gen_random_uuid(),
  sheet_id uuid not null references public.cprd_sheets (id) on delete cascade,
  row_id text not null check (char_length(row_id) between 1 and 64),
  party text check (char_length(party) <= 12),
  author_id uuid references auth.users (id) on delete set null default auth.uid(),
  author_name text not null default '',
  body text not null default '' check (char_length(body) <= 4000),
  images jsonb not null default '[]'::jsonb check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 8),
  created_at timestamptz not null default now()
);
create index if not exists cprd_notes_row_idx on public.cprd_notes (sheet_id, row_id, created_at);

drop trigger if exists cprd_sheets_touch on public.cprd_sheets;
create trigger cprd_sheets_touch before update on public.cprd_sheets
  for each row execute function public.touch_updated_at();

create or replace function public.cprd_is_owner(p_sheet uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.cprd_sheets s join public.projects p on p.id = s.project_id
    where s.id = p_sheet and p.owner_id = auth.uid() and p.deleted_at is null
  )
$$;

create or replace function public.cprd_can(p_sheet uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.cprd_is_owner(p_sheet)
      or exists (select 1 from public.cprd_members m where m.sheet_id = p_sheet and m.user_id = auth.uid())
$$;
revoke all on function public.cprd_is_owner(uuid) from public, anon;
revoke all on function public.cprd_can(uuid) from public, anon;
grant execute on function public.cprd_is_owner(uuid) to authenticated;
grant execute on function public.cprd_can(uuid) to authenticated;

alter table public.cprd_sheets enable row level security;
alter table public.cprd_members enable row level security;
alter table public.cprd_notes enable row level security;
revoke all on public.cprd_sheets, public.cprd_members, public.cprd_notes from anon, authenticated;
-- Lignes, version, statut et lien : uniquement par les fonctions ci-dessous
grant select, delete on public.cprd_sheets to authenticated;
grant insert (project_id, lot_id, company_name, company_email, trigram, visa_weeks, ged_url, parties, rows) on public.cprd_sheets to authenticated;
grant update (lot_id, company_name, company_email, trigram, visa_weeks, ged_url, parties) on public.cprd_sheets to authenticated;
grant select, delete on public.cprd_members to authenticated;
grant select, delete on public.cprd_notes to authenticated;
grant insert (sheet_id, row_id, party, body, images) on public.cprd_notes to authenticated;

drop policy if exists cprd_sheets_select on public.cprd_sheets;
create policy cprd_sheets_select on public.cprd_sheets for select to authenticated
  using (public.is_project_owner(project_id) or exists (select 1 from public.cprd_members m where m.sheet_id = id and m.user_id = auth.uid()));
drop policy if exists cprd_sheets_insert on public.cprd_sheets;
create policy cprd_sheets_insert on public.cprd_sheets for insert to authenticated with check (public.is_project_owner(project_id));
drop policy if exists cprd_sheets_update on public.cprd_sheets;
create policy cprd_sheets_update on public.cprd_sheets for update to authenticated
  using (public.is_project_owner(project_id)) with check (public.is_project_owner(project_id));
drop policy if exists cprd_sheets_delete on public.cprd_sheets;
create policy cprd_sheets_delete on public.cprd_sheets for delete to authenticated using (public.is_project_owner(project_id));

drop policy if exists cprd_members_select on public.cprd_members;
create policy cprd_members_select on public.cprd_members for select to authenticated
  using (user_id = auth.uid() or public.cprd_is_owner(sheet_id));
drop policy if exists cprd_members_delete on public.cprd_members;
create policy cprd_members_delete on public.cprd_members for delete to authenticated
  using (user_id = auth.uid() or public.cprd_is_owner(sheet_id));

drop policy if exists cprd_notes_select on public.cprd_notes;
create policy cprd_notes_select on public.cprd_notes for select to authenticated using (public.cprd_can(sheet_id));
drop policy if exists cprd_notes_insert on public.cprd_notes;
create policy cprd_notes_insert on public.cprd_notes for insert to authenticated with check (public.cprd_can(sheet_id));
drop policy if exists cprd_notes_delete on public.cprd_notes;
create policy cprd_notes_delete on public.cprd_notes for delete to authenticated using (author_id = auth.uid());

-- Auteur d'une remarque : posé par la base, jamais par l'appli
create or replace function public.cprd_note_author()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.author_id := auth.uid();
  select coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), nullif(p.company_name, ''), p.email, '')
    into new.author_name from public.profiles p where p.id = auth.uid();
  new.author_name := coalesce(new.author_name, '');
  return new;
end;
$$;
revoke all on function public.cprd_note_author() from public, authenticated, anon;
drop trigger if exists cprd_notes_author on public.cprd_notes;
create trigger cprd_notes_author before insert on public.cprd_notes
  for each row execute function public.cprd_note_author();

-- Toutes les feuilles visibles (ou une seule), avec le nom du projet que l'entreprise ne peut pas lire elle-même
create or replace function public.cprd_list(p_sheet uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(x order by x->>'project_name', x->>'company_name'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', s.id, 'project_id', s.project_id, 'project_name', p.name,
      'lot_id', s.lot_id,
      -- « Lot 05 – Menuiseries » plutôt que « Lot 05 – Menuiseries Menuiseries » quand le code contient déjà le nom
      'lot_name', nullif(trim(case when coalesce(l.name, '') = '' or position(lower(l.name) in lower(coalesce(l.code, ''))) > 0 then l.code
                                   when coalesce(l.code, '') = '' then l.name else l.code || ' – ' || l.name end), ''),
      'company_name', s.company_name, 'company_email', s.company_email, 'trigram', s.trigram,
      'status', s.status, 'visa_weeks', s.visa_weeks, 'ged_url', s.ged_url, 'parties', s.parties, 'rows', s.rows,
      'version', s.version, 'updated_at', s.updated_at,
      'role', case when p.owner_id = auth.uid() then 'owner' else 'company' end,
      'token', case when p.owner_id = auth.uid() then s.token end,
      'members', (select count(*) from public.cprd_members m where m.sheet_id = s.id)
    ) as x
    from public.cprd_sheets s
    join public.projects p on p.id = s.project_id
    left join public.lots l on l.id = s.lot_id
    where (p_sheet is null or s.id = p_sheet)
      and p.deleted_at is null
      and (p.owner_id = auth.uid() or exists (select 1 from public.cprd_members m where m.sheet_id = s.id and m.user_id = auth.uid()))
  ) t
$$;
revoke all on function public.cprd_list(uuid) from public, anon;
grant execute on function public.cprd_list(uuid) to authenticated;

-- Aperçu d'une invitation, avant connexion : entreprise et projet seulement
create or replace function public.cprd_preview(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('company_name', s.company_name, 'project_name', p.name)
  from public.cprd_sheets s join public.projects p on p.id = s.project_id
  where s.token = p_token and p.deleted_at is null
$$;
grant execute on function public.cprd_preview(text) to anon, authenticated;

create or replace function public.cprd_join(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.cprd_sheets;
  v_owner uuid;
  v_project text;
  v_count integer;
begin
  if auth.uid() is null then raise exception 'cprd_auth'; end if;
  select s.* into v from public.cprd_sheets s where s.token = p_token;
  if not found then raise exception 'cprd_link'; end if;
  select p.owner_id, p.name into v_owner, v_project from public.projects p where p.id = v.project_id and p.deleted_at is null;
  if v_owner is null then raise exception 'cprd_link'; end if;
  if v_owner = auth.uid() then return v.id; end if;
  insert into public.cprd_members (sheet_id, user_id) values (v.id, auth.uid()) on conflict do nothing;
  get diagnostics v_count = row_count;
  if v_count > 0 then
    insert into public.notifications (user_id, kind, project_id, lot_id, data)
    values (v_owner, 'cprd_joined', v.project_id, v.lot_id,
            jsonb_build_object('sheet', v.id, 'company', v.company_name, 'project', v_project));
  end if;
  return v.id;
end;
$$;
revoke all on function public.cprd_join(text) from public, anon;
grant execute on function public.cprd_join(text) to authenticated;

-- Enregistrement des lignes (y compris les visas, que l'entreprise peut aussi reporter) :
-- refusé si quelqu'un a enregistré entre-temps
create or replace function public.cprd_save(p_sheet uuid, p_rows jsonb, p_version integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.cprd_sheets;
begin
  if auth.uid() is null then raise exception 'cprd_auth'; end if;
  select * into v from public.cprd_sheets where id = p_sheet for update;
  if not found then raise exception 'cprd_missing'; end if;
  if not public.cprd_can(p_sheet) then raise exception 'cprd_forbidden'; end if;
  if v.version <> p_version then raise exception 'cprd_conflict'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 or pg_column_size(p_rows) > 3000000 then
    raise exception 'cprd_too_big';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) r where jsonb_typeof(r) <> 'object') then
    raise exception 'cprd_rows';
  end if;
  update public.cprd_sheets set rows = p_rows, version = v.version + 1, updated_by = auth.uid() where id = p_sheet;
  return v.version + 1;
end;
$$;
revoke all on function public.cprd_save(uuid, jsonb, integer) from public, anon;
grant execute on function public.cprd_save(uuid, jsonb, integer) to authenticated;

-- Statut : l'entreprise propose (ou reprend) son calendrier, l'acheteur le valide
create or replace function public.cprd_set_status(p_sheet uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.cprd_sheets;
  v_owner_id uuid;
  v_project text;
  v_is_owner boolean;
begin
  if auth.uid() is null then raise exception 'cprd_auth'; end if;
  if p_status not in ('draft', 'proposed', 'validated') then raise exception 'cprd_status'; end if;
  select * into v from public.cprd_sheets where id = p_sheet for update;
  if not found then raise exception 'cprd_missing'; end if;
  select p.owner_id, p.name into v_owner_id, v_project from public.projects p where p.id = v.project_id;
  v_is_owner := v_owner_id = auth.uid();
  if not v_is_owner then
    if not exists (select 1 from public.cprd_members m where m.sheet_id = p_sheet and m.user_id = auth.uid()) then
      raise exception 'cprd_forbidden';
    end if;
    if p_status = 'validated' or v.status = 'validated' then raise exception 'cprd_forbidden'; end if;
    if public.cprd_readonly(p_sheet) then raise exception 'cprd_readonly'; end if;
  end if;
  if v.status = p_status then return; end if;
  update public.cprd_sheets set status = p_status, updated_by = auth.uid() where id = p_sheet;
  if p_status = 'proposed' and not v_is_owner then
    insert into public.notifications (user_id, kind, project_id, lot_id, data)
    values (v_owner_id, 'cprd_proposed', v.project_id, v.lot_id,
            jsonb_build_object('sheet', v.id, 'company', v.company_name, 'project', v_project));
  elsif p_status = 'validated' then
    insert into public.notifications (user_id, kind, project_id, lot_id, data)
    select m.user_id, 'cprd_validated', v.project_id, v.lot_id,
           jsonb_build_object('sheet', v.id, 'company', v.company_name, 'project', v_project)
    from public.cprd_members m where m.sheet_id = p_sheet;
  end if;
end;
$$;
revoke all on function public.cprd_set_status(uuid, text) from public, anon;
grant execute on function public.cprd_set_status(uuid, text) to authenticated;

-- Captures jointes aux remarques : <feuille>/<fichier>, lisibles et déposables par qui a accès à la feuille
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cprd-files', 'cprd-files', false, 10485760, array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'])
on conflict (id) do nothing;
-- PDF des indices (copie de consultation) : jusqu'à 50 Mo
update storage.buckets set file_size_limit = 52428800 where id = 'cprd-files' and coalesce(file_size_limit, 0) < 52428800;
drop policy if exists cprd_files_read on storage.objects;
create policy cprd_files_read on storage.objects for select to authenticated
  using (bucket_id = 'cprd-files' and public.cprd_can(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists cprd_files_insert on storage.objects;
create policy cprd_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cprd-files' and public.cprd_can(public.try_uuid((storage.foldername(name))[1])));

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('access_requested', 'access_approved', 'access_refused', 'lot_declined', 'lot_intent', 'sso_requested', 'offer_reminder', 'lot_published',
                  'question_asked', 'question_answered', 'question_published',
                  'inbox_imported', 'inbox_questions', 'inbox_sender', 'inbox_error',
                  'cprd_joined', 'cprd_proposed', 'cprd_validated'));

-- ─── CPRD du projet exemple ─────────────────────────────────────────────────
-- Les lignes du modèle portent des jours relatifs (0 = jour de la copie) : on les change en dates.
-- La date de modification (partie décimale = heure, à Paris) ne dépasse jamais l'instant de la copie.
create or replace function public.example_cprd_rows(p_rows jsonb, p_today date, p_now timestamptz)
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(
    (x.r - 'planned' - 'sent' - 'need' - 'visas' - 'mod') || jsonb_build_object(
      'planned', case when jsonb_typeof(x.r -> 'planned') = 'number' then to_jsonb((p_today + (x.r ->> 'planned')::int)::text) else 'null'::jsonb end,
      'sent', case when jsonb_typeof(x.r -> 'sent') = 'number' then to_jsonb((p_today + (x.r ->> 'sent')::int)::text) else 'null'::jsonb end,
      'need', case when jsonb_typeof(x.r -> 'need') = 'number' then to_jsonb((p_today + (x.r ->> 'need')::int)::text) else 'null'::jsonb end,
      'visas', coalesce((
        select jsonb_object_agg(e.key, jsonb_build_object(
          's', e.value ->> 's',
          'd', case when jsonb_typeof(e.value -> 'd') = 'number' then to_jsonb((p_today + (e.value ->> 'd')::int)::text) else 'null'::jsonb end))
        from jsonb_each(coalesce(x.r -> 'visas', '{}'::jsonb)) e), '{}'::jsonb),
      'mod', case when jsonb_typeof(x.r -> 'mod') = 'number' then to_jsonb(to_char(
        least(p_now, ((p_today + floor((x.r ->> 'mod')::numeric)::int)::timestamp
                      + ((x.r ->> 'mod')::numeric - floor((x.r ->> 'mod')::numeric)) * interval '1 day') at time zone 'Europe/Paris')
        at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) else 'null'::jsonb end
    ) order by x.ord), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) with ordinality as x(r, ord)
$$;

-- Ajoute les CPRD du modèle à un projet exemple (à son ouverture, ou après coup pour un exemple déjà ouvert).
-- Les remarques sont signées par le compte courant (déclencheur cprd_notes_author) : l'acheteur.
create or replace function public.example_add_cprd(p_project uuid, t jsonb, p_today date, p_now timestamptz)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c jsonb;
  v_sheet uuid;
  v_lot uuid;
begin
  for c in select * from jsonb_array_elements(coalesce(t -> 'cprd', '[]'::jsonb)) loop
    v_lot := null;
    select id into v_lot from public.lots where id = md5(p_project::text || ':lot:' || (c ->> 'lot'))::uuid and project_id = p_project;
    insert into public.cprd_sheets (project_id, lot_id, company_name, company_email, trigram, status, visa_weeks, ged_url, rows, created_at, updated_at)
    values (p_project, v_lot, c ->> 'company_name', coalesce(c ->> 'company_email', ''), coalesce(c ->> 'trigram', ''), c ->> 'status',
            (c ->> 'visa_weeks')::numeric, coalesce(c ->> 'ged_url', ''), public.example_cprd_rows(c -> 'rows', p_today, p_now),
            p_now + make_interval(days => (c ->> 'created')::int), p_now)
    returning id into v_sheet;
    if c ->> 'member' is not null and exists (select 1 from auth.users u where u.id = (c ->> 'member')::uuid) then
      insert into public.cprd_members (sheet_id, user_id, joined_at)
      values (v_sheet, (c ->> 'member')::uuid, p_now + make_interval(days => (c ->> 'joined')::int))
      on conflict do nothing;
    end if;
    insert into public.cprd_notes (sheet_id, row_id, party, body, created_at)
    select v_sheet, n ->> 'row', n ->> 'party', n ->> 'body', p_now + make_interval(days => (n ->> 'at')::int)
    from jsonb_array_elements(coalesce(c -> 'notes', '[]'::jsonb)) n;
  end loop;
end;
$$;
revoke all on function public.example_add_cprd(uuid, jsonb, date, timestamptz) from public, authenticated, anon;
revoke all on function public.example_cprd_rows(jsonb, date, timestamptz) from public, authenticated, anon;

-- ─── CPRD : équipe de l'entreprise générale, responsable, envois et relances ───────────────
-- (appliqué à la suite de schema.sql ; relançable)
-- Équipe CPRD d'un projet : le propriétaire (administrateur qu'on ne retire pas), des administrateurs
-- (tous les CPRD, l'équipe, les réglages) et des collaborateurs (les CPRD dont ils sont responsables).
-- Les droits de l'équipe s'arrêtent au module CPRD : ni DPGF, ni offres, ni budgets.
create table if not exists public.cprd_team (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  email text not null check (char_length(email) between 3 and 200),
  user_id uuid references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  is_owner boolean not null default false,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  invited_by uuid references auth.users (id) on delete set null,
  joined_at timestamptz,
  created_at timestamptz not null default now(),
  unique (project_id, email)
);
create unique index if not exists cprd_team_project_user_idx on public.cprd_team (project_id, user_id) where user_id is not null;
create index if not exists cprd_team_user_idx on public.cprd_team (user_id);

-- Responsables du CPRD d'une entreprise : l'interlocuteur (lead_id, nommé dans les e-mails à l'entreprise) et les
-- co-responsables (helpers, lignes de cprd_team du projet : mêmes droits et mêmes alertes) ; contacts de l'entreprise,
-- date de remise du CPRD, relance hebdomadaire, dernière action de l'entreprise (pour arrêter les relances sans effet)
alter table public.cprd_sheets add column if not exists lead_id uuid references public.cprd_team (id) on delete set null;
alter table public.cprd_sheets add column if not exists helpers uuid[] not null default '{}';
alter table public.cprd_sheets add column if not exists contacts text[] not null default '{}';
alter table public.cprd_sheets add column if not exists due_date date;
alter table public.cprd_sheets add column if not exists weekly boolean not null default true;
alter table public.cprd_sheets add column if not exists company_seen_at timestamptz;
alter table public.cprd_sheets drop constraint if exists cprd_sheets_contacts_check;
alter table public.cprd_sheets add constraint cprd_sheets_contacts_check check (cardinality(contacts) <= 10);
-- Contacts détaillés de l'entreprise : [{ email, first_name, last_name, phone, role, notify: all|key|none, access: edit|read, main }] ;
-- contacts (adresses qui reçoivent des e-mails, l'interlocuteur principal d'abord) et company_email en sont tirés
alter table public.cprd_sheets add column if not exists people jsonb not null default '[]'::jsonb;

-- Contact de l'entreprise en lecture seule : son compte (repéré par son e-mail) consulte et commente sans modifier
create or replace function public.cprd_readonly(p_sheet uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not public.cprd_is_owner(p_sheet) and exists (
    select 1 from public.cprd_sheets s cross join lateral jsonb_array_elements(s.people) p(x)
    where s.id = p_sheet and p.x ->> 'access' = 'read'
      and lower(p.x ->> 'email') = (select lower(u.email) from auth.users u where u.id = auth.uid()))
$$;
revoke all on function public.cprd_readonly(uuid) from public, anon;
grant execute on function public.cprd_readonly(uuid) to authenticated;
alter table public.cprd_sheets drop constraint if exists cprd_sheets_helpers_check;
alter table public.cprd_sheets add constraint cprd_sheets_helpers_check check (cardinality(helpers) <= 20);

create table if not exists public.cprd_settings (
  project_id uuid primary key references public.projects (id) on delete cascade,
  weekly boolean not null default true,
  paused_until date,
  updated_at timestamptz not null default now()
);
-- Codification du projet : listes de codes (types de document, lots, niveaux) communes à toutes les entreprises
alter table public.cprd_settings add column if not exists codes jsonb not null default '{}'::jsonb;

-- Lots du projet : une seule liste pour la Consultation et le CPRD (codes.lots de la codification).
-- Lot d'une entreprise du CPRD : une entrée de cette liste (lot_code), reliée au lot de consultation du même numéro (lot_id).
alter table public.cprd_sheets add column if not exists lot_code text not null default '';

-- Clé d'un lot pour rapprocher les écritures : « Lot 04 », « L04 », « LOT4 », « 04 » → « 4 » ; « VRD » → « VRD »
create or replace function public.lot_key(p_code text)
returns text
language sql
immutable
set search_path = public
as $$
  select regexp_replace(regexp_replace(upper(regexp_replace(regexp_replace(coalesce(p_code, ''), '^\s*lot\M\s*(n°|no\M|n\.)?\s*', '', 'i'), '\s+', '', 'g')),
                                       '^(LOT|L)(N°|NO|N\.?)?(?=[0-9])', ''), '^0+(?=[0-9])', '')
$$;

-- Un lot de consultation créé ou renuméroté entre dans la liste des lots du projet s'il n'y est pas déjà
-- (écrit comme les autres : L24 si la liste dit L04 ; un nom sans numéro n'y entre pas). Les entreprises du CPRD
-- de ce lot se relient à la consultation, et celles reliées à la consultation suivent son nouveau numéro.
-- Une erreur ici ne bloque jamais l'enregistrement du lot.
create or replace function public.lots_project_list()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_list jsonb;
  v_key text := public.lot_key(new.code);
  v_num text[];
  v_prefix text;
  v_width integer;
  v_entry text;
begin
  if v_key = '' then return new; end if;
  if tg_op = 'UPDATE' and public.lot_key(old.code) = v_key then return new; end if;
  select coalesce(codes -> 'lots', '[]'::jsonb) into v_list from public.cprd_settings where project_id = new.project_id for update;
  v_list := coalesce(v_list, '[]'::jsonb);
  if jsonb_typeof(v_list) <> 'array' then return new; end if;
  select c ->> 'code' into v_entry from jsonb_array_elements(v_list) c where public.lot_key(c ->> 'code') = v_key limit 1;
  if v_entry is null then
    if (v_key !~ '[0-9]' and v_key !~ '^[A-Z]{1,4}$') or jsonb_array_length(v_list) >= 200 then return new; end if;
    v_num := regexp_match(v_key, '^([0-9]+)(.*)$');
    if v_num is null then
      v_entry := left(v_key, 12);
    else
      select t.m[1], length(t.m[2]) into v_prefix, v_width
      from (select regexp_match(c ->> 'code', '^([A-Z]*)([0-9]+)') as m from jsonb_array_elements(v_list) c) t
      where t.m is not null
      group by t.m[1], length(t.m[2])
      order by count(*) desc
      limit 1;
      v_entry := left(coalesce(v_prefix, 'LOT') || lpad(v_num[1], greatest(coalesce(v_width, 2), length(v_num[1])), '0') || v_num[2], 12);
    end if;
    insert into public.cprd_settings (project_id, codes, updated_at)
    values (new.project_id, jsonb_build_object('lots', jsonb_build_array(jsonb_build_object('code', v_entry, 'label', left(trim(new.name), 80)))), now())
    on conflict (project_id) do update
      set codes = jsonb_set(coalesce(public.cprd_settings.codes, '{}'::jsonb), '{lots}',
                            coalesce(public.cprd_settings.codes -> 'lots', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('code', v_entry, 'label', left(trim(new.name), 80)))),
          updated_at = now();
  end if;
  update public.cprd_sheets set lot_id = new.id
  where project_id = new.project_id and lot_id is null and lot_code <> '' and public.lot_key(lot_code) = v_key;
  if tg_op = 'UPDATE' then
    update public.cprd_sheets set lot_code = v_entry where lot_id = new.id and lot_code <> '' and lot_code <> v_entry;
  end if;
  return new;
exception when others then
  raise warning 'lots_project_list: %', sqlerrm;
  return new;
end;
$$;
revoke all on function public.lots_project_list() from public, anon, authenticated;
drop trigger if exists lots_project_list on public.lots;
create trigger lots_project_list after insert or update of code on public.lots
  for each row execute function public.lots_project_list();

-- E-mails du CPRD : file d'envoi et journal à la fois (en attente → envoyé, sauté ou en échec)
create table if not exists public.cprd_mails (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  sheet_id uuid references public.cprd_sheets (id) on delete cascade,
  kind text not null check (kind in ('invite', 'point', 'weekly', 'validated', 'rework', 'refused', 'team', 'assigned', 'to_validate', 'joined')),
  -- Destinataire d'équipe ; pour l'entreprise, contacts et comptes calculés au moment de l'envoi
  to_member uuid references public.cprd_team (id) on delete cascade,
  message text not null default '' check (char_length(message) <= 2000),
  data jsonb not null default '{}'::jsonb,
  sent_by uuid references auth.users (id) on delete set null,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'skipped', 'failed')),
  send_after timestamptz not null default now(),
  attempts integer not null default 0,
  to_emails text[] not null default '{}',
  error text,
  created_at timestamptz not null default now(),
  emailed_at timestamptz
);
create index if not exists cprd_mails_sheet_idx on public.cprd_mails (sheet_id, created_at desc);
create index if not exists cprd_mails_queue_idx on public.cprd_mails (send_after) where status = 'queued';

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('access_requested', 'access_approved', 'access_refused', 'lot_declined', 'lot_intent', 'sso_requested', 'offer_reminder', 'lot_published',
                  'question_asked', 'question_answered', 'question_published',
                  'inbox_imported', 'inbox_questions', 'inbox_sender', 'inbox_error',
                  'cprd_joined', 'cprd_proposed', 'cprd_validated',
                  'cprd_team', 'cprd_assigned', 'cprd_rework', 'cprd_refused', 'cprd_diffused', 'cprd_call', 'cprd_remark'));

-- ─── Rôles ───────────────────────────────────────────────────────────────────
-- Rôle CPRD du compte courant sur un projet : 'admin', 'member' ou null
create or replace function public.cprd_role(p_project uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (select 1 from public.projects p where p.id = p_project and p.owner_id = auth.uid() and p.deleted_at is null) then 'admin'
    else (select t.role from public.cprd_team t join public.projects p on p.id = t.project_id
          where t.project_id = p_project and t.user_id = auth.uid() and p.deleted_at is null)
  end
$$;
revoke all on function public.cprd_role(uuid) from public, anon;
grant execute on function public.cprd_role(uuid) to authenticated;

-- Côté entreprise générale sur une feuille : administrateur du projet, ou collaborateur qui en est responsable
-- (interlocuteur ou co-responsable).
-- (Nom historique : il désignait le seul propriétaire ; les politiques, le stockage et cprd_can s'appuient dessus.)
create or replace function public.cprd_is_owner(p_sheet uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.cprd_sheets s
    where s.id = p_sheet
      and (public.cprd_role(s.project_id) = 'admin'
           or (public.cprd_role(s.project_id) = 'member'
               and exists (select 1 from public.cprd_team t
                           where (t.id = s.lead_id or t.id = any(s.helpers)) and t.user_id = auth.uid())))
  )
$$;

-- Même règle à partir des colonnes de la feuille (politiques : la ligne qu'on insère n'est pas encore relisible)
drop policy if exists cprd_sheets_select on public.cprd_sheets;
drop policy if exists cprd_sheets_update on public.cprd_sheets;
drop function if exists public.cprd_staff_row(uuid, uuid);
create or replace function public.cprd_staff_row(p_project uuid, p_lead uuid, p_helpers uuid[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.cprd_role(p_project) = 'admin'
      or (public.cprd_role(p_project) = 'member'
          and exists (select 1 from public.cprd_team t
                      where (t.id = p_lead or t.id = any(coalesce(p_helpers, '{}'))) and t.user_id = auth.uid()))
$$;
revoke all on function public.cprd_staff_row(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.cprd_staff_row(uuid, uuid, uuid[]) to authenticated;

-- Ligne d'équipe du propriétaire : créée à la demande (administrateur qu'on ne retire pas)
create or replace function public.cprd_team_owner(p_project uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_owner uuid;
  v_email text;
begin
  select id into v_id from public.cprd_team where project_id = p_project and is_owner;
  if v_id is not null then return v_id; end if;
  select owner_id into v_owner from public.projects where id = p_project;
  if v_owner is null then return null; end if;
  select lower(coalesce(email, '')) into v_email from auth.users where id = v_owner;
  if coalesce(v_email, '') = '' then v_email := v_owner::text || '@compte'; end if;
  insert into public.cprd_team (project_id, email, user_id, role, is_owner, joined_at)
  values (p_project, v_email, v_owner, 'admin', true, now())
  on conflict (project_id, email) do update set user_id = excluded.user_id, role = 'admin', is_owner = true, joined_at = coalesce(public.cprd_team.joined_at, now())
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.cprd_team_owner(uuid) from public, anon, authenticated;

-- Comptes de l'entreprise générale à prévenir pour une feuille : ses responsables (interlocuteur et co-responsables)
-- qui ont un compte, sinon les administrateurs
create or replace function public.cprd_eg_members(p_sheet uuid)
returns setof public.cprd_team
language sql
stable
security definer
set search_path = public
as $$
  with s as (select project_id, lead_id, helpers from public.cprd_sheets where id = p_sheet),
  staff as (select t.* from public.cprd_team t, s where (t.id = s.lead_id or t.id = any(s.helpers)) and t.user_id is not null)
  select * from staff
  union all
  select t.* from public.cprd_team t, s
  where not exists (select 1 from staff) and t.project_id = s.project_id and t.role = 'admin' and t.user_id is not null
$$;
revoke all on function public.cprd_eg_members(uuid) from public, anon, authenticated;

-- Alerte de cloche regroupée : une alerte non lue de moins de 20 minutes, même type et même feuille, est complétée
create or replace function public.cprd_notify(p_user uuid, p_kind text, p_project uuid, p_lot uuid, p_data jsonb, p_refs text[] default '{}')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_user is null then return; end if;
  if p_data ? 'sheet' then
    select id into v_id from public.notifications
    where user_id = p_user and kind = p_kind and read_at is null and data ->> 'sheet' = p_data ->> 'sheet' and created_at > now() - interval '20 minutes'
    order by created_at desc limit 1;
  end if;
  if v_id is not null then
    update public.notifications
    set data = data || jsonb_build_object('refs', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb)
                                                   from (select jsonb_array_elements_text(coalesce(data -> 'refs', '[]'::jsonb)) x
                                                         union select unnest(p_refs)) u)),
        created_at = now()
    where id = v_id;
  else
    insert into public.notifications (user_id, kind, project_id, lot_id, data)
    values (p_user, p_kind, p_project, p_lot, p_data || case when cardinality(p_refs) > 0 then jsonb_build_object('refs', to_jsonb(p_refs)) else '{}'::jsonb end);
  end if;
end;
$$;
revoke all on function public.cprd_notify(uuid, text, uuid, uuid, jsonb, text[]) from public, anon, authenticated;

-- ─── File d'envoi ─────────────────────────────────────────────────────────────
-- Met un e-mail en file ; « regroupé » : complète un e-mail du même type encore en attente (même feuille ou même destinataire)
create or replace function public.cprd_mail_queue(p_project uuid, p_sheet uuid, p_kind text, p_member uuid, p_message text, p_data jsonb,
                                                  p_after timestamptz default now(), p_merge boolean default false)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if exists (select 1 from public.projects where id = p_project and is_example) then return null; end if;
  if p_merge then
    select id into v_id from public.cprd_mails
    where status = 'queued' and kind = p_kind and project_id = p_project
      and sheet_id is not distinct from p_sheet and to_member is not distinct from p_member
    order by created_at desc limit 1;
  end if;
  if v_id is not null then
    update public.cprd_mails
    set data = data || jsonb_build_object(
          'refs', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from (
                     select jsonb_array_elements_text(coalesce(data -> 'refs', '[]'::jsonb)) x
                     union select jsonb_array_elements_text(coalesce(p_data -> 'refs', '[]'::jsonb))) u),
          'sheets', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from (
                     select jsonb_array_elements_text(coalesce(data -> 'sheets', '[]'::jsonb)) x
                     union select jsonb_array_elements_text(coalesce(p_data -> 'sheets', '[]'::jsonb))) u))
    where id = v_id;
    return v_id;
  end if;
  insert into public.cprd_mails (project_id, sheet_id, kind, to_member, message, data, sent_by, send_after)
  values (p_project, p_sheet, p_kind, p_member, coalesce(p_message, ''), coalesce(p_data, '{}'::jsonb), auth.uid(), p_after)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.cprd_mail_queue(uuid, uuid, text, uuid, text, jsonb, timestamptz, boolean) from public, anon, authenticated;

-- Un e-mail prêt part tout de suite vers la fonction d'envoi (qui le relit et le verrouille)
create or replace function public.cprd_mail_kick()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'queued' and new.send_after <= now() and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform net.http_post(
      url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/notify-email',
      body := jsonb_build_object('cprd_mail', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
  return new;
exception when others then
  return new;
end;
$$;
drop trigger if exists cprd_mails_kick on public.cprd_mails;
create trigger cprd_mails_kick after insert on public.cprd_mails for each row execute function public.cprd_mail_kick();

-- Chaque minute : les e-mails différés arrivés à échéance (10 à la fois), et ceux restés bloqués en cours d'envoi
create or replace function public.cprd_mail_flush()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  rec record;
  n integer := 0;
begin
  update public.cprd_mails set status = 'queued' where status = 'sending' and emailed_at is null and send_after < now() - interval '10 minutes';
  update public.cprd_mails set status = 'failed', error = coalesce(error, 'trop de tentatives')
  where status = 'queued' and (attempts >= 5 or created_at < now() - interval '1 day');
  if not exists (select 1 from pg_extension where extname = 'pg_net') then return 0; end if;
  for rec in select id from public.cprd_mails where status = 'queued' and send_after <= now() order by send_after limit 10 loop
    perform net.http_post(
      url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/notify-email',
      body := jsonb_build_object('cprd_mail', rec.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.cprd_mail_flush() from public, anon, authenticated;

-- Prochain 17 h (Paris) : l'avis « entreprises qui ont ouvert leur lien » part une fois par jour
create or replace function public.cprd_next_17h()
returns timestamptz
language sql
stable
as $$
  select case when t > now() then t else t + interval '1 day' end
  from (select (date_trunc('day', now() at time zone 'Europe/Paris') + interval '17 hours') at time zone 'Europe/Paris' as t) x
$$;

-- ─── Garde-fous de la feuille ─────────────────────────────────────────────────
-- Contacts nettoyés (e-mails valides, sans doublon), le premier recopié dans company_email ; responsable par défaut :
-- celui qui ajoute l'entreprise ; seul un administrateur change les responsables (interlocuteur et co-responsables),
-- et ceux qui arrivent sont prévenus.
create or replace function public.cprd_sheets_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := public.cprd_role(new.project_id);
  v_me uuid;
  v_lead public.cprd_team;
  v_project text;
  v_before uuid[] := '{}';
begin
  if tg_op = 'INSERT' and coalesce(cardinality(new.contacts), 0) = 0 and coalesce(new.company_email, '') <> '' then
    new.contacts := array[new.company_email];
  end if;
  if tg_op = 'UPDATE' and new.contacts is not distinct from old.contacts and new.company_email is distinct from old.company_email then
    new.contacts := case when coalesce(new.company_email, '') = '' then '{}' else array[new.company_email] || coalesce(new.contacts[2:], '{}') end;
  end if;
  new.contacts := coalesce((
    select array_agg(e order by min_ord) from (
      select lower(trim(x)) as e, min(o) as min_ord from unnest(coalesce(new.contacts, '{}')) with ordinality u(x, o)
      where lower(trim(x)) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(trim(x)) <= 200
      group by lower(trim(x))
    ) c), '{}');
  if cardinality(new.contacts) > 10 then raise exception 'cprd_contacts'; end if;
  -- Contacts détaillés : un client qui n'envoie que des adresses (ancienne version) les reconstruit, en gardant les fiches connues
  if jsonb_typeof(new.people) is distinct from 'array' then new.people := '[]'::jsonb; end if;
  if (tg_op = 'INSERT' and jsonb_array_length(new.people) = 0)
     or (tg_op = 'UPDATE' and new.people is not distinct from old.people
         and (new.contacts is distinct from old.contacts or (jsonb_array_length(new.people) = 0 and cardinality(new.contacts) > 0))) then
    new.people := coalesce((
      select jsonb_agg(coalesce((select p from jsonb_array_elements(case when tg_op = 'UPDATE' then old.people else '[]'::jsonb end) p
                                 where lower(p ->> 'email') = c limit 1), jsonb_build_object('email', c)) order by o)
      from unnest(new.contacts) with ordinality u(c, o)), '[]'::jsonb);
  end if;
  new.people := coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'email', d.email,
             'first_name', nullif(left(trim(regexp_replace(coalesce(d.x ->> 'first_name', ''), '\s+', ' ', 'g')), 60), ''),
             'last_name', nullif(left(trim(regexp_replace(coalesce(d.x ->> 'last_name', ''), '\s+', ' ', 'g')), 60), ''),
             'phone', nullif(left(trim(regexp_replace(coalesce(d.x ->> 'phone', ''), '[^0-9+ .()-]', '', 'g')), 30), ''),
             'role', nullif(left(trim(regexp_replace(coalesce(d.x ->> 'role', ''), '\s+', ' ', 'g')), 60), ''),
             'notify', case when d.x ->> 'notify' in ('key', 'none') then d.x ->> 'notify' else 'all' end,
             'access', case when d.x ->> 'access' = 'read' then 'read' else 'edit' end,
             'main', case when d.x -> 'main' = 'true'::jsonb then true end)) order by d.o)
    from (select distinct on (lower(trim(x ->> 'email'))) lower(trim(x ->> 'email')) as email, x, o
          from jsonb_array_elements(new.people) with ordinality p(x, o)
          where jsonb_typeof(x) = 'object' and lower(trim(coalesce(x ->> 'email', ''))) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
            and char_length(trim(x ->> 'email')) <= 200
          order by lower(trim(x ->> 'email')), o) d), '[]'::jsonb);
  if jsonb_array_length(new.people) > 10 then raise exception 'cprd_contacts'; end if;
  -- Adresses qui reçoivent des e-mails (l'interlocuteur principal d'abord) et adresse principale de l'entreprise
  new.contacts := coalesce((select array_agg(p ->> 'email' order by (p -> 'main') is not null desc, o)
                            from jsonb_array_elements(new.people) with ordinality q(p, o) where p ->> 'notify' <> 'none'), '{}');
  new.company_email := coalesce((select p ->> 'email' from jsonb_array_elements(new.people) with ordinality q(p, o)
                                 order by (p -> 'main') is not null desc, o limit 1), '');
  -- Lot choisi dans la liste des lots du projet : code court en capitales
  new.lot_code := left(upper(regexp_replace(coalesce(new.lot_code, ''), '\s+', '', 'g')), 12);

  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      if v_role is null then raise exception 'cprd_forbidden'; end if;
      select id into v_me from public.cprd_team where project_id = new.project_id and user_id = auth.uid();
      if v_me is null then v_me := public.cprd_team_owner(new.project_id); end if;
      if v_role = 'member' or new.lead_id is null then new.lead_id := v_me; end if;
      if v_role = 'member' then new.helpers := '{}'; end if;
      if new.due_date is null then new.due_date := (now() at time zone 'Europe/Paris')::date + 14; end if;
    elsif new.lead_id is distinct from old.lead_id or new.helpers is distinct from old.helpers then
      if v_role is distinct from 'admin' then raise exception 'cprd_forbidden'; end if;
    end if;
  end if;

  -- Co-responsables : sans doublon ni l'interlocuteur, tous de l'équipe du projet
  new.helpers := coalesce((select array_agg(h order by o) from (
      select h, min(o) as o from unnest(coalesce(new.helpers, '{}')) with ordinality u(h, o)
      where h is not null and h is distinct from new.lead_id group by h) x), '{}');
  if cardinality(new.helpers) > 20 then raise exception 'cprd_helpers'; end if;
  if exists (select 1 from unnest(new.helpers) h
             where not exists (select 1 from public.cprd_team t where t.id = h and t.project_id = new.project_id)) then
    raise exception 'cprd_lead';
  end if;
  if new.lead_id is not null and not exists (select 1 from public.cprd_team t where t.id = new.lead_id and t.project_id = new.project_id) then
    raise exception 'cprd_lead';
  end if;
  if auth.uid() is null then return new; end if; -- base de données (exemples, maintenance)

  -- Prévenir ceux qui arrivent sur l'entreprise (pas celui qui fait le changement, ni qui y était déjà)
  if tg_op = 'UPDATE' then v_before := array_remove(array_append(old.helpers, old.lead_id), null); end if;
  select name into v_project from public.projects where id = new.project_id;
  for v_lead in
    select t.* from public.cprd_team t
    where (t.id = new.lead_id or t.id = any(new.helpers))
      and t.user_id is distinct from auth.uid()
      and not (t.id = any(v_before))
  loop
    perform public.cprd_notify(v_lead.user_id, 'cprd_assigned', new.project_id, new.lot_id,
      jsonb_build_object('sheet', new.id, 'company', new.company_name, 'project', v_project));
    perform public.cprd_mail_queue(new.project_id, null, 'assigned', v_lead.id, '', jsonb_build_object('sheets', jsonb_build_array(new.id)),
      now() + interval '2 minutes', true);
  end loop;
  return new;
end;
$$;
revoke all on function public.cprd_sheets_guard() from public, anon, authenticated;
drop trigger if exists cprd_sheets_guard on public.cprd_sheets;
create trigger cprd_sheets_guard before insert or update on public.cprd_sheets
  for each row execute function public.cprd_sheets_guard();

grant insert (project_id, lot_id, lot_code, company_name, company_email, trigram, visa_weeks, ged_url, parties, rows, lead_id, helpers, contacts, people, due_date, weekly) on public.cprd_sheets to authenticated;
grant update (lot_id, lot_code, company_name, company_email, trigram, visa_weeks, ged_url, parties, lead_id, helpers, contacts, people, due_date, weekly) on public.cprd_sheets to authenticated;

drop policy if exists cprd_sheets_select on public.cprd_sheets;
create policy cprd_sheets_select on public.cprd_sheets for select to authenticated
  using (public.cprd_staff_row(project_id, lead_id, helpers) or exists (select 1 from public.cprd_members m where m.sheet_id = id and m.user_id = auth.uid()));
drop policy if exists cprd_sheets_insert on public.cprd_sheets;
create policy cprd_sheets_insert on public.cprd_sheets for insert to authenticated with check (public.cprd_role(project_id) is not null);
drop policy if exists cprd_sheets_update on public.cprd_sheets;
create policy cprd_sheets_update on public.cprd_sheets for update to authenticated
  using (public.cprd_staff_row(project_id, lead_id, helpers)) with check (public.cprd_role(project_id) is not null);
drop policy if exists cprd_sheets_delete on public.cprd_sheets;
create policy cprd_sheets_delete on public.cprd_sheets for delete to authenticated using (public.cprd_role(project_id) = 'admin');

alter table public.cprd_team enable row level security;
alter table public.cprd_settings enable row level security;
alter table public.cprd_mails enable row level security;
revoke all on public.cprd_team, public.cprd_settings, public.cprd_mails from anon, authenticated;
grant select on public.cprd_settings to authenticated;
drop policy if exists cprd_settings_select on public.cprd_settings;
create policy cprd_settings_select on public.cprd_settings for select to authenticated using (public.cprd_role(project_id) is not null);

-- ─── Lecture ─────────────────────────────────────────────────────────────────
create or replace function public.cprd_list(p_sheet uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(x order by x->>'project_name', x->>'company_name'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', s.id, 'project_id', s.project_id, 'project_name', p.name,
      'lot_id', s.lot_id,
      'lot_code', s.lot_code,
      -- Lot choisi dans la liste du projet : « L04 – Gros œuvre » ; sinon le lot de consultation (« Lot 05 – Menuiseries »)
      'lot_name', case when s.lot_code <> '' then concat_ws(' – ', s.lot_code, nullif(coalesce(
                    (select c ->> 'label' from public.cprd_settings st cross join lateral jsonb_array_elements(coalesce(st.codes -> 'lots', '[]'::jsonb)) c
                     where st.project_id = s.project_id and c ->> 'code' = s.lot_code limit 1), l.name, ''), ''))
                  else nullif(trim(case when coalesce(l.name, '') = '' or position(lower(l.name) in lower(coalesce(l.code, ''))) > 0 then l.code
                                   when coalesce(l.code, '') = '' then l.name else l.code || ' – ' || l.name end), '') end,
      'company_name', s.company_name, 'company_email', s.company_email, 'trigram', s.trigram,
      'status', s.status, 'visa_weeks', s.visa_weeks, 'ged_url', s.ged_url, 'parties', s.parties, 'rows', s.rows,
      'version', s.version, 'updated_at', s.updated_at, 'created_at', s.created_at,
      'role', case when eg then 'owner' else 'company' end,
      'access', case when not eg then 'company' else public.cprd_role(s.project_id) end,
      'token', case when eg then s.token end,
      'members', (select count(*) from public.cprd_members m where m.sheet_id = s.id),
      'due_date', s.due_date,
      'contacts', case when eg then to_jsonb(s.contacts) else '[]'::jsonb end,
      'people', case when eg then s.people end,
      -- Comptes entrés dans le CPRD de l'entreprise (leurs e-mails), pour l'équipe
      'joined', case when eg then (select coalesce(jsonb_agg(lower(u.email)), '[]'::jsonb) from public.cprd_members m join auth.users u on u.id = m.user_id where m.sheet_id = s.id) end,
      'readonly', case when eg then false else public.cprd_readonly(s.id) end,
      'weekly', s.weekly,
      'company_seen_at', case when eg then s.company_seen_at end,
      'lead', (select jsonb_build_object('id', t.id, 'email', t.email, 'user_id', t.user_id,
                 'name', coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), t.email),
                 'phone', case when eg or t.user_id is not null then coalesce(pr.phone, '') end)
               from public.cprd_team t left join public.profiles pr on pr.id = t.user_id where t.id = s.lead_id),
      'helpers', case when eg then (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'email', t.email, 'user_id', t.user_id,
                   'name', coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), t.email)) order by array_position(s.helpers, t.id)), '[]'::jsonb)
                 from public.cprd_team t left join public.profiles pr on pr.id = t.user_id where t.id = any(s.helpers)) else '[]'::jsonb end,
      'last_mail', case when eg then (select jsonb_build_object('at', coalesce(m.emailed_at, m.created_at), 'kind', m.kind, 'status', m.status,
                   'by', coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), case when m.sent_by is null then 'auto' end, ''))
                 from public.cprd_mails m left join public.profiles pr on pr.id = m.sent_by
                 where m.sheet_id = s.id and m.kind in ('invite', 'point', 'weekly', 'validated', 'rework') and m.status in ('queued', 'sending', 'sent')
                 order by m.created_at desc limit 1) end,
      -- Motif du dernier renvoi « à reprendre », tant que le CPRD est en préparation
      'rework', case when s.status = 'draft' then (select jsonb_build_object('message', m.message, 'at', m.created_at,
                   'by', coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), ''))
                 from public.cprd_mails m left join public.profiles pr on pr.id = m.sent_by
                 where m.sheet_id = s.id and m.kind = 'rework' order by m.created_at desc limit 1) end,
      'nudges', case when eg then (select count(*) from public.cprd_mails m where m.sheet_id = s.id and m.kind = 'weekly'
                 and m.status = 'sent' and m.created_at > coalesce(s.company_seen_at, s.created_at)) end,
      -- Codification du projet, la même pour l'équipe et pour l'entreprise
      'codes', coalesce((select st.codes from public.cprd_settings st where st.project_id = s.project_id), '{}'::jsonb)
    ) as x
    from public.cprd_sheets s
    join public.projects p on p.id = s.project_id
    left join public.lots l on l.id = s.lot_id
    cross join lateral (select public.cprd_is_owner(s.id) as eg) a
    where (p_sheet is null or s.id = p_sheet)
      and p.deleted_at is null
      and (a.eg or exists (select 1 from public.cprd_members m where m.sheet_id = s.id and m.user_id = auth.uid()))
  ) t
$$;
revoke all on function public.cprd_list(uuid) from public, anon;
grant execute on function public.cprd_list(uuid) to authenticated;

-- Projets où l'on fait partie de l'équipe CPRD (avec son rôle) : accueil du CPRD
create or replace function public.cprd_projects()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'is_example', p.is_example, 'role', public.cprd_role(p.id),
           'owner', p.owner_id = auth.uid(), 'weekly', coalesce(st.weekly, true), 'paused_until', st.paused_until,
           'codes', coalesce(st.codes, '{}'::jsonb)) order by p.name), '[]'::jsonb)
  from public.projects p
  left join public.cprd_settings st on st.project_id = p.id
  where p.deleted_at is null
    and ((p.owner_id = auth.uid() and (exists (select 1 from public.cprd_sheets s where s.project_id = p.id)
                                        or exists (select 1 from public.cprd_team t where t.project_id = p.id)))
         or exists (select 1 from public.cprd_team t where t.project_id = p.id and t.user_id = auth.uid()))
$$;
revoke all on function public.cprd_projects() from public, anon;
grant execute on function public.cprd_projects() to authenticated;

-- Équipe d'un projet : visible de toute l'équipe (noms des responsables), modifiable par les administrateurs
create or replace function public.cprd_team_list(p_project uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.cprd_role(p_project) is null then raise exception 'cprd_forbidden'; end if;
  perform public.cprd_team_owner(p_project);
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'email', t.email, 'user_id', t.user_id, 'role', t.role, 'is_owner', t.is_owner,
      'name', coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), ''),
      'phone', coalesce(pr.phone, ''),
      'joined_at', t.joined_at, 'created_at', t.created_at,
      'sheets', (select count(*) from public.cprd_sheets s where s.lead_id = t.id or t.id = any(s.helpers)),
      'token', case when public.cprd_role(p_project) = 'admin' and t.user_id is null then t.token end
    ) order by t.is_owner desc, t.role, t.created_at), '[]'::jsonb)
    from public.cprd_team t left join public.profiles pr on pr.id = t.user_id
    where t.project_id = p_project);
end;
$$;
revoke all on function public.cprd_team_list(uuid) from public, anon;
grant execute on function public.cprd_team_list(uuid) to authenticated;

-- ─── Équipe : inviter, rôle, retirer, rejoindre ───────────────────────────────
create or replace function public.cprd_team_invite(p_project uuid, p_email text, p_role text default 'member')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_id uuid;
  v_user uuid;
  v_project text;
begin
  if public.cprd_role(p_project) is distinct from 'admin' then raise exception 'cprd_forbidden'; end if;
  if p_role not in ('admin', 'member') then raise exception 'cprd_role'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 200 then raise exception 'cprd_email'; end if;
  if (select count(*) from public.cprd_team where invited_by = auth.uid() and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'cprd_limit';
  end if;
  perform public.cprd_team_owner(p_project);
  if exists (select 1 from public.cprd_team where project_id = p_project and email = v_email and is_owner) then raise exception 'cprd_self'; end if;
  select id into v_user from auth.users where lower(email) = v_email and email_confirmed_at is not null limit 1;
  insert into public.cprd_team (project_id, email, user_id, role, invited_by, joined_at)
  values (p_project, v_email, v_user, p_role, auth.uid(), case when v_user is not null then now() end)
  on conflict (project_id, email) do update set role = excluded.role, invited_by = excluded.invited_by
  returning id into v_id;
  select name into v_project from public.projects where id = p_project;
  if exists (select 1 from public.cprd_mails where to_member = v_id and kind = 'team' and created_at > now() - interval '10 minutes') then
    raise exception 'cprd_recent';
  end if;
  if v_user is not null then
    perform public.cprd_notify(v_user, 'cprd_team', p_project, null, jsonb_build_object('project', v_project, 'role', p_role));
  end if;
  perform public.cprd_mail_queue(p_project, null, 'team', v_id, '', jsonb_build_object('role', p_role));
  return v_id;
end;
$$;
revoke all on function public.cprd_team_invite(uuid, text, text) from public, anon;
grant execute on function public.cprd_team_invite(uuid, text, text) to authenticated;

create or replace function public.cprd_team_set_role(p_member uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.cprd_team;
begin
  select * into t from public.cprd_team where id = p_member;
  if not found or public.cprd_role(t.project_id) is distinct from 'admin' then raise exception 'cprd_forbidden'; end if;
  if t.is_owner then raise exception 'cprd_owner'; end if;
  if p_role not in ('admin', 'member') then raise exception 'cprd_role'; end if;
  update public.cprd_team set role = p_role where id = p_member;
end;
$$;
revoke all on function public.cprd_team_set_role(uuid, text) from public, anon;
grant execute on function public.cprd_team_set_role(uuid, text) to authenticated;

-- Retirer un collègue : là où il est l'interlocuteur, le premier co-responsable prend sa place ; s'il était seul
-- responsable, l'entreprise passe au membre choisi (ou reste sans responsable) ; il quitte celles où il est co-responsable
create or replace function public.cprd_team_remove(p_member uuid, p_transfer uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.cprd_team;
begin
  select * into t from public.cprd_team where id = p_member;
  if not found or public.cprd_role(t.project_id) is distinct from 'admin' then raise exception 'cprd_forbidden'; end if;
  if t.is_owner then raise exception 'cprd_owner'; end if;
  if p_transfer is not null and not exists (select 1 from public.cprd_team where id = p_transfer and project_id = t.project_id and id <> p_member) then
    raise exception 'cprd_lead';
  end if;
  update public.cprd_sheets set lead_id = coalesce((array_remove(helpers, p_member))[1], p_transfer), helpers = array_remove(helpers, p_member)
  where lead_id = p_member;
  update public.cprd_sheets set helpers = array_remove(helpers, p_member) where p_member = any(helpers);
  delete from public.cprd_team where id = p_member;
end;
$$;
revoke all on function public.cprd_team_remove(uuid, uuid) from public, anon;
grant execute on function public.cprd_team_remove(uuid, uuid) to authenticated;

-- Lien d'invitation d'équipe : réservé au compte qui porte l'adresse invitée
create or replace function public.cprd_team_join(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.cprd_team;
  v_email text;
begin
  if auth.uid() is null then raise exception 'cprd_auth'; end if;
  select * into t from public.cprd_team where token = p_token;
  if not found or not exists (select 1 from public.projects where id = t.project_id and deleted_at is null) then raise exception 'cprd_link'; end if;
  if t.user_id = auth.uid() then return t.project_id; end if;
  if t.user_id is not null then raise exception 'cprd_link'; end if;
  select lower(email) into v_email from auth.users where id = auth.uid();
  if v_email is distinct from t.email then raise exception 'cprd_team_email:%', t.email; end if;
  if exists (select 1 from public.cprd_team where project_id = t.project_id and user_id = auth.uid()) then return t.project_id; end if;
  update public.cprd_team set user_id = auth.uid(), joined_at = now() where id = t.id;
  return t.project_id;
end;
$$;
revoke all on function public.cprd_team_join(text) from public, anon;
grant execute on function public.cprd_team_join(text) to authenticated;

-- Invitations d'équipe à l'adresse du compte (créé après l'invitation) : rattachées à l'ouverture du CPRD
create or replace function public.cprd_team_claim()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  n integer;
begin
  if auth.uid() is null then return 0; end if;
  select lower(email) into v_email from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if v_email is null then return 0; end if;
  update public.cprd_team t set user_id = auth.uid(), joined_at = now()
  where t.email = v_email and t.user_id is null
    and not exists (select 1 from public.cprd_team o where o.project_id = t.project_id and o.user_id = auth.uid());
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.cprd_team_claim() from public, anon;
grant execute on function public.cprd_team_claim() to authenticated;

-- Aperçu d'une invitation d'équipe avant connexion
create or replace function public.cprd_team_preview(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('project_name', p.name, 'email', t.email, 'role', t.role, 'taken', t.user_id is not null)
  from public.cprd_team t join public.projects p on p.id = t.project_id
  where t.token = p_token and p.deleted_at is null
$$;
grant execute on function public.cprd_team_preview(text) to anon, authenticated;

-- Réglages des relances d'un projet (administrateurs)
create or replace function public.cprd_settings_set(p_project uuid, p_weekly boolean, p_paused_until date)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.cprd_role(p_project) is distinct from 'admin' then raise exception 'cprd_forbidden'; end if;
  insert into public.cprd_settings (project_id, weekly, paused_until, updated_at) values (p_project, p_weekly, p_paused_until, now())
  on conflict (project_id) do update set weekly = excluded.weekly, paused_until = excluded.paused_until, updated_at = now();
end;
$$;
revoke all on function public.cprd_settings_set(uuid, boolean, date) from public, anon;
grant execute on function public.cprd_settings_set(uuid, boolean, date) to authenticated;

-- Codification du projet : listes { types, lots, niveaux } de { code, label }, réservées aux administrateurs
create or replace function public.cprd_codes_set(p_project uuid, p_codes jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := '{}'::jsonb;
  k text;
  lst jsonb;
  f jsonb := p_codes -> 'format';
begin
  if public.cprd_role(p_project) is distinct from 'admin' then raise exception 'cprd_forbidden'; end if;
  if jsonb_typeof(p_codes) <> 'object' or pg_column_size(p_codes) > 100000 then raise exception 'cprd_codes'; end if;
  foreach k in array array['types', 'lots', 'levels'] loop
    lst := coalesce(p_codes -> k, '[]'::jsonb);
    if jsonb_typeof(lst) <> 'array' or jsonb_array_length(lst) > 200 then raise exception 'cprd_codes'; end if;
    -- Chaque code : texte court en capitales, libellé facultatif
    v := v || jsonb_build_object(k, coalesce((
      select jsonb_agg(jsonb_build_object('code', c.code, 'label', c.label) order by c.ord)
      from (select distinct on (upper(left(regexp_replace(e.x ->> 'code', '\s', '', 'g'), 12)))
                   upper(left(regexp_replace(e.x ->> 'code', '\s', '', 'g'), 12)) as code,
                   left(coalesce(e.x ->> 'label', ''), 80) as label, e.ord
            from jsonb_array_elements(lst) with ordinality e(x, ord)
            where jsonb_typeof(e.x) = 'object' and coalesce(e.x ->> 'code', '') ~ '\S'
            order by upper(left(regexp_replace(e.x ->> 'code', '\s', '', 'g'), 12)), e.ord) c), '[]'::jsonb));
  end loop;
  -- Champs de la codification, dans l'ordre du N° : champs d'origine (indice compris) et champs ajoutés (clé « c… »), valeurs bornées
  if jsonb_typeof(p_codes -> 'fields') = 'array' then
    if jsonb_array_length(p_codes -> 'fields') > 24 then raise exception 'cprd_codes'; end if;
    v := v || jsonb_build_object('fields', coalesce((
      select jsonb_agg(t.fld order by t.o)
      from (select distinct on (e.x ->> 'key') e.o, jsonb_strip_nulls(jsonb_build_object(
                'key', e.x ->> 'key',
                'label', left(trim(regexp_replace(coalesce(e.x ->> 'label', ''), '\s+', ' ', 'g')), 24),
                'mode', m.mode,
                'value', case when m.mode = 'fixed' then left(regexp_replace(upper(coalesce(e.x ->> 'value', '')), '[^A-Z0-9._-]', '', 'g'), 16) end,
                'codes', case when m.mode = 'list' and e.x ->> 'key' like 'c%' then coalesce((
                  select jsonb_agg(jsonb_build_object('code', c.code, 'label', c.label) order by c.ord)
                  from (select distinct on (upper(left(regexp_replace(y.c ->> 'code', '\s', '', 'g'), 12)))
                               upper(left(regexp_replace(y.c ->> 'code', '\s', '', 'g'), 12)) as code, left(coalesce(y.c ->> 'label', ''), 80) as label, y.ord
                        from jsonb_array_elements(case when jsonb_typeof(e.x -> 'codes') = 'array' then e.x -> 'codes' else '[]'::jsonb end) with ordinality y(c, ord)
                        where jsonb_typeof(y.c) = 'object' and coalesce(y.c ->> 'code', '') ~ '\S' and y.ord <= 200
                        order by upper(left(regexp_replace(y.c ->> 'code', '\s', '', 'g'), 12)), y.ord) c), '[]'::jsonb) end,
                'inRef', case when m.mode = 'num' then true else (e.x -> 'inRef') is distinct from 'false'::jsonb end)) as fld
            from jsonb_array_elements(p_codes -> 'fields') with ordinality e(x, o)
            cross join lateral (select case when e.x ->> 'key' = 'trigram' then 'company'
                                            when e.x ->> 'key' in ('kind', 'lot', 'level') then 'list'
                                            when e.x ->> 'key' = 'num' then 'num'
                                            when e.x ->> 'key' = 'indice' then 'indice'
                                            when e.x ->> 'mode' = 'list' then 'list' else 'fixed' end as mode) m
            where jsonb_typeof(e.x) = 'object'
              and (e.x ->> 'key' in ('trigram', 'kind', 'lot', 'level', 'num', 'indice') or coalesce(e.x ->> 'key', '') ~ '^c[a-z0-9]{2,15}$')
            order by e.x ->> 'key', e.o) t), '[]'::jsonb));
  end if;
  -- Numérotation automatique : morceaux connus sans doublon, valeurs bornées
  if jsonb_typeof(f) = 'object' then
    v := v || jsonb_build_object('format', jsonb_build_object(
      'parts', coalesce((select jsonb_agg(t.x order by t.o)
                         from (select distinct on (e.x) e.x, e.o
                               from jsonb_array_elements_text(case when jsonb_typeof(f -> 'parts') = 'array' then f -> 'parts' else '[]'::jsonb end) with ordinality e(x, o)
                               where e.x in ('prefix', 'trigram', 'kind', 'lot', 'level')
                               order by e.x, e.o) t), '[]'::jsonb),
      'sep', case when f ->> 'sep' in ('_', '.') then f ->> 'sep' else '-' end,
      'digits', case when coalesce(f ->> 'digits', '') ~ '^[1-6]$' then (f ->> 'digits')::int else 3 end,
      'prefix', left(regexp_replace(upper(coalesce(f ->> 'prefix', '')), '[^A-Z0-9._-]', '', 'g'), 16),
      'joker', left(regexp_replace(upper(coalesce(f ->> 'joker', '')), '[^A-Z0-9._-]', '', 'g'), 4),
      'count', case when f ->> 'count' = 'sheet' then 'sheet' else 'combo' end));
  end if;
  insert into public.cprd_settings (project_id, codes, updated_at) values (p_project, v, now())
  on conflict (project_id) do update set codes = excluded.codes, updated_at = now();
end;
$$;
revoke all on function public.cprd_codes_set(uuid, jsonb) from public, anon;
grant execute on function public.cprd_codes_set(uuid, jsonb) to authenticated;

-- Journal des e-mails d'une feuille (équipe)
create or replace function public.cprd_mail_log(p_sheet uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'status', m.status, 'message', m.message,
           'at', coalesce(m.emailed_at, m.created_at), 'to', m.to_emails,
           'by', coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), case when m.sent_by is null then 'auto' end, ''))
           order by m.created_at desc), '[]'::jsonb)
  from (select * from public.cprd_mails where sheet_id = p_sheet and public.cprd_is_owner(p_sheet) order by created_at desc limit 30) m
  left join public.profiles pr on pr.id = m.sent_by
$$;
revoke all on function public.cprd_mail_log(uuid) from public, anon;
grant execute on function public.cprd_mail_log(uuid) to authenticated;

-- ─── Envoi à une ou plusieurs entreprises ─────────────────────────────────────
-- Invitation si l'entreprise n'a pas encore ouvert son lien, sinon point d'avancement ; le contenu est
-- calculé à l'envoi. Garde-fous : 30 minutes entre deux envois à la même entreprise, 80 envois par heure et par projet.
create or replace function public.cprd_send(p_sheets uuid[], p_message text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  v_sent integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_left integer;
begin
  if auth.uid() is null then raise exception 'cprd_auth'; end if;
  if char_length(coalesce(p_message, '')) > 2000 then raise exception 'cprd_too_big'; end if;
  for s in select sh.*, p.is_example from public.cprd_sheets sh join public.projects p on p.id = sh.project_id
           where sh.id = any(p_sheets) and p.deleted_at is null loop
    if not public.cprd_is_owner(s.id) then
      v_skipped := v_skipped || jsonb_build_object('id', s.id, 'reason', 'forbidden');
      continue;
    end if;
    if s.status = 'proposed' then
      v_skipped := v_skipped || jsonb_build_object('id', s.id, 'reason', 'proposed');
      continue;
    end if;
    if cardinality(s.contacts) = 0 and not exists (select 1 from public.cprd_members m where m.sheet_id = s.id) then
      v_skipped := v_skipped || jsonb_build_object('id', s.id, 'reason', 'no_contact');
      continue;
    end if;
    if exists (select 1 from public.cprd_mails m where m.sheet_id = s.id and m.kind in ('invite', 'point', 'weekly')
               and m.status in ('queued', 'sending', 'sent') and m.created_at > now() - interval '30 minutes') then
      v_skipped := v_skipped || jsonb_build_object('id', s.id, 'reason', 'recent');
      continue;
    end if;
    select 80 - count(*) into v_left from public.cprd_mails m
    where m.project_id = s.project_id and m.kind in ('invite', 'point') and m.created_at > now() - interval '1 hour';
    if v_left <= 0 then
      v_skipped := v_skipped || jsonb_build_object('id', s.id, 'reason', 'limit');
      continue;
    end if;
    if s.is_example then
      -- Projet exemple : rien ne part, mais le journal montre l'envoi
      insert into public.cprd_mails (project_id, sheet_id, kind, message, sent_by, status, emailed_at, to_emails)
      values (s.project_id, s.id, case when exists (select 1 from public.cprd_members m where m.sheet_id = s.id) then 'point' else 'invite' end,
              coalesce(p_message, ''), auth.uid(), 'sent', now(), s.contacts);
    else
      insert into public.cprd_mails (project_id, sheet_id, kind, message, sent_by)
      values (s.project_id, s.id, case when exists (select 1 from public.cprd_members m where m.sheet_id = s.id) then 'point' else 'invite' end,
              coalesce(p_message, ''), auth.uid());
    end if;
    v_sent := v_sent + 1;
  end loop;
  return jsonb_build_object('sent', v_sent, 'skipped', v_skipped);
end;
$$;
revoke all on function public.cprd_send(uuid[], text) from public, anon;
grant execute on function public.cprd_send(uuid[], text) to authenticated;

-- ─── Lien de l'entreprise, enregistrement, statut ────────────────────────────
-- L'équipe qui ouvre le lien d'une entreprise garde sa vue d'entreprise générale (elle ne devient pas l'entreprise)
create or replace function public.cprd_join(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.cprd_sheets;
  v_project text;
  v_count integer;
  rec public.cprd_team;
begin
  if auth.uid() is null then raise exception 'cprd_auth'; end if;
  select s.* into v from public.cprd_sheets s where s.token = p_token;
  if not found then raise exception 'cprd_link'; end if;
  select p.name into v_project from public.projects p where p.id = v.project_id and p.deleted_at is null;
  if v_project is null then raise exception 'cprd_link'; end if;
  if public.cprd_role(v.project_id) is not null then return v.id; end if;
  insert into public.cprd_members (sheet_id, user_id) values (v.id, auth.uid()) on conflict do nothing;
  get diagnostics v_count = row_count;
  if v_count > 0 then
    update public.cprd_sheets set company_seen_at = now() where id = v.id;
    for rec in select * from public.cprd_eg_members(v.id) loop
      perform public.cprd_notify(rec.user_id, 'cprd_joined', v.project_id, v.lot_id,
        jsonb_build_object('sheet', v.id, 'company', v.company_name, 'project', v_project));
      perform public.cprd_mail_queue(v.project_id, null, 'joined', rec.id, '', jsonb_build_object('sheets', jsonb_build_array(v.id)),
        public.cprd_next_17h(), true);
    end loop;
  end if;
  return v.id;
end;
$$;
revoke all on function public.cprd_join(text) from public, anon;
grant execute on function public.cprd_join(text) to authenticated;

-- Enregistrement des lignes ; repère les nouveaux refus (prévenir l'entreprise, regroupés sur 20 minutes)
-- et les nouvelles diffusions de l'entreprise (cloche de son responsable). Date de référence figée à la validation.
create or replace function public.cprd_save(p_sheet uuid, p_rows jsonb, p_version integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.cprd_sheets;
  v_eg boolean;
  v_refused text[];
  v_sent text[];
  v_project text;
  rec record;
begin
  if auth.uid() is null then raise exception 'cprd_auth'; end if;
  select * into v from public.cprd_sheets where id = p_sheet for update;
  if not found then raise exception 'cprd_missing'; end if;
  if not public.cprd_can(p_sheet) then raise exception 'cprd_forbidden'; end if;
  if public.cprd_readonly(p_sheet) then raise exception 'cprd_readonly'; end if;
  if v.version <> p_version then raise exception 'cprd_conflict'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 or pg_column_size(p_rows) > 3000000 then
    raise exception 'cprd_too_big';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) r where jsonb_typeof(r) <> 'object') then
    raise exception 'cprd_rows';
  end if;
  v_eg := public.cprd_is_owner(p_sheet);
  -- La date de référence d'une ligne existante ne bouge plus
  p_rows := (select coalesce(jsonb_agg(case when o.r ? 'base' then (n.r - 'base') || jsonb_build_object('base', o.r -> 'base') else n.r end order by n.ord), '[]'::jsonb)
             from jsonb_array_elements(p_rows) with ordinality n(r, ord)
             left join lateral (select x.r from jsonb_array_elements(v.rows) x(r) where x.r ->> 'id' = n.r ->> 'id' limit 1) o on true);
  -- Visas passés à REF, documents passés à « diffusé »
  select array_agg(distinct trim(concat_ws(' ', n.r ->> 'ref', n.r ->> 'indice'))) filter (where refused),
         array_agg(distinct trim(concat_ws(' ', n.r ->> 'ref', n.r ->> 'indice'))) filter (where sent)
    into v_refused, v_sent
  from jsonb_array_elements(p_rows) n(r)
  left join lateral (select x.r from jsonb_array_elements(v.rows) x(r) where x.r ->> 'id' = n.r ->> 'id' limit 1) o on true
  cross join lateral (select
      exists (select 1 from jsonb_each(coalesce(n.r -> 'visas', '{}'::jsonb)) e
              where e.value ->> 's' = 'REF' and coalesce(o.r -> 'visas' -> e.key ->> 's', '') <> 'REF') as refused,
      coalesce(n.r ->> 'sent', '') <> '' and coalesce(o.r ->> 'sent', '') = '' as sent) c;
  update public.cprd_sheets set rows = p_rows, version = v.version + 1, updated_by = auth.uid(),
         company_seen_at = case when v_eg then company_seen_at else now() end
  where id = p_sheet;
  select name into v_project from public.projects where id = v.project_id;
  if v_eg and cardinality(v_refused) > 0 then
    for rec in select user_id from public.cprd_members where sheet_id = p_sheet loop
      perform public.cprd_notify(rec.user_id, 'cprd_refused', v.project_id, v.lot_id,
        jsonb_build_object('sheet', v.id, 'company', v.company_name, 'project', v_project), v_refused);
    end loop;
    perform public.cprd_mail_queue(v.project_id, p_sheet, 'refused', null, '', jsonb_build_object('refs', to_jsonb(v_refused)),
      now() + interval '20 minutes', true);
  end if;
  if not v_eg and cardinality(v_sent) > 0 then
    for rec in select * from public.cprd_eg_members(p_sheet) loop
      perform public.cprd_notify(rec.user_id, 'cprd_diffused', v.project_id, v.lot_id,
        jsonb_build_object('sheet', v.id, 'company', v.company_name, 'project', v_project), v_sent);
    end loop;
  end if;
  return v.version + 1;
end;
$$;
revoke all on function public.cprd_save(uuid, jsonb, integer) from public, anon;
grant execute on function public.cprd_save(uuid, jsonb, integer) to authenticated;

-- Statut : l'entreprise propose son calendrier ; l'équipe le valide (dates de référence figées) ou le renvoie
-- « à reprendre » avec un motif. Chaque étape prévient l'autre partie (cloche + e-mail).
drop function if exists public.cprd_set_status(uuid, text);
create or replace function public.cprd_set_status(p_sheet uuid, p_status text, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.cprd_sheets;
  v_project text;
  v_eg boolean;
  rec record;
begin
  if auth.uid() is null then raise exception 'cprd_auth'; end if;
  if p_status not in ('draft', 'proposed', 'validated') then raise exception 'cprd_status'; end if;
  select * into v from public.cprd_sheets where id = p_sheet for update;
  if not found then raise exception 'cprd_missing'; end if;
  select p.name into v_project from public.projects p where p.id = v.project_id;
  v_eg := public.cprd_is_owner(p_sheet);
  if not v_eg then
    if not exists (select 1 from public.cprd_members m where m.sheet_id = p_sheet and m.user_id = auth.uid()) then
      raise exception 'cprd_forbidden';
    end if;
    if p_status = 'validated' or v.status = 'validated' then raise exception 'cprd_forbidden'; end if;
    if public.cprd_readonly(p_sheet) then raise exception 'cprd_readonly'; end if;
  end if;
  if v.status = p_status then return; end if;
  if v_eg and p_status = 'draft' and char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'cprd_reason'; end if;
  update public.cprd_sheets
  set status = p_status, updated_by = auth.uid(),
      company_seen_at = case when v_eg then company_seen_at else now() end,
      rows = case when p_status = 'validated' then
        (select coalesce(jsonb_agg(case when coalesce(r ->> 'base', '') = '' and coalesce(r ->> 'planned', '') <> ''
                                        then r || jsonb_build_object('base', r -> 'planned') else r end order by ord), '[]'::jsonb)
         from jsonb_array_elements(rows) with ordinality x(r, ord))
        else rows end,
      version = case when p_status = 'validated' then version + 1 else version end
  where id = p_sheet;
  if p_status = 'proposed' and not v_eg then
    for rec in select * from public.cprd_eg_members(p_sheet) loop
      perform public.cprd_notify(rec.user_id, 'cprd_proposed', v.project_id, v.lot_id,
        jsonb_build_object('sheet', v.id, 'company', v.company_name, 'project', v_project));
      perform public.cprd_mail_queue(v.project_id, p_sheet, 'to_validate', rec.id, '', '{}'::jsonb);
    end loop;
  elsif p_status = 'validated' then
    for rec in select user_id from public.cprd_members where sheet_id = p_sheet loop
      perform public.cprd_notify(rec.user_id, 'cprd_validated', v.project_id, v.lot_id,
        jsonb_build_object('sheet', v.id, 'company', v.company_name, 'project', v_project));
    end loop;
    perform public.cprd_mail_queue(v.project_id, p_sheet, 'validated', null, '', '{}'::jsonb);
  elsif p_status = 'draft' and v_eg then
    for rec in select user_id from public.cprd_members where sheet_id = p_sheet loop
      perform public.cprd_notify(rec.user_id, 'cprd_rework', v.project_id, v.lot_id,
        jsonb_build_object('sheet', v.id, 'company', v.company_name, 'project', v_project, 'reason', left(trim(p_reason), 300)));
    end loop;
    perform public.cprd_mail_queue(v.project_id, p_sheet, 'rework', null, left(trim(p_reason), 2000), '{}'::jsonb);
  end if;
end;
$$;
revoke all on function public.cprd_set_status(uuid, text, text) from public, anon;
grant execute on function public.cprd_set_status(uuid, text, text) to authenticated;

-- Remarque de l'entreprise : cloche de son responsable (regroupée sur 20 minutes)
create or replace function public.cprd_note_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.cprd_sheets;
  v_project text;
  rec record;
  v_ref text;
begin
  if auth.uid() is null or public.cprd_is_owner(new.sheet_id) then return new; end if;
  select * into v from public.cprd_sheets where id = new.sheet_id;
  select name into v_project from public.projects where id = v.project_id;
  select trim(concat_ws(' ', r ->> 'ref', r ->> 'indice')) into v_ref from jsonb_array_elements(v.rows) r where r ->> 'id' = new.row_id limit 1;
  for rec in select * from public.cprd_eg_members(new.sheet_id) loop
    perform public.cprd_notify(rec.user_id, 'cprd_remark', v.project_id, v.lot_id,
      jsonb_build_object('sheet', v.id, 'company', v.company_name, 'project', v_project), case when coalesce(v_ref, '') <> '' then array[v_ref] else '{}' end);
  end loop;
  update public.cprd_sheets set company_seen_at = now() where id = new.sheet_id;
  return new;
exception when others then
  return new;
end;
$$;
revoke all on function public.cprd_note_notify() from public, anon, authenticated;
drop trigger if exists cprd_notes_notify on public.cprd_notes;
create trigger cprd_notes_notify after insert on public.cprd_notes for each row execute function public.cprd_note_notify();

-- ─── Relance du lundi ─────────────────────────────────────────────────────────
-- Chaque lundi : un point aux entreprises déjà contactées (invitation envoyée ou lien ouvert) dont la relance
-- est active, sauf envoi depuis moins de 3 jours ou relances en pause. L'e-mail n'part que s'il y a quelque
-- chose à faire (calculé à l'envoi). Après 3 relances sans réaction : arrêt et alerte « appeler » au responsable.
create or replace function public.cprd_weekly(p_force boolean default false)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  rec record;
  n integer := 0;
  v_today date := (now() at time zone 'Europe/Paris')::date;
begin
  -- Lundi 8 h à Paris (la tâche tourne à 6 h et 7 h UTC pour suivre l'heure d'été)
  if not p_force and extract(hour from now() at time zone 'Europe/Paris') <> 8 then return 0; end if;
  for s in
    select sh.*, p.name as project_name
    from public.cprd_sheets sh
    join public.projects p on p.id = sh.project_id
    left join public.cprd_settings st on st.project_id = sh.project_id
    where p.deleted_at is null and not p.is_example and sh.weekly
      and coalesce(st.weekly, true) and (st.paused_until is null or st.paused_until < v_today)
      and (exists (select 1 from public.cprd_members cm where cm.sheet_id = sh.id)
           or exists (select 1 from public.cprd_mails cm where cm.sheet_id = sh.id and cm.kind in ('invite', 'point') and cm.status = 'sent'))
      and not exists (select 1 from public.cprd_mails cm where cm.sheet_id = sh.id and cm.kind in ('invite', 'point', 'weekly', 'validated', 'rework')
                      and cm.status in ('queued', 'sending', 'sent') and cm.created_at > now() - interval '3 days')
  loop
    if (select count(*) from public.cprd_mails cm where cm.sheet_id = s.id and cm.kind = 'weekly' and cm.status = 'sent'
        and cm.created_at > coalesce(s.company_seen_at, s.created_at)) >= 3 then
      if not exists (select 1 from public.notifications nt where nt.kind = 'cprd_call' and nt.data ->> 'sheet' = s.id::text
                     and nt.created_at > coalesce(s.company_seen_at, s.created_at)) then
        for rec in select * from public.cprd_eg_members(s.id) loop
          perform public.cprd_notify(rec.user_id, 'cprd_call', s.project_id, s.lot_id,
            jsonb_build_object('sheet', s.id, 'company', s.company_name, 'project', s.project_name));
        end loop;
      end if;
      continue;
    end if;
    -- Étalés de 3 secondes : le fournisseur d'e-mails n'aime pas les rafales
    insert into public.cprd_mails (project_id, sheet_id, kind, send_after) values (s.project_id, s.id, 'weekly', now() + make_interval(secs => n * 3));
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.cprd_weekly(boolean) from public, anon, authenticated;

-- Tâches planifiées (si pg_cron est disponible) : relance le lundi 8 h (Paris), file d'envoi chaque minute (10 e-mails)
do $cron$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then null;
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cprd-weekly', '0 6,7 * * 1', 'select public.cprd_weekly()');
    perform cron.schedule('cprd-mail-flush', '* * * * *', 'select public.cprd_mail_flush()');
  end if;
end
$cron$;

-- Équipe des projets qui ont déjà des CPRD : le propriétaire devient responsable des feuilles sans responsable
do $backfill$
declare
  r record;
  v_id uuid;
begin
  for r in select distinct project_id from public.cprd_sheets loop
    v_id := public.cprd_team_owner(r.project_id);
    update public.cprd_sheets set lead_id = v_id where project_id = r.project_id and lead_id is null;
  end loop;
  update public.cprd_sheets set contacts = array[company_email] where cardinality(contacts) = 0 and company_email <> '';
end
$backfill$;

-- CPRD du projet exemple : équipe (invitations fictives en attente), responsables et journal des e-mails
create or replace function public.example_add_cprd(p_project uuid, t jsonb, p_today date, p_now timestamptz)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c jsonb;
  m jsonb;
  v_sheet uuid;
  v_lot uuid;
  v_owner_row uuid;
  v_owner uuid;
  v_team jsonb := '{}'::jsonb;
  v_id uuid;
begin
  select owner_id into v_owner from public.projects where id = p_project;
  v_owner_row := public.cprd_team_owner(p_project);
  for m in select * from jsonb_array_elements(coalesce(t -> 'cprdTeam', '[]'::jsonb)) loop
    v_id := null;
    insert into public.cprd_team (project_id, email, role, invited_by, created_at)
    values (p_project, m ->> 'email', m ->> 'role', v_owner, p_now - interval '70 days')
    on conflict (project_id, email) do nothing
    returning id into v_id;
    if v_id is null then select id into v_id from public.cprd_team where project_id = p_project and email = m ->> 'email'; end if;
    v_team := v_team || jsonb_build_object(m ->> 'key', v_id);
  end loop;
  for c in select * from jsonb_array_elements(coalesce(t -> 'cprd', '[]'::jsonb)) loop
    v_lot := null;
    select id into v_lot from public.lots where id = md5(p_project::text || ':lot:' || (c ->> 'lot'))::uuid and project_id = p_project;
    insert into public.cprd_sheets (project_id, lot_id, company_name, company_email, contacts, trigram, status, visa_weeks, ged_url, rows,
                                    lead_id, helpers, due_date, created_at, updated_at, company_seen_at)
    values (p_project, v_lot, c ->> 'company_name', coalesce(c ->> 'company_email', ''), array[coalesce(c ->> 'company_email', '')], coalesce(c ->> 'trigram', ''), c ->> 'status',
            (c ->> 'visa_weeks')::numeric, coalesce(c ->> 'ged_url', ''), public.example_cprd_rows(c -> 'rows', p_today, p_now),
            coalesce((v_team ->> (c ->> 'lead'))::uuid, v_owner_row),
            (select coalesce(array_agg((v_team ->> x.h)::uuid), '{}') from jsonb_array_elements_text(coalesce(c -> 'helpers', '[]'::jsonb)) x(h) where v_team ? x.h),
            p_today + (c ->> 'created')::int + 14,
            p_now + make_interval(days => (c ->> 'created')::int), p_now,
            case when c ->> 'member' is not null then p_now + make_interval(days => (c ->> 'joined')::int) end)
    returning id into v_sheet;
    if c ->> 'member' is not null and exists (select 1 from auth.users u where u.id = (c ->> 'member')::uuid) then
      insert into public.cprd_members (sheet_id, user_id, joined_at)
      values (v_sheet, (c ->> 'member')::uuid, p_now + make_interval(days => (c ->> 'joined')::int))
      on conflict do nothing;
    end if;
    insert into public.cprd_notes (sheet_id, row_id, party, body, created_at)
    select v_sheet, n ->> 'row', n ->> 'party', n ->> 'body', p_now + make_interval(days => (n ->> 'at')::int)
    from jsonb_array_elements(coalesce(c -> 'notes', '[]'::jsonb)) n;
    -- Journal : envois déjà faits (rien ne part pour un projet exemple)
    insert into public.cprd_mails (project_id, sheet_id, kind, message, sent_by, status, to_emails, created_at, emailed_at)
    select p_project, v_sheet, x ->> 'kind', coalesce(x ->> 'message', ''),
           case when coalesce((x ->> 'auto')::boolean, false) then null else v_owner end, 'sent', array[coalesce(c ->> 'company_email', '')],
           p_now + make_interval(days => (x ->> 'at')::int), p_now + make_interval(days => (x ->> 'at')::int)
    from jsonb_array_elements(coalesce(c -> 'mails', '[]'::jsonb)) x;
  end loop;
end;
$$;
revoke all on function public.example_add_cprd(uuid, jsonb, date, timestamptz) from public, authenticated, anon;

-- ─── Import des offres par e-mail : clé Resend de lecture des mails reçus, gardée chiffrée dans Vault ──────────
-- (secret « resend_inbound_key », lu par la fonction offer-inbox avec la clé de service ; la variable
-- RESEND_INBOUND_KEY des fonctions reste prioritaire si elle est définie)
create or replace function public.inbox_resend_key()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v text;
begin
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v using 'resend_inbound_key';
  return v;
exception when others then
  return null;
end;
$$;
revoke all on function public.inbox_resend_key() from public, anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════════
-- FQR (fiche question réponse) : l'équipe du projet (rôle CPRD) pose une question à la maîtrise d'œuvre,
-- au maître d'ouvrage… et suit les réponses. Les destinataires répondent dans l'appli, connectés avec leur adresse.
-- ═══════════════════════════════════════════════════════════════════════════════

-- Codification GED des FQR du projet (morceaux, séparateur, chiffres du n°)
create table if not exists public.fqr_settings (
  project_id uuid primary key references public.projects(id) on delete cascade,
  codes jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.fqr_settings enable row level security;
drop policy if exists fqr_settings_read on public.fqr_settings;
create policy fqr_settings_read on public.fqr_settings for select to authenticated using (public.cprd_role(project_id) is not null);
grant select on public.fqr_settings to authenticated;

-- Modèles de FQR : propres à chaque compte (le modèle de base est dans l'appli)
create table if not exists public.fqr_templates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default 'Modèle' check (char_length(name) <= 60),
  title text not null default '' check (char_length(title) <= 80),
  logo text not null default '' check (char_length(logo) <= 300),
  blocks jsonb not null default '[]'::jsonb check (jsonb_typeof(blocks) = 'array' and pg_column_size(blocks) < 60000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.fqr_templates enable row level security;
drop policy if exists fqr_templates_own on public.fqr_templates;
create policy fqr_templates_own on public.fqr_templates for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select, insert, update, delete on public.fqr_templates to authenticated;

create or replace function public.fqr_templates_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.owner_id := coalesce(auth.uid(), new.owner_id);
  new.updated_at := now();
  if tg_op = 'INSERT' and (select count(*) from public.fqr_templates where owner_id = new.owner_id) >= 30 then
    raise exception 'fqr_templates';
  end if;
  return new;
end;
$$;
revoke all on function public.fqr_templates_guard() from public, anon, authenticated;
drop trigger if exists fqr_templates_guard on public.fqr_templates;
create trigger fqr_templates_guard before insert or update on public.fqr_templates for each row execute function public.fqr_templates_guard();

-- Les FQR : un n° par projet, un indice par révision ; la fiche garde le modèle avec lequel elle a été faite
create table if not exists public.fqr_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  number integer not null check (number > 0),
  indice text not null default '1' check (char_length(indice) <= 8),
  ref text not null default '' check (char_length(ref) <= 120),
  subject text not null default '' check (char_length(subject) <= 200),
  status text not null default 'draft' check (status in ('draft', 'sent', 'answered', 'closed')),
  template jsonb not null default '{}'::jsonb,
  data jsonb not null default '{}'::jsonb,
  recipients jsonb not null default '[]'::jsonb,
  copies text not null default '' check (char_length(copies) <= 1000),
  due_date date,
  sent_at timestamptz,
  answered_at timestamptz,
  closed_at timestamptz,
  replaced_by uuid references public.fqr_items(id) on delete set null,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (project_id, number, indice)
);
-- Rouverte pour modification après l'envoi (sinon la fiche envoyée est figée)
alter table public.fqr_items add column if not exists reopened_at timestamptz;
create index if not exists fqr_items_project on public.fqr_items (project_id, number);
alter table public.fqr_items enable row level security;

-- Adresse de l'utilisateur connecté
create or replace function public.fqr_me()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select lower(email) from auth.users where id = auth.uid()
$$;
revoke all on function public.fqr_me() from public, anon;
grant execute on function public.fqr_me() to authenticated;

-- Rôles qu'un destinataire tient dans une FQR envoyée (MOE, MOA…) ; vide s'il n'en est pas destinataire
create or replace function public.fqr_my_parties(p_item uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct upper(r ->> 'party')), '{}')
  from public.fqr_items f cross join lateral jsonb_array_elements(case when jsonb_typeof(f.recipients) = 'array' then f.recipients else '[]'::jsonb end) r
  where f.id = p_item and f.status <> 'draft' and lower(r ->> 'email') = public.fqr_me()
$$;
revoke all on function public.fqr_my_parties(uuid) from public, anon;
grant execute on function public.fqr_my_parties(uuid) to authenticated;

-- Gérer (équipe du projet) ou lire (destinataire d'une FQR envoyée)
create or replace function public.fqr_can(p_item uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.fqr_items f where f.id = p_item and public.cprd_role(f.project_id) is not null)
      or cardinality(public.fqr_my_parties(p_item)) > 0
$$;
revoke all on function public.fqr_can(uuid) from public, anon;
grant execute on function public.fqr_can(uuid) to authenticated;

drop policy if exists fqr_items_read on public.fqr_items;
create policy fqr_items_read on public.fqr_items for select to authenticated using (public.fqr_can(id));
grant select on public.fqr_items to authenticated;

-- File d'envoi des e-mails des FQR (envoi, relance, réponse reçue)
create table if not exists public.fqr_mails (
  id uuid primary key default gen_random_uuid(),
  fqr_id uuid not null references public.fqr_items(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null check (kind in ('sent', 'reminder', 'answered', 'closed')),
  to_email text not null,
  message text not null default '',
  data jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  error text,
  sent_by uuid default auth.uid(),
  send_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  emailed_at timestamptz
);
create index if not exists fqr_mails_queue on public.fqr_mails (status, send_after);
create index if not exists fqr_mails_fqr on public.fqr_mails (fqr_id, created_at desc);
alter table public.fqr_mails enable row level security;
drop policy if exists fqr_mails_read on public.fqr_mails;
create policy fqr_mails_read on public.fqr_mails for select to authenticated using (public.cprd_role(project_id) is not null);
grant select on public.fqr_mails to authenticated;

create or replace function public.fqr_mail_kick()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'queued' and new.send_after <= now() and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform net.http_post(
      url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/notify-email',
      body := jsonb_build_object('fqr_mail', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
  return new;
exception when others then
  return new;
end;
$$;
revoke all on function public.fqr_mail_kick() from public, anon, authenticated;
drop trigger if exists fqr_mails_kick on public.fqr_mails;
create trigger fqr_mails_kick after insert on public.fqr_mails for each row execute function public.fqr_mail_kick();

-- Chaque minute : e-mails différés arrivés à échéance, et ceux restés bloqués
create or replace function public.fqr_mail_flush()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  rec record;
  n integer := 0;
begin
  update public.fqr_mails set status = 'queued' where status = 'sending' and emailed_at is null and send_after < now() - interval '10 minutes';
  update public.fqr_mails set status = 'failed', error = coalesce(error, 'trop de tentatives')
  where status = 'queued' and (attempts >= 5 or created_at < now() - interval '1 day');
  if not exists (select 1 from pg_extension where extname = 'pg_net') then return 0; end if;
  for rec in select id from public.fqr_mails where status = 'queued' and send_after <= now() order by send_after limit 10 loop
    perform net.http_post(
      url := 'https://uhdanxctslncwwmcziba.supabase.co/functions/v1/notify-email',
      body := jsonb_build_object('fqr_mail', rec.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.fqr_mail_flush() from public, anon, authenticated;

-- Projets où l'utilisateur gère des FQR (équipe du projet)
create or replace function public.fqr_projects()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'codes', coalesce(st.codes, '{}'::jsonb),
                                               'admin', public.cprd_role(p.id) = 'admin',
                                               'company', (select pr.company_name from public.profiles pr where pr.id = p.owner_id)) order by p.name), '[]'::jsonb)
  from public.projects p
  left join public.fqr_settings st on st.project_id = p.id
  where p.deleted_at is null and not coalesce(p.is_example, false) and public.cprd_role(p.id) is not null
$$;
revoke all on function public.fqr_projects() from public, anon;
grant execute on function public.fqr_projects() to authenticated;

-- FQR accessibles (d'un projet, ou toutes) : l'équipe voit tout, un destinataire ses FQR envoyées
create or replace function public.fqr_list(p_project uuid default null, p_item uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(x order by x ->> 'project_name', (x ->> 'number')::int desc, x ->> 'indice' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', f.id, 'project_id', f.project_id, 'project_name', p.name, 'number', f.number, 'indice', f.indice, 'ref', f.ref,
      'subject', f.subject, 'status', f.status, 'template', f.template, 'values', f.data, 'recipients', f.recipients,
      'copies', f.copies, 'due_date', f.due_date, 'sent_at', f.sent_at, 'answered_at', f.answered_at, 'closed_at', f.closed_at,
      'replaced_by', f.replaced_by, 'created_at', f.created_at, 'updated_at', f.updated_at, 'version', f.version,
      'reopened', f.reopened_at is not null and f.status in ('sent', 'answered'),
      'created_by_name', coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), pr.email, ''),
      'created_by_company', coalesce(pr.company_name, ''),
      'role', case when m.manager then 'manager' else 'recipient' end,
      'my_parties', to_jsonb(public.fqr_my_parties(f.id)),
      'mails', case when m.manager and p_item is not null then (select coalesce(jsonb_agg(jsonb_build_object('at', coalesce(ml.emailed_at, ml.created_at), 'kind', case when ml.data ->> 'modified' = 'true' then 'modified' else ml.kind end, 'to', ml.to_email, 'status', ml.status) order by ml.created_at desc), '[]'::jsonb)
                 from (select * from public.fqr_mails ml where ml.fqr_id = f.id order by ml.created_at desc limit 30) ml) end
    ) as x
    from public.fqr_items f
    join public.projects p on p.id = f.project_id and p.deleted_at is null
    left join public.profiles pr on pr.id = f.created_by
    cross join lateral (select public.cprd_role(f.project_id) is not null as manager) m
    where (p_project is null or f.project_id = p_project)
      and (p_item is null or f.id = p_item)
      and (m.manager or cardinality(public.fqr_my_parties(f.id)) > 0)
  ) t
$$;
revoke all on function public.fqr_list(uuid, uuid) from public, anon;
grant execute on function public.fqr_list(uuid, uuid) to authenticated;

-- Avant connexion, depuis le lien de l'e-mail : le projet et le n°, rien de plus
create or replace function public.fqr_preview(p_item uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('project_name', p.name, 'number', f.number)
  from public.fqr_items f join public.projects p on p.id = f.project_id
  where f.id = p_item and f.status <> 'draft' and p.deleted_at is null
$$;
revoke all on function public.fqr_preview(uuid) from public;
grant execute on function public.fqr_preview(uuid) to anon, authenticated;

-- Destinataires nettoyés : adresses valides, sans doublon, 20 au plus
create or replace function public.fqr_clean_recipients(p jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'email', d.email,
           'name', left(trim(coalesce(d.x ->> 'name', '')), 80),
           'company', nullif(left(trim(coalesce(d.x ->> 'company', '')), 60), ''),
           'party', coalesce(nullif(left(upper(trim(coalesce(d.x ->> 'party', ''))), 12), ''), 'MOE'))) order by d.o), '[]'::jsonb)
  from (select distinct on (lower(trim(x ->> 'email'))) lower(trim(x ->> 'email')) as email, x, o
        from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) with ordinality r(x, o)
        where jsonb_typeof(x) = 'object' and lower(trim(coalesce(x ->> 'email', ''))) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(x ->> 'email') <= 200
        order by lower(trim(x ->> 'email')), o
        limit 20) d
$$;

create or replace function public.fqr_codes_set(p_project uuid, p_codes jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.cprd_role(p_project) is distinct from 'admin' then raise exception 'fqr_forbidden'; end if;
  if jsonb_typeof(p_codes) <> 'object' or pg_column_size(p_codes) > 30000 then raise exception 'fqr_codes'; end if;
  insert into public.fqr_settings (project_id, codes, updated_at) values (p_project, p_codes, now())
  on conflict (project_id) do update set codes = excluded.codes, updated_at = now();
end;
$$;
revoke all on function public.fqr_codes_set(uuid, jsonb) from public, anon;
grant execute on function public.fqr_codes_set(uuid, jsonb) to authenticated;

-- Nouvelle FQR (brouillon) sur un modèle : n° suivant du projet
create or replace function public.fqr_create(p_project uuid, p_template jsonb, p_ref text default '')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_n integer;
begin
  if auth.uid() is null then raise exception 'fqr_auth'; end if;
  if public.cprd_role(p_project) is null then raise exception 'fqr_forbidden'; end if;
  if jsonb_typeof(p_template) <> 'object' or pg_column_size(p_template) > 60000 then raise exception 'fqr_template'; end if;
  if (select count(*) from public.fqr_items where project_id = p_project) >= 2000 then raise exception 'fqr_limit'; end if;
  perform pg_advisory_xact_lock(hashtext('fqr:' || p_project::text));
  select coalesce(max(number), 0) + 1 into v_n from public.fqr_items where project_id = p_project;
  insert into public.fqr_items (project_id, number, template, ref)
  values (p_project, v_n, p_template, left(coalesce(p_ref, ''), 120)) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.fqr_create(uuid, jsonb, text) from public, anon;
grant execute on function public.fqr_create(uuid, jsonb, text) to authenticated;

-- Enregistrer : tout en brouillon ; une fois envoyée, seuls la date de retour, les destinataires, les copies et le code
-- FQR envoyée = figée. « Rouvrir pour modification » : l'équipe peut corriger la question sans changer d'indice ;
-- chaque case modifiée garde la date (« modifié le … »). Les réponses reçues ne sont jamais touchées.

create or replace function public.fqr_reopen(p_id uuid, p_open boolean, p_notify boolean default false)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.fqr_items;
  v_fields jsonb;
begin
  if auth.uid() is null then raise exception 'fqr_auth'; end if;
  select * into v from public.fqr_items where id = p_id for update;
  if not found then raise exception 'fqr_missing'; end if;
  if public.cprd_role(v.project_id) is null then raise exception 'fqr_forbidden'; end if;
  if v.replaced_by is not null then raise exception 'fqr_old'; end if;
  if v.status not in ('sent', 'answered') then raise exception 'fqr_status'; end if;
  update public.fqr_items set reopened_at = case when p_open then coalesce(reopened_at, now()) end, version = version + 1, updated_at = now() where id = p_id;
  -- Fin de la modification : les destinataires reçoivent la fiche corrigée (cases modifiées citées)
  if not p_open and p_notify and v.reopened_at is not null
     and not exists (select 1 from public.projects where id = v.project_id and coalesce(is_example, false)) then
    select coalesce(jsonb_agg(b ->> 'label'), '[]'::jsonb) into v_fields
    from jsonb_array_elements(case when jsonb_typeof(v.template -> 'blocks') = 'array' then v.template -> 'blocks' else '[]'::jsonb end) b
    where coalesce(v.data -> (b ->> 'id') ->> 'edited', '') <> '';
    insert into public.fqr_mails (fqr_id, project_id, kind, to_email, data)
    select distinct p_id, v.project_id, 'reminder', lower(r ->> 'email'), jsonb_build_object('modified', true, 'fields', v_fields)
    from jsonb_array_elements(v.recipients) r where coalesce(r ->> 'email', '') <> '';
  end if;
  return v.version + 1;
end;
$$;
drop function if exists public.fqr_reopen(uuid, boolean);
revoke all on function public.fqr_reopen(uuid, boolean, boolean) from public, anon;
grant execute on function public.fqr_reopen(uuid, boolean, boolean) to authenticated;

create or replace function public.fqr_save(p_id uuid, p_patch jsonb, p_version integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.fqr_items;
  v_new jsonb;
  v_out jsonb;
  v_answers text[];
  k text;
  v_today text := to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD');
begin
  if auth.uid() is null then raise exception 'fqr_auth'; end if;
  select * into v from public.fqr_items where id = p_id for update;
  if not found then raise exception 'fqr_missing'; end if;
  if public.cprd_role(v.project_id) is null then raise exception 'fqr_forbidden'; end if;
  if v.version <> p_version then raise exception 'fqr_conflict'; end if;
  if v.replaced_by is not null then raise exception 'fqr_old'; end if;
  if jsonb_typeof(p_patch) <> 'object' or pg_column_size(p_patch) > 3000000 then raise exception 'fqr_too_big'; end if;
  if v.status = 'draft' then
    if p_patch ? 'template' then
      if jsonb_typeof(p_patch -> 'template') <> 'object' or pg_column_size(p_patch -> 'template') > 60000 then raise exception 'fqr_template'; end if;
      v.template := p_patch -> 'template';
    end if;
    if p_patch ? 'values' then
      if jsonb_typeof(p_patch -> 'values') <> 'object' then raise exception 'fqr_values'; end if;
      v.data := p_patch -> 'values';
    end if;
    if p_patch ? 'subject' then v.subject := left(trim(coalesce(p_patch ->> 'subject', '')), 200); end if;
    if p_patch ? 'indice' then v.indice := coalesce(nullif(left(upper(trim(coalesce(p_patch ->> 'indice', ''))), 8), ''), v.indice); end if;
  elsif v.status in ('sent', 'answered') and v.reopened_at is not null then
    -- Rouverte pour modification : les cases changées sont datées, les réponses reçues restent telles quelles
    if p_patch ? 'values' then
      v_new := p_patch -> 'values';
      if jsonb_typeof(v_new) <> 'object' then raise exception 'fqr_values'; end if;
      select coalesce(array_agg(b ->> 'id'), '{}') into v_answers
      from jsonb_array_elements(case when jsonb_typeof(v.template -> 'blocks') = 'array' then v.template -> 'blocks' else '[]'::jsonb end) b
      where b ->> 'type' = 'answer';
      v_out := '{}'::jsonb;
      for k in select jsonb_object_keys(v.data || v_new) loop
        if k = any(v_answers) then
          if v.data ? k then v_out := v_out || jsonb_build_object(k, v.data -> k); end if;
        elsif not (v_new ? k) then
          continue;
        elsif jsonb_typeof(v_new -> k) <> 'object' then
          continue;
        elsif jsonb_strip_nulls((v_new -> k) - 'edited') is distinct from jsonb_strip_nulls(coalesce(v.data -> k, '{}'::jsonb) - 'edited') then
          v_out := v_out || jsonb_build_object(k, ((v_new -> k) - 'edited') || jsonb_build_object('edited', v_today));
        elsif v.data ? k then
          v_out := v_out || jsonb_build_object(k, v.data -> k);
        end if;
      end loop;
      v.data := v_out;
    end if;
    if p_patch ? 'subject' then v.subject := left(trim(coalesce(p_patch ->> 'subject', '')), 200); end if;
  end if;
  if p_patch ? 'recipients' then v.recipients := public.fqr_clean_recipients(p_patch -> 'recipients'); end if;
  if p_patch ? 'copies' then v.copies := left(coalesce(p_patch ->> 'copies', ''), 1000); end if;
  if p_patch ? 'due_date' then v.due_date := nullif(p_patch ->> 'due_date', '')::date; end if;
  if p_patch ? 'ref' then v.ref := left(trim(coalesce(p_patch ->> 'ref', '')), 120); end if;
  update public.fqr_items
  set template = v.template, data = v.data, subject = v.subject, indice = v.indice, recipients = v.recipients, copies = v.copies,
      due_date = v.due_date, ref = v.ref, version = v.version + 1, updated_at = now()
  where id = p_id;
  return v.version + 1;
end;
$$;
revoke all on function public.fqr_save(uuid, jsonb, integer) from public, anon;
grant execute on function public.fqr_save(uuid, jsonb, integer) to authenticated;

-- Réponses attendues d'une FQR : blocs « réponse » d'un rôle qui a un destinataire ; une case « non »
-- (avis du client non sollicité) rend les réponses suivantes sans objet. Renvoie {expected, pending: [rôles]}
create or replace function public.fqr_pending(p_template jsonb, p_data jsonb, p_recipients jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  b jsonb;
  v_skip boolean := false;
  v_expected integer := 0;
  v_pending text[] := '{}';
  v_party text;
begin
  for b in select x from jsonb_array_elements(case when jsonb_typeof(p_template -> 'blocks') = 'array' then p_template -> 'blocks' else '[]'::jsonb end) with ordinality t(x, o) order by o loop
    continue when b ->> 'type' <> 'answer' or v_skip;
    v_party := upper(coalesce(b ->> 'party', ''));
    if exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_recipients) = 'array' then p_recipients else '[]'::jsonb end) r where upper(r ->> 'party') = v_party) then
      v_expected := v_expected + 1;
      if coalesce(trim(p_data -> (b ->> 'id') ->> 'text'), '') = ''
         and jsonb_array_length(coalesce(p_data -> (b ->> 'id') -> 'images', '[]'::jsonb)) = 0
         and jsonb_array_length(coalesce(p_data -> (b ->> 'id') -> 'files', '[]'::jsonb)) = 0 then
        v_pending := array_append(v_pending, v_party);
      end if;
    end if;
    if coalesce(b ->> 'ask', '') <> '' and p_data -> (b ->> 'id') -> 'check' = 'false'::jsonb then v_skip := true; end if;
  end loop;
  return jsonb_build_object('expected', v_expected, 'pending', to_jsonb(v_pending));
end;
$$;

-- Envoyer aux destinataires (brouillon → envoyée, à la date d'envoi choisie, aujourd'hui par défaut), ou relancer ceux qui n'ont pas répondu
create or replace function public.fqr_send_dated(p_id uuid, p_message text default '', p_sent date default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.fqr_items;
  v_kind text;
  v_example boolean;
  rec record;
  n integer := 0;
begin
  if auth.uid() is null then raise exception 'fqr_auth'; end if;
  select * into v from public.fqr_items where id = p_id for update;
  if not found then raise exception 'fqr_missing'; end if;
  if public.cprd_role(v.project_id) is null then raise exception 'fqr_forbidden'; end if;
  if v.replaced_by is not null then raise exception 'fqr_old'; end if;
  if v.status = 'closed' then raise exception 'fqr_closed'; end if;
  if jsonb_array_length(v.recipients) = 0 then raise exception 'fqr_no_recipient'; end if;
  v_kind := case when v.status = 'draft' then 'sent' else 'reminder' end;
  if v_kind = 'reminder' and exists (select 1 from public.fqr_mails where fqr_id = p_id and kind = 'reminder' and created_at > now() - interval '1 hour') then
    raise exception 'fqr_recent';
  end if;
  if v.status = 'draft' then
    update public.fqr_items
    set status = 'sent', version = version + 1, updated_at = now(),
        sent_at = case when p_sent is not null and p_sent <= current_date and p_sent >= current_date - 365
                       then (p_sent::timestamp + interval '12 hours') at time zone 'Europe/Paris' else now() end
    where id = p_id;
    -- Nouvel indice envoyé : les indices précédents de la FQR sont remplacés (masqués du registre, plus de réponse)
    update public.fqr_items set replaced_by = p_id, updated_at = now()
    where project_id = v.project_id and number = v.number and id <> p_id and replaced_by is null and created_at < v.created_at;
  end if;
  select coalesce(is_example, false) into v_example from public.projects where id = v.project_id;
  if v_example then return 0; end if;
  -- Relance : seulement les rôles dont la réponse attendue manque
  for rec in
    select lower(r ->> 'email') as email, upper(r ->> 'party') as party
    from jsonb_array_elements(v.recipients) r
    where v_kind = 'sent' or (public.fqr_pending(v.template, v.data, v.recipients) -> 'pending') ? upper(r ->> 'party')
  loop
    insert into public.fqr_mails (fqr_id, project_id, kind, to_email, message) values (p_id, v.project_id, v_kind, rec.email, left(coalesce(p_message, ''), 2000));
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.fqr_send_dated(uuid, text, date) from public, anon;
grant execute on function public.fqr_send_dated(uuid, text, date) to authenticated;

create or replace function public.fqr_send(p_id uuid, p_message text default '')
returns integer
language sql
security definer
set search_path = public
as $$ select public.fqr_send_dated(p_id, p_message, null) $$;
revoke all on function public.fqr_send(uuid, text) from public, anon;
grant execute on function public.fqr_send(uuid, text) to authenticated;

-- PDF de la fiche (déposé par l'équipe dans le dossier de la FQR) : joint aux e-mails d'envoi, de relance et de clôture
alter table public.fqr_items add column if not exists pdf text;
create or replace function public.fqr_set_pdf(p_id uuid, p_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.fqr_items;
begin
  select * into v from public.fqr_items where id = p_id;
  if not found then raise exception 'fqr_missing'; end if;
  if public.cprd_role(v.project_id) is null then raise exception 'fqr_forbidden'; end if;
  if p_path is not null and (p_path not like v.project_id::text || '/' || p_id::text || '/%' or char_length(p_path) > 300) then raise exception 'fqr_pdf'; end if;
  update public.fqr_items set pdf = p_path where id = p_id;
end;
$$;
revoke all on function public.fqr_set_pdf(uuid, text) from public, anon;
grant execute on function public.fqr_set_pdf(uuid, text) to authenticated;

-- Répondre dans un bloc « réponse » : un destinataire de ce rôle (ou l'équipe, pour reporter une réponse reçue autrement :
-- elle indique alors qui a répondu et quand). Texte, images, pièces jointes, case oui / non.
create or replace function public.fqr_answer(p_id uuid, p_block text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.fqr_items;
  v_party text;
  v_ask boolean;
  v_manager boolean;
  v_mine boolean;
  v_name text;
  v_images jsonb;
  v_files jsonb;
  v_val jsonb;
  v_was boolean;
  v_pend jsonb;
  v_all boolean;
  v_at timestamptz := now();
  v_by text;
  v_entered text;
begin
  if auth.uid() is null then raise exception 'fqr_auth'; end if;
  select * into v from public.fqr_items where id = p_id for update;
  if not found then raise exception 'fqr_missing'; end if;
  if v.replaced_by is not null then raise exception 'fqr_old'; end if;
  if v.status not in ('sent', 'answered') then raise exception 'fqr_closed'; end if;
  select upper(b ->> 'party'), coalesce(b ->> 'ask', '') <> '' into v_party, v_ask from jsonb_array_elements(coalesce(v.template -> 'blocks', '[]'::jsonb)) b
  where b ->> 'id' = p_block and b ->> 'type' = 'answer' limit 1;
  if v_party is null then raise exception 'fqr_block'; end if;
  v_manager := public.cprd_role(v.project_id) is not null;
  v_mine := v_party = any(public.fqr_my_parties(p_id));
  if not v_manager and not v_mine then raise exception 'fqr_forbidden'; end if;
  if jsonb_typeof(p_value) <> 'object' or pg_column_size(p_value) > 200000 then raise exception 'fqr_too_big'; end if;
  -- Images et pièces jointes : seulement celles déposées dans le dossier de cette FQR (ou d'un indice précédent :
  -- une réponse pré-remplie reprise d'un ancien indice garde ses images)
  select coalesce(jsonb_agg(i), '[]'::jsonb) into v_images
  from (select i from jsonb_array_elements_text(case when jsonb_typeof(p_value -> 'images') = 'array' then p_value -> 'images' else '[]'::jsonb end) i
        where char_length(i) <= 300 and split_part(i, '/', 1) = v.project_id::text
          and public.try_uuid(split_part(i, '/', 2)) in (select x.id from public.fqr_items x where x.project_id = v.project_id and x.number = v.number)
        limit 12) x;
  select coalesce(jsonb_agg(jsonb_build_object('path', x ->> 'path', 'name', left(coalesce(x ->> 'name', 'Pièce jointe'), 200),
                                               'size', case when coalesce(x ->> 'size', '') ~ '^\d{1,10}$' then (x ->> 'size')::bigint else 0 end)), '[]'::jsonb) into v_files
  from (select x from jsonb_array_elements(case when jsonb_typeof(p_value -> 'files') = 'array' then p_value -> 'files' else '[]'::jsonb end) x
        where jsonb_typeof(x) = 'object' and char_length(coalesce(x ->> 'path', '')) <= 300 and split_part(x ->> 'path', '/', 1) = v.project_id::text
          and public.try_uuid(split_part(x ->> 'path', '/', 2)) in (select y.id from public.fqr_items y where y.project_id = v.project_id and y.number = v.number)
        limit 12) y;
  select coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), pr.email, public.fqr_me()) || coalesce(' (' || nullif(pr.company_name, '') || ')', '')
    into v_name from public.profiles pr where pr.id = auth.uid();
  v_name := coalesce(v_name, public.fqr_me());
  v_by := v_name;
  -- Équipe qui reporte une réponse reçue : le nom de celui qui a répondu, la date de réception
  if v_manager and not v_mine then
    v_by := coalesce(nullif(left(trim(coalesce(p_value ->> 'by_name', '')), 120), ''), v_name);
    if coalesce(p_value ->> 'received', '') ~ '^\d{4}-\d{2}-\d{2}$' then v_at := (p_value ->> 'received')::date + time '12:00'; end if;
    v_entered := v_name;
  end if;
  v_was := v.data -> p_block -> 'check' = 'true'::jsonb;
  v_val := jsonb_strip_nulls(jsonb_build_object(
    'text', left(coalesce(p_value ->> 'text', ''), 20000),
    'images', v_images,
    'files', case when jsonb_array_length(v_files) > 0 then v_files end,
    'annex', (select jsonb_agg(a) from jsonb_array_elements_text(case when jsonb_typeof(p_value -> 'annex') = 'array' then p_value -> 'annex' else '[]'::jsonb end) a where v_images ? a),
    'check', case when v_ask and jsonb_typeof(p_value -> 'check') = 'boolean' then p_value -> 'check' end,
    'by', v_by,
    'by_email', case when v_entered is null then public.fqr_me() end,
    'entered_by', v_entered,
    'at', v_at));
  v.data := jsonb_set(case when jsonb_typeof(v.data) = 'object' then v.data else '{}'::jsonb end, array[p_block], v_val);
  -- Répondue quand chaque réponse attendue est là
  v_pend := public.fqr_pending(v.template, v.data, v.recipients);
  v_all := (v_pend ->> 'expected')::int > 0 and jsonb_array_length(v_pend -> 'pending') = 0;
  update public.fqr_items
  set data = v.data,
      status = case when v_all then 'answered' else 'sent' end,
      answered_at = case when v_all then coalesce(answered_at, now()) else null end,
      version = version + 1, updated_at = now()
  where id = p_id;
  if exists (select 1 from public.projects where id = v.project_id and coalesce(is_example, false)) then return; end if;
  -- Avis du client sollicité (case « oui ») : les rôles suivants sont prévenus
  if v_ask and v_val -> 'check' = 'true'::jsonb and not v_was then
    insert into public.fqr_mails (fqr_id, project_id, kind, to_email, data)
    select p_id, v.project_id, 'reminder', lower(r ->> 'email'), jsonb_build_object('opinion', true, 'from_party', v_party)
    from jsonb_array_elements(v.recipients) r
    where (v_pend -> 'pending') ? upper(r ->> 'party') and upper(r ->> 'party') <> v_party;
  end if;
  -- Prévenir l'auteur de la FQR quand un destinataire répond (une fois par heure au plus)
  if v_mine and not v_manager and v.created_by is not null
     and not exists (select 1 from public.fqr_mails where fqr_id = p_id and kind = 'answered' and created_at > now() - interval '1 hour') then
    insert into public.fqr_mails (fqr_id, project_id, kind, to_email, data)
    select p_id, v.project_id, 'answered', lower(u.email), jsonb_build_object('block', p_block, 'party', v_party, 'by', v_name)
    from auth.users u where u.id = v.created_by and u.email is not null;
  end if;
end;
$$;
revoke all on function public.fqr_answer(uuid, text, jsonb) from public, anon;
grant execute on function public.fqr_answer(uuid, text, jsonb) to authenticated;

-- Clôturer ou rouvrir
create or replace function public.fqr_set_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.fqr_items;
begin
  if auth.uid() is null then raise exception 'fqr_auth'; end if;
  select * into v from public.fqr_items where id = p_id for update;
  if not found then raise exception 'fqr_missing'; end if;
  if public.cprd_role(v.project_id) is null then raise exception 'fqr_forbidden'; end if;
  if p_status = 'closed' and v.status in ('sent', 'answered') then
    update public.fqr_items set status = 'closed', closed_at = now(), version = version + 1, updated_at = now() where id = p_id;
  elsif p_status = 'open' and v.status = 'closed' then
    update public.fqr_items set status = case when answered_at is not null then 'answered' else 'sent' end, closed_at = null, version = version + 1, updated_at = now() where id = p_id;
  else
    raise exception 'fqr_status';
  end if;
end;
$$;
revoke all on function public.fqr_set_status(uuid, text) from public, anon;
grant execute on function public.fqr_set_status(uuid, text) to authenticated;

-- Fiche finale (clôture) envoyée aux destinataires et aux copies
alter table public.fqr_mails drop constraint if exists fqr_mails_kind_check;
alter table public.fqr_mails add constraint fqr_mails_kind_check check (kind in ('sent', 'reminder', 'answered', 'closed'));

-- Clôturer, et envoyer la fiche finale à tous les destinataires (copies comprises) si demandé
create or replace function public.fqr_close(p_id uuid, p_notify boolean default false)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.fqr_items;
  v_n integer := 0;
begin
  perform public.fqr_set_status(p_id, 'closed');
  if not p_notify then return 0; end if;
  select * into v from public.fqr_items where id = p_id;
  if exists (select 1 from public.projects where id = v.project_id and coalesce(is_example, false)) then return 0; end if;
  insert into public.fqr_mails (fqr_id, project_id, kind, to_email)
  select distinct p_id, v.project_id, 'closed', lower(r ->> 'email') from jsonb_array_elements(v.recipients) r where coalesce(r ->> 'email', '') <> '';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.fqr_close(uuid, boolean) from public, anon;
grant execute on function public.fqr_close(uuid, boolean) to authenticated;

-- Nouvel indice : la question reprise en brouillon (indice suivant), sans les réponses ; l'ancien indice reste, remplacé
create or replace function public.fqr_new_indice(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.fqr_items;
  v_id uuid;
  v_ind text;
begin
  if auth.uid() is null then raise exception 'fqr_auth'; end if;
  select * into v from public.fqr_items where id = p_id for update;
  if not found then raise exception 'fqr_missing'; end if;
  if public.cprd_role(v.project_id) is null then raise exception 'fqr_forbidden'; end if;
  if v.replaced_by is not null or v.status = 'draft' then raise exception 'fqr_status'; end if;
  -- Un indice suivant déjà en brouillon : on le reprend (l'indice envoyé reste actif jusqu'à l'envoi du suivant)
  select id into v_id from public.fqr_items
  where project_id = v.project_id and number = v.number and status = 'draft' and replaced_by is null and id <> p_id
  order by created_at desc limit 1;
  if v_id is not null then return v_id; end if;
  v_ind := case when v.indice ~ '^\d+$' then (v.indice::int + 1)::text
                when v.indice ~ '^[A-Ya-y]$' then chr(ascii(upper(v.indice)) + 1)
                else left(v.indice || '2', 8) end;
  insert into public.fqr_items (project_id, number, indice, subject, template, data, recipients, copies)
  values (v.project_id, v.number, v_ind, v.subject, v.template,
          -- sans les réponses, sans les mentions « modifié le » ni la date du visa (celle du nouvel envoi)
          coalesce((select jsonb_object_agg(k, case when jsonb_typeof(val) <> 'object' then val
                                                    when exists (select 1 from jsonb_array_elements(coalesce(v.template -> 'blocks', '[]'::jsonb)) b where b ->> 'id' = e.k and b ->> 'type' = 'sign') then val - 'edited' - 'at'
                                                    else val - 'edited' end)
                    from jsonb_each(v.data) e(k, val)
                    where not exists (select 1 from jsonb_array_elements(coalesce(v.template -> 'blocks', '[]'::jsonb)) b where b ->> 'id' = e.k and b ->> 'type' = 'answer')), '{}'::jsonb),
          v.recipients, v.copies)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.fqr_new_indice(uuid) from public, anon;
grant execute on function public.fqr_new_indice(uuid) to authenticated;

-- Supprimer un brouillon
create or replace function public.fqr_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.fqr_items;
begin
  select * into v from public.fqr_items where id = p_id for update;
  if not found then raise exception 'fqr_missing'; end if;
  if public.cprd_role(v.project_id) is null then raise exception 'fqr_forbidden'; end if;
  if v.status <> 'draft' then raise exception 'fqr_status'; end if;
  update public.fqr_items set replaced_by = null where replaced_by = p_id;
  delete from public.fqr_items where id = p_id;
end;
$$;
revoke all on function public.fqr_delete(uuid) from public, anon;
grant execute on function public.fqr_delete(uuid) to authenticated;

-- Images et logos : <projet>/<fqr>/… (équipe du projet et destinataires de la FQR) ; tpl/<compte>/… (logos des modèles)
insert into storage.buckets (id, name, public, file_size_limit)
values ('fqr-files', 'fqr-files', false, 15728640)
on conflict (id) do nothing;

create or replace function public.fqr_file_can(p_project uuid, p_item uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_project is not null and (
    public.cprd_role(p_project) is not null
    or (p_item is not null and exists (select 1 from public.fqr_items f where f.id = p_item and f.project_id = p_project)
        and cardinality(public.fqr_my_parties(p_item)) > 0))
$$;
revoke all on function public.fqr_file_can(uuid, uuid) from public, anon;
grant execute on function public.fqr_file_can(uuid, uuid) to authenticated;

drop policy if exists fqr_files_read on storage.objects;
create policy fqr_files_read on storage.objects for select to authenticated
  using (bucket_id = 'fqr-files' and (
    ((storage.foldername(name))[1] = 'tpl' and (storage.foldername(name))[2] = auth.uid()::text)
    or public.fqr_file_can(public.try_uuid((storage.foldername(name))[1]), public.try_uuid((storage.foldername(name))[2]))));
drop policy if exists fqr_files_insert on storage.objects;
create policy fqr_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'fqr-files' and (
    ((storage.foldername(name))[1] = 'tpl' and (storage.foldername(name))[2] = auth.uid()::text)
    or public.fqr_file_can(public.try_uuid((storage.foldername(name))[1]), public.try_uuid((storage.foldername(name))[2]))));

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('fqr-mail-flush', '* * * * *', 'select public.fqr_mail_flush()');
  end if;
exception when others then null;
end
$cron$;

-- ─── Connecteur Claude (MCP) : réglages, journal sans contenu, confirmation d'envoi ───────────────────
-- Le connecteur agit avec le jeton de l'utilisateur (mêmes droits que dans l'appli), sans suppression.
-- Réservé pour l'instant à l'administrateur ; en lecture seule tant qu'il ne l'a pas ouvert à l'écriture.
create table if not exists public.mcp_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  read_only boolean not null default true,
  blocked boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.mcp_settings enable row level security;
-- Comptes autorisés à utiliser le connecteur en plus de l'administrateur (accordé en base, compte par compte)
alter table public.mcp_settings add column if not exists allowed boolean not null default false;

create or replace function public.mcp_allowed()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() or exists (select 1 from public.mcp_settings where user_id = auth.uid() and allowed)
$$;
revoke all on function public.mcp_allowed() from public, anon;
grant execute on function public.mcp_allowed() to authenticated;

create table if not exists public.mcp_usage_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  tool text not null,
  status text not null,
  write boolean not null default false,
  duration_ms integer not null default 0,
  target_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists mcp_usage_log_user_idx on public.mcp_usage_log (user_id, created_at desc);
alter table public.mcp_usage_log enable row level security;

create table if not exists public.mcp_send_tokens (
  token_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  fqr_id uuid not null references public.fqr_items (id) on delete cascade,
  version integer not null,
  message text not null default '',
  sent_on date,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.mcp_send_tokens enable row level security;

create or replace function public.mcp_read_only()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select read_only from public.mcp_settings where user_id = auth.uid()), true)
$$;
revoke all on function public.mcp_read_only() from public, anon;
grant execute on function public.mcp_read_only() to authenticated;

create or replace function public.mcp_set_read_only(_on boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.mcp_allowed() then raise exception 'MCP_RESERVED'; end if;
  insert into public.mcp_settings (user_id, read_only) values (auth.uid(), coalesce(_on, true))
  on conflict (user_id) do update set read_only = excluded.read_only, updated_at = now();
end;
$$;
revoke all on function public.mcp_set_read_only(boolean) from public, anon;
grant execute on function public.mcp_set_read_only(boolean) to authenticated;

-- Débit : secondes à attendre (0 = passez) ; -1 compte bloqué ; -2 connecteur réservé (pas administrateur)
create or replace function public.mcp_rate_hit(_write boolean)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_min integer;
  v_wmin integer;
  v_whour integer;
begin
  if auth.uid() is null then raise exception 'MCP_AUTH'; end if;
  if not public.mcp_allowed() then return -2; end if;
  if exists (select 1 from public.mcp_settings where user_id = auth.uid() and blocked) then return -1; end if;
  select count(*) filter (where created_at > now() - interval '1 minute'),
         count(*) filter (where write and created_at > now() - interval '1 minute'),
         count(*) filter (where write)
  into v_min, v_wmin, v_whour
  from public.mcp_usage_log where user_id = auth.uid() and created_at > now() - interval '1 hour';
  if v_min >= 60 then return 30; end if;
  if _write and v_wmin >= 20 then return 30; end if;
  if _write and v_whour >= 200 then return 600; end if;
  return 0;
end;
$$;
revoke all on function public.mcp_rate_hit(boolean) from public, anon;
grant execute on function public.mcp_rate_hit(boolean) to authenticated;

create or replace function public.mcp_log(_tool text, _status text, _duration_ms integer, _write boolean default false, _target uuid default null)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.mcp_usage_log (user_id, tool, status, write, duration_ms, target_id)
  select auth.uid(), left(_tool, 60), left(_status, 20), coalesce(_write, false), greatest(0, least(coalesce(_duration_ms, 0), 600000)), _target
  where auth.uid() is not null
$$;
revoke all on function public.mcp_log(text, text, integer, boolean, uuid) from public, anon;
grant execute on function public.mcp_log(text, text, integer, boolean, uuid) to authenticated;

-- Appels réussis d'un outil sur les dernières heures (plafonds : brouillons, dépôts, envois)
create or replace function public.mcp_count(_tool text, _hours integer)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int from public.mcp_usage_log
  where user_id = auth.uid() and tool = _tool and status = 'ok' and created_at > now() - make_interval(hours => greatest(1, least(_hours, 48)))
$$;
revoke all on function public.mcp_count(text, integer) from public, anon;
grant execute on function public.mcp_count(text, integer) to authenticated;

-- Page Profil › Connecter Claude : réglage, dernières actions, compteurs du jour
create or replace function public.mcp_status(_limit integer default 5)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'allowed', public.mcp_allowed(),
    'read_only', public.mcp_read_only(),
    'last_used', (select max(created_at) from public.mcp_usage_log where user_id = auth.uid()),
    'drafts_today', (select count(*) from public.mcp_usage_log where user_id = auth.uid() and tool = 'create_fqr_draft' and status = 'ok' and created_at > now() - interval '24 hours'),
    'sends_today', (select count(*) from public.mcp_usage_log where user_id = auth.uid() and tool = 'send_fqr' and status = 'ok' and created_at > now() - interval '24 hours'),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('at', l.created_at, 'tool', l.tool, 'status', l.status, 'write', l.write,
                 'fqr', (select jsonb_build_object('id', f.id, 'number', f.number, 'indice', f.indice) from public.fqr_items f where f.id = l.target_id)) order by l.created_at desc), '[]'::jsonb)
               from (select * from public.mcp_usage_log where user_id = auth.uid() order by created_at desc limit greatest(1, least(coalesce(_limit, 5), 100))) l))
$$;
revoke all on function public.mcp_status(integer) from public, anon;
grant execute on function public.mcp_status(integer) to authenticated;

-- Envoi d'une FQR par le connecteur, en deux temps : préparation (jeton court lié à la version de la fiche,
-- au message et à la date), puis envoi avec ce jeton. Toute modification entre les deux annule le jeton.
-- L'envoi n'accepte qu'un brouillon : il ne peut jamais devenir une relance.
create or replace function public.fqr_mcp_prepare(p_id uuid, p_message text default '', p_sent date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.fqr_items;
  v_token text;
begin
  if auth.uid() is null then raise exception 'fqr_auth'; end if;
  if public.mcp_read_only() then raise exception 'MCP_READ_ONLY'; end if;
  select * into v from public.fqr_items where id = p_id;
  if not found then raise exception 'fqr_missing'; end if;
  if public.cprd_role(v.project_id) is null then raise exception 'fqr_forbidden'; end if;
  if v.replaced_by is not null or v.status <> 'draft' then raise exception 'fqr_status'; end if;
  if jsonb_array_length(v.recipients) = 0 then raise exception 'fqr_no_recipient'; end if;
  if p_sent is not null and (p_sent > current_date or p_sent < current_date - 365) then raise exception 'MCP_DATE'; end if;
  delete from public.mcp_send_tokens where (user_id = auth.uid() and fqr_id = p_id and used_at is null) or expires_at < now() - interval '7 days';
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.mcp_send_tokens (token_hash, user_id, fqr_id, version, message, sent_on, expires_at)
  values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), auth.uid(), p_id, v.version, left(coalesce(p_message, ''), 2000), p_sent, now() + interval '15 minutes');
  return jsonb_build_object('token', v_token, 'version', v.version, 'expires_in_s', 900);
end;
$$;
revoke all on function public.fqr_mcp_prepare(uuid, text, date) from public, anon;
grant execute on function public.fqr_mcp_prepare(uuid, text, date) to authenticated;

create or replace function public.fqr_mcp_send(p_id uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.mcp_send_tokens;
  v public.fqr_items;
  n integer;
begin
  if auth.uid() is null then raise exception 'fqr_auth'; end if;
  if public.mcp_read_only() then raise exception 'MCP_READ_ONLY'; end if;
  select * into t from public.mcp_send_tokens
  where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') and user_id = auth.uid() and fqr_id = p_id for update;
  if not found then raise exception 'MCP_TOKEN'; end if;
  if t.used_at is not null then return jsonb_build_object('already', true, 'mails', 0); end if;
  if t.expires_at < now() then raise exception 'MCP_TOKEN_EXPIRED'; end if;
  select * into v from public.fqr_items where id = p_id for update;
  if not found then raise exception 'fqr_missing'; end if;
  if v.status <> 'draft' or v.replaced_by is not null then raise exception 'fqr_status'; end if;
  if v.version <> t.version then raise exception 'MCP_CHANGED'; end if;
  if (select count(*) from public.mcp_send_tokens where user_id = auth.uid() and used_at > now() - interval '24 hours') >= 10 then raise exception 'MCP_SEND_CAP'; end if;
  n := public.fqr_send_dated(p_id, t.message, t.sent_on);
  update public.mcp_send_tokens set used_at = now() where token_hash = t.token_hash;
  return jsonb_build_object('already', false, 'mails', n);
end;
$$;
revoke all on function public.fqr_mcp_send(uuid, text) from public, anon;
grant execute on function public.fqr_mcp_send(uuid, text) to authenticated;

-- ─── Connecteur Claude : relances (FQR et CPRD), en deux temps ────────────────────────────────────────
-- Préparation : on fige la liste (fiche, version, adresses) et le message sous un jeton de 15 minutes.
-- Envoi : chaque ligne est revérifiée ; celle qui a changé entre-temps est sautée, les autres partent.
create table if not exists public.mcp_remind_tokens (
  token_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  items jsonb not null,
  message text not null default '',
  expires_at timestamptz not null,
  used_at timestamptz,
  sent_count integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.mcp_remind_tokens enable row level security;

-- Une ligne à relancer : état actuel, adresses et motif de refus éventuel (null : elle peut partir)
create or replace function public.mcp_remind_item(p_kind text, p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  f public.fqr_items;
  s public.cprd_sheets;
  v_reason text;
  v_to jsonb;
begin
  if p_kind = 'fqr' then
    select x.* into f from public.fqr_items x join public.projects p on p.id = x.project_id and p.deleted_at is null and not coalesce(p.is_example, false) where x.id = p_id;
    if not found or public.cprd_role(f.project_id) is null then return jsonb_build_object('kind', 'fqr', 'id', p_id, 'reason', 'forbidden'); end if;
    select coalesce(jsonb_agg(distinct lower(r ->> 'email')), '[]'::jsonb) into v_to
    from jsonb_array_elements(f.recipients) r
    where (public.fqr_pending(f.template, f.data, f.recipients) -> 'pending') ? upper(r ->> 'party');
    v_reason := case
      when f.replaced_by is not null then 'old'
      when f.status = 'draft' then 'draft'
      when f.status <> 'sent' or jsonb_array_length(v_to) = 0 then 'answered'
      when f.reopened_at is not null then 'reopened'
      when exists (select 1 from public.fqr_mails m where m.fqr_id = p_id and m.kind in ('sent', 'reminder') and m.created_at > now() - interval '1 hour') then 'recent'
    end;
    return jsonb_build_object('kind', 'fqr', 'id', p_id, 'mark', f.version::text || ':' || md5(v_to::text), 'to', v_to, 'reason', v_reason);
  elsif p_kind = 'cprd' then
    select x.* into s from public.cprd_sheets x join public.projects p on p.id = x.project_id and p.deleted_at is null and not coalesce(p.is_example, false) where x.id = p_id;
    if not found or not public.cprd_is_owner(p_id) then return jsonb_build_object('kind', 'cprd', 'id', p_id, 'reason', 'forbidden'); end if;
    -- Mêmes adresses que l'e-mail : contacts et comptes qui ont rejoint, sauf ceux qui ont coupé ces messages
    select coalesce(jsonb_agg(distinct e), '[]'::jsonb) into v_to
    from (select lower(trim(c)) as e from unnest(s.contacts) c
          union select lower(u.email) from public.cprd_members m join auth.users u on u.id = m.user_id where m.sheet_id = p_id) t
    where coalesce(e, '') <> '' and not exists (
      select 1 from jsonb_array_elements(coalesce(s.people, '[]'::jsonb)) p
      where lower(p ->> 'email') = t.e and (p ->> 'notify' = 'none'
        or (p ->> 'notify' = 'key' and exists (select 1 from public.cprd_members m where m.sheet_id = p_id))));
    v_reason := case
      when s.status = 'proposed' then 'proposed'
      when jsonb_array_length(v_to) = 0 then 'no_contact'
      when exists (select 1 from public.cprd_mails m where m.sheet_id = p_id and m.kind in ('invite', 'point', 'weekly')
                   and m.status in ('queued', 'sending', 'sent') and m.created_at > now() - interval '1 hour') then 'recent'
    end;
    return jsonb_build_object('kind', 'cprd', 'id', p_id, 'mark', s.version::text || ':' || s.status || ':' || md5(v_to::text), 'to', v_to, 'reason', v_reason,
                              'invite', not exists (select 1 from public.cprd_members m where m.sheet_id = p_id));
  end if;
  return jsonb_build_object('kind', p_kind, 'id', p_id, 'reason', 'forbidden');
end;
$$;
revoke all on function public.mcp_remind_item(text, uuid) from public, anon, authenticated;

create or replace function public.mcp_remind_prepare(p_fqr uuid[], p_cprd uuid[], p_message text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_all jsonb;
  v_ready jsonb;
  v_left integer;
  v_token text;
begin
  if auth.uid() is null then raise exception 'MCP_AUTH'; end if;
  if not public.mcp_allowed() then raise exception 'MCP_RESERVED'; end if;
  if public.mcp_read_only() then raise exception 'MCP_READ_ONLY'; end if;
  if coalesce(cardinality(p_fqr), 0) + coalesce(cardinality(p_cprd), 0) not between 1 and 20 then raise exception 'MCP_REMIND_COUNT'; end if;
  select coalesce(jsonb_agg(public.mcp_remind_item(k, id)), '[]'::jsonb) into v_all
  from (select distinct 'fqr' as k, x as id from unnest(p_fqr) x union all select distinct 'cprd', x from unnest(p_cprd) x) t;
  select coalesce(jsonb_agg(i), '[]'::jsonb) into v_ready from jsonb_array_elements(v_all) i where i ->> 'reason' is null;
  select 30 - coalesce(sum(sent_count), 0) into v_left from public.mcp_remind_tokens where user_id = auth.uid() and used_at > now() - interval '24 hours';
  if jsonb_array_length(v_ready) > v_left then raise exception 'MCP_REMIND_CAP'; end if;
  -- Un seul récapitulatif valable à la fois : le précédent est annulé
  delete from public.mcp_remind_tokens where (user_id = auth.uid() and used_at is null) or created_at < now() - interval '7 days';
  if jsonb_array_length(v_ready) > 0 then
    v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.mcp_remind_tokens (token_hash, user_id, items, message, expires_at)
    values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), auth.uid(), v_ready, left(coalesce(p_message, ''), 2000), now() + interval '15 minutes');
  end if;
  return jsonb_build_object('token', v_token, 'items', v_all, 'expires_in_s', 900);
end;
$$;
revoke all on function public.mcp_remind_prepare(uuid[], uuid[], text) from public, anon;
grant execute on function public.mcp_remind_prepare(uuid[], uuid[], text) to authenticated;

create or replace function public.mcp_remind_send(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.mcp_remind_tokens;
  i jsonb;
  c jsonb;
  r jsonb;
  v_id uuid;
  v_reason text;
  v_left integer;
  v_out jsonb := '[]'::jsonb;
  n integer := 0;
begin
  if auth.uid() is null then raise exception 'MCP_AUTH'; end if;
  if not public.mcp_allowed() then raise exception 'MCP_RESERVED'; end if;
  if public.mcp_read_only() then raise exception 'MCP_READ_ONLY'; end if;
  perform pg_advisory_xact_lock(hashtext('mcp_remind:' || auth.uid()::text));
  select * into t from public.mcp_remind_tokens
  where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') and user_id = auth.uid() for update;
  if not found then raise exception 'MCP_TOKEN'; end if;
  if t.used_at is not null then return jsonb_build_object('already', true, 'sent', 0, 'items', '[]'::jsonb); end if;
  if t.expires_at < now() then raise exception 'MCP_TOKEN_EXPIRED'; end if;
  select 30 - coalesce(sum(sent_count), 0) into v_left from public.mcp_remind_tokens where user_id = auth.uid() and used_at > now() - interval '24 hours';
  if jsonb_array_length(t.items) > v_left then raise exception 'MCP_REMIND_CAP'; end if;
  for i in select x from jsonb_array_elements(t.items) x loop
    v_id := (i ->> 'id')::uuid;
    if i ->> 'kind' = 'fqr' then perform 1 from public.fqr_items where id = v_id for update;
    else perform 1 from public.cprd_sheets where id = v_id for update; end if;
    c := public.mcp_remind_item(i ->> 'kind', v_id);
    v_reason := c ->> 'reason';
    if v_reason is null and (c ->> 'mark' is distinct from i ->> 'mark' or c ->> 'invite' is distinct from i ->> 'invite') then v_reason := 'changed'; end if;
    if v_reason is null then
      begin
        if i ->> 'kind' = 'fqr' then
          if public.fqr_send_dated(v_id, t.message) = 0 then v_reason := 'answered'; end if;
        else
          r := public.cprd_send(array[v_id], t.message);
          if (r ->> 'sent')::int = 0 then v_reason := coalesce(r -> 'skipped' -> 0 ->> 'reason', 'error'); end if;
        end if;
      exception when others then
        v_reason := case when sqlerrm = 'fqr_recent' then 'recent' else 'error' end;
      end;
    end if;
    if v_reason is null then n := n + 1; end if;
    v_out := v_out || jsonb_build_object('kind', i ->> 'kind', 'id', v_id, 'sent', v_reason is null, 'reason', v_reason, 'to', c -> 'to');
  end loop;
  update public.mcp_remind_tokens set used_at = now(), sent_count = n where token_hash = t.token_hash;
  return jsonb_build_object('already', false, 'sent', n, 'items', v_out);
end;
$$;
revoke all on function public.mcp_remind_send(text) from public, anon;
grant execute on function public.mcp_remind_send(text) to authenticated;

-- ─── Fichiers d'une offre et commentaires par ligne ─────────────────────────
-- offers.files = [{ kind: 'devis' | 'notice', path, name, size, mime, at }] : plusieurs devis et notices par offre.
-- tech_note reste rempli avec la première notice PDF (jointe à l'e-mail de copie).
alter table public.offers add column if not exists files jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'offers_files_check') then
    alter table public.offers add constraint offers_files_check check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 40);
  end if;
end $$;

-- Commentaire interne sur une ligne de l'offre (item_id = ligne de la DPGF ; null = sur l'offre entière), avec pièces
alter table public.offer_comments add column if not exists item_id text;
alter table public.offer_comments add column if not exists files jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'offer_comments_files_check') then
    alter table public.offer_comments add constraint offer_comments_files_check
      check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 12 and length(coalesce(item_id, '')) <= 100);
  end if;
end $$;

update storage.buckets set file_size_limit = 26214400, allowed_mime_types = array[
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
where id = 'offer-files';
