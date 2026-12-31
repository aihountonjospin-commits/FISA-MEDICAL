/* FISA — générateur PDF autonome (aucune bibliothèque externe) :
   - FisaPdf.recap(app, docs)  : récapitulatif de demande d'adhésion (A4, Helvetica, WinAnsi)
   - FisaPdf.card(member, blob, signatureBlob): carte de membre — page 1 aperçu A4 (logo FISA
     vectoriel, dégradé, photo recadrée, code-barres Code 39, QR de vérification, signature) +
     page 2 recto/verso au format réel carte bancaire (85,6 × 54 mm) avec traits de coupe.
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
  /* caractères hors WinAnsi : équivalent simple (roumain ă/ș/ț, polonais, nordiques…) */
  var ASCII_FALLBACK = {
    'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ø': 'o', 'Ø': 'O', 'ß': 'ss',
    'æ': 'ae', 'Æ': 'AE', 'þ': 'th', 'Þ': 'Th', 'ð': 'd', 'Ð': 'D', 'ħ': 'h', 'Ħ': 'H',
    'ı': 'i', 'İ': 'I', 'ŋ': 'n', 'Ŋ': 'N', 'ŧ': 't', 'Ŧ': 'T'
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
      if (ASCII_FALLBACK[ch]) { out += ASCII_FALLBACK[ch]; continue; }
      var base = ch.normalize ? ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : '';
      if (base && /^[\x20-\x7e]+$/.test(base)) { out += base; continue; }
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
      white: '1 1 1', apricot: '0.804 0.894 0.925', soft: '0.957 0.973 0.965',
      blue: '0.043 0.298 0.612', red: '0.835 0.098 0.169', sky: '0.118 0.471 0.761',
      ice: '0.820 0.900 0.965'
    };
    var api = {
      COL: COL, pages: pages,
      addJpeg: function (key, bytes, w, h) { images[key] = { bytes: bytes, w: w, h: h }; },
      newPage: function () { cur = { ops: [], xo: [] }; pages.push(cur); return pages.length; },
      y: function (top) { return (PH - top).toFixed(2); },
      rect: function (x, top, w, h, color) { cur.ops.push(color + ' rg ' + x.toFixed(2) + ' ' + api.y(top + h) + ' ' + w.toFixed(2) + ' ' + h.toFixed(2) + ' re f'); },
      /* rectangle aux coins arrondis (rayon r) */
      rrect: function (x, top, w, h, r, color) {
        cur.ops.push(color + ' rg ' + api.rrectPath(x, top, w, h, r) + ' f');
      },
      rrectPath: function (x, top, w, h, r) {
        var k = 0.5523 * r, x0 = x, x1 = x + w, yb = PH - (top + h), yt = PH - top;
        var n = function (v) { return v.toFixed(2); };
        var s = '';
        s += n(x0 + r) + ' ' + n(yb) + ' m ' + n(x1 - r) + ' ' + n(yb) + ' l ';
        s += n(x1 - r + k) + ' ' + n(yb) + ' ' + n(x1) + ' ' + n(yb + r - k) + ' ' + n(x1) + ' ' + n(yb + r) + ' c ';
        s += n(x1) + ' ' + n(yt - r) + ' l ';
        s += n(x1) + ' ' + n(yt - r + k) + ' ' + n(x1 - r + k) + ' ' + n(yt) + ' ' + n(x1 - r) + ' ' + n(yt) + ' c ';
        s += n(x0 + r) + ' ' + n(yt) + ' l ';
        s += n(x0 + r - k) + ' ' + n(yt) + ' ' + n(x0) + ' ' + n(yt - r + k) + ' ' + n(x0) + ' ' + n(yt - r) + ' c ';
        s += n(x0) + ' ' + n(yb + r) + ' l ';
        s += n(x0) + ' ' + n(yb + r - k) + ' ' + n(x0 + r - k) + ' ' + n(yb) + ' ' + n(x0 + r) + ' ' + n(yb) + ' c';
        return s;
      },
      /* rectangle arrondi rempli d'un dégradé vertical c1 (haut) → c2 (bas), couleurs [r,g,b] */
      rrectGrad: function (x, top, w, h, r, c1, c2) {
        var steps = 30, s = 'q ' + api.rrectPath(x, top, w, h, r) + ' W n ';
        for (var i = 0; i < steps; i++) {
          var t = steps === 1 ? 0 : i / (steps - 1);
          var col = (c1[0] + (c2[0] - c1[0]) * t).toFixed(3) + ' ' + (c1[1] + (c2[1] - c1[1]) * t).toFixed(3) + ' ' + (c1[2] + (c2[2] - c1[2]) * t).toFixed(3);
          var y0 = top + h * i / steps, y1 = top + h * (i + 1) / steps;
          s += col + ' rg ' + x.toFixed(2) + ' ' + api.y(y1) + ' ' + w.toFixed(2) + ' ' + (y1 - y0 + 0.2).toFixed(2) + ' re f ';
        }
        cur.ops.push(s + 'Q');
      },
      circle: function (cx, top, r, color) {
        var k = 0.5523 * r, yc = PH - top, n = function (v) { return v.toFixed(2); };
        var s = color + ' rg ' + n(cx + r) + ' ' + n(yc) + ' m ';
        s += n(cx + r) + ' ' + n(yc + k) + ' ' + n(cx + k) + ' ' + n(yc + r) + ' ' + n(cx) + ' ' + n(yc + r) + ' c ';
        s += n(cx - k) + ' ' + n(yc + r) + ' ' + n(cx - r) + ' ' + n(yc + k) + ' ' + n(cx - r) + ' ' + n(yc) + ' c ';
        s += n(cx - r) + ' ' + n(yc - k) + ' ' + n(cx - k) + ' ' + n(yc - r) + ' ' + n(cx) + ' ' + n(yc - r) + ' c ';
        s += n(cx + k) + ' ' + n(yc - r) + ' ' + n(cx + r) + ' ' + n(yc - k) + ' ' + n(cx + r) + ' ' + n(yc) + ' c f';
        cur.ops.push(s);
      },
      /* trace des opérations de dessin brutes puis applique remplissage et/ou contour */
      paint: function (ops, opts) {
        opts = opts || {};
        var s = 'q ';
        if (opts.fill) s += opts.fill + ' rg ';
        if (opts.stroke) s += opts.stroke + ' RG ' + (opts.width || 1).toFixed(2) + ' w ' + (opts.cap === 'round' ? '1 J 1 j ' : '');
        s += ops;
        if (opts.fill && opts.stroke) s += ' B';
        else if (opts.fill) s += ' f';
        else if (opts.stroke) s += ' S';
        cur.ops.push(s + ' Q');
      },
      line: function (x1, t1, x2, t2, color, width) { cur.ops.push(color + ' RG ' + (width || 0.6) + ' w ' + x1.toFixed(2) + ' ' + api.y(t1) + ' m ' + x2.toFixed(2) + ' ' + api.y(t2) + ' l S'); },
      text: function (str, x, top, size, opts) {
        opts = opts || {};
        var font = opts.font || (opts.bold ? 'F2' : 'F1');
        var bold = font === 'F2', color = opts.color || COL.ink, align = opts.align || 'left', px = x;
        if (align === 'right') px = x - tw(String(str), size, bold);
        else if (align === 'center') px = x - tw(String(str), size, bold) / 2;
        var sp = opts.spacing ? (' ' + opts.spacing.toFixed(2) + ' Tc') : ' 0 Tc';
        cur.ops.push('BT /' + font + ' ' + size.toFixed(2) + ' Tf' + sp + ' ' + color + ' rg 1 0 0 1 ' + px.toFixed(2) + ' ' + api.y(top) + ' Tm (' + esc(winAnsi(str)) + ') Tj ET');
      },
      textRot: function (str, x, top, size, angleDeg, opts) {
        opts = opts || {};
        var font = opts.font || (opts.bold ? 'F2' : 'F1'), color = opts.color || COL.ink;
        var a = angleDeg * Math.PI / 180, co = Math.cos(a), si = Math.sin(a);
        cur.ops.push('BT /' + font + ' ' + size.toFixed(2) + ' Tf 0 Tc ' + color + ' rg ' + co.toFixed(4) + ' ' + si.toFixed(4) + ' ' + (-si).toFixed(4) + ' ' + co.toFixed(4) + ' ' + x.toFixed(2) + ' ' + api.y(top) + ' Tm (' + esc(winAnsi(str)) + ') Tj ET');
      },
      image: function (key, x, top, w, h) {
        if (cur.xo.indexOf(key) === -1) cur.xo.push(key);
        cur.ops.push('q ' + w.toFixed(2) + ' 0 0 ' + h.toFixed(2) + ' ' + x.toFixed(2) + ' ' + api.y(top + h) + ' cm /' + key + ' Do Q');
      },
      build: function () {
        var objects = [], add = function (s) { objects.push(s); return objects.length; };
        var f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
        var f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
        var f3 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>');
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
          pageIds.push(add('<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 ' + PW + ' ' + PH + '] /Resources << /Font << /F1 ' + f1 + ' 0 R /F2 ' + f2 + ' 0 R /F3 ' + f3 + ' 0 R >>' + xo + ' >> /Contents ' + cId + ' 0 R >>'));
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
  var LOGO_BLUE = '0.043 0.298 0.612', LOGO_RED = '0.835 0.098 0.169', LOGO_SKY = '0.118 0.471 0.761';
  /* logo officiel FISA (assets/images/fisa-mark.svg) : deux figures formant un cœur + vague bleue */
  var EMBLEM_PATHS = [
    { d: 'M70 44 C49 19 12 25 8 52 C5 75 27 92 68 112 C50 92 41 75 45 60 C48 50 58 46 70 44 Z', fill: 'blue' },
    { d: 'M27 50 C21 62 29 78 54 93', stroke: 'white' },
    { d: 'M70 44 C91 19 128 25 132 52 C135 75 113 92 68 112 C90 92 100 75 96 60 C93 50 83 46 70 44 Z', fill: 'red' },
    { d: 'M113 50 C119 62 111 78 86 93', stroke: 'white' },
    { d: 'M10 120 C42 114 76 121 108 111 C121 107 128 113 132 111 C117 126 95 128 60 128 C38 128 22 125 10 120 Z', fill: 'sky' }
  ];
  function svgPathOps(dstr, x, top, k) {
    var re = /([MLCZ])([^MLCZ]*)/g, m, out = '', cx = 0, cy = 0, sx = 0, sy = 0, mm;
    function X(v) { return (x + v * k).toFixed(2); }
    function Y(v) { return (PH - (top + v * k)).toFixed(2); }
    while ((m = re.exec(dstr))) {
      var cmd = m[1], nums = (m[2].match(/-?\d+(?:\.\d+)?/g) || []).map(Number), i;
      if (cmd === 'M') {
        cx = nums[0]; cy = nums[1]; sx = cx; sy = cy; out += X(cx) + ' ' + Y(cy) + ' m ';
        for (i = 2; i + 1 < nums.length; i += 2) { cx = nums[i]; cy = nums[i + 1]; out += X(cx) + ' ' + Y(cy) + ' l '; }
      } else if (cmd === 'L') {
        for (i = 0; i + 1 < nums.length; i += 2) { cx = nums[i]; cy = nums[i + 1]; out += X(cx) + ' ' + Y(cy) + ' l '; }
      } else if (cmd === 'C') {
        for (i = 0; i + 5 < nums.length; i += 6) {
          out += X(nums[i]) + ' ' + Y(nums[i + 1]) + ' ' + X(nums[i + 2]) + ' ' + Y(nums[i + 3]) + ' ' + X(nums[i + 4]) + ' ' + Y(nums[i + 5]) + ' c ';
          cx = nums[i + 4]; cy = nums[i + 5];
        }
      } else if (cmd === 'Z') { out += 'h '; cx = sx; cy = sy; }
    }
    return out;
  }
  function drawEmblem(d, x, top, width, palette) {
    var pal = palette || { blue: LOGO_BLUE, red: LOGO_RED, sky: LOGO_SKY, white: '1 1 1' };
    var k = width / 140;
    d.circle(x + 42 * k, top + 20 * k, 11 * k, pal.blue);
    d.circle(x + 98 * k, top + 20 * k, 11 * k, pal.red);
    EMBLEM_PATHS.forEach(function (p) {
      var ops = svgPathOps(p.d, x, top, k);
      if (p.fill) d.paint(ops, { fill: pal[p.fill] });
      else d.paint(ops, { stroke: pal.white, width: 4.5 * k, cap: 'round' });
    });
  }
  function drawLogoMark(d, x, top, S, opts) {
    opts = opts || {};
    if (opts.bg !== false) d.rrect(x, top, S, S, S * 0.22, opts.bg || '1 1 1');
    var w = S * 0.82, h = w * 130 / 140;
    drawEmblem(d, x + (S - w) / 2, top + (S - h) / 2, w);
  }

  /* ---------------------------- ajustement de texte ---------------------------- */
  function fitSize(str, maxW, maxSize, minSize, bold) {
    var size = maxSize;
    while (size > minSize && tw(String(str), size, bold) > maxW) size -= 0.25;
    return Math.max(minSize, size);
  }
  function fitName(name, maxW, maxSize, minSize) {
    var s = String(name || '').trim() || '—';
    if (tw(s, maxSize, true) <= maxW) return { size: maxSize, lines: [s] };
    var words = s.split(/\s+/);
    if (words.length > 1) {
      var best = null;
      for (var i = 1; i < words.length; i++) {
        var a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
        var sz = Math.min(fitSize(a, maxW, maxSize, minSize, true), fitSize(b, maxW, maxSize, minSize, true));
        if (!best || sz > best.size) best = { size: sz, lines: [a, b] };
      }
      if (best && best.size >= minSize && tw(best.lines[0], best.size, true) <= maxW && tw(best.lines[1], best.size, true) <= maxW) return best;
    }
    return { size: fitSize(s, maxW, maxSize, minSize, true), lines: [s] };
  }

  /* ----------------------------- code QR (v4-L) -----------------------------
     Encode une URL ASCII courte (≤ 78 octets) : 33 × 33 modules, correction L. */
  var QR_EXP = null, QR_LOG = null;
  function qrTables() {
    if (QR_EXP) return;
    QR_EXP = new Array(256); QR_LOG = new Array(256);
    var x = 1, i;
    for (i = 0; i < 255; i++) { QR_EXP[i] = x; QR_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
    QR_EXP[255] = QR_EXP[0];
  }
  function gmul(a, b) { return (a === 0 || b === 0) ? 0 : QR_EXP[(QR_LOG[a] + QR_LOG[b]) % 255]; }
  function rsEcc(data, n) {
    var g = [1], i, j;
    for (i = 0; i < n; i++) {
      var ng = []; for (j = 0; j <= g.length; j++) ng.push(0);
      var root = QR_EXP[i];
      for (j = 0; j < g.length; j++) { ng[j] ^= g[j]; ng[j + 1] ^= gmul(g[j], root); }
      g = ng;
    }
    var res = []; for (i = 0; i < n; i++) res.push(0);
    data.forEach(function (b) {
      var factor = b ^ res[0];
      res.shift(); res.push(0);
      if (factor !== 0) for (var k = 0; k < n; k++) res[k] ^= gmul(g[k + 1], factor);
    });
    return res;
  }
  function qrEncode(text) {
    qrTables();
    var S = 33, DATA = 80, ECC = 20, CAP = DATA * 8, i, x, y;
    var bytes = [];
    for (i = 0; i < text.length; i++) { var c = text.charCodeAt(i); bytes.push(c < 128 ? c : 63); }
    var bits = [];
    function put(val, len) { for (var k = len - 1; k >= 0; k--) bits.push((val >>> k) & 1); }
    put(4, 4); put(bytes.length, 8);
    bytes.forEach(function (b) { put(b, 8); });
    for (i = 0; i < 4 && bits.length < CAP; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    var data = [];
    for (i = 0; i < bits.length; i += 8) { var v = 0; for (var k = 0; k < 8; k++) v = (v << 1) | bits[i + k]; data.push(v); }
    var pad = [0xEC, 0x11], pi = 0;
    while (data.length < DATA) data.push(pad[(pi++) & 1]);
    var codewords = data.concat(rsEcc(data, ECC));
    var mat = [], fn = [];
    for (y = 0; y < S; y++) { mat.push([]); fn.push([]); for (x = 0; x < S; x++) { mat[y].push(false); fn[y].push(false); } }
    function setf(px, py, val) { if (px < 0 || py < 0 || px >= S || py >= S) return; mat[py][px] = !!val; fn[py][px] = true; }
    for (i = 0; i < S; i++) { setf(6, i, i % 2 === 0); setf(i, 6, i % 2 === 0); }
    function finder(cx0, cy0) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var dist = Math.max(Math.abs(dx), Math.abs(dy));
        setf(cx0 + dx, cy0 + dy, dist !== 2 && dist !== 4);
      }
    }
    finder(3, 3); finder(S - 4, 3); finder(3, S - 4);
    for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) setf(26 + dx, 26 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    /* bits de format : niveau L (01), masque 0 */
    var dataF = (1 << 3) | 0, rem = dataF;
    for (i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    var fb = ((dataF << 10) | rem) ^ 0x5412;
    function bit(k) { return ((fb >>> k) & 1) !== 0; }
    for (i = 0; i <= 5; i++) setf(8, i, bit(i));
    setf(8, 7, bit(6)); setf(8, 8, bit(7)); setf(7, 8, bit(8));
    for (i = 9; i < 15; i++) setf(14 - i, 8, bit(i));
    for (i = 0; i < 8; i++) setf(S - 1 - i, 8, bit(i));
    for (i = 8; i < 15; i++) setf(8, S - 15 + i, bit(i));
    setf(8, S - 8, true);
    /* données en zigzag */
    var idx = 0, total = codewords.length * 8;
    for (var right = S - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < S; vert++) {
        for (var j = 0; j < 2; j++) {
          var px2 = right - j, upward = ((right + 1) & 2) === 0, py2 = upward ? S - 1 - vert : vert;
          if (!fn[py2][px2] && idx < total) {
            mat[py2][px2] = ((codewords[idx >>> 3] >>> (7 - (idx & 7))) & 1) !== 0;
            idx++;
          }
        }
      }
    }
    /* masque 0 : (x + y) % 2 == 0 */
    for (y = 0; y < S; y++) for (x = 0; x < S; x++) if (!fn[y][x] && ((x + y) & 1) === 0) mat[y][x] = !mat[y][x];
    return mat;
  }
  function drawQr(d, text, x, top, size, color) {
    var mat = qrEncode(text), N = 33, QZ = 4, total = N + QZ * 2, m = size / total;
    var o = x + QZ * m, ot = top + QZ * m;
    d.rrect(x, top, size, size, size * 0.06, '1 1 1');
    for (var r = 0; r < N; r++) {
      var c = 0;
      while (c < N) {
        if (!mat[r][c]) { c++; continue; }
        var c0 = c; while (c < N && mat[r][c]) c++;
        d.rect(o + c0 * m, ot + r * m, (c - c0) * m + 0.02, m + 0.02, color);
      }
    }
  }

  /* ------------------------------ photo (recadrée) ------------------------------ */
  function photoToJpeg(blob, aspect) {
    aspect = aspect || 0.7576;
    return new Promise(function (resolve) {
      if (!blob || !window.FileReader || !document.createElement) { resolve(null); return; }
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var sw = img.naturalWidth || 300, sh = img.naturalHeight || 400;
          var sx = 0, sy = 0, cw = sw, ch = sh;
          if (sw / sh > aspect) { cw = sh * aspect; sx = (sw - cw) / 2; }
          else if (sw / sh < aspect) { ch = sw / aspect; sy = (sh - ch) * 0.35; }
          var w = 420, h = Math.max(1, Math.round(w / aspect));
          var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          cv.getContext('2d').drawImage(img, sx, sy, cw, ch, 0, 0, w, h);
          var data = cv.toDataURL('image/jpeg', 0.86).split(',')[1];
          URL.revokeObjectURL(url);
          resolve({ bytes: b64Bytes(data), w: w, h: h });
        } catch (e) { resolve(null); }
      };
      img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) { } resolve(null); };
      img.src = url;
    });
  }

  /* ------------------------------ signature manuscrite ------------------------------ */
  /* convertit la signature (PNG/JPG, fond clair ou transparent) en JPEG noir sur blanc recadré sur l'encre */
  function signatureToJpeg(blob) {
    return new Promise(function (resolve) {
      if (!blob || !document.createElement) { resolve(null); return; }
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var sw = img.naturalWidth || 300, sh = img.naturalHeight || 100;
          var w0 = Math.min(sw, 900), k0 = w0 / sw, h0 = Math.max(1, Math.round(sh * k0));
          var cv = document.createElement('canvas'); cv.width = w0; cv.height = h0;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w0, h0);
          ctx.drawImage(img, 0, 0, w0, h0);
          var im = ctx.getImageData(0, 0, w0, h0), px = im.data;
          var minX = w0, minY = h0, maxX = -1, maxY = -1;
          for (var y = 0; y < h0; y++) {
            for (var x = 0; x < w0; x++) {
              var i = (y * w0 + x) * 4;
              var lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
              var dark = lum < 150;
              var v = dark ? 0 : 255;
              px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 255;
              if (dark) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
            }
          }
          if (maxX < minX) { resolve(null); return; }
          var pad = Math.max(4, Math.round(h0 * 0.06));
          minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
          maxX = Math.min(w0 - 1, maxX + pad); maxY = Math.min(h0 - 1, maxY + pad);
          var cw = maxX - minX + 1, ch = maxY - minY + 1;
          ctx.putImageData(im, 0, 0);
          var out = document.createElement('canvas'), k = Math.min(1, 640 / cw);
          out.width = Math.max(1, Math.round(cw * k)); out.height = Math.max(1, Math.round(ch * k));
          var o2 = out.getContext('2d');
          o2.fillStyle = '#fff'; o2.fillRect(0, 0, out.width, out.height);
          o2.drawImage(cv, minX, minY, cw, ch, 0, 0, out.width, out.height);
          var data = out.toDataURL('image/jpeg', 0.92).split(',')[1];
          URL.revokeObjectURL(url);
          resolve({ bytes: b64Bytes(data), w: out.width, h: out.height });
        } catch (e) { resolve(null); }
      };
      img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) { } resolve(null); };
      img.src = url;
    });
  }
  function drawImageFit(d, key, x, top, w, h, img) {
    if (!img || !img.w || !img.h) return;
    var k = Math.min(w / img.w, h / img.h), dw = img.w * k, dh = img.h * k;
    d.image(key, x + (w - dw) / 2, top + (h - dh) / 2, dw, dh);
  }

  /* ======================= carte au format réel (recto / verso) ======================= */
  var CARD_W = 242.65, CARD_H = 153.07; /* 85,6 × 54 mm */
  var GRAD_TOP = [0.043, 0.298, 0.612], GRAD_BOT = [0.086, 0.392, 0.722];
  function drawRealRecto(d, x, top, m, img, fullName, validRange, T, sig) {
    var COL = d.COL, W = CARD_W, H = CARD_H, R = 8, bandH = 34;
    d.rrect(x, top, W, H, R, COL.white);
    d.rrectGrad(x, top, W, bandH, R, GRAD_TOP, GRAD_BOT);
    d.rect(x, top + bandH - 12, W, 12, GRAD_BOT.join(' '));
    d.rect(x, top + bandH, W, 1.8, COL.teal);
    drawLogoMark(d, x + 6, top + 6, 22);
    d.text('FISA', x + 32, top + 14.5, 9.4, { bold: true, color: COL.white, spacing: 0.6 });
    d.text('Fondo Internazionale di Solidarietà e Aiuto', x + 32.4, top + 21, 2.8, { color: COL.apricot });
    d.text(T('card.title'), x + W - 6, top + 13.5, 4.5, { bold: true, color: COL.apricot, align: 'right', spacing: 0.3 });
    var act = T('card.active').toUpperCase();
    var aw = tw(act, 3.4, true) + 8;
    d.rrect(x + W - 6 - aw, top + 17.5, aw, 7.6, 3.8, COL.teal);
    d.text(act, x + W - 6 - aw / 2, top + 22.7, 3.4, { bold: true, color: COL.white, align: 'center' });

    /* photo + code-barres */
    var px = x + 7, pt = top + 42, pw = 40, ph = 52.8;
    if (img) d.image('Im1', px, pt, pw, ph);
    else {
      d.rrect(px, pt, pw, ph, 3, '0.870 0.900 0.930');
      var ini = ((m.first_name || ' ').charAt(0) + (m.last_name || ' ').charAt(0)).toUpperCase().trim() || 'FISA';
      d.text(ini, px + pw / 2, pt + ph / 2 + 3, 9, { bold: true, color: COL.muted, align: 'center' });
    }
    d.line(px, pt, px + pw, pt, COL.line, 0.5); d.line(px, pt + ph, px + pw, pt + ph, COL.line, 0.5);
    d.line(px, pt, px, pt + ph, COL.line, 0.5); d.line(px + pw, pt, px + pw, pt + ph, COL.line, 0.5);
    drawBarcode(d, m.member_no + '-' + m.code, px, pt + ph + 4, pw, 8.5, COL.ink);
    d.text(m.code || '—', px + pw / 2, pt + ph + 17.5, 3.2, { color: COL.muted, align: 'center' });

    /* bloc titulaire */
    var rx = x + 53, right = x + W - 6, maxW = right - rx;
    d.text(T('card.holder').toUpperCase(), rx, top + 43, 3.4, { bold: true, color: COL.teal, spacing: 0.3 });
    var nm = fitName(fullName, maxW, 8.6, 5);
    var ny = top + 51;
    nm.lines.forEach(function (ln, i) { d.text(ln, rx, ny + i * (nm.size + 1.6), nm.size, { bold: true, color: COL.ink }); });
    var subY = ny + (nm.lines.length - 1) * (nm.size + 1.6) + 5.5;
    var metaBits = [];
    if (m.birth_date) metaBits.push(T('card.birth') + ' ' + dateShort(m.birth_date));
    if (m.country) metaBits.push(T('card.country') + ' ' + m.country);
    var meta = metaBits.join('  ·  ');
    if (meta) d.text(meta, rx, subY, fitSize(meta, maxW, 3.7, 2.5, false), { color: COL.muted });
    var divY = subY + 4.5;
    d.line(rx, divY, right, divY, COL.line, 0.5);
    var r1l = divY + 8, r1v = r1l + 6.2, r2l = r1v + 8, r2v = r2l + 6.2;
    var c1 = rx, c2 = rx + 64, c3 = rx + 121;
    function f(lbl, val, fx, lY, vY, size) {
      d.text(lbl, fx, lY, 3.2, { color: COL.muted });
      d.text(val, fx, vY, size, { bold: true, color: COL.ink });
    }
    f(T('member.no'), m.member_no || '—', c1, r1l, r1v, 6.2);
    f(T('member.code'), m.code || '—', c2, r1l, r1v, 5.8);
    f(T('card.ref'), m.reference || '—', c3, r1l, r1v, 5.2);
    f(T('member.issued'), dateShort(m.issued_at), c1, r2l, r2v, 5.4);
    f(T('member.valid'), validRange, c2, r2l, r2v, 5.4);
    /* mention légale */
    var legalLines = wrap(T('card.legal'), 3.1, false, maxW);
    legalLines.forEach(function (ln, i) { d.text(ln, rx, r2v + 7 + i * 3.9, 3.1, { color: COL.muted }); });
    /* signature du titulaire */
    var sigLabelY = r2v + 7 + legalLines.length * 3.9 + 3;
    var sigLineY = top + 135, sigW = 92;
    d.text(T('card.sign').toUpperCase(), rx, sigLabelY, 3.2, { bold: true, color: COL.teal, spacing: 0.3 });
    if (sig) drawImageFit(d, 'Im2', rx, sigLabelY + 1.2, sigW, Math.max(10, sigLineY - 3 - (sigLabelY + 1.2)), sig);
    else d.text(fullName, rx + 3, sigLineY - 3.4, 5, { font: 'F3', color: COL.muted });
    d.line(rx, sigLineY, rx + sigW, sigLineY, COL.muted, 0.5);

    /* bandeau inférieur */
    d.rrect(x, top + H - 13, W, 13, R, COL.navy);
    d.rect(x, top + H - 13, W, 7, COL.navy);
    d.text(T('card.footer'), x + 7, top + H - 4.6, 3.4, { color: COL.apricot });
    d.text(validRange, x + W - 7, top + H - 4.6, 3.4, { bold: true, color: COL.white, align: 'right' });
  }
  function drawRealVerso(d, x, top, m, fullName, validRange, T, verifyUrl) {
    var COL = d.COL, W = CARD_W, H = CARD_H, R = 8;
    d.rrect(x, top, W, H, R, COL.white);
    d.rrectGrad(x, top, W, 20, R, GRAD_TOP, GRAD_BOT);
    d.rect(x, top + 8, W, 12, GRAD_BOT.join(' '));
    d.rect(x, top + 20, W, 1.4, COL.teal);
    drawLogoMark(d, x + 5, top + 3.5, 13);
    d.text('FISA', x + 21, top + 12, 6.4, { bold: true, color: COL.white, spacing: 0.5 });
    d.text(T('card.back.title'), x + W - 6, top + 12, 4.4, { bold: true, color: COL.apricot, align: 'right', spacing: 0.4 });

    var lx = x + 7, lw = 150;
    function block(title, y, items) {
      d.text(title.toUpperCase(), lx, y, 3.4, { bold: true, color: COL.teal, spacing: 0.3 });
      var yy = y + 5.6;
      items.forEach(function (it) {
        if (!it || !it.t) return;
        var s = fitSize(String(it.t), lw, it.size, 2.4, !!it.bold);
        d.text(String(it.t), lx, yy, s, { color: it.color || COL.ink, bold: !!it.bold });
        yy += Math.max(s * 1.22, 4.3);
      });
      return yy + 2.6;
    }
    var y = top + 30;
    y = block(T('card.back.emergency'), y, [
      { t: m.emergency_name || '—', size: 4.8, bold: true },
      { t: m.emergency_phone || '—', size: 4.4 }
    ]);
    y = block(T('card.back.holderContact'), y, [
      { t: m.phone || '—', size: 4.0 },
      { t: m.email || '—', size: 3.8 }
    ]);
    y = block(T('card.back.assistance'), y, [
      { t: 'contact@fisa-assistance.eu', size: 4.0 },
      { t: 'fisa-medical.vercel.app', size: 4.0 }
    ]);
    block(T('card.back.conditions'), y, [
      { t: '• ' + T('card.back.cond1'), size: 3.1, color: COL.muted },
      { t: '• ' + T('card.back.cond2'), size: 3.1, color: COL.muted },
      { t: '• ' + T('card.back.cond3'), size: 3.1, color: COL.muted }
    ]);

    /* QR de vérification */
    var qs = 42, qx = x + W - 7 - qs, qt = top + 30;
    drawQr(d, verifyUrl, qx, qt, qs, COL.ink);
    d.text(T('card.scan'), qx + qs / 2, qt + qs + 5.2, 3.2, { color: COL.muted, align: 'center' });
    d.text(T('card.back.verify'), qx + qs / 2, qt + qs + 11, 3.4, { bold: true, color: COL.teal, align: 'center', spacing: 0.3 });
    d.text(m.member_no || '—', qx + qs / 2, qt + qs + 17.6, 4.6, { bold: true, color: COL.ink, align: 'center' });
    d.text(m.code || '—', qx + qs / 2, qt + qs + 23.4, 4.2, { color: COL.ink, align: 'center' });

    /* bandeau inférieur */
    d.rrect(x, top + H - 11, W, 11, R, COL.navy);
    d.rect(x, top + H - 11, W, 6, COL.navy);
    d.text('FISA · fisa-medical.vercel.app', x + 7, top + H - 3.8, 3.2, { color: COL.apricot });
    d.text(validRange, x + W - 7, top + H - 3.8, 3.4, { bold: true, color: COL.white, align: 'right' });
  }
  function cropMarks(d, x, top, w, h, len, col) {
    [[x, top], [x + w, top], [x, top + h], [x + w, top + h]].forEach(function (p) {
      var px = p[0], py = p[1];
      d.line(px - len, py, px - 1, py, col, 0.4); d.line(px + 1, py, px + len, py, col, 0.4);
      d.line(px, py - len, px, py - 1, col, 0.4); d.line(px, py + 1, px, py + len, col, 0.4);
    });
  }

  function card(member, photoBlob, signatureBlob) {
    member = member || {};
    function T(k, vars) { var s = H.t(k, vars); return s === k ? (H.fallback && H.fallback[k]) || k : s; }
    /* accepte les deux conventions de champs (espace membre ou fiche admin) */
    var m = {
      first_name: member.first_name || '', last_name: member.last_name || '',
      birth_date: member.birth_date || '', country: member.country || '',
      phone: member.phone || member.telephone || '', email: member.email || '',
      emergency_name: member.emergency_name || '', emergency_phone: member.emergency_phone || '',
      reference: member.reference || '',
      member_no: member.member_no || member.memberNo || '',
      code: member.code || member.member_code || '',
      issued_at: member.issued_at || member.member_issued_at || '',
      valid_from: member.valid_from || member.member_valid_from || '',
      valid_until: member.valid_until || member.member_valid_until || ''
    };
    var validRange = dateShort(m.valid_from) + ' – ' + dateShort(m.valid_until);
    var fullName = ((m.first_name || '') + ' ' + (m.last_name || '')).trim() || '—';
    var verifyUrl = 'https://fisa-medical.vercel.app/#/suivi?ref=' + encodeURIComponent(m.reference || '');
    var metaBits = [];
    if (m.birth_date) metaBits.push(T('card.birth') + ' ' + dateShort(m.birth_date));
    if (m.country) metaBits.push(T('card.country') + ' ' + m.country);
    return Promise.all([photoToJpeg(photoBlob, 100 / 132), signatureToJpeg(signatureBlob)]).then(function (parts) {
      var img = parts[0], sig = parts[1];
      var d = createDoc(), COL = d.COL;
      if (img) d.addJpeg('Im1', img.bytes, img.w, img.h);
      if (sig) d.addJpeg('Im2', sig.bytes, sig.w, sig.h);

      /* ============================ page 1 : aperçu A4 ============================ */
      d.newPage();
      var cx = 40, ct = 232, cw = 515, ch = 326, bandH = 82, R = 16;
      d.rrect(cx + 3, ct + 4, cw, ch, R, '0.855 0.890 0.935');
      d.rrect(cx, ct, cw, ch, R, COL.white);
      /* filigrane institutionnel très clair */
      drawEmblem(d, cx + cw - 250, ct + 142, 235, { blue: '0.945 0.959 0.978', red: '0.982 0.950 0.953', sky: '0.950 0.966 0.981', white: '1 1 1' });
      d.textRot('FISA', cx + 176, ct + 300, 30, 34, { bold: true, color: '0.955 0.968 0.982' });
      /* bandeau supérieur dégradé + liseré vert d'eau */
      d.rrectGrad(cx, ct, cw, bandH, R, GRAD_TOP, GRAD_BOT);
      d.rect(cx, ct + bandH - 16, cw, 16, GRAD_BOT.join(' '));
      d.rect(cx, ct + bandH, cw, 3.5, COL.teal);
      /* logo officiel FISA + wordmark + devise */
      drawLogoMark(d, cx + 18, ct + 13, 54);
      d.text('FISA', cx + 82, ct + 36, 23, { bold: true, color: COL.white, spacing: 1.2 });
      d.text('Fondo Internazionale di Solidarietà e Aiuto', cx + 83, ct + 49, 6.2, { color: COL.apricot });
      d.text('La solidarietà che apre nuove prospettive.', cx + 83, ct + 61, 6.4, { font: 'F3', color: COL.ice });
      /* titre + badge « Membre actif » */
      d.text(T('card.title'), cx + cw - 18, ct + 27, 10.5, { bold: true, color: COL.apricot, align: 'right', spacing: 0.4 });
      var act = T('card.active').toUpperCase();
      var aw = tw(act, 7.2, true) + 20;
      d.rrect(cx + cw - 18 - aw, ct + 39, aw, 17, 8.5, COL.teal);
      d.text(act, cx + cw - 18 - aw / 2, ct + 50.5, 7.2, { bold: true, color: COL.white, align: 'center' });

      /* photo recadrée (proportion conservée) + code-barres */
      var px = cx + 20, pt = ct + 102, pw = 100, ph = 132;
      d.rect(px + 2.5, pt + 3, pw, ph, '0.880 0.910 0.940');
      if (img) { d.image('Im1', px, pt, pw, ph); }
      else {
        d.rrect(px, pt, pw, ph, 6, '0.870 0.900 0.930');
        var ini = ((m.first_name || ' ').charAt(0) + (m.last_name || ' ').charAt(0)).toUpperCase().trim() || 'FISA';
        d.text(ini, px + pw / 2, pt + ph / 2 + 8, 26, { bold: true, color: COL.muted, align: 'center' });
      }
      d.line(px, pt, px + pw, pt, COL.line, 0.8); d.line(px, pt + ph, px + pw, pt + ph, COL.line, 0.8);
      d.line(px, pt, px, pt + ph, COL.line, 0.8); d.line(px + pw, pt, px + pw, pt + ph, COL.line, 0.8);
      drawBarcode(d, m.member_no + '-' + m.code, px, pt + ph + 10, pw, 21, COL.ink);
      d.text(m.code || '—', px + pw / 2, pt + ph + 42, 6.6, { color: COL.muted, align: 'center' });

      /* bloc titulaire */
      var rx = cx + 140, right = cx + cw - 18, maxW = right - rx;
      d.text(T('card.holder').toUpperCase(), rx, ct + 102, 7.2, { bold: true, color: COL.teal, spacing: 0.6 });
      var nm = fitName(fullName, maxW, 15.5, 9.5);
      var ny = ct + 119;
      nm.lines.forEach(function (ln, i) { d.text(ln, rx, ny + i * (nm.size + 3), nm.size, { bold: true, color: COL.ink }); });
      var subY = ny + (nm.lines.length - 1) * (nm.size + 3) + 14;
      if (metaBits.length) d.text(metaBits.join('   ·   '), rx, subY, 8, { color: COL.muted });
      var divY = subY + 9;
      d.line(rx, divY, right, divY, COL.line, 0.8);

      /* grille d'informations */
      var r1l = divY + 17, r1v = r1l + 15, r2l = r1v + 19, r2v = r2l + 15;
      var c1 = rx, c2 = rx + 118, c3 = rx + 232;
      function field(lbl, val, fx, lY, vY, size) {
        d.text(lbl, fx, lY, 7.9, { color: COL.muted });
        d.text(val, fx, vY, size, { bold: true, color: COL.ink });
      }
      field(T('member.no'), m.member_no || '—', c1, r1l, r1v, 12.5);
      field(T('member.code'), m.code || '—', c2, r1l, r1v, 12);
      field(T('card.ref'), m.reference || '—', c3, r1l, r1v, 11);
      field(T('member.issued'), dateShort(m.issued_at), c1, r2l, r2v, 11);
      field(T('member.valid'), validRange, c2, r2l, r2v, 11);

      /* QR de vérification + mention légale */
      var qs = 42, qx = right - qs, qt = ct + ch - 30 - qs - 6;
      d.text(T('card.scan'), right, qt - 5, 6.2, { color: COL.muted, align: 'right' });
      drawQr(d, verifyUrl, qx, qt, qs, COL.ink);
      var a4Legal = wrap(T('card.legal'), 7.2, false, maxW - qs - 14);
      a4Legal.forEach(function (ln, i) { d.text(ln, rx, r2v + 20 + i * 10, 7.2, { color: COL.muted }); });
      /* signature du titulaire */
      var sgLabelY = r2v + 20 + a4Legal.length * 10 + 5;
      var sgLineY = Math.min(ct + ch - 34, sgLabelY + 38);
      var sgW = 172;
      d.text(T('card.sign').toUpperCase(), rx, sgLabelY, 7.2, { bold: true, color: COL.teal, spacing: 0.6 });
      var sgTop = sgLabelY + 4, sgH = Math.max(12, sgLineY - 5 - sgTop);
      if (sig) drawImageFit(d, 'Im2', rx, sgTop, sgW, sgH, sig);
      else d.text(fullName, rx + 6, sgLineY - 7, 12, { font: 'F3', color: COL.muted });
      d.line(rx, sgLineY, rx + sgW, sgLineY, COL.muted, 0.6);

      /* bandeau inférieur */
      d.rrect(cx, ct + ch - 28, cw, 28, R, COL.navy);
      d.rect(cx, ct + ch - 28, cw, 14, COL.navy);
      d.text(T('card.footer'), cx + 20, ct + ch - 10, 8, { color: COL.apricot });
      d.text(validRange, cx + cw - 20, ct + ch - 10, 8, { bold: true, color: COL.white, align: 'right' });

      /* mentions sous la carte */
      d.text(T('card.note'), PW / 2, ct + ch + 26, 8.6, { color: COL.muted, align: 'center' });
      d.text('N° ' + (m.member_no || '—') + '  ·  ' + (m.code || '—'), PW / 2, ct + ch + 40, 7.8, { color: COL.muted, align: 'center' });

      /* ==================== page 2 : format réel (85,6 × 54 mm) ==================== */
      d.newPage();
      var X = (PW - CARD_W) / 2, rTop = 96, vTop = 302;
      d.text(T('card.print'), PW / 2, 56, 8.6, { color: COL.ink, align: 'center' });
      d.text('FISA · ' + (m.member_no || '—') + ' · ' + fullName, PW / 2, 70, 7.6, { color: COL.muted, align: 'center' });
      d.text(T('card.recto'), X, rTop - 8, 7.4, { bold: true, color: COL.muted, spacing: 0.8 });
      d.text(T('card.verso'), X, vTop - 8, 7.4, { bold: true, color: COL.muted, spacing: 0.8 });
      drawRealRecto(d, X, rTop, m, img, fullName, validRange, T, sig);
      drawRealVerso(d, X, vTop, m, fullName, validRange, T, verifyUrl);
      cropMarks(d, X, rTop, CARD_W, CARD_H, 8, COL.muted);
      cropMarks(d, X, vTop, CARD_W, CARD_H, 8, COL.muted);

      return { blob: new Blob([d.build()], { type: 'application/pdf' }), filename: 'carte-membre-' + (m.member_no || 'fisa') + '.pdf' };
    });
  }

  H.FisaPdf = { recap: recap, card: card, _qr: qrEncode };
})();
