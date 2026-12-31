-- FISA — patch « signature du titulaire » de la carte de membre.
-- Le titulaire signe dans le formulaire ; l'image PNG est déposée dans le stockage
-- (signatures/<identifiant aléatoire>.png, non devinable), rattachée au dossier par
-- fisa_attach_signature (référence + code d'accès exigés) et lue ensuite en base :
--   - suivi public  : champ signature_path de fisa_tracking_payload ;
--   - administration : fisa_admin_signature_path (session admin exigée).
-- À exécuter une fois dans Supabase (SQL Editor) ; relançable sans risque.

-- 1. Suivi sécurisé : téléphone, e-mail, contact d'urgence + chemin de la signature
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

-- 2. Rattachement de la signature au dossier (référence + code d'accès)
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

-- 3. Chemin de la signature côté administration (session admin exigée)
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
