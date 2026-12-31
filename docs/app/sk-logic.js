// スマート介護：ジョインテックスの仕入データ（豊岡コード・CSV）から、請求書・明細書・入居者さんごとの明細を作る
import { store } from './store.js';
import { calcInvoice } from './logic.js';
import { nowUtc, randomToken, endOfNextMonth, addDays } from './util.js';

const COLS = ['date', 'ordered', 'code', 'to1', 'to2', 'staff', 'slip', 'line', 'item_code', 'name', 'part', 'qty', 'remark', 'price', 'price_in', 'cost', 'rate', 'reduced', 'list_price', 'corp', 'order_no'];
const KEEP = ['date', 'code', 'to1', 'to2', 'slip', 'line', 'name', 'qty', 'remark', 'price', 'cost', 'rate', 'corp'];
export const half = (s) => String(s == null ? '' : s).normalize('NFKC').replace(/\s+/g, ' ').trim();
const key = (s) => half(s).toUpperCase().replace(/[^0-9A-Z一-龠ぁ-んァ-ヶ]/g, '');
const num = (v) => { const n = Number(String(v == null ? '' : v).replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
const roundTax = (x) => (x < 0 ? -Math.floor(-x + 0.5) : Math.floor(x + 0.5 + 1e-9)); // 消費税は四捨五入（今までの請求書と同じ）
const round = (x) => Math.round(x);

/* ---------- 事業・対応表 ---------- */
export const skBiz = () => store.db.businesses.find((b) => /^スマート介護/.test(b.name)) || null;
export function master() { try { const m = JSON.parse(store.setting('sk_master') || 'null'); return m && m.type === 'grow-sk-master' ? m : null; } catch (e) { return null; } }
export const saveMaster = (m) => store.saveSetting('sk_master', JSON.stringify(m));
export function readMaster(text) {
  let m; try { m = JSON.parse(text); } catch (e) { throw new Error('対応表のファイルを読めませんでした。「スマート介護_取引先の対応表.json」を選んでください。'); }
  if (!m || m.type !== 'grow-sk-master' || !Array.isArray(m.groups) || !Array.isArray(m.facs)) throw new Error('対応表のファイルではないようです。「スマート介護_取引先の対応表.json」を選んでください。');
  return m;
}

/* ---------- ファイルを読む ---------- */
function csvRows(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ''));
}
export function parseFile(buf) {
  const rows = csvRows(new TextDecoder('shift_jis').decode(buf));
  const good = rows.filter((r) => r.length === COLS.length && /^\d{8}$/.test(r[0]));
  const head = rows.length && !/^\d{8}$/.test(rows[0][0]) && rows[0].length === COLS.length ? 1 : 0; // 1行目が見出しのときだけ、読み飛ばす
  if (good.length && good.length < rows.length - head) throw new Error(`読めない行が${rows.length - head - good.length}行あります（ファイルが途中で切れているかもしれません）。取り込みを止めました。ダウンロードし直してください。`);
  if (!good.length) throw new Error('このファイルは読めませんでした。ジョインテックスの「仕入データダウンロード」で、データ種別「豊岡コード」・形式「CSV」を選んで取ったファイルを使ってください。');
  const all = good.map((r) => { const o = {}; COLS.forEach((c, i) => { if (KEEP.includes(c)) o[c] = r[i]; }); o.qty = num(o.qty); o.price = num(o.price); o.cost = num(o.cost); o.rate = round(num(o.rate) * 100); return o; });
  const noCode = all.filter((l) => l.code.trim() === '');
  if (noCode.some((l) => l.qty * l.price !== 0)) throw new Error('施設の番号がないのに、金額が入っている行があります。取り込みを止めました。ファイルを取り直してください。');
  const lines = all.filter((l) => l.code.trim() !== '');
  const yms = [...new Set(lines.map((l) => l.date.slice(0, 6)))];
  if (yms.length !== 1) throw new Error('2つ以上の月が混ざっています（' + yms.map((y) => y.slice(0, 4) + '年' + Number(y.slice(4)) + '月').join('・') + '）。1か月ずつダウンロードしてください。');
  const odd = lines.find((l) => l.rate !== 8 && l.rate !== 10);
  if (odd) throw new Error('消費税が8%・10%ではない行があります（' + half(odd.name) + '）。取り込みを止めました。');
  return { ym: yms[0].slice(0, 4) + '-' + yms[0].slice(4), lines, sum: round(lines.reduce((a, l) => a + l.qty * l.price, 0)), ownCost: round(noCode.reduce((a, l) => a + l.qty * l.cost, 0)) };
}

