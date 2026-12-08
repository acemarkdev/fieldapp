// A user manual (Markdown, apps/api/assets/manuals) → a printable A4 PDF: WEM logo, Liberation Sans (Polish letters),
// headings, numbered and bullet lists, tables, and images on consecutive lines as one row with captions. QR codes
// (qr-*.png) float at the right of the text that follows them; a screenshot row is kept to 200 pt high.
// Run: node scripts/manual-pdf.cjs apps/api/assets/manuals/urlopy.md docs/Urlopy-instrukcja.pdf
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const A = path.join(__dirname, '../apps/api/assets');
const md = fs.readFileSync(process.argv[2], 'utf8').replace(/\r/g, '').replace(/\u25b8/g, '\u203a');   // ▸ is not in the font
const OUT = process.argv[3];
const doc = new PDFDocument({ size: 'A4', margins: { top: 40, bottom: 40, left: 44, right: 44 }, info: { Title: 'Urlopy w aplikacji FitAWindow — instrukcja', Author: 'WEM' } });
doc.pipe(fs.createWriteStream(OUT));
doc.registerFont('R', A + '/labels/LiberationSans-Regular.ttf'); doc.registerFont('B', A + '/labels/LiberationSans-Bold.ttf');
const W = doc.page.width - 88, L = 44, PURPLE = '#3a2b72', LINE = '#d9d6e8', FS = 9;
const ensure = (h) => { if (doc.y + h > doc.page.height - 44) doc.addPage(); };
const runs = (t) => t.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((p) => (p.startsWith('**') ? { b: true, t: p.slice(2, -2) } : { b: false, t: p }));
// a line with **bold** parts, wrapped in one flow
function rich(text, x, w, size = FS) {
  const r = runs(text); doc.fontSize(size);
  r.forEach((p, i) => { doc.font(p.b ? 'B' : 'R').fillColor('#1f1a3d'); const o = { width: w, continued: i < r.length - 1, lineGap: 1.5 }; if (i === 0) doc.text(p.t, x, doc.y, o); else doc.text(p.t, o); });
}
const plain = (t) => t.replace(/\*\*/g, '');
// a block floating at the right (the QR codes): text beside it is narrower; rows, tables and headings start below it
let float = { until: 0, w: 0 };
const fw = (w) => (doc.y < float.until ? w - float.w : w);
const clear = () => { if (doc.y < float.until) doc.y = float.until + 6; float = { until: 0, w: 0 }; };
const lines = md.split('\n'); let i = 0;
while (i < lines.length) {
  const l = lines[i].trim();
  if (!l) { i++; continue; }
  if (l.startsWith('# ')) {   // the title band with the logo
    const top = doc.y; doc.font('B').fontSize(15);
    const bh = Math.max(46, doc.heightOfString(l.slice(2), { width: W - 100 }) + 26);
    doc.rect(L, top, W, bh).fill(PURPLE);
    try { doc.image(A + '/labels/wem-logo.jpg', L + W - 70, top + (bh - 32) / 2, { fit: [62, 32] }); } catch (e) { /* no logo */ }
    doc.font('B').fontSize(15).fillColor('#ffffff').text(l.slice(2), L + 14, top + 13, { width: W - 100 });
    doc.y = top + bh + 10; doc.x = L; i++; continue;
  }
  if (l.startsWith('## ')) { clear(); ensure(40); doc.moveDown(0.35); doc.font('B').fontSize(11.5).fillColor(PURPLE).text(l.slice(3), L, doc.y, { width: W }); doc.moveTo(L, doc.y + 1).lineTo(L + W, doc.y + 1).lineWidth(0.6).strokeColor(LINE).stroke(); doc.moveDown(0.3); i++; continue; }
  if (/^\d+\.\s/.test(l)) {
    while (i < lines.length && /^\d+\.\s/.test(lines[i].trim())) { const t = lines[i].trim(), n = t.match(/^(\d+)\./)[1]; ensure(14);
      const y = doc.y; doc.font('B').fontSize(FS).fillColor(PURPLE).text(n + '.', L + 4, y, { width: 14 }); doc.y = y; rich(t.replace(/^\d+\.\s/, ''), L + 18, fw(W - 18)); doc.moveDown(0.1); i++; }
    doc.moveDown(0.25); continue;
  }
  if (/^[-*]\s/.test(l)) {
    while (i < lines.length && /^[-*]\s/.test(lines[i].trim())) { ensure(14); const y = doc.y; doc.font('B').fontSize(FS).fillColor(PURPLE).text('•', L + 6, y, { width: 10 }); doc.y = y; rich(lines[i].trim().slice(2), L + 18, fw(W - 18)); doc.moveDown(0.1); i++; }
    doc.moveDown(0.25); continue;
  }
  if (/^!\[[^\]]*\]\([^)]+\)$/.test(l)) {   // images on consecutive lines: one row, each with its caption
    const imgs = []; while (i < lines.length && /^!\[[^\]]*\]\([^)]+\)$/.test(lines[i].trim())) { const m = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(lines[i].trim()); imgs.push({ cap: m[1], file: A + '/manuals/img/' + m[2] }); i++; }
    // QR codes (qr-*.png) stay small and side by side; screenshots share the full width
    const qr = imgs.every((im) => /[\\/]qr-[^\\/]+$/.test(im.file));
    if (!qr) clear();
    const gap = qr ? 18 : 12; let iw = qr ? 84 : (W - gap * (imgs.length - 1)) / imgs.length;
    let dims = imgs.map((im) => { const o = doc.openImage(im.file); return { w: iw, h: iw * o.height / o.width }; });
    const maxH = 200, tall = Math.max(...dims.map((d) => d.h));
    if (!qr && tall > maxH) { iw = iw * maxH / tall; dims = dims.map((d) => ({ w: iw, h: d.h * maxH / tall })); }
    const rowW = imgs.length * iw + gap * (imgs.length - 1), x0 = qr ? L + W - rowW : L + (W - rowW) / 2;
    doc.font('R').fontSize(7.5); const capH = Math.max(...imgs.map((im) => doc.heightOfString(im.cap, { width: iw })));
    const rowH = Math.max(...dims.map((d) => d.h)) + capH + 6; ensure(rowH); doc.moveDown(0.2);
    const y = doc.y;
    imgs.forEach((im, k) => { const x = x0 + k * (iw + gap);
      doc.image(im.file, x, y, { width: iw }); doc.rect(x, y, iw, dims[k].h).lineWidth(0.6).strokeColor(LINE).stroke();
      doc.font('R').fontSize(7.5).fillColor('#5b5870').text(im.cap, x, y + dims[k].h + 3, { width: iw, align: 'center' }); });
    if (qr) { float = { until: y + rowH, w: rowW + 16 }; doc.y = y; doc.x = L; continue; }   // the text goes on beside it
    doc.y = y + rowH + 4; doc.x = L; continue;
  }
  if (l.startsWith('|')) {
    clear();
    const rows = []; while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())); i++; }
    const head = rows[0], body = rows.slice(2), n = head.length;
    const cw = (n === 2 ? [0.28, 0.72] : n === 3 ? [0.30, 0.20, 0.50] : head.map(() => 1 / n)).map((f) => f * W), pad = 4;
    const rowH = (cells, isHead) => Math.max(...cells.map((c, k) => { doc.font(isHead || k === 0 ? 'B' : 'R').fontSize(FS - 0.5); return doc.heightOfString(plain(c), { width: cw[k] - pad * 2, lineGap: 1.5 }); })) + pad * 2;
    const draw = (cells, isHead) => { const h = rowH(cells, isHead); ensure(h); const y = doc.y; let x = L;
      if (isHead) doc.rect(L, y, W, h).fill('#ecebf6');
      cells.forEach((c, k) => { doc.y = y + pad; if (isHead) doc.font('B').fontSize(FS - 0.5).fillColor(PURPLE).text(plain(c), x + pad, y + pad, { width: cw[k] - pad * 2, lineGap: 1.5 }); else rich(k === 0 && !/\*\*/.test(c) ? '**' + c + '**' : c, x + pad, cw[k] - pad * 2, FS - 0.5); x += cw[k]; });
      doc.moveTo(L, y + h).lineTo(L + W, y + h).lineWidth(0.5).strokeColor(LINE).stroke(); doc.y = y + h; doc.x = L; };
    draw(head, true); body.forEach((r) => draw(r, false)); doc.moveDown(0.45); continue;
  }
  let p = l; i++; while (i < lines.length && lines[i].trim() && !/^(#|\||\d+\.\s|[-*]\s)/.test(lines[i].trim())) { p += ' ' + lines[i].trim(); i++; }
  ensure(20); rich(p, L, fw(W)); doc.moveDown(0.4);
}
doc.end();
