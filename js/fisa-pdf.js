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
        /* logo officiel FISA (emblème dans une tuile blanche) */
        drawLogoMark(d, PM, 18, 56);
        d.text('FISA', PM + 70, 46, 25, { bold: true, color: COL.white });
        d.text(T('pdfR.portal'), PM + 72, 63, 9.6, { color: COL.apricot });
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
      var vx = PM + 160, vmaxW = PW - PM - vx;
      var labLines = wrap(String(label == null ? '' : label), 8.2, true, 148);
      var lines = wrap(val, size, false, vmaxW);
      var count = Math.max(labLines.length, lines.length);
      ensure(Math.max(18, count * 12 + 6));
      labLines.forEach(function (l, i) { d.text(l, PM, y + i * 11.4, 8.2, { bold: true, color: COL.muted }); });
      lines.forEach(function (l, i) { d.text(l, vx, y + i * 12, size, { color: COL.ink }); });
      y += Math.max(labLines.length * 11.4, lines.length * 12) + 3.4;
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
  var GRAD_TOP = [0.020, 0.106, 0.243], GRAD_BOT = [0.055, 0.247, 0.478];
  var GOLD = '0.784 0.643 0.361', GOLD_D = '0.545 0.427 0.220', GOLD_L = '0.890 0.812 0.627',
      IVORY = '0.984 0.976 0.957', NAVY_D = '0.020 0.098 0.227', LINE_G = '0.925 0.892 0.800';
  function dateDot(iso) {
    if (!iso) return '—';
    var s = String(iso).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var p = s.split('-'); return p[2] + '.' + p[1] + '.' + p[0];
  }
  function ellipsePath(cx, top, rx, ry, rotDeg) {
    var a = (rotDeg || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), k = 0.5523, cy = PH - top;
    function pt(lx, ly) { return (cx + lx * ca - ly * sa).toFixed(2) + ' ' + (cy + lx * sa + ly * ca).toFixed(2); }
    var s = pt(rx, 0) + ' m ';
    s += pt(rx, ry * k) + ' ' + pt(rx * k, ry) + ' ' + pt(0, ry) + ' c ';
    s += pt(-rx * k, ry) + ' ' + pt(-rx, ry * k) + ' ' + pt(-rx, 0) + ' c ';
    s += pt(-rx, -ry * k) + ' ' + pt(-rx * k, -ry) + ' ' + pt(0, -ry) + ' c ';
    s += pt(rx * k, -ry) + ' ' + pt(rx, -ry * k) + ' ' + pt(rx, 0) + ' c';
    return s;
  }
  function guilloche(d, cx, top, R, color, width) {
    for (var i = 0; i < 12; i++) d.paint(ellipsePath(cx, top, R, R * 0.36, i * 180 / 12), { stroke: color, width: width });
    d.paint(ellipsePath(cx, top, R, R, 0), { stroke: color, width: width });
    d.paint(ellipsePath(cx, top, R * 0.62, R * 0.62, 0), { stroke: color, width: width });
  }
  function microtext(d, text, x, top, maxW, size, color) {
    var unit = String(text || ''), w = tw(unit, size, true);
    if (!(w > 0)) return;
    var reps = Math.floor(maxW / w), s = '';
    if (reps < 1) reps = 1;
    for (var i = 0; i < reps; i++) s += unit;
    d.text(s, x + (maxW - reps * w) / 2, top, size, { bold: true, color: color, spacing: 0.3 });
  }
  function rrectFrame(d, x, top, w, h, r, color, width) { d.paint(d.rrectPath(x, top, w, h, r), { stroke: color, width: width || 0.6 }); }
  function cornerOrnaments(d, x, top, w, h, len, color, width) {
    var ins = 10;
    [[x + ins, top + ins, 1, 1], [x + w - ins, top + ins, -1, 1], [x + ins, top + h - ins, 1, -1], [x + w - ins, top + h - ins, -1, -1]].forEach(function (c) {
      d.line(c[0], c[1], c[0] + c[2] * len, c[1], color, width);
      d.line(c[0], c[1], c[0], c[1] + c[3] * len, color, width);
    });
  }
  function drawRealRecto(d, x, top, m, img, fullName, validRange, T, sig) {
    var COL = d.COL, W = CARD_W, H = CARD_H, R = 9, headH = 43;
    /* fond ivoire, guillochage, filigrane, cadre or */
    d.rrect(x, top, W, H, R, IVORY);
    guilloche(d, x + W - 32, top + 108, 34, LINE_G, 0.3);
    drawEmblem(d, x + W - 96, top + 86, 62, { blue: '0.945 0.921 0.852', red: '0.966 0.932 0.868', sky: '0.951 0.930 0.868', white: IVORY });
    rrectFrame(d, x + 3.5, top + 3.5, W - 7, H - 7, R - 3, '0.930 0.900 0.815', 0.4);
    /* bandeau bleu nuit dégradé + liseré or métallique */
    d.rrectGrad(x, top, W, headH, R, GRAD_TOP, GRAD_BOT);
    d.rect(x, top + headH - 12, W, 12, GRAD_BOT.join(' '));
    guilloche(d, x + W - 22, top + 21, 21, '0.11 0.25 0.45', 0.3);
    d.rect(x, top + headH, W, 2.2, GOLD);
    d.rect(x, top + headH + 2.2, W, 0.6, GOLD_L);
    /* logo officiel FISA + wordmark */
    drawLogoMark(d, x + 7, top + 8.5, 26);
    rrectFrame(d, x + 7, top + 8.5, 26, 26, 26 * 0.22, GOLD, 0.5);
    d.text('FISA', x + 39, top + 18, 11.2, { bold: true, color: COL.white, spacing: 1.2 });
    d.text(T('card.org'), x + 39.5, top + 24.8, 3.0, { color: GOLD_L });
    /* titre, badge, n° répété */
    d.text(T('card.title'), x + W - 7, top + 12.5, 4.8, { bold: true, color: GOLD_L, align: 'right', spacing: 0.5 });
    var act = T('card.active').toUpperCase();
    var aw = tw(act, 3.4, true) + 9;
    d.rrect(x + W - 7 - aw, top + 16.8, aw, 8.2, 4.1, GOLD);
    d.text(act, x + W - 7 - aw / 2, top + 22.4, 3.4, { bold: true, color: NAVY_D, align: 'center' });
    d.text('N° ' + (m.member_no || '—'), x + W - 7, top + 34, 3.6, { bold: true, color: GOLD_L, align: 'right', spacing: 0.4 });

    /* photo format 35 × 45 mm encadrée or */
    var px = x + 9, pt = top + 49, pw = 42, ph = pw * 45 / 35;
    d.rrect(px - 2.5, pt + 1, pw + 8, ph + 8, 4, '0.905 0.878 0.800');
    d.rrect(px - 4.5, pt - 4.5, pw + 9, ph + 9, 4.4, COL.white);
    if (img) d.image('Im1', px, pt, pw, ph);
    else {
      d.rrect(px, pt, pw, ph, 2, '0.930 0.915 0.880');
      var ini = ((m.first_name || ' ').charAt(0) + (m.last_name || ' ').charAt(0)).toUpperCase().trim() || 'FISA';
      d.text(ini, px + pw / 2, pt + ph / 2 + 3, 9, { bold: true, color: COL.muted, align: 'center' });
    }
    rrectFrame(d, px - 4.5, pt - 4.5, pw + 9, ph + 9, 4.4, GOLD, 0.45);
    drawBarcode(d, m.member_no + '-' + m.code, px - 2, pt + ph + 8.5, pw + 4, 8, COL.ink);
    d.text(m.code || '—', px + pw / 2, pt + ph + 21.5, 3.5, { bold: true, color: GOLD_D, align: 'center', spacing: 0.4 });

    /* identité : nom et prénom(s) côte à côte */
    var rx = x + 62, right = x + W - 7, maxW = right - rx;
    var cx2 = rx + 100, w2 = right - cx2;
    d.text(T('card.last_name').toUpperCase(), rx, top + 47.5, 3.6, { bold: true, color: GOLD_D, spacing: 0.5 });
    d.text(T('card.first_name').toUpperCase(), cx2, top + 47.5, 3.6, { bold: true, color: GOLD_D, spacing: 0.5 });
    var lname = String(m.last_name || '—').toUpperCase();
    d.text(lname, rx, top + 57.2, fitSize(lname, 92, 9.4, 5, true), { bold: true, color: COL.ink, spacing: 0.2 });
    var fname = String(m.first_name || '—');
    d.text(fname, cx2, top + 57.2, fitSize(fname, w2, 7.4, 4.4, true), { bold: true, color: COL.ink });
    /* naissance + pays */
    var metaParts = [];
    if (m.birth_date) metaParts.push(T('card.birth') + ' ' + dateDot(m.birth_date));
    if (m.country) metaParts.push(T('card.country') + ' ' + m.country);
    var meta = metaParts.join('  ·  ');
    if (meta) d.text(meta, rx, top + 63, fitSize(meta, maxW, 4.5, 2.8, false), { color: '0.30 0.36 0.44' });
    /* filet or */
    d.line(rx, top + 67.2, right, top + 67.2, GOLD, 0.5);
    d.line(rx, top + 68.8, right, top + 68.8, '0.935 0.910 0.840', 0.35);

    /* grille d'informations */
    var g1l = top + 78.2, g1v = top + 85.6, g2l = top + 94.2, g2v = top + 101.0;
    var c1 = rx, c2 = rx + 60, c3 = rx + 122;
    function fld(lbl, val, fx, lY, vY, size) {
      d.text(lbl, fx, lY, 3.5, { color: COL.muted });
      d.text(val, fx, vY, size, { bold: true, color: COL.ink });
    }
    fld(T('member.no'), m.member_no || '—', c1, g1l, g1v, 7.2);
    fld(T('member.code'), m.code || '—', c2, g1l, g1v, 6.8);
    fld(T('card.ref'), m.reference || '—', c3, g1l, g1v, 6.0);
    fld(T('card.issued'), dateDot(m.issued_at), c1, g2l, g2v, 6.4);
    fld(T('card.expires'), dateDot(m.valid_until), c2, g2l, g2v, 6.4);

    /* signature du titulaire */
    var sigLabelY = top + 112, sigLineY = top + 137.2, sigW = 100;
    d.text(T('card.sign').toUpperCase(), rx, sigLabelY, 3.8, { bold: true, color: GOLD_D, spacing: 0.5 });
    if (sig) drawImageFit(d, 'Im2', rx, sigLabelY + 2.2, sigW, Math.max(8, sigLineY - 2.6 - (sigLabelY + 2.2)), sig);
    else d.text(fullName, rx + 3, sigLineY - 3.6, 5.6, { font: 'F3', color: '0.42 0.46 0.52' });
    d.line(rx, sigLineY, rx + sigW, sigLineY, GOLD_D, 0.5);

    /* bandeau inférieur bleu nuit + liseré or */
    d.rect(x, top + H - 13.6, W, 1.2, GOLD);
    d.rrect(x, top + H - 12.4, W, 12.4, R, NAVY_D);
    d.rect(x, top + H - 12.4, W, 6.5, NAVY_D);
    d.text(T('card.footer'), x + 8, top + H - 4.4, 3.5, { color: GOLD_L });
    d.text(validRange, x + W - 8, top + H - 4.4, 3.6, { bold: true, color: COL.white, align: 'right' });
  }
  function drawRealVerso(d, x, top, m, fullName, validRange, T, verifyUrl) {
    var COL = d.COL, W = CARD_W, H = CARD_H, R = 9;
    d.rrect(x, top, W, H, R, IVORY);
    guilloche(d, x + 30, top + 104, 34, LINE_G, 0.3);
    rrectFrame(d, x + 3.5, top + 3.5, W - 7, H - 7, R - 3, '0.930 0.900 0.815', 0.4);
    /* bandeau */
    d.rrectGrad(x, top, W, 22, R, GRAD_TOP, GRAD_BOT);
    d.rect(x, top + 10, W, 12, GRAD_BOT.join(' '));
    d.rect(x, top + 22, W, 1.8, GOLD);
    drawLogoMark(d, x + 6, top + 4, 14);
    rrectFrame(d, x + 6, top + 4, 14, 14, 14 * 0.22, GOLD, 0.4);
    d.text('FISA', x + 23, top + 12.8, 6.6, { bold: true, color: COL.white, spacing: 0.8 });
    d.text(T('card.back.title'), x + W - 7, top + 12.8, 4.5, { bold: true, color: GOLD_L, align: 'right', spacing: 0.5 });

    var lx = x + 8, lw = 148;
    function block(title, y, items) {
      d.text(title.toUpperCase(), lx, y, 3.5, { bold: true, color: GOLD_D, spacing: 0.4 });
      var yy = y + 6.0;
      items.forEach(function (it) {
        if (!it || !it.t) return;
        var s = fitSize(String(it.t), lw, it.size, 2.4, !!it.bold);
        d.text(String(it.t), lx, yy, s, { color: it.color || COL.ink, bold: !!it.bold });
        yy += Math.max(s * 1.24, 4.3);
      });
      return yy + 2.6;
    }
    var y = top + 31;
    y = block(T('card.back.emergency'), y, [
      { t: m.emergency_name || '—', size: 5.0, bold: true },
      { t: m.emergency_phone || '—', size: 4.5 }
    ]);
    y = block(T('card.back.holderContact'), y, [
      { t: m.phone || '—', size: 4.2 },
      { t: m.email || '—', size: 4.0 }
    ]);
    y = block(T('card.back.assistance'), y, [
      { t: 'contact@fisa-assistance.eu', size: 4.2 }
    ]);
    y = block(T('card.back.conditions'), y, [
      { t: '• ' + T('card.back.cond1'), size: 3.4, color: '0.30 0.36 0.44' },
      { t: '• ' + T('card.back.cond2'), size: 3.4, color: '0.30 0.36 0.44' },
      { t: '• ' + T('card.back.cond3'), size: 3.4, color: '0.30 0.36 0.44' }
    ]);
    /* perte + autorité + mention légale */
    var lost = T('card.back.lost');
    wrap(lost, 3.3, false, lw).forEach(function (ln, i) { d.text(ln, lx, y + i * 4.1, 3.3, { font: 'F3', color: '0.42 0.46 0.52' }); });
    var auth = T('card.issuer') + ' : ' + T('card.issuer_value');
    d.text(auth, lx, top + 128, fitSize(auth, lw, 3.2, 2.3, true), { bold: true, color: GOLD_D });
    var legal = T('card.legal');
    d.text(legal, lx, top + 132, fitSize(legal, lw, 3.0, 2.2, false), { color: COL.muted });

    /* QR de vérification encadré or */
    var qs = 42, qx = x + W - 8 - qs, qt = top + 31;
    d.rrect(qx - 3, qt - 3, qs + 6, qs + 6, 4, COL.white);
    rrectFrame(d, qx - 3, qt - 3, qs + 6, qs + 6, 4, GOLD, 0.5);
    drawQr(d, verifyUrl, qx, qt, qs, COL.ink);
    d.text(T('card.scan'), qx + qs / 2, qt + qs + 6.4, 3.3, { color: COL.muted, align: 'center' });
    d.text(T('card.back.verify'), qx + qs / 2, qt + qs + 12.4, 3.6, { bold: true, color: GOLD_D, align: 'center', spacing: 0.4 });
    d.text(m.member_no || '—', qx + qs / 2, qt + qs + 19, 4.8, { bold: true, color: COL.ink, align: 'center' });
    d.text(m.code || '—', qx + qs / 2, qt + qs + 25, 4.4, { color: COL.ink, align: 'center' });

    /* bandeau inférieur */
    d.rect(x, top + H - 12.6, W, 1.2, GOLD);
    d.rrect(x, top + H - 11.4, W, 11.4, R, NAVY_D);
    d.rect(x, top + H - 11.4, W, 6, NAVY_D);
    d.text(T('card.issuer_value'), x + 8, top + H - 4, 3.3, { color: GOLD_L });
    d.text(validRange, x + W - 8, top + H - 4, 3.5, { bold: true, color: COL.white, align: 'right' });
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
    var validRange = dateDot(m.valid_from) + ' – ' + dateDot(m.valid_until);
    var fullName = ((m.first_name || '') + ' ' + (m.last_name || '')).trim() || '—';
    var verifyUrl = 'https://fisa-medical.vercel.app/#/suivi?ref=' + encodeURIComponent(m.reference || '');
    return Promise.all([photoToJpeg(photoBlob, 35 / 45), signatureToJpeg(signatureBlob)]).then(function (parts) {
      var img = parts[0], sig = parts[1];
      var d = createDoc(), COL = d.COL;
      if (img) d.addJpeg('Im1', img.bytes, img.w, img.h);
      if (sig) d.addJpeg('Im2', sig.bytes, sig.w, sig.h);

      /* ============================ page 1 : aperçu A4 ============================ */
      d.newPage();
      var cx = 40, ct = 232, cw = 515, ch = 326, bandH = 86, R = 18;
      /* ombres + carte ivoire */
      d.rrect(cx + 4, ct + 5, cw, ch, R, '0.880 0.850 0.780');
      d.rrect(cx + 2, ct + 2.5, cw, ch, R, '0.920 0.895 0.830');
      d.rrect(cx, ct, cw, ch, R, IVORY);
      /* guillochage, filigrane emblème, ornements d'angle */
      guilloche(d, cx + cw - 130, ct + 236, 98, LINE_G, 0.5);
      drawEmblem(d, cx + cw - 252, ct + 126, 214, { blue: '0.947 0.925 0.860', red: '0.968 0.936 0.876', sky: '0.953 0.934 0.876', white: IVORY });
      d.textRot('FISA', cx + 300, ct + 294, 30, 20, { bold: true, color: '0.955 0.935 0.880' });
      cornerOrnaments(d, cx, ct, cw, ch, 16, GOLD, 0.6);
      /* bandeau bleu nuit dégradé + liseré or */
      d.rrectGrad(cx, ct, cw, bandH, R, GRAD_TOP, GRAD_BOT);
      d.rect(cx, ct + bandH - 16, cw, 16, GRAD_BOT.join(' '));
      guilloche(d, cx + cw - 48, ct + 38, 36, '0.10 0.24 0.44', 0.5);
      d.rect(cx, ct + bandH, cw, 3.4, GOLD);
      d.rect(cx, ct + bandH + 3.4, cw, 1, GOLD_L);
      /* logo officiel FISA + wordmark + devise */
      drawLogoMark(d, cx + 20, ct + 15, 56);
      rrectFrame(d, cx + 20, ct + 15, 56, 56, 56 * 0.22, GOLD, 0.8);
      d.text('FISA', cx + 90, ct + 40, 25, { bold: true, color: COL.white, spacing: 1.8 });
      d.text(T('card.org'), cx + 91.5, ct + 54, 6.5, { color: GOLD_L });
      d.text(T('card.motto'), cx + 91.5, ct + 67, 6.6, { font: 'F3', color: COL.white });
      /* titre + badge + n° de carte */
      d.text(T('card.title'), cx + cw - 22, ct + 30, 10.8, { bold: true, color: GOLD_L, align: 'right', spacing: 1.0 });
      var act = T('card.active').toUpperCase();
      var aw = tw(act, 7.2, true) + 22;
      d.rrect(cx + cw - 22 - aw, ct + 42, aw, 18, 9, GOLD);
      d.text(act, cx + cw - 22 - aw / 2, ct + 54.2, 7.2, { bold: true, color: NAVY_D, align: 'center' });
      d.text('N° ' + (m.member_no || '—'), cx + cw - 22, ct + 73, 7.8, { bold: true, color: GOLD_L, align: 'right', spacing: 0.6 });

      /* photo 35 × 45 mm encadrée or + code-barres */
      var px = cx + 24, pt = ct + 100, pw = 100, ph = pw * 45 / 35;
      d.rrect(px - 4, pt - 2.5, pw + 12, ph + 12, 8, '0.905 0.878 0.800');
      d.rrect(px - 6, pt - 6, pw + 12, ph + 12, 8.5, COL.white);
      if (img) { d.image('Im1', px, pt, pw, ph); }
      else {
        d.rrect(px, pt, pw, ph, 4, '0.930 0.915 0.880');
        var ini = ((m.first_name || ' ').charAt(0) + (m.last_name || ' ').charAt(0)).toUpperCase().trim() || 'FISA';
        d.text(ini, px + pw / 2, pt + ph / 2 + 8, 26, { bold: true, color: COL.muted, align: 'center' });
      }
      rrectFrame(d, px - 6, pt - 6, pw + 12, ph + 12, 8.5, GOLD, 0.8);
      drawBarcode(d, m.member_no + '-' + m.code, px - 2, pt + ph + 12, pw + 4, 17, COL.ink);
      d.text(m.code || '—', px + pw / 2, pt + ph + 40, 6.8, { bold: true, color: GOLD_D, align: 'center', spacing: 0.6 });

      /* identité : nom / prénom(s) / naissance / pays */
      var rx = cx + 148, right = cx + cw - 22, maxW = right - rx;
      d.text(T('card.last_name').toUpperCase(), rx, ct + 101, 7.2, { bold: true, color: GOLD_D, spacing: 0.9 });
      var lname = String(m.last_name || '—').toUpperCase();
      d.text(lname, rx, ct + 119, fitSize(lname, maxW, 16.5, 9.5, true), { bold: true, color: COL.ink, spacing: 0.4 });
      d.text(T('card.first_name').toUpperCase(), rx, ct + 134, 7.2, { bold: true, color: GOLD_D, spacing: 0.9 });
      var fname = String(m.first_name || '—');
      d.text(fname, rx, ct + 150, fitSize(fname, maxW, 11.5, 7.5, true), { bold: true, color: COL.ink });
      var metaBits = [];
      if (m.birth_date) metaBits.push(T('card.birth') + ' ' + dateDot(m.birth_date));
      if (m.country) metaBits.push(T('card.country') + ' ' + m.country);
      if (metaBits.length) d.text(metaBits.join('   ·   '), rx, ct + 163, 8.6, { color: '0.30 0.36 0.44' });
      /* filet or */
      d.line(rx, ct + 171, right, ct + 171, GOLD, 0.8);
      d.line(rx, ct + 173, right, ct + 173, '0.935 0.910 0.840', 0.45);

      /* grille d'informations */
      var r1l = ct + 188, r1v = ct + 204, r2l = ct + 223, r2v = ct + 239;
      var c1 = rx, c2 = rx + 118, c3 = rx + 234;
      function field(lbl, val, fx, lY, vY, size) {
        d.text(lbl, fx, lY, 7.9, { color: COL.muted });
        d.text(val, fx, vY, size, { bold: true, color: COL.ink });
      }
      field(T('member.no'), m.member_no || '—', c1, r1l, r1v, 13.5);
      field(T('member.code'), m.code || '—', c2, r1l, r1v, 13);
      field(T('card.ref'), m.reference || '—', c3, r1l, r1v, 11);
      field(T('card.issued'), dateDot(m.issued_at), c1, r2l, r2v, 12);
      field(T('card.expires'), dateDot(m.valid_until), c2, r2l, r2v, 12);

      /* QR de vérification */
      var qs = 46, qx = right - qs, qt = ct + 244;
      d.text(T('card.scan'), right, qt - 6, 6.8, { color: COL.muted, align: 'right' });
      d.rrect(qx - 3, qt - 3, qs + 6, qs + 6, 3.5, COL.white);
      rrectFrame(d, qx - 3, qt - 3, qs + 6, qs + 6, 3.5, GOLD, 0.6);
      drawQr(d, verifyUrl, qx, qt, qs, COL.ink);

      /* signature du titulaire */
      var sgLabelY = ct + 258, sgLineY = ct + ch - 36, sgW = 176;
      d.text(T('card.sign').toUpperCase(), rx, sgLabelY, 7.6, { bold: true, color: GOLD_D, spacing: 0.9 });
      var sgTop = sgLabelY + 4, sgH = Math.max(12, sgLineY - 5 - sgTop);
      if (sig) drawImageFit(d, 'Im2', rx, sgTop, sgW, sgH, sig);
      else d.text(fullName, rx + 6, sgLineY - 7, 12.5, { font: 'F3', color: '0.42 0.46 0.52' });
      d.line(rx, sgLineY, rx + sgW, sgLineY, GOLD_D, 0.7);

      /* bandeau inférieur bleu nuit + liseré or + microtexte */
      d.rect(cx, ct + ch - 30, cw, 2, GOLD);
      d.rrect(cx, ct + ch - 28, cw, 28, R, NAVY_D);
      d.rect(cx, ct + ch - 28, cw, 14, NAVY_D);
      microtext(d, 'FISA · ' + T('card.title') + ' · FONDO INTERNAZIONALE DI SOLIDARIETÀ E AIUTO · ', cx + 150, ct + ch - 19, cw - 300, 4.4, '0.34 0.45 0.62');
      d.text(T('card.footer'), cx + 22, ct + ch - 9.5, 8.2, { color: GOLD_L });
      d.text(validRange, cx + cw - 22, ct + ch - 9.5, 8.2, { bold: true, color: COL.white, align: 'right' });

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

  /* ============================================================================
     CARTE DE MEMBRE — design premium « bleu FISA » (bleu #0B4C9C, rouge #D5192B,
     bleu clair #1E78C2, blanc) : aucun doré. Fonds de page aux couleurs du logo.
     ============================================================================ */
  var PREM = {
    deep: '0.016 0.094 0.216', night: '0.024 0.141 0.298', blue: '0.043 0.298 0.612',
    royal: '0.086 0.396 0.741', sky: '0.118 0.471 0.761', red: '0.835 0.098 0.169',
    redD: '0.651 0.063 0.122', ink: '0.043 0.102 0.200', text: '0.235 0.318 0.439',
    muted: '0.400 0.470 0.565', line: '0.847 0.890 0.945', ice: '0.898 0.937 0.984',
    paper: '0.998 0.999 1.000', white: '1 1 1'
  };
  /* dégradé vertical multi-arrêts : [[position 0..1, r, g, b], ...] */
  function pageBgGradient(d, stops) {
    var steps = 84;
    for (var i = 0; i < steps; i++) {
      var t = steps === 1 ? 0 : i / (steps - 1);
      var a = stops[0], b = stops[stops.length - 1];
      for (var k = 0; k < stops.length - 1; k++) {
        if (t >= stops[k][0] && t <= stops[k + 1][0]) { a = stops[k]; b = stops[k + 1]; break; }
      }
      var u = (b[0] === a[0]) ? 0 : (t - a[0]) / (b[0] - a[0]);
      var col = [1, 2, 3].map(function (j) { return (a[j] + (b[j] - a[j]) * u).toFixed(3); }).join(' ');
      var y0 = PH * i / steps, y1 = PH * (i + 1) / steps;
      d.rect(0, y0, PW, y1 - y0 + 0.3, col);
    }
  }
  /* ligne ondulée fine (motif guilloché de fond) */
  function premWave(d, baseY, amp, period, color, width) {
    var s = '', first = true;
    for (var x = 0; x <= PW + period / 2; x += period / 2) {
      var y = baseY + Math.sin((x / period) * Math.PI * 2) * amp;
      s += (first ? 'm ' : 'l ') + x.toFixed(2) + ' ' + (PH - y).toFixed(2) + ' ';
      first = false;
    }
    d.paint(s, { stroke: color, width: width || 0.5 });
  }
  function premCropMarks(d, x, top, w, h, len, col) {
    [[x, top], [x + w, top], [x, top + h], [x + w, top + h]].forEach(function (p) {
      var px = p[0], py = p[1];
      d.line(px - len, py, px - 1, py, col, 0.45); d.line(px + 1, py, px + len, py, col, 0.45);
      d.line(px, py - len, px, py - 1, col, 0.45); d.line(px, py + 1, px, py + len, col, 0.45);
    });
  }
  /* ---------------------------- fond de la page 1 (aperçu A4) ---------------------------- */
  function premPageOneBg(d, T) {
    pageBgGradient(d, [[0, 0.016, 0.106, 0.239], [0.42, 0.039, 0.247, 0.522], [0.58, 0.047, 0.290, 0.600], [1, 0.012, 0.078, 0.184]]);
    /* cadre filigrané */
    d.paint(d.rrectPath(20, 20, PW - 40, PH - 40, 12), { stroke: '0.110 0.365 0.675', width: 0.7 });
    d.paint(d.rrectPath(25, 25, PW - 50, PH - 50, 9), { stroke: '0.075 0.305 0.590', width: 0.5 });
    /* emblème géant en filigrane + guillochages + ondes */
    drawEmblem(d, PW - 290, 72, 258, { blue: '0.066 0.325 0.632', red: '0.150 0.290 0.540', sky: '0.083 0.355 0.660', white: '0.062 0.305 0.600' });
    guilloche(d, 96, 122, 86, '0.078 0.335 0.640', 0.55);
    guilloche(d, PW - 96, PH - 150, 92, '0.078 0.335 0.640', 0.55);
    for (var i = 0; i < 6; i++) premWave(d, PH - 208 + i * 13, 8, 124, '0.062 0.300 0.590', 0.5);
    /* en-tête de page */
    var kicker = 'FISA  ·  ' + T('card.title');
    d.text(kicker, PW / 2, 58, 9.6, { bold: true, color: '0.900 0.942 0.990', align: 'center', spacing: 2.6 });
    d.rect(PW / 2 - 26, 67, 52, 2.2, PREM.red);
    d.line(PW / 2 - 160, 76, PW / 2 - 40, 76, '0.160 0.420 0.720', 0.5);
    d.line(PW / 2 + 40, 76, PW / 2 + 160, 76, '0.160 0.420 0.720', 0.5);
    /* pied de page */
    d.line(PM, PH - 78, PW - PM, PH - 78, '0.130 0.395 0.700', 0.6);
    d.text(T('card.footer'), PM, PH - 62, 7.6, { color: '0.700 0.800 0.925' });
    d.text('contact@fisa-assistance.eu', PW - PM, PH - 62, 7.6, { color: '0.700 0.800 0.925', align: 'right' });
    d.text(T('card.issuer_value') || 'FISA', PW / 2, PH - 62, 7.4, { color: '0.560 0.700 0.870', align: 'center' });
  }

  /* --------------------------------- carte (aperçu A4) --------------------------------- */
  function premCardLarge(d, m, img, sig, T, validRange, verifyUrl, fullName) {
    var cx = 40, ct = 234, cw = 515, ch = 326, bandH = 86, R = 18, P = PREM;
    /* ombres portées douces */
    d.rrect(cx + 5, ct + 8, cw, ch, R, '0.010 0.062 0.145');
    d.rrect(cx + 2.5, ct + 3.5, cw, ch, R, '0.016 0.090 0.205');
    /* carte */
    d.rrect(cx, ct, cw, ch, R, P.paper);
    /* filigranes : emblème + guillochage + filet intérieur */
    drawEmblem(d, cx + cw - 252, ct + 126, 220, { blue: '0.935 0.958 0.988', red: '0.990 0.940 0.947', sky: '0.930 0.955 0.988', white: '1 1 1' });
    guilloche(d, cx + cw - 118, ct + 238, 86, '0.900 0.935 0.978', 0.45);
    d.paint(d.rrectPath(cx + 5.5, ct + 5.5, cw - 11, ch - 11, R - 4), { stroke: P.line, width: 0.6 });
    /* bandeau dégradé bleu logo + guillochage discret */
    d.rrectGrad(cx, ct, cw, bandH, R, [0.024, 0.165, 0.365], [0.047, 0.306, 0.624]);
    d.rect(cx, ct + bandH - 16, cw, 16, '0.047 0.306 0.624');
    guilloche(d, cx + cw - 52, ct + 32, 34, '0.105 0.380 0.705', 0.45);
    /* liseré rouge du logo + filet clair */
    d.rect(cx, ct + bandH, cw, 2.6, P.red);
    d.rect(cx, ct + bandH + 2.6, cw, 0.8, '0.906 0.933 0.972');
    /* logo officiel FISA + wordmark + devise */
    drawLogoMark(d, cx + 20, ct + 14, 56);
    d.paint(d.rrectPath(cx + 20, ct + 14, 56, 56, 56 * 0.22), { stroke: P.red, width: 0.9 });
    d.text('FISA', cx + 90, ct + 39, 25, { bold: true, color: P.white, spacing: 1.8 });
    d.text(T('card.org'), cx + 91.5, ct + 53, 6.5, { color: '0.780 0.870 0.965' });
    d.text(T('card.motto'), cx + 91.5, ct + 66, 6.6, { font: 'F3', color: '0.900 0.945 0.995' });
    /* titre, badge « membre actif », n° de carte */
    d.text(T('card.title'), cx + cw - 22, ct + 29, 10.8, { bold: true, color: P.white, align: 'right', spacing: 1.0 });
    var invalid = m.card_status === 'invalid';
    var act = T(invalid ? 'card.invalid' : 'card.active').toUpperCase();
    if (invalid) {
      var aw = tw(act, 7.0, true) + 22, bx = cx + cw - 22 - aw, by = ct + 40;
      d.rrect(bx, by, aw, 18, 9, P.red);
      d.text(act, bx + aw / 2, by + 11.9, 7.0, { bold: true, color: P.white, align: 'center', spacing: 0.4 });
    } else {
      var aw = tw(act, 7.0, true) + 26, bx = cx + cw - 22 - aw, by = ct + 40;
      d.rrect(bx, by, aw, 18, 9, P.white);
      d.circle(bx + 10, by + 9, 2.6, P.red);
      d.text(act, bx + 16, by + 11.9, 7.0, { bold: true, color: P.blue, spacing: 0.3 });
    }
    d.text('N° ' + (m.member_no || '—'), cx + cw - 22, ct + 72, 7.9, { bold: true, color: '0.800 0.885 0.975', align: 'right', spacing: 0.8 });

    /* photo 35 × 45 mm encadrée bleu */
    var px = cx + 24, pt = ct + 102, pw = 100, ph = pw * 45 / 35;
    d.rrect(px - 7, pt - 3, pw + 12, ph + 12, 8, '0.905 0.925 0.955');
    d.rrect(px - 6, pt - 6, pw + 12, ph + 12, 8.5, P.white);
    if (img) d.image('Im1', px, pt, pw, ph);
    else {
      d.rrect(px, pt, pw, ph, 4, '0.925 0.940 0.960');
      var ini = ((m.first_name || ' ').charAt(0) + (m.last_name || ' ').charAt(0)).toUpperCase().trim() || 'FISA';
      d.text(ini, px + pw / 2, pt + ph / 2 + 8, 26, { bold: true, color: P.muted, align: 'center' });
    }
    d.paint(d.rrectPath(px - 6, pt - 6, pw + 12, ph + 12, 8.5), { stroke: P.blue, width: 0.9 });
    drawBarcode(d, m.member_no + '-' + m.code, px - 2, pt + ph + 11, pw + 4, 16, P.ink);
    d.text(m.code || '—', px + pw / 2, pt + ph + 39, 6.8, { bold: true, color: P.blue, align: 'center', spacing: 0.8 });

    /* identité : nom / prénom(s) / naissance / pays */
    var rx = cx + 148, right = cx + cw - 22, maxW = right - rx;
    d.text(T('card.last_name').toUpperCase(), rx, ct + 101, 7.2, { bold: true, color: P.blue, spacing: 0.9 });
    var lname = String(m.last_name || '—').toUpperCase();
    d.text(lname, rx, ct + 119, fitSize(lname, maxW, 16.5, 9.5, true), { bold: true, color: P.ink, spacing: 0.4 });
    d.text(T('card.first_name').toUpperCase(), rx, ct + 134, 7.2, { bold: true, color: P.blue, spacing: 0.9 });
    var fname = String(m.first_name || '—');
    d.text(fname, rx, ct + 150, fitSize(fname, maxW, 11.5, 7.5, true), { bold: true, color: P.ink });
    var metaBits = [];
    if (m.birth_date) metaBits.push(T('card.birth') + ' ' + dateDot(m.birth_date));
    if (m.country) metaBits.push(T('card.country') + ' ' + m.country);
    if (metaBits.length) d.text(metaBits.join('   ·   '), rx, ct + 163, 8.6, { color: P.text });
    /* double filet bleu + rouge */
    d.line(rx, ct + 171, right, ct + 171, P.line, 0.8);
    d.line(rx, ct + 171, rx + 54, ct + 171, P.red, 1.4);

    /* grille d'informations */
    var r1l = ct + 188, r1v = ct + 204, r2l = ct + 223, r2v = ct + 239;
    var c1 = rx, c2 = rx + 118, c3 = rx + 234;
    function field(lbl, val, fx, lY, vY, size, wm) {
      d.text(lbl, fx, lY, fitSize(lbl, wm || 108, 7.9, 5.6, false), { color: P.muted });
      d.text(val, fx, vY, size, { bold: true, color: P.ink });
    }
    field(T('member.no'), m.member_no || '—', c1, r1l, r1v, 13.5, 108);
    field(T('member.code'), m.code || '—', c2, r1l, r1v, 13, 106);
    field(T('card.ref'), m.reference || '—', c3, r1l, r1v, 11, 102);
    field(T('card.issued'), dateDot(m.issued_at), c1, r2l, r2v, 12, 108);
    field(T('card.expires'), dateDot(m.valid_until), c2, r2l, r2v, 12, 106);

    /* QR de vérification */
    var qs = 46, qx = right - qs, qt = ct + 244;
    d.text(T('card.scan'), right, qt - 6, 6.8, { color: P.muted, align: 'right' });
    d.rrect(qx - 3, qt - 3, qs + 6, qs + 6, 4, P.white);
    d.paint(d.rrectPath(qx - 3, qt - 3, qs + 6, qs + 6, 4), { stroke: P.blue, width: 0.75 });
    drawQr(d, verifyUrl, qx, qt, qs, P.ink);

    /* signature du titulaire */
    var sgLabelY = ct + 258, sgLineY = ct + ch - 36, sgW = 178;
    d.text(T('card.sign').toUpperCase(), rx, sgLabelY, 7.6, { bold: true, color: P.blue, spacing: 0.9 });
    var sgTop = sgLabelY + 4, sgH = Math.max(12, sgLineY - 5 - sgTop);
    if (sig) drawImageFit(d, 'Im2', rx, sgTop, sgW, sgH, sig);
    else d.text(fullName, rx + 6, sgLineY - 7, 12.5, { font: 'F3', color: P.muted });
    d.line(rx, sgLineY, rx + sgW, sgLineY, P.blue, 0.7);

    /* bandeau inférieur bleu dégradé + liseré rouge + microtexte */
    d.rect(cx, ct + ch - 30, cw, 2, P.red);
    d.rrectGrad(cx, ct + ch - 28, cw, 28, R, [0.024, 0.141, 0.318], [0.043, 0.298, 0.612]);
    d.rect(cx, ct + ch - 28, cw, 14, '0.043 0.298 0.612');
    microtext(d, 'FISA · ' + T('card.title') + ' · ' + T('card.org').toUpperCase() + ' · ', cx + 150, ct + ch - 19, cw - 300, 4.4, '0.28 0.44 0.66');
    d.text(T('card.footer'), cx + 22, ct + ch - 9.5, 8.2, { color: '0.860 0.920 0.990' });
    d.text(validRange, cx + cw - 22, ct + ch - 9.5, 8.2, { bold: true, color: P.white, align: 'right' });

    /* mentions sous la carte */
    d.text(T('card.note'), PW / 2, ct + ch + 28, 8.8, { color: '0.850 0.910 0.985', align: 'center' });
    d.text('N° ' + (m.member_no || '—') + '  ·  ' + (m.code || '—'), PW / 2, ct + ch + 44, 8, { color: '0.660 0.770 0.910', align: 'center' });
  }

  /* ---------------------------- fond de la page 2 (format réel) ---------------------------- */
  function premPageTwoBg(d, T, m, fullName) {
    pageBgGradient(d, [[0, 0.976, 0.988, 1.0], [1, 0.886, 0.933, 0.984]]);
    guilloche(d, 74, PH - 120, 74, '0.925 0.950 0.982', 0.45);
    drawEmblem(d, PW - 288, 372, 262, { blue: '0.945 0.964 0.988', red: '0.988 0.950 0.956', sky: '0.949 0.971 0.992', white: '0.970 0.982 0.995' });
    /* bandeau supérieur bleu logo */
    d.rrectGrad(0, 0, PW, 46, 0, [0.020, 0.125, 0.282], [0.043, 0.298, 0.612]);
    d.rect(0, 46, PW, 2.2, PREM.red);
    drawLogoMark(d, PM, 11, 24);
    d.text('FISA', PM + 32, 27, 11, { bold: true, color: PREM.white, spacing: 1.2 });
    d.text(T('card.title'), PM + 78, 27.5, 7.2, { bold: true, color: '0.800 0.885 0.975', spacing: 1.4 });
    d.text('N° ' + (m.member_no || '—') + '  ·  ' + fullName, PW - PM, 27.5, 8, { color: '0.860 0.920 0.990', align: 'right' });
    /* consigne d'impression */
    d.text(T('card.print'), PW / 2, 76, 8.8, { bold: true, color: PREM.blue, align: 'center' });
    d.line(PW / 2 - 160, 84, PW / 2 + 160, 84, PREM.line, 0.6);
    /* pied de page */
    d.line(PM, PH - 58, PW - PM, PH - 58, '0.800 0.862 0.935', 0.6);
    d.text('FISA · ' + T('card.issuer_value'), PM, PH - 42, 7.2, { color: PREM.muted });
    d.text(T('card.footer'), PW - PM, PH - 42, 7.4, { color: PREM.blue, align: 'right' });
    d.text('contact@fisa-assistance.eu', PW / 2, PH - 42, 7.2, { color: PREM.muted, align: 'center' });
  }

  /* ------------------------- recto format réel (85,6 × 54 mm) ------------------------- */
  function premRectoReal(d, x, top, m, img, fullName, validRange, T, sig) {
    var P = PREM, W = CARD_W, H = CARD_H, R = 8.5, headH = 36;
    d.rrect(x + 2, top + 2.4, W, H, R, '0.800 0.862 0.935');
    d.rrect(x, top, W, H, R, P.paper);
    /* filigranes */
    drawEmblem(d, x + W - 92, top + 82, 64, { blue: '0.935 0.958 0.988', red: '0.990 0.940 0.947', sky: '0.930 0.955 0.988', white: P.paper });
    guilloche(d, x + 30, top + 110, 30, '0.905 0.938 0.980', 0.3);
    d.paint(d.rrectPath(x + 3, top + 3, W - 6, H - 6, R - 2.5), { stroke: P.line, width: 0.5 });
    /* bandeau */
    d.rrectGrad(x, top, W, headH, R, [0.024, 0.165, 0.365], [0.047, 0.306, 0.624]);
    d.rect(x, top + headH - 10, W, 10, '0.047 0.306 0.624');
    d.rect(x, top + headH, W, 1.9, P.red);
    drawLogoMark(d, x + 7, top + 6, 23);
    d.paint(d.rrectPath(x + 7, top + 6, 23, 23, 23 * 0.22), { stroke: P.red, width: 0.5 });
    d.text('FISA', x + 34, top + 15, 9.6, { bold: true, color: P.white, spacing: 0.8 });
    d.text(T('card.org'), x + 34.4, top + 21.4, fitSize(T('card.org'), 130, 2.9, 2.1, false), { color: '0.800 0.885 0.975' });
    d.text(T('card.title'), x + W - 7, top + 12.5, 4.6, { bold: true, color: P.white, align: 'right', spacing: 0.5 });
    var invalid2 = m.card_status === 'invalid';
    var act = T(invalid2 ? 'card.invalid' : 'card.active').toUpperCase();
    var aw = tw(act, 3.3, true) + 11, bx = x + W - 7 - aw, by = top + 16.8;
    if (invalid2) {
      d.rrect(bx, by, aw, 7.8, 3.9, P.red);
      d.text(act, bx + aw / 2, by + 5.3, 3.3, { bold: true, color: P.white, align: 'center' });
    } else {
      d.rrect(bx, by, aw, 7.8, 3.9, P.white);
      d.circle(bx + 4.6, by + 3.9, 1.3, P.red);
      d.text(act, bx + 7.6, by + 5.3, 3.3, { bold: true, color: P.blue });
    }

    /* photo 35 × 45 mm + code-barres */
    var px = x + 9, pt = top + 44, pw = 40, ph = pw * 45 / 35;
    d.rrect(px - 2.8, pt - 1.2, pw + 5.6, ph + 5.6, 3.4, '0.905 0.925 0.955');
    d.rrect(px - 2.4, pt - 2.4, pw + 4.8, ph + 4.8, 3.4, P.white);
    if (img) d.image('Im1', px, pt, pw, ph);
    else {
      d.rrect(px, pt, pw, ph, 2, '0.925 0.940 0.960');
      var ini = ((m.first_name || ' ').charAt(0) + (m.last_name || ' ').charAt(0)).toUpperCase().trim() || 'FISA';
      d.text(ini, px + pw / 2, pt + ph / 2 + 3, 9, { bold: true, color: P.muted, align: 'center' });
    }
    d.paint(d.rrectPath(px - 2.4, pt - 2.4, pw + 4.8, ph + 4.8, 3.4), { stroke: P.blue, width: 0.55 });
    drawBarcode(d, m.member_no + '-' + m.code, px - 1.5, pt + ph + 5, pw + 3, 7, P.ink);
    d.text(m.code || '—', px + pw / 2, pt + ph + 15.6, 3.3, { bold: true, color: P.blue, align: 'center', spacing: 0.3 });

    /* identité : nom et prénom(s) côte à côte */
    var rx = x + 60, right = x + W - 7, maxW = right - rx, cx2 = rx + 90, w2 = right - cx2;
    d.text(T('card.last_name').toUpperCase(), rx, top + 45.6, 3.5, { bold: true, color: P.blue, spacing: 0.4 });
    d.text(T('card.first_name').toUpperCase(), cx2, top + 45.6, 3.5, { bold: true, color: P.blue, spacing: 0.4 });
    var lname = String(m.last_name || '—').toUpperCase();
    d.text(lname, rx, top + 54.4, fitSize(lname, 85, 8.8, 5, true), { bold: true, color: P.ink, spacing: 0.15 });
    var fname = String(m.first_name || '—');
    d.text(fname, cx2, top + 54.4, fitSize(fname, w2, 6.8, 4.2, true), { bold: true, color: P.ink });
    var metaBits = [];
    if (m.birth_date) metaBits.push(T('card.birth') + ' ' + dateDot(m.birth_date));
    if (m.country) metaBits.push(T('card.country') + ' ' + m.country);
    var meta = metaBits.join('  ·  ');
    if (meta) d.text(meta, rx, top + 60.4, fitSize(meta, maxW, 4.2, 2.6, false), { color: P.text });
    d.line(rx, top + 65.4, right, top + 65.4, P.line, 0.5);
    d.line(rx, top + 65.4, rx + 18, top + 65.4, P.red, 0.9);

    /* grille d'informations */
    var g1l = top + 73.6, g1v = top + 80.8, g2l = top + 89.4, g2v = top + 96.4;
    var c1 = rx, c2 = rx + 62, c3 = rx + 124;
    function fld(lbl, val, fx, lY, vY, size, wm) {
      d.text(lbl, fx, lY, fitSize(lbl, wm, 3.4, 2.3, false), { color: P.muted });
      d.text(val, fx, vY, size, { bold: true, color: P.ink });
    }
    fld(T('member.no'), m.member_no || '—', c1, g1l, g1v, 7.0, 58);
    fld(T('member.code'), m.code || '—', c2, g1l, g1v, 6.6, 58);
    fld(T('card.ref'), m.reference || '—', c3, g1l, g1v, 5.8, 52);
    fld(T('card.issued'), dateDot(m.issued_at), c1, g2l, g2v, 6.2, 58);
    fld(T('card.expires'), dateDot(m.valid_until), c2, g2l, g2v, 6.2, 58);

    /* signature du titulaire */
    var sigLabelY = top + 109.6, sigLineY = top + 136.2, sigW = 100;
    d.text(T('card.sign').toUpperCase(), rx, sigLabelY, 3.8, { bold: true, color: P.blue, spacing: 0.5 });
    if (sig) drawImageFit(d, 'Im2', rx, sigLabelY + 2.2, sigW, Math.max(8, sigLineY - 2.6 - (sigLabelY + 2.2)), sig);
    else d.text(fullName, rx + 3, sigLineY - 3.6, 5.6, { font: 'F3', color: P.muted });
    d.line(rx, sigLineY, rx + sigW, sigLineY, P.blue, 0.55);

    /* bandeau inférieur */
    d.rect(x, top + H - 13.8, W, 1.4, P.red);
    d.rrectGrad(x, top + H - 12.4, W, 12.4, R, [0.020, 0.125, 0.282], [0.035, 0.235, 0.494]);
    d.rect(x, top + H - 12.4, W, 6.2, '0.035 0.235 0.494');
    d.text(T('card.footer'), x + 8, top + H - 4.4, 3.5, { color: '0.860 0.920 0.990' });
    d.text(validRange, x + W - 8, top + H - 4.4, 3.6, { bold: true, color: P.white, align: 'right' });
  }

  /* ------------------------------ verso format réel ------------------------------ */
  function premVersoReal(d, x, top, m, fullName, validRange, T, verifyUrl) {
    var P = PREM, W = CARD_W, H = CARD_H, R = 8.5;
    d.rrect(x + 2, top + 2.4, W, H, R, '0.800 0.862 0.935');
    d.rrect(x, top, W, H, R, P.paper);
    guilloche(d, x + 30, top + 106, 30, '0.905 0.938 0.980', 0.3);
    d.paint(d.rrectPath(x + 3, top + 3, W - 6, H - 6, R - 2.5), { stroke: P.line, width: 0.5 });
    /* bandeau */
    d.rrectGrad(x, top, W, 22, R, [0.024, 0.165, 0.365], [0.047, 0.306, 0.624]);
    d.rect(x, top + 10, W, 12, '0.047 0.306 0.624');
    d.rect(x, top + 22, W, 1.7, P.red);
    drawLogoMark(d, x + 6, top + 4, 14);
    d.paint(d.rrectPath(x + 6, top + 4, 14, 14, 14 * 0.22), { stroke: P.red, width: 0.4 });
    d.text('FISA', x + 23, top + 12.8, 6.6, { bold: true, color: P.white, spacing: 0.8 });
    d.text(T('card.back.title'), x + W - 7, top + 12.8, 4.5, { bold: true, color: P.white, align: 'right', spacing: 0.5 });

    var lx = x + 8, lw = 148;
    function block(title, y, items) {
      d.text(title.toUpperCase(), lx, y, 3.5, { bold: true, color: P.blue, spacing: 0.4 });
      var yy = y + 6.0;
      items.forEach(function (it) {
        if (!it || !it.t) return;
        var s = fitSize(String(it.t), lw, it.size, 2.4, !!it.bold);
        d.text(String(it.t), lx, yy, s, { color: it.color || P.ink, bold: !!it.bold });
        yy += Math.max(s * 1.24, 4.3);
      });
      return yy + 2.6;
    }
    var y = top + 31;
    y = block(T('card.back.emergency'), y, [
      { t: m.emergency_name || '—', size: 5.0, bold: true },
      { t: m.emergency_phone || '—', size: 4.5 }
    ]);
    y = block(T('card.back.holderContact'), y, [
      { t: m.phone || '—', size: 4.2 },
      { t: m.email || '—', size: 4.0 }
    ]);
    y = block(T('card.back.assistance'), y, [
      { t: 'contact@fisa-assistance.eu', size: 4.2 }
    ]);
    y = block(T('card.back.conditions'), y, [
      { t: '• ' + T('card.back.cond1'), size: 3.4, color: P.text },
      { t: '• ' + T('card.back.cond2'), size: 3.4, color: P.text },
      { t: '• ' + T('card.back.cond3'), size: 3.4, color: P.text }
    ]);
    /* perte, autorité émettrice, mention légale */
    var lost = T('card.back.lost');
    wrap(lost, 3.3, false, lw).forEach(function (ln, i) { d.text(ln, lx, y + i * 4.1, 3.3, { font: 'F3', color: P.muted }); });
    var auth = T('card.issuer') + ' : ' + T('card.issuer_value');
    d.text(auth, lx, top + 128, fitSize(auth, lw, 3.2, 2.3, true), { bold: true, color: P.blue });
    var legal = T('card.legal');
    d.text(legal, lx, top + 132, fitSize(legal, lw, 3.0, 2.2, false), { color: P.muted });

    /* QR agrandi encadré bleu */
    var qs = 46, qx = x + W - 8 - qs, qt = top + 30;
    d.rrect(qx - 3, qt - 3, qs + 6, qs + 6, 4, P.white);
    d.paint(d.rrectPath(qx - 3, qt - 3, qs + 6, qs + 6, 4), { stroke: P.blue, width: 0.6 });
    drawQr(d, verifyUrl, qx, qt, qs, P.ink);
    d.text(T('card.scan'), qx + qs / 2, qt + qs + 6.6, 3.3, { color: P.muted, align: 'center' });
    d.text(T('card.back.verify'), qx + qs / 2, qt + qs + 12.6, 3.6, { bold: true, color: P.blue, align: 'center', spacing: 0.4 });
    d.text(m.member_no || '—', qx + qs / 2, qt + qs + 19.4, 4.8, { bold: true, color: P.ink, align: 'center' });
    d.text(m.code || '—', qx + qs / 2, qt + qs + 25.4, 4.4, { color: P.ink, align: 'center' });

    /* bandeau inférieur */
    d.rect(x, top + H - 12.8, W, 1.3, P.red);
    d.rrectGrad(x, top + H - 11.5, W, 11.5, R, [0.020, 0.125, 0.282], [0.035, 0.235, 0.494]);
    d.rect(x, top + H - 11.5, W, 5.8, '0.035 0.235 0.494');
    d.text(T('card.issuer_value'), x + 8, top + H - 4.1, 3.3, { color: '0.860 0.920 0.990' });
    d.text(validRange, x + W - 8, top + H - 4.1, 3.5, { bold: true, color: P.white, align: 'right' });
  }

  function cardPremium(member, photoBlob, signatureBlob, lang) {
    member = member || {};
    /* langue de la carte = langue de la demande (celle du téléphone du postulant) */
    var wl = String(lang || member.lang || '').toLowerCase();
    if (!H.LANGS || H.LANGS.indexOf(wl) === -1) wl = '';
    var dict = null;
    function T(k, vars) {
      var s;
      if (dict) { s = dict[k]; if (s === undefined) s = (H.fallback && H.fallback[k]); }
      else s = H.t(k, vars);
      if (s === undefined) s = k;
      if (vars) s = String(s).replace(/\{(\w+)\}/g, function (m, x) { return (vars[x] !== undefined && vars[x] !== null) ? String(vars[x]) : ''; });
      return s;
    }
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
      valid_until: member.valid_until || member.member_valid_until || '',
      card_status: member.card_status || member.member_card_status || 'valid'
    };
    var validRange = dateDot(m.valid_from) + ' – ' + dateDot(m.valid_until);
    var fullName = ((m.first_name || '') + ' ' + (m.last_name || '')).trim() || '—';
    var verifyUrl = 'https://fisa-medical.vercel.app/#/suivi?ref=' + encodeURIComponent(m.reference || '');
    var dictP = (wl && wl !== H.locale && H.loadDict) ? H.loadDict(wl).catch(function () { return null; }) : Promise.resolve(null);
    return Promise.all([photoToJpeg(photoBlob, 35 / 45), signatureToJpeg(signatureBlob), dictP]).then(function (parts) {
      var img = parts[0], sig = parts[1];
      dict = parts[2];
      var d = createDoc();
      if (img) d.addJpeg('Im1', img.bytes, img.w, img.h);
      if (sig) d.addJpeg('Im2', sig.bytes, sig.w, sig.h);

      /* page 1 : aperçu A4 sur fond bleu FISA */
      d.newPage();
      premPageOneBg(d, T);
      premCardLarge(d, m, img, sig, T, validRange, verifyUrl, fullName);

      /* page 2 : recto + verso au format réel, sur fond clair bleuté */
      d.newPage();
      premPageTwoBg(d, T, m, fullName);
      var X = (PW - CARD_W) / 2, rTop = 100, vTop = 306;
      d.text(T('card.recto'), X, rTop - 8, 7.4, { bold: true, color: PREM.blue, spacing: 0.8 });
      d.text(T('card.verso'), X, vTop - 8, 7.4, { bold: true, color: PREM.blue, spacing: 0.8 });
      premRectoReal(d, X, rTop, m, img, fullName, validRange, T, sig);
      premVersoReal(d, X, vTop, m, fullName, validRange, T, verifyUrl);
      premCropMarks(d, X, rTop, CARD_W, CARD_H, 8, PREM.blue);
      premCropMarks(d, X, vTop, CARD_W, CARD_H, 8, PREM.blue);

      return { blob: new Blob([d.build()], { type: 'application/pdf' }), filename: 'carte-membre-' + (m.member_no || 'fisa') + '.pdf' };
    });
  }

  H.FisaPdf = { recap: recap, card: cardPremium, _qr: qrEncode };
})();
