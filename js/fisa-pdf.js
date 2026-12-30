/* FISA — générateur PDF autonome (aucune bibliothèque externe) :
   - FisaPdf.recap(app, docs)  : récapitulatif de demande d'adhésion (A4, Helvetica, WinAnsi)
   - FisaPdf.card(member, blob): carte de membre (A4, photo JPEG, code-barres Code 39, code de vérification)
   Les libellés viennent du dictionnaire courant (H.t). */
(function () {
  'use strict';
  var H = window.Hope;
  var PW = 595.28, PH = 841.89, PM = 48;

  var CP = {
    '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89,
    'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95,
    '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f, '\u00a0': 0x20
  };
  function winAnsi(str) {
    var s = String(str == null ? '' : str).replace(/[\u202f\u2009\u2007]/g, ' ');
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i), code = s.codePointAt(i);
      if (code > 0xffff) i += 1;
      if (code === 10) { out += '\n'; continue; }
      if (code < 128) { out += ch; continue; }
      if (CP[ch] !== undefined) { out += String.fromCharCode(CP[ch]); continue; }
      if (code <= 0xff) { out += String.fromCharCode(code); continue; }
      out += '?';
    }
    return out;
  }
  function esc(s) { return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'); }
  function cw(ch, size, bold) {
    var f = 0.52;
    if (ch === ' ') f = 0.28;
    else if ('iljtfrI.,;:!|'.indexOf(ch) > -1) f = 0.30;
    else if ('mwMW@'.indexOf(ch) > -1) f = 0.86;
    else if (ch >= 'A' && ch <= 'Z') f = 0.68;
    else if (ch >= '0' && ch <= '9') f = 0.56;
    else if ('()-[]/'.indexOf(ch) > -1) f = 0.36;
    return f * size * (bold ? 1.06 : 1);
  }
  function tw(str, size, bold) { var w = 0, s = String(str == null ? '' : str); for (var i = 0; i < s.length; i++) w += cw(s.charAt(i), size, bold); return w; }
  function wrap(text, size, bold, maxW) {
    var lines = [], paras = String(text == null ? '' : text).split(/\r?\n/);
    for (var p = 0; p < paras.length; p++) {
      var para = paras[p];
      if (para === '') { lines.push(''); continue; }
      var words = para.split(/ +/).filter(function (w) { return w !== ''; });
      var line = '';
      for (var i = 0; i < words.length; i++) {
        var cand = line ? line + ' ' + words[i] : words[i];
        if (tw(cand, size, bold) <= maxW) { line = cand; continue; }
        if (line) { lines.push(line); line = ''; }
        var word = words[i];
        if (tw(word, size, bold) > maxW) {
          var part = '';
          for (var j = 0; j < word.length; j++) {
            var c = word.charAt(j);
            if (tw(part + c, size, bold) > maxW && part) { lines.push(part); part = ''; }
            part += c;
          }
          line = part;
        } else line = word;
      }
      lines.push(line);
    }
    return lines;
  }
  function bytesToBin(bytes) {
    var s = '', chunk = 8192;
    for (var i = 0; i < bytes.length; i += chunk) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return s;
  }
  function b64Bytes(b64) {
    var bin = atob(b64), n = bin.length, out = new Uint8Array(n);
    for (var i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* --------------------------- document PDF --------------------------- */
  function createDoc() {
    var pages = [], cur = null, images = {};
    var COL = {
      navy: '0.043 0.247 0.435', teal: '0.055 0.541 0.494', ink: '0.043 0.102 0.200',
      muted: '0.357 0.420 0.510', line: '0.890 0.910 0.937', light: '0.961 0.969 0.980',
      white: '1 1 1', apricot: '0.804 0.894 0.925', soft: '0.957 0.973 0.965'
    };
    var api = {
      COL: COL, pages: pages,
      addJpeg: function (key, bytes, w, h) { images[key] = { bytes: bytes, w: w, h: h }; },
      newPage: function () { cur = { ops: [], xo: [] }; pages.push(cur); return pages.length; },
      y: function (top) { return (PH - top).toFixed(2); },
      rect: function (x, top, w, h, color) { cur.ops.push(color + ' rg ' + x.toFixed(2) + ' ' + api.y(top + h) + ' ' + w.toFixed(2) + ' ' + h.toFixed(2) + ' re f'); },
      /* rectangle aux coins arrondis (rayon r) */
      rrect: function (x, top, w, h, r, color) {
        var k = 0.5523 * r, x0 = x, x1 = x + w, yb = PH - (top + h), yt = PH - top;
        var n = function (v) { return v.toFixed(2); };
        var s = color + ' rg ';
        s += n(x0 + r) + ' ' + n(yb) + ' m ' + n(x1 - r) + ' ' + n(yb) + ' l ';
        s += n(x1 - r + k) + ' ' + n(yb) + ' ' + n(x1) + ' ' + n(yb + r - k) + ' ' + n(x1) + ' ' + n(yb + r) + ' c ';
        s += n(x1) + ' ' + n(yt - r) + ' l ';
        s += n(x1) + ' ' + n(yt - r + k) + ' ' + n(x1 - r + k) + ' ' + n(yt) + ' ' + n(x1 - r) + ' ' + n(yt) + ' c ';
        s += n(x0 + r) + ' ' + n(yt) + ' l ';
        s += n(x0 + r - k) + ' ' + n(yt) + ' ' + n(x0) + ' ' + n(yt - r + k) + ' ' + n(x0) + ' ' + n(yt - r) + ' c ';
        s += n(x0) + ' ' + n(yb + r) + ' l ';
        s += n(x0) + ' ' + n(yb + r - k) + ' ' + n(x0 + r - k) + ' ' + n(yb) + ' ' + n(x0 + r) + ' ' + n(yb) + ' c f';
        cur.ops.push(s);
      },
      line: function (x1, t1, x2, t2, color, width) { cur.ops.push(color + ' RG ' + (width || 0.6) + ' w ' + x1.toFixed(2) + ' ' + api.y(t1) + ' m ' + x2.toFixed(2) + ' ' + api.y(t2) + ' l S'); },
      text: function (str, x, top, size, opts) {
        opts = opts || {};
        var bold = !!opts.bold, color = opts.color || COL.ink, align = opts.align || 'left', px = x;
        if (align === 'right') px = x - tw(String(str), size, bold);
        else if (align === 'center') px = x - tw(String(str), size, bold) / 2;
        cur.ops.push('BT /' + (bold ? 'F2' : 'F1') + ' ' + size.toFixed(2) + ' Tf ' + color + ' rg 1 0 0 1 ' + px.toFixed(2) + ' ' + api.y(top) + ' Tm (' + esc(winAnsi(str)) + ') Tj ET');
      },
      image: function (key, x, top, w, h) {
        if (cur.xo.indexOf(key) === -1) cur.xo.push(key);
        cur.ops.push('q ' + w.toFixed(2) + ' 0 0 ' + h.toFixed(2) + ' ' + x.toFixed(2) + ' ' + api.y(top + h) + ' cm /' + key + ' Do Q');
      },
      build: function () {
        var objects = [], add = function (s) { objects.push(s); return objects.length; };
        var f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
        var f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
        var imgIds = {};
        Object.keys(images).forEach(function (k) {
          var im = images[k];
          imgIds[k] = add('<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.bytes.length + ' >>\nstream\n' + bytesToBin(im.bytes) + '\nendstream');
        });
        var pagesId = add('');
        var pageIds = [];
        pages.forEach(function (p) {
          var xo = '';
          if (p.xo.length) { xo = ' /XObject << ' + p.xo.map(function (k) { return '/' + k + ' ' + imgIds[k] + ' 0 R'; }).join(' ') + ' >>'; }
          var stream = p.ops.join('\n');
          var cId = add('<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
          pageIds.push(add('<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 ' + PW + ' ' + PH + '] /Resources << /Font << /F1 ' + f1 + ' 0 R /F2 ' + f2 + ' 0 R >>' + xo + ' >> /Contents ' + cId + ' 0 R >>'));
        });
        objects[pagesId - 1] = '<< /Type /Pages /Kids [' + pageIds.map(function (i) { return i + ' 0 R'; }).join(' ') + '] /Count ' + pageIds.length + ' >>';
        var catalog = add('<< /Type /Catalog /Pages ' + pagesId + ' 0 R >>');
        var out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n', offsets = [];
        for (var i = 0; i < objects.length; i++) { offsets.push(out.length); out += (i + 1) + ' 0 obj\n' + objects[i] + '\nendobj\n'; }
        var xref = out.length;
        out += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
        offsets.forEach(function (o) { out += ('0000000000' + o).slice(-10) + ' 00000 n \n'; });
        out += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root ' + catalog + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
        var bytes = new Uint8Array(out.length);
        for (var b = 0; b < out.length; b++) bytes[b] = out.charCodeAt(b) & 0xff;
        return bytes;
      }
    };
    return api;
  }

  /* ------------------------------ dates ------------------------------ */
  function dateLong(iso) {
    if (!iso) return '—';
    var d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    if (isNaN(d.getTime())) return String(iso).slice(0, 10);
    try { return new Intl.DateTimeFormat(H.intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' }).format(d); }
    catch (e) { return String(iso).slice(0, 10); }
  }
  function dateShort(iso) {
    if (!iso) return '—';
    var d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    if (isNaN(d.getTime())) return String(iso).slice(0, 10);
    try { return new Intl.DateTimeFormat(H.intlLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d); }
    catch (e) { return String(iso).slice(0, 10); }
  }
  function dateTimeLong(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    try { return new Intl.DateTimeFormat(H.intlLocale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d); }
    catch (e) { return String(iso); }
  }

  /* ---------------------- code-barres Code 39 (décoratif / vérification) ---------------------- */
  var C39 = {
    '0': '000110100', '1': '100100001', '2': '001100001', '3': '101100000', '4': '000110001',
    '5': '100110000', '6': '001110000', '7': '000100101', '8': '100100100', '9': '001100100',
    'A': '100001001', 'B': '001001001', 'C': '101001000', 'D': '000011001', 'E': '100011000',
    'F': '001011000', 'G': '000001101', 'H': '100001100', 'I': '001001100', 'J': '000011100',
    'K': '100000011', 'L': '001000011', 'M': '101000010', 'N': '000010011', 'O': '100010010',
    'P': '001010010', 'Q': '000000111', 'R': '100000110', 'S': '001000110', 'T': '000010110',
    'U': '110000001', 'V': '011000001', 'W': '111000000', 'X': '010010001', 'Y': '110010000',
    'Z': '011010000', '-': '010000101', '.': '110000100', ' ': '011000100', '*': '010010100'
  };
  function drawBarcode(d, text, x, top, maxW, h, color) {
    var s = String(text || '').toUpperCase().replace(/[^0-9A-Z\-. ]/g, '');
    if (!s) return;
    s = '*' + s + '*';
    var seq = '', i;
    for (i = 0; i < s.length; i++) { var p = C39[s.charAt(i)]; if (p) seq += p + '0'; }
    if (!seq) return;
    var units = 0;
    for (i = 0; i < seq.length; i++) units += (seq.charAt(i) === '1' ? 2.6 : 1);
    var unit = maxW / units, cx = x;
    for (i = 0; i < seq.length; i++) {
      var w = unit * (seq.charAt(i) === '1' ? 2.6 : 1);
      if (i % 2 === 0) d.rect(cx, top, w, h, color);
      cx += w;
    }
  }

  /* ------------------------ récapitulatif d'adhésion ------------------------ */
  function recap(app, docs) {
    app = app || {}; docs = docs || [];
    var d = createDoc(), COL = d.COL;
    var y = 0, pageNo = 0, FOOT = 800;
    function T(k, vars) { var s = H.t(k, vars); return s === k ? (H.fallback && H.fallback[k]) || k : s; }
    function F(k) { return T('f.' + k); }
    function footer() {
      d.line(PM, FOOT - 8, PW - PM, FOOT - 8, COL.line, 0.6);
      d.text(T('pdfR.footer'), PM, FOOT + 6, 7.6, { color: COL.muted });
      d.text(T('pdfR.generatedOn', { date: dateTimeLong(new Date().toISOString()) }), PW / 2, FOOT + 6, 7.6, { color: COL.muted, align: 'center' });
      d.text(T('pdfR.page', { n: pageNo }), PW - PM, FOOT + 6, 7.6, { color: COL.muted, align: 'right' });
    }
    function start(first) {
      d.newPage(); pageNo += 1; footer();
      if (first) {
        d.rect(0, 0, PW, 92, COL.navy);
        d.rect(0, 92, PW, 4, COL.teal);
        d.text('FISA', PM, 44, 26, { bold: true, color: COL.white });
        d.text(T('pdfR.portal'), PM, 62, 9.6, { color: COL.apricot });
        d.text(T('pdfR.ref'), PW - PM, 30, 7.2, { bold: true, color: COL.apricot, align: 'right' });
        d.text(app.reference || '—', PW - PM, 46, 12.5, { bold: true, color: COL.white, align: 'right' });
        d.text(T('pdfR.deposited', { date: dateLong(app.created_at) }), PW - PM, 62, 8.8, { color: COL.apricot, align: 'right' });
        y = 126;
        d.text(T('pdfR.docTitle'), PM, y, 17, { bold: true, color: COL.ink }); y += 19;
        wrap(T('pdfR.intro'), 9.2, false, PW - 2 * PM).forEach(function (l) { d.text(l, PM, y, 9.2, { color: COL.muted }); y += 12.6; });
        y += 12;
      } else y = 56;
    }
    function ensure(space) { if (y + space > FOOT - 22) start(false); }
    function section(title) {
      ensure(46);
      d.rect(PM, y - 8, 3, 12, COL.teal);
      d.text(String(title).toUpperCase(), PM + 10, y, 9.4, { bold: true, color: COL.ink });
      y += 8; d.line(PM, y, PW - PM, y, COL.line, 0.6); y += 14;
    }
    function row(label, value) {
      var size = 9.6, val = (value === undefined || value === null || String(value).trim() === '') ? '—' : String(value);
      var lines = wrap(val, size, false, PW - 2 * PM - 150);
      ensure(Math.max(18, lines.length * 12 + 6));
      d.text(label, PM, y, 8.4, { bold: true, color: COL.muted });
      var ly = y;
      lines.forEach(function (l) { d.text(l, PM + 150, ly, size, { color: COL.ink }); ly += 12; });
      y = ly + 3.4;
      d.line(PM, y - 6.2, PW - PM, y - 6.2, '0.93 0.94 0.96', 0.45);
    }

    start(true);
    section(T('pdfR.sec.personal'));
    row(F('last_name'), app.last_name); row(F('first_name'), app.first_name);
    row(F('birth_date'), app.birth_date ? dateLong(app.birth_date) : '—');
    row(F('country'), app.country); row(F('phone'), app.phone); row(F('email'), app.email);

    y += 8;
    section(T('pdfR.sec.emergency'));
    row(F('travel_countries'), app.travel_countries || '—');
    row(F('emergency_name'), app.emergency_name || '—');
    row(F('emergency_phone'), app.emergency_phone || '—');

    y += 8;
    section(T('pdfR.sec.status'));
    ensure(50);
    d.rect(PM, y - 4, PW - 2 * PM, 46, COL.light);
    d.rect(PM, y - 4, 3, 46, COL.teal);
    d.text(T('pdfR.statusLabel'), PM + 14, y + 12, 7.2, { bold: true, color: COL.muted });
    d.text(T('status.' + (app.status || 'received')), PM + 14, y + 27, 11.4, { bold: true, color: COL.ink });
    d.text(T('pdfR.ref'), PW - PM - 160, y + 12, 7.2, { bold: true, color: COL.muted });
    d.text(app.reference || '—', PW - PM - 160, y + 27, 11.4, { bold: true, color: COL.ink });
    y += 56;

    if (app.member_no) {
      section(T('pdfR.memberLabel'));
      row(T('member.no'), app.member_no);
      row(T('member.issued'), app.member_issued_at ? dateLong(app.member_issued_at) : '—');
      row(T('member.valid'), (app.member_valid_from ? dateShort(app.member_valid_from) : '—') + ' – ' + (app.member_valid_until ? dateShort(app.member_valid_until) : '—'));
      row(T('member.code'), app.member_code || '—');
      y += 8;
    }

    var closing = wrap(T('pdfR.closing') + '\n' + T('pdfR.confid'), 8.6, false, PW - 2 * PM);
    ensure(closing.length * 11.8 + 4);
    closing.forEach(function (l) { if (l) d.text(l, PM, y, 8.6, { color: COL.muted }); y += 11.8; });

    return { blob: new Blob([d.build()], { type: 'application/pdf' }), filename: 'recapitulatif-' + (app.reference || 'fisa') + '.pdf' };
  }

  /* ------------------------------ carte de membre ------------------------------ */
  function photoToJpeg(blob) {
    return new Promise(function (resolve) {
      if (!blob || !window.FileReader || !document.createElement) { resolve(null); return; }
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var maxW = 600, scale = Math.min(1, maxW / (img.naturalWidth || maxW));
          var w = Math.max(1, Math.round((img.naturalWidth || 300) * scale));
          var h = Math.max(1, Math.round((img.naturalHeight || 400) * scale));
          var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          cv.getContext('2d').drawImage(img, 0, 0, w, h);
          var data = cv.toDataURL('image/jpeg', 0.86).split(',')[1];
          URL.revokeObjectURL(url);
          resolve({ bytes: b64Bytes(data), w: w, h: h });
        } catch (e) { resolve(null); }
      };
      img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) { } resolve(null); };
      img.src = url;
    });
  }
  function card(member, photoBlob) {
    member = member || {};
    /* accepte les deux conventions de champs (espace membre ou fiche admin) */
    var m = {
      first_name: member.first_name || '', last_name: member.last_name || '',
      reference: member.reference || '',
      member_no: member.member_no || member.memberNo || '',
      code: member.code || member.member_code || '',
      issued_at: member.issued_at || member.member_issued_at || '',
      valid_from: member.valid_from || member.member_valid_from || '',
      valid_until: member.valid_until || member.member_valid_until || ''
    };
    var validRange = dateShort(m.valid_from) + ' – ' + dateShort(m.valid_until);
    return photoToJpeg(photoBlob).then(function (img) {
      var d = createDoc(), COL = d.COL;
      function T(k, vars) { var s = H.t(k, vars); return s === k ? (H.fallback && H.fallback[k]) || k : s; }
      d.newPage();
      var cx = 40, ct = 240, cw = 515, ch = 326, bandH = 74;
      /* ombre discrète + carte blanche arrondie */
      d.rrect(cx + 3, ct + 4, cw, ch, 18, '0.85 0.89 0.93');
      d.rrect(cx, ct, cw, ch, 18, COL.white);
      /* léger motif de fond (bandes verticales très claires à droite) */
      d.rrect(cx + cw - 128, ct + bandH + 14, 116, ch - bandH - 28, 14, '0.965 0.98 0.985');
      /* bandeau supérieur bleu nuit (coins hauts arrondis) + liseré vert d'eau */
      d.rrect(cx, ct, cw, bandH, 18, COL.navy);
      d.rect(cx, ct + bandH - 16, cw, 16, COL.navy);
      d.rect(cx, ct + bandH, cw, 5, COL.teal);
      /* emblème (croix) + FISA + sous-titre */
      d.rect(cx + 26, ct + 15, 10, 42, COL.white);
      d.rect(cx + 10, ct + 31, 42, 10, COL.white);
      d.text('FISA', cx + 62, ct + 45, 26, { bold: true, color: COL.white });
      d.text('Fondo Internazionale di Solidarietà e Aiuto', cx + 64, ct + 59, 6.8, { color: COL.apricot });
      /* titre + badge « Membre actif » */
      d.text(T('card.title'), cx + cw - 22, ct + 28, 10.5, { bold: true, color: COL.apricot, align: 'right' });
      var act = T('card.active').toUpperCase();
      var aw = tw(act, 7.2, true) + 20;
      d.rrect(cx + cw - 22 - aw, ct + 40, aw, 17, 8.5, COL.teal);
      d.text(act, cx + cw - 22 - aw / 2, ct + 51.5, 7.2, { bold: true, color: COL.white, align: 'center' });

      /* photo (encadrée) */
      var px = cx + 22, pt = ct + 98, pw = 112, ph = 146;
      if (img) { d.addJpeg('Im1', img.bytes, img.w, img.h); d.image('Im1', px, pt, pw, ph); }
      else {
        d.rrect(px, pt, pw, ph, 10, '0.85 0.89 0.93');
        var ini = ((m.first_name || ' ').charAt(0) + (m.last_name || ' ').charAt(0)).toUpperCase().trim() || 'FISA';
        d.text(ini, px + pw / 2, pt + ph / 2 + 8, 26, { bold: true, color: COL.muted, align: 'center' });
      }
      d.line(px, pt, px + pw, pt, COL.line, 1); d.line(px, pt + ph, px + pw, pt + ph, COL.line, 1);
      d.line(px, pt, px, pt + ph, COL.line, 1); d.line(px + pw, pt, px + pw, pt + ph, COL.line, 1);
      /* code-barres sous la photo */
      drawBarcode(d, m.member_no + '-' + m.code, px, pt + ph + 11, pw, 24, COL.ink);
      d.text(m.code || '—', px + pw / 2, pt + ph + 48, 6.8, { color: COL.muted, align: 'center' });

      /* bloc titulaire + informations */
      var rx = cx + 152, c2 = rx + 186;
      d.text(T('card.holder').toUpperCase(), rx, ct + 108, 7.2, { bold: true, color: COL.teal });
      var fullName = ((m.first_name || '') + ' ' + (m.last_name || '')).trim() || '—';
      d.text(fullName, rx, ct + 127, 16.5, { bold: true, color: COL.ink });
      if (m.reference) d.text(m.reference, rx, ct + 141, 8, { color: COL.muted });
      d.line(rx, ct + 150, cx + cw - 24, ct + 150, COL.line, 0.8);
      /* ligne 1 : n° membre | référence de vérification */
      d.text(T('member.no'), rx, ct + 170, 8.2, { color: COL.muted });
      d.text(m.member_no || '—', rx, ct + 186, 13, { bold: true, color: COL.ink });
      d.text(T('member.code'), c2, ct + 170, 8.2, { color: COL.muted });
      d.text(m.code || '—', c2, ct + 186, 12.5, { bold: true, color: COL.ink });
      /* ligne 2 : date d'émission | validité */
      d.text(T('member.issued'), rx, ct + 212, 8.2, { color: COL.muted });
      d.text(dateShort(m.issued_at), rx, ct + 228, 11.5, { bold: true, color: COL.ink });
      d.text(T('member.valid'), c2, ct + 212, 8.2, { color: COL.muted });
      d.text(validRange, c2, ct + 228, 11.5, { bold: true, color: COL.ink });
      /* mention zone */
      d.text(T('card.footer'), rx, ct + 262, 7.8, { color: COL.muted });

      /* bandeau inférieur (coins bas arrondis) */
      d.rrect(cx, ct + ch - 28, cw, 28, 18, COL.navy);
      d.rect(cx, ct + ch - 28, cw, 10, COL.navy);
      d.text(T('card.footer'), cx + 22, ct + ch - 10, 8, { color: COL.apricot });
      d.text(validRange, cx + cw - 22, ct + ch - 10, 8, { bold: true, color: COL.white, align: 'right' });

      /* mentions sous la carte */
      d.text(T('card.note'), PW / 2, ct + ch + 36, 9, { color: COL.muted, align: 'center' });
      d.text('N° ' + (m.member_no || '—') + '  ·  ' + (m.code || '—'), PW / 2, ct + ch + 52, 8, { color: COL.muted, align: 'center' });

      return { blob: new Blob([d.build()], { type: 'application/pdf' }), filename: 'carte-membre-' + (m.member_no || 'fisa') + '.pdf' };
    });
  }

  H.FisaPdf = { recap: recap, card: card };
})();
