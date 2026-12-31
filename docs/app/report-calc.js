// 集計の計算（月次集計と年次集計で共通）。年度は4月〜翌3月
import { store } from './store.js';
import { today, nf } from './util.js';
import { bizShares, targetMonth, profitOf, lostAmount } from './logic.js';
import { countedStock, ledgerBuys } from './stock-logic.js';
import { buildKanri } from './kanri-logic.js';

const pad = (n) => String(n).padStart(2, '0');
export const fyOf = (ymd) => (Number(ymd.slice(5, 7)) >= 4 ? Number(ymd.slice(0, 4)) : Number(ymd.slice(0, 4)) - 1);

// 月末の在庫（仕入れ値・税込）と、売れた分の仕入。入れていない月は前の月と同じ在庫として数える。1つも入れていない事業は null
export function stockOf(row, months, cost) {
  const keys = Object.keys(row || {}).filter((m) => row[m] != null && row[m] !== '' && m <= months[11]).sort();
  if (!keys.length) return null;
  const before = keys.filter((m) => m < months[0]).pop();
  let open = before ? Number(row[before]) || 0 : 0;
  const end = [], used = [], entered = [];
  months.forEach((m, i) => {
    const has = keys.includes(m), e = has ? Number(row[m]) || 0 : open;
    used.push(open + cost[i] - e); end.push(e); entered.push(has); open = e;
  });
  return { end, used, entered, last: open };
}

// 仕入のない事業。売上をそのまま粗利に数える（仕入を入れた月があれば、その分は引く）
export const noCost = (b) => /^(コンサル|その他)$/.test(b.name);

