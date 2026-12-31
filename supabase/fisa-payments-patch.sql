-- FISA — patch « paiement des frais d'adhésion » (virement bancaire + justificatif).
-- Nouveau parcours : Demande → Vérification → Paiement des frais → Confirmation
-- → Décision favorable (validation admin) → Carte de membre.
-- À exécuter une fois dans Supabase (SQL Editor) ; relançable sans risque.

-- ---------------------------------------------------------------------------
-- 1. Statuts de dossier : ajout de « awaiting_payment » et « payment_review »
-- ---------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.fisa_applications'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%status%'
       and conname <> 'fisa_applications_card_status_check'
  loop
    execute format('alter table public.fisa_applications drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.fisa_applications
  add constraint fisa_applications_status_check
  check (status in ('received', 'verification', 'awaiting_payment', 'payment_review', 'info_requested', 'approved', 'rejected'));

-- ---------------------------------------------------------------------------
-- 2. Statut de la carte de membre (VALIDE / NON VALIDE), modifiable par l'admin
-- ---------------------------------------------------------------------------
alter table public.fisa_applications add column if not exists member_card_status text not null default 'valid';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'fisa_applications_card_status_check') then
    alter table public.fisa_applications add constraint fisa_applications_card_status_check
      check (member_card_status in ('valid', 'invalid'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Table des paiements (un paiement par dossier)
-- ---------------------------------------------------------------------------
create table if not exists public.fisa_payments (
  id bigserial primary key,
  application_id bigint not null references public.fisa_applications(id) on delete cascade,
  reference text not null default '',
  amount numeric(12,2) not null default 0,
  currency text not null default 'EUR',
  method text not null default 'bank_transfer',
  status text not null default 'pending'
    check (status in ('pending', 'proof_received', 'confirmed', 'proof_rejected', 'refunded')),
  payment_reference text not null default '',
  proof_path text not null default '',
  proof_name text not null default '',
  proof_mime text not null default '',
  proof_size bigint not null default 0,
  proof_uploaded_at timestamptz,
  confirmed_at timestamptz,
  confirmed_by text not null default '',
  refunded_at timestamptz,
  refunded_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists fisa_payments_app_unique on public.fisa_payments(application_id);
alter table public.fisa_payments enable row level security;

-- ---------------------------------------------------------------------------
-- 4. Réglages de paiement (configurables dans Administration → Paiements)
-- ---------------------------------------------------------------------------
insert into public.fisa_settings (key, value) values
  ('payment_holder', ''),
  ('payment_iban', ''),
  ('payment_bic', ''),
  ('payment_bank', ''),
  ('payment_type', 'Virement bancaire'),
  ('payment_motif', 'Frais d''adhésion FISA')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 5. Suivi sécurisé : paiement, instructions et statut de carte
-- ---------------------------------------------------------------------------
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
        'code', a.member_code, 'photo_url', '/api/tracking/photo',
        'card_status', coalesce(a.member_card_status, 'valid')
      ) end,
    'signature_path', (
      select d.storage_path from public.fisa_documents d
       where d.application_id = a.id and d.kind = 'signature'
       order by d.id desc limit 1
    ),
    'payment', (
      select jsonb_build_object(
        'id', p.id, 'status', p.status, 'amount', p.amount, 'currency', p.currency,
        'method', p.method, 'reference', p.reference, 'payment_reference', p.payment_reference,
        'proof_name', p.proof_name, 'proof_size', p.proof_size, 'proof_uploaded_at', p.proof_uploaded_at,
        'confirmed_at', p.confirmed_at, 'refunded_at', p.refunded_at
      )
      from public.fisa_payments p where p.application_id = a.id order by p.id desc limit 1
    ),
    'payment_info', jsonb_build_object(
      'holder', fisa_sv('payment_holder'),
      'iban', fisa_sv('payment_iban'),
      'bic', fisa_sv('payment_bic'),
      'bank', fisa_sv('payment_bank'),
      'type', fisa_sv('payment_type'),
      'motif', coalesce(nullif(fisa_sv('payment_motif'), ''), 'Frais d''adhésion FISA'),
      'amount', coalesce(nullif(fisa_sv('fee_amount'), ''), '3700'),
      'currency', coalesce(nullif(fisa_sv('fee_currency'), ''), 'EUR')
    ),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object('status', h.status, 'message', h.public_message,
               'date', h.created_at, 'by_team', (h.origin <> 'public')) order by h.created_at asc, h.id asc)
      from public.fisa_history h where h.application_id = a.id
    ), '[]'::jsonb)
  )
  from public.fisa_applications a where a.id = p_app_id;
