-- ============================================================================
-- FISA — plateforme d'adhésion à l'assistance médicale internationale
-- Base de données Supabase (projet ffegjzrkwqyxtuosluzq)
-- ----------------------------------------------------------------------------
-- À exécuter UNE FOIS : Supabase → SQL Editor → New query → coller → Run.
-- Script idempotent : peut être relancé sans risque.
--
-- Sécurité : toutes les tables sont privées (RLS, aucun droit anon/authenticated).
-- Le site n'accède aux données que par deux fonctions RPC « security definer » :
--   fisa_public(p_action, p_payload)                → site public
--   fisa_admin (p_token, p_action, p_payload)       → administration (jeton 12 h)
-- Mots de passe hachés en bcrypt (pgcrypto). Photos dans le bucket privé fisa-docs.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. TABLES
-- ---------------------------------------------------------------------------
create table if not exists public.fisa_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.fisa_admin_users (
  id bigserial primary key,
  email text not null unique,
  name text not null,
  role text not null default 'agent' check (role in ('super_admin', 'admin', 'agent')),
  active boolean not null default true,
  password_hash text not null,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists public.fisa_admin_sessions (
  token_hash text primary key,
  user_id bigint not null references public.fisa_admin_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists public.fisa_applications (
  id bigserial primary key,
  reference text not null unique,
  access_hash text not null,
  lang text not null default 'fr',
  status text not null default 'received'
    check (status in ('received', 'verification', 'awaiting_payment', 'payment_review', 'info_requested', 'approved', 'rejected')),
  last_name text not null,
  first_name text not null,
  birth_date date,
  country text not null,
  phone text not null,
  email text not null,
  travel_countries text not null default '',
  emergency_name text not null default '',
  emergency_phone text not null default '',
  consent boolean not null default false,
  member_no text,
  member_code text,
  member_issued_at date,
  member_valid_from date,
  member_valid_until date,
  member_card_status text not null default 'valid'
    check (member_card_status in ('valid', 'invalid')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  status_updated_at timestamptz not null default now()
);
create index if not exists fisa_applications_created_idx on public.fisa_applications (created_at desc);

create table if not exists public.fisa_history (
  id bigserial primary key,
  application_id bigint not null references public.fisa_applications(id) on delete cascade,
  status text not null,
  public_message text not null default '',
  actor_label text not null default '',
  origin text not null default 'public',
  created_at timestamptz not null default now()
);
create index if not exists fisa_history_app_idx on public.fisa_history (application_id);

create table if not exists public.fisa_documents (
  id bigserial primary key,
  application_id bigint not null references public.fisa_applications(id) on delete cascade,
  kind text not null default 'photo',
  original_name text not null default '',
  stored_name text not null default '',
  storage_path text not null,
  mime text not null default 'application/octet-stream',
  size bigint not null default 0,
  uploaded_at timestamptz not null default now()
);
create index if not exists fisa_documents_app_idx on public.fisa_documents (application_id);

create table if not exists public.fisa_notes (
  id bigserial primary key,
  application_id bigint not null references public.fisa_applications(id) on delete cascade,
  author_id bigint,
  author_name text not null default '',
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists fisa_notes_app_idx on public.fisa_notes (application_id);

create table if not exists public.fisa_notifications (
  id bigserial primary key,
  application_id bigint not null references public.fisa_applications(id) on delete cascade,
  template_key text not null default '',
  to_email text not null default '',
  subject text not null default '',
  body text not null default '',
  status text not null default 'queued',
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create table if not exists public.fisa_logs (
  id bigserial primary key,
  actor_email text not null default '',
  action text not null default '',
  entity text not null default '',
  entity_id text not null default '',
  details text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fisa_logs_created_idx on public.fisa_logs (created_at desc);

create table if not exists public.fisa_partners (
  id bigserial primary key,
  kind text not null default 'bank' check (kind in ('bank', 'medical')),
  name text not null,
  country text not null default '',
  city text not null default '',
  info text not null default '',
  website text not null default '',
  logo_data text not null default '',
  official boolean not null default false,
  active boolean not null default true,
  sort int not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists public.fisa_backups (
  name text primary key,
  created_at timestamptz not null default now(),
  trigger_kind text not null default 'manual'
);

-- ---------------------------------------------------------------------------
-- 2. SÉCURITÉ : RLS + aucun droit direct
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'fisa_settings', 'fisa_admin_users', 'fisa_admin_sessions', 'fisa_applications', 'fisa_history',
    'fisa_documents', 'fisa_notes', 'fisa_notifications', 'fisa_logs', 'fisa_partners', 'fisa_backups'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end $$;

revoke all on all sequences in schema public from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. FONCTIONS UTILITAIRES (privées)
-- ---------------------------------------------------------------------------
create or replace function public.fisa_random_code(p_len int) returns text
language plpgsql volatile set search_path = public, extensions as $fn$
declare
  v_alpha constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_out text := '';
  i int;
begin
  for i in 1..p_len loop
    v_out := v_out || substr(v_alpha, (get_byte(gen_random_bytes(1), 0) % length(v_alpha)) + 1, 1);
  end loop;
  return v_out;
end $fn$;

create or replace function public.fisa_deny(p_key text, p_status int default 400) returns jsonb
language sql immutable as $fn$
  select jsonb_build_object('ok', false, 'error', p_key, 'status', p_status);
$fn$;

create or replace function public.fisa_perms(p_role text) returns text[]
language sql immutable as $fn$
  select case p_role
    when 'super_admin' then array['applications', 'partners', 'settings', 'logs', 'users']
    when 'admin' then array['applications', 'partners', 'settings', 'logs']
    when 'agent' then array['applications']
    else array[]::text[]
  end;
$fn$;

create or replace function public.fisa_sv(p_key text) returns text
language sql stable security definer set search_path = public, extensions as $fn$
  select coalesce((select value from public.fisa_settings where key = p_key), '');
$fn$;

create or replace function public.fisa_setting_lang(p_lang text, p_key text) returns text
language plpgsql stable security definer set search_path = public, extensions as $fn$
declare v text;
begin
  if p_lang is not null and p_lang <> 'fr' then
    select value into v from public.fisa_settings where key = p_key || '__' || p_lang;
    if v is not null and btrim(v) <> '' then return v; end if;
  end if;
  select value into v from public.fisa_settings where key = p_key;
  return coalesce(v, '');
end $fn$;

create or replace function public.fisa_log(p_actor text, p_action text, p_entity text, p_entity_id text, p_details jsonb default '{}'::jsonb) returns void
language plpgsql volatile security definer set search_path = public, extensions as $fn$
begin
  insert into public.fisa_logs (actor_email, action, entity, entity_id, details)
  values (coalesce(p_actor, 'système'), coalesce(p_action, ''), coalesce(p_entity, ''), coalesce(p_entity_id, ''),
          case when p_details is null or p_details = '{}'::jsonb then '' else left(p_details::text, 2000) end);
  delete from public.fisa_logs where id not in (select id from public.fisa_logs order by id desc limit 1000);
end $fn$;

create or replace function public.fisa_safe_user(u public.fisa_admin_users) returns jsonb
language sql immutable as $fn$
  select jsonb_build_object(
    'id', u.id, 'email', u.email, 'name', u.name, 'role', u.role, 'active', u.active,
    'created_at', u.created_at, 'last_login_at', u.last_login_at
  );
$fn$;

create or replace function public.fisa_queue_notification(p_app_id bigint, p_kind text, p_message text) returns void
language plpgsql volatile security definer set search_path = public, extensions as $fn$
declare a public.fisa_applications%rowtype;
begin
  select * into a from public.fisa_applications where id = p_app_id;
  if a.id is null then return; end if;
  insert into public.fisa_notifications (application_id, template_key, to_email, subject, body, status)
  values (p_app_id, coalesce(p_kind, ''), a.email, a.reference, coalesce(p_message, ''), 'queued');
end $fn$;

create or replace function public.fisa_public_content(p_lang text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $fn$
declare v_lang text := case when p_lang in ('fr', 'it', 'en', 'pt', 'es') then p_lang else 'fr' end;
begin
  return jsonb_build_object(
    'lang', v_lang,
    'langs', jsonb_build_array('fr', 'it', 'en', 'pt', 'es'),
    'default_lang', 'fr',
    'brand', jsonb_build_object('name', 'FISA', 'full', 'FISA · Assistance médicale internationale', 'partner', ''),
    'home', jsonb_build_object(
      'title', fisa_setting_lang(v_lang, 'home_title'),
      'intro', fisa_setting_lang(v_lang, 'home_intro'),
      'adhesion_title', fisa_setting_lang(v_lang, 'adhesion_title'),
      'adhesion_text', fisa_setting_lang(v_lang, 'adhesion_text')
    ),
    'fee', jsonb_build_object(
      'amount', coalesce(nullif(fisa_sv('fee_amount'), ''), '3700'),
      'currency', coalesce(nullif(fisa_sv('fee_currency'), ''), 'EUR')
    ),
    'contact', jsonb_build_object(
      'email', coalesce(nullif(fisa_sv('contact_email'), ''), 'contact@fisa-assistance.eu'),
      'phone', fisa_sv('contact_phone'),
      'address', fisa_sv('contact_address')
    ),
    'logo', coalesce(nullif(fisa_sv('logo_data'), ''), 'assets/images/fisa-logo.svg')
  );
end $fn$;

create or replace function public.fisa_settings_payload() returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $fn$
declare
  v_keys constant text[] := array[
    'contact_email', 'contact_phone', 'contact_address', 'fee_amount', 'fee_currency',
    'home_title', 'home_title__it', 'home_title__en', 'home_title__pt', 'home_title__es',
    'home_intro', 'home_intro__it', 'home_intro__en', 'home_intro__pt', 'home_intro__es',
    'adhesion_title', 'adhesion_title__it', 'adhesion_title__en', 'adhesion_title__pt', 'adhesion_title__es',
    'adhesion_text', 'adhesion_text__it', 'adhesion_text__en', 'adhesion_text__pt', 'adhesion_text__es'
  ];
  v jsonb;
  k text;
begin
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v
  from public.fisa_settings where key = any(v_keys);
  foreach k in array v_keys loop
    if not (v ? k) then v := v || jsonb_build_object(k, ''); end if;
  end loop;
  v := v || jsonb_build_object(
    'contact_email', coalesce(nullif(v->>'contact_email', ''), 'contact@fisa-assistance.eu'),
    'fee_amount', coalesce(nullif(v->>'fee_amount', ''), '3700'),
    'fee_currency', coalesce(nullif(v->>'fee_currency', ''), 'EUR'),
    'logo_url', coalesce(nullif(fisa_sv('logo_data'), ''), 'assets/images/fisa-logo.svg'),
    'logo_custom', (fisa_sv('logo_data') <> '')
  );
  return v;
end $fn$;

create or replace function public.fisa_content_texts() returns jsonb
language sql stable security definer set search_path = public, extensions as $fn$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  from public.fisa_settings
  where key in ('home_title', 'home_title__it', 'home_title__en', 'home_title__pt', 'home_title__es',
                'home_intro', 'home_intro__it', 'home_intro__en', 'home_intro__pt', 'home_intro__es',
                'adhesion_title', 'adhesion_title__it', 'adhesion_title__en', 'adhesion_title__pt', 'adhesion_title__es',
                'adhesion_text', 'adhesion_text__it', 'adhesion_text__en', 'adhesion_text__pt', 'adhesion_text__es');
$fn$;

create or replace function public.fisa_tracking_payload(p_app_id bigint) returns jsonb
language sql stable security definer set search_path = public, extensions as $fn$
  select jsonb_build_object(
    'reference', a.reference,
    'first_name', a.first_name,
    'last_name', a.last_name,
    'birth_date', a.birth_date,
    'country', a.country,
    'phone', a.phone,
    'email', a.email,
    'emergency_name', a.emergency_name,
    'emergency_phone', a.emergency_phone,
    'status', a.status,
    'lang', a.lang,
    'submitted_at', a.created_at,
    'status_updated_at', a.status_updated_at,
    'member', case when a.member_no is null then null else jsonb_build_object(
        'member_no', a.member_no, 'issued_at', a.member_issued_at,
        'valid_from', a.member_valid_from, 'valid_until', a.member_valid_until,
        'code', a.member_code, 'photo_url', '/api/tracking/photo'
      ) end,
    'signature_path', (
      select d.storage_path from public.fisa_documents d
       where d.application_id = a.id and d.kind = 'signature'
       order by d.id desc limit 1
    ),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object('status', h.status, 'message', h.public_message,
               'date', h.created_at, 'by_team', (h.origin <> 'public')) order by h.created_at asc, h.id asc)
      from public.fisa_history h where h.application_id = a.id
    ), '[]'::jsonb)
  )
  from public.fisa_applications a where a.id = p_app_id;
$fn$;

create or replace function public.fisa_application_detail(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $fn$
declare a public.fisa_applications%rowtype;
begin
  select * into a from public.fisa_applications where id = p_id;
  if a.id is null then return fisa_deny('api.appNotFound', 404); end if;
  return jsonb_build_object(
    'ok', true,
    'application', (to_jsonb(a) - 'access_hash'),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'original_name', d.original_name,
               'mime', d.mime, 'size', d.size, 'uploaded_at', d.uploaded_at) order by d.id)
      from public.fisa_documents d where d.application_id = p_id
    ), '[]'::jsonb),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'author_name', n.author_name, 'body', n.body,
               'created_at', n.created_at) order by n.created_at desc, n.id desc)
      from public.fisa_notes n where n.application_id = p_id
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'status', h.status, 'public_message', h.public_message,
               'actor_label', h.actor_label, 'origin', h.origin, 'created_at', h.created_at)
               order by h.created_at desc, h.id desc)
      from public.fisa_history h where h.application_id = p_id
    ), '[]'::jsonb),
    'notifications', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'template_key', n.template_key, 'to_email', n.to_email,
               'subject', n.subject, 'body', n.body, 'status', n.status, 'created_at', n.created_at)
               order by n.created_at desc, n.id desc)
      from public.fisa_notifications n where n.application_id = p_id
    ), '[]'::jsonb),
    'pdf_url', '/api/admin/applications/' || p_id || '/pdf'
  );
