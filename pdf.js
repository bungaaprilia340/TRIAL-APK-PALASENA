'use strict';
// Membuat PDF notulensi (kop surat, info forum, absensi, isi, dokumentasi) dengan pdf-lib.
const fs = require('fs');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const W = 595.28, H = 841.89;       // A4
const MX = 52, TOP = 30, BOTTOM = 50, CW = W - MX * 2;
const INK = rgb(0.08, 0.08, 0.08), MUTED = rgb(0.4, 0.4, 0.4), LINE = rgb(0.2, 0.2, 0.2);
const LH = 1.38;

function hariTanggal(t) {
  const d = new Date(`${t}T00:00:00Z`);
  return isNaN(d) ? String(t || '') : d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
const isPng = (b) => b[0] === 0x89 && b[1] === 0x50;

async function buildNotulensiPdf(n, kopPath) {
  const pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const ok = new Set(reg.getCharacterSet());
  // pdf-lib hanya bisa menulis karakter WinAnsi; karakter lain diganti agar tidak error
  const clean = (s) => Array.from(String(s ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    '))
    .map((ch) => (ch === '\n' || ok.has(ch.codePointAt(0)) ? ch : (/\s/.test(ch) ? ' ' : '?'))).join('');

  let kop = null, kopH = 0;
  const kopW = W - 80;
  const kopBytes = Buffer.isBuffer(kopPath) ? kopPath : (kopPath && fs.existsSync(kopPath) ? fs.readFileSync(kopPath) : null);
  if (kopBytes) { kop = await pdf.embedJpg(kopBytes); kopH = (kopW * kop.height) / kop.width; }

  let page, y;
  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - TOP;
    if (kop) { page.drawImage(kop, { x: (W - kopW) / 2, y: y - kopH, width: kopW, height: kopH }); y -= kopH + 12; }
  };
  const ensure = (h) => { if (y - h < BOTTOM) newPage(); };
  newPage();

  const wrapWords = (text, font, size, maxW) => {
    const out = []; let cur = [];
    const w = (s) => font.widthOfTextAtSize(s, size);
    for (let word of text.split(' ')) {
      if (!word) continue;
      while (w(word) > maxW) {                       // kata sangat panjang dipotong
        let k = word.length; while (k > 1 && w(word.slice(0, k)) > maxW) k--;
        if (cur.length) { out.push(cur); cur = []; }
        out.push([word.slice(0, k)]); word = word.slice(k);
      }
      if (cur.length && w(cur.join(' ') + ' ' + word) > maxW) { out.push(cur); cur = [word]; } else cur.push(word);
    }
    if (cur.length) out.push(cur);
    return out.length ? out : [[]];
  };
  const drawWords = (words, x, base, font, size, maxW, justify) => {
    if (justify && words.length > 1) {                 // rata kiri-kanan
      const total = words.reduce((a, s) => a + font.widthOfTextAtSize(s, size), 0);
      const gap = (maxW - total) / (words.length - 1);
      if (gap <= font.widthOfTextAtSize(' ', size) * 3) {
        let cx = x;
        for (const s of words) { page.drawText(s, { x: cx, y: base, size, font, color: INK }); cx += font.widthOfTextAtSize(s, size) + gap; }
        return;
      }
    }
    if (words.length) page.drawText(words.join(' '), { x, y: base, size, font, color: INK });
  };
  const para = (text, o = {}) => {
    const font = o.font || reg, size = o.size || 11, x = o.x ?? MX, w = o.w ?? CW, lh = size * LH;
    const lines = wrapWords(text, font, size, w);
    lines.forEach((words, i) => {
      ensure(lh);
      const base = y - size;
      if (i === 0 && o.bullet) page.drawText(o.bullet, { x: o.bulletX, y: base, size, font: reg, color: INK });
      drawWords(words, x, base, font, size, w, o.justify && i < lines.length - 1);
      y -= lh;
    });
  };
  const heading = (txt) => {
    const size = 12, w = bold.widthOfTextAtSize(txt, size);
    ensure(60); y -= 8;
    const x = (W - w) / 2;
    page.drawText(txt, { x, y: y - size, size, font: bold, color: INK });
    page.drawLine({ start: { x, y: y - size - 2 }, end: { x: x + w, y: y - size - 2 }, thickness: 0.8, color: INK });
    y -= size * 1.5 + 8;
  };

  // ---- Judul
  const judul = String(n.judul || '').replace(/^notulensi\s+/i, '');
  const title = clean(`NOTULENSI ${judul}`.toUpperCase());
  { const size = 13, w = bold.widthOfTextAtSize(title, size), x = (W - w) / 2;
    page.drawText(title, { x, y: y - size, size, font: bold, color: INK });
    page.drawLine({ start: { x, y: y - size - 2 }, end: { x: x + w, y: y - size - 2 }, thickness: 0.8, color: INK });
    y -= size * 1.5 + 8; }

  // ---- Tabel info
  { const LW = 118, CL = 14, pad = 5, size = 11, lh = size * LH, valW = CW - LW - CL - pad;
    const rows = [['Hari, Tanggal', hariTanggal(n.tanggal)], ['Lokasi', n.lokasi], ['Waktu', n.waktu], ['Agenda/Materi', n.agenda]]
      .filter(([, v]) => v).map(([l, v]) => ({ l, lines: wrapWords(clean(v), reg, size, valW) }));
    const hs = rows.map((r) => r.lines.length * lh + 8);
    const total = hs.reduce((a, b) => a + b, 0);
    ensure(total + 10);
    page.drawRectangle({ x: MX, y: y - total, width: CW, height: total, borderColor: LINE, borderWidth: 0.8 });
    let ry = y;
    rows.forEach((r, i) => {
      if (i > 0) page.drawLine({ start: { x: MX, y: ry }, end: { x: MX + CW, y: ry }, thickness: 0.5, color: LINE });
      page.drawText(r.l, { x: MX + pad, y: ry - 4 - size, size, font: reg, color: INK });
      page.drawText(':', { x: MX + LW, y: ry - 4 - size, size, font: reg, color: INK });
      r.lines.forEach((words, k) => drawWords(words, MX + LW + CL, ry - 4 - size - k * lh, reg, size, valW, false));
      ry -= hs[i];
    });
    y -= total + 6; }

  // ---- Absensi
  const nameLines = (s) => clean(s).split('\n').map((l) => l.trim().replace(/^(\d+[.)]|[-*•])\s*/, '')).filter(Boolean);
  const absensi = (Array.isArray(n.absensi) ? n.absensi : []).map((r) => ({ label: clean(r.label), names: nameLines(r.names) })).filter((r) => r.label && r.names.length);
  if (absensi.length) {
    heading('ABSENSI');
    const size = 11, lh = size * LH, LW = 118, colonX = MX + LW, numRight = MX + LW + 34, textX = MX + LW + 38, textW = CW - LW - 38;
    for (const row of absensi) {
      const multi = row.names.length > 1;
      let first = true;
      row.names.forEach((nm, idx) => {
        wrapWords(nm, reg, size, multi ? textW : textW + 22).forEach((words, li) => {
          ensure(lh);
          const base = y - size;
          if (first) { page.drawText(row.label, { x: MX, y: base, size, font: reg, color: INK }); page.drawText(':', { x: colonX, y: base, size, font: reg, color: INK }); first = false; }
          if (multi && li === 0) { const num = `${idx + 1}.`; page.drawText(num, { x: numRight - reg.widthOfTextAtSize(num, size), y: base, size, font: reg, color: INK }); }
          drawWords(words, multi ? textX : textX - 22, base, reg, size, textW, false);
          y -= lh;
        });
      });
      y -= 5;
    }
  }

  // ---- Isi notulensi
  heading('NOTULENSI');
  let prevBlank = true;
  for (const raw of clean(n.isi).split('\n')) {
    const t = raw.trim();
    if (!t) { if (!prevBlank) y -= 6; prevBlank = true; continue; }
    prevBlank = false;
    const indent = raw.match(/^ */)[0].length;
    let m;
    if ((m = t.match(/^[-*•–]\s+(.*)$/))) {
      const lvl = Math.min(3, Math.floor(indent / 2)), x = MX + 24 + lvl * 16;
      para(m[1], { x, w: CW - (x - MX), bullet: '•', bulletX: x - 11, justify: true });
    } else if (/^\d+[.)]\s+/.test(t)) {
      ensure(11 * LH * 2 + 4); y -= 3;
      para(t, { font: bold });
    } else para(t, { justify: true });
  }
  if (n.notulis) { y -= 8; para(clean(`Dicatat oleh: ${n.notulis}`), { size: 9.5, font: reg }); }

  // ---- Dokumentasi
  const fotos = Array.isArray(n.fotos) ? n.fotos : [];
  if (fotos.length) {
    ensure(250);
    heading('DOKUMENTASI');
    const gap = 10, cw2 = (CW - gap) / 2, maxH = 195;
    for (let i = 0; i < fotos.length; i += 2) {
      const imgs = [];
      for (const buf of fotos.slice(i, i + 2)) {
        try { imgs.push(isPng(buf) ? await pdf.embedPng(buf) : await pdf.embedJpg(buf)); } catch { imgs.push(null); }
      }
      const dims = imgs.map((im) => { if (!im) return { w: 0, h: 0 }; const s = Math.min(cw2 / im.width, maxH / im.height); return { w: im.width * s, h: im.height * s }; });
      const rowH = Math.max(10, ...dims.map((d) => d.h));
      ensure(rowH + 10);
      imgs.forEach((im, k) => {
        if (!im) return;
        page.drawImage(im, { x: MX + k * (cw2 + gap) + (cw2 - dims[k].w) / 2, y: y - dims[k].h, width: dims[k].w, height: dims[k].h });
      });
      y -= rowH + 10;
    }
  }

  // ---- Nomor halaman
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const txt = `Halaman ${i + 1} dari ${pages.length}`;
    p.drawText(txt, { x: (W - reg.widthOfTextAtSize(txt, 9)) / 2, y: 26, size: 9, font: reg, color: MUTED });
  });

  pdf.setTitle(clean(`Notulensi ${judul} - ${n.tanggal || ''}`));
  pdf.setAuthor('PALASENA');
  pdf.setCreator('Aplikasi PALASENA');
  return Buffer.from(await pdf.save());
}

module.exports = { buildNotulensiPdf, hariTanggal };
