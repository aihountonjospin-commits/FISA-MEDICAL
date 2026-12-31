/* FISA — interface publique : accueil, demande d'adhésion (formulaire + photo), confirmation, suivi + carte de membre.
   Textes : H.t / data-i18n (locales) ; données : backend Supabase (js/supabase-db.js). */
(function () {
  'use strict';
  var H = window.Hope;
  function byId(id) { return document.getElementById(id); }
  function each(sel, fn, root) { Array.prototype.slice.call((root || document).querySelectorAll(sel)).forEach(fn); }

  var MAX_PHOTO = 5 * 1024 * 1024;
  var PHOTO_EXT = ['jpg', 'jpeg', 'png', 'webp'];

  /* Logos des partenaires (fichiers locaux assets/partners/<slug>.png) */
  var PARTNER_LOGO_ALIAS = {
    'centro-hospitalar-universitario-de-sao-joao': 'centro-hospitalar-sao-joao',
    'hopital-de-la-pitie-salpetriere': 'hopital-pitie-salpetriere',
    'hospital-universitario-la-paz': 'hospital-la-paz'
  };
  var PARTNER_LOGO_SLUGS = ['bnp-paribas', 'caixa-geral-de-depositos', 'societe-generale', 'credit-agricole', 'millennium-bcp', 'novo-banco', 'santander', 'bbva', 'caixabank', 'intesa-sanpaolo', 'unicredit', 'banco-bpm', 'deutsche-bank', 'commerzbank', 'hospital-da-luz', 'hospital-cuf-descobertas', 'hospital-de-santa-maria', 'hospital-lusiadas', 'centro-hospitalar-sao-joao', 'hospital-garcia-de-orta', 'hopital-pitie-salpetriere', 'hopital-europeen-georges-pompidou', 'hospices-civils-de-lyon', 'hospital-clinic-de-barcelona', 'hospital-la-paz', 'policlinico-gemelli', 'ospedale-niguarda'];
  function slugify(name) {
    var s = String(name || '');
    try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* ignore */ }
    return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }
  function partnerLogoFile(p) {
    if (p && p.logo) return p.logo;
    var sl = slugify(p && p.name);
    if (PARTNER_LOGO_ALIAS[sl]) sl = PARTNER_LOGO_ALIAS[sl];
    if (PARTNER_LOGO_SLUGS.indexOf(sl) !== -1) return 'assets/partners/' + sl + '.png';
    return '';
  }

  var state = {
    view: 'home',
    face: 'form',
    content: null,
    partners: [],
    photo: null,
    sigDrawn: false,
    sent: null,
    lastDossier: null,
    toggles: { med: false, banks: false }
  };

  /* ============================ ROUTEUR ============================ */
  function viewFromHash() {
    var h = String(location.hash || '').replace(/^#\/?/, '');
    if (h.indexOf('demande') === 0 || h.indexOf('adhesion') === 0 || h.indexOf('profil') === 0) return 'demande';
    if (h.indexOf('suivi') === 0) return 'suivi';
    return 'home';
  }
  function setTitle() {
    var key = state.view === 'suivi' ? 'meta.title.track' : state.view === 'demande' ? 'meta.title.demande' : 'meta.title.public';
    document.title = H.t(key);
  }
  function showFace(face) {
    state.face = face;
    byId('formFace').hidden = face !== 'form';
    byId('successFace').hidden = face !== 'success';
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }
  function setView(name) {
    if (['home', 'demande', 'suivi'].indexOf(name) === -1) name = 'home';
    state.view = name;
    each('.view', function (v) { v.hidden = v.getAttribute('data-view') !== name; });
    document.body.setAttribute('data-view', name);
    setTitle();
    if (name === 'suivi') loadDossier();
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }
  function onHash() { setView(viewFromHash()); }
  /* référence transmise par le QR code de la carte (#/suivi?ref=FISA-XXXXXX) */
  function hashRef() {
    var m = /[?&]ref=([^&]+)/.exec(String(location.hash || ''));
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }

  /* ===================== CONTENU + PARTENAIRES ===================== */
  function feeString() {
    var c = state.content || {};
    var fee = c.fee || { amount: '3700', currency: 'EUR' };
    var n = Number(String(fee.amount || '3700').replace(',', '.'));
    if (!isFinite(n)) n = 3700;
    try {
      return new Intl.NumberFormat(H.intlLocale(), { style: 'currency', currency: fee.currency || 'EUR', maximumFractionDigits: 0 }).format(n);
    } catch (e) { return n + ' ' + (fee.currency || 'EUR'); }
  }
  function applyContent(c) {
    state.content = c || {};
    var ch = state.content.home || {};
    if (ch.title) byId('homeTitle').textContent = ch.title;
    if (ch.intro) byId('homeIntro').textContent = ch.intro;
    byId('adhesionTitle').textContent = ch.adhesion_title || H.t('home.adhesionTitle');
    var tpl = ch.adhesion_text || H.t('home.adhesionText');
    byId('adhesionText').textContent = String(tpl).replace(/\{amount\}/g, feeString());
    byId('feeAmount').textContent = feeString();
    var logo = state.content.logo || 'assets/images/fisa-logo.svg';
    var bl = byId('brandLogo'); if (bl) bl.src = logo;
    var mail = (state.content.contact && state.content.contact.email) || '';
    var fm = byId('footMail');
    if (fm) { if (mail) { fm.textContent = mail; fm.href = 'mailto:' + mail; } }
  }
  function loadContent() {
    return H.api('/api/public/content').then(applyContent, function () { /* textes statiques conservés */ });
  }
  function monogram(name) {
    var words = String(name || '').trim().split(/\s+/).filter(function (w) { return w && w.toLowerCase() !== 'de' && w.toLowerCase() !== 'of'; });
    if (!words.length) return 'FISA';
    return words.slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join('');
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function partnerCard(p) {
    var card = el('article', 'partner-card' + (p.official ? ' official' : ''));
    var lg = el('div', 'partner-logo');
    var file = partnerLogoFile(p);
    if (file) {
      var im = document.createElement('img'); im.src = file; im.alt = p.name || ''; im.loading = 'lazy';
      im.onerror = function () { im.onerror = null; lg.textContent = ''; lg.appendChild(el('span', 'partner-mono', monogram(p.name))); };
      lg.appendChild(im);
    } else lg.appendChild(el('span', 'partner-mono', monogram(p.name)));
    card.appendChild(lg);
    var body = el('div', 'partner-body');
    var h3 = el('h3', null, p.name || '');
    body.appendChild(h3);
    var loc = [p.city, p.country].filter(Boolean).join(' · ');
    if (loc) body.appendChild(el('p', 'muted small', loc));
    if (p.info) {
      if (String(p.info).indexOf('@') !== -1 && String(p.info).indexOf(' ') === -1) {
        var a = document.createElement('a'); a.href = 'mailto:' + p.info; a.textContent = p.info; a.className = 'small';
        body.appendChild(a);
      } else {
        body.appendChild(el('p', 'small', p.info));
      }
    }
    if (p.website) {
      var w = document.createElement('a');
      var href = /^https?:\/\//i.test(p.website) ? p.website : ('https://' + p.website);
      w.href = href; w.target = '_blank'; w.rel = 'noopener'; w.textContent = String(p.website).replace(/^https?:\/\//i, ''); w.className = 'small';
      body.appendChild(w);
    }
    if (p.official) body.appendChild(el('span', 'partner-badge', H.t('home.badgeOfficial')));
    card.appendChild(body);
    return card;
  }
  function renderPartners() {
    var list = state.partners || [];
    var med = list.filter(function (p) { return p.kind === 'medical'; });
    var banks = list.filter(function (p) { return p.kind === 'bank'; });
    var ml = byId('medList'), bkl = byId('bankList');
    if (ml) { ml.textContent = ''; if (!med.length) ml.appendChild(el('p', 'muted', H.t('home.partnersEmpty'))); else med.forEach(function (p) { ml.appendChild(partnerCard(p)); }); }
    if (bkl) { bkl.textContent = ''; if (!banks.length) bkl.appendChild(el('p', 'muted', H.t('home.partnersEmpty'))); else banks.forEach(function (p) { bkl.appendChild(partnerCard(p)); }); }
    applyToggle('med'); applyToggle('banks');
  }
  function toggleLabel(which) {
    var total = (state.partners || []).filter(function (p) { return p.kind === (which === 'med' ? 'medical' : 'bank'); }).length;
    if (state.toggles[which]) return H.t('home.seeLess');
    return H.t('home.seeMore', { n: Math.max(0, total - 2) });
  }
  function applyToggle(which) {
    var btn = byId(which === 'med' ? 'btnMed' : 'btnBanks');
    var list = byId(which === 'med' ? 'medList' : 'bankList');
    if (!btn || !list) return;
    var total = (state.partners || []).filter(function (p) { return p.kind === (which === 'med' ? 'medical' : 'bank'); }).length;
    var expanded = !!state.toggles[which];
    list.classList.toggle('is-collapsed', !expanded);
    btn.hidden = total <= 2;
    btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    btn.textContent = toggleLabel(which);
  }
  function loadPartners() {
    return H.api('/api/public/partners').then(function (r) { state.partners = r || []; renderPartners(); }, function () { /* ignore */ });
  }

  /* ============================ MODALE ============================ */
  function openModal() { var m = byId('adhesionModal'); if (m) { m.hidden = false; document.body.classList.add('modal-open'); } }
  function closeModal() { var m = byId('adhesionModal'); if (m) { m.hidden = true; document.body.classList.remove('modal-open'); } }

  /* ============================ FORMULAIRE ============================ */
  var FIELDS = {
    last_name: 'lastName', first_name: 'firstName', birth_date: 'birthDate', country: 'country',
    phone: 'phone', email: 'email', travel_countries: 'travelCountries',
    emergency_name: 'emergencyName', emergency_phone: 'emergencyPhone'
  };
  var PHONE_RE = /^[+0-9 ().\-]{6,25}$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function collect() {
    var out = {};
    Object.keys(FIELDS).forEach(function (k) { out[k] = String(byId(FIELDS[k]).value || '').trim(); });
    out.consent = byId('consent').checked ? '1' : '';
    return out;
  }
  function extOf(name) { var p = String(name || '').toLowerCase().split('.'); return p.length > 1 ? p.pop() : ''; }
  function validate(v) {
    var e = {};
    if (v.last_name.length < 2) e.last_name = H.t('err.last_name');
    if (v.first_name.length < 2) e.first_name = H.t('err.first_name');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.birth_date) || new Date(v.birth_date) > new Date() || v.birth_date < '1900-01-01') e.birth_date = H.t('err.birth_date');
    if (v.country.length < 2) e.country = H.t('err.country');
    if (!PHONE_RE.test(v.phone)) e.phone = H.t('err.phone');
    if (!EMAIL_RE.test(v.email)) e.email = H.t('err.email');
    if (v.emergency_name.length < 2) e.emergency_name = H.t('err.emergency_name');
    if (!PHONE_RE.test(v.emergency_phone)) e.emergency_phone = H.t('err.emergency_phone');
    if (!v.consent) e.consent = H.t('err.consent');
    if (!state.photo) e.photo = H.t('err.photo_missing');
    else {
      var ext = extOf(state.photo.name);
      if (PHOTO_EXT.indexOf(ext) === -1) e.photo = H.t('err.photo_type');
      else if (state.photo.size > MAX_PHOTO) e.photo = H.t('err.photo_size');
    }
    if (!state.sigDrawn) e.signature = H.t('err.signature');
    return e;
  }
  function clearErrors() {
    each('.field.invalid', function (w) { w.classList.remove('invalid'); });
    each('.err', function (p) { p.textContent = ''; });
  }
  function showErrors(errs) {
    clearErrors();
    var first = null;
    Object.keys(errs || {}).forEach(function (k) {
      var wrap = document.querySelector('.field[data-field="' + k + '"]');
      if (wrap) { wrap.classList.add('invalid'); if (!first) first = wrap; }
      var p = byId('err_' + k); if (p) p.textContent = errs[k];
    });
    if (first) { try { first.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ } }
  }
  function renderPhoto() {
    var p = byId('photoName'); if (!p) return;
    p.textContent = ''; p.classList.remove('has-file');
    if (!state.photo) { p.textContent = H.t('form.photoNone'); return; }
    p.classList.add('has-file');
    p.appendChild(document.createTextNode(state.photo.name + ' · ' + H.fmtBytes(state.photo.size) + ' '));
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'doc-remove'; b.textContent = H.t('form.photoRemove');
    b.addEventListener('click', function () {
      state.photo = null;
      if (byId('photoInput')) { try { byId('photoInput').value = ''; } catch (e) { /* ignore */ } }
      var w = document.querySelector('.field[data-field="photo"]'); if (w) w.classList.remove('invalid');
      var ee = byId('err_photo'); if (ee) ee.textContent = '';
      renderPhoto();
    });
    p.appendChild(b);
  }
  /* ============================ SIGNATURE (tactile / souris) ============================ */
  var sigStroke = { down: false, last: null };
  function initSignaturePad() {
    var c = byId('sigPad'); if (!c) return;
    var ctx = c.getContext('2d');
    ctx.lineWidth = 3.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0B1A33';
    function pos(ev) {
      var r = c.getBoundingClientRect();
      return { x: (ev.clientX - r.left) * (c.width / r.width), y: (ev.clientY - r.top) * (c.height / r.height) };
    }
    function start(ev) {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      ev.preventDefault();
      sigStroke.down = true; sigStroke.last = pos(ev);
      try { c.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    }
    function move(ev) {
      if (!sigStroke.down) return;
      ev.preventDefault();
      var p = pos(ev), l = sigStroke.last;
      ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      sigStroke.last = p;
      if (!state.sigDrawn) {
        state.sigDrawn = true; c.classList.add('is-drawn');
        var w = document.querySelector('.field[data-field="signature"]'); if (w) w.classList.remove('invalid');
        var ee = byId('err_signature'); if (ee) ee.textContent = '';
      }
    }
    function end(ev) {
      sigStroke.down = false;
      try { c.releasePointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    }
    c.addEventListener('pointerdown', start);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    var clr = byId('sigClear');
    if (clr) clr.addEventListener('click', function () {
      ctx.clearRect(0, 0, c.width, c.height);
      state.sigDrawn = false; c.classList.remove('is-drawn');
    });
  }
  function resetSignature() {
    var c = byId('sigPad'); if (!c) return;
    try { c.getContext('2d').clearRect(0, 0, c.width, c.height); } catch (e) { /* ignore */ }
    c.classList.remove('is-drawn'); state.sigDrawn = false;
  }
  function signatureFile() {
    var c = byId('sigPad');
    return new Promise(function (resolve) {
      if (!c || !state.sigDrawn) { resolve(null); return; }
      try {
        var w = c.width, h = c.height, px = c.getContext('2d').getImageData(0, 0, w, h).data;
        var minX = w, minY = h, maxX = -1, maxY = -1;
        for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
          if (px[(y * w + x) * 4 + 3] > 40) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
        }
        if (maxX < minX) { resolve(null); return; }
        var pad = 12;
        minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
        maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
        var cw = maxX - minX + 1, ch = maxY - minY + 1;
        var out = document.createElement('canvas'); out.width = cw; out.height = ch;
        var o2 = out.getContext('2d');
        o2.fillStyle = '#ffffff'; o2.fillRect(0, 0, cw, ch);
        o2.drawImage(c, minX, minY, cw, ch, 0, 0, cw, ch);
        out.toBlob(function (b) {
          if (!b) { resolve(null); return; }
          try { resolve(new File([b], 'signature.png', { type: 'image/png' })); }
          catch (e) { resolve(b); }
        }, 'image/png');
      } catch (e) { resolve(null); }
    });
  }
  var pvPhotoUrl = null;
  function renderSuccessPreview(pv) {
    pv = pv || {};
    var img = byId('pvPhoto');
    if (img) {
      if (pvPhotoUrl) { try { URL.revokeObjectURL(pvPhotoUrl); } catch (e) { /* ignore */ } pvPhotoUrl = null; }
      if (pv.photoUrl) { pvPhotoUrl = pv.photoUrl; img.src = pv.photoUrl; img.hidden = false; }
      else { img.removeAttribute('src'); img.hidden = true; }
    }
    var nm = byId('pvName'); if (nm) nm.textContent = pv.name || '—';
    var rf = byId('pvRef'); if (rf) rf.textContent = pv.ref || '';
    var sg = byId('pvSign');
    if (sg) { if (pv.sigUrl) { sg.src = pv.sigUrl; sg.hidden = false; } else { sg.removeAttribute('src'); sg.hidden = true; } }
    var am = byId('pvAmount'); if (am) am.textContent = feeString();
  }
  function onReview(ev) {
    ev.preventDefault();
    var v = collect();
    var errs = validate(v);
    var keys = Object.keys(errs);
    if (keys.length) { showErrors(errs); return; }
    clearErrors();
    var btn = byId('btnSend');
    if (btn.disabled) return;
    btn.disabled = true;
    signatureFile().then(function (sigFile) {
      var fd = new FormData();
      Object.keys(FIELDS).forEach(function (k) { fd.append(k, v[k]); });
      fd.append('consent', v.consent);
      if (state.photo) fd.append('photo', state.photo, state.photo.name);
      if (sigFile) fd.append('signature', sigFile, 'signature.png');
      return fetch('/api/applications', { method: 'POST', body: fd, headers: { 'X-Hope-Lang': H.locale } });
    }).then(function (res) {
      return res.text().then(function (txt) { var d = null; try { d = txt ? JSON.parse(txt) : null; } catch (e) { d = null; } return { ok: res.ok, data: d || {} }; });
    }).then(function (r) {
      btn.disabled = false;
      if (!r.ok) {
        if (r.data && r.data.errors) { showErrors(r.data.errors); H.toast(r.data.error || H.t('err.form'), 'err'); return; }
        H.toast((r.data && r.data.error) || H.t('api.server'), 'err');
        return;
      }
      state.sent = { reference: r.data.reference, code: r.data.access_code };
      byId('outRef').textContent = r.data.reference;
      byId('outCode').textContent = r.data.access_code;
      state.lastDossier = null;
      /* aperçu de la carte avant réinitialisation du formulaire */
      var pv = { name: ((v.first_name || '') + ' ' + (v.last_name || '')).trim(), ref: r.data.reference, photoUrl: '', sigUrl: '' };
      if (state.photo) { try { pv.photoUrl = URL.createObjectURL(state.photo); } catch (e) { /* ignore */ } }
      try { pv.sigUrl = byId('sigPad').toDataURL('image/png'); } catch (e) { /* ignore */ }
      renderSuccessPreview(pv);
      // formulaire réinitialisé
      each('#appForm input[type=text], #appForm input[type=email], #appForm input[type=tel], #appForm input[type=date]', function (i) { i.value = ''; });
      byId('consent').checked = false;
      state.photo = null; renderPhoto();
      resetSignature();
      /* affichage automatique de l'espace personnel : aperçu réel de la carte puis paiement */
      showFace('success');
      location.hash = '#/suivi';
      H.toast(H.t('success.toast'), 'ok');
    }, function () { btn.disabled = false; H.toast(H.t('api.server'), 'err'); });
  }
  function onCopy() {
    if (!state.sent) return;
    var txt = H.t('success.copyText', { ref: state.sent.reference, code: state.sent.code });
    H.copyText(txt).then(function (ok) { H.toast(ok ? H.t('common.copied') : H.t('api.server'), ok ? 'ok' : 'err'); });
  }

  /* ============================= SUIVI ============================= */
  function showAccessCard(err) {
    state.lastDossier = null;
    byId('accessCard').hidden = false;
    byId('dossierView').hidden = true;
    var pb = byId('payBox'); if (pb) pb.hidden = true;
    var cp = byId('cardPreviewBox'); if (cp) cp.hidden = true;
    var e = byId('accessError');
    if (err) { e.textContent = err; e.hidden = false; } else { e.textContent = ''; e.hidden = true; }
  }
  function dateShort(iso) {
    if (!iso) return '—';
    var d = new Date(String(iso).slice(0, 10));
    if (isNaN(d.getTime())) return String(iso).slice(0, 10);
    try { return new Intl.DateTimeFormat(H.intlLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d); }
    catch (e) { return String(iso).slice(0, 10); }
  }
  var photoUrl = null;
  function loadMemberPhoto() {
    var img = byId('memberPhoto'); if (!img) return;
    if (photoUrl) { try { URL.revokeObjectURL(photoUrl); } catch (e) { /* ignore */ } photoUrl = null; }
    img.removeAttribute('src');
    fetch('/api/tracking/photo', { headers: { 'X-Hope-Lang': H.locale } }).then(function (r) {
      if (!r.ok) throw new Error('no photo');
      return r.blob();
    }).then(function (blob) {
      photoUrl = URL.createObjectURL(blob);
      img.src = photoUrl;
    }).catch(function () { img.removeAttribute('src'); });
  }
  function renderMember(d) {
    var box = byId('memberBox');
    if (!d.member) { box.hidden = true; return; }
    box.hidden = false;
    byId('mcName').textContent = ((d.first_name || '') + ' ' + (d.last_name || '')).trim();
    byId('mcNo').textContent = d.member.member_no || '';
    byId('mcValid').textContent = dateShort(d.member.valid_from) + ' → ' + dateShort(d.member.valid_until);
    byId('mcIssued').textContent = dateShort(d.member.issued_at);
    byId('mcCode').textContent = d.member.code || '';
    var mcSt = byId('mcStatus');
    if (mcSt) {
      var inv = d.member.card_status === 'invalid';
      mcSt.hidden = !inv;
      mcSt.textContent = inv ? H.t('member.cardInvalid') : '';
      mcSt.className = 'hint mc-status' + (inv ? ' is-invalid' : '');
    }
    loadMemberPhoto();
  }

  /* ====================== APERÇU RÉEL DE LA CARTE (avant émission) ====================== */
  var pvAssets = { photo: null, sig: null };
  function resetPreviewAssets() {
    ['photo', 'sig'].forEach(function (k) {
      if (pvAssets[k]) { try { URL.revokeObjectURL(pvAssets[k]); } catch (e) { /* ignore */ } pvAssets[k] = null; }
    });
  }
  function loadPreviewAssets() {
    var img = byId('dvPhoto');
    if (img) {
      if (pvAssets.photo) { img.src = pvAssets.photo; img.hidden = false; }
      else {
        fetch('/api/tracking/photo', { headers: { 'X-Hope-Lang': H.locale } }).then(function (r) { if (!r.ok) throw new Error('no photo'); return r.blob(); })
          .then(function (b) { pvAssets.photo = URL.createObjectURL(b); img.src = pvAssets.photo; img.hidden = false; })
          .catch(function () { img.removeAttribute('src'); img.hidden = true; });
      }
    }
    var sg = byId('dvSign');
    if (sg) {
      if (pvAssets.sig) { sg.src = pvAssets.sig; sg.hidden = false; }
      else {
        fetch('/api/tracking/signature', { headers: { 'X-Hope-Lang': H.locale } }).then(function (r) { if (!r.ok) throw new Error('no sig'); return r.blob(); })
          .then(function (b) { pvAssets.sig = URL.createObjectURL(b); sg.src = pvAssets.sig; sg.hidden = false; })
          .catch(function () { sg.removeAttribute('src'); sg.hidden = true; });
      }
    }
  }
  function renderCardPreview(d) {
    var box = byId('cardPreviewBox'); if (!box) return;
    var issued = !!(d.member && d.member.member_no);
    var show = !issued && d.status !== 'rejected';
    box.hidden = !show;
    if (!show) return;
    byId('dvName').textContent = ((d.first_name || '') + ' ' + (d.last_name || '')).trim() || '—';
    var bits = [];
    if (d.birth_date) bits.push(H.t('card.birth') + ' ' + dateShort(d.birth_date));
    if (d.country) bits.push(H.t('card.country') + ' ' + d.country);
    byId('dvMeta').textContent = bits.join('  ·  ');
    byId('dvRef').textContent = d.reference || '';
    byId('dvNo').textContent = '—';
    byId('dvCode').textContent = '—';
    byId('dvValid').textContent = H.t('preview.atIssue');
    loadPreviewAssets();
  }

  /* ============================ FRAIS D'ADHÉSION ============================ */
  function fmtMoney(amount, currency) {
    var n = Number(amount); if (!isFinite(n)) n = 0;
    try { return new Intl.NumberFormat(H.intlLocale(), { style: 'currency', currency: currency || 'EUR', maximumFractionDigits: 0 }).format(n); }
    catch (e) { return String(amount) + ' ' + (currency || 'EUR'); }
  }
  function renderPayment(d) {
    var box = byId('payBox'); if (!box) return;
    var p = d.payment || null, info = d.payment_info || {};
    var active = !!p && ['pending', 'proof_received', 'proof_rejected'].indexOf(p.status) !== -1 && ['approved', 'rejected'].indexOf(d.status) === -1;
    box.hidden = !active;
    if (!active) return;
    byId('payAmount').textContent = fmtMoney(p.amount || info.amount, p.currency || info.currency);
    var pill = byId('payStatus');
    pill.textContent = H.t('pay.status.' + p.status);
    pill.className = 'pay-status ps-' + p.status;
    function setRow(id, key) {
      var dd = byId(id); if (!dd) return;
      var row = dd.parentNode;
      var v = info[key] || '';
      dd.textContent = v || '—';
      if (row) row.hidden = !v;
    }
    setRow('payHolder', 'holder'); setRow('payIban', 'iban'); setRow('payBic', 'bic'); setRow('payBank', 'bank'); setRow('payType', 'type'); setRow('payMotif', 'motif');
    var form = byId('payForm'), note = byId('payProofNote');
    if (note) {
      if (p.status === 'proof_received') { note.hidden = false; note.textContent = H.t('pay.proofReceived', { date: dateShort(p.proof_uploaded_at) }); }
      else if (p.status === 'proof_rejected') { note.hidden = false; note.textContent = H.t('pay.proofRejected'); }
      else { note.hidden = true; note.textContent = ''; }
    }
    if (form) form.hidden = p.status === 'proof_received';
  }
  function onPaySubmit(ev) {
    ev.preventDefault();
    var inp = byId('payFile'), btn = byId('paySubmit');
    var file = inp && inp.files && inp.files[0];
    if (!file) { H.toast(H.t('err.payProofMissing'), 'err'); return; }
    var ext = extOf(file.name);
    if (['pdf', 'jpg', 'jpeg', 'png', 'webp'].indexOf(ext) === -1) { H.toast(H.t('err.payProofType'), 'err'); return; }
    if (file.size > 8 * 1024 * 1024) { H.toast(H.t('err.payProofSize'), 'err'); return; }
    if (btn && btn.disabled) return;
    if (btn) btn.disabled = true;
    var fd = new FormData(); fd.append('proof', file, file.name);
    fetch('/api/tracking/payment', { method: 'POST', body: fd, headers: { 'X-Hope-Lang': H.locale } })
      .then(function (res) { return res.text().then(function (txt) { var j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = null; } return { ok: res.ok, data: j || {} }; }); })
      .then(function (r) {
        if (btn) btn.disabled = false;
        if (!r.ok) { H.toast((r.data && r.data.error) || H.t('api.server'), 'err'); return; }
        if (inp) inp.value = '';
        H.toast(H.t('pay.proofSent'), 'ok');
        loadDossier();
      }, function () { if (btn) btn.disabled = false; H.toast(H.t('api.server'), 'err'); });
  }
  function renderDossier(d) {
    state.lastDossier = d;
    byId('accessCard').hidden = true;
    byId('dossierView').hidden = false;
    byId('accessError').hidden = true;
    byId('dossierName').textContent = ((d.first_name || '') + ' ' + (d.last_name || '')).trim();
    byId('tmRef').textContent = d.reference;
    byId('tmSubmitted').textContent = H.fmtDate(d.submitted_at);
    byId('tmUpdated').textContent = H.fmtDate(d.status_updated_at || d.submitted_at);
    var pill = byId('statusPill');
    pill.textContent = H.statusLabel(d.status);
    pill.className = 'status-pill st-' + d.status;
    byId('statusTitle').textContent = H.statusLabel(d.status);
    byId('statusDesc').textContent = H.t('statusDesc.' + d.status);
    if (state.pvRef !== d.reference) { resetPreviewAssets(); state.pvRef = d.reference; }
    var na = byId('newAccessBox');
    if (na) {
      if (state.sent && state.sent.reference) {
        byId('newRef').textContent = state.sent.reference;
        byId('newCode').textContent = state.sent.code;
        na.hidden = false;
      } else na.hidden = true;
    }
    renderMember(d);
    renderCardPreview(d);
    renderPayment(d);
    var tl = byId('timeline');
    tl.textContent = '';
    (d.timeline || []).forEach(function (it) {
      var li = document.createElement('li');
      if (!it.by_team) li.className = 'tl-public';
      var time = document.createElement('time');
      time.dateTime = it.date; time.textContent = H.fmtDateTime(it.date);
      var st = document.createElement('span'); st.className = 'tl-status'; st.textContent = H.statusLabel(it.status);
      li.appendChild(time); li.appendChild(st);
      if (it.message) { var m = document.createElement('span'); m.className = 'tl-msg'; m.textContent = it.message; li.appendChild(m); }
      var o = document.createElement('span'); o.className = 'tl-origin';
      o.textContent = it.by_team ? H.t('track.byTeam') : H.t('track.bySelf');
      li.appendChild(o);
      tl.appendChild(li);
    });
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }
  function loadDossier() {
    var ref0 = hashRef();
    if (ref0) { var ri = byId('refInput'); if (ri && !ri.value) ri.value = ref0; }
    return H.api('/api/tracking/dossier').then(function (r) {
      if (r.dossier) renderDossier(r.dossier); else showAccessCard();
    }, function () { showAccessCard(); });
  }
  function onAccess(ev) {
    ev.preventDefault();
    var btn = byId('accessBtn');
    if (btn.disabled) return;
    btn.disabled = true;
    H.api('/api/tracking/access', {
      method: 'POST',
      body: { reference: String(byId('refInput').value || '').trim(), code: String(byId('codeInput').value || '').trim() }
    }).then(function (r) {
      btn.disabled = false;
      renderDossier(r.dossier);
    }, function (e) {
      btn.disabled = false;
      var err = byId('accessError');
      err.textContent = (e && e.message) || H.t('api.trackDenied');
      err.hidden = false;
    });
  }
  function onLogout() {
    H.api('/api/tracking/logout', { method: 'POST' }).catch(function () { /* ignore */ }).then(function () {
      byId('codeInput').value = '';
      showAccessCard();
    });
  }

  /* ===================== CHANGEMENT DE LANGUE ===================== */
  document.addEventListener('hope:langchange', function () {
    loadContent();
    loadPartners();
    setTitle();
    if (!state.photo) renderPhoto();
    var ae = byId('accessError'); if (ae && !ae.hidden) ae.hidden = true;
    if (state.view === 'suivi') loadDossier();
  });

  /* ============================ INITIALISATION ============================ */
  function init() {
    renderPhoto();
    initSignaturePad();
    byId('appForm').addEventListener('submit', onReview);
    byId('btnCopy').addEventListener('click', onCopy);
    byId('accessForm').addEventListener('submit', onAccess);
    var payForm = byId('payForm'); if (payForm) payForm.addEventListener('submit', onPaySubmit);
    byId('logoutBtn').addEventListener('click', onLogout);
    byId('ctaJoin').addEventListener('click', openModal);
    ['med', 'banks'].forEach(function (which) {
      var tbtn = byId(which === 'med' ? 'btnMed' : 'btnBanks');
      if (tbtn) tbtn.addEventListener('click', function () { state.toggles[which] = !state.toggles[which]; applyToggle(which); });
    });
    byId('modalStart').addEventListener('click', function () { closeModal(); location.hash = '#/demande'; });
    each('[data-open-modal]', function (b) { b.addEventListener('click', openModal); });
    each('[data-close-modal]', function (b) { b.addEventListener('click', closeModal); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closeModal(); });

    var pi = byId('photoInput');
    if (pi) pi.addEventListener('change', function () {
      state.photo = (pi.files && pi.files[0]) ? pi.files[0] : null;
      var w = document.querySelector('.field[data-field="photo"]'); if (w) w.classList.remove('invalid');
      var ee = byId('err_photo'); if (ee) ee.textContent = '';
      renderPhoto();
    });
    byId('appForm').addEventListener('input', function (e) {
      var t = e.target; if (!t || !t.name) return;
      var w = document.querySelector('.field[data-field="' + t.name + '"]'); if (w) w.classList.remove('invalid');
      var p = byId('err_' + t.name); if (p) p.textContent = '';
    });
    byId('consent').addEventListener('change', function () {
      var w = document.querySelector('.field[data-field="consent"]'); if (w) w.classList.remove('invalid');
      var p = byId('err_consent'); if (p) p.textContent = '';
    });

    window.addEventListener('hashchange', onHash);
    onHash();
    loadContent();
    loadPartners();
  }

  H.init().then(init).catch(function () { /* le HTML statique reste lisible */ });
})();
