/* FISA — connecteur Supabase (projet dédié).
   Activé dès que window.FISA_CONFIG (js/config.js) est renseigné.
   Routes /api/… identiques pour app.js / admin.js ; traitements assurés par :
     POST /rest/v1/rpc/fisa_public  { p_action, p_payload }          → site public
     POST /rest/v1/rpc/fisa_admin   { p_token, p_action, p_payload } → administration
   Photos dans le bucket privé « fisa-docs ». PDF (récapitulatif, carte) générés dans H.FisaPdf. */
(function () {
  'use strict';
  var H = window.Hope;
  var CFG = window.FISA_CONFIG || {};
  var URL_BASE = String(CFG.supabaseUrl || '').replace(/\/+$/, '');
  var KEY = String(CFG.supabaseKey || '');
  if (!URL_BASE || !KEY) return;

  var BUCKET = CFG.bucket || 'fisa-docs';
  var RPC_PUB = CFG.rpcPublic || 'fisa_public';
  var RPC_ADM = CFG.rpcAdmin || 'fisa_admin';
  var ADMIN_KEY = 'fisa_admin_session';
  var TRACK_KEY = 'fisa_track_session';
  var MAX_PHOTO = 5 * 1024 * 1024;
  var PHOTO_EXT = ['jpg', 'jpeg', 'png', 'webp'];

  function tr(key) { var s = H.t(key); return s === key ? key : s; }
  function keyErr(key, status) { var e = new Error(tr(key)); e.status = status || 400; e.key = key; return e; }
  function extOf(name) { var p = String(name || '').toLowerCase().split('.'); return p.length > 1 ? p.pop() : ''; }
  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    var b = new Uint8Array(16), c = window.crypto || window.msCrypto;
    if (c && c.getRandomValues) c.getRandomValues(b); else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
  }
  function jsonResp(status, obj) {
    return new Response(JSON.stringify(obj === undefined ? null : obj), { status: status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }

  /* ------------------------------ RPC ------------------------------ */
  function rpc(fn, body) {
    return fetch(URL_BASE + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { 'apikey': KEY, 'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
        if (!res.ok) {
          var code = data && data.code;
          if (code === 'PGRST202' || code === 'PGRST205' || code === '42P01' || code === '42883' || code === '42501') throw keyErr('api.notReady', 503);
          throw keyErr('api.server', res.status);
        }
        return data || {};
      });
    }, function () { throw keyErr('api.server', 0); });
  }
  function unwrap(r) {
    if (r && r.ok === false) {
      var e = keyErr(r.error || 'api.server', r.status || 400);
      if (r.errors) {
        var out = {};
        Object.keys(r.errors).forEach(function (k) { out[k] = tr(String(r.errors[k])); });
        e.data = { errors: out };
      }
      throw e;
    }
    return r;
  }
  function pub(action, payload) { return rpc(RPC_PUB, { p_action: action, p_payload: payload || {} }).then(unwrap); }

  /* ---------------------- session admin / suivi ---------------------- */
  function readAdmin() {
    try { var s = JSON.parse(window.localStorage.getItem(ADMIN_KEY) || 'null'); if (s && s.token && s.exp && s.exp > Date.now()) return s; } catch (e) { /* ignore */ }
    return null;
  }
  function saveAdmin(token) { try { window.localStorage.setItem(ADMIN_KEY, JSON.stringify({ token: token, csrf: '', exp: Date.now() + 12 * 3600 * 1000 })); } catch (e) { /* ignore */ } }
  function clearAdmin() { try { window.localStorage.removeItem(ADMIN_KEY); } catch (e) { /* ignore */ } }
  function adm(action, payload) {
    var s = readAdmin();
    if (!s) return Promise.reject(keyErr('api.sessionExpired', 401));
    return rpc(RPC_ADM, { p_token: s.token, p_action: action, p_payload: payload || {} }).then(function (r) {
      if (r && r.ok === false && r.status === 401) clearAdmin();
      return unwrap(r);
    });
  }
  function readTrack() {
    try { var s = JSON.parse(window.sessionStorage.getItem(TRACK_KEY) || 'null'); if (s && s.reference && s.code && s.exp && s.exp > Date.now()) return s; } catch (e) { /* ignore */ }
    return null;
  }
  function writeTrack(reference, code) { try { window.sessionStorage.setItem(TRACK_KEY, JSON.stringify({ reference: reference, code: code, exp: Date.now() + 2 * 3600 * 1000 })); } catch (e) { /* ignore */ } }
  function clearTrack() { try { window.sessionStorage.removeItem(TRACK_KEY); } catch (e) { /* ignore */ } }

  /* ------------------------------ stockage ------------------------------ */
  function uploadPhoto(file) {
    var ext = extOf(file.name); if (ext === 'jpeg') ext = 'jpg';
    var path = 'photos/' + uuid() + '.' + ext;
    return fetch(URL_BASE + '/storage/v1/object/' + BUCKET + '/' + path, {
      method: 'POST',
      headers: { 'apikey': KEY, 'Authorization': 'Bearer ' + KEY, 'Content-Type': file.type || ('image/' + (ext === 'jpg' ? 'jpeg' : ext)), 'cache-control': '3600', 'x-upsert': 'false' },
      body: file
    }).then(function (res) {
      return res.text().then(function () { if (!res.ok) throw keyErr('api.server', res.status); return path; });
    }, function () { throw keyErr('api.server', 0); });
  }
  /* signature manuscrite : nom de fichier aléatoire (non devinable depuis la référence) */
  function uploadSignature(file) {
    var path = 'signatures/' + uuid() + '.png';
    return fetch(URL_BASE + '/storage/v1/object/' + BUCKET + '/' + path, {
      method: 'POST',
      headers: { 'apikey': KEY, 'Authorization': 'Bearer ' + KEY, 'Content-Type': 'image/png', 'cache-control': '3600', 'x-upsert': 'false' },
      body: file
    }).then(function (res) {
      return res.text().then(function () { if (!res.ok) throw keyErr('api.server', res.status); return path; });
    }, function () { throw keyErr('api.server', 0); });
  }
  function signatureBlob(path) {
    if (!path) return Promise.resolve(null);
    return storageBlob(path).catch(function () { return null; });
  }
  function adminSignatureBlob(appId) {
    var s = readAdmin(); if (!s) return Promise.resolve(null);
    return rpc('fisa_admin_signature_path', { p_token: s.token, p_id: appId }).then(function (r) {
      if (!r || r.ok !== true || !r.path) return null;
      return storageBlob(r.path).catch(function () { return null; });
    }).catch(function () { return null; });
  }

  /* ---------------------- paiements (virement + justificatif) ---------------------- */
  function payPub(action, payload) { return rpc('fisa_public_payment', { p_action: action, p_payload: payload || {} }).then(unwrap); }
  function payAdm(action, payload) {
    var s = readAdmin();
    if (!s) return Promise.reject(keyErr('api.sessionExpired', 401));
    return rpc('fisa_admin_payments', { p_token: s.token, p_action: action, p_payload: payload || {} }).then(function (r) {
      if (r && r.ok === false && r.status === 401) clearAdmin();
      return unwrap(r);
    });
  }
  function uploadProof(file) {
    var ext = extOf(file.name); if (ext === 'jpeg') ext = 'jpg';
    if (['pdf', 'jpg', 'png', 'webp'].indexOf(ext) === -1) return Promise.reject(keyErr('api.payProofType', 400));
    if (file.size > 8388608) return Promise.reject(keyErr('api.payProofSize', 400));
    var path = 'payments/' + uuid() + '.' + ext;
    var mime = file.type || ({ pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' })[ext];
    return fetch(URL_BASE + '/storage/v1/object/' + BUCKET + '/' + path, {
      method: 'POST',
      headers: { 'apikey': KEY, 'Authorization': 'Bearer ' + KEY, 'Content-Type': mime, 'cache-control': '3600', 'x-upsert': 'false' },
      body: file
    }).then(function (res) {
      return res.text().then(function () { if (!res.ok) throw keyErr('api.server', res.status); return { path: path, mime: mime }; });
    }, function () { throw keyErr('api.server', 0); });
  }
  function adminPaymentProof(id) {
    return payAdm('proof_path', { payment_id: id }).then(function (r) {
      return storageBlob(r.path).then(function (blob) { return { __blob: true, blob: new Blob([blob], { type: r.mime || 'application/pdf' }), filename: r.name || 'justificatif' }; });
    });
  }
  function storageBlob(path) {
    var safe = String(path || '').split('/').map(encodeURIComponent).join('/');
    return fetch(URL_BASE + '/storage/v1/object/' + BUCKET + '/' + safe, { headers: { 'apikey': KEY, 'Authorization': 'Bearer ' + KEY } })
      .then(function (res) { if (!res.ok) throw keyErr('api.fileNotFound', 404); return res.blob(); }, function () { throw keyErr('api.server', 0); });
  }
  function fileToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '')); };
      fr.onerror = function () { reject(keyErr('api.server', 0)); };
      fr.readAsDataURL(file);
    });
  }
  function isFile(f) { return f && typeof f === 'object' && typeof f.size === 'number'; }

  /* -------------------------- envoi d'une demande -------------------------- */
  function submitApplication(fd) {
    var fields = {};
    ['last_name', 'first_name', 'birth_date', 'country', 'phone', 'email', 'travel_countries', 'emergency_name', 'emergency_phone', 'consent'].forEach(function (n) {
      var v = fd.get(n); fields[n] = (v === null || v === undefined) ? '' : String(v);
    });
    var photo = fd.get('photo');
    var meta = null;
    var work = Promise.resolve(null);
    if (isFile(photo) && photo.size) {
      var ext = extOf(photo.name);
      meta = { kind: 'photo', original_name: photo.name, ext: (ext === 'jpeg' ? 'jpg' : ext), mime: photo.type || 'image/jpeg', size: photo.size, storage_path: '' };
      if (ext !== '' && PHOTO_EXT.indexOf(ext) !== -1 && photo.size <= MAX_PHOTO) {
        work = uploadPhoto(photo).then(function (path) { meta.storage_path = path; return meta; });
      } else { work = Promise.resolve(meta); }
    }
    var signature = fd.get('signature');
    return work.then(function (doc) {
      return pub('submit', { lang: H.locale, fields: fields, docs: doc ? [doc] : [] });
    }).then(function (r) {
      /* signature manuscrite : envoi dans le stockage puis rattachement au dossier (2 tentatives) */
      function attachSig() {
        return uploadSignature(signature).then(function (path) {
          return rpc('fisa_attach_signature', { p_reference: r.reference, p_code: r.access_code, p_path: path, p_size: signature.size, p_mime: 'image/png' }).then(unwrap);
        });
      }
      var attach = Promise.resolve();
      if (isFile(signature) && signature.size) attach = attachSig().catch(function () { return attachSig().catch(function () { return null; }); });
      return attach.then(function () {
        writeTrack(r.reference, r.access_code);
        return { ok: true, reference: r.reference, access_code: r.access_code, lang: r.lang };
      });
    });
  }

  /* ------------------------------- routes ------------------------------- */
  function dispatch(method, path, query, json, fd) {
    if (method === 'GET' && path === '/api/public/content') return pub('content', { lang: H.locale }).then(function (r) { return r.content; });
    if (method === 'GET' && path === '/api/public/partners') return pub('partners').then(function (r) { return r.partners || []; });
    if (method === 'POST' && path === '/api/applications') { if (!fd) throw keyErr('api.contentRequired', 400); return submitApplication(fd); }
    if (method === 'POST' && path === '/api/tracking/access') {
      return pub('track_access', { reference: json.reference, code: json.code }).then(function (r) { writeTrack(json.reference, json.code); return { ok: true, dossier: r.dossier }; });
    }
    if (method === 'GET' && path === '/api/tracking/dossier') {
      var tk = readTrack(); if (!tk) return { ok: true, dossier: null };
      return pub('track_dossier', { reference: tk.reference, code: tk.code }).then(function (r) { return { ok: true, dossier: r.dossier }; }, function () { clearTrack(); return { ok: true, dossier: null }; });
    }
    if (method === 'POST' && path === '/api/tracking/logout') { clearTrack(); return { ok: true }; }
    if (method === 'GET' && path === '/api/tracking/photo') return trackingPhoto();
    if (method === 'GET' && path === '/api/tracking/signature') return trackingSignature();
    if (method === 'POST' && path === '/api/tracking/payment') {
      var tkp = readTrack(); if (!tkp) return Promise.reject(keyErr('api.trackExpired', 401));
      var pf = fd && fd.get('proof');
      if (!isFile(pf) || !pf.size) return Promise.reject(keyErr('err.payProofMissing', 400));
      return uploadProof(pf).then(function (up) {
        return payPub('payment_submit', { reference: tkp.reference, code: tkp.code, path: up.path, name: pf.name || 'justificatif', mime: up.mime, size: pf.size });
      }).then(function (r) { return { ok: true, dossier: r.dossier }; });
    }

    if (method === 'POST' && path === '/api/admin/login') {
      return rpc(RPC_ADM, { p_token: null, p_action: 'login', p_payload: { email: json.email, password: json.password } }).then(function (r) {
        unwrap(r); saveAdmin(r.token);
        return { ok: true, csrf: r.csrf || '', user: r.user, permissions: r.permissions || [] };
      });
    }
    if (method === 'POST' && path === '/api/admin/logout') {
      if (!readAdmin()) return { ok: true };
      return adm('logout', {}).then(function () { clearAdmin(); return { ok: true }; }, function () { clearAdmin(); return { ok: true }; });
    }
    if (method === 'GET' && path === '/api/admin/me') {
      if (!readAdmin()) return { ok: true, authenticated: false, csrf: null, user: null, permissions: [] };
      return adm('me', {}).then(function (r) { return r; }, function () { clearAdmin(); return { ok: true, authenticated: false, csrf: null, user: null, permissions: [] }; });
    }

    var m;
    if (method === 'GET' && path === '/api/admin/stats') return adm('stats');
    if (method === 'GET' && path === '/api/admin/applications') return adm('applications', { q: query.q || '', status: query.status || '', page: query.page || '1', limit: query.limit || '15' });
    if (method === 'GET' && (m = /^\/api\/admin\/applications\/(\d+)$/.exec(path))) return adm('application_detail', { id: Number(m[1]) });
    if (method === 'POST' && (m = /^\/api\/admin\/applications\/(\d+)\/status$/.exec(path))) return adm('application_status', { id: Number(m[1]), status: json.status, message: json.message });
    if (method === 'POST' && (m = /^\/api\/admin\/applications\/(\d+)\/notes$/.exec(path))) return adm('application_note', { id: Number(m[1]), body: json.body });
    if (method === 'GET' && (m = /^\/api\/admin\/applications\/(\d+)\/photo$/.exec(path))) return adminPhoto(Number(m[1]));
    if (method === 'GET' && (m = /^\/api\/admin\/applications\/(\d+)\/signature$/.exec(path))) return adminSignature(Number(m[1]));
    if (method === 'GET' && path === '/api/admin/members') return payAdm('members');
    if (method === 'GET' && path === '/api/admin/payments') return payAdm('list');
    if (method === 'POST' && path === '/api/admin/payments/request') return payAdm('request', { application_id: json.application_id, message: json.message || '' });
    if (method === 'GET' && path === '/api/admin/payments/settings') return payAdm('settings_get');
    if (method === 'POST' && path === '/api/admin/payments/settings') return payAdm('settings_save', { body: json.body || {} });
    if (method === 'GET' && (m = /^\/api\/admin\/payments\/(\d+)\/proof$/.exec(path))) return adminPaymentProof(Number(m[1]));
    if (method === 'POST' && (m = /^\/api\/admin\/payments\/(\d+)\/(confirm|reject|refund)$/.exec(path))) {
      var pact = m[2] === 'reject' ? 'reject_proof' : m[2];
      return payAdm(pact, { payment_id: Number(m[1]), message: json.message || '' });
    }
    if (method === 'POST' && (m = /^\/api\/admin\/members\/(\d+)\/card-status$/.exec(path))) return payAdm('card_status', { application_id: Number(m[1]), status: json.status });
    if (method === 'GET' && path === '/api/admin/partners') return adm('partners_list');
    if (method === 'POST' && path === '/api/admin/partners') return adm('partner_create', json);
    if (method === 'PATCH' && (m = /^\/api\/admin\/partners\/(\d+)$/.exec(path))) { var up = {}; Object.keys(json || {}).forEach(function (k) { up[k] = json[k]; }); up.id = Number(m[1]); return adm('partner_update', up); }
    if (method === 'DELETE' && (m = /^\/api\/admin\/partners\/(\d+)$/.exec(path))) return adm('partner_delete', { id: Number(m[1]) });
    if (method === 'POST' && path === '/api/admin/password') return adm('password', { current: json.current, next: json.next });
    throw keyErr('api.notFound', 404);
  }

  function trackingPhoto() {
    var tk = readTrack(); if (!tk) return Promise.reject(keyErr('api.trackExpired', 401));
    return pub('track_photo', { reference: tk.reference, code: tk.code }).then(function (r) {
      return storageBlob(r.path).then(function (blob) { return { __blob: true, blob: new Blob([blob], { type: r.mime || 'image/jpeg' }), filename: r.original_name || 'photo.jpg' }; });
    });
  }
  function adminPhoto(appId) {
    return adm('photo', { application_id: appId }).then(function (r) {
      return storageBlob(r.path).then(function (blob) { return { __blob: true, blob: new Blob([blob], { type: r.mime || 'image/jpeg' }), filename: r.original_name || 'photo.jpg' }; });
    });
  }
  function trackingSignature() {
    var tk = readTrack(); if (!tk) return Promise.reject(keyErr('api.trackExpired', 401));
    return pub('track_dossier', { reference: tk.reference, code: tk.code }).then(function (r) {
      var p = r && r.dossier && r.dossier.signature_path;
      return signatureBlob(p).then(function (blob) {
        if (!blob) throw keyErr('api.fileNotFound', 404);
        return { __blob: true, blob: blob, filename: 'signature.png' };
      });
    });
  }
  function adminSignature(appId) {
    return adminSignatureBlob(appId).then(function (blob) {
      if (!blob) throw keyErr('api.fileNotFound', 404);
      return { __blob: true, blob: blob, filename: 'signature.png' };
    });
  }

  /* ---------------------- interception de window.fetch ---------------------- */
  function fetchApi(input, init) {
    var raw = typeof input === 'string' ? input : ((input && input.url) || '');
    init = init || {};
    var method = String(init.method || 'GET').toUpperCase();
    var qi = raw.indexOf('?');
    var path = qi > -1 ? raw.slice(0, qi) : raw;
    var query = {};
    if (qi > -1) { new URLSearchParams(raw.slice(qi + 1)).forEach(function (v, k) { query[k] = v; }); }
    var body = init.body, fd = null, json = {};
    if (typeof FormData !== 'undefined' && body instanceof FormData) fd = body;
    else if (typeof body === 'string' && body.length) { try { json = JSON.parse(body) || {}; } catch (e) { return Promise.resolve(jsonResp(400, { ok: false, error: tr('api.badJson') })); } }
    return Promise.resolve().then(function () { return dispatch(method, path, query, json, fd); }).then(function (out) {
      if (out && out.__blob) return new Response(out.blob, { status: 200, headers: { 'Content-Type': out.blob.type || 'application/octet-stream' } });
      return jsonResp(200, out);
    }).catch(function (e) {
      if (!e) e = keyErr('api.server', 500);
      var o = { ok: false, error: e.message || tr('api.server') };
      if (e.data && e.data.errors) o.errors = e.data.errors;
      return jsonResp(e.status || 500, o);
    });
  }

  /* ------------------- téléchargements : PDF, carte, photo ------------------- */
  function download(url) {
    var path = String(url || '').split('?')[0], m;
    if (path === '/api/tracking/pdf') {
      var tk = readTrack(); if (!tk) return Promise.reject(keyErr('api.trackExpired', 401));
      return pub('track_pdf', { reference: tk.reference, code: tk.code }).then(function (r) { return H.FisaPdf.recap(r.application, r.documents || []); });
    }
    if (path === '/api/tracking/card') {
      var tk2 = readTrack(); if (!tk2) return Promise.reject(keyErr('api.trackExpired', 401));
      return pub('track_dossier', { reference: tk2.reference, code: tk2.code }).then(function (r) {
        var d = r.dossier || {}; if (!d.member) throw keyErr('api.cardNotIssued', 404);
        var member = { first_name: d.first_name, last_name: d.last_name, reference: d.reference,
          lang: d.lang || '',
          birth_date: d.birth_date || '', country: d.country || '',
          phone: d.phone || '', email: d.email || '',
          emergency_name: d.emergency_name || '', emergency_phone: d.emergency_phone || '',
          member_no: d.member.member_no, code: d.member.code, issued_at: d.member.issued_at, valid_from: d.member.valid_from, valid_until: d.member.valid_until, card_status: d.member.card_status || 'valid' };
        return Promise.all([
          pub('track_photo', { reference: tk2.reference, code: tk2.code }).then(function (p) { return storageBlob(p.path).catch(function () { return null; }); }, function () { return null; }),
          signatureBlob(d.signature_path)
        ]).then(function (parts) { return H.FisaPdf.card(member, parts[0], parts[1]); });
      });
    }
    if (path === '/api/tracking/photo') return trackingPhoto().then(function (r) { return { blob: r.blob, filename: r.filename }; });
    if ((m = /^\/api\/admin\/applications\/(\d+)\/pdf$/.exec(path))) {
      return adm('application_pdf', { id: Number(m[1]) }).then(function (r) { return H.FisaPdf.recap(r.application, []); });
    }
    if ((m = /^\/api\/admin\/applications\/(\d+)\/photo$/.exec(path))) {
      return adminPhoto(Number(m[1])).then(function (r) { return { blob: r.blob, filename: r.filename }; });
    }
    if ((m = /^\/api\/admin\/members\/(\d+)\/card$/.exec(path))) {
      var id = Number(m[1]);
      return adm('application_detail', { id: id }).then(function (r) {
        var a = r.application || {};
        if (!a.member_no) throw keyErr('api.cardNotIssued', 404);
        return Promise.all([
          adminPhoto(id).then(function (p) { return p.blob; }, function () { return null; }),
          adminSignatureBlob(id)
        ]).then(function (parts) { return H.FisaPdf.card(a, parts[0], parts[1]); });
      });
    }
    return Promise.reject(keyErr('api.notFound', 404));
  }

  H.remote = { fetch: fetchApi, download: download, photoObjectUrl: null };
})();
