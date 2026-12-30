/* eurobank — socle commun du site (site 100 % statique : aucun serveur, aucune installation)
   ------------------------------------------------------------------------------------
   1. Utilitaires d'interface (échappement, toasts, téléchargements, copie)
   2. Internationalisation : détection automatique (fr, en, it, pt), sélecteur, H.t()
   3. Couche API : toutes les routes /api/… exécutées dans le navigateur
   4. Stockage local : localStorage (eurobank_site_v2) + IndexedDB (pièces jointes)
   5. Récapitulatif PDF généré dans le navigateur (A4, Helvetica, WinAnsi), localisé
   app.js (site public) et admin.js (administration) s'appuient sur ce fichier. */
(function () {
  'use strict';
  var H = window.Hope = window.Hope || {};

  /* ============================================================
     1. UTILITAIRES D'INTERFACE
     ============================================================ */
  H.esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };
  H.el = function (sel, root) { return (root || document).querySelector(sel); };
  H.els = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  H.byId = function (id) { return document.getElementById(id); };
  H.setBusy = function (btn, busy) {
    if (!btn) return;
    btn.classList.toggle('loading', !!busy);
    btn.disabled = !!busy;
  };
  H.statusBadge = function (status) {
    var st = String(status || '');
    return '<span class="badge badge-' + H.esc(st) + '">' + H.esc(H.t('status.' + st)) + '</span>';
  };

  var toastTimer = null;
  H.toast = function (msg, kind) {
    var t = document.getElementById('hopeToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'hopeToast'; t.className = 'toast';
      t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite');
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.className = 'toast show' + (kind === 'err' ? ' err' : kind === 'ok' ? ' ok' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast' + (kind === 'err' ? ' err' : kind === 'ok' ? ' ok' : ''); }, 3600);
  };

  /** Enregistre un Blob sur l'appareil (téléchargement immédiat). */
  H.saveBlob = function (blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename || 'document'; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try { a.remove(); } catch (e) { /* ignore */ }
      try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
    }, 4000);
  };

  H.copyText = function (text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(String(text)).then(function () { return true; }, function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  };
  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = String(text); ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      return true;
    } catch (e) { return false; }
  }

  /* ============================================================
     2. INTERNATIONALISATION (fr, en, it, pt)
     - Détection : choix mémorisé > navigator.languages > navigator.language > fr
     - Traductions : locales/<lang>.json (source unique, aussi utilisée par le backend local et les PDF)
     ============================================================ */
  H.LANGS = ['ro', 'fr', 'it', 'en', 'pt', 'es'];
  H.DEFAULT_LANG = 'ro';
  var INTL = { ro: 'ro-RO', fr: 'fr-FR', en: 'en-GB', it: 'it-IT', pt: 'pt-PT', es: 'es-ES' };
  var LANG_STORE = 'hope_lang';

  H.locale = 'fr';
  H.dict = {};
  H.fallback = {};
  H._dicts = {};

  function normLang(lang) {
    if (lang && typeof lang === 'object') lang = lang[0];
    var base = String(lang || '').toLowerCase().split(/[-_,;\s]/)[0];
    return H.LANGS.indexOf(base) > -1 ? base : null;
  }
  H.normLang = normLang;

  H.detect = function () {
    try {
      var saved = normLang(window.localStorage.getItem(LANG_STORE));
      if (saved) return { lang: saved, source: 'saved' };
    } catch (e) { /* stockage indisponible */ }
    var list = [];
    try { if (navigator.languages && navigator.languages.length) list = Array.prototype.slice.call(navigator.languages); } catch (e) { list = []; }
    if (!list.length && navigator.language) list = [navigator.language];
    for (var i = 0; i < list.length; i++) {
      var b = normLang(list[i]);
      if (b) return { lang: b, source: 'browser' };
    }
    return { lang: H.DEFAULT_LANG, source: 'default' };
  };

  H.intlLocale = function (lang) { return INTL[lang || H.locale] || 'fr-FR'; };

  /* Dictionnaires embarqués (locales/<lang>.js) : secours quand fetch() est bloqué
     (page ouverte en file:// : Chrome refuse la lecture des fichiers .json locaux). */
  var localeScripts = {};
  function loadLocaleScript(lang) {
    if (window.HOPE_LOCALES && window.HOPE_LOCALES[lang]) return Promise.resolve(window.HOPE_LOCALES[lang]);
    if (localeScripts[lang]) return localeScripts[lang];
    localeScripts[lang] = new Promise(function (resolve, reject) {
      if (typeof document === 'undefined') { reject(new Error('locale ' + lang)); return; }
      var s = document.createElement('script');
      s.src = 'locales/' + lang + '.js?v=1';
      s.async = true;
      s.onload = function () {
        if (window.HOPE_LOCALES && window.HOPE_LOCALES[lang]) resolve(window.HOPE_LOCALES[lang]);
        else reject(new Error('locale ' + lang));
      };
      s.onerror = function () { reject(new Error('locale ' + lang)); };
      (document.head || document.documentElement).appendChild(s);
    });
    return localeScripts[lang];
  }

  H.loadDict = function (lang) {
    if (H._dicts[lang]) return Promise.resolve(H._dicts[lang]);
    function fromScript(l) {
      return loadLocaleScript(l).then(function (obj) { H._dicts[l] = obj; return obj; }, function (err) {
        /* pas de version embarquée pour cette langue : repli sur le français embarqué */
        if (l !== 'fr') return loadLocaleScript('fr').then(function (obj) { H._dicts[l] = obj; return obj; });
        throw err;
      });
    }
    return fetch('locales/' + lang + '.json?v=1', { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('locale ' + lang);
      return r.json();
    }).then(function (obj) { H._dicts[lang] = obj; return obj; }, function () { return fromScript(lang); });
  };

  /** Traduction : H.t('clé', {var: valeur}). Repli sur le français puis sur la clé. */
  H.t = function (key, vars) {
    var s = H.dict[key];
    if (s === undefined) s = H.fallback[key];
    if (s === undefined) return key;
    if (vars) {
      s = String(s).replace(/\{(\w+)\}/g, function (m, k) {
        return (vars[k] !== undefined && vars[k] !== null) ? String(vars[k]) : '';
      });
    }
    return s;
  };

  /** Applique les attributs data-i18n* du DOM (ou d'un sous-arbre). */
  H.applyStatic = function (root) {
    var scope = root || document;
    var each = function (sel, fn) { Array.prototype.forEach.call(scope.querySelectorAll(sel), fn); };
    each('[data-i18n]', function (el) { el.textContent = H.t(el.getAttribute('data-i18n')); });
    each('[data-i18n-placeholder]', function (el) { el.setAttribute('placeholder', H.t(el.getAttribute('data-i18n-placeholder'))); });
    each('[data-i18n-alt]', function (el) { el.setAttribute('alt', H.t(el.getAttribute('data-i18n-alt'))); });
    each('[data-i18n-aria-label]', function (el) { el.setAttribute('aria-label', H.t(el.getAttribute('data-i18n-aria-label'))); });
    each('[data-i18n-title]', function (el) { el.setAttribute('title', H.t(el.getAttribute('data-i18n-title'))); });
    each('select[data-lang-select]', function (sel) { if (sel.value !== H.locale) sel.value = H.locale; });
    document.documentElement.setAttribute('lang', H.locale);
  };

  /** Change la langue (mémorisée si persist !== false). Émet « hope:langchange ». */
  H.setLang = function (lang, persist) {
    var l = normLang(lang) || H.DEFAULT_LANG;
    return H.loadDict(l).then(function (dict) {
      H.dict = dict;
      H.locale = l;
      if (persist !== false) {
        try { window.localStorage.setItem(LANG_STORE, l); } catch (e) { /* ignore */ }
      }
      H.applyStatic(document);
      document.dispatchEvent(new CustomEvent('hope:langchange', { detail: { lang: l } }));
      return l;
    });
  };

  /** Initialise : charge le français (repli), détecte la langue, charge le dictionnaire, lie les sélecteurs. */
  H.init = function () {
    return H.loadDict('fr').then(function (fr) {
      H.fallback = fr || {};
      var d = H.detect();
      var chosen = d.lang || 'fr';
      var load = chosen === 'fr' ? Promise.resolve(fr) : H.loadDict(chosen).catch(function () { return fr; });
      return load.then(function (dict) {
        H.locale = chosen;
        H.dict = dict || {};
        Array.prototype.forEach.call(document.querySelectorAll('select[data-lang-select]'), function (sel) {
          if (sel.getAttribute('data-lang-bound')) return;
          sel.setAttribute('data-lang-bound', '1');
          sel.addEventListener('change', function () {
            H.setLang(sel.value, true).catch(function () { H.toast(H.t('api.server'), 'err'); });
          });
        });
        H.applyStatic(document);
        return d;
      });
    });
  };

  /* ----- Formats régionaux ----- */
  H.fmtDate = function (iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    try { return new Intl.DateTimeFormat(H.intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' }).format(d); }
    catch (e) { return String(iso).slice(0, 10); }
  };
  H.fmtDateTime = function (iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    try { return new Intl.DateTimeFormat(H.intlLocale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d); }
    catch (e) { return String(iso); }
  };
  H.fmtBytes = function (n) {
    var v = Number(n) || 0;
    var u = H.locale === 'fr' ? ['o', 'Ko', 'Mo'] : ['B', 'KB', 'MB'];
    if (v < 1024) return Math.round(v) + ' ' + u[0];
    if (v < 1024 * 1024) return Math.round(v / 1024) + ' ' + u[1];
    return (v / (1024 * 1024)).toFixed(1).replace('.', H.locale === 'fr' ? ',' : '.') + ' ' + u[2];
  };
  H.statusLabel = function (status) { return H.t('status.' + status); };

  /* ============================================================
     3. COUCHE API (appels /api/… traités dans le navigateur)
     ============================================================ */
  H.api = function (path, opts) {
    opts = opts || {};
    var headers = { 'X-Hope-Lang': H.locale || 'fr' };
    var init = { method: opts.method || 'GET', headers: headers, credentials: 'same-origin' };
    if (opts.formData) init.body = opts.formData;
    else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    if (opts.csrf) headers['X-CSRF-Token'] = opts.csrf;
    return fetch(path, init).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
        if (!res.ok) {
          var err = new Error((data && data.error) || ('HTTP ' + res.status));
          err.status = res.status; err.data = data;
          throw err;
        }
        return data || {};
      });
    }, function () {
      var ne = new Error(H.t('api.server'));
      ne.status = 0;
      throw ne;
    });
  };

  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : ((input && input.url) || '');
    if (url.indexOf('/api/') === 0) {
      /* Base distante (Supabase) si js/config.js est renseigné, sinon backend local. */
      if (H.remote) return H.remote.fetch(url, init || {});
      if (typeof handleFetch === 'function') return handleFetch(url, init || {});
    }
    if (nativeFetch) return nativeFetch(input, init);
    return Promise.reject(new Error('fetch indisponible'));
  };

  /* Liens « /api/… » (PDF, pièces jointes) : téléchargement par le backend local. */
  document.addEventListener('click', function (ev) {
    if (ev.defaultPrevented || (ev.button !== undefined && ev.button !== 0)) return;
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.indexOf('/api/') !== 0) return;
    ev.preventDefault();
    var pending = H.remote ? H.remote.download(href) : downloadFromApi(href);
    pending.then(function (res) {
      H.saveBlob(res.blob, res.filename);
    }, function (e) {
      H.toast((e && e.message) || H.t('api.server'), 'err');
    });
  });

  /* ============================================================
     4. BACKEND LOCAL — stockage et routes /api/…
     ============================================================ */
  var DB_KEY = 'eurobank_site_v2';
  var LEGACY_KEY = 'eurobank_site_v1';
  var SESSION_KEY = 'eurobank_admin_session';
  var TRACK_KEY = 'eurobank_track_session';
  var FILE_PREFIX = 'eurobank_site_file_';
  var IDB_NAME = 'eurobank_site_files';

  var STATUSES = ['received', 'in_review', 'info_requested', 'validated', 'rejected'];
  var PAY_STATUSES = ['pending', 'proof_received', 'verifying', 'confirmed', 'refund_pending', 'refunded'];
  var ROLES = ['super_admin', 'admin', 'agent'];
  var PERMS_BY_ROLE = {
    super_admin: ['applications', 'payments', 'settings', 'logs', 'users'],
    admin: ['applications', 'payments', 'settings', 'logs'],
    agent: ['applications']
  };
  var DOC_KINDS = { identite: { max: 1 } };
  var ALLOWED_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];
  var EXT_MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
  var LOGO_MIMES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' };
  var MAX_FILE = 8 * 1024 * 1024;
  var MAX_LOGO = 2 * 1024 * 1024;
  var SESSION_TTL = 12 * 3600 * 1000;
  var TRACK_TTL = 2 * 3600 * 1000;
  var CONTENT_KEYS = ['home_title', 'home_intro'];
  /* Coordonnées destinataires des frais de dossier : configurées par l'administrateur
     (Administration → Paiements), distinctes des coordonnées du bénéficiaire. */
  var DEFAULT_PAY_SETTINGS = {
    pay_holder: '', pay_iban: '', pay_bic: '',
    pay_bank: '', pay_address: '', pay_type: '', pay_motif: '',
    pay_amount: '200', pay_currency: 'EUR', pay_instructions: ''
  };
  var BENEFICIARY_DEFAULT_IBAN = 'IT66P03667016000010570231813';
  /* Anciens textes d'accueil (avant remplacement par « recevez votre Don ») */
  var OLD_HOME_INTROS = [
    'Complétez vos informations en quelques minutes et recevez votre récapitulatif PDF immédiatement.',
    'Completa i tuoi dati in pochi minuti e ricevi subito il riepilogo PDF.',
    'Complete your information in a few minutes and receive your PDF summary right away.',
    'Preencha os seus dados em poucos minutos e receba de imediato o resumo em PDF.'
  ];
  var STRUCT_DEFAULTS = { contact_email: 'contact@eurobank-espace.eu', contact_phone: '', contact_address: '' };

  /* Compte administrateur livré par défaut (à changer dès la première connexion). */
  var DEFAULT_ADMIN = { email: 'admin@eurobank-espace.eu', name: 'Administrateur eurobank', password: 'Eurobank-Admin-2026!' };

  var CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function nowIso() { return new Date().toISOString(); }
  function clean(v, max) {
    if (v === undefined || v === null) return '';
    var s = String(v).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
    return (max && s.length > max) ? s.slice(0, max) : s;
  }
  function parseIntSafe(v, fallback) {
    var n = parseInt(String(v === undefined || v === null ? '' : v), 10);
    return isFinite(n) ? n : fallback;
  }
  function isEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || '')); }
  function normalizeEmail(e) { return String(e || '').trim().toLowerCase(); }
  function normalizeCode(c) { return String(c || '').replace(/[^a-z0-9]/gi, '').toUpperCase(); }
  function formatCode(c) { var n = normalizeCode(c); return n.length === 8 ? n.slice(0, 4) + '-' + n.slice(4) : n; }
  function extOf(name) { var parts = String(name || '').toLowerCase().split('.'); return parts.length > 1 ? parts.pop() : ''; }
  function sanitizeFilename(name) {
    return String(name || 'document').replace(/[\u0000-\u001F\u007F]/g, '').replace(/[\\/]/g, '_').trim().slice(0, 140) || 'document';
  }

  function randomBytes(len) {
    var buf = new Uint8Array(len);
    var c = window.crypto || window.msCrypto;
    if (c && c.getRandomValues) c.getRandomValues(buf);
    else for (var i = 0; i < len; i++) buf[i] = Math.floor(Math.random() * 256);
    return buf;
  }
  function randomCode(len) {
    var buf = randomBytes(len); var out = '';
    for (var i = 0; i < len; i++) out += CODE_ALPHABET.charAt(buf[i] % CODE_ALPHABET.length);
    return out;
  }
  function randomHex(bytes) {
    var buf = randomBytes(bytes); var out = '';
    for (var i = 0; i < buf.length; i++) out += (buf[i] < 16 ? '0' : '') + buf[i].toString(16);
    return out;
  }

  /* ----- SHA-256 (Web Crypto si disponible, sinon repli JavaScript pur) ----- */
  function sha256Fallback(str) {
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) { bytes.push(0xC0 | (c >> 6), 0x80 | (c & 63)); }
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
        var c2 = str.charCodeAt(++i);
        var cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
        bytes.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else { bytes.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
    }
    var K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    var Hh = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var l = bytes.length;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    var hi = Math.floor(l / 0x20000000), lo = (l * 8) >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
    bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    var w = new Array(64);
    for (var off = 0; off < bytes.length; off += 64) {
      for (var t = 0; t < 16; t++) w[t] = ((bytes[off + t * 4] << 24) | (bytes[off + t * 4 + 1] << 16) | (bytes[off + t * 4 + 2] << 8) | bytes[off + t * 4 + 3]) | 0;
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = Hh[0], b = Hh[1], c = Hh[2], d = Hh[3], e = Hh[4], f = Hh[5], g = Hh[6], h = Hh[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      Hh[0] = (Hh[0] + a) | 0; Hh[1] = (Hh[1] + b) | 0; Hh[2] = (Hh[2] + c) | 0; Hh[3] = (Hh[3] + d) | 0;
      Hh[4] = (Hh[4] + e) | 0; Hh[5] = (Hh[5] + f) | 0; Hh[6] = (Hh[6] + g) | 0; Hh[7] = (Hh[7] + h) | 0;
    }
    return Hh.map(function (x) { return ('00000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
  }
  function sha256Hex(text) {
    var s = String(text == null ? '' : text);
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      try {
        return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(function (buf) {
          var b = new Uint8Array(buf); var out = '';
          for (var i = 0; i < b.length; i++) out += (b[i] < 16 ? '0' : '') + b[i].toString(16);
          return out;
        }, function () { return sha256Fallback(s); });
      } catch (e) { /* repli */ }
    }
    return Promise.resolve(sha256Fallback(s));
  }

  function validatePasswordPolicy(pw) {
    var s = String(pw || '');
    if (s.length < 10) return 'pw.tooShort';
    if (!/[A-Za-z]/.test(s) || !/[0-9]/.test(s)) return 'pw.tooWeak';
    return '';
  }

  /* ----- Traductions côté « backend » (mêmes fichiers locales/*.json) ----- */
  var dictCache = null;
  function ensureDicts() {
    if (dictCache) return Promise.resolve(dictCache);
    return Promise.all(H.LANGS.map(function (l) {
      return H.loadDict(l).catch(function () { return {}; });
    })).then(function (list) {
      dictCache = {};
      H.LANGS.forEach(function (l, i) { dictCache[l] = list[i] || {}; });
      return dictCache;
    });
  }
  function st(lang, key, vars) {
    var d = dictCache || {};
    var s = (d[lang] || {})[key];
    if (s === undefined) s = (d.fr || {})[key];
    if (s === undefined) return key;
    if (vars) {
      s = String(s).replace(/\{(\w+)\}/g, function (m, k) {
        return (vars[k] !== undefined && vars[k] !== null) ? String(vars[k]) : '';
      });
    }
    return s;
  }
  function contentDefault(lang, key) {
    var v = (dictCache[lang] || {})['content.' + key];
    if (v !== undefined) return v;
    v = (dictCache.fr || {})['content.' + key];
    return v !== undefined ? v : '';
  }
  function fmtDateLang(lang, iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    try { return new Intl.DateTimeFormat(INTL[lang] || 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).format(d); }
    catch (e) { return String(iso).slice(0, 10); }
  }

  /* ----- Erreurs API ----- */
  function ApiError(status, key, extra) { this.status = status; this.key = key; this.extra = extra || {}; }

  /* ----- Stockage : localStorage ----- */
  function readStore() {
    try {
      var raw = window.localStorage.getItem(DB_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function writeStore(db) {
    try { window.localStorage.setItem(DB_KEY, JSON.stringify(db)); }
    catch (e) { throw new ApiError(507, 'api.tooLarge'); }
  }
  function settingKeyFor(base, lang) { return lang === 'fr' ? base : base + '__' + lang; }
  var EDITABLE_KEYS = (function () {
    var out = ['contact_email', 'contact_phone', 'contact_address'];
    H.LANGS.forEach(function (l) {
      CONTENT_KEYS.forEach(function (k) { out.push(settingKeyFor(k, l)); });
    });
    return out;
  })();
  var PAY_KEYS = ['pay_holder', 'pay_iban', 'pay_bic', 'pay_bank', 'pay_address', 'pay_type', 'pay_motif', 'pay_amount', 'pay_currency', 'pay_instructions'];

  function seedSettings(db) {
    if (!db.settings) db.settings = {};
    var s = db.settings;
    Object.keys(STRUCT_DEFAULTS).forEach(function (k) { if (s[k] === undefined) s[k] = String(STRUCT_DEFAULTS[k]); });
    H.LANGS.forEach(function (lang) {
      CONTENT_KEYS.forEach(function (k) {
        var sk = settingKeyFor(k, lang);
        if (s[sk] === undefined || String(s[sk]).trim() === '') s[sk] = contentDefault(lang, k);
      });
    });
    PAY_KEYS.forEach(function (k) { if (s[k] === undefined || s[k] === '') s[k] = String(DEFAULT_PAY_SETTINGS[k] || ''); });
  }
  function newDb() {
    return {
      v: 3, settings: {}, users: [], applications: [], history: [], notes: [], documents: [],
      notifications: [], logs: [], payments: [],
      seq: { user: 0, application: 0, document: 0, history: 0, note: 0, notification: 0, log: 0, payment: 0 }
    };
  }
  function ensureDb() {
    return ensureDicts().then(function () {
      var db = readStore();
      if (!db || !db.seq) {
        try { window.localStorage.removeItem(LEGACY_KEY); } catch (e) { /* ignore */ }
        db = newDb();
        seedSettings(db);
        db.seq.user = 1;
        var salt = randomHex(16);
        return sha256Hex(salt + ':' + DEFAULT_ADMIN.password).then(function (hash) {
          db.users.push({
            id: 1, email: DEFAULT_ADMIN.email, name: DEFAULT_ADMIN.name, role: 'super_admin',
            password_salt: salt, password_hash: hash, active: 1, created_at: nowIso(), last_login_at: null
          });
          writeStore(db);
          return db;
        });
      }
      seedSettings(db);
      return db;
    });
  }
  function migrate(db) {
    var changed = false;
    if (!db.v || db.v < 3) {
      /* Ancienne version : les coordonnées de paiement recopiaient par erreur celles du bénéficiaire. */
      var s = db.settings || {};
      if (String(s.pay_iban || '').replace(/\s+/g, '').toUpperCase() === BENEFICIARY_DEFAULT_IBAN) {
        s.pay_holder = ''; s.pay_iban = ''; s.pay_bic = ''; s.pay_bank = ''; s.pay_address = '';
        changed = true;
      }
      db.v = 3;
      changed = true;
    }
    if (!db.v || db.v < 5) {
      var st4 = db.settings || {};
      ['home_intro', 'home_intro__it', 'home_intro__en', 'home_intro__pt'].forEach(function (k) {
        var lg = k.indexOf('__') > -1 ? k.split('__')[1] : 'fr';
        if (OLD_HOME_INTROS.indexOf(String(st4[k] || '').trim()) > -1) {
          st4[k] = contentDefault(lg, 'home_intro');
          changed = true;
        }
      });
      db.v = 5;
      changed = true;
    }
    return changed;
  }
  /* Chaque requête relit le stockage : les changements faits dans un autre onglet sont visibles aussitôt. */
  function ready() {
    return ensureDicts().then(function () {
      var db = readStore();
      if (!db || !db.seq) return ensureDb();
      seedSettings(db);
      if (migrate(db)) writeStore(db);
      return db;
    });
  }

  /* ----- Pièces jointes : IndexedDB (repli data URL dans localStorage) ----- */
  var idbPromise = null;
  function openIdb() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('no-idb')); return; }
      var rq;
      try { rq = window.indexedDB.open(IDB_NAME, 1); } catch (e) { reject(e); return; }
      rq.onupgradeneeded = function () {
        var d = rq.result;
        if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
      };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { reject(rq.error || new Error('idb')); };
    });
    idbPromise.catch(function () { idbPromise = null; });
    return idbPromise;
  }
  function idbOp(mode, fn) {
    return openIdb().then(function (dbx) {
      return new Promise(function (resolve, reject) {
        var tx = dbx.transaction('files', mode);
        var rq = fn(tx.objectStore('files'));
        tx.oncomplete = function () { resolve(rq ? rq.result : undefined); };
        tx.onerror = function () { reject(tx.error || new Error('idb')); };
        tx.onabort = function () { reject(tx.error || new Error('idb')); };
      });
    });
  }
  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var s = String(fr.result || '');
        var i = s.indexOf(',');
        resolve(i > -1 ? s.slice(i + 1) : '');
      };
      fr.onerror = function () { reject(fr.error || new Error('read')); };
      fr.readAsDataURL(file);
    });
  }
  function dataUrlToBlob(url) {
    var i = url.indexOf(',');
    var head = url.slice(0, i), body = url.slice(i + 1);
    var mime = (head.split(':')[1] || '').split(';')[0] || 'application/octet-stream';
    var binary = atob(body);
    var len = binary.length;
    var bytes = new Uint8Array(len);
    for (var k = 0; k < len; k++) bytes[k] = binary.charCodeAt(k);
    return new Blob([bytes], { type: mime });
  }
  function filePut(id, blob) {
    return idbOp('readwrite', function (store) { return store.put(blob, String(id)); }).catch(function () {
      return fileToBase64(blob).then(function (b64) {
        var mime = blob.type || 'application/octet-stream';
        try { window.localStorage.setItem(FILE_PREFIX + id, 'data:' + mime + ';base64,' + b64); }
        catch (e) { throw new ApiError(507, 'api.tooLarge'); }
      });
    });
  }
  function fileGet(id) {
    function fromLocal() {
      var url = null;
      try { url = window.localStorage.getItem(FILE_PREFIX + id); } catch (e) { url = null; }
      return url ? dataUrlToBlob(url) : null;
    }
    return idbOp('readonly', function (store) { return store.get(String(id)); }).then(function (blob) {
      if (blob) return blob;
      return fromLocal();
    }).catch(function () { return fromLocal(); });
  }

  /* ----- Sessions ----- */
  function readSession() {
    try {
      var s = JSON.parse(window.localStorage.getItem(SESSION_KEY) || 'null');
      if (!s || !s.userId || !s.exp || s.exp < Date.now()) return null;
      return s;
    } catch (e) { return null; }
  }
  function writeSession(s) {
    try {
      if (s) window.localStorage.setItem(SESSION_KEY, JSON.stringify(s));
      else window.localStorage.removeItem(SESSION_KEY);
    } catch (e) { throw new ApiError(507, 'api.tooLarge'); }
  }
  function readTrack() {
    try {
      var s = JSON.parse(window.sessionStorage.getItem(TRACK_KEY) || 'null');
      if (!s || !s.appId || !s.exp || s.exp < Date.now()) return null;
      return s;
    } catch (e) { return null; }
  }
  function setTrack(appId) {
    try { window.sessionStorage.setItem(TRACK_KEY, JSON.stringify({ appId: appId, exp: Date.now() + TRACK_TTL })); }
    catch (e) { /* suivi manuel possible avec la référence et le code */ }
  }
  function clearTrack() {
    try { window.sessionStorage.removeItem(TRACK_KEY); } catch (e) { /* ignore */ }
  }

  /* ----- Contenu public ----- */
  function contentSetting(db, lang, key) {
    var s = db.settings;
    if (lang !== 'fr') {
      var v = s[key + '__' + lang];
      if (v !== undefined && String(v).trim() !== '') return v;
    }
    var fr = s[key];
    if (fr !== undefined) return fr;
    return contentDefault(lang, key);
  }
  function logoUrl(db) { return db.settings.logo_data || 'assets/images/eurobank-logo.svg'; }

  function publicContent(db, lang) {
    var s = db.settings;
    var pay = {};
    PAY_KEYS.forEach(function (k) { pay[k] = s[k] || DEFAULT_PAY_SETTINGS[k] || ''; });
    return {
      lang: lang,
      langs: H.LANGS,
      default_lang: H.DEFAULT_LANG,
      brand: { name: 'eurobank', full: 'Espace personnel sécurisé eurobank', partner: '' },
      home: {
        title: contentSetting(db, lang, 'home_title'),
        intro: contentSetting(db, lang, 'home_intro')
      },
      payment: pay,
      contact: { email: s.contact_email || '', phone: s.contact_phone || '', address: s.contact_address || '' },
      logo: logoUrl(db)
    };
  }

  /* ----- Suivi ----- */
  function trackingPayload(db, appId) {
    var app = db.applications.find(function (a) { return a.id === appId; });
    if (!app) return null;
    var hist = db.history.filter(function (h) { return h.application_id === appId; })
      .sort(function (a, b) { return (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id - b.id); });
    var pay = (db.payments || []).find(function (p) { return p.application_id === appId; });
    return {
      reference: app.reference,
      first_name: app.first_name,
      last_name: app.last_name,
      status: app.status,
      lang: app.lang,
      submitted_at: app.created_at,
      status_updated_at: app.status_updated_at,
      payment: pay ? { status: pay.verification_status, amount: pay.amount, currency: pay.currency, reference: pay.payment_reference, app_reference: pay.reference } : null,
      timeline: hist.map(function (h) {
        return { status: h.status, message: h.public_message || '', date: h.created_at, by_team: h.origin !== 'public' };
      })
    };
  }

  /* ----- Notifications (messages préparés, dans la langue du dossier) ----- */
  function queueNotification(db, applicationId, kind, extra) {
    var app = db.applications.find(function (a) { return a.id === applicationId; });
    if (!app) return null;
    var lang = normLang(app.lang) || 'fr';
    var vars = {
      reference: app.reference,
      name: (app.first_name + ' ' + app.last_name).trim(),
      program: 'eurobank',
      date: fmtDateLang(lang, app.created_at),
      status: st(lang, 'status.' + app.status),
      message: (extra && extra.message) || ''
    };
    var prefix = kind === 'received' ? 'notif.received.' : 'notif.status.';
    var subject = st(lang, prefix + 'subject', vars);
    var body = st(lang, prefix + 'body', vars);
    db.notifications.push({
      id: ++db.seq.notification, application_id: applicationId, template_key: kind,
      to_email: app.email, subject: subject, body: body, status: 'queued', created_at: nowIso(), sent_at: null
    });
    return db.seq.notification;
  }

  /* ----- Journal ----- */
  function logAdmin(db, actor, action, entity, entityId, details) {
    var detailsStr = '';
    if (details) {
      detailsStr = typeof details === 'string' ? details : JSON.stringify(details);
      if (detailsStr.length > 2000) detailsStr = detailsStr.slice(0, 2000) + '…';
    }
    db.logs.push({
      id: ++db.seq.log,
      actor_email: actor ? actor.email : 'système',
      action: action,
      entity: String(entity || ''),
      entity_id: (entityId === undefined || entityId === null) ? '' : String(entityId),
      details: detailsStr,
      created_at: nowIso()
    });
    if (db.logs.length > 1000) db.logs.splice(0, db.logs.length - 1000);
  }

  /* ----- Validation de la demande ----- */
  function validateApplication(db, lang, fields, filesByKind, proofFile) {
    var errors = {};
    var data = {};
    var E = function (key, vars) { return st(lang, 'err.' + key, vars); };

    var lastName = clean(fields.last_name, 80);
    var firstName = clean(fields.first_name, 80);
    var email = clean(fields.email, 160).toLowerCase();
    var phone = clean(fields.phone, 30);
    var address = clean(fields.address, 200);
    var country = clean(fields.country, 80);
    var bankHolder = clean(fields.bank_holder, 120);
    var bankIban = clean(fields.bank_iban, 42).replace(/\s+/g, '').toUpperCase();
    var bankBic = clean(fields.bank_bic, 16).toUpperCase();
    var bankName = clean(fields.bank_name, 120);
    var bankAddress = clean(fields.bank_address, 200);
    var bankConsent = ['1', 'on', 'true', 'oui'].indexOf(String(fields.bank_consent || '').toLowerCase()) > -1;
    var consent = ['1', 'on', 'true', 'oui'].indexOf(String(fields.consent || '').toLowerCase()) > -1;
    var payRef = clean(fields.pay_ref, 40).toUpperCase();

    if (lastName.length < 2) errors.last_name = E('last_name');
    if (firstName.length < 2) errors.first_name = E('first_name');
    if (address.length < 5) errors.address = E('address');
    if (country.length < 2) errors.country = E('country');
    if (!isEmail(email)) errors.email = E('email');
    if (!phone || !/^[+0-9 ().\-]{6,25}$/.test(phone)) errors.phone = E('phone');

    if (bankHolder.length < 2) errors.bank_holder = E('bank_holder');
    if (!/^[A-Z]{2}[0-9A-Z]{13,32}$/.test(bankIban)) errors.bank_iban = E('bank_iban');
    if (!/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(bankBic)) errors.bank_bic = E('bank_bic');
    if (bankName.length < 2) errors.bank_name = E('bank_name');
    if (bankAddress.length < 5) errors.bank_address = E('bank_address');
    if (!bankConsent) errors.bank_consent = E('bank_consent');

    if (!consent) errors.consent = E('consent');

    var validFile = function (f) {
      if (!f.size || f.size < 32) return 'file_empty';
      if (f.size > MAX_FILE) return 'file_size';
      var ext = extOf(f.name);
      if (ALLOWED_EXT.indexOf(ext) === -1) return 'file_type';
      return '';
    };
    var makeDoc = function (kind, f) {
      var ext = extOf(f.name);
      return {
        kind: kind, original_name: sanitizeFilename(f.name),
        ext: ext === 'jpeg' ? 'jpg' : ext,
        mime: (f.type && /^image\/(jpeg|png|webp)$|^application\/pdf$/.test(f.type)) ? f.type : (EXT_MIME[ext] || 'application/octet-stream'),
        size: f.size, file: f
      };
    };

    /* Documents joints (facultatifs) */
    var docs = [];
    Object.keys(DOC_KINDS).forEach(function (kind) {
      var def = DOC_KINDS[kind];
      var list = (filesByKind[kind] || []).filter(function (f) { return f && f.name; });
      var piece = st(lang, 'doc.' + kind);
      if (list.length > def.max) errors['doc_' + kind] = E('doc_max', { max: def.max, piece: piece });
      for (var i = 0; i < list.length; i++) {
        var f = list[i];
        if (errors['doc_' + kind]) break;
        var bad = validFile(f);
        if (bad) { errors['doc_' + kind] = E(bad); break; }
        docs.push(makeDoc(kind, f));
      }
    });

    /* Justificatif de paiement (obligatoire) */
    var proof = null;
    if (!proofFile || !proofFile.name) errors.proof = E('proof_missing');
    else {
      var pbad = validFile(proofFile);
      if (pbad) errors.proof = E('file_type');
      else proof = makeDoc('proof', proofFile);
    }

    data.last_name = lastName; data.first_name = firstName;
    data.email = email; data.phone = phone; data.address = address; data.country = country;
    data.consent = consent ? 1 : 0;
    data.bank_holder = bankHolder; data.bank_iban = bankIban; data.bank_bic = bankBic;
    data.bank_name = bankName; data.bank_address = bankAddress; data.bank_consent = bankConsent ? 1 : 0;
    data.pay_ref = payRef;
    return { errors: errors, data: data, docs: docs, proof: proof };
  }

  function createApplication(db, data, docs, lang, proof) {
    var year = new Date().getFullYear();
    var reference = '';
    for (var i = 0; i < 15; i++) {
      var cand = 'EURO-' + year + '-' + randomCode(6);
      if (!db.applications.some(function (a) { return a.reference === cand; })) { reference = cand; break; }
    }
    if (!reference) throw new ApiError(500, 'api.server');
    var accessCode = randomCode(8);
    return sha256Hex(normalizeCode(accessCode)).then(function (accessHash) {
      var now = nowIso();
      var appId = ++db.seq.application;
      var app = {
        id: appId, reference: reference, access_hash: accessHash, lang: lang, status: 'received',
        last_name: data.last_name, first_name: data.first_name,
        email: data.email, phone: data.phone, address: data.address, country: data.country,
        consent: data.consent,
        bank_holder: data.bank_holder, bank_iban: data.bank_iban, bank_bic: data.bank_bic,
        bank_name: data.bank_name, bank_address: data.bank_address, bank_consent: data.bank_consent,
        pay_ref: data.pay_ref,
        created_at: now, updated_at: now, status_updated_at: now
      };
      db.applications.push(app);

      var chain = Promise.resolve();
      var allDocs = docs.slice();
      if (proof) allDocs.push(proof);
      allDocs.forEach(function (d) {
        chain = chain.then(function () {
          var docId = ++db.seq.document;
          return filePut(docId, d.file).then(function () {
            db.documents.push({
              id: docId, application_id: appId, kind: d.kind, original_name: d.original_name,
              stored_name: 'dem' + appId + '-' + d.kind + '-' + docId + '.' + d.ext,
              mime: d.mime, size: d.size, uploaded_at: now
            });
          });
        });
      });

      return chain.then(function () {
        db.history.push({
          id: ++db.seq.history, application_id: appId, status: 'received', public_message: '',
          actor_label: '', origin: 'public', created_at: now
        });
        if (!db.payments) db.payments = [];
        var payId = ++db.seq.payment;
        var settings = db.settings || {};
        var payRecord = {
          id: payId, payment_id: 'PAY' + String(payId).padStart(6, '0'),
          application_id: appId, reference: reference,
          amount: Number(settings.pay_amount || DEFAULT_PAY_SETTINGS.pay_amount) || 200,
          currency: settings.pay_currency || DEFAULT_PAY_SETTINGS.pay_currency || 'EUR',
          payment_reference: data.pay_ref || ('PAY-' + reference),
          transaction_ref: '', proof_document_id: null,
          proof_submitted_at: now, verification_status: 'proof_received',
          confirmed_at: null, refund_status: 'none', refund_amount: 0, refunded_at: null,
          verified_by: null, history: [
            { at: now, actor: 'public', action: 'proof_received', status: 'proof_received' }
          ],
          created_at: now, updated_at: now
        };
        var proofDoc = db.documents.filter(function (d) { return d.application_id === appId && d.kind === 'proof'; })[0];
        if (proofDoc) payRecord.proof_document_id = proofDoc.id;
        db.payments.push(payRecord);
        queueNotification(db, appId, 'received', {});
        writeStore(db);
        setTrack(appId);
        return { appId: appId, reference: reference, accessCode: accessCode };
      }).catch(function (e) {
        db.applications = db.applications.filter(function (a) { return a.id !== appId; });
        db.documents = db.documents.filter(function (d) { return d.application_id !== appId; });
        if (db.payments) db.payments = db.payments.filter(function (p) { return p.application_id !== appId; });
        if (e instanceof ApiError) throw e;
        throw new ApiError(507, 'api.tooLarge');
      });
    });
  }

  /* ----- Administration ----- */
  function perms(role) { return PERMS_BY_ROLE[role] || []; }
  function safeUser(u) {
    return { id: u.id, email: u.email, name: u.name, role: u.role, active: !!u.active, created_at: u.created_at, last_login_at: u.last_login_at || null };
  }
  function requireAdmin(ctx, opts) {
    opts = opts || {};
    var s = readSession();
    var user = s ? ctx.db.users.find(function (u) { return u.id === s.userId; }) : null;
    if (!s || !user || !user.active) throw new ApiError(401, 'api.sessionExpired');
    if (opts.perm && perms(user.role).indexOf(opts.perm) === -1) throw new ApiError(403, 'api.forbidden');
    if (opts.csrf && String(ctx.headers['x-csrf-token'] || '') !== s.csrf) throw new ApiError(403, 'api.csrf');
    return { session: s, user: user };
  }
  function byCreatedDesc(a, b) {
    if (a.created_at < b.created_at) return 1;
    if (a.created_at > b.created_at) return -1;
    return b.id - a.id;
  }
  function byIdAsc(a, b) { return a.id - b.id; }

  function applicationDetail(db, id) {
    var app = db.applications.find(function (a) { return a.id === id; });
    if (!app) throw new ApiError(404, 'api.appNotFound');
    var out = {};
    Object.keys(app).forEach(function (k) { if (k !== 'access_hash') out[k] = app[k]; });
    var docs = db.documents.filter(function (d) { return d.application_id === id; }).sort(byIdAsc).map(function (d) {
      return {
        id: d.id, kind: d.kind, original_name: d.original_name, mime: d.mime, size: d.size, uploaded_at: d.uploaded_at,
        url: '/api/admin/applications/' + id + '/documents/' + d.id
      };
    });
    var notes = db.notes.filter(function (n) { return n.application_id === id; }).sort(byCreatedDesc).map(function (n) {
      return { id: n.id, author_name: n.author_name, body: n.body, created_at: n.created_at };
    });
    var history = db.history.filter(function (h) { return h.application_id === id; }).sort(byCreatedDesc).map(function (h) {
      return { id: h.id, status: h.status, public_message: h.public_message, actor_label: h.actor_label, origin: h.origin, created_at: h.created_at };
    });
    var notifications = db.notifications.filter(function (n) { return n.application_id === id; }).sort(byCreatedDesc).map(function (n) {
      return { id: n.id, template_key: n.template_key, to_email: n.to_email, subject: n.subject, body: n.body, status: n.status, created_at: n.created_at };
    });
    return { application: out, documents: docs, notes: notes, history: history, notifications: notifications, pdf_url: '/api/admin/applications/' + id + '/pdf' };
  }

  function settingLimit(key) {
    var base = String(key).split('__')[0];
    if (base === 'contact_email') return 160;
    if (base === 'contact_phone') return 60;
    if (base === 'contact_address') return 300;
    if (base === 'home_title') return 140;
    if (base === 'home_intro') return 700;
    return 1000;
  }
  function settingsPayload(db) {
    var s = db.settings;
    var out = {};
    EDITABLE_KEYS.forEach(function (k) { out[k] = (s[k] !== undefined && s[k] !== null) ? s[k] : ''; });
    PAY_KEYS.forEach(function (k) { out[k] = (s[k] !== undefined && s[k] !== null) ? s[k] : (DEFAULT_PAY_SETTINGS[k] || ''); });
    out.logo_url = logoUrl(db);
    out.logo_custom = !!s.logo_data;
    return out;
  }

  /* ----- PDF : Blob récapitulatif ----- */
  var currentDb = null;
  function findPayment(appId) {
    var db = currentDb;
    if (!db) return null;
    return (db.payments || []).find(function (p) { return p.application_id === appId; }) || null;
  }
  function pdfBlob(db, app) {
    currentDb = db;
    return ensureDicts().then(function (dicts) {
      var docs = db.documents.filter(function (d) { return d.application_id === app.id; }).sort(byIdAsc)
        .map(function (d) { return { kind: d.kind, original_name: d.original_name, mime: d.mime, size: d.size }; });
      var blob = buildPdf(app, docs, { lang: normLang(app.lang) || 'it', programName: 'eurobank', generatedAt: nowIso(), dicts: dicts });
      return { __blob: true, blob: blob, filename: 'recapitulatif-' + app.reference + '.pdf' };
    });
  }

  /* ============================================================
     4 bis. ROUTES /api/…
     ============================================================ */
  var ROUTES = [];
  function route(method, re, fn) { ROUTES.push({ method: method, re: re, fn: fn }); }

  /* ---- Public ---- */
  route('GET', /^\/api\/public\/content$/, function (c) { return publicContent(c.db, c.lang); });

  route('POST', /^\/api\/applications$/, function (c) {
    if (!c.formData) throw new ApiError(400, 'api.contentRequired');
    var fd = c.formData;
    var fields = {};
    ['last_name', 'first_name', 'address', 'country', 'phone', 'email',
      'bank_holder', 'bank_iban', 'bank_bic', 'bank_name', 'bank_address', 'bank_consent',
      'consent', 'pay_ref'].forEach(function (n) {
      var v = fd.get(n);
      fields[n] = (v === null || v === undefined) ? '' : String(v);
    });
    var filesByKind = {};
    Object.keys(DOC_KINDS).forEach(function (kind) {
      filesByKind[kind] = fd.getAll('doc_' + kind).filter(function (f) { return f && typeof f === 'object' && typeof f.size === 'number'; });
    });
    var proofFile = fd.get('proof');
    if (proofFile && typeof proofFile === 'object' && typeof proofFile.size !== 'number') proofFile = null;
    var res = validateApplication(c.db, c.lang, fields, filesByKind, proofFile);
    if (Object.keys(res.errors).length) throw new ApiError(422, 'err.form', { errors: res.errors });
    return createApplication(c.db, res.data, res.docs, c.lang, res.proof).then(function (out) {
      return { ok: true, reference: out.reference, access_code: formatCode(out.accessCode), lang: c.lang };
    });
  });

  route('POST', /^\/api\/tracking\/access$/, function (c) {
    var reference = clean(c.json.reference, 40).toUpperCase().replace(/\s+/g, '');
    var code = normalizeCode(c.json.code);
    var app = reference ? c.db.applications.find(function (a) { return a.reference === reference; }) : null;
    if (!app) throw new ApiError(401, 'api.trackDenied');
    return sha256Hex(code).then(function (hash) {
      if (hash !== app.access_hash) throw new ApiError(401, 'api.trackDenied');
      setTrack(app.id);
      return { ok: true, dossier: trackingPayload(c.db, app.id) };
    });
  });

  route('GET', /^\/api\/tracking\/dossier$/, function (c) {
    var t = readTrack();
    if (!t) return { ok: true, dossier: null };
    var payload = trackingPayload(c.db, t.appId);
    if (!payload) throw new ApiError(404, 'api.trackNotFound');
    return { ok: true, dossier: payload };
  });

  route('POST', /^\/api\/tracking\/logout$/, function () { clearTrack(); return { ok: true }; });

  route('GET', /^\/api\/tracking\/pdf$/, function (c) {
    var t = readTrack();
    if (!t) throw new ApiError(401, 'api.trackExpired');
    var app = c.db.applications.find(function (a) { return a.id === t.appId; });
    if (!app) throw new ApiError(404, 'api.trackNotFound');
    return pdfBlob(c.db, app);
  });

  /* ---- Administration : authentification ---- */
  route('POST', /^\/api\/admin\/login$/, function (c) {
    var email = normalizeEmail(c.json.email);
    var password = String(c.json.password || '');
    var user = c.db.users.find(function (u) { return String(u.email || '').toLowerCase() === email; });
    var work = (user && user.active)
      ? sha256Hex(user.password_salt + ':' + password).then(function (h) { return h === user.password_hash; })
      : Promise.resolve(false);
    return work.then(function (ok) {
      if (!ok) throw new ApiError(401, 'api.loginInvalid');
      var session = { userId: user.id, csrf: randomHex(24), exp: Date.now() + SESSION_TTL };
      writeSession(session);
      user.last_login_at = nowIso();
      logAdmin(c.db, user, 'auth.login', 'admin_user', user.id, '');
      writeStore(c.db);
      return {
        ok: true, csrf: session.csrf,
        user: { id: user.id, email: user.email, name: user.name, role: user.role },
        permissions: perms(user.role)
      };
    });
  });

  route('POST', /^\/api\/admin\/logout$/, function (c) {
    var s = readSession();
    if (s && String(c.headers['x-csrf-token'] || '') === s.csrf) {
      var u = c.db.users.find(function (x) { return x.id === s.userId; });
      if (u) { logAdmin(c.db, u, 'auth.logout', 'admin_user', u.id, ''); writeStore(c.db); }
      try { writeSession(null); } catch (e) { /* ignore */ }
    }
    return { ok: true };
  });

  route('GET', /^\/api\/admin\/me$/, function (c) {
    var s = readSession();
    var user = s ? c.db.users.find(function (u) { return u.id === s.userId && u.active; }) : null;
    if (!s || !user) return { ok: true, authenticated: false, csrf: null, user: null, permissions: [] };
    return {
      ok: true, authenticated: true, csrf: s.csrf,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      permissions: perms(user.role)
    };
  });

  route('POST', /^\/api\/admin\/password$/, function (c) {
    var a = requireAdmin(c, { csrf: true });
    var current = String(c.json.current || '');
    var next = String(c.json.next || '');
    return sha256Hex(a.user.password_salt + ':' + current).then(function (h) {
      if (h !== a.user.password_hash) throw new ApiError(400, 'api.currentPasswordWrong');
      var policy = validatePasswordPolicy(next);
      if (policy) throw new ApiError(400, policy);
      var salt = randomHex(16);
      return sha256Hex(salt + ':' + next).then(function (nh) {
        a.user.password_salt = salt;
        a.user.password_hash = nh;
        logAdmin(c.db, a.user, 'auth.password', 'admin_user', a.user.id, '');
        writeStore(c.db);
        return { ok: true };
      });
    });
  });

  /* ---- Administration : statistiques ---- */
  route('GET', /^\/api\/admin\/stats$/, function (c) {
    requireAdmin(c);
    var counts = {};
    STATUSES.forEach(function (s) { counts[s] = 0; });
    c.db.applications.forEach(function (a) { if (counts[a.status] !== undefined) counts[a.status] += 1; });
    var total = STATUSES.reduce(function (n, s) { return n + counts[s]; }, 0);
    var recent = c.db.applications.slice().sort(byCreatedDesc).slice(0, 8).map(function (a) {
      return { id: a.id, reference: a.reference, last_name: a.last_name, first_name: a.first_name, email: a.email, country: a.country, status: a.status, created_at: a.created_at };
    });
    var pays = c.db.payments || [];
    var pendingPay = pays.filter(function (p) { return p.verification_status === 'proof_received' || p.verification_status === 'verifying'; }).length;
    var confirmed = pays.filter(function (p) { return p.verification_status === 'confirmed'; }).length;
    var refunds = pays.filter(function (p) { return p.verification_status === 'refund_pending' || p.verification_status === 'refunded'; }).length;
    var latestPay = pays.slice().sort(byCreatedDesc).slice(0, 6);
    counts.total = total;
    return { ok: true, counts: counts, recent: recent, pendingPay: pendingPay, confirmedPay: confirmed, refunds: refunds, latestPay: latestPay };
  });

  /* ---- Administration : demandes ---- */
  route('GET', /^\/api\/admin\/applications$/, function (c) {
    requireAdmin(c);
    var q = clean(c.query.q, 100).toLowerCase();
    var status = STATUSES.indexOf(c.query.status) > -1 ? c.query.status : '';
    var page = Math.max(1, parseIntSafe(c.query.page, 1));
    var limit = Math.min(50, Math.max(1, parseIntSafe(c.query.limit, 15)));
    var filtered = c.db.applications.filter(function (a) {
      if (status && a.status !== status) return false;
      if (!q) return true;
      return [a.reference, a.last_name, a.first_name, a.email, a.country].some(function (v) {
        return String(v || '').toLowerCase().indexOf(q) > -1;
      });
    }).sort(byCreatedDesc);
    var total = filtered.length;
    var rows = filtered.slice((page - 1) * limit, page * limit).map(function (a) {
      return { id: a.id, reference: a.reference, first_name: a.first_name, last_name: a.last_name, email: a.email, country: a.country, status: a.status, created_at: a.created_at };
    });
    var counts = {};
    STATUSES.forEach(function (s) { counts[s] = 0; });
    c.db.applications.forEach(function (a) { if (counts[a.status] !== undefined) counts[a.status] += 1; });
    return { ok: true, rows: rows, total: total, page: page, pages: Math.max(1, Math.ceil(total / limit)), limit: limit, counts: counts };
  });

  route('GET', /^\/api\/admin\/applications\/(\d+)$/, function (c) {
    requireAdmin(c);
    return Object.assign({ ok: true }, applicationDetail(c.db, Number(c.params[0])));
  });

  route('POST', /^\/api\/admin\/applications\/(\d+)\/status$/, function (c) {
    var a = requireAdmin(c, { csrf: true, perm: 'applications' });
    var id = Number(c.params[0]);
    var status = String(c.json.status || '');
    var message = clean(c.json.message, 2000);
    if (STATUSES.indexOf(status) === -1) throw new ApiError(400, 'api.invalidStatus');
    var app = c.db.applications.find(function (x) { return x.id === id; });
    if (!app) throw new ApiError(404, 'api.appNotFound');
    if (status === app.status && !message) throw new ApiError(400, 'api.statusUnchanged');
    var now = nowIso();
    var from = app.status;
    app.status = status; app.status_updated_at = now; app.updated_at = now;
    c.db.history.push({
      id: ++c.db.seq.history, application_id: id, status: status, public_message: message,
      actor_label: a.user.name || a.user.email, origin: 'admin', created_at: now
    });
    queueNotification(c.db, id, 'status', { message: message });
    logAdmin(c.db, a.user, 'application.status', 'application', id, { reference: app.reference, from: from, to: status });
    writeStore(c.db);
    return Object.assign({ ok: true }, applicationDetail(c.db, id));
  });

  route('POST', /^\/api\/admin\/applications\/(\d+)\/notes$/, function (c) {
    var a = requireAdmin(c, { csrf: true, perm: 'applications' });
    var id = Number(c.params[0]);
    var text = clean(c.json.body, 4000);
    if (text.length < 2) throw new ApiError(400, 'api.noteEmpty');
    var app = c.db.applications.find(function (x) { return x.id === id; });
    if (!app) throw new ApiError(404, 'api.appNotFound');
    c.db.notes.push({
      id: ++c.db.seq.note, application_id: id, author_id: a.user.id,
      author_name: a.user.name || a.user.email, body: text, created_at: nowIso()
    });
    logAdmin(c.db, a.user, 'application.note', 'application', id, '');
    writeStore(c.db);
    return Object.assign({ ok: true }, applicationDetail(c.db, id));
  });

  route('GET', /^\/api\/admin\/applications\/(\d+)\/pdf$/, function (c) {
    requireAdmin(c);
    var app = c.db.applications.find(function (x) { return x.id === Number(c.params[0]); });
    if (!app) throw new ApiError(404, 'api.appNotFound');
    return pdfBlob(c.db, app);
  });

  route('GET', /^\/api\/admin\/applications\/(\d+)\/documents\/(\d+)$/, function (c) {
    requireAdmin(c);
    var doc = c.db.documents.find(function (d) { return d.id === Number(c.params[1]) && d.application_id === Number(c.params[0]); });
    if (!doc) throw new ApiError(404, 'api.docNotFound');
    return fileGet(doc.id).then(function (blob) {
      if (!blob) throw new ApiError(404, 'api.fileNotFound');
      return { __blob: true, blob: new Blob([blob], { type: doc.mime || 'application/octet-stream' }), filename: doc.original_name };
    });
  });

  /* ---- Administration : paiements et remboursements ---- */
  function payDetail(db, id) {
    var p = db.payments.find(function (x) { return x.id === id; });
    if (!p) throw new ApiError(404, 'api.payNotFound');
    var app = db.applications.find(function (a) { return a.id === p.application_id; });
    var proof = p.proof_document_id ? db.documents.find(function (d) { return d.id === p.proof_document_id; }) : null;
    return {
      payment: p,
      application: app ? { id: app.id, reference: app.reference, first_name: app.first_name, last_name: app.last_name, email: app.email, country: app.country, status: app.status, created_at: app.created_at } : null,
      proof: proof ? { id: proof.id, original_name: proof.original_name, mime: proof.mime, size: proof.size, uploaded_at: proof.uploaded_at } : null
    };
  }
  function payListRows(db, filter) {
    var pays = (db.payments || []).slice();
    if (filter && PAY_STATUSES.indexOf(filter) > -1) pays = pays.filter(function (p) { return p.verification_status === filter; });
    return pays.sort(byCreatedDesc).map(function (p) {
      var app = db.applications.find(function (a) { return a.id === p.application_id; });
      var proof = p.proof_document_id ? db.documents.find(function (d) { return d.id === p.proof_document_id; }) : null;
      return {
        id: p.id, payment_id: p.payment_id, application_id: p.application_id, reference: p.reference || (app && app.reference) || '',
        applicant: app ? ((app.first_name || '') + ' ' + (app.last_name || '')).trim() : '', email: app ? app.email : '',
        amount: p.amount, currency: p.currency, payment_reference: p.payment_reference, transaction_ref: p.transaction_ref,
        verification_status: p.verification_status, confirmed_at: p.confirmed_at, refund_status: p.refund_status,
        refund_amount: p.refund_amount, refunded_at: p.refunded_at, verified_by: p.verified_by,
        proof_submitted_at: p.proof_submitted_at, created_at: p.created_at,
        proof: proof ? { id: proof.id, original_name: proof.original_name, mime: proof.mime, size: proof.size } : null
      };
    });
  }

  route('GET', /^\/api\/admin\/payments$/, function (c) {
    requireAdmin(c, { perm: 'payments' });
    return { ok: true, payments: payListRows(c.db, c.query.status || '') };
  });

  route('GET', /^\/api\/admin\/payments\/(\d+)$/, function (c) {
    requireAdmin(c, { perm: 'payments' });
    var d = payDetail(c.db, Number(c.params[0]));
    return Object.assign({ ok: true }, d);
  });

  route('GET', /^\/api\/admin\/payments\/(\d+)\/proof$/, function (c) {
    requireAdmin(c, { perm: 'payments' });
    var p = c.db.payments.find(function (x) { return x.id === Number(c.params[0]); });
    if (!p) throw new ApiError(404, 'api.payNotFound');
    var doc = p.proof_document_id ? c.db.documents.find(function (d) { return d.id === p.proof_document_id; }) : null;
    if (!doc) throw new ApiError(404, 'api.docNotFound');
    return fileGet(doc.id).then(function (blob) {
      if (!blob) throw new ApiError(404, 'api.fileNotFound');
      return { __blob: true, blob: new Blob([blob], { type: doc.mime || 'application/octet-stream' }), filename: doc.original_name };
    });
  });

  route('POST', /^\/api\/admin\/payments\/(\d+)\/verify$/, function (c) {
    var a = requireAdmin(c, { csrf: true, perm: 'payments' });
    var id = Number(c.params[0]);
    var p = c.db.payments.find(function (x) { return x.id === id; });
    if (!p) throw new ApiError(404, 'api.payNotFound');
    var action = String(c.json.action || '');
    var now = nowIso();
    if (p.verification_status === 'confirmed' && action === 'confirm') throw new ApiError(400, 'api.payAlreadyConfirmed');
    if (action === 'verify') {
      if (p.verification_status !== 'proof_received' && p.verification_status !== 'verifying') throw new ApiError(400, 'api.payInvalidStatus');
      p.verification_status = 'verifying';
    } else if (action === 'confirm') {
      var tx = clean(c.json.transaction_ref, 80);
      if (tx) p.transaction_ref = tx;
      p.verification_status = 'confirmed';
      p.confirmed_at = now;
      p.verified_by = a.user.name || a.user.email;
    } else if (action === 'refund_pending') {
      if (p.verification_status === 'refunded' || p.verification_status === 'refund_pending') throw new ApiError(400, 'api.payInvalidStatus');
      p.verification_status = 'refund_pending';
      p.refund_status = 'pending';
      p.refund_amount = Number(c.json.refund_amount || p.amount) || p.amount;
    } else if (action === 'refunded') {
      if (p.verification_status !== 'refund_pending') throw new ApiError(400, 'api.payNotConfirmed');
      p.verification_status = 'refunded';
      p.refund_status = 'done';
      p.refunded_at = clean(c.json.refunded_at, 30) || now;
      if (c.json.refund_amount !== undefined) p.refund_amount = Number(c.json.refund_amount) || p.amount;
    } else if (action === 'reset_proof') {
      p.verification_status = 'proof_received';
    } else {
      throw new ApiError(400, 'api.payInvalidStatus');
    }
    p.updated_at = now;
    if (!p.history) p.history = [];
    p.history.push({ at: now, actor: a.user.name || a.user.email, action: action, status: p.verification_status, transaction_ref: p.transaction_ref || '', refund_amount: p.refund_amount || 0 });
    logAdmin(c.db, a.user, 'payment.' + action, 'payment', id, { reference: p.reference, status: p.verification_status, amount: p.amount });
    writeStore(c.db);
    return Object.assign({ ok: true }, payDetail(c.db, id));
  });

  route('GET', /^\/api\/admin\/payments\/history$/, function (c) {
    requireAdmin(c, { perm: 'payments' });
    var rows = [];
    (c.db.payments || []).forEach(function (p) {
      (p.history || []).forEach(function (h) {
        rows.push({ payment_id: p.id, payment_ref: p.payment_id, reference: p.reference, at: h.at, actor: h.actor, action: h.action, status: h.status, amount: p.amount, currency: p.currency, transaction_ref: h.transaction_ref || '', refund_amount: h.refund_amount || 0 });
      });
    });
    rows.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
    return { ok: true, rows: rows };
  });

  /* ---- Administration : sauvegarde ---- */
  route('GET', /^\/api\/admin\/backups$/, function (c) {
    requireAdmin(c);
    var items = (c.db.backups || []).slice().sort(function (a, b) { return a.name < b.name ? 1 : a.name > b.name ? -1 : 0; });
    return { ok: true, backups: items, last_backup_at: c.db.settings.last_backup_at || '' };
  });

  route('POST', /^\/api\/admin\/backup$/, function (c) {
    var a = requireAdmin(c, { csrf: true });
    var d = new Date();
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    var name = 'sauvegarde-eurobank-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '.json';
    var now = nowIso();
    if (!c.db.backups) c.db.backups = [];
    c.db.backups.push({ name: name, created_at: now, trigger: 'manual' });
    if (c.db.backups.length > 14) c.db.backups.splice(0, c.db.backups.length - 14);
    c.db.settings.last_backup_at = now;
    logAdmin(c.db, a.user, 'backup.create', 'backup', '', { name: name });
    writeStore(c.db);
    return { ok: true, backup: { name: name, created_at: now, trigger: 'manual' }, data: c.db };
  });

  /* ---- Administration : réglages (accueil + paramètres généraux) ---- */
  route('GET', /^\/api\/admin\/settings$/, function (c) {
    requireAdmin(c);
    return { ok: true, settings: settingsPayload(c.db) };
  });

  route('PUT', /^\/api\/admin\/settings$/, function (c) {
    var a = requireAdmin(c, { csrf: true, perm: 'settings' });
    var body = c.json || {};
    var changed = [];
    EDITABLE_KEYS.forEach(function (key) {
      if (!(key in body)) return;
      var value = clean(body[key], settingLimit(key));
      if (key === 'contact_email' && value && !isEmail(value)) throw new ApiError(400, 'api.contactEmailInvalid');
      c.db.settings[key] = value;
      changed.push(key);
    });
    PAY_KEYS.forEach(function (key) {
      if (!(key in body)) return;
      var lim = (key === 'pay_instructions') ? 3000 : 200;
      var pval = clean(body[key], lim);
      if (key === 'pay_iban' && pval) {
        pval = pval.replace(/\s+/g, '').toUpperCase();
        if (!/^[A-Z]{2}[0-9A-Z]{13,32}$/.test(pval)) throw new ApiError(400, 'api.payIbanInvalid');
      }
      if (key === 'pay_bic' && pval) pval = pval.replace(/\s+/g, '').toUpperCase();
      c.db.settings[key] = pval;
      changed.push(key);
    });
    if (!changed.length) throw new ApiError(400, 'api.settingsNothing');
    logAdmin(c.db, a.user, 'settings.update', 'settings', '', { keys: changed });
    writeStore(c.db);
    return { ok: true, settings: settingsPayload(c.db) };
  });

  route('POST', /^\/api\/admin\/settings\/logo$/, function (c) {
    var a = requireAdmin(c, { csrf: true, perm: 'settings' });
    if (!c.formData) throw new ApiError(400, 'api.contentRequired');
    var f = c.formData.get('logo');
    if (!f || typeof f === 'string' || !f.size) throw new ApiError(400, 'api.logoMissing');
    if (f.size > MAX_LOGO) throw new ApiError(413, 'api.logoTooLarge');
    var type = String(f.type || '').toLowerCase();
    var ext = extOf(f.name || '');
    var mime = LOGO_MIMES[type] ? type : '';
    var check = Promise.resolve(mime);
    if (!mime && ext === 'svg') {
      check = Promise.resolve(f.text ? f.text() : '').catch(function () { return ''; }).then(function (txt) {
        if (!/<svg/i.test(txt)) throw new ApiError(400, 'api.logoFormat');
        if (/<script|javascript:|onload\s*=|onerror\s*=/i.test(txt)) throw new ApiError(400, 'api.logoSvgUnsafe');
        return 'image/svg+xml';
      });
    }
    return check.then(function (m) {
      if (!m) throw new ApiError(400, 'api.logoFormat');
      return fileToBase64(f).then(function (b64) {
        c.db.settings.logo_data = 'data:' + m + ';base64,' + b64;
        c.db.settings.logo_updated_at = String(Date.now());
        logAdmin(c.db, a.user, 'settings.logo', 'settings', '', { file: 'logo.' + LOGO_MIMES[m] });
        writeStore(c.db);
        return { ok: true, settings: settingsPayload(c.db) };
      });
    });
  });

  route('DELETE', /^\/api\/admin\/settings\/logo$/, function (c) {
    var a = requireAdmin(c, { csrf: true, perm: 'settings' });
    c.db.settings.logo_data = '';
    c.db.settings.logo_updated_at = String(Date.now());
    logAdmin(c.db, a.user, 'settings.logo.remove', 'settings', '', '');
    writeStore(c.db);
    return { ok: true, settings: settingsPayload(c.db) };
  });

  /* ---- Administration : utilisateurs ---- */
  function usersList(db) { return db.users.slice().sort(byIdAsc).map(safeUser); }

  route('GET', /^\/api\/admin\/users$/, function (c) {
    requireAdmin(c, { perm: 'users' });
    return { ok: true, users: usersList(c.db) };
  });

  route('POST', /^\/api\/admin\/users$/, function (c) {
    var a = requireAdmin(c, { csrf: true, perm: 'users' });
    var email = normalizeEmail(c.json.email);
    var name = clean(c.json.name, 120);
    var role = String(c.json.role || '');
    var password = String(c.json.password || '');
    if (!isEmail(email)) throw new ApiError(400, 'err.email');
    if (name.length < 2) throw new ApiError(400, 'api.nameRequired');
    if (ROLES.indexOf(role) === -1) throw new ApiError(400, 'api.roleInvalid');
    var policy = validatePasswordPolicy(password);
    if (policy) throw new ApiError(400, policy);
    if (c.db.users.some(function (u) { return String(u.email).toLowerCase() === email; })) throw new ApiError(409, 'api.emailExists');
    var salt = randomHex(16);
    return sha256Hex(salt + ':' + password).then(function (hash) {
      var id = ++c.db.seq.user;
      c.db.users.push({ id: id, email: email, name: name, role: role, password_salt: salt, password_hash: hash, active: 1, created_at: nowIso(), last_login_at: null });
      logAdmin(c.db, a.user, 'user.create', 'admin_user', id, { email: email, role: role });
      writeStore(c.db);
      return { ok: true, users: usersList(c.db) };
    });
  });

  route('PATCH', /^\/api\/admin\/users\/(\d+)$/, function (c) {
    var a = requireAdmin(c, { csrf: true, perm: 'users' });
    var id = Number(c.params[0]);
    var target = c.db.users.find(function (u) { return u.id === id; });
    if (!target) throw new ApiError(404, 'api.userNotFound');
    var body = c.json || {};
    var name = ('name' in body) ? clean(body.name, 120) : target.name;
    var role = ('role' in body) ? String(body.role) : target.role;
    var active = ('active' in body) ? (body.active ? 1 : 0) : target.active;
    if (name.length < 2) throw new ApiError(400, 'api.nameRequired');
    if (ROLES.indexOf(role) === -1) throw new ApiError(400, 'api.roleInvalid');
    if (id === a.user.id && (active === 0 || role !== target.role)) throw new ApiError(400, 'api.selfGuard');
    if (target.role === 'super_admin' && target.active && (role !== 'super_admin' || active === 0)) {
      var others = c.db.users.filter(function (u) { return u.role === 'super_admin' && u.active && u.id !== id; }).length;
      if (others === 0) throw new ApiError(400, 'api.lastSuperAdmin');
    }
    target.name = name; target.role = role; target.active = active;
    var next = Promise.resolve();
    if (body.password) {
      var policy = validatePasswordPolicy(body.password);
      if (policy) throw new ApiError(400, policy);
      var salt = randomHex(16);
      next = sha256Hex(salt + ':' + String(body.password)).then(function (hash) { target.password_salt = salt; target.password_hash = hash; });
    }
    return next.then(function () {
      logAdmin(c.db, a.user, 'user.update', 'admin_user', id, { role: role, active: active, password_reset: !!body.password });
      writeStore(c.db);
      return { ok: true, users: usersList(c.db) };
    });
  });

  /* ---- Administration : journal ---- */
  route('GET', /^\/api\/admin\/logs$/, function (c) {
    requireAdmin(c, { perm: 'logs' });
    var page = Math.max(1, parseIntSafe(c.query.page, 1));
    var limit = Math.min(100, Math.max(1, parseIntSafe(c.query.limit, 30)));
    var all = c.db.logs.slice().sort(byCreatedDesc);
    var total = all.length;
    var rows = all.slice((page - 1) * limit, page * limit).map(function (r) {
      return { id: r.id, actor_email: r.actor_email, action: r.action, entity: r.entity, entity_id: r.entity_id, details: r.details, created_at: r.created_at };
    });
    return { ok: true, rows: rows, total: total, page: page, pages: Math.max(1, Math.ceil(total / limit)) };
  });

  /* ============================================================
     4 ter. EXÉCUTION DES ROUTES ET INTERCEPTION DE FETCH
     ============================================================ */
  function findRoute(method, path) {
    for (var i = 0; i < ROUTES.length; i++) {
      var r = ROUTES[i];
      if (r.method !== method) continue;
      var m = r.re.exec(path);
      if (m) return { fn: r.fn, params: m.slice(1) };
    }
    return null;
  }

  function execute(method, path, query, payload) {
    return ready().then(function (db) {
      var lang = normLang(payload.headers['x-hope-lang'] || H.locale || 'fr') || 'fr';
      var found = findRoute(method, path);
      if (!found) return { status: 404, json: { ok: false, error: st(lang, 'api.notFound') } };
      var ctx = {
        db: db, lang: lang, query: query, headers: payload.headers,
        formData: payload.formData, json: payload.json || {}, params: found.params
      };
      return Promise.resolve().then(function () { return found.fn(ctx); }).then(function (out) {
        if (out && out.__blob) return { status: 200, blob: out.blob, filename: out.filename };
        return { status: 200, json: out };
      }, function (e) {
        if (e instanceof ApiError) {
          var body = { ok: false, error: st(lang, e.key) };
          Object.keys(e.extra || {}).forEach(function (k) { body[k] = e.extra[k]; });
          return { status: e.status, json: body };
        }
        return { status: 500, json: { ok: false, error: st(lang, 'api.server') } };
      });
    }).catch(function (e) {
      var lang = normLang(payload.headers['x-hope-lang'] || H.locale || 'fr') || 'fr';
      if (e instanceof ApiError) return { status: e.status, json: { ok: false, error: st(lang, e.key) } };
      return { status: 500, json: { ok: false, error: st(lang, 'api.server') } };
    });
  }

  function jsonResponse(status, obj) {
    return new Response(JSON.stringify(obj === undefined ? null : obj), {
      status: status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  function handleFetch(url, init) {
    init = init || {};
    var method = String(init.method || 'GET').toUpperCase();
    var qIndex = url.indexOf('?');
    var path = qIndex > -1 ? url.slice(0, qIndex) : url;
    var query = {};
    if (qIndex > -1) {
      new URLSearchParams(url.slice(qIndex + 1)).forEach(function (v, k) { query[k] = v; });
    }
    var headers = {};
    var raw = init.headers || {};
    if (typeof raw.forEach === 'function' && typeof raw.get === 'function') {
      raw.forEach(function (v, k) { headers[String(k).toLowerCase()] = v; });
    } else {
      Object.keys(raw).forEach(function (k) { headers[String(k).toLowerCase()] = raw[k]; });
    }
    var payload = { headers: headers, formData: null, json: {} };
    var body = init.body;
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      payload.formData = body;
    } else if (typeof body === 'string' && body.length) {
      try { payload.json = JSON.parse(body) || {}; }
      catch (e) { return Promise.resolve(jsonResponse(400, { ok: false, error: st(normLang(headers['x-hope-lang'] || H.locale) || 'fr', 'api.badJson') })); }
    }
    return execute(method, path, query, payload).then(function (out) {
      if (out.blob) return new Response(out.blob, { status: out.status, headers: { 'Content-Type': out.blob.type || 'application/octet-stream' } });
      return jsonResponse(out.status, out.json);
    });
  }

  function downloadFromApi(url) {
    var path = String(url || '').split('?')[0];
    return ready().then(function (db) {
      var lang = normLang(H.locale) || 'fr';
      if (path === '/api/tracking/pdf') {
        var t = readTrack();
        if (!t) throw new Error(st(lang, 'api.trackExpired'));
        var app = db.applications.find(function (a) { return a.id === t.appId; });
        if (!app) throw new Error(st(lang, 'api.trackNotFound'));
        return pdfBlob(db, app);
      }
      var m = /^\/api\/admin\/applications\/(\d+)\/pdf$/.exec(path);
      if (m) {
        var app2 = db.applications.find(function (a) { return a.id === Number(m[1]); });
        if (!app2) throw new Error(st(lang, 'api.appNotFound'));
        return pdfBlob(db, app2);
      }
      m = /^\/api\/admin\/applications\/(\d+)\/documents\/(\d+)$/.exec(path);
      if (m) {
        var doc = db.documents.find(function (d) { return d.id === Number(m[2]) && d.application_id === Number(m[1]); });
        if (!doc) throw new Error(st(lang, 'api.docNotFound'));
        return fileGet(doc.id).then(function (blob) {
          if (!blob) throw new Error(st(lang, 'api.fileNotFound'));
          return { blob: new Blob([blob], { type: doc.mime || 'application/octet-stream' }), filename: doc.original_name };
        });
      }
      throw new Error(st(lang, 'api.notFound'));
    });
  }

  /* ============================================================
     5. RÉCAPITULATIF PDF (A4, Helvetica, encodage WinAnsi), localisé
     ============================================================ */
  var PW = 595.28, PH = 841.89, PM = 48, PCW = PW - 2 * PM;
  var WIN_ANSI_EXTRA = {
    '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89,
    'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95,
    '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
    '\u00A0': 0xa0, '¡': 0xa1, '¢': 0xa2, '£': 0xa3, '¤': 0xa4, '¥': 0xa5, '¦': 0xa6, '§': 0xa7, '¨': 0xa8,
    '©': 0xa9, 'ª': 0xaa, '«': 0xab, '¬': 0xac, '®': 0xae, '¯': 0xaf, '°': 0xb0, '±': 0xb1, '²': 0xb2, '³': 0xb3,
    '´': 0xb4, 'µ': 0xb5, '¶': 0xb6, '·': 0xb7, '¸': 0xb8, '¹': 0xb9, 'º': 0xba, '»': 0xbb, '¼': 0xbc, '½': 0xbd,
    '¾': 0xbe, '¿': 0xbf, '×': 0xd7, '÷': 0xf7, 'ß': 0xdf
  };
  function toWinAnsi(str) {
    var s = String(str == null ? '' : str).replace(/\u202F|\u2009|\u2007/g, ' ');
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      var code = s.codePointAt(i);
      if (code > 0xffff) i += 1;
      if (code === 10) { out += '\n'; continue; }
      if (code < 128) { out += ch; continue; }
      if (WIN_ANSI_EXTRA[ch] !== undefined) { out += String.fromCharCode(WIN_ANSI_EXTRA[ch]); continue; }
      if (code <= 0xff) { out += String.fromCharCode(code); continue; }
      out += '?';
    }
    return out;
  }
  function pdfEscape(s) { return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'); }
  function charWidth(ch, size, bold) {
    var f = 0.53;
    if (ch === ' ') f = 0.28;
    else if ('iljtfrIi.,;:!\'|'.indexOf(ch) > -1) f = 0.30;
    else if ('mwMW@'.indexOf(ch) > -1) f = 0.86;
    else if (ch >= 'A' && ch <= 'Z') f = 0.70;
    else if (ch >= '0' && ch <= '9') f = 0.56;
    else if ('()-[]/'.indexOf(ch) > -1) f = 0.36;
    return f * size * (bold ? 1.06 : 1);
  }
  function textWidth(str, size, bold) {
    var w = 0, s = String(str == null ? '' : str);
    for (var i = 0; i < s.length; i++) w += charWidth(s.charAt(i), size, bold);
    return w;
  }
  function wrapText(text, size, bold, maxWidth) {
    var lines = [];
    var paragraphs = String(text == null ? '' : text).split(/\r?\n/);
    for (var p = 0; p < paragraphs.length; p++) {
      var para = paragraphs[p];
      if (para === '') { lines.push(''); continue; }
      var words = para.split(/ +/).filter(function (w) { return w !== ''; });
      var line = '';
      var flush = function () { lines.push(line); line = ''; };
      for (var i = 0; i < words.length; i++) {
        var word = words[i];
        var candidate = line ? line + ' ' + word : word;
        if (textWidth(candidate, size, bold) <= maxWidth) { line = candidate; continue; }
        if (line) flush();
        if (textWidth(word, size, bold) > maxWidth) {
          var part = '';
          for (var j = 0; j < word.length; j++) {
            var chr = word.charAt(j);
            if (textWidth(part + chr, size, bold) > maxWidth && part) { lines.push(part); part = ''; }
            part += chr;
          }
          line = part;
        } else { line = word; }
      }
      flush();
    }
    return lines;
  }

  /* Palette du PDF (identité Eurobank : bleu nuit, rouge) */
  var PC = {
    plum: '0.008 0.075 0.259',      /* #021342 — bandeau bleu nuit */
    berry: '0.043 0.102 0.200',     /* #0B1A33 — titres du document */
    brand: '0.918 0.0 0.165',       /* #EA002A — rouge Eurobank */
    apricot: '0.78 0.84 0.92',      /* texte clair sur bandeau bleu nuit */
    ink: '0.043 0.102 0.200',       /* #0B1A33 */
    muted: '0.357 0.420 0.510',     /* #5B6B82 */
    line: '0.890 0.910 0.937',      /* #E3E8EF */
    cream: '0.961 0.969 0.980',     /* #F5F7FA */
    white: '1 1 1'
  };

  function PageBuilder() { this.pages = []; this.cur = null; }
  PageBuilder.prototype.newPage = function () { this.cur = []; this.pages.push(this.cur); return this.cur; };
  PageBuilder.prototype.op = function (s) { this.cur.push(s); };
  PageBuilder.prototype.y = function (top) { return (PH - top).toFixed(2); };
  PageBuilder.prototype.rect = function (x, top, w, h, color) {
    this.op(color + ' rg ' + x.toFixed(2) + ' ' + this.y(top + h) + ' ' + w.toFixed(2) + ' ' + h.toFixed(2) + ' re f');
  };
  PageBuilder.prototype.line = function (x1, t1, x2, t2, color, width) {
    if (width === undefined) width = 0.6;
    this.op(color + ' RG ' + width + ' w ' + x1.toFixed(2) + ' ' + this.y(t1) + ' m ' + x2.toFixed(2) + ' ' + this.y(t2) + ' l S');
  };
  PageBuilder.prototype.text = function (str, x, top, size, opts) {
    opts = opts || {};
    var bold = !!opts.bold, color = opts.color || PC.ink, align = opts.align || 'left';
    var t = toWinAnsi(str);
    var px = x;
    if (align === 'right') px = x - textWidth(String(str), size, bold);
    else if (align === 'center') px = x - textWidth(String(str), size, bold) / 2;
    this.op('BT /' + (bold ? 'F2' : 'F1') + ' ' + size.toFixed(2) + ' Tf ' + color + ' rg 1 0 0 1 ' + px.toFixed(2) + ' ' + this.y(top) + ' Tm (' + pdfEscape(t) + ') Tj ET');
  };

  function assemblePdf(pages) {
    var objects = [];
    var add = function (s) { objects.push(s); return objects.length; };
    var f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    var f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    var pagesId = add('');
    var pageIds = [];
    for (var p = 0; p < pages.length; p++) {
      var stream = pages[p].join('\n');
      var contentId = add('<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
      var pageId = add('<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 ' + PW + ' ' + PH + '] /Resources << /Font << /F1 ' + f1 + ' 0 R /F2 ' + f2 + ' 0 R >> >> /Contents ' + contentId + ' 0 R >>');
      pageIds.push(pageId);
    }
    objects[pagesId - 1] = '<< /Type /Pages /Kids [' + pageIds.map(function (i) { return i + ' 0 R'; }).join(' ') + '] /Count ' + pageIds.length + ' >>';
    var catalogId = add('<< /Type /Catalog /Pages ' + pagesId + ' 0 R >>');
    var out = '%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n';
    var offsets = [];
    for (var i = 0; i < objects.length; i++) {
      offsets.push(out.length);
      out += (i + 1) + ' 0 obj\n' + objects[i] + '\nendobj\n';
    }
    var xrefPos = out.length;
    out += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
    for (var k = 0; k < offsets.length; k++) out += ('0000000000' + offsets[k]).slice(-10) + ' 00000 n \n';
    out += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root ' + catalogId + ' 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n';
    var bytes = new Uint8Array(out.length);
    for (var b = 0; b < out.length; b++) bytes[b] = out.charCodeAt(b) & 0xff;
    return bytes;
  }

  function fmtSize(lang, n) {
    var v = Number(n) || 0;
    var u = lang === 'fr' ? ['o', 'Ko', 'Mo'] : ['B', 'KB', 'MB'];
    if (v < 1024) return Math.round(v) + ' ' + u[0];
    if (v < 1024 * 1024) return Math.round(v / 1024) + ' ' + u[1];
    return (v / (1024 * 1024)).toFixed(1).replace('.', lang === 'fr' ? ',' : '.') + ' ' + u[2];
  }
  function fmtDateTimeLang(lang, iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    try { return new Intl.DateTimeFormat(INTL[lang] || 'fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d); }
    catch (e) { return String(iso); }
  }

  function buildPdf(app, docs, opts) {
    opts = opts || {};
    docs = docs || [];
    var dicts = opts.dicts || {};
    var lang = opts.lang || 'fr';
    var programName = opts.programName || 'eurobank';
    var generatedAt = opts.generatedAt || nowIso();
    function tr(key, vars) {
      var s = (dicts[lang] || {})[key];
      if (s === undefined) s = (dicts.fr || {})[key];
      if (s === undefined) return key;
      if (vars) s = String(s).replace(/\{(\w+)\}/g, function (m, k) { return (vars[k] !== undefined && vars[k] !== null) ? String(vars[k]) : ''; });
      return s;
    }
    function T(key, vars) { return tr('pdf.' + key, vars); }
    function F(key) { return tr('f.' + key); }
    function docLabel(kind) { var k = 'doc.' + kind; var v = tr(k); return v === k ? String(kind || '') : v; }

    var pb = new PageBuilder();
    var FOOT = 800;
    var y = 0, pageNo = 0;

    function footer() {
      pb.line(PM, FOOT - 8, PW - PM, FOOT - 8, PC.line, 0.6);
      pb.text(T('footer', { program: programName }), PM, FOOT + 6, 7.6, { color: PC.muted });
      pb.text(T('generatedOn', { date: fmtDateTimeLang(lang, generatedAt) }), PW / 2, FOOT + 6, 7.6, { color: PC.muted, align: 'center' });
      pb.text(T('page', { n: pageNo }), PW - PM, FOOT + 6, 7.6, { color: PC.muted, align: 'right' });
    }
    function startPage(first) {
      pb.newPage(); pageNo += 1; footer();
      if (first) {
        pb.rect(0, 0, PW, 96, PC.plum);
        pb.rect(0, 96, PW, 4, PC.brand);
        pb.text('eurobank', PM, 44, 26, { bold: true, color: PC.white });
        pb.text(T('portal'), PM, 62, 9.6, { color: '0.78 0.84 0.92' });
        pb.text(T('referenceUpper'), PW - PM, 30, 7.2, { bold: true, color: PC.apricot, align: 'right' });
        pb.text(app.reference || '—', PW - PM, 46, 12.5, { bold: true, color: PC.white, align: 'right' });
        pb.text(T('depositedOn', { date: fmtDateLang(lang, app.created_at) }), PW - PM, 62, 8.8, { color: '0.78 0.84 0.92', align: 'right' });
        y = 130;
        pb.text(T('docTitle'), PM, y, 17, { bold: true, color: PC.berry });
        y += 19;
        wrapText(T('intro', { program: programName, reference: app.reference || '' }), 9.2, false, PCW).forEach(function (l) { pb.text(l, PM, y, 9.2, { color: PC.muted }); y += 12.6; });
        y += 12;
      } else { y = 56; }
    }
    function ensure(space) { if (y + space > FOOT - 22) startPage(false); }
    function section(title) {
      ensure(46);
      pb.rect(PM, y - 8, 3, 12, PC.brand);
      pb.text(String(title).toUpperCase(), PM + 10, y, 9.4, { bold: true, color: PC.berry });
      y += 8;
      pb.line(PM, y, PW - PM, y, PC.line, 0.6);
      y += 14;
    }
    function row(label, value) {
      var size = 9.6;
      var val = (value === undefined || value === null || String(value).trim() === '') ? '—' : String(value);
      var lines = wrapText(val, size, false, PCW - 150);
      ensure(Math.max(18, lines.length * 12.0 + 6));
      pb.text(label, PM, y, 8.4, { bold: true, color: PC.muted });
      var ly = y;
      lines.forEach(function (l) { pb.text(l, PM + 150, ly, size, { color: PC.ink }); ly += 12.0; });
      y = ly + 3.4;
      pb.line(PM, y - 6.2, PW - PM, y - 6.2, '0.93 0.94 0.96', 0.45);
    }
    function paragraph(text) {
      var size = 9.8;
      wrapText(text, size, false, PCW).forEach(function (l) {
        ensure(14);
        if (l) pb.text(l, PM, y, size, { color: PC.ink });
        y += 13.2;
      });
    }

    startPage(true);

    section(T('sec.applicant'));
    row(F('last_name'), app.last_name);
    row(F('first_name'), app.first_name);

    y += 8;
    section(T('sec.contact'));
    row(F('address'), app.address);
    row(F('country'), app.country);
    row(F('phone'), app.phone);
    row(F('email'), app.email);

    y += 8;
    section(T('sec.bank'));
    row(F('bank_holder'), app.bank_holder);
    row(F('bank_iban'), app.bank_iban);
    row(F('bank_bic'), app.bank_bic);
    row(F('bank_name'), app.bank_name);
    row(F('bank_address'), app.bank_address);
    row(tr('form.bankConsent'), app.bank_consent ? tr('adm.d.bankConsentYes') : tr('adm.d.bankConsentNo'));

    y += 8;
    section(T('sec.payment'));
    var pay = opts.payment || null;
    if (!pay) { try { pay = (findPayment(app.id)); } catch (e) { pay = null; } }
    row(T('payAmount'), (pay ? pay.amount : (opts.payAmount || 200)) + ' ' + (pay && pay.currency ? (pay.currency === 'EUR' ? '€' : pay.currency) : 'EUR'));
    row(T('payRef'), app.pay_ref || (pay && pay.payment_reference) || '—');
    row(T('payTx'), pay && pay.transaction_ref ? pay.transaction_ref : '—');
    row(T('payProof'), (pay && pay.proof_submitted_at ? fmtDateLang(lang, pay.proof_submitted_at) : (app.created_at ? fmtDateLang(lang, app.created_at) : '—')));
    row(T('payConfirmedAt'), pay && pay.confirmed_at ? fmtDateLang(lang, pay.confirmed_at) : '—');
    row(T('payVerifiedBy'), pay && pay.verified_by ? pay.verified_by : '—');
    row(T('payRefundStatus'), pay ? tr('payStatus.' + (pay.verification_status === 'refunded' ? 'refunded' : (pay.verification_status === 'refund_pending' ? 'refund_pending' : 'pending'))) : tr('payStatus.pending'));
    if (pay && pay.refund_amount) { row(T('payRefundAmount'), pay.refund_amount + ' ' + (pay.currency === 'EUR' ? '€' : pay.currency)); if (pay.refunded_at) row(T('payRefundAt'), fmtDateLang(lang, pay.refunded_at)); }
    y += 8;

    section(T('sec.docs'));
    if (!docs.length) {
      ensure(16);
      pb.text(T('noDocs'), PM, y, 9.4, { color: PC.muted });
      y += 16;
    } else {
      docs.forEach(function (d) {
        ensure(15);
        pb.text('•', PM + 2, y, 9.4, { color: PC.brand, bold: true });
        pb.text(docLabel(d.kind) + ' : ' + d.original_name + ' (' + fmtSize(lang, d.size) + ')', PM + 14, y, 9.2, { color: PC.ink });
        y += 13.4;
      });
      y += 8;
    }

    section(T('sec.tracking'));
    ensure(40);
    pb.rect(PM, y - 4, PCW, 44, PC.cream);
    pb.rect(PM, y - 4, 3, 44, PC.brand);
    pb.text(T('statusLabel'), PM + 14, y + 12, 7.2, { bold: true, color: PC.muted });
    pb.text(tr('status.' + app.status), PM + 14, y + 26, 11.4, { bold: true, color: PC.berry });
    pb.text(T('referenceUpper'), PW - PM - 150, y + 12, 7.2, { bold: true, color: PC.muted });
    pb.text(app.reference || '—', PW - PM - 150, y + 26, 11.4, { bold: true, color: PC.ink });
    y += 52;

    var closing = wrapText(T('closing1') + '\n' + T('closing2'), 8.6, false, PCW);
    ensure(closing.length * 11.8 + 4);
    closing.forEach(function (l) { if (l) pb.text(l, PM, y, 8.6, { color: PC.muted }); y += 11.8; });

    return new Blob([assemblePdf(pb.pages)], { type: 'application/pdf' });
  }

  /** Récapitulatif PDF à partir de données distantes (Supabase) : { blob, filename }. */
  function buildRecap(app, docs, opts) {
    opts = opts || {};
    var lang = normLang(app && app.lang) || 'it';
    return ensureDicts().then(function (dicts) {
      var blob = buildPdf(app || {}, docs || [], {
        lang: lang, programName: 'eurobank', generatedAt: nowIso(), dicts: dicts,
        payment: opts.payment || null
      });
      return { blob: blob, filename: 'recapitulatif-' + ((app && app.reference) || 'eurobank') + '.pdf' };
    });
  }

  H.Pdf = { build: buildPdf, recap: buildRecap };
  H.local = { ready: ready, download: downloadFromApi, handleFetch: handleFetch };
})();
