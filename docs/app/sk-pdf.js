// スマート介護のPDF：請求書＋施設ごとの明細書、入居者さんごとのお買い物明細（A4・文字のまま入れるので、拡大してもにじまない）
import { store } from './store.js';
import { loadKit } from './pdf-save.js';
import { half, jpMonth, skBiz, taxOf } from './sk-logic.js';

const MM = 72 / 25.4, W = 210, H = 297;
const n = (v) => Math.round(v).toLocaleString('en-US');
const jd = (d) => `${Number(d.slice(0, 4))}年${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;
const cut = (a, k) => { const o = []; for (let i = 0; i < a.length; i += k) o.push(a.slice(i, i + k)); return o; };

async function pen(title) {
  const { lib, regular, bold } = await loadKit(), { PDFDocument, rgb } = lib;
  const pdf = await PDFDocument.create(); pdf.registerFontkit(window.fontkit);
  pdf.setTitle(title); pdf.setCreator('GROW 請求・入金管理');
  const F = [await pdf.embedFont(regular, { subset: true }), await pdf.embedFont(bold, { subset: true })];
  const g = (c) => (typeof c === 'number' ? rgb(c, c, c) : rgb(...c));
  let page;
  const d = {
    pdf, add() { page = pdf.addPage([W * MM, H * MM]); },
    // 文字：x,y はmm（左上から。yは文字の下の線）。w を渡すと、その幅に入るように文字を小さくする
    text(s, x, y, { size = 9, b = 0, align = 'l', c = 0, w = 0, min = 5, sp = 0 } = {}) {
      s = String(s == null ? '' : s); if (s === '') return;
      const f = F[b ? 1 : 0]; let wd = f.widthOfTextAtSize(s, size) / MM;
      if (w && wd > w) { size = Math.max(min, size * w / wd); wd = f.widthOfTextAtSize(s, size) / MM; while (wd > w && s.length > 1) { s = s.slice(0, -1); wd = f.widthOfTextAtSize(s, size) / MM; } }
      if (sp) { let px = align === 'c' ? x - (wd + sp * ([...s].length - 1)) / 2 : x; for (const ch of s) { page.drawText(ch, { x: px * MM, y: (H - y) * MM, size, font: f, color: g(c) }); px += f.widthOfTextAtSize(ch, size) / MM + sp; } return; }
      page.drawText(s, { x: (align === 'r' ? x - wd : align === 'c' ? x - wd / 2 : x) * MM, y: (H - y) * MM, size, font: f, color: g(c) });
    },
    line(x1, y1, x2, y2, t = 0.2, c = 0, dash) { page.drawLine({ start: { x: x1 * MM, y: (H - y1) * MM }, end: { x: x2 * MM, y: (H - y2) * MM }, thickness: t * MM, color: g(c), ...(dash ? { dashArray: [3, 3] } : {}) }); },
    fill(x, y, w, h, c) { page.drawRectangle({ x: x * MM, y: (H - y - h) * MM, width: w * MM, height: h * MM, color: g(c) }); },
    box(x, y, w, h, t = 0.2) { d.line(x, y, x + w, y, t); d.line(x, y + h, x + w, y + h, t); d.line(x, y, x, y + h, t); d.line(x + w, y, x + w, y + h, t); },
  };
  return d;
}

/* ---------- 請求書＋明細書 ---------- */
const GRAY = 0.85, PER = 31;
function invoicePages(d, p, g, m, issue, due) {
  const L = 14, R = 196, s = store.settings(), debit = g.pay === 'debit', is = m.issuer || {};
  const chunks = cut(g.rows, PER);
  chunks.forEach((rows, pi) => {
    const first = pi === 0, last = pi === chunks.length - 1; d.add();
    d.line(L, 11, R, 11); d.text(debit ? '口座振替通知書兼請求書' : '御請求書', 105, 17.6, { size: 16, b: 1, align: 'c', sp: debit ? 1 : 4 });
    d.line(L, 20.2, R, 20.2, 0.5); d.line(L, 21, R, 21, 0.2);
    d.text(g.to, L + 7, 27, { size: 11, b: 1, w: 100 }); d.text((g.contact || '経理ご担当者') + '　様', L + 7, 32.2, { size: 10.5, b: 1, w: 100 });
    const X = 134;
    d.text('管理番号：', X, 27); d.text(g.no, R, 27, { align: 'r' }); d.text('発行年月日：', X, 31.8); d.text(jd(issue), R, 31.8, { align: 'r' });
    let y;
    if (first) {
      if (g.postal) d.text('〒' + g.postal, L + 7, 41.5); d.text(g.addr, L + 7, 46.2, { w: 100 }); d.text(g.addr2, L + 7, 50.9, { w: 100 });
      d.text('〒' + (is.postal || s.postal), X, 41); d.text(is.addr || s.address, X, 45.4, { w: 62 }); d.text(is.addr2 || '', X, 49.8, { w: 62 });
      d.text(s.company, X, 54.4, { b: 1, size: 9.5 }); d.text('TEL：' + (is.tel || s.tel), X, 58.8); d.text('登録番号 ' + s.reg_no, X, 63.2, { b: 1 });
      if (debit) { d.text('毎度ご利用いただきまして誠にありがとうございます。', L, 59.5); d.text('ご指定の口座より下記のとおり振替させていただきます。', L, 64); } else d.text('下記のとおりご請求申し上げます', L, 64);
      d.text('当月御請求額', L, 70.5, { b: 1 }); d.fill(L, 72, 66, 9, GRAY); d.box(L, 72, 66, 9, 0.5); d.text('¥' + n(g.tax.total), L + 63, 78.8, { size: 15, b: 1, align: 'r' }); d.text('（税込）', L + 67.5, 79.5);
      if (!debit) {
        const bank = String((skBiz() || {}).bank || s.bank || '').trim();
        const bl = /\n/.test(bank) ? bank.split('\n') : (/^(\S+)\s+(\S+支店)\s+(\S+\s+\d+)\s+(.+)$/.exec(bank) || ['', bank]).slice(1);
        const br = bl.length === 4 ? [bl[0] + '　' + bl[1], bl[2], bl[3]] : bl;
        d.text('［振込先］', X, 68.5); d.box(X, 69.8, 62, 4.7 * br.length + 1.6); br.forEach((t, i) => d.text(t, X + 3, 73.6 + i * 4.7, { w: 57 }));
      }
      d.text(debit ? '振替日' : 'お支払期限', L, 88, { b: 1 }); d.text(jd(due), L + 3, 92.6); d.text('（単位：円）', R, 92.6, { align: 'r' });
      y = 94.5;
    } else { d.text(`（${pi + 1}枚目）`, L + 7, 40); y = 44; }
    const cols = [[L, 9], [L + 9, 58], [L + 67, 44], [L + 111, 13], [L + 124, 13], [L + 137, 22], [L + 159, 23]], RH = 4.9;
    d.fill(L, y, R - L, RH, GRAY); ['NO.', '項目', '備考', '税率', '数量', '単価（税抜）', '金額（税抜）'].forEach((t, i) => d.text(t, cols[i][0] + cols[i][1] / 2, y + 3.5, { size: 8.2, b: 1, align: 'c' }));
    const cnt = first ? PER : rows.length;
    for (let i = 0; i < cnt; i++) {
      const yy = y + RH * (i + 1), r = rows[i]; d.text(pi * PER + i + 1, L + 4.5, yy + 3.5, { size: 8.2, align: 'c' });
      if (!r) continue;
      d.text(`スマート介護利用料（${Number(p.ym.slice(5))}月分）${r.rate}%対象`, cols[1][0] + 1, yy + 3.5, { size: 8.2, w: 56 }); d.text(r.name, cols[2][0] + 1, yy + 3.5, { size: 8.2, w: 42 });
      d.text(r.rate + '%', cols[3][0] + 6.5, yy + 3.5, { size: 8.2, align: 'c' }); d.text('1', cols[4][0] + 6.5, yy + 3.5, { size: 8.2, align: 'c' });
      d.text(n(r.amount), cols[5][0] + 21, yy + 3.5, { size: 8.2, align: 'r' }); d.text(n(r.amount), cols[6][0] + 22, yy + 3.5, { size: 8.2, align: 'r' });
    }
    const yb = y + RH * (cnt + 1); for (let i = 0; i <= cnt + 1; i++) d.line(L, y + RH * i, R, y + RH * i); for (const c of cols) d.line(c[0], y, c[0], yb); d.line(R, y, R, yb);
    if (!last) { d.text('次のページに続きます', R, yb + 6, { align: 'r' }); return; }
    let ty = yb + 4; d.text('備考', L + 2, ty + 5); if (!debit) d.text('・振込手数料は貴社にてご負担お願いいたします', L + 8, ty + 10, { size: 8.6 });
    [['小計（8%対象）', g.tax.b8], ['小計（10%対象）', g.tax.b10], ['消費税（8%対象）', g.tax.t8], ['消費税（10%対象）', g.tax.t10], ['税込合計', g.tax.total]].forEach(([t, v], i) => {
      d.text(t, 125, ty + 4); d.text('¥' + n(v), R - 1, ty + 4, { b: 1, align: 'r' }); ty += 5.4; d.line(124, ty, R, ty, i === 4 ? 0.5 : 0.2); });
    d.line(124, ty + 0.8, R, ty + 0.8, 0.2);
  });
}
function statementPages(d, p, g, f, company) {
  const L = 14, R = 196, body = [];
  const days = new Map(); for (const l of f.lines) { if (!days.has(l.date)) days.set(l.date, []); days.get(l.date).push(l); }
  for (const day of [...days.keys()].sort()) {
    const ls = days.get(day), ship = new Map(), rest = []; // 配送料は、同じ日・同じ単価をまとめて最初に出す（今までと同じ）
    for (const l of ls) { if (l.name === '配送料') { const k = l.price + '/' + l.rate; if (ship.has(k)) ship.get(k).qty += l.qty; else ship.set(k, { ...l }); } else rest.push(l); }
    rest.sort((a, b) => (a.slip + a.line < b.slip + b.line ? -1 : 1));
    const all = [...ship.values(), ...rest]; for (const l of all) body.push({ l });
    body.push({ day, q: all.reduce((a, l) => a + l.qty, 0), a: all.reduce((a, l) => a + l.qty * l.price, 0) });
  }
  body.push({ total: 1, q: f.lines.reduce((a, l) => a + l.qty, 0), a: f.tax.base });
  const cols = [[L, 20], [L + 20, 74], [L + 94, 29], [L + 123, 11], [L + 134, 17], [L + 151, 13], [L + 164, 18]], RH = 4.75, P1 = 47, P2 = 54;
  const pages = [body.slice(0, P1), ...cut(body.slice(P1), P2)];
  pages.forEach((rows, pi) => {
    d.add(); let y;
    d.text(`別紙【${jpMonth(p.ym).replace('年', '年').replace('月', '月度')}】スマート介護利用明細書`, L, 16, { size: 11.5, b: 1 }); d.line(L, 17.2, L + 87.5, 17.2, 0.3);
    if (pi === 0) {
      d.text(company, R, 24, { size: 14, b: 1, align: 'r' });
      [['', 'ご利用額（税抜）'], ['8%対象品', n(f.tax.b8)], ['10%対象品', n(f.tax.b10)], ['合計', n(f.tax.base)]].forEach(([a, b], i) => { const yy = 27 + i * 5; if (i === 3) d.fill(134, yy, 62, 5, 0); d.box(134, yy, 62, 5); d.text(a, 135.5, yy + 3.6, { size: 8.6, c: i === 3 ? 1 : 0, b: i === 3 }); d.text(b, 194.5, yy + 3.6, { size: 8.6, align: 'r', b: i === 0 || i === 3, c: i === 3 ? 1 : 0 }); });
      d.line(L, 34.5, 112, 34.5); d.text('運営法人名', L + 1, 39); d.text(g.client, L + 24, 39, { w: 72 }); d.text('注文者', L + 1, 45.2); d.text(f.name, L + 24, 45.2, { w: 72, b: 1 }); d.line(L, 47, 112, 47); d.text('御中', 114, 45.2);
      y = 51;
    } else { d.text(f.name, R, 16, { align: 'r', w: 80 }); y = 20; }
    d.fill(L, y, R - L, RH, 0); ['納品日', '商品名', '備考', '税率', '単価', '数量', '金額'].forEach((t, i) => d.text(t, cols[i][0] + cols[i][1] / 2, y + 3.4, { size: 8.2, c: 1, align: 'c' }));
    rows.forEach((r, i) => {
      const yy = y + RH * (i + 1), by = yy + 3.4, o = { size: 8 };
      if (r.l) {
        const l = r.l; d.text(l.date, L + 10, by, { ...o, align: 'c' }); d.text(l.name.replace(/\s+/g, ' '), cols[1][0] + 1.2, by, { ...o, w: 72 }); d.text(half(l.remark), cols[2][0] + 1, by, { ...o, w: 27.5 });
        d.text(l.rate + '%', cols[3][0] + 5.5, by, { ...o, align: 'c' }); d.text(n(l.price), cols[4][0] + 16, by, { ...o, align: 'r' }); d.text(n(l.qty), cols[5][0] + 12, by, { ...o, align: 'r' }); d.text(n(l.qty * l.price), R - 1, by, { ...o, align: 'r' });
        for (const c of cols.slice(1)) d.line(c[0], yy, c[0], yy + RH, 0.1, 0.65);
        return;
      }
      if (r.total) d.fill(L, yy, R - L, RH, 0); else { d.line(L, yy, R, yy); d.line(L, yy + RH, R, yy + RH); }
      const w = { ...o, b: 1, c: r.total ? 1 : 0 }; d.text(r.total ? '総計' : r.day + ' 集計', L + 1.5, by, w); d.text(n(r.q), cols[5][0] + 12, by, { ...w, align: 'r' }); d.text(n(r.a), R - 1, by, { ...w, align: 'r' });
    });
    d.text(`${pi + 1} / ${pages.length}`, 105, 290, { size: 8, align: 'c' });
  });
}
export async function invoicePdf(p, g, m, { issue, due }) {
  const d = await pen(`請求書 ${g.no}`); invoicePages(d, p, g, m, issue, due);
  for (const f of g.facs) statementPages(d, p, g, f, store.setting('company'));
  return d.pdf.save();
}

/* ---------- 入居者さんごとのお買い物明細（1つの施設につき1つのPDF） ---------- */
const HEAD = [0.91, 0.933, 0.96], INK = [0.2, 0.25, 0.35];
export async function residentPdf(p, g, f) {
  const d = await pen(`入居者様別お買い物明細 ${f.name}`), L = 16, R = 194, company = store.setting('company');
  // 1枚目：施設の方が見る一覧
  const sum = f.people.reduce((a, x) => ({ b8: a.b8 + x.tax.b8, b10: a.b10 + x.tax.b10, t: a.t + x.tax.t8 + x.tax.t10, total: a.total + x.tax.total, n: a.n + x.lines.length }), { b8: 0, b10: 0, t: 0, total: 0, n: 0 });
  const rest = taxOf(f.rest), restN = f.rest.filter((l) => l.qty * l.price !== 0).length, diff = f.tax.total - sum.total - rest.total;
  const rows = f.people.map((x) => ({ a: x.room, b: x.name + ' 様', v: [x.lines.length, x.tax.b8, x.tax.b10, x.tax.t8 + x.tax.t10, x.tax.total] }));
  rows.push({ s: 1, a: '', b: `入居者様 計（${f.people.length}名）`, v: [sum.n, sum.b8, sum.b10, sum.t, sum.total] });
  if (rest.base) rows.push({ a: '', b: '施設で使う物（お名前なし）', v: [restN, rest.b8, rest.b10, rest.t8 + rest.t10, rest.total] });
  if (diff) rows.push({ a: '', b: '消費税の端数の差', v: [null, null, null, null, diff] });
  rows.push({ s: 1, a: '', b: f.name + ' の合計（税込）', v: [null, null, null, null, f.tax.total] });
  const X = [L + 15, L + 88, L + 112, L + 136, L + 154, R - 1], RH = 5;
  cut(rows, 48).forEach((part, pi) => {
    d.add(); d.text('入居者様別 お買い物一覧', L, 16.5, { size: 15, b: 1 }); d.text(jpMonth(p.ym) + '分', L + 68, 16.5, { size: 10 }); d.text(f.name + '　御中', L, 23, { size: 11, b: 1, w: 110 }); d.text(company + '　スマート介護', R, 23, { align: 'r' });
    let y = 26; d.fill(L, y, R - L, 6, HEAD); d.text('部屋', L + 7, y + 4.2, { size: 8.6, b: 1, align: 'c' }); d.text('お名前', X[0], y + 4.2, { size: 8.6, b: 1 });
    ['品目数', '8%対象', '10%対象', '消費税', '合計（税込）'].forEach((t, i) => d.text(t, X[i + 1], y + 4.2, { size: 8.6, b: 1, align: 'r' })); y += 6; d.line(L, y, R, y, 0.4, INK);
    for (const r of part) { if (r.s) d.line(L, y, R, y, 0.4, INK); d.text(r.a, L + 7, y + 3.6, { align: 'c' }); d.text(r.b, X[0], y + 3.6, { b: r.s, w: 62 }); r.v.forEach((v, i) => { if (v != null) d.text(n(v), X[i + 1], y + 3.6, { align: 'r', b: r.s || i === 4 }); }); y += RH; d.line(L, y, R, y, 0.1, 0.8); }
    if (pi) d.text(`${pi + 1}枚目`, R, 16.5, { align: 'r', size: 8 });
  });
  // 2枚目から：1人ずつ。A4に2人分（買った物が多い人は1枚使う）
  const cl = 18, cr = 192, HALF = 15; let slot = 1;
  for (const x of f.people) {
    const ls = [...x.lines].sort((a, b) => (a.date + a.slip + a.line < b.date + b.slip + b.line ? -1 : 1)), parts = ls.length <= HALF ? [ls] : cut(ls, 42);
    parts.forEach((part, pi) => {
      const big = ls.length > HALF; if (big || slot === 1) d.add();
      const top = big || slot === 1 ? 0 : H / 2; if (top) d.line(0, top, W, top, 0.2, 0.55, true); slot = big ? 1 : 1 - slot;
      d.text(jpMonth(p.ym) + '分　お買い物明細' + (parts.length > 1 ? `（${pi + 1}/${parts.length}）` : ''), cl, top + 15); d.text(`${x.room}号室　${x.name} 様`, cl, top + 23, { size: 15, b: 1, w: 118 });
      d.text('合計（税込）', cr, top + 15, { align: 'r' }); d.text('¥' + n(x.tax.total), cr, top + 23, { size: 16, b: 1, align: 'r' });
      let y = top + 27; const c = [cl + 8, cl + 17, cl + 118, cl + 137, cl + 160, cl + 168];
      d.fill(cl, y, cr - cl, 6, HEAD); d.text('日付', c[0], y + 4.2, { size: 8.6, b: 1, align: 'c' }); d.text('品名', c[1], y + 4.2, { size: 8.6, b: 1 }); ['数量', '単価', '金額（税抜）'].forEach((t, i) => d.text(t, c[i + 2], y + 4.2, { size: 8.6, b: 1, align: 'r' })); d.text('税率', c[5], y + 4.2, { size: 8.6, b: 1, align: 'c' });
      y += 6; d.line(cl, y, cr, y, 0.4, INK);
      for (const l of part) { d.text(`${Number(l.date.slice(4, 6))}/${Number(l.date.slice(6))}`, c[0], y + 3.7, { align: 'c' }); d.text(half(l.name).replace(/^[△※]+/, ''), c[1], y + 3.7, { w: 92 }); d.text(n(l.qty), c[2], y + 3.7, { align: 'r' }); d.text(n(l.price), c[3], y + 3.7, { align: 'r' }); d.text(n(l.qty * l.price), c[4], y + 3.7, { align: 'r' }); d.text(l.rate + '%', c[5], y + 3.7, { align: 'c' }); y += 5.2; d.line(cl, y, cr, y, 0.1, 0.8); }
      if (pi === parts.length - 1) d.text(`税抜合計　${n(x.tax.base)}円　／　消費税　${n(x.tax.t8 + x.tax.t10)}円`, cr, y + 5.5, { align: 'r' });
      d.text(f.name, cl, top + (big ? H : H / 2) - 9, { b: 1, w: 120 });
    });
  }
  return d.pdf.save();
}
