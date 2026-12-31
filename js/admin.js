/* FISA — administration : tableau de bord, demandes d'adhésion (fiche, statut, notes),
   membres actifs (carte PDF), partenaires (banques + établissements), mot de passe. */
(function () {
  'use strict';
  var H = window.Hope;
  function byId(id) { return document.getElementById(id); }
  function esc(v) { return H.esc(v); }
  function each(sel, fn, root) { Array.prototype.slice.call((root || document).querySelectorAll(sel)).forEach(fn); }

  var STATUSES = ['received', 'verification', 'info_requested', 'approved', 'rejected'];

  var state = {
    me: null, csrf: '', view: 'dash',
    stats: null, recent: [],
    apps: { q: '', status: '', page: 1, rows: [], total: 0, pages: 1, counts: {} },
    detail: null,
    members: [],
    payments: [], paySettings: null,
    partners: [],
    editId: 0, logoData: '', logoRemove: false
  };

  var ICONS = {
    dash: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    apps: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>',
    members: '<circle cx="9" cy="8" r="3.2"/><path d="M2.5 20a6.5 6.5 0 0113 0"/><path d="M16 4.9a3.2 3.2 0 010 6.2M17.5 14.4a6.5 6.5 0 014 5.6"/>',
    partners: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6 15h5"/>',
    payments: '<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><circle cx="12" cy="12" r="3"/><path d="M6 9.5v5M18 9.5v5"/>'
  };
  var NAV = ['dash', 'apps', 'payments', 'members', 'partners'];
  var TITLE_KEYS = { dash: 'adm.nav.dash', apps: 'adm.nav.apps', payments: 'adm.nav.payments', members: 'adm.nav.members', partners: 'adm.nav.partners' };
  function navLabel(id) { return H.t(TITLE_KEYS[id] || 'adm.nav.dash'); }

  function api(path, opts) {
    opts = opts || {};
    var o = { method: opts.method || 'GET', body: opts.body };
    return H.api(path, o).catch(function (e) {
      if (e && e.status === 401 && state.me) { showLogin(); H.toast(H.t('api.sessionExpired'), 'err'); }
      throw e;
    });
  }

  /* ============================== CONNEXION ============================== */
  function showLogin() {
    state.me = null;
    var app = byId('appView'), lg = byId('loginView');
    if (app) app.classList.add('hidden');
    if (lg) lg.classList.remove('hidden');
    var p = byId('loginPassword'); if (p) p.value = '';
    document.title = H.t('meta.title.admin');
  }
  function showLoginError(msg) { var b = byId('loginError'); if (!b) return; if (!msg) { b.classList.add('hidden'); return; } b.textContent = msg; b.classList.remove('hidden'); }
  function bindLogin() {
    var form = byId('loginForm'); if (!form) return;
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      showLoginError('');
      var email = (byId('loginEmail').value || '').trim(), pass = byId('loginPassword').value || '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !pass) { showLoginError(H.t('api.loginInvalid')); return; }
      var btn = byId('loginBtn'); H.setBusy(btn, true);
      H.api('/api/admin/login', { method: 'POST', body: { email: email, password: pass } }).then(function (r) {
        state.me = r.user; state.csrf = r.csrf || '';
        byId('loginPassword').value = '';
        return enterApp();
      }).catch(function (e) {
        showLoginError((e && e.message) || H.t('api.loginInvalid'));
      }).then(function () { H.setBusy(btn, false); });
    });
  }
  function enterApp() {
    byId('loginView').classList.add('hidden');
    byId('appView').classList.remove('hidden');
    byId('meName').textContent = state.me.name || state.me.email;
    byId('meRole').textContent = H.t('role.' + state.me.role);
    document.title = H.t('meta.title.admin');
    return navigate('dash');
  }
  function openSide() { byId('adminSide').classList.add('open'); byId('adminScrim').classList.remove('hidden'); byId('adminBurger').setAttribute('aria-expanded', 'true'); }
  function closeSide() { byId('adminSide').classList.remove('open'); byId('adminScrim').classList.add('hidden'); byId('adminBurger').setAttribute('aria-expanded', 'false'); }

  /* ============================== NAVIGATION ============================== */
  function renderNav() {
    var nav = byId('adminNav'); if (!nav) return;
    nav.innerHTML = '';
    NAV.forEach(function (id) {
      var b = document.createElement('button');
      b.type = 'button'; b.dataset.view = id;
      if (state.view === id) { b.classList.add('active'); b.setAttribute('aria-current', 'page'); }
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[id] + '</svg><span>' + esc(navLabel(id)) + '</span>';
      b.addEventListener('click', function () { closeSide(); navigate(id); });
      nav.appendChild(b);
    });
  }
  function navigate(view, keep) {
    if (!state.me) return Promise.resolve();
    if (NAV.indexOf(view) === -1) view = 'dash';
    state.view = view;
    renderNav();
    byId('viewTitle').textContent = navLabel(view);
    var box = byId('adminContent');
    if (box && !keep) box.innerHTML = '<div class="admin-panel"><div class="admin-panel-body"><p class="muted">' + esc(H.t('adm.loading')) + '</p></div></div>';
    var work;
    if (view === 'dash') work = loadDash().then(renderDash);
    else if (view === 'apps') work = loadApps().then(renderApps);
    else if (view === 'members') work = loadMembers().then(renderMembers);
    else if (view === 'payments') work = loadPayments().then(renderPayments);
    else work = loadPartners().then(renderPartners);
    return work.catch(function (e) {
      if (e && e.status === 401) return;
      if (box) box.innerHTML = '<div class="admin-panel"><div class="admin-panel-body"><div class="alert alert-err">' + esc((e && e.message) || H.t('adm.loadError')) + '</div></div></div>';
    });
  }

  /* ============================== TABLEAU DE BORD ============================== */
  function loadDash() {
    return api('/api/admin/stats').then(function (r) {
      state.stats = r.counts || {}; state.recent = r.recent || []; state.membersCount = r.members || 0; state.partnersCount = r.partners || 0;
    });
  }
  function kpi(cls, label, value) { return '<div class="kpi ' + cls + '"><span>' + esc(label) + '</span><b>' + esc(String(value)) + '</b></div>'; }
  function renderDash() {
    var box = byId('adminContent'); if (!box) return;
    var c = state.stats || {};
    var html = '<div class="page-intro"><p>' + esc(H.t('adm.dash.lead')) + '</p></div>';
    html += '<div class="kpis">' +
      kpi('k-teal', H.t('adm.dash.total'), c.total || 0) +
      kpi('k-teal', H.t('status.received'), c.received || 0) +
      kpi('k-info', H.t('status.verification'), c.verification || 0) +
      kpi('k-warn', H.t('status.info_requested'), c.info_requested || 0) +
      kpi('k-ok', H.t('status.approved'), c.approved || 0) +
      kpi('k-err', H.t('status.rejected'), c.rejected || 0) +
      '</div>';
    html += '<div class="kpis kpis-3">' +
      kpi('k-ok', H.t('adm.dash.members'), state.membersCount || 0) +
      kpi('k-info', H.t('adm.dash.partners'), state.partnersCount || 0) +
      '</div>';
    html += '<div class="admin-panel"><div class="admin-panel-head"><h2>' + esc(H.t('adm.dash.recent')) + '</h2><div class="aph-right"><button type="button" class="btn btn-soft btn-sm" data-act="go-apps">' + esc(H.t('adm.dash.viewAll')) + '</button></div></div><div class="admin-panel-body flush">';
    if (!state.recent.length) html += '<div class="empty-state">' + esc(H.t('adm.dash.empty')) + '</div>';
    else {
      html += '<div class="table-wrap"><table class="data"><thead><tr><th>' + esc(H.t('t.ref')) + '</th><th>' + esc(H.t('t.applicant')) + '</th><th>' + esc(H.t('t.status')) + '</th><th>' + esc(H.t('t.submitted')) + '</th></tr></thead><tbody>';
      state.recent.forEach(function (a) {
        html += '<tr class="clickable" data-open-app="' + esc(a.id) + '"><td><span class="mono cell-strong">' + esc(a.reference) + '</span></td>' +
          '<td>' + esc((a.first_name || '') + ' ' + (a.last_name || '')) + '<span class="cell-sub">' + esc(a.email || '') + '</span></td>' +
          '<td>' + H.statusBadge(a.status) + '</td><td>' + esc(H.fmtDate(a.created_at)) + '</td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div></div>';
    box.innerHTML = html;
  }

  /* ============================== DEMANDES ============================== */
  function loadApps() {
    var p = state.apps;
    var qs = '?q=' + encodeURIComponent(p.q) + '&status=' + encodeURIComponent(p.status) + '&page=' + p.page + '&limit=15';
    return api('/api/admin/applications' + qs).then(function (r) {
      p.rows = r.rows || []; p.total = r.total || 0; p.pages = r.pages || 1; p.counts = r.counts || {};
      if (p.page > p.pages) { p.page = p.pages; return loadApps(); }
    });
  }
  function statusOptions(selected, allLabel) {
    var list = allLabel !== null ? STATUSES : ['received', 'verification', 'awaiting_payment', 'payment_review', 'info_requested', 'approved', 'rejected'];
    var html = allLabel !== null ? '<option value="">' + esc(allLabel) + '</option>' : '';
    list.forEach(function (s) { html += '<option value="' + s + '"' + (selected === s ? ' selected' : '') + '>' + esc(H.t('status.' + s)) + '</option>'; });
    return html;
  }
  function renderApps() {
    var box = byId('adminContent'); if (!box) return;
    var p = state.apps;
    var html = '<div class="page-intro"><p>' + esc(H.t('adm.apps.lead', { n: p.total })) + '</p></div>';
    html += '<div class="toolbar">' +
      '<input type="search" id="appsSearch" placeholder="' + esc(H.t('adm.apps.searchPlaceholder')) + '" value="' + esc(p.q) + '">' +
      '<select id="appsStatus">' + statusOptions(p.status, H.t('adm.apps.allStatuses')) + '</select>' +
      '<button type="button" class="btn btn-soft btn-sm" id="appsSearchBtn">' + esc(H.t('adm.apps.searchBtn')) + '</button>' +
      (p.q || p.status ? '<button type="button" class="btn btn-ghost btn-sm" id="appsReset">' + esc(H.t('adm.apps.reset')) + '</button>' : '') +
      '</div>';
    html += '<div class="admin-panel"><div class="admin-panel-body flush">';
    if (!p.rows.length) html += '<div class="empty-state">' + esc(H.t('adm.apps.empty')) + '</div>';
    else {
      html += '<div class="table-wrap"><table class="data"><thead><tr><th>' + esc(H.t('t.ref')) + '</th><th>' + esc(H.t('t.applicant')) + '</th><th>' + esc(H.t('t.country')) + '</th><th>' + esc(H.t('t.status')) + '</th><th>' + esc(H.t('t.memberNo')) + '</th><th>' + esc(H.t('t.submitted')) + '</th><th></th></tr></thead><tbody>';
      p.rows.forEach(function (a) {
        html += '<tr class="clickable" data-open-app="' + esc(a.id) + '">' +
          '<td><span class="mono cell-strong">' + esc(a.reference) + '</span></td>' +
          '<td>' + esc((a.first_name || '') + ' ' + (a.last_name || '')) + '<span class="cell-sub">' + esc(a.email || '') + '</span></td>' +
          '<td>' + esc(a.country || '—') + '</td>' +
          '<td>' + H.statusBadge(a.status) + '</td>' +
          '<td>' + esc(a.member_no || '—') + '</td>' +
          '<td>' + esc(H.fmtDate(a.created_at)) + '</td>' +
          '<td class="text-right"><button class="btn btn-soft btn-sm" type="button" data-open-app="' + esc(a.id) + '">' + esc(H.t('adm.apps.open')) + '</button></td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '<div class="pager"><span>' + esc(H.t('adm.pager', { page: p.page, pages: p.pages, total: p.total })) + '</span><div class="pg-btns">' +
      '<button type="button" class="btn btn-ghost btn-sm" id="pgPrev"' + (p.page <= 1 ? ' disabled' : '') + '>' + esc(H.t('adm.prev')) + '</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="pgNext"' + (p.page >= p.pages ? ' disabled' : '') + '>' + esc(H.t('adm.next')) + '</button>' +
      '</div></div></div></div>';
    box.innerHTML = html;

    function applyFilters() {
      state.apps.q = (byId('appsSearch') ? byId('appsSearch').value : '').trim();
      state.apps.status = byId('appsStatus') ? byId('appsStatus').value : '';
      state.apps.page = 1;
      loadApps().then(renderApps).catch(function (e) { H.toast((e && e.message) || H.t('adm.loadError'), 'err'); });
    }
    var s = byId('appsSearch'); if (s) s.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); applyFilters(); } });
    var sb = byId('appsSearchBtn'); if (sb) sb.addEventListener('click', applyFilters);
    var st = byId('appsStatus'); if (st) st.addEventListener('change', applyFilters);
    var rs = byId('appsReset'); if (rs) rs.addEventListener('click', function () { state.apps.q = ''; state.apps.status = ''; state.apps.page = 1; loadApps().then(renderApps); });
    var pv = byId('pgPrev'); if (pv) pv.addEventListener('click', function () { if (state.apps.page > 1) { state.apps.page -= 1; loadApps().then(renderApps); } });
    var nx = byId('pgNext'); if (nx) nx.addEventListener('click', function () { if (state.apps.page < state.apps.pages) { state.apps.page += 1; loadApps().then(renderApps); } });
  }

  /* ---------- Fiche demande (tiroir) ---------- */
  function dl(rows) {
    return rows.map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1] && String(r[1]).trim() ? r[1] : '—') + '</dd>'; }).join('');
  }
  function dateShort(iso) {
    if (!iso) return '—';
    var d = new Date(String(iso).slice(0, 10));
    if (isNaN(d.getTime())) return String(iso).slice(0, 10);
    try { return new Intl.DateTimeFormat(H.intlLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d); }
    catch (e) { return String(iso).slice(0, 10); }
  }
  function renderDrawer() {
    var ov = byId('adminOverlay'); if (!ov) return;
    var d = state.detail; if (!d) { ov.innerHTML = ''; return; }
    var a = d.application || {};
    var name = ((a.first_name || '') + ' ' + (a.last_name || '')).trim();
    var hist = (d.history || []).slice().reverse();
    var histHtml = hist.map(function (h, i) {
      return '<li' + (i === hist.length - 1 ? ' class="current"' : '') + '>' +
        '<div class="tl-top"><b>' + esc(H.t('status.' + h.status)) + '</b><span class="tl-date">' + esc(H.fmtDateTime(h.created_at)) + '</span></div>' +
        '<div class="tl-sub">' + (h.origin === 'public' ? esc(H.t('adm.d.initialDeposit')) : esc(H.t('adm.d.by', { name: h.actor_label || '—' }))) + '</div>' +
        (h.public_message ? '<p class="tl-msg">' + esc(h.public_message) + '</p>' : '') + '</li>';
    }).join('');
    var notesHtml = (d.notes || []).length ? d.notes.map(function (n) {
      return '<div class="note-item"><div class="ni-meta"><span>' + esc(n.author_name) + '</span><span>·</span><span>' + esc(H.fmtDateTime(n.created_at)) + '</span></div><p>' + esc(n.body) + '</p></div>';
    }).join('') : '<p class="muted small">' + esc(H.t('adm.d.notesEmpty')) + '</p>';
    var hasSign = (d.documents || []).some(function (x) { return x.kind === 'signature'; });
    var signHtml = hasSign ? '<div class="doc-row mt-12"><span class="dr-ico"><img src="assets/icons/file.svg" alt=""></span>' +
      '<div class="dr-body"><b>' + esc(H.t('card.sign')) + '</b></div>' +
      '<a class="btn btn-soft btn-sm" href="/api/admin/applications/' + a.id + '/signature" target="_blank" rel="noopener">' + esc(H.t('adm.d.photoOpen')) + '</a></div>' : '';
    var memberHtml = '';
    if (a.member_no) {
      var cst = a.member_card_status === 'invalid' ? 'invalid' : 'valid';
      memberHtml = '<h3 class="ds-title">' + esc(H.t('adm.d.title.member')) + '</h3><div class="d-card"><dl class="dl">' + dl([
        [H.t('member.no'), a.member_no], [H.t('member.code'), a.member_code || ''],
        [H.t('member.issued'), a.member_issued_at ? dateShort(a.member_issued_at) : ''],
        [H.t('member.valid'), (a.member_valid_from ? dateShort(a.member_valid_from) : '—') + ' → ' + (a.member_valid_until ? dateShort(a.member_valid_until) : '—')],
        [H.t('adm.card.status'), cst === 'invalid' ? H.t('adm.card.invalid') : H.t('adm.card.valid')]
      ]) + '</dl><div class="mt-12"><a class="btn btn-primary btn-sm" href="/api/admin/members/' + a.id + '/card" target="_blank" rel="noopener">' + esc(H.t('adm.d.cardDownload')) + '</a> ' +
      '<button type="button" class="btn btn-soft btn-sm" data-card-app="' + a.id + '" data-card-next="' + (cst === 'valid' ? 'invalid' : 'valid') + '">' + esc(cst === 'valid' ? H.t('adm.card.markInvalid') : H.t('adm.card.markValid')) + '</button></div></div>';
    }
    var html = '<div class="drawer-scrim" data-close-drawer></div>' +
      '<aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="drawerTitle">' +
      '<div class="drawer-head"><div><h2 id="drawerTitle">' + esc(name) + '</h2>' +
      '<div class="dh-sub">' + esc(a.reference || '') + ' · ' + esc(H.t('adm.d.depositedOn', { date: H.fmtDate(a.created_at) })) + '</div></div>' +
      H.statusBadge(a.status) +
      '<div class="dh-right"><a class="btn btn-soft btn-sm" href="/api/admin/applications/' + a.id + '/pdf" target="_blank" rel="noopener">' + esc(H.t('adm.d.pdf')) + '</a>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-close-drawer>' + esc(H.t('common.close')) + '</button></div></div>' +
      '<div class="drawer-body">' +
      '<h3 class="ds-title">' + esc(H.t('adm.d.title.personal')) + '</h3>' +
      '<div class="d-card"><dl class="dl">' + dl([
        [H.t('f.last_name'), a.last_name], [H.t('f.first_name'), a.first_name],
        [H.t('f.birth_date'), a.birth_date ? dateShort(a.birth_date) : ''], [H.t('f.country'), a.country],
        [H.t('f.phone'), a.phone], [H.t('f.email'), a.email]
      ]) + '</dl></div>' +
      '<h3 class="ds-title">' + esc(H.t('adm.d.title.travel')) + '</h3>' +
      '<div class="d-card"><dl class="dl">' + dl([
        [H.t('f.travel_countries'), a.travel_countries], [H.t('f.emergency_name'), a.emergency_name], [H.t('f.emergency_phone'), a.emergency_phone]
      ]) + '</dl></div>' +
      '<h3 class="ds-title">' + esc(H.t('adm.d.title.photo')) + '</h3>' +
      '<div class="doc-row"><span class="dr-ico"><img src="assets/icons/file.svg" alt=""></span>' +
      '<div class="dr-body"><b>' + esc(H.t('f.photo')) + '</b><span>' + esc(H.t('adm.d.consent')) + ' : ' + esc(a.consent ? H.t('adm.d.consentYes') : H.t('adm.d.consentNo')) + '</span></div>' +
      '<a class="btn btn-soft btn-sm" href="/api/admin/applications/' + a.id + '/photo" target="_blank" rel="noopener">' + esc(H.t('adm.d.photoOpen')) + '</a></div>' +
      signHtml +
      memberHtml +
      '<h3 class="ds-title">' + esc(H.t('adm.d.title.status')) + '</h3>' +
      '<div class="status-form"><div class="sf-row"><div><label for="sfStatus">' + esc(H.t('adm.d.statusLabel')) + '</label><select id="sfStatus">' + statusOptions(a.status, null) + '</select></div>' +
      '<div><label for="sfMessage">' + esc(H.t('adm.d.messageLabel')) + '</label><textarea id="sfMessage" maxlength="2000" placeholder="' + esc(H.t('adm.d.messagePh')) + '"></textarea></div></div>' +
      '<div class="sf-actions"><span class="sf-hint">' + esc(H.t('adm.d.statusHint')) + '</span>' +
      '<button type="button" class="btn btn-primary btn-sm" id="sfSubmit">' + esc(H.t('adm.d.statusBtn')) + '</button></div></div>' +
      '<h3 class="ds-title">' + esc(H.t('adm.d.title.history')) + '</h3>' +
      '<ol class="timeline">' + histHtml + '</ol>' +
      '<h3 class="ds-title">' + esc(H.t('adm.d.title.notes')) + '</h3>' +
      '<div id="notesList">' + notesHtml + '</div>' +
      '<div class="note-form mt-12"><textarea id="noteBody" maxlength="4000" placeholder="' + esc(H.t('adm.d.notePh')) + '"></textarea>' +
      '<div class="nf-actions"><span class="nf-hint">' + esc(H.t('adm.d.noteHint')) + '</span>' +
      '<button type="button" class="btn btn-soft btn-sm" id="noteAdd">' + esc(H.t('adm.d.noteBtn')) + '</button></div></div>' +
      '</div></aside>';
    ov.innerHTML = html;

    each('[data-close-drawer]', function (b) { b.addEventListener('click', closeDrawer); });
    var sf = byId('sfSubmit');
    if (sf) sf.addEventListener('click', function () {
      var status = byId('sfStatus').value, message = (byId('sfMessage').value || '').trim();
      if (status === a.status && !message) { H.toast(H.t('api.statusUnchanged'), 'err'); return; }
      if (status === 'payment_review') { H.toast(H.t('adm.d.paymentReviewHint'), 'err'); return; }
      function run() {
        H.setBusy(sf, true);
        var call = status === 'awaiting_payment'
          ? api('/api/admin/payments/request', { method: 'POST', body: { application_id: a.id, message: message } })
          : api('/api/admin/applications/' + a.id + '/status', { method: 'POST', body: { status: status, message: message } });
        call.then(function (r) {
          state.detail = r; renderDrawer();
          H.toast(H.t('api.statusUpdated'), '');
          if (state.view === 'apps' || state.view === 'dash') (state.view === 'apps' ? loadApps().then(renderApps) : loadDash().then(renderDash)).catch(function () { /* ignore */ });
        }).catch(function (e) { H.setBusy(sf, false); if (e.status !== 401) H.toast((e && e.message) || H.t('api.server'), 'err'); });
      }
      if (status === 'approved' && a.status !== 'approved') {
        H.setBusy(sf, true);
        api('/api/admin/payments').then(function (pr) {
          var pay = (pr.payments || []).filter(function (x) { return Number(x.application_id) === Number(a.id); })[0];
          if (!pay || pay.status !== 'confirmed') { H.setBusy(sf, false); H.toast(H.t('adm.d.approveNeedsPayment'), 'err'); return; }
          run();
        }).catch(function (e) { H.setBusy(sf, false); if (e.status !== 401) H.toast((e && e.message) || H.t('api.server'), 'err'); });
        return;
      }
      run();
    });
    var na = byId('noteAdd');
    if (na) na.addEventListener('click', function () {
      var body = (byId('noteBody').value || '').trim();
      if (body.length < 2) { H.toast(H.t('api.noteEmpty'), 'err'); return; }
      H.setBusy(na, true);
      api('/api/admin/applications/' + a.id + '/notes', { method: 'POST', body: { body: body } }).then(function (r) {
        state.detail = r; renderDrawer(); H.toast(H.t('api.noteAdded'), '');
      }).catch(function (e) { H.setBusy(na, false); if (e.status !== 401) H.toast((e && e.message) || H.t('api.server'), 'err'); });
    });
    each('[data-card-app]', function (b) {
      b.addEventListener('click', function () {
        var id = Number(b.getAttribute('data-card-app')), next = b.getAttribute('data-card-next');
        H.setBusy(b, true);
        api('/api/admin/members/' + id + '/card-status', { method: 'POST', body: { status: next } }).then(function () {
          H.toast(H.t('adm.card.updated'), 'ok');
          if (state.detail && state.detail.application) state.detail.application.member_card_status = next;
          renderDrawer();
        }).catch(function (e) { H.setBusy(b, false); if (e.status !== 401) H.toast((e && e.message) || H.t('api.server'), 'err'); });
      });
    });
  }
  function openDetail(id) {
    api('/api/admin/applications/' + id).then(function (r) { state.detail = r; renderDrawer(); })
      .catch(function (e) { if (e.status !== 401) H.toast((e && e.message) || H.t('api.notFound'), 'err'); });
  }
  function closeDrawer() { state.detail = null; var ov = byId('adminOverlay'); if (ov) ov.innerHTML = ''; }

  /* ============================== MEMBRES ============================== */
  function loadMembers() { return api('/api/admin/members').then(function (r) { state.members = r.members || []; }); }
  function renderMembers() {
    var box = byId('adminContent'); if (!box) return;
    var html = '<div class="page-intro"><p>' + esc(H.t('adm.members.lead')) + '</p></div>';
    html += '<div class="admin-panel"><div class="admin-panel-head"><h2>' + esc(H.t('adm.members.title', { n: state.members.length })) + '</h2></div><div class="admin-panel-body flush">';
    if (!state.members.length) html += '<div class="empty-state">' + esc(H.t('adm.members.empty')) + '</div>';
    else {
      html += '<div class="table-wrap"><table class="data"><thead><tr><th>' + esc(H.t('member.no')) + '</th><th>' + esc(H.t('t.applicant')) + '</th><th>' + esc(H.t('t.country')) + '</th><th>' + esc(H.t('member.issued')) + '</th><th>' + esc(H.t('member.valid')) + '</th><th>' + esc(H.t('member.code')) + '</th><th>' + esc(H.t('adm.card.status')) + '</th><th></th></tr></thead><tbody>';
      state.members.forEach(function (m) {
        var cs = m.card_status === 'invalid' ? 'invalid' : 'valid';
        html += '<tr data-open-app="' + esc(m.id) + '" class="clickable">' +
          '<td><span class="mono cell-strong">' + esc(m.member_no) + '</span></td>' +
          '<td>' + esc((m.first_name || '') + ' ' + (m.last_name || '')) + '<span class="cell-sub">' + esc(m.email || '') + '</span></td>' +
          '<td>' + esc(m.country || '—') + '</td>' +
          '<td>' + esc(m.issued_at ? dateShort(m.issued_at) : '—') + '</td>' +
          '<td>' + esc(m.valid_until ? dateShort(m.valid_until) : '—') + '</td>' +
          '<td><span class="mono">' + esc(m.member_code || '—') + '</span></td>' +
          '<td><span class="card-state cs-' + cs + '">' + esc(cs === 'invalid' ? H.t('adm.card.invalid') : H.t('adm.card.valid')) + '</span></td>' +
          '<td class="text-right"><div class="dar-actions">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-card-toggle="' + m.id + '" data-card-next="' + (cs === 'valid' ? 'invalid' : 'valid') + '">' + esc(cs === 'valid' ? H.t('adm.card.markInvalid') : H.t('adm.card.markValid')) + '</button>' +
          '<a class="btn btn-soft btn-sm" href="/api/admin/members/' + m.id + '/card" target="_blank" rel="noopener">' + esc(H.t('adm.d.pdfCard')) + '</a></div></td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div></div>';
    box.innerHTML = html;
    each('[data-card-toggle]', function (b) {
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var id = Number(b.getAttribute('data-card-toggle')), next = b.getAttribute('data-card-next');
        H.setBusy(b, true);
        api('/api/admin/members/' + id + '/card-status', { method: 'POST', body: { status: next } }).then(function () {
          H.toast(H.t('adm.card.updated'), 'ok');
          return loadMembers();
        }).then(renderMembers).catch(function (e) { H.setBusy(b, false); if (e.status !== 401) H.toast((e && e.message) || H.t('api.server'), 'err'); });
      });
    });
  }

  /* ============================== PAIEMENTS ============================== */
  function loadPayments() {
    return Promise.all([api('/api/admin/payments'), api('/api/admin/payments/settings')]).then(function (r) {
      state.payments = r[0].payments || [];
      state.paySettings = r[1].settings || {};
    });
  }
  function money(v, c) {
    var n = Number(v); if (!isFinite(n)) n = 0;
    try { return new Intl.NumberFormat(H.intlLocale(), { style: 'currency', currency: c || 'EUR', maximumFractionDigits: 0 }).format(n); }
    catch (e) { return String(v) + ' ' + (c || 'EUR'); }
  }
  function renderPayments() {
    var box = byId('adminContent'); if (!box) return;
    var s = state.paySettings || {};
    var html = '<div class="page-intro"><p>' + esc(H.t('adm.pay.lead')) + '</p></div>';
    html += '<div class="admin-panel"><div class="admin-panel-head"><h2>' + esc(H.t('adm.pay.settingsTitle')) + '</h2></div><div class="admin-panel-body">' +
      '<div class="partner-form-grid">' +
      '<div class="field"><label for="psHolder">' + esc(H.t('adm.pay.holder')) + '</label><input type="text" id="psHolder" maxlength="160" value="' + esc(s.payment_holder || '') + '"></div>' +
      '<div class="field"><label for="psBank">' + esc(H.t('adm.pay.bank')) + '</label><input type="text" id="psBank" maxlength="160" value="' + esc(s.payment_bank || '') + '"></div>' +
      '<div class="field span-2"><label for="psIban">' + esc(H.t('adm.pay.iban')) + '</label><input type="text" id="psIban" class="mono" maxlength="64" value="' + esc(s.payment_iban || '') + '"></div>' +
      '<div class="field"><label for="psBic">' + esc(H.t('adm.pay.bic')) + '</label><input type="text" id="psBic" class="mono" maxlength="32" value="' + esc(s.payment_bic || '') + '"></div>' +
      '<div class="field"><label for="psType">' + esc(H.t('adm.pay.type')) + '</label><input type="text" id="psType" maxlength="160" value="' + esc(s.payment_type || '') + '"></div>' +
      '<div class="field span-2"><label for="psMotif">' + esc(H.t('adm.pay.motif')) + '</label><input type="text" id="psMotif" maxlength="300" value="' + esc(s.payment_motif || '') + '"></div>' +
      '<div class="field"><label for="psAmount">' + esc(H.t('adm.pay.amount')) + '</label><input type="text" id="psAmount" maxlength="20" value="' + esc(s.fee_amount || '3700') + '"></div>' +
      '<div class="field"><label for="psCurrency">' + esc(H.t('adm.pay.currency')) + '</label><input type="text" id="psCurrency" maxlength="10" value="' + esc(s.fee_currency || 'EUR') + '"></div>' +
      '</div>' +
      '<div class="mt-12 text-right"><button type="button" class="btn btn-primary btn-sm" id="psSave">' + esc(H.t('adm.pay.save')) + '</button></div>' +
      '</div></div>';
    var list = state.payments || [];
    html += '<div class="admin-panel"><div class="admin-panel-head"><h2>' + esc(H.t('adm.pay.listTitle', { n: list.length })) + '</h2></div><div class="admin-panel-body flush">';
    if (!list.length) html += '<div class="empty-state">' + esc(H.t('adm.pay.empty')) + '</div>';
    else {
      html += '<div class="table-wrap"><table class="data"><thead><tr><th>' + esc(H.t('adm.pay.thRef')) + '</th><th>' + esc(H.t('adm.pay.thMember')) + '</th><th>' + esc(H.t('adm.pay.thAmount')) + '</th><th>' + esc(H.t('adm.pay.thStatus')) + '</th><th>' + esc(H.t('adm.pay.thProof')) + '</th><th></th></tr></thead><tbody>';
      list.forEach(function (p) {
        var nm = ((p.first_name || '') + ' ' + (p.last_name || '')).trim();
        var canProof = !!(p.proof_name && p.proof_uploaded_at);
        var acts = '';
        if (p.status === 'proof_received') acts += '<button type="button" class="btn btn-primary btn-sm" data-pay-act="confirm" data-pay-id="' + p.id + '">' + esc(H.t('adm.pay.confirm')) + '</button> <button type="button" class="btn btn-ghost btn-sm" data-pay-act="reject" data-pay-id="' + p.id + '">' + esc(H.t('adm.pay.reject')) + '</button>';
        if (p.status === 'confirmed') acts += '<button type="button" class="btn btn-ghost btn-sm" data-pay-act="refund" data-pay-id="' + p.id + '">' + esc(H.t('adm.pay.refund')) + '</button>';
        html += '<tr><td><span class="mono cell-strong">' + esc(p.reference) + '</span>' + (p.member_no ? '<span class="cell-sub">' + esc(p.member_no) + '</span>' : '') + '</td>' +
          '<td>' + esc(nm || '—') + '<span class="cell-sub">' + esc(p.email || '') + '</span></td>' +
          '<td>' + esc(money(p.amount, p.currency)) + '</td>' +
          '<td><span class="pay-state ps-' + esc(p.status) + '">' + esc(H.t('pay.status.' + p.status)) + '</span></td>' +
          '<td>' + (canProof ? '<button type="button" class="btn btn-soft btn-sm" data-pay-proof="' + p.id + '">' + esc(H.t('adm.pay.viewProof')) + '</button>' : '<span class="muted small">' + esc(H.t('adm.pay.noProof')) + '</span>') + '</td>' +
          '<td class="text-right"><div class="dar-actions">' + acts + '</div></td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div></div>';
    box.innerHTML = html;

    var save = byId('psSave');
    if (save) save.addEventListener('click', function () {
      var body = {
        payment_holder: byId('psHolder').value || '', payment_bank: byId('psBank').value || '',
        payment_iban: byId('psIban').value || '', payment_bic: byId('psBic').value || '',
        payment_type: byId('psType').value || '', payment_motif: byId('psMotif').value || '',
        fee_amount: byId('psAmount').value || '', fee_currency: byId('psCurrency').value || ''
      };
      H.setBusy(save, true);
      api('/api/admin/payments/settings', { method: 'POST', body: { body: body } }).then(function () {
        H.toast(H.t('api.settingsSaved'), 'ok');
        return loadPayments().then(renderPayments);
      }).catch(function (e) { H.setBusy(save, false); if (e.status !== 401) H.toast((e && e.message) || H.t('api.server'), 'err'); });
    });
    each('[data-pay-proof]', function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-pay-proof');
        window.fetch('/api/admin/payments/' + id + '/proof').then(function (r) { if (!r.ok) throw new Error(H.t('api.docNotFound')); return r.blob(); })
          .then(function (blob) { var u = URL.createObjectURL(blob); window.open(u, '_blank', 'noopener'); setTimeout(function () { URL.revokeObjectURL(u); }, 60000); })
          .catch(function (e) { H.toast((e && e.message) || H.t('api.server'), 'err'); });
      });
    });
    each('[data-pay-act]', function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-pay-id'), act = b.getAttribute('data-pay-act');
        var msg = '';
        if (act === 'confirm') { if (!window.confirm(H.t('adm.pay.confirmAsk'))) return; }
        else if (act === 'reject') { msg = window.prompt(H.t('adm.pay.rejectPrompt'), '') || ''; }
        else if (act === 'refund') { if (!window.confirm(H.t('adm.pay.refundAsk'))) return; }
        H.setBusy(b, true);
        api('/api/admin/payments/' + id + '/' + act, { method: 'POST', body: { message: msg } }).then(function () {
          H.toast(act === 'confirm' ? H.t('adm.pay.done') : H.t('api.settingsSaved'), 'ok');
          return loadPayments().then(renderPayments);
        }).catch(function (e) { H.setBusy(b, false); if (e.status !== 401) H.toast((e && e.message) || H.t('api.server'), 'err'); });
      });
    });
  }

  /* ============================== PARTENAIRES ============================== */
  function loadPartners() { return api('/api/admin/partners').then(function (r) { state.partners = r.partners || []; }); }
  function partnerRows(list) {
    if (!list.length) return '<div class="empty-state">' + esc(H.t('adm.partners.empty')) + '</div>';
    var html = '<div class="table-wrap"><table class="data"><thead><tr><th>' + esc(H.t('adm.partners.name')) + '</th><th>' + esc(H.t('adm.partners.country')) + '</th><th>' + esc(H.t('adm.partners.info')) + '</th><th>' + esc(H.t('adm.partners.official')) + '</th><th>' + esc(H.t('adm.partners.active')) + '</th><th></th></tr></thead><tbody>';
    list.forEach(function (p) {
      html += '<tr><td><span class="cell-strong">' + esc(p.name) + '</span>' + (p.has_logo ? ' <span class="badge badge-neutral">' + esc(H.t('adm.partners.logo')) + '</span>' : '') + '</td>' +
        '<td>' + esc([p.city, p.country].filter(Boolean).join(' · ') || '—') + '</td>' +
        '<td><span class="small muted">' + esc(p.info || '—') + '</span></td>' +
        '<td>' + (p.official ? '✓' : '—') + '</td>' +
        '<td>' + (p.active ? '✓' : '—') + '</td>' +
        '<td class="text-right"><div class="dar-actions">' +
        '<button type="button" class="btn btn-soft btn-sm" data-edit-partner="' + p.id + '">' + esc(H.t('adm.partners.edit')) + '</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-del-partner="' + p.id + '">' + esc(H.t('adm.partners.delete')) + '</button>' +
        '</div></td></tr>';
    });
    html += '</tbody></table></div>';
    return html;
  }
  function renderPartners() {
    var box = byId('adminContent'); if (!box) return;
    var banks = state.partners.filter(function (p) { return p.kind === 'bank'; });
    var med = state.partners.filter(function (p) { return p.kind === 'medical'; });
    var html = '<div class="page-intro"><p>' + esc(H.t('adm.partners.lead')) + '</p></div>';
    html += '<div class="admin-panel"><div class="admin-panel-head"><h2>' + esc(state.editId ? H.t('adm.partners.editTitle') : H.t('adm.partners.addTitle')) + '</h2></div><div class="admin-panel-body">' +
      '<div class="partner-form-grid">' +
      '<div class="field"><label for="ptKind">' + esc(H.t('adm.partners.kind')) + '</label><select id="ptKind"><option value="bank">' + esc(H.t('adm.partners.kindBank')) + '</option><option value="medical">' + esc(H.t('adm.partners.kindMedical')) + '</option></select></div>' +
      '<div class="field"><label for="ptName">' + esc(H.t('adm.partners.name')) + ' *</label><input type="text" id="ptName" maxlength="140"></div>' +
      '<div class="field"><label for="ptCountry">' + esc(H.t('adm.partners.country')) + '</label><input type="text" id="ptCountry" maxlength="80"></div>' +
      '<div class="field"><label for="ptCity">' + esc(H.t('adm.partners.city')) + '</label><input type="text" id="ptCity" maxlength="80"></div>' +
      '<div class="field"><label for="ptInfo">' + esc(H.t('adm.partners.info')) + '</label><input type="text" id="ptInfo" maxlength="200"></div>' +
      '<div class="field"><label for="ptWebsite">' + esc(H.t('adm.partners.website')) + '</label><input type="text" id="ptWebsite" maxlength="200"></div>' +
      '<div class="field"><label for="ptSort">' + esc(H.t('adm.partners.sort')) + '</label><input type="number" id="ptSort" value="100"></div>' +
      '<div class="field"><label for="ptLogo">' + esc(H.t('adm.partners.logo')) + '</label><input type="file" id="ptLogo" accept="image/png,image/jpeg,image/webp,image/svg+xml"></div>' +
      '</div>' +
      '<div class="partner-check"><input type="checkbox" id="ptOfficial"><label for="ptOfficial">' + esc(H.t('adm.partners.official')) + '</label></div>' +
      '<div class="partner-check"><input type="checkbox" id="ptActive" checked><label for="ptActive">' + esc(H.t('adm.partners.active')) + '</label></div>' +
      '<div class="mt-12 text-right"><button type="button" class="btn btn-ghost btn-sm" id="ptCancel"' + (state.editId ? '' : ' hidden') + '>' + esc(H.t('adm.partners.cancel')) + '</button> ' +
      '<button type="button" class="btn btn-primary btn-sm" id="ptSave">' + esc(H.t('adm.partners.save')) + '</button></div>' +
      '</div></div>';
    html += '<div class="admin-panel"><div class="admin-panel-head"><h2>' + esc(H.t('adm.partners.banks')) + ' (' + banks.length + ')</h2></div><div class="admin-panel-body flush">' + partnerRows(banks) + '</div></div>';
    html += '<div class="admin-panel"><div class="admin-panel-head"><h2>' + esc(H.t('adm.partners.medical')) + ' (' + med.length + ')</h2></div><div class="admin-panel-body flush">' + partnerRows(med) + '</div></div>';
    box.innerHTML = html;
    bindPartners();
  }
  function resetPartnerForm() {
    state.editId = 0; state.logoData = ''; state.logoRemove = false;
    ['ptName', 'ptCountry', 'ptCity', 'ptInfo', 'ptWebsite'].forEach(function (id) { var el = byId(id); if (el) el.value = ''; });
    if (byId('ptKind')) byId('ptKind').value = 'bank';
    if (byId('ptSort')) byId('ptSort').value = '100';
    if (byId('ptOfficial')) byId('ptOfficial').checked = false;
    if (byId('ptActive')) byId('ptActive').checked = true;
    if (byId('ptLogo')) byId('ptLogo').value = '';
  }
  function bindPartners() {
    var save = byId('ptSave');
    if (save) save.addEventListener('click', function () {
      var name = (byId('ptName').value || '').trim();
      if (name.length < 2) { H.toast(H.t('api.partnerName'), 'err'); return; }
      var body = {
        kind: byId('ptKind').value, name: name, country: (byId('ptCountry').value || '').trim(),
        city: (byId('ptCity').value || '').trim(), info: (byId('ptInfo').value || '').trim(),
        website: (byId('ptWebsite').value || '').trim(), sort: Number(byId('ptSort').value || 100),
        official: byId('ptOfficial').checked, active: byId('ptActive').checked
      };
      H.setBusy(save, true);
      var logoFile = byId('ptLogo') && byId('ptLogo').files && byId('ptLogo').files[0];
      var logoTick = logoFile ? new Promise(function (resolve) {
        var fr = new FileReader(); fr.onload = function () { resolve(String(fr.result || '')); }; fr.onerror = function () { resolve(''); }; fr.readAsDataURL(logoFile);
      }) : Promise.resolve(state.logoData || '');
      logoTick.then(function (logoVal) {
        if (state.editId) {
          if (logoVal) body.logo = logoVal;
          return api('/api/admin/partners/' + state.editId, { method: 'PATCH', body: body });
        }
        return api('/api/admin/partners', { method: 'POST', body: body }).then(function (r) {
          if (logoVal && r && r.id) return api('/api/admin/partners/' + r.id, { method: 'PATCH', body: { logo: logoVal } });
        });
      }).then(function () {
        resetPartnerForm();
        H.toast(H.t('api.settingsSaved'), 'ok');
        return loadPartners().then(renderPartners);
      }).catch(function (e) {
        H.setBusy(save, false);
        if (e.status !== 401) H.toast((e && e.message) || H.t('api.server'), 'err');
      });
    });
    var cancel = byId('ptCancel');
    if (cancel) cancel.addEventListener('click', function () { resetPartnerForm(); renderPartners(); });
    each('[data-edit-partner]', function (b) {
      b.addEventListener('click', function () {
        var id = Number(b.getAttribute('data-edit-partner'));
        var p = state.partners.filter(function (x) { return Number(x.id) === id; })[0]; if (!p) return;
        state.editId = id; state.logoData = ''; state.logoRemove = false;
        byId('ptKind').value = p.kind; byId('ptName').value = p.name || ''; byId('ptCountry').value = p.country || '';
        byId('ptCity').value = p.city || ''; byId('ptInfo').value = p.info || ''; byId('ptWebsite').value = p.website || '';
        byId('ptSort').value = p.sort != null ? p.sort : 100;
        byId('ptOfficial').checked = !!p.official; byId('ptActive').checked = !!p.active;
        if (byId('ptLogo')) byId('ptLogo').value = '';
        renderPartners();
        try { byId('ptName').scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
      });
    });
    each('[data-del-partner]', function (b) {
      b.addEventListener('click', function () {
        var id = Number(b.getAttribute('data-del-partner'));
        if (!window.confirm(H.t('adm.partners.confirmDelete'))) return;
        H.setBusy(b, true);
        api('/api/admin/partners/' + id, { method: 'DELETE' }).then(function () { return loadPartners(); })
          .then(renderPartners)
          .catch(function (e) { H.setBusy(b, false); if (e.status !== 401) H.toast((e && e.message) || H.t('api.server'), 'err'); });
      });
    });
  }

  /* ============================== ÉVÉNEMENTS GLOBAUX ============================== */
  function bindShell() {
    byId('btnLogout').addEventListener('click', function () {
      H.api('/api/admin/logout', { method: 'POST' }).catch(function () { /* ignore */ }).then(function () { showLogin(); H.toast(H.t('adm.loggedOut')); });
    });
    byId('btnPassword').addEventListener('click', function () {
      var current = window.prompt(H.t('adm.pw.currentPrompt')); if (!current) return;
      var next = window.prompt(H.t('adm.pw.newPrompt')); if (!next) return;
      api('/api/admin/password', { method: 'POST', body: { current: current, next: next } }).then(function () {
        H.toast(H.t('api.passwordUpdated'), 'ok');
      }).catch(function (e) { if (e.status !== 401) H.toast((e && e.message) || H.t('adm.pw.err'), 'err'); });
    });
    byId('btnRefresh').addEventListener('click', function () { navigate(state.view, true); });
    byId('adminBurger').addEventListener('click', function () { var s = byId('adminSide'); if (s.classList.contains('open')) closeSide(); else openSide(); });
    byId('adminScrim').addEventListener('click', closeSide);
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { if (state.detail) closeDrawer(); else closeSide(); } });
    byId('adminContent').addEventListener('click', function (ev) {
      var t = ev.target;
      var open = t.closest ? t.closest('[data-open-app]') : null;
      if (open) { openDetail(open.getAttribute('data-open-app')); return; }
      var act = t.closest ? t.closest('[data-act]') : null;
      if (act && act.getAttribute('data-act') === 'go-apps') { navigate('apps'); }
    });
  }
  function onLangChange() {
    document.title = H.t('meta.title.admin');
    if (!state.me) { var lb = byId('loginError'); if (lb) lb.classList.add('hidden'); return; }
    renderNav();
    byId('meRole').textContent = H.t('role.' + state.me.role);
    navigate(state.view, true).then(function () { if (state.detail) renderDrawer(); });
  }

  document.addEventListener('DOMContentLoaded', function () {
    bindLogin();
    bindShell();
    H.init().then(function () {
      document.title = H.t('meta.title.admin');
      return H.api('/api/admin/me');
    }).then(function (r) {
      if (!r || !r.authenticated) { showLogin(); return; }
      state.me = r.user; state.csrf = r.csrf || '';
      return enterApp();
    }).catch(function () { showLogin(); });
    document.addEventListener('hope:langchange', onLangChange);
  });
})();