/* ---------- 読んだ月を残す（あとからPDFを作り直せるように） ---------- */
export function months() { try { return JSON.parse(store.setting('sk_months') || '[]'); } catch (e) { return []; } }
export async function saveMonth(data) {
  const text = JSON.stringify({ ym: data.ym, sum: data.sum, ownCost: data.ownCost, keep: KEEP, rows: data.lines.map((l) => KEEP.map((k) => l[k])) });
  await store.putBlob('sk-' + data.ym, text);
  const list = months().filter((m) => m.ym !== data.ym).concat([{ ym: data.ym, rows: data.lines.length, sum: data.sum, at: nowUtc() }]).sort((a, b) => (a.ym < b.ym ? 1 : -1));
  await store.saveSetting('sk_months', JSON.stringify(list));
}
export async function loadMonth(ym) {
  const text = await store.getBlob('sk-' + ym);
  if (!text) return null;
  const d = JSON.parse(text);
  return { ym: d.ym, sum: d.sum, ownCost: d.ownCost || 0, lines: d.rows.map((r) => Object.fromEntries(d.keep.map((k, i) => [k, r[i]]))) };
}

/* ---------- 日付 ---------- */
export const lastDay = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
export const dueTransfer = (ym) => endOfNextMonth(ym + '-01');
export function dueDebit(ym) { // 口座振替は翌月26日。土日なら次の月曜
  const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m, 26)).toISOString().slice(0, 10), w = new Date(d + 'T00:00:00Z').getUTCDay();
  return w === 6 ? addDays(d, 2) : w === 0 ? addDays(d, 1) : d;
}
export const jpMonth = (ym) => `${Number(ym.slice(0, 4))}年${Number(ym.slice(5))}月`;

/* ---------- 請求先ごとに分ける ---------- */
export function taxOf(lines) {
  let b8 = 0, b10 = 0;
  for (const l of lines) { const a = l.qty * l.price; if (l.rate === 8) b8 += a; else b10 += a; }
  b8 = round(b8); b10 = round(b10);
  const t8 = roundTax(b8 * 0.08), t10 = roundTax(b10 * 0.1);
  return { b8, b10, t8, t10, base: b8 + b10, total: b8 + b10 + t8 + t10 };
}
/** 対応表にまだない施設に、どの請求先が合いそうかを考える */
function guess(m, code, l) {
  const names = [l.to2, l.to1, l.to1 + l.to2].map(key).filter((x) => x.length > 3);
  const hit = (m.labels || []).find((x) => names.includes(key(x.name)) || names.includes(key(x.short)));
  if (hit) return { ...hit, sure: true };
  const same = [...new Set(m.facs.filter((f) => f.corp && f.corp === l.corp).map((f) => f.no))];
  return { no: same.length === 1 ? same[0] : '', name: half(l.to2 && !/^指定先/.test(l.to2) ? l.to2 : l.to1) || code, sort: 'Z', sure: false, choices: same };
}
export const residentOf = (remark) => { // 備考の「101ﾔﾏﾀﾞﾀﾛｳ」→ 部屋番号と名前
  const g = /^(\d{3})(\D{2,})$/.exec(half(remark).replace(/\s/g, ''));
  return g && !/ニュウキョシャ|ニチヨウヒン/.test(g[2]) ? { room: g[1], name: g[2] } : null;
};
export function plan(data, m) {
  const facs = new Map(), unknown = [];
  for (const l of data.lines) { if (!facs.has(l.code)) facs.set(l.code, []); facs.get(l.code).push(l); }
  const groups = new Map();
  for (const [code, lines] of facs) {
    const f = m.facs.find((x) => x.code === code), g = f && m.groups.find((x) => x.no === f.no);
    if (!g) { unknown.push({ code, lines, title: half(lines[0].to1 + ' ' + lines[0].to2), base: taxOf(lines).base, guess: guess(m, code, lines[0]), corp: lines[0].corp }); continue; }
    if (!groups.has(g.no)) groups.set(g.no, { ...g, facs: [] });
    const people = new Map(), rest = [];
    for (const l of lines) { const r = residentOf(l.remark); if (!r) { rest.push(l); continue; } const k = r.room + r.name; if (!people.has(k)) people.set(k, { ...r, lines: [] }); people.get(k).lines.push(l); }
    groups.get(g.no).facs.push({ ...f, lines, rest, tax: taxOf(lines), people: [...people.values()].sort((a, b) => (a.room + a.name < b.room + b.name ? -1 : 1)).map((p) => ({ ...p, tax: taxOf(p.lines) })) });
  }
  const list = [...groups.values()].sort((a, b) => (a.no < b.no ? -1 : 1));
  for (const g of list) {
    g.facs.sort((a, b) => ((a.sort || '') + a.code < (b.sort || '') + b.code ? -1 : 1));
    const all = g.facs.flatMap((f) => f.lines);
    g.tax = taxOf(all); g.cost = round(all.reduce((a, l) => a + l.qty * l.cost, 0)); g.people = g.facs.reduce((a, f) => a + f.people.length, 0);
    // 請求書の行：施設ごと・税率ごとに1行
    g.rows = g.facs.flatMap((f) => [[8, f.tax.b8], [10, f.tax.b10]].filter(([rate, v]) => v !== 0 || (rate === 10 && f.tax.b8 === 0)).map(([rate, v]) => ({ name: f.short || f.name, rate, amount: v }))).filter((r) => r.amount !== 0);
  }
  const base = list.reduce((a, g) => a + g.rows.reduce((x, r) => x + r.amount, 0), 0), missing = unknown.reduce((a, u) => a + u.base, 0);
  const days = data.lines.map((l) => l.date).sort();
  return { ym: data.ym, from: days[0], to: days[days.length - 1], groups: list.filter((g) => g.rows.length), unknown, base, missing, fileSum: data.sum, ok: base + missing === data.sum && !unknown.length,
    total: list.reduce((a, g) => a + g.tax.total, 0), cost: list.reduce((a, g) => a + g.cost, 0) };
}

