// 数で数える在庫（例：グランドコア）。仕入れた数と値段を設定に入れておき、発行した請求書の明細から売れた数を引いて、月末の在庫を出す
//  設定 stock_buys：{ 事業の番号: [{ name 商品名, m 仕入れた月, qty 数, cost 1つの仕入れ値（税込） }] }
//  請求書の明細の stock_qty：数量と違う数を在庫から引くとき（「一式」でまとめて請求したときなど）だけ入る
import { store } from './store.js';
import { targetMonth } from './logic.js';

const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s・･\-_]/g, '');
// 品名に商品の名前が入っていても、工事や送料の行は数えない（在庫から引く数は 0 から始める）
const WORK = /工事|設置|取付|取り付け|送料|運搬|点検|保守|調査|撤去/;

export function stockBuys() {
  try { return JSON.parse(store.setting('stock_buys') || '{}') || {}; } catch (e) { return {}; }
}
// 「在庫」の画面で入れた「仕入れ」の入庫のうち、仕入れ値が分かっているもの（月次集計の仕入にも、自動で足す）
export const ledgerBuys = (bizId) => store.ledger('stock').filter((r) => r.dir === 'in' && r.why === 'buy' && Number(r.cost) > 0 && Number(r.biz) === Number(bizId))
  .map((r) => ({ name: r.name, m: r.date.slice(0, 7), qty: Number(r.qty), cost: Number(r.cost) }));
export const allNames = () => [...new Set([...Object.values(stockBuys()).flat().map((b) => b.name), ...store.ledger('stock').map((r) => r.name)].filter(Boolean))].sort((a, b) => norm(b).length - norm(a).length);

// 明細の品名から、在庫を数えている商品の名前を探す（なければ空）
export function stockNameOf(itemName) {
  const n = norm(itemName);
  return n ? allNames().find((x) => n.includes(norm(x))) || '' : '';
}
export const defaultStockQty = (itemName, qty) => (!stockNameOf(itemName) || WORK.test(itemName) ? 0 : Math.max(0, Number(qty) || 0));
export const stockQtyOf = (it) => (it.stock_qty != null && it.stock_qty !== '' ? Number(it.stock_qty) || 0 : defaultStockQty(it.name, it.qty));

// 商品ごとの、月ごとに売れた数（下書きは数えない）
function soldOf(name, exceptId) {
  const out = {};
  for (const v of store.db.invoices) {
    if (v.status === 'draft' || v.id === exceptId) continue;
    for (const it of v.items || []) {
      if (stockNameOf(it.name) !== name) continue;
      const q = stockQtyOf(it); if (q) { const m = targetMonth(v); out[m] = (out[m] || 0) + q; }
    }
  }
  return out;
}

// 事業の在庫：goods 商品ごとの月末の数、row 月末の在庫の金額（先に仕入れたものから売れたとして数える）。数える商品がない事業は null
export function countedStock(bizId, exceptId) {
  const buys = [...(stockBuys()[bizId] || []), ...ledgerBuys(bizId)].filter((b) => b.name && b.m && Number(b.qty) > 0);
  if (!buys.length) return null;
  const goods = [], months = new Set();
  for (const name of [...new Set(buys.map((b) => b.name))]) {
    const mine = buys.filter((b) => b.name === name).sort((a, b) => (a.m < b.m ? -1 : 1)), sold = soldOf(name, exceptId);
    mine.forEach((b) => months.add(b.m)); Object.keys(sold).forEach((m) => months.add(m));
    goods.push({ name, buys: mine, sold,
      left: (m) => mine.filter((b) => b.m <= m).reduce((a, b) => a + Number(b.qty), 0) - Object.entries(sold).filter(([k]) => k <= m).reduce((a, [, q]) => a + q, 0),
      value(m) { let n = Math.max(0, this.left(m)), v = 0; for (const b of mine.filter((x) => x.m <= m).reverse()) { const k = Math.min(n, Number(b.qty)); v += k * (Number(b.cost) || 0); n -= k; } return Math.round(v); } });
  }
  const row = {};
  for (const m of months) row[m] = goods.reduce((a, g) => a + g.value(m), 0);
  return { goods, row };
}