end $fn$;

create or replace function public.fisa_users_list() returns jsonb
language sql stable security definer set search_path = public, extensions as $fn$
  select coalesce(jsonb_agg(fisa_safe_user(u) order by u.id), '[]'::jsonb) from public.fisa_admin_users u;
$fn$;

create or replace function public.fisa_partners_public() returns jsonb
language sql stable security definer set search_path = public, extensions as $fn$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'name', p.name,
           'country', p.country, 'city', p.city, 'info', p.info, 'website', p.website,
           'logo', p.logo_data, 'official', p.official, 'sort', p.sort)
           order by (case when p.official then 0 else 1 end), p.sort, p.name), '[]'::jsonb)
  from public.fisa_partners p where p.active;
$fn$;

-- ---------------------------------------------------------------------------
-- 4. POINT D'ENTRÉE PUBLIC : fisa_public(action, payload)
--    actions : content | partners | submit | track_access | track_dossier | track_pdf | track_photo
-- ---------------------------------------------------------------------------
create or replace function public.fisa_public(p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, extensions
as $fn$
declare
  f jsonb;
  v_lang text;
  v_errors jsonb := '{}'::jsonb;
  v_last text; v_first text; v_email text; v_phone text; v_country text;
  v_travel text; v_em_name text; v_em_phone text; v_bd_txt text; v_bd date := null;
  v_consent boolean;
  v_docs jsonb; v_d jsonb; v_photo jsonb := null;
  v_ext text; v_size bigint; v_mime text;
  v_cand text; v_reference text := null; v_code text; v_hash text;
  v_app_id bigint; v_doc_id bigint;
  v_ref text; v_code_n text;
  v_app public.fisa_applications%rowtype;
  v_photo_doc public.fisa_documents%rowtype;
  i int;
begin
  p_payload := coalesce(p_payload, '{}'::jsonb);

  -- ------------------------------------------------------------------- contenu
  if p_action = 'content' then
    return jsonb_build_object('ok', true, 'content', fisa_public_content(p_payload->>'lang'));
  end if;

  -- ------------------------------------------------------------------ partenaires
  if p_action = 'partners' then
    return jsonb_build_object('ok', true, 'partners', fisa_partners_public());
  end if;

  -- ------------------------------------------------------------------ soumission
  if p_action = 'submit' then
    v_lang := coalesce(p_payload->>'lang', 'fr');
    if v_lang not in ('fr', 'it', 'en', 'pt', 'es') then v_lang := 'fr'; end if;
    f := coalesce(p_payload->'fields', '{}'::jsonb);

    v_last := btrim(coalesce(f->>'last_name', ''));
    v_first := btrim(coalesce(f->>'first_name', ''));
    v_email := lower(btrim(coalesce(f->>'email', '')));
    v_phone := btrim(coalesce(f->>'phone', ''));
    v_country := btrim(coalesce(f->>'country', ''));
    v_travel := btrim(coalesce(f->>'travel_countries', ''));
    v_em_name := btrim(coalesce(f->>'emergency_name', ''));
    v_em_phone := btrim(coalesce(f->>'emergency_phone', ''));
    v_bd_txt := btrim(coalesce(f->>'birth_date', ''));
    v_consent := lower(btrim(coalesce(f->>'consent', ''))) in ('1', 'on', 'true', 'oui', 'si', 'sí');

    if char_length(v_last) < 2 then v_errors := v_errors || jsonb_build_object('last_name', 'err.last_name'); end if;
    if char_length(v_first) < 2 then v_errors := v_errors || jsonb_build_object('first_name', 'err.first_name'); end if;
    if v_bd_txt !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      v_errors := v_errors || jsonb_build_object('birth_date', 'err.birth_date');
    else
      begin
        v_bd := v_bd_txt::date;
      exception when others then
        v_bd := null;
      end;
      if v_bd is null or v_bd < date '1900-01-01' or v_bd > current_date then
        v_errors := v_errors || jsonb_build_object('birth_date', 'err.birth_date');
      end if;
    end if;
    if char_length(v_country) < 2 then v_errors := v_errors || jsonb_build_object('country', 'err.country'); end if;
    if v_phone !~ '^[+0-9 ().-]{6,25}$' then v_errors := v_errors || jsonb_build_object('phone', 'err.phone'); end if;
    if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then v_errors := v_errors || jsonb_build_object('email', 'err.email'); end if;
    if char_length(v_em_name) < 2 then v_errors := v_errors || jsonb_build_object('emergency_name', 'err.emergency_name'); end if;
    if v_em_phone !~ '^[+0-9 ().-]{6,25}$' then v_errors := v_errors || jsonb_build_object('emergency_phone', 'err.emergency_phone'); end if;
    if not v_consent then v_errors := v_errors || jsonb_build_object('consent', 'err.consent'); end if;

    v_docs := case when jsonb_typeof(p_payload->'docs') = 'array' then p_payload->'docs' else '[]'::jsonb end;
    for v_d in select value from jsonb_array_elements(v_docs) loop
      if coalesce(v_d->>'kind', '') = 'photo' then v_photo := v_d; end if;
    end loop;
    if v_photo is null then
      v_errors := v_errors || jsonb_build_object('photo', 'err.photo_missing');
    else
      v_ext := lower(coalesce(v_photo->>'ext', ''));
      v_size := coalesce(nullif(v_photo->>'size', '')::bigint, 0);
      if v_ext not in ('jpg', 'jpeg', 'png', 'webp') or coalesce(v_photo->>'storage_path', '') = '' then
        v_errors := v_errors || jsonb_build_object('photo', 'err.photo_type');
      elsif v_size < 32 then
        v_errors := v_errors || jsonb_build_object('photo', 'err.photo_type');
      elsif v_size > 5242880 then
        v_errors := v_errors || jsonb_build_object('photo', 'err.photo_size');
      end if;
    end if;

    if v_errors <> '{}'::jsonb then
      return jsonb_build_object('ok', false, 'status', 422, 'error', 'err.form', 'errors', v_errors);
    end if;

    for i in 1..20 loop
      v_cand := 'FISA-' || fisa_random_code(6);
      if not exists (select 1 from public.fisa_applications where reference = v_cand) then
        v_reference := v_cand;
        exit;
      end if;
    end loop;
    if v_reference is null then return fisa_deny('api.server', 500); end if;

    v_code := fisa_random_code(8);
    v_hash := encode(digest(v_code, 'sha256'), 'hex');

    insert into public.fisa_applications (reference, access_hash, lang, status,
      last_name, first_name, birth_date, country, phone, email, travel_countries,
      emergency_name, emergency_phone, consent)
    values (v_reference, v_hash, v_lang, 'received',
      left(v_last, 80), left(v_first, 80), v_bd, left(v_country, 80), left(v_phone, 30), left(v_email, 160),
      left(v_travel, 300), left(v_em_name, 120), left(v_em_phone, 30), v_consent)
    returning id into v_app_id;

    insert into public.fisa_history (application_id, status, public_message, actor_label, origin)
    values (v_app_id, 'received', '', '', 'public');

    v_ext := lower(coalesce(v_photo->>'ext', 'jpg'));
    if v_ext = 'jpeg' then v_ext := 'jpg'; end if;
    v_mime := coalesce(nullif(v_photo->>'mime', ''), 'image/jpeg');
    insert into public.fisa_documents (application_id, kind, original_name, stored_name, storage_path, mime, size)
    values (v_app_id, 'photo',
      left(replace(replace(coalesce(v_photo->>'original_name', 'photo'), '/', '_'), chr(92), '_'), 140),
      'photo-' || md5(coalesce(v_photo->>'storage_path', '')) || '.' || v_ext,
      coalesce(v_photo->>'storage_path', ''), left(v_mime, 80),
      coalesce(nullif(v_photo->>'size', '')::bigint, 0))
    returning id into v_doc_id;

    insert into public.fisa_notifications (application_id, template_key, to_email, subject, body, status)
    values (v_app_id, 'received', left(v_email, 160), v_reference, '', 'queued');

    return jsonb_build_object('ok', true, 'reference', v_reference,
      'access_code', substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4), 'lang', v_lang);
  end if;

  -- ------------------------------------------------------------------------ suivi
  if p_action in ('track_access', 'track_dossier', 'track_pdf', 'track_photo') then
    v_ref := upper(regexp_replace(coalesce(p_payload->>'reference', ''), '\s+', '', 'g'));
    v_code_n := upper(regexp_replace(coalesce(p_payload->>'code', ''), '[^A-Za-z0-9]', '', 'g'));
    select * into v_app from public.fisa_applications a where a.reference = v_ref;
    if v_app.id is null or v_app.access_hash <> encode(digest(v_code_n, 'sha256'), 'hex') then
      return fisa_deny('api.trackDenied', 401);
    end if;
    if p_action = 'track_photo' then
      select * into v_photo_doc from public.fisa_documents d
        where d.application_id = v_app.id and d.kind = 'photo' order by d.id limit 1;
      if v_photo_doc.id is null then return fisa_deny('api.fileNotFound', 404); end if;
      return jsonb_build_object('ok', true, 'path', v_photo_doc.storage_path,
        'original_name', v_photo_doc.original_name, 'mime', v_photo_doc.mime);
    end if;
    if p_action = 'track_pdf' then
      return jsonb_build_object('ok', true,
        'application', (to_jsonb(v_app) - 'access_hash'),
        'documents', coalesce((
          select jsonb_agg(jsonb_build_object('kind', d.kind, 'original_name', d.original_name,
                   'mime', d.mime, 'size', d.size) order by d.id)
          from public.fisa_documents d where d.application_id = v_app.id
        ), '[]'::jsonb));
    end if;
    return jsonb_build_object('ok', true, 'dossier', fisa_tracking_payload(v_app.id));
  end if;

  return fisa_deny('api.notFound', 404);
