/* FISA — configuration Supabase (projet dédié à la plateforme d'adhésion FISA).
   La clé publishable est destinée au navigateur : elle ne donne aucun accès direct
   (toutes les tables sont protégées par RLS ; seul le RPC fisa_public / fisa_admin répond). */
window.FISA_CONFIG = {
  supabaseUrl: 'https://ffegjzrkwqyxtuosluzq.supabase.co',
  supabaseKey: 'sb_publishable_ow-h7F6_06jILTin0w8KUg_qo-QNSRQ',
  bucket: 'fisa-docs',
  rpcPublic: 'fisa_public',
  rpcAdmin: 'fisa_admin'
};
