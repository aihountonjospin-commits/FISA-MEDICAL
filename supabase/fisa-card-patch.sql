-- FISA — patch carte de membre : le suivi sécurisé (référence + code d'accès)
-- renvoie aussi téléphone, e-mail et contact d'urgence, afin que la carte PDF
-- (recto/verso) affiche les mêmes informations que la fiche admin.
-- À exécuter une fois dans Supabase (SQL Editor) ; relançable sans risque.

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
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object('status', h.status, 'message', h.public_message,
               'date', h.created_at, 'by_team', (h.origin <> 'public')) order by h.created_at asc, h.id asc)
      from public.fisa_history h where h.application_id = a.id
    ), '[]'::jsonb)
  )
  from public.fisa_applications a where a.id = p_app_id;
$fn$;