/* ---------- 請求書として登録する ---------- */
export const refOf = (ym, no) => `sk:${ym}:${no}`;
export const registered = (ym, no) => store.db.invoices.find((v) => v.source_ref === refOf(ym, no)) || null;
export async function register(p, { issue, dueT, dueD }) {
  const out = { made: 0, redone: 0, kept: 0, clients: 0 };
  for (const g of p.groups) {
    const ref = refOf(p.ym, g.no), old = registered(p.ym, g.no);
    if (old && (old.status !== 'draft' || Number(old.total) === g.tax.total)) { out.kept++; continue; } // 送付済・入金済は決して書き換えない
    const biz = skBiz();
    let c = store.db.clients.find((x) => x.name === g.client && Number(x.business_id) === biz.id) || store.db.clients.find((x) => x.name === g.client);
    if (!c) {
      c = { id: store.newId() + 5000 + out.clients, name: g.client, honorific: '御中', contact: '', email: '', cc: '', postal: g.postal || '', address: [g.addr, g.addr2].filter(Boolean).join('\n'), payer_kana: '', memo: '', created_at: nowUtc(),
        group_name: '', corp_name: '', representative: '', billing_method: '', sheet_note: '', source: 'sk', price_rule: '', price_rule_amount: 0, business_id: biz.id };
      await store.saveClient(c); out.clients++;
    }
    const base = old ? old.id : store.newId();
    // 今までの取り込みと同じ持ち方：税率ごとに1行・税込（1円もずれないように、四捨五入したあとの税込の金額を入れる）
    const items = [[8, g.tax.b8 + g.tax.t8], [10, g.tax.b10 + g.tax.t10]].filter(([, v]) => v !== 0)
      .map(([rate, v], i) => ({ id: base + 1 + i, name: `スマート介護利用料（${rate}%対象）`, qty: 1, unit: '式', price: v, tax_rate: rate, amount: v, product_id: null, item_date: '', ship_to: '' }));
    const calc = calcInvoice(items, false, 'include');
    const inv = old || { id: base, number: `SK${p.ym.slice(2, 4)}${p.ym.slice(5)}-${g.no}`, notes: '', withholding: 0, withholding_amount: 0, token: randomToken(), status: 'draft', sent_at: null, opened_at: null, open_count: 0, paid_at: null, paid_amount: 0,
      created_at: nowUtc(), source_ref: ref, business_id: biz.id, tax_mode: 'include', incomplete: 0, payments: [], events: [] };
    Object.assign(inv, { client_id: c.id, title: `スマート介護利用料 ${jpMonth(p.ym)}分${g.sub ? `（${g.sub}）` : ''}`, issue_date: issue, due_date: g.pay === 'debit' ? dueD : dueT, items, subtotal: calc.subtotal, tax: calc.tax, total: calc.total });
    store.logEvent(inv, old ? 'edit' : 'create', 'ジョインテックスのデータから' + (old ? '作り直し' : '下書きを作成') + '（管理番号 ' + g.no + '）');
    await store.saveInvoice(inv);
    if (old) out.redone++; else out.made++;
  }
  return out;
}

export const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim();
export const invoiceFile = (p, g, issue) => `【${g.no}】${issue.replace(/-/g, '')}${g.pay === 'debit' ? '請求書兼口座振替通知書' : '請求書'}_${safe(g.to)}.pdf`;
export const residentFile = (p, f) => `入居者様別お買い物明細_${jpMonth(p.ym)}_${safe(f.name)}.pdf`;