end $fn$;

-- ---------------------------------------------------------------------------
-- 5. POINT D'ENTRÉE ADMINISTRATION : fisa_admin(token, action, payload)
-- ---------------------------------------------------------------------------
create or replace function public.fisa_admin(p_token text, p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, extensions
as $fn$
declare
  v_user public.fisa_admin_users%rowtype;
  v_target public.fisa_admin_users%rowtype;
  v_app public.fisa_applications%rowtype;
  v_doc public.fisa_documents%rowtype;
  v_partner public.fisa_partners%rowtype;
  v_token text; v_now timestamptz := now();
  v_id bigint; v_total bigint; v_others bigint;
  v_page int; v_limit int; v_q text; v_status text; v_msg text; v_body_txt text;
  v_pw text; v_rows jsonb; v_counts jsonb; v_data jsonb;
  v_name text; v_email text; v_role text; v_active boolean;
  v_keys text[]; v_key text; v_val text; v_lim int; v_changed text[] := '{}';
  v_body jsonb; v_kind text; v_photo text;
begin
  p_payload := coalesce(p_payload, '{}'::jsonb);

  -- -------------------------------------------------------------------- connexion
  if p_action = 'login' then
    select * into v_user from public.fisa_admin_users u
      where lower(u.email) = lower(btrim(coalesce(p_payload->>'email', '')));
    if v_user.id is null or not v_user.active then return fisa_deny('api.loginInvalid', 401); end if;
    if v_user.password_hash is distinct from crypt(coalesce(p_payload->>'password', ''), v_user.password_hash) then
      return fisa_deny('api.loginInvalid', 401);
    end if;
    v_token := encode(gen_random_bytes(32), 'hex');
    delete from public.fisa_admin_sessions where expires_at < now();
    insert into public.fisa_admin_sessions (token_hash, user_id, expires_at)
    values (encode(digest(v_token, 'sha256'), 'hex'), v_user.id, now() + interval '12 hours');
    update public.fisa_admin_users set last_login_at = now() where id = v_user.id;
    perform fisa_log(v_user.email, 'auth.login', 'admin_user', v_user.id::text, '{}'::jsonb);
    return jsonb_build_object('ok', true, 'token', v_token, 'csrf', '',
      'user', fisa_safe_user(v_user), 'permissions', to_jsonb(fisa_perms(v_user.role)));
  end if;

  -- ------------------------------------------------------- authentification requise
  if p_token is null or length(p_token) < 20 then return fisa_deny('api.sessionExpired', 401); end if;
  select u.* into v_user
    from public.fisa_admin_sessions s
    join public.fisa_admin_users u on u.id = s.user_id
   where s.token_hash = encode(digest(p_token, 'sha256'), 'hex')
     and s.expires_at > now() and u.active;
  if v_user.id is null then return fisa_deny('api.sessionExpired', 401); end if;

  if p_action = 'me' then
    return jsonb_build_object('ok', true, 'authenticated', true, 'csrf', '',
      'user', fisa_safe_user(v_user), 'permissions', to_jsonb(fisa_perms(v_user.role)));
  end if;

  if p_action = 'logout' then
    delete from public.fisa_admin_sessions where token_hash = encode(digest(p_token, 'sha256'), 'hex');
    perform fisa_log(v_user.email, 'auth.logout', 'admin_user', v_user.id::text, '{}'::jsonb);
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'password' then
    if v_user.password_hash is distinct from crypt(coalesce(p_payload->>'current', ''), v_user.password_hash) then
      return fisa_deny('api.currentPasswordWrong', 400);
    end if;
    v_pw := coalesce(p_payload->>'next', '');
    if char_length(v_pw) < 10 then return fisa_deny('pw.tooShort', 400); end if;
    if v_pw !~ '[A-Za-z]' or v_pw !~ '[0-9]' then return fisa_deny('pw.tooWeak', 400); end if;
    update public.fisa_admin_users set password_hash = crypt(v_pw, gen_salt('bf', 10)) where id = v_user.id;
    perform fisa_log(v_user.email, 'auth.password', 'admin_user', v_user.id::text, '{}'::jsonb);
    return jsonb_build_object('ok', true);
  end if;

  -- ------------------------------------------------------------------- statistiques
  if p_action = 'stats' then
    select jsonb_build_object(
      'received', count(*) filter (where status = 'received'),
      'verification', count(*) filter (where status = 'verification'),
      'info_requested', count(*) filter (where status = 'info_requested'),
      'approved', count(*) filter (where status = 'approved'),
      'rejected', count(*) filter (where status = 'rejected'),
      'total', count(*)
    ) into v_counts from public.fisa_applications;
    return jsonb_build_object('ok', true, 'counts', v_counts,
      'recent', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'reference', a.reference, 'last_name', a.last_name,
                 'first_name', a.first_name, 'email', a.email, 'country', a.country, 'status', a.status,
                 'created_at', a.created_at) order by a.created_at desc, a.id desc)
        from (select * from public.fisa_applications order by created_at desc, id desc limit 8) a
      ), '[]'::jsonb),
      'members', (select count(*) from public.fisa_applications where status = 'approved' and member_no is not null),
      'partners', (select count(*) from public.fisa_partners where active));
  end if;

  -- ------------------------------------------------------------------- demandes (liste)
  if p_action = 'applications' then
    v_q := lower(btrim(coalesce(p_payload->>'q', '')));
    v_status := coalesce(p_payload->>'status', '');
    if v_status not in ('received', 'verification', 'info_requested', 'approved', 'rejected') then v_status := ''; end if;
    v_page := greatest(1, coalesce(nullif(p_payload->>'page', '')::int, 1));
    v_limit := least(50, greatest(1, coalesce(nullif(p_payload->>'limit', '')::int, 15)));
    with f as (
      select a.* from public.fisa_applications a
      where (v_status = '' or a.status = v_status)
        and (v_q = ''
             or position(v_q in lower(coalesce(a.reference, ''))) > 0
             or position(v_q in lower(coalesce(a.last_name, ''))) > 0
             or position(v_q in lower(coalesce(a.first_name, ''))) > 0
             or position(v_q in lower(coalesce(a.email, ''))) > 0
             or position(v_q in lower(coalesce(a.country, ''))) > 0
             or position(v_q in lower(coalesce(a.member_no, ''))) > 0)
    )
    select (select count(*) from f),
           coalesce((
             select jsonb_agg(jsonb_build_object('id', t.id, 'reference', t.reference, 'first_name', t.first_name,
                      'last_name', t.last_name, 'email', t.email, 'country', t.country, 'status', t.status,
                      'member_no', t.member_no, 'created_at', t.created_at) order by t.created_at desc, t.id desc)
             from (select * from f order by created_at desc, id desc
                   offset (v_page - 1) * v_limit limit v_limit) t
           ), '[]'::jsonb)
      into v_total, v_rows;
    select jsonb_build_object(
      'received', count(*) filter (where status = 'received'),
      'verification', count(*) filter (where status = 'verification'),
      'info_requested', count(*) filter (where status = 'info_requested'),
      'approved', count(*) filter (where status = 'approved'),
      'rejected', count(*) filter (where status = 'rejected')
    ) into v_counts from public.fisa_applications;
    return jsonb_build_object('ok', true, 'rows', v_rows, 'total', v_total, 'page', v_page,
      'pages', greatest(1, ceil(v_total::numeric / v_limit)::int), 'limit', v_limit, 'counts', v_counts);
  end if;

  if p_action = 'application_detail' then
    return fisa_application_detail(coalesce(nullif(p_payload->>'id', '')::bigint, 0));
  end if;

  -- ------------------------------------------------------------- demande (statut + carte)
  if p_action = 'application_status' then
    if not ('applications' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_id := coalesce(nullif(p_payload->>'id', '')::bigint, 0);
    v_status := coalesce(p_payload->>'status', '');
    v_msg := left(btrim(coalesce(p_payload->>'message', '')), 2000);
    if v_status not in ('received', 'verification', 'info_requested', 'approved', 'rejected') then
      return fisa_deny('api.invalidStatus', 400);
    end if;
    select * into v_app from public.fisa_applications where id = v_id;
    if v_app.id is null then return fisa_deny('api.appNotFound', 404); end if;
    if v_status = v_app.status and v_msg = '' then return fisa_deny('api.statusUnchanged', 400); end if;

    update public.fisa_applications
      set status = v_status, status_updated_at = v_now, updated_at = v_now where id = v_id;

    -- Adhésion validée : émettre la carte de membre (une seule fois)
    if v_status = 'approved' and v_app.member_no is null then
      update public.fisa_applications
        set member_no = 'FISA-' || lpad(v_id::text, 6, '0'),
            member_code = upper(substr(md5(v_app.reference || '|' || v_now::text), 1, 4) || '-' || substr(md5(v_now::text || v_app.reference), 1, 4)),
            member_issued_at = current_date,
            member_valid_from = date '2027-01-01',
            member_valid_until = date '2029-01-01',
            updated_at = v_now
        where id = v_id;
    end if;

    insert into public.fisa_history (application_id, status, public_message, actor_label, origin)
    values (v_id, v_status, v_msg, coalesce(nullif(v_user.name, ''), v_user.email), 'admin');
    perform fisa_queue_notification(v_id, 'status', v_msg);
    perform fisa_log(v_user.email, 'application.status', 'application', v_id::text,
      jsonb_build_object('reference', v_app.reference, 'from', v_app.status, 'to', v_status));
    return fisa_application_detail(v_id);
  end if;

  if p_action = 'application_note' then
    if not ('applications' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_id := coalesce(nullif(p_payload->>'id', '')::bigint, 0);
    v_body_txt := left(btrim(coalesce(p_payload->>'body', '')), 4000);
    if char_length(v_body_txt) < 2 then return fisa_deny('api.noteEmpty', 400); end if;
    select * into v_app from public.fisa_applications where id = v_id;
    if v_app.id is null then return fisa_deny('api.appNotFound', 404); end if;
    insert into public.fisa_notes (application_id, author_id, author_name, body)
    values (v_id, v_user.id, coalesce(nullif(v_user.name, ''), v_user.email), v_body_txt);
    perform fisa_log(v_user.email, 'application.note', 'application', v_id::text, '{}'::jsonb);
    return fisa_application_detail(v_id);
  end if;

  if p_action = 'application_pdf' then
    v_id := coalesce(nullif(p_payload->>'id', '')::bigint, 0);
    select * into v_app from public.fisa_applications where id = v_id;
    if v_app.id is null then return fisa_deny('api.appNotFound', 404); end if;
    return jsonb_build_object('ok', true, 'application', (to_jsonb(v_app) - 'access_hash'));
  end if;

  -- photo d'un dossier (chemin dans le stockage)
  if p_action = 'photo' then
    v_id := coalesce(nullif(p_payload->>'application_id', '')::bigint, 0);
    select * into v_doc from public.fisa_documents d
      where d.application_id = v_id and d.kind = 'photo' order by d.id limit 1;
    if v_doc.id is null then return fisa_deny('api.docNotFound', 404); end if;
    return jsonb_build_object('ok', true, 'path', v_doc.storage_path,
      'original_name', v_doc.original_name, 'mime', v_doc.mime);
  end if;

  -- ------------------------------------------------------------------ membres actifs
  if p_action = 'members' then
    select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'reference', a.reference, 'first_name', a.first_name,
             'last_name', a.last_name, 'email', a.email, 'country', a.country, 'member_no', a.member_no,
             'member_code', a.member_code, 'issued_at', a.member_issued_at, 'valid_until', a.member_valid_until,
             'created_at', a.created_at) order by a.member_issued_at desc nulls last, a.id desc), '[]'::jsonb)
      into v_rows from public.fisa_applications a where a.member_no is not null and a.status = 'approved';
    return jsonb_build_object('ok', true, 'members', v_rows);
  end if;

  -- ------------------------------------------------------------------ partenaires (admin)
  if p_action = 'partners_list' then
    return jsonb_build_object('ok', true, 'partners', coalesce((
      select jsonb_agg(to_jsonb(t) order by t.kind, (case when t.official then 0 else 1 end), t.sort, t.name)
      from (select p.id, p.kind, p.name, p.country, p.city, p.info, p.website, p.official, p.active, p.sort,
                   (p.logo_data <> '') as has_logo, length(p.logo_data) as logo_len, p.created_at
            from public.fisa_partners p) t
    ), '[]'::jsonb));
  end if;

  if p_action = 'partner_create' then
    if not ('partners' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_kind := coalesce(p_payload->>'kind', 'bank');
    if v_kind not in ('bank', 'medical') then return fisa_deny('api.partnerKind', 400); end if;
    v_name := left(btrim(coalesce(p_payload->>'name', '')), 140);
    if char_length(v_name) < 2 then return fisa_deny('api.partnerName', 400); end if;
    insert into public.fisa_partners (kind, name, country, city, info, website, official, active, sort)
    values (v_kind, v_name, left(btrim(coalesce(p_payload->>'country', '')), 80),
      left(btrim(coalesce(p_payload->>'city', '')), 80), left(btrim(coalesce(p_payload->>'info', '')), 200),
      left(btrim(coalesce(p_payload->>'website', '')), 200),
      coalesce((p_payload->>'official')::boolean, false),
      coalesce((p_payload->>'active')::boolean, true),
      coalesce(nullif(p_payload->>'sort', '')::int, 100))
    returning id into v_id;
    perform fisa_log(v_user.email, 'partner.create', 'partner', v_id::text, jsonb_build_object('name', v_name, 'kind', v_kind));
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;

  if p_action = 'partner_update' then
    if not ('partners' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_id := coalesce(nullif(p_payload->>'id', '')::bigint, 0);
    select * into v_partner from public.fisa_partners where id = v_id;
    if v_partner.id is null then return fisa_deny('api.partnerNotFound', 404); end if;
    v_kind := case when p_payload ? 'kind' then coalesce(p_payload->>'kind', '') else v_partner.kind end;
    if v_kind not in ('bank', 'medical') then return fisa_deny('api.partnerKind', 400); end if;
    v_name := case when p_payload ? 'name' then left(btrim(coalesce(p_payload->>'name', '')), 140) else v_partner.name end;
    if char_length(v_name) < 2 then return fisa_deny('api.partnerName', 400); end if;
    v_photo := coalesce(p_payload->>'logo', '');
    if v_photo <> '' then
      if v_photo !~ '^data:image/(png|jpeg|webp|svg\+xml);base64,' then return fisa_deny('api.logoFormat', 400); end if;
      if char_length(v_photo) > 1200000 then return fisa_deny('api.logoTooLarge', 413); end if;
    end if;
    update public.fisa_partners set
      kind = v_kind,
      name = v_name,
      country = case when p_payload ? 'country' then left(btrim(coalesce(p_payload->>'country', '')), 80) else country end,
      city = case when p_payload ? 'city' then left(btrim(coalesce(p_payload->>'city', '')), 80) else city end,
      info = case when p_payload ? 'info' then left(btrim(coalesce(p_payload->>'info', '')), 200) else info end,
      website = case when p_payload ? 'website' then left(btrim(coalesce(p_payload->>'website', '')), 200) else website end,
      official = case when p_payload ? 'official' then coalesce((p_payload->>'official')::boolean, false) else official end,
      active = case when p_payload ? 'active' then coalesce((p_payload->>'active')::boolean, true) else active end,
      sort = case when p_payload ? 'sort' then coalesce(nullif(p_payload->>'sort', '')::int, 100) else sort end,
      logo_data = case when p_payload ? 'logo' then (case when p_payload->>'logo' = '__remove__' then '' else v_photo end) else logo_data end
      where id = v_id;
    perform fisa_log(v_user.email, 'partner.update', 'partner', v_id::text, jsonb_build_object('name', v_name));
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'partner_delete' then
    if not ('partners' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_id := coalesce(nullif(p_payload->>'id', '')::bigint, 0);
    delete from public.fisa_partners where id = v_id;
    perform fisa_log(v_user.email, 'partner.delete', 'partner', v_id::text, '{}'::jsonb);
    return jsonb_build_object('ok', true);
  end if;

  -- ------------------------------------------------------------------ réglages
  if p_action = 'settings_get' then
    return jsonb_build_object('ok', true, 'settings', fisa_settings_payload(),
      'texts', fisa_content_texts());
  end if;

  if p_action = 'settings_update' then
    if not ('settings' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_body := coalesce(p_payload->'body', '{}'::jsonb);
    v_keys := array[
      'contact_email', 'contact_phone', 'contact_address', 'fee_amount', 'fee_currency',
      'home_title', 'home_title__it', 'home_title__en', 'home_title__pt', 'home_title__es',
      'home_intro', 'home_intro__it', 'home_intro__en', 'home_intro__pt', 'home_intro__es',
      'adhesion_title', 'adhesion_title__it', 'adhesion_title__en', 'adhesion_title__pt', 'adhesion_title__es',
      'adhesion_text', 'adhesion_text__it', 'adhesion_text__en', 'adhesion_text__pt', 'adhesion_text__es'
    ];
    foreach v_key in array v_keys loop
      if v_body ? v_key then
        v_lim := case
          when v_key = 'contact_email' then 160
          when v_key = 'contact_phone' then 60
          when v_key = 'contact_address' then 300
          when v_key = 'fee_amount' then 20
          when v_key = 'fee_currency' then 10
          when v_key like 'home_title%' or v_key like 'adhesion_title%' then 160
          when v_key like 'home_intro%' then 700
          when v_key like 'adhesion_text%' then 4000
          else 500
        end;
        v_val := left(btrim(coalesce(v_body->>v_key, '')), v_lim);
        if v_key = 'contact_email' and v_val <> '' and v_val !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then
          return fisa_deny('api.contactEmailInvalid', 400);
        end if;
        if v_key = 'fee_amount' and v_val <> '' and v_val !~ '^[0-9]+([.,][0-9]+)?$' then
          return fisa_deny('api.feeInvalid', 400);
        end if;
        if v_key = 'fee_currency' then v_val := upper(v_val); end if;
        insert into public.fisa_settings (key, value, updated_at)
        values (v_key, v_val, now())
        on conflict (key) do update set value = excluded.value, updated_at = now();
        v_changed := array_append(v_changed, v_key);
      end if;
    end loop;
    if coalesce(array_length(v_changed, 1), 0) = 0 then return fisa_deny('api.settingsNothing', 400); end if;
    perform fisa_log(v_user.email, 'settings.update', 'settings', '', jsonb_build_object('keys', to_jsonb(v_changed)));
    return jsonb_build_object('ok', true, 'settings', fisa_settings_payload(), 'texts', fisa_content_texts());
  end if;

  if p_action = 'logo_set' then
    if not ('settings' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_val := coalesce(p_payload->>'data', '');
    if v_val = '' then return fisa_deny('api.logoMissing', 400); end if;
    if v_val !~ '^data:image/(png|jpeg|webp|svg\+xml);base64,' then return fisa_deny('api.logoFormat', 400); end if;
    if char_length(v_val) > 3000000 then return fisa_deny('api.logoTooLarge', 413); end if;
    insert into public.fisa_settings (key, value, updated_at) values ('logo_data', v_val, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
    perform fisa_log(v_user.email, 'settings.logo', 'settings', '', '{}'::jsonb);
    return jsonb_build_object('ok', true, 'settings', fisa_settings_payload());
  end if;

  if p_action = 'logo_delete' then
    if not ('settings' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    insert into public.fisa_settings (key, value, updated_at) values ('logo_data', '', now())
    on conflict (key) do update set value = '', updated_at = now();
    perform fisa_log(v_user.email, 'settings.logo.remove', 'settings', '', '{}'::jsonb);
    return jsonb_build_object('ok', true, 'settings', fisa_settings_payload());
  end if;

  -- ------------------------------------------------------------------ utilisateurs
  if p_action = 'users' then
    if not ('users' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    return jsonb_build_object('ok', true, 'users', fisa_users_list());
  end if;

  if p_action = 'user_create' then
    if not ('users' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_email := lower(btrim(coalesce(p_payload->>'email', '')));
    v_name := left(btrim(coalesce(p_payload->>'name', '')), 120);
    v_role := coalesce(p_payload->>'role', '');
    v_pw := coalesce(p_payload->>'password', '');
    if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then return fisa_deny('err.email', 400); end if;
    if char_length(v_name) < 2 then return fisa_deny('api.nameRequired', 400); end if;
    if v_role not in ('super_admin', 'admin', 'agent') then return fisa_deny('api.roleInvalid', 400); end if;
    if char_length(v_pw) < 10 then return fisa_deny('pw.tooShort', 400); end if;
    if v_pw !~ '[A-Za-z]' or v_pw !~ '[0-9]' then return fisa_deny('pw.tooWeak', 400); end if;
    if exists (select 1 from public.fisa_admin_users u where lower(u.email) = v_email) then
      return fisa_deny('api.emailExists', 409);
    end if;
    insert into public.fisa_admin_users (email, name, role, active, password_hash)
    values (v_email, v_name, v_role, true, crypt(v_pw, gen_salt('bf', 10)));
    perform fisa_log(v_user.email, 'user.create', 'admin_user', v_email, jsonb_build_object('email', v_email, 'role', v_role));
    return jsonb_build_object('ok', true, 'users', fisa_users_list());
  end if;

  if p_action = 'user_update' then
    if not ('users' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_id := coalesce(nullif(p_payload->>'id', '')::bigint, 0);
    select * into v_target from public.fisa_admin_users where id = v_id;
    if v_target.id is null then return fisa_deny('api.userNotFound', 404); end if;
    v_name := case when p_payload ? 'name' then left(btrim(coalesce(p_payload->>'name', '')), 120) else v_target.name end;
    v_role := case when p_payload ? 'role' then coalesce(p_payload->>'role', '') else v_target.role end;
    v_active := case when p_payload ? 'active' then coalesce((p_payload->>'active')::boolean, false) else v_target.active end;
    if char_length(v_name) < 2 then return fisa_deny('api.nameRequired', 400); end if;
    if v_role not in ('super_admin', 'admin', 'agent') then return fisa_deny('api.roleInvalid', 400); end if;
    if v_id = v_user.id and (not v_active or v_role <> v_target.role) then return fisa_deny('api.selfGuard', 400); end if;
    if v_target.role = 'super_admin' and v_target.active and (v_role <> 'super_admin' or not v_active) then
      select count(*) into v_others from public.fisa_admin_users u
        where u.role = 'super_admin' and u.active and u.id <> v_id;
      if v_others = 0 then return fisa_deny('api.lastSuperAdmin', 400); end if;
    end if;
    update public.fisa_admin_users set name = v_name, role = v_role, active = v_active where id = v_id;
    if nullif(p_payload->>'password', '') is not null then
      v_pw := p_payload->>'password';
      if char_length(v_pw) < 10 then return fisa_deny('pw.tooShort', 400); end if;
      if v_pw !~ '[A-Za-z]' or v_pw !~ '[0-9]' then return fisa_deny('pw.tooWeak', 400); end if;
      update public.fisa_admin_users set password_hash = crypt(v_pw, gen_salt('bf', 10)) where id = v_id;
      delete from public.fisa_admin_sessions s where s.user_id = v_id and v_id <> v_user.id;
    end if;
    perform fisa_log(v_user.email, 'user.update', 'admin_user', v_id::text,
      jsonb_build_object('role', v_role, 'active', v_active, 'password_reset', (nullif(p_payload->>'password', '') is not null)));
    return jsonb_build_object('ok', true, 'users', fisa_users_list());
  end if;

  -- ------------------------------------------------------------------ journal
  if p_action = 'logs' then
    if not ('logs' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_page := greatest(1, coalesce(nullif(p_payload->>'page', '')::int, 1));
    v_limit := least(100, greatest(1, coalesce(nullif(p_payload->>'limit', '')::int, 30)));
    select count(*) into v_total from public.fisa_logs;
    select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'actor_email', t.actor_email, 'action', t.action,
             'entity', t.entity, 'entity_id', t.entity_id, 'details', t.details, 'created_at', t.created_at)
             order by t.created_at desc, t.id desc), '[]'::jsonb)
      into v_rows
      from (select * from public.fisa_logs order by created_at desc, id desc
            offset (v_page - 1) * v_limit limit v_limit) t;
    return jsonb_build_object('ok', true, 'rows', v_rows, 'total', v_total, 'page', v_page,
      'pages', greatest(1, ceil(v_total::numeric / v_limit)::int));
  end if;

  return fisa_deny('api.notFound', 404);
end $fn$;

-- ---------------------------------------------------------------------------
-- 6. DROITS D'EXÉCUTION : uniquement les deux points d'entrée
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'fisa\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function public.fisa_public(text, jsonb) to anon, authenticated;
grant execute on function public.fisa_admin(text, text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. STOCKAGE DES PHOTOS (bucket privé, 5 Mo, images uniquement)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, "public", file_size_limit, allowed_mime_types)
values ('fisa-docs', 'fisa-docs', false, 8388608, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set "public" = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "fisa_docs_insert" on storage.objects;
create policy "fisa_docs_insert" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'fisa-docs');

drop policy if exists "fisa_docs_read" on storage.objects;
create policy "fisa_docs_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'fisa-docs');

-- ---------------------------------------------------------------------------
-- 8. DONNÉES INITIALES (réglages, compte administrateur, partenaires)
-- ---------------------------------------------------------------------------
insert into public.fisa_settings (key, value) values
  ('contact_email', 'contact@fisa-assistance.eu'),
  ('contact_phone', ''),
  ('contact_address', ''),
  ('fee_amount', '3700'),
  ('fee_currency', 'EUR')
on conflict (key) do nothing;

-- Compte administrateur par défaut : admin@fisa-assistance.eu / Fisa-Admin-2027!
-- (à changer dès la première connexion : bouton « Mot de passe »)
insert into public.fisa_admin_users (email, name, role, active, password_hash)
select 'admin@fisa-assistance.eu', 'Administrateur FISA', 'super_admin', true,
       crypt('Fisa-Admin-2027!', gen_salt('bf', 10))
where not exists (select 1 from public.fisa_admin_users);

-- Partenaires financiers (banques) — BNP Paribas partenaire principal, Caixa au Portugal, pas d'Eurobank
insert into public.fisa_partners (kind, name, country, city, website, official, sort)
select v.kind, v.name, v.country, v.city, '', v.official, v.sort
from (values
  ('bank', 'BNP Paribas', 'France', 'Paris', true, 10),
  ('bank', 'Caixa Geral de Depósitos', 'Portugal', 'Lisboa', true, 11),
  ('bank', 'Société Générale', 'France', 'Paris', false, 50),
  ('bank', 'Crédit Agricole', 'France', 'Paris', false, 51),
  ('bank', 'Millennium bcp', 'Portugal', 'Lisboa', false, 52),
  ('bank', 'Novo Banco', 'Portugal', 'Lisboa', false, 53),
  ('bank', 'Santander', 'Espagne', 'Madrid', false, 54),
  ('bank', 'BBVA', 'Espagne', 'Madrid', false, 55),
  ('bank', 'CaixaBank', 'Espagne', 'Barcelone', false, 56),
  ('bank', 'Intesa Sanpaolo', 'Italie', 'Milan', false, 57),
  ('bank', 'UniCredit', 'Italie', 'Milan', false, 58),
  ('bank', 'Banco BPM', 'Italie', 'Milan', false, 59),
  ('bank', 'Deutsche Bank', 'Allemagne', 'Francfort', false, 60),
  ('bank', 'Commerzbank', 'Allemagne', 'Francfort', false, 61)
) as v(kind, name, country, city, official, sort)
where not exists (select 1 from public.fisa_partners);

-- Établissements de santé (liste de départ, administrable)
insert into public.fisa_partners (kind, name, country, city, info, website, official, sort)
select v.kind, v.name, v.country, v.city, '', '', false, v.sort
from (values
  ('medical', 'Hospital da Luz', 'Portugal', 'Lisbonne', 100),
  ('medical', 'Hospital CUF Descobertas', 'Portugal', 'Lisbonne', 101),
  ('medical', 'Hospital de Santa Maria', 'Portugal', 'Lisbonne', 102),
  ('medical', 'Hospital Lusíadas', 'Portugal', 'Lisbonne', 103),
  ('medical', 'Centro Hospitalar Universitário de São João', 'Portugal', 'Porto', 104),
  ('medical', 'Hospital Garcia de Orta', 'Portugal', 'Almada', 105),
  ('medical', 'Hôpital de la Pitié-Salpêtrière', 'France', 'Paris', 106),
  ('medical', 'Hôpital Européen Georges-Pompidou', 'France', 'Paris', 107),
  ('medical', 'Hospices Civils de Lyon', 'France', 'Lyon', 108),
  ('medical', 'Hospital Clínic de Barcelona', 'Espagne', 'Barcelone', 109),
  ('medical', 'Hospital Universitario La Paz', 'Espagne', 'Madrid', 110),
  ('medical', 'Policlinico Gemelli', 'Italie', 'Rome', 111),
  ('medical', 'Ospedale Niguarda', 'Italie', 'Milan', 112)
) as v(kind, name, country, city, sort)
where not exists (select 1 from public.fisa_partners where kind = 'medical');

-- ---------------------------------------------------------------------------
-- 10. SIGNATURE DU TITULAIRE (carte de membre)
--     L'image est déposée dans le stockage : signatures/<identifiant aléatoire>.png
--     fisa_attach_signature la rattache au dossier (référence + code d'accès exigés) ;
--     le chemin est relu via fisa_tracking_payload (public) ou fisa_admin_signature_path.
-- ---------------------------------------------------------------------------
create or replace function public.fisa_attach_signature(p_reference text, p_code text, p_path text, p_size bigint, p_mime text)
returns jsonb
language plpgsql volatile security definer set search_path = public, extensions
as $fn$
declare
  v_app public.fisa_applications%rowtype;
  v_ref text;
  v_code_n text;
  v_mime text;
begin
  v_ref := upper(regexp_replace(coalesce(p_reference, ''), '\s+', '', 'g'));
  v_code_n := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  select * into v_app from public.fisa_applications a where a.reference = v_ref;
  if v_app.id is null or v_app.access_hash <> encode(digest(v_code_n, 'sha256'), 'hex') then
    return jsonb_build_object('ok', false, 'status', 401, 'error', 'api.trackDenied');
  end if;
  v_mime := lower(coalesce(p_mime, 'image/png'));
  if v_mime not in ('image/png', 'image/jpeg') then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'api.server');
  end if;
  if coalesce(p_path, '') !~ '^signatures/[A-Za-z0-9_-]+\.png$' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'api.server');
  end if;
  if coalesce(p_size, 0) < 32 or coalesce(p_size, 0) > 600000 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'api.server');
  end if;
  delete from public.fisa_documents d where d.application_id = v_app.id and d.kind = 'signature';
  insert into public.fisa_documents (application_id, kind, original_name, stored_name, storage_path, mime, size)
  values (v_app.id, 'signature', 'signature.png', 'signature-' || md5(p_path) || '.png', p_path, v_mime, coalesce(p_size, 0));
  return jsonb_build_object('ok', true, 'path', p_path);
end $fn$;

grant execute on function public.fisa_attach_signature(text, text, text, bigint, text) to anon, authenticated;

create or replace function public.fisa_admin_signature_path(p_token text, p_id bigint)
returns jsonb
language plpgsql stable security definer set search_path = public, extensions
as $fn$
declare
  v_user public.fisa_admin_users%rowtype;
  v_path text;
begin
  if p_token is null or length(p_token) < 20 then return fisa_deny('api.sessionExpired', 401); end if;
  select u.* into v_user
    from public.fisa_admin_sessions s
    join public.fisa_admin_users u on u.id = s.user_id
   where s.token_hash = encode(digest(p_token, 'sha256'), 'hex')
     and s.expires_at > now() and u.active;
  if v_user.id is null then return fisa_deny('api.sessionExpired', 401); end if;
  select d.storage_path into v_path from public.fisa_documents d
   where d.application_id = p_id and d.kind = 'signature'
   order by d.id desc limit 1;
  if v_path is null then return fisa_deny('api.docNotFound', 404); end if;
  return jsonb_build_object('ok', true, 'path', v_path);
end $fn$;

grant execute on function public.fisa_admin_signature_path(text, bigint) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 11. PAIEMENTS DES FRAIS D'ADHÉSION
--     Table fisa_payments, réglages payment_*, RPC fisa_public_payment et
--     fisa_admin_payments, suivi enrichi : voir supabase/fisa-payments-patch.sql
--     (à exécuter après ce schéma sur une base neuve).
-- ---------------------------------------------------------------------------

-- Fin du script.
notify pgrst, 'reload schema';
select 'FISA : base initialisée' as resultat;
