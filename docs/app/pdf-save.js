// 請求書の「印刷」と「PDFで保存」（請求書の画面・一覧・先方の画面で共通）
// PDFは、画面と同じ請求書を文字のまま書き写して作るので、拡大してもにじまず、文字の検索・コピーもできる
import { renderInvoiceDoc } from './doc.js';

const PT = 72 / 96;               // 画面の1px → PDFの単位
const PAGE_W = 794, PAGE_H = 1123; // A4（画面のpx）
const TOP = 45, BOTTOM = PAGE_H - 45;
const FONT = 'GrowInvoicePdf';
const base = new URL('../vendor/pdf/', import.meta.url).href;

/* ---------- 印刷 ---------- */
export function printInvoices(invs) {
  const old = document.getElementById('printArea'); if (old) old.remove();
  const area = document.createElement('div');
  area.id = 'printArea';
  area.innerHTML = invs.map((v) => `<div class="pb">${renderInvoiceDoc(v)}</div>`).join('');
  document.body.appendChild(area);
  document.body.classList.add('printing');
  window.addEventListener('afterprint', () => { document.body.classList.remove('printing'); area.remove(); }, { once: true });
  const imgs = [...area.querySelectorAll('img')].map((i) => (i.decode ? i.decode().catch(() => {}) : null));
  return Promise.all(imgs).then(() => window.print());
}

/* ---------- PDF ---------- */
let kit = null;
export function loadKit() {
  if (!kit) {
    const bytes = async (name) => { const r = await fetch(base + name); if (!r.ok) throw new Error('文字のデータを読み込めませんでした。'); return r.arrayBuffer(); };
    const script = () => new Promise((ok, ng) => {
      if (window.fontkit) { ok(); return; }
      const s = document.createElement('script'); s.src = base + 'fontkit.umd.min.js'; s.onload = ok; s.onerror = () => ng(new Error('PDFを作る部品を読み込めませんでした。')); document.head.appendChild(s);
    });
    kit = (async () => {
      const [lib, regular, bold] = await Promise.all([import(base + 'pdf-lib.esm.min.js'), bytes('invoice-Regular.ttf'), bytes('invoice-Bold.ttf'), script()]);
      for (const [data, weight] of [[regular, '400'], [bold, '700']]) { const f = new FontFace(FONT, data.slice(0), { weight }); await f.load(); document.fonts.add(f); }
      return { lib, regular, bold };
    })().catch((e) => { kit = null; throw e; });
  }
  return kit;
}

const rgba = (c) => { const m = String(c).match(/[\d.]+/g) || []; return { r: +m[0] / 255, g: +m[1] / 255, b: +m[2] / 255, a: m.length > 3 ? +m[3] : 1 }; };

// 印影などの画像を、PDFに入れられる形（PNG）にする
async function pngOf(img) {
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  return c.toDataURL('image/png');
}

