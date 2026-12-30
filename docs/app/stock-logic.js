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
const allNames = () => [...new Set(Object.values(stockBuys()).flat().map((b) => b.name))].sort((a, b) => norm(b).length - norm(a).length);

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
  const buys = (stockBuys()[bizId] || []).filter((b) => b.name && b.m && Number(b.qty) > 0);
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

// いまの残り（請求書を作る画面で見せる）
export function stockLeft(name, exceptId) {
  for (const id of Object.keys(stockBuys())) { const g = (countedStock(id, exceptId) || { goods: [] }).goods.find((x) => x.name === name); if (g) return g.left('9999-12'); }
  return null;
}