$fn$;

-- ---------------------------------------------------------------------------
-- 6. Point d'entrée public : dépôt du justificatif de paiement
-- ---------------------------------------------------------------------------
create or replace function public.fisa_public_payment(p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, extensions
as $fn$
declare
  v_app public.fisa_applications%rowtype;
  v_pay public.fisa_payments%rowtype;
  v_ref text; v_code_n text; v_path text; v_name text; v_mime text; v_size bigint;
  v_amt numeric(12,2); v_cur text;
begin
  p_payload := coalesce(p_payload, '{}'::jsonb);
  if p_action <> 'payment_submit' then return fisa_deny('api.notFound', 404); end if;
  v_ref := upper(regexp_replace(coalesce(p_payload->>'reference', ''), '\s+', '', 'g'));
  v_code_n := upper(regexp_replace(coalesce(p_payload->>'code', ''), '[^A-Za-z0-9]', '', 'g'));
  select * into v_app from public.fisa_applications a where a.reference = v_ref;
  if v_app.id is null or v_app.access_hash <> encode(digest(v_code_n, 'sha256'), 'hex') then
    return fisa_deny('api.trackDenied', 401);
  end if;
  if v_app.status in ('approved', 'rejected') then
    return fisa_deny('api.payAlreadyDone', 400);
  end if;
  v_path := btrim(coalesce(p_payload->>'path', ''));
  if v_path !~ '^payments/[A-Za-z0-9_-]+\.(pdf|jpg|jpeg|png|webp)$' then return fisa_deny('api.payProofType', 400); end if;
  v_mime := lower(coalesce(p_payload->>'mime', ''));
  if v_mime not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') then return fisa_deny('api.payProofType', 400); end if;
  v_size := coalesce(nullif(p_payload->>'size', '')::bigint, 0);
  if v_size < 32 or v_size > 8388608 then return fisa_deny('api.payProofSize', 400); end if;
  v_name := left(replace(replace(coalesce(p_payload->>'name', 'justificatif'), '/', '_'), chr(92), '_'), 140);
  select * into v_pay from public.fisa_payments p where p.application_id = v_app.id order by p.id desc limit 1;
  if v_pay.id is null then
    v_amt := coalesce(nullif(regexp_replace(coalesce(fisa_sv('fee_amount'), '3700'), ',', '.', 'g'), '')::numeric, 3700);
    v_cur := coalesce(nullif(upper(fisa_sv('fee_currency')), ''), 'EUR');
    insert into public.fisa_payments (application_id, reference, amount, currency, method, status, payment_reference)
    values (v_app.id, v_app.reference, v_amt, v_cur, 'bank_transfer', 'pending', 'PAY-' || v_app.reference)
    returning * into v_pay;
  end if;
  if v_pay.status in ('confirmed', 'refunded') then return fisa_deny('api.payAlreadyDone', 400); end if;
  update public.fisa_payments
     set status = 'proof_received', proof_path = v_path, proof_name = v_name, proof_mime = v_mime,
         proof_size = v_size, proof_uploaded_at = now(), updated_at = now()
   where id = v_pay.id;
  update public.fisa_applications
     set status = 'payment_review', status_updated_at = now(), updated_at = now()
   where id = v_app.id;
  insert into public.fisa_history (application_id, status, public_message, actor_label, origin)
  values (v_app.id, 'payment_review', '', '', 'public');
  return jsonb_build_object('ok', true, 'dossier', fisa_tracking_payload(v_app.id));
end $fn$;
grant execute on function public.fisa_public_payment(text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Administration : réglages, liste, demande de paiement, confirmation,
--    refus du justificatif, remboursement, statut de carte, membres
-- ---------------------------------------------------------------------------
create or replace function public.fisa_admin_payments(p_token text, p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, extensions
as $fn$
declare
  v_user public.fisa_admin_users%rowtype;
  v_app public.fisa_applications%rowtype;
  v_pay public.fisa_payments%rowtype;
  v_id bigint; v_pid bigint; v_st text; v_msg text; v_now timestamptz := now();
  v_body jsonb; v_val text; v_key text; v_changed text[] := '{}';
  v_amt numeric(12,2); v_cur text; v_actor text;
begin
  if p_token is null or length(p_token) < 20 then return fisa_deny('api.sessionExpired', 401); end if;
  select u.* into v_user
    from public.fisa_admin_sessions s
    join public.fisa_admin_users u on u.id = s.user_id
   where s.token_hash = encode(digest(p_token, 'sha256'), 'hex')
     and s.expires_at > now() and u.active;
  if v_user.id is null then return fisa_deny('api.sessionExpired', 401); end if;
  if not ('applications' = any(fisa_perms(v_user.role)) or 'payments' = any(fisa_perms(v_user.role))) then
    return fisa_deny('api.forbidden', 403);
  end if;
  v_actor := coalesce(nullif(v_user.name, ''), v_user.email);
  p_payload := coalesce(p_payload, '{}'::jsonb);

  if p_action = 'list' then
    return jsonb_build_object('ok', true, 'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'application_id', p.application_id, 'reference', p.reference,
        'first_name', a.first_name, 'last_name', a.last_name, 'email', a.email,
        'member_no', a.member_no, 'app_status', a.status,
        'amount', p.amount, 'currency', p.currency, 'method', p.method, 'status', p.status,
        'payment_reference', p.payment_reference,
        'proof_name', p.proof_name, 'proof_mime', p.proof_mime, 'proof_size', p.proof_size,
        'proof_uploaded_at', p.proof_uploaded_at,
        'confirmed_at', p.confirmed_at, 'confirmed_by', p.confirmed_by,
        'refunded_at', p.refunded_at, 'created_at', p.created_at
      ) order by (case p.status when 'proof_received' then 0 when 'pending' then 1 else 2 end), p.id desc)
      from public.fisa_payments p
      join public.fisa_applications a on a.id = p.application_id
    ), '[]'::jsonb));
  end if;

  if p_action = 'settings_get' then
    return jsonb_build_object('ok', true, 'settings', jsonb_build_object(
      'payment_holder', fisa_sv('payment_holder'),
      'payment_iban', fisa_sv('payment_iban'),
      'payment_bic', fisa_sv('payment_bic'),
      'payment_bank', fisa_sv('payment_bank'),
      'payment_type', fisa_sv('payment_type'),
      'payment_motif', fisa_sv('payment_motif'),
      'fee_amount', coalesce(nullif(fisa_sv('fee_amount'), ''), '3700'),
      'fee_currency', coalesce(nullif(fisa_sv('fee_currency'), ''), 'EUR')
    ));
  end if;

  if p_action = 'settings_save' then
    if not ('settings' = any(fisa_perms(v_user.role))) then return fisa_deny('api.forbidden', 403); end if;
    v_body := coalesce(p_payload->'body', '{}'::jsonb);
    foreach v_key in array array['payment_holder', 'payment_iban', 'payment_bic', 'payment_bank', 'payment_type', 'payment_motif', 'fee_amount', 'fee_currency'] loop
      if v_body ? v_key then
        v_val := left(btrim(coalesce(v_body->>v_key, '')), case when v_key = 'payment_motif' then 300 when v_key = 'payment_iban' then 64 else 160 end);
        if v_key = 'fee_amount' and v_val <> '' and v_val !~ '^[0-9]+([.,][0-9]+)?$' then return fisa_deny('api.feeInvalid', 400); end if;
        if v_key = 'fee_currency' then v_val := upper(v_val); end if;
        if v_key in ('payment_iban', 'payment_bic') then v_val := upper(regexp_replace(v_val, '\s+', '', 'g')); end if;
        insert into public.fisa_settings (key, value, updated_at) values (v_key, v_val, now())
        on conflict (key) do update set value = excluded.value, updated_at = now();
        v_changed := array_append(v_changed, v_key);
      end if;
    end loop;
    if coalesce(array_length(v_changed, 1), 0) = 0 then return fisa_deny('api.settingsNothing', 400); end if;
    perform fisa_log(v_user.email, 'payments.settings', 'settings', '', jsonb_build_object('keys', to_jsonb(v_changed)));
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'request' then
    v_id := coalesce(nullif(p_payload->>'application_id', '')::bigint, 0);
    v_msg := left(btrim(coalesce(p_payload->>'message', '')), 2000);
    select * into v_app from public.fisa_applications where id = v_id;
    if v_app.id is null then return fisa_deny('api.appNotFound', 404); end if;
    if v_app.status in ('approved', 'rejected') then return fisa_deny('api.invalidStatus', 400); end if;
    select * into v_pay from public.fisa_payments p where p.application_id = v_id order by p.id desc limit 1;
    v_amt := coalesce(nullif(regexp_replace(coalesce(fisa_sv('fee_amount'), '3700'), ',', '.', 'g'), '')::numeric, 3700);
    v_cur := coalesce(nullif(upper(fisa_sv('fee_currency')), ''), 'EUR');
    if v_pay.id is null then
      insert into public.fisa_payments (application_id, reference, amount, currency, method, status, payment_reference)
      values (v_id, v_app.reference, v_amt, v_cur, 'bank_transfer', 'pending', 'PAY-' || v_app.reference)
      returning * into v_pay;
    elsif v_pay.status in ('confirmed', 'refunded') then
      return fisa_deny('api.payAlreadyDone', 400);
    end if;
    update public.fisa_applications set status = 'awaiting_payment', status_updated_at = v_now, updated_at = v_now where id = v_id;
    insert into public.fisa_history (application_id, status, public_message, actor_label, origin)
    values (v_id, 'awaiting_payment', v_msg, v_actor, 'admin');
    perform fisa_queue_notification(v_id, 'awaiting_payment', v_msg);
    perform fisa_log(v_user.email, 'payment.request', 'application', v_id::text, jsonb_build_object('reference', v_app.reference));
    return fisa_application_detail(v_id);
  end if;

  if p_action in ('confirm', 'reject_proof') then
    v_pid := coalesce(nullif(p_payload->>'payment_id', '')::bigint, 0);
    select * into v_pay from public.fisa_payments where id = v_pid;
    if v_pay.id is null then return fisa_deny('api.payNotFound', 404); end if;
    select * into v_app from public.fisa_applications where id = v_pay.application_id;
    v_msg := left(btrim(coalesce(p_payload->>'message', '')), 2000);
    if p_action = 'reject_proof' then
      update public.fisa_payments set status = 'proof_rejected', updated_at = v_now where id = v_pay.id;
      update public.fisa_applications set status = 'awaiting_payment', status_updated_at = v_now, updated_at = v_now where id = v_app.id;
      insert into public.fisa_history (application_id, status, public_message, actor_label, origin)
      values (v_app.id, 'awaiting_payment', v_msg, v_actor, 'admin');
      perform fisa_log(v_user.email, 'payment.reject_proof', 'application', v_app.id::text, jsonb_build_object('reference', v_app.reference));
      return fisa_application_detail(v_app.id);
    end if;
    if v_pay.status in ('confirmed', 'refunded') then return fisa_deny('api.payAlreadyDone', 400); end if;
    update public.fisa_payments set status = 'confirmed', confirmed_at = v_now, confirmed_by = v_actor, updated_at = v_now where id = v_pay.id;
    /* décision favorable : adhésion validée et carte de membre émise (une seule fois) */
    update public.fisa_applications set status = 'approved', status_updated_at = v_now, updated_at = v_now where id = v_app.id;
    if v_app.member_no is null then
      update public.fisa_applications
        set member_no = 'FISA-' || lpad(v_app.id::text, 6, '0'),
            member_code = upper(substr(md5(v_app.reference || '|' || v_now::text), 1, 4) || '-' || substr(md5(v_now::text || v_app.reference), 1, 4)),
            member_issued_at = current_date,
            member_valid_from = date '2027-01-01',
            member_valid_until = date '2029-01-01',
            member_card_status = 'valid',
            updated_at = v_now
        where id = v_app.id;
    end if;
    insert into public.fisa_history (application_id, status, public_message, actor_label, origin)
    values (v_app.id, 'approved', v_msg, v_actor, 'admin');
    perform fisa_queue_notification(v_app.id, 'status', v_msg);
    perform fisa_log(v_user.email, 'payment.confirm', 'application', v_app.id::text, jsonb_build_object('reference', v_app.reference, 'amount', v_pay.amount));
    return fisa_application_detail(v_app.id);
  end if;

  if p_action = 'refund' then
    v_pid := coalesce(nullif(p_payload->>'payment_id', '')::bigint, 0);
    select * into v_pay from public.fisa_payments where id = v_pid;
    if v_pay.id is null then return fisa_deny('api.payNotFound', 404); end if;
    if v_pay.status <> 'confirmed' then return fisa_deny('api.payNotConfirmed', 400); end if;
    update public.fisa_payments set status = 'refunded', refunded_at = v_now, refunded_by = v_actor, updated_at = v_now where id = v_pay.id;
    perform fisa_log(v_user.email, 'payment.refund', 'application', v_pay.application_id::text, jsonb_build_object('reference', v_pay.reference, 'amount', v_pay.amount));
    return jsonb_build_object('ok', true, 'payments', jsonb_build_array());
  end if;

  if p_action = 'card_status' then
    v_id := coalesce(nullif(p_payload->>'application_id', '')::bigint, 0);
    v_st := coalesce(p_payload->>'status', '');
    if v_st not in ('valid', 'invalid') then return fisa_deny('api.invalidStatus', 400); end if;
    select * into v_app from public.fisa_applications where id = v_id;
    if v_app.id is null or v_app.member_no is null then return fisa_deny('api.appNotFound', 404); end if;
    update public.fisa_applications set member_card_status = v_st, updated_at = v_now where id = v_id;
    perform fisa_log(v_user.email, 'card.status', 'application', v_id::text, jsonb_build_object('reference', v_app.reference, 'status', v_st));
    return jsonb_build_object('ok', true, 'card_status', v_st);
  end if;

  if p_action = 'members' then
    return jsonb_build_object('ok', true, 'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'reference', a.reference, 'first_name', a.first_name,
        'last_name', a.last_name, 'email', a.email, 'country', a.country, 'member_no', a.member_no,
        'member_code', a.member_code, 'issued_at', a.member_issued_at, 'valid_until', a.member_valid_until,
        'card_status', coalesce(a.member_card_status, 'valid')) order by a.member_issued_at desc nulls last, a.id desc)
      from public.fisa_applications a where a.member_no is not null and a.status = 'approved'
    ), '[]'::jsonb));
  end if;

  if p_action = 'proof_path' then
    v_pid := coalesce(nullif(p_payload->>'payment_id', '')::bigint, 0);
    select * into v_pay from public.fisa_payments where id = v_pid;
    if v_pay.id is null or coalesce(v_pay.proof_path, '') = '' then return fisa_deny('api.docNotFound', 404); end if;
    return jsonb_build_object('ok', true, 'path', v_pay.proof_path, 'name', v_pay.proof_name, 'mime', v_pay.proof_mime);
  end if;

  return fisa_deny('api.notFound', 404);
end $fn$;
grant execute on function public.fisa_admin_payments(text, text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Paiement ouvert dès l'envoi de la demande : création automatique
--    d'une ligne fisa_payments « pending » à l'insertion du dossier.
-- ---------------------------------------------------------------------------
create or replace function public.fisa_payment_autocreate() returns trigger
language plpgsql security definer set search_path = public, extensions as $fn$
declare v_amt numeric(12,2); v_cur text;
begin
  v_amt := coalesce(nullif(regexp_replace(coalesce(fisa_sv('fee_amount'), '3700'), ',', '.', 'g'), '')::numeric, 3700);
  v_cur := coalesce(nullif(upper(fisa_sv('fee_currency')), ''), 'EUR');
  insert into public.fisa_payments (application_id, reference, amount, currency, method, status, payment_reference)
  values (NEW.id, NEW.reference, v_amt, v_cur, 'bank_transfer', 'pending', 'PAY-' || NEW.reference)
  on conflict (application_id) do nothing;
  return NEW;
end $fn$;
drop trigger if exists trg_fisa_payment_autocreate on public.fisa_applications;
create trigger trg_fisa_payment_autocreate after insert on public.fisa_applications
for each row execute function public.fisa_payment_autocreate();