/** 請求書（1件〜複数）を1つのPDFにする。戻り値：PDFの中身（Uint8Array） */
export async function buildPdf(invs) {
  const { lib, regular, bold } = await loadKit();
  const { PDFDocument, rgb } = lib;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(window.fontkit);
  const fonts = { 400: await pdf.embedFont(regular, { subset: true }), 700: await pdf.embedFont(bold, { subset: true }) };
  const images = new Map();
  pdf.setTitle(invs.length === 1 ? '請求書 ' + invs[0].number : `請求書 ${invs.length}件`);
  pdf.setCreator('GROW 請求・入金管理');

  const box = document.createElement('div');
  box.className = 'pdf-src'; box.setAttribute('aria-hidden', 'true');
  document.body.appendChild(box);
  try {
    for (const inv of invs) {
      box.innerHTML = renderInvoiceDoc(inv);
      const doc = box.querySelector('.doc');
      await Promise.all([...box.querySelectorAll('img')].map((i) => (i.decode ? i.decode().catch(() => {}) : null)));
      const org = doc.getBoundingClientRect();

      // 途中で切ってはいけない「かたまり」に分ける：見出し・宛名・明細の1行・合計・振込先
      const blocks = [];
      const table = doc.querySelector('.doc-items'), thead = table.querySelector('thead');
      for (const el of doc.children) {
        if (el === table) { blocks.push({ el: thead, head: true }); for (const tr of table.querySelectorAll('tbody tr')) blocks.push({ el: tr, row: true, sec: tr.classList.contains('sec') }); }
        else blocks.push({ el });
      }
      for (const b of blocks) { const r = b.el.getBoundingClientRect(); b.top = r.top - org.top; b.bottom = r.bottom - org.top; }
      const headH = thead.getBoundingClientRect().height;

      let page = pdf.addPage([PAGE_W * PT, PAGE_H * PT]), shift = 0; // shift：このページで、元の位置から上へずらす量
      const Y = (y) => (PAGE_H - (y - org.top - shift)) * PT;
      const X = (x) => (x - org.left) * PT;
      const line = (x1, y1, x2, y2, w, c) => { const k = rgba(c); page.drawLine({ start: { x: X(x1), y: Y(y1) }, end: { x: X(x2), y: Y(y2) }, thickness: w * PT, color: rgb(k.r, k.g, k.b), opacity: k.a }); };

      const drawBox = (el, cs) => {
        const r = el.getBoundingClientRect(), bg = rgba(cs.backgroundColor);
        if (bg.a > 0 && r.width > 0 && r.height > 0) page.drawRectangle({ x: X(r.left), y: Y(r.bottom), width: r.width * PT, height: r.height * PT, color: rgb(bg.r, bg.g, bg.b), opacity: bg.a });
        const cell = /table-cell/.test(cs.display); // 表のマスの線は、マスの境目の真ん中に引かれる
        const bw = (s) => (cs['border' + s + 'Style'] === 'none' ? 0 : parseFloat(cs['border' + s + 'Width']) || 0);
        const off = (w) => (cell ? 0 : w / 2);
        let w;
        if ((w = bw('Top'))) line(r.left, r.top + off(w), r.right, r.top + off(w), w, cs.borderTopColor);
        if ((w = bw('Bottom'))) line(r.left, r.bottom - off(w), r.right, r.bottom - off(w), w, cs.borderBottomColor);
        if ((w = bw('Left'))) line(r.left + off(w), r.top, r.left + off(w), r.bottom, w, cs.borderLeftColor);
        if ((w = bw('Right'))) line(r.right - off(w), r.top, r.right - off(w), r.bottom, w, cs.borderRightColor);
      };
      const drawText = (node, cs) => {
        const text = node.nodeValue; if (!text.trim()) return;
        const size = parseFloat(cs.fontSize), font = fonts[Number(cs.fontWeight) >= 600 ? 700 : 400], k = rgba(cs.color);
        const spaced = cs.letterSpacing !== 'normal' && parseFloat(cs.letterSpacing) !== 0;
        const range = document.createRange();
        let run = null;
        const flush = () => {
          if (run && run.s.trim()) page.drawText(run.s, { x: X(run.x), y: Y(run.top + run.h * (1160 / 1448)), size: size * PT, font, color: rgb(k.r, k.g, k.b), opacity: k.a });
          run = null;
        };
        for (let i = 0; i < text.length;) {
          const ch = String.fromCodePoint(text.codePointAt(i));
          range.setStart(node, i); range.setEnd(node, i + ch.length); i += ch.length;
          const r = range.getClientRects()[0];
          if (!r || r.width === 0) continue;
          const s = /\s/.test(ch) && ch !== '\u3000' ? ' ' : ch;
          if (run && !spaced && Math.abs(r.top - run.top) < 2) run.s += s;
          else { flush(); run = { s, x: r.left, top: r.top, h: r.height }; }
        }
        flush();
      };
      const drawImg = async (el) => {
        if (!el.naturalWidth) return;
        if (!images.has(el.src)) images.set(el.src, await pdf.embedPng(await pngOf(el)));
        const r = el.getBoundingClientRect(), z = Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight), w = el.naturalWidth * z, h = el.naturalHeight * z;
        page.drawImage(images.get(el.src), { x: X(r.left + (r.width - w) / 2), y: Y(r.top + (r.height + h) / 2), width: w * PT, height: h * PT });
      };
      const draw = async (el) => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none') return;
        drawBox(el, cs);
        if (el.tagName === 'IMG') { await drawImg(el); return; }
        for (const n of el.childNodes) { if (n.nodeType === 3) drawText(n, cs); else if (n.nodeType === 1) await draw(n); }
      };
      const tcs = getComputedStyle(table), tr = table.getBoundingClientRect();
      const drawHead = async () => { await draw(thead); const r = thead.getBoundingClientRect(); line(tr.left, r.top, tr.right, r.top, parseFloat(tcs.borderTopWidth) || 1, tcs.borderTopColor); };

      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        // 店舗名の見出しや表の見出しだけがページの下に残らないように、次の行も入るかを見る
        const need = (b.sec || b.head) && blocks[i + 1] && blocks[i + 1].row ? blocks[i + 1].bottom : b.bottom;
        if (need - shift > BOTTOM && b.top - shift > TOP + 1) {
          page = pdf.addPage([PAGE_W * PT, PAGE_H * PT]);
          if (b.row) { shift = (thead.getBoundingClientRect().top - org.top) - TOP; await drawHead(); shift = b.top - TOP - headH; } // 続きのページにも、表の見出しを付ける
          else shift = b.top - TOP;
        }
        if (b.head) await drawHead(); else await draw(b.el);
      }
    }
  } finally { box.remove(); }
  return pdf.save();
}

const clean = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '');
export const pdfName = (invs) => (invs.length === 1
  ? `請求書_${clean(invs[0].corp_name || invs[0].client_name)}_${clean(invs[0].number)}.pdf`
  : `請求書_${invs.length}件_${clean(invs[0].issue_date)}.pdf`);

/** PDFを作って保存する。btn：押したボタン（作っている間、押せないようにする） */
export async function savePdf(invs, btn) {
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'PDFを作っています…'; }
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([await buildPdf(invs)], { type: 'application/pdf' }));
    a.download = pdfName(invs);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return a.download;
  } finally { if (btn) { btn.disabled = false; btn.textContent = label; } }
}

/** 管理画面の「印刷」「PDFで保存」ボタンをつなぐ。getInvs：対象の請求書を返す関数 */
export function wireOutput(printBtn, pdfBtn, getInvs, { isPreview = false, say = () => {} } = {}) {
  printBtn.addEventListener('click', () => {
    const invs = getInvs(); if (!invs.length) return;
    if (isPreview) { say('プレビューの中では印刷できません。本番では、ここで印刷の画面が開きます。', 'warn'); return; }
    printInvoices(invs);
  });
  pdfBtn.addEventListener('click', async () => {
    const invs = getInvs(); if (!invs.length) return;
    if (isPreview) { say('プレビューの中ではファイルを保存できません。本番では、ここでPDFファイルが保存されます。', 'warn'); return; }
    try { const name = await savePdf(invs, pdfBtn); say(`「${name}」を保存しました（パソコンの「ダウンロード」に入ります）。`, 'ok'); }
    catch (e) { say('PDFを作れませんでした。「印刷」を押し、送信先で「PDFに保存」を選んでください。（' + e.message + '）', 'err'); }
  });
}