/* ---------- 実際の在庫（入庫・出庫の記録と、請求書から） ---------- */
export const IN_WHY = { buy: '仕入れ', back: '貸出・サンプルから戻った', cancel: 'お客様から返品', count: '数え直し（多かった）' };
export const OUT_WHY = { sale: '販売・納品', lend: '貸出・サンプル', ret: '仕入先へ返品', broken: '破損・紛失', count: '数え直し（少なかった）' };
const who = (s) => norm(s).replace(/株式会社|有限会社|合同会社|医療法人|\(株\)|\(有\)|様$|御中$/g, '');
// 在庫を数えている事業（在庫の画面で新しい商品を足すときの入れ先）
export const stockBiz = (name) => {
  const hit = Object.entries(stockBuys()).find(([, l]) => l.some((b) => b.name === name)), led = store.ledger('stock').find((r) => r.name === name);
  return Number(hit ? hit[0] : led ? led.biz : (store.db.businesses.find((b) => /節電/.test(b.name)) || store.businesses()[0]).id);
};
/** 商品1つの、今の在庫と動き。販売の出庫と請求書は、お客様ごとに多いほうだけを数える（同じ物を2回引かない） */
export function physical(name, exceptInvoice) {
  const rows = store.ledger('stock').filter((r) => r.name === name).map((r) => ({ ...r, src: 'hand' }));
  for (const l of Object.values(stockBuys())) for (const b of l) if (b.name === name && b.m && Number(b.qty) > 0) rows.push({ src: 'buy', dir: 'in', why: 'buy', date: b.m + '-01', month: 1, qty: Number(b.qty), cost: Number(b.cost) || 0, name });
  const per = new Map(), at = (k, label) => { if (!per.has(k)) per.set(k, { label, ship: 0, bill: 0, back: 0 }); return per.get(k); };
  for (const v of store.db.invoices) {
    if (v.status === 'draft' || v.id === exceptInvoice) continue;
    const q = (v.items || []).filter((it) => stockNameOf(it.name) === name).reduce((a, it) => a + stockQtyOf(it), 0); if (!q) continue;
    const c = (store.client(v.client_id) || {}).name || '（取引先なし）';
    at(who(c), c).bill += q; rows.push({ src: 'invoice', dir: 'out', why: 'sale', date: v.issue_date, qty: q, to: c, invoice: v.id, number: v.number, name });
  }
  let inn = 0, other = 0;
  for (const r of rows) {
    if (r.src === 'invoice') continue;
    if (r.dir === 'in') inn += Number(r.qty); else if (r.why !== 'sale') other += Number(r.qty); else at(who(r.to), r.to).ship += Number(r.qty);
  }
  const customers = [...per.values()].map((p) => ({ ...p, out: Math.max(p.ship, p.bill), unbilled: Math.max(0, p.ship - p.bill) }));
  const sold = customers.reduce((a, p) => a + p.out, 0);
  const lent = rows.filter((r) => r.why === 'lend').reduce((a, r) => a + Number(r.qty), 0) - rows.filter((r) => r.why === 'back').reduce((a, r) => a + Number(r.qty), 0);
  rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.id || 0) - (a.id || 0)));
  return { name, rows, in: inn, sold, other, left: inn - sold - other, lent, unbilled: customers.filter((p) => p.unbilled > 0), noCost: rows.filter((r) => r.src === 'hand' && r.dir === 'in' && r.why === 'buy' && !(Number(r.cost) > 0)) };
}
// いまの残り（請求書を作る画面で見せる）
// 先に出庫して請求書がまだの分は、これから請求書にできる数なので足し戻す
export function stockLeft(name, exceptId) {
  if (!allNames().includes(name)) return null;
  const g = physical(name, exceptId); return g.left + g.unbilled.reduce((a, p) => a + p.unbilled, 0);
}