/** fy：年度、basis：target 対象月／issue 発行月／paid 入金月、bid：事業（0 は全部） */
export function calcReport(fy, basis = 'target', bid = 0) {
  const td = today();
  const months = [...Array(12).keys()].map((i) => { const mo = 3 + i; return `${fy + Math.floor(mo / 12)}-${pad((mo % 12) + 1)}`; });
  const inMonths = new Set(months);
  const cname = (id) => (store.client(id) || {}).name || '';
  const add = (obj, a, b, v) => { (obj[a] = obj[a] || {})[b] = ((obj[a] || {})[b] || 0) + v; };

  const invs = store.db.invoices.filter((v) => v.status !== 'draft');
  // 売上：事業×月（税込・税抜）、入金：事業×月
  const sales = {}, ex = {}, paid = {}, byClient = {}, unpaidNow = {};
  let noBreak = 0;
  if (basis !== 'paid') for (const r of invs) {
    const m = basis === 'issue' ? String(r.issue_date).slice(0, 7) : targetMonth(r);
    if (!inMonths.has(m)) continue;
    // invoyから取り込んだ請求書は明細がないので、税抜は分からない（税込のまま数える）
    const isInvoy = r.source_ref === 'invoy' && Number(r.tax) === 0;
    if (isInvoy) noBreak++;
    for (const sh of bizShares(r)) { // 同梱した品目を別の事業に数えるときは、事業ごとに分ける
      add(sales, sh.biz, m, sh.total);
      add(ex, sh.biz, m, isInvoy ? sh.total : sh.ex);
      if (bid && sh.biz === bid) add(byClient, cname(r.client_id), m, sh.total);
    }
  }
  // 請求書のない売上（月の合計だけを手で入れたもの・税込）。税抜は分からないので、税込のまま数える
  const jget = (k) => { try { return JSON.parse(store.setting(k) || '{}') || {}; } catch (e) { return {}; } };
  const manualSales = jget('manual_sales'), extraCost = jget('purchase_extra'), fixedCosts = jget('fixed_costs'), stocks = jget('stocks');
  let manualUsed = 0;
  if (basis !== 'paid') for (const [b, row] of Object.entries(manualSales)) for (const [m, v] of Object.entries(row || {})) {
    if (!inMonths.has(m) || !Number(v)) continue;
    add(sales, Number(b), m, Number(v)); add(ex, Number(b), m, Number(v)); manualUsed++;
    if (bid && Number(b) === bid) add(byClient, '（請求書のない売上・月の合計）', m, Number(v));
  }
  for (const v of store.db.invoices) {
    const shares = bizShares(v);
    for (const p of v.payments || []) {
      const m = String(p.paid_date).slice(0, 7);
      if (!inMonths.has(m)) continue;
      for (const sh of shares) { // 入金も、請求額の割合で事業に分ける
        const amt = Math.round(Number(p.amount) * sh.ratio);
        add(paid, sh.biz, m, amt);
        if (basis === 'paid') { add(sales, sh.biz, m, amt); if (bid && sh.biz === bid) add(byClient, cname(v.client_id), m, amt); }
      }
    }
  }
  for (const r of invs) if (r.status !== 'paid' && r.status !== 'lost') for (const sh of bizShares(r)) unpaidNow[sh.biz] = (unpaidNow[sh.biz] || 0) + Math.round((r.total - r.paid_amount) * sh.ratio);

  // 貸し倒れ：回収不可にした請求書の残りの金額を、回収不可にした月の損失として数える
  const lost = {};
  for (const r of invs) { const v = lostAmount(r); if (!v) continue; const m = String(r.lost_at).slice(0, 7); if (inMonths.has(m)) for (const sh of bizShares(r)) add(lost, sh.biz, m, Math.round(v * sh.ratio)); }

  const bizList = bid ? [store.bizOf(bid)] : store.businesses();
  const rowOf = (obj, id) => months.map((m) => (obj[id] || {})[m] || 0);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const label = { target: '対象月（件名の「◯月分」）', issue: '発行月', paid: '入金月（入金額）' }[basis];
  const mLabel = (m) => Number(m.slice(5)) + '月';
  const tot = months.map((m) => bizList.reduce((a, b) => a + ((sales[b.id] || {})[m] || 0), 0));
  const max = Math.max(1, ...tot);
  const clients = Object.entries(byClient).map(([name, row]) => [name, months.map((m) => row[m] || 0)]).sort((a, b) => sum(b[1]) - sum(a[1]));
  const cells = (row) => row.map((v) => `<td class="r${v ? '' : ' zero'}">${v ? nf(v) : '-'}</td>`).join('');
  const mainWord = basis === 'paid' ? '入金額' : '売上（税込）';
  // CBMの仕入（CBMからの請求・税込）と粗利。対象月で集計しているときだけ出す
  // CBM以外の事業の仕入は、月ごとの金額（税込）を手で入れる（設定に保存）
  let purchases = {};
  try { purchases = JSON.parse(store.setting('purchases') || '{}') || {}; } catch (e) { purchases = {}; }
  // 「在庫」の画面で入れた仕入れ（入庫）は、仕入に自動で足す
  const autoBuy = (id, m) => ledgerBuys(id).filter((x) => x.m === m).reduce((a, x) => a + x.qty * x.cost, 0);
  const pd = {};
  for (const b of bizList) {
    if (basis !== 'target') continue;
    // CBMは「卸先別の仕入」（管理表）の金額。管理表に明細のない月は、手で入れた月の合計（税込）を使う
    const kan = b.id === 1 ? buildKanri(fy).totalTax : null;
    const cost = months.map((m, i) => (kan && kan[i]) || (Number((purchases[b.id] || {})[m]) || 0) + autoBuy(b.id, m));
    const sl = rowOf(sales, b.id);
    // カタログ代など（仕入とは別に払うもの）と、毎月の固定費。固定費は、始まりの月から今月までを数える
    const extra = months.map((m) => Number((extraCost[b.id] || {})[m]) || 0);
    const fixed = (Array.isArray(fixedCosts[b.id]) ? fixedCosts[b.id] : []).filter((f) => f && f.name && Number(f.amount))
      .map((f) => ({ name: f.name, row: months.map((m) => (m >= (f.from || '0000-00') && (!f.to || m <= f.to) && m <= td.slice(0, 7) ? Number(f.amount) : 0)) }));
    const fixedSum = months.map((_, i) => fixed.reduce((a, f) => a + f.row[i], 0));
    const bad = rowOf(lost, b.id);
    const hasNet = extra.some((v) => v) || fixed.length > 0 || bad.some((v) => v);
    // 数で数えている商品がある事業は、請求書から逆算した在庫を使う（手で入れた在庫は使わない）
    const counted = countedStock(b.id);
    const stock = stockOf(counted ? counted.row : stocks[b.id], months, cost);
    const free = !stock && noCost(b);
    if (!cost.some((v) => v) && !hasNet && !stock && !(free && sl.some((v) => v))) continue;
    // 月末の在庫を入れている事業は、仕入をそのまま引かず「売れた分の仕入」（前の月の在庫 + 仕入 - 月末の在庫）を引く
    const used = stock ? stock.used : cost;
    const net = months.map((_, i) => (sl[i] || used[i] || extra[i] || fixedSum[i] || bad[i] ? sl[i] - used[i] - extra[i] - fixedSum[i] - bad[i] : null));
    // 在庫を入れた月は、売上か売れた分の仕入のどちらかがあれば粗利を出す。入れていない月は、両方あるときだけ（入れ忘れで利益が大きく見えないように）
    const both = months.map((_, i) => (free ? !!(sl[i] || cost[i]) : stock && stock.entered[i] ? !!(sl[i] || used[i]) : sl[i] > 0 && used[i] > 0));
    const rate = (a, c) => ({ profit: a - c, rate: a ? Math.round((a - c) / a * 1000) / 10 : null });
    pd[b.id] = { free, cost, stock, counted, extra, bad, fixed, fixedSum, hasNet, net, sl,
      prof: months.map((_, i) => (stock || free ? (both[i] ? rate(sl[i], used[i]) : { profit: null, rate: null }) : profitOf(sl[i], cost[i]))),
      year: stock || free ? (both.some((v) => v) ? rate(sum(sl.filter((_, i) => both[i])), sum(used.filter((_, i) => both[i]))) : { profit: null, rate: null })
        : profitOf(sum(sl.filter((_, i) => cost[i] > 0)), sum(cost.filter((_, i) => sl[i] > 0))) };
  }
  // 仕入が入っていないので粗利を出せない月（売上はある）
  const missing = {}, matched = {}, noSales = {}; // noSales：仕入だけ入っていて、売上がまだない月
  if (basis === 'target') for (const b of bizList) {
    const sl = rowOf(sales, b.id), d = pd[b.id];
    missing[b.id] = months.filter((_, i) => sl[i] > 0 && !(d && d.prof[i].profit != null));
    noSales[b.id] = d && !d.stock && !d.free ? months.filter((_, i) => d.cost[i] > 0 && !(sl[i] > 0)) : [];
    matched[b.id] = d ? sum(sl.filter((_, i) => d.prof[i].profit != null)) : 0;
  }
  return { td, fy, basis, bid, months, sales, ex, paid, unpaidNow, noBreak, manualUsed, manualSales, extraCost, fixedCosts, stocks, purchases, autoBuy, pd, bizList, rowOf, sum, label, mLabel, tot, max, clients, cells, mainWord, missing, matched, noSales };
}
