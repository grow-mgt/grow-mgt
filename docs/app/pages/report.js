// 事業ごとの月次集計（年度は4月〜翌3月）。今までの report.php と同じ画面
import { store } from '../store.js';
import { state, go, setBiz } from '../nav.js';
import { h, yen, nf, today } from '../util.js';
import { showFlash } from '../ui.js';
import { bizShares, targetMonth, profitOf, lostAmount } from '../logic.js';
import { countedStock, stockBuys, ledgerBuys } from '../stock-logic.js';
import { buildKanri } from '../kanri-logic.js';

const sel = { fy: 0, basis: 'target' };
let purchaseOpen = false;
const pad = (n) => String(n).padStart(2, '0');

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

export function reportPage() {
  const td = today();
  const fyNow = Number(td.slice(5, 7)) >= 4 ? Number(td.slice(0, 4)) : Number(td.slice(0, 4)) - 1;
  const fy = sel.fy || fyNow, basis = sel.basis, bid = state.biz;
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
    // CBMは年次集計（卸先別の管理表）の金額。管理表に明細のない月は、手で入れた月の合計（税込）を使う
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
    if (!cost.some((v) => v) && !hasNet && !stock) continue;
    // 月末の在庫を入れている事業は、仕入をそのまま引かず「売れた分の仕入」（前の月の在庫 + 仕入 - 月末の在庫）を引く
    const used = stock ? stock.used : cost;
    const net = months.map((_, i) => (sl[i] || used[i] || extra[i] || fixedSum[i] || bad[i] ? sl[i] - used[i] - extra[i] - fixedSum[i] - bad[i] : null));
    // 在庫を入れた月は、売上か売れた分の仕入のどちらかがあれば粗利を出す。入れていない月は、両方あるときだけ（入れ忘れで利益が大きく見えないように）
    const both = months.map((_, i) => (stock && stock.entered[i] ? !!(sl[i] || used[i]) : sl[i] > 0 && used[i] > 0));
    const rate = (a, c) => ({ profit: a - c, rate: a ? Math.round((a - c) / a * 1000) / 10 : null });
    pd[b.id] = { cost, stock, counted, extra, bad, fixed, fixedSum, hasNet, net, sl,
      prof: months.map((_, i) => (stock ? (both[i] ? rate(sl[i], used[i]) : { profit: null, rate: null }) : profitOf(sl[i], cost[i]))),
      year: stock ? (both.some((v) => v) ? rate(sum(sl.filter((_, i) => both[i])), sum(used.filter((_, i) => both[i]))) : { profit: null, rate: null })
        : profitOf(sum(sl.filter((_, i) => cost[i] > 0)), sum(cost.filter((_, i) => sl[i] > 0))) };
  }
  const showProfit = Object.keys(pd).length > 0;
  const canInput = basis === 'target' && bid && bid !== 1;
  const pct = (v) => (v == null ? '-' : v.toFixed(1) + '%');
  const netRows = (id) => { const d = pd[id]; if (!d.hasNet) return ''; const nsum = sum(d.net.map((v) => v || 0)), ssum = sum(d.sl); return `
      ${d.extra.some((v) => v) ? `<tr class="r-sub"><td></td><td class="small muted">その他の費用</td>${cells(d.extra)}<td class="r b">${nf(sum(d.extra))}</td></tr>` : ''}
      ${d.fixed.map((f) => `<tr class="r-sub"><td></td><td class="small muted">${h(f.name)}</td>${cells(f.row)}<td class="r b">${nf(sum(f.row))}</td></tr>`).join('')}
      ${d.bad.some((v) => v) ? `<tr class="r-sub"><td></td><td class="small muted">貸し倒れ</td>${cells(d.bad)}<td class="r b">${nf(sum(d.bad))}</td></tr>` : ''}
      <tr class="r-sub"><td></td><td class="small"><b>純利益</b></td>${d.net.map((v) => `<td class="r b${v == null ? ' zero' : (v < 0 ? ' warn' : '')}">${v == null ? '-' : nf(v)}</td>`).join('')}<td class="r b${nsum < 0 ? ' warn' : ''}">${nf(nsum)}</td></tr>
      <tr class="r-sub"><td></td><td class="small muted">純利益率</td>${d.net.map((v, i) => `<td class="r${v == null || !d.sl[i] ? ' zero' : ''}">${v == null || !d.sl[i] ? '-' : pct(Math.round(v / d.sl[i] * 1000) / 10)}</td>`).join('')}<td class="r b">${ssum ? pct(Math.round(nsum / ssum * 1000) / 10) : '-'}</td></tr>`; };
  const profitRows = (id) => { const { cost, stock, counted, prof, year: profYear } = pd[id]; if (!cost.some((v) => v) && !stock) return ''; return `
      <tr class="r-sub"><td></td><td class="small muted">仕入（税込）</td>${cells(cost)}<td class="r b">${nf(sum(cost))}</td></tr>${stock ? `
      <tr class="r-sub"><td></td><td class="small muted">月末の在庫</td>${cells(stock.end.map((v, i) => (months[i] <= td.slice(0, 7) ? v : 0)))}<td class="r b" title="いちばん新しい在庫">${nf(stock.last)}</td></tr>${(counted ? counted.goods : []).map((g) => { const n = months.map((m) => (m <= td.slice(0, 7) && m >= g.buys[0].m ? g.left(m) : null)); return `
      <tr class="r-sub"><td></td><td class="small muted">└ ${h(g.name)}の数</td>${n.map((v) => `<td class="r${v == null ? ' zero' : (v < 0 ? ' warn' : '')}">${v == null ? '-' : nf(v)}</td>`).join('')}<td class="r b${g.left(months[11]) < 0 ? ' warn' : ''}">${nf(g.left(months[11]))}</td></tr>`; }).join('')}
      <tr class="r-sub"><td></td><td class="small muted">売れた分の仕入</td>${cells(stock.used)}<td class="r b">${nf(sum(stock.used))}</td></tr>` : ''}
      <tr class="r-sub"><td></td><td class="small muted">粗利（税込）</td>${prof.map((x) => `<td class="r${x.profit == null ? ' zero' : (x.profit < 0 ? ' warn' : '')}">${x.profit == null ? '-' : nf(x.profit)}</td>`).join('')}<td class="r b">${profYear.profit == null ? '-' : nf(profYear.profit)}</td></tr>
      <tr class="r-sub"><td></td><td class="small muted">利益率</td>${prof.map((x) => `<td class="r${x.rate == null ? ' zero' : ''}">${pct(x.rate)}</td>`).join('')}<td class="r b">${pct(profYear.rate)}</td></tr>`; };

  const html = `
<div class="head-row">
  <h1>月次集計 <span class="muted small">${bid ? h(store.bizOf(bid).name) : 'GROW全体'}・${fy}年度（${fy}年4月〜${fy + 1}年3月）</span></h1>
  <div class="btns">
    <button class="btn small" data-fy="${fy - 1}">← ${fy - 1}年度</button>
    <button class="btn small" data-fy="${fy + 1}">${fy + 1}年度 →</button>
    <button class="btn small" id="csvOut">${store.isPreview ? '表をコピーする' : 'CSVで書き出す'}</button>
  </div>
</div>
<div class="filters">
  <span class="muted small">集計の基準：</span>
  ${Object.entries({ target: '対象月（◯月分）', issue: '発行月', paid: '入金月' }).map(([k, l]) => `<a class="chip${basis === k ? ' on' : ''}" href="#report" data-basis="${k}">${l}</a>`).join('')}
</div>

<div class="card">
  <div class="mchart">
    ${months.map((m, i) => `
      <div class="mcol" title="${mLabel(m)} ${yen(tot[i])}">
        <div class="mbar-wrap">${bizList.map((b) => { const v = (sales[b.id] || {})[m] || 0; return v ? `<div class="mbar c${(b.id - 1) % 6}" style="height:${Math.round(v / max * 10000) / 100}%" title="${mLabel(m)} ${h(b.name)} ${yen(v)}"></div>` : ''; }).join('')}</div>
        <span class="mlbl">${mLabel(m)}</span>
      </div>`).join('')}
  </div>
  ${bizList.length > 1 ? `<div class="mlegend">${bizList.map((b) => `<span><i class="c${(b.id - 1) % 6}"></i>${h(b.name)}</span>`).join('')}</div>` : ''}
  <p class="small muted">${h(label)}で集計した${mainWord}です。下書きは入れていません。</p>
</div>

<div class="table-wrap">
<table class="list report">
  <thead><tr><th>事業</th><th></th>${months.map((m) => `<th class="r">${mLabel(m)}</th>`).join('')}<th class="r">年度合計</th></tr></thead>
  <tbody>
  ${bizList.map((b) => {
    const lines = basis === 'paid' ? [['入金額', rowOf(sales, b.id)]] : [['売上（税込）', rowOf(sales, b.id)], ['売上（税抜）', rowOf(ex, b.id)], ['入金額', rowOf(paid, b.id)]];
    return lines.map(([ln, row], i) => `
      <tr class="${i === 0 ? 'r-top' : 'r-sub'}">
        <td>${i === 0 ? `<a href="#report" data-rbiz="${b.id}">${h(b.name)}</a>` : ''}</td>
        <td class="small muted">${ln}</td>${cells(row)}<td class="r b">${nf(sum(row))}</td>
      </tr>`).join('')
      + (pd[b.id] ? profitRows(b.id) + netRows(b.id) : '')
      + (basis !== 'paid' ? `<tr class="r-sub"><td></td><td class="small muted">いまの未入金</td><td colspan="12"></td><td class="r ${unpaidNow[b.id] ? 'warn' : ''}">${nf(unpaidNow[b.id] || 0)}</td></tr>` : '');
  }).join('')}
  ${bizList.length > 1 ? `<tr class="r-total"><td>GROW合計</td><td class="small">${mainWord}</td>${tot.map((v) => `<td class="r">${v ? nf(v) : '-'}</td>`).join('')}<td class="r">${nf(sum(tot))}</td></tr>` : ''}
  </tbody>
</table>
</div>
${showProfit ? '<p class="small muted mt">※「仕入」は、CBMはCBMからの請求（年次集計と同じ金額・税込）、ほかの事業は下の「仕入を入力する」で入れた金額（税込）です。「粗利」は 売上（税込）− 仕入（税込）、「利益率」は 粗利 ÷ 売上 です。売上か仕入のどちらかがまだない月は「-」にして、年度合計の粗利にも入れていません。</p>' : ''}
${Object.values(pd).some((d) => d.stock) ? '<p class="small muted mt">※「月末の在庫」を入れている事業は、仕入のかわりに「売れた分の仕入」（前の月の在庫 ＋ 仕入 − 月末の在庫）を引いて、粗利を出しています。年度合計の「月末の在庫」は、いちばん新しい在庫です。商品の数で数えている在庫は、発行した請求書（下書き以外）の明細から自動で引いています。</p>' : ''}
${canInput ? `
<details class="card purchase-in" id="purchaseBox"${purchaseOpen ? ' open' : ''}>
  <summary><b>仕入・費用を入力する</b> <span class="muted small">${bid ? h(store.bizOf(bid).name) + '・月ごとの金額（税込）。入れると、上の表に仕入・粗利・純利益が出ます' : ''}</span></summary>
  <form id="purchaseForm">
    ${bid ? `    <h3 class="pin-h">仕入（税込）${ledgerBuys(bid).length ? ` <span class="muted small">「在庫」の画面で入庫した分（${h(months.filter((m) => autoBuy(bid, m)).map((m) => mLabel(m) + ' ' + nf(autoBuy(bid, m)) + '円').join('、') || 'この年度はなし')}）は自動で足しています。ここには入れないでください</span>` : ''}</h3>
    <div class="purchase-grid">${months.map((m) => `<label>${m.slice(0, 4)}年${mLabel(m)}<input type="text" inputmode="numeric" name="p_${m}" value="${(purchases[bid] || {})[m] ? nf((purchases[bid] || {})[m]) : ''}" placeholder="0"></label>`).join('')}</div>
    <h3 class="pin-h">在庫を数える商品 <span class="muted small">これから仕入れる分は、上のメニューの「在庫」で入庫してください（ここと「仕入」には入れません）。売れた数は、請求書を発行すると品名と数量から自動で引きます</span></h3>
    <table class="items fixed-in"><thead><tr><th>商品名（請求書の品名に入る言葉）</th><th>仕入れた月</th><th class="w-qty">数</th><th class="w-price">1つの仕入れ値（税込）</th></tr></thead>
    <tbody>${[...(stockBuys()[bid] || []), {}, {}].map((b, i) => `<tr><td><input name="b_name_${i}" value="${h(b.name || '')}" placeholder="例：グランドコア"></td><td><input type="month" name="b_m_${i}" value="${h(b.m || '')}"></td><td><input name="b_qty_${i}" class="r" inputmode="numeric" value="${b.qty ? nf(b.qty) : ''}"></td><td><input name="b_cost_${i}" class="r" inputmode="numeric" value="${b.cost ? nf(b.cost) : ''}"></td></tr>`).join('')}</tbody></table>
    ${(stockBuys()[bid] || []).length ? '' : `<h3 class="pin-h">月末の在庫 <span class="muted small">まとめて仕入れて、売れ残りがある事業だけ（仕入れ値・税込）。在庫が変わった月に入れます。空欄の月は前の月と同じ、売り切れたら 0</span></h3>
    <div class="purchase-grid">${months.map((m) => { const v = (stocks[bid] || {})[m]; return `<label>${m.slice(0, 4)}年${mLabel(m)}<input type="text" inputmode="numeric" name="z_${m}" value="${v == null ? '' : nf(v)}" placeholder="前の月と同じ"></label>`; }).join('')}</div>`}
    <h3 class="pin-h">その他の費用 <span class="muted small">カタログ代・弁護士費用など、仕入とは別に払うもの（税込）</span></h3>
    <div class="purchase-grid">${months.map((m) => `<label>${m.slice(0, 4)}年${mLabel(m)}<input type="text" inputmode="numeric" name="e_${m}" value="${(extraCost[bid] || {})[m] ? nf((extraCost[bid] || {})[m]) : ''}" placeholder="0"></label>`).join('')}</div>
` : ''}
    <h3 class="pin-h">毎月の固定費 <span class="muted small">始まりの月から今月まで、毎月引きます。終わりの月は、やめたときだけ入れます</span></h3>
    <table class="items fixed-in"><thead><tr><th>名前</th><th class="w-price">月額（税込）</th><th>始まりの月</th><th>終わりの月</th></tr></thead>
    <tbody>${[...(Array.isArray(fixedCosts[bid]) ? fixedCosts[bid] : []), {}, {}].map((f, i) => `<tr><td><input name="f_name_${i}" value="${h(f.name || '')}" placeholder="例：経理代行手数料"></td><td><input name="f_amt_${i}" class="r" inputmode="numeric" value="${f.amount ? nf(f.amount) : ''}"></td><td><input type="month" name="f_from_${i}" value="${h(f.from || '')}"></td><td><input type="month" name="f_to_${i}" value="${h(f.to || '')}"></td></tr>`).join('')}</tbody></table>
    ${bid ? `    <h3 class="pin-h">請求書のない売上 <span class="muted small">請求書をアプリに入れていない月の、売上の合計（税込）。請求書がある月は入れないでください（二重になります）</span></h3>
    <div class="purchase-grid">${months.map((m) => `<label>${m.slice(0, 4)}年${mLabel(m)}<input type="text" inputmode="numeric" name="s_${m}" value="${(manualSales[bid] || {})[m] ? nf((manualSales[bid] || {})[m]) : ''}" placeholder="0"></label>`).join('')}</div>` : ''}
    <div class="actions"><button class="btn primary">保存する</button></div>
  </form>
</details>` : ''}
${manualUsed ? '<p class="small muted mt">※請求書をアプリに入れていない月は、「請求書のない売上」として入れた月の合計を売上に数えています（税抜は分からないので、税込の金額のままです）。</p>' : ''}
${noBreak && basis !== 'paid' ? `<p class="small muted mt">※invoyから取り込んだ請求書${noBreak}件は明細（消費税の内訳）がないので、「売上（税抜）」にも税込の金額で入っています。</p>` : ''}

${bid && clients.length ? `
<h2>取引先ごとの内訳 <span class="muted small">${mainWord}</span></h2>
<div class="table-wrap">
<table class="list report">
  <thead><tr><th>取引先</th>${months.map((m) => `<th class="r">${mLabel(m)}</th>`).join('')}<th class="r">年度合計</th></tr></thead>
  <tbody>${clients.map(([name, row]) => `<tr><td>${h(name)}</td>${cells(row)}<td class="r b">${nf(sum(row))}</td></tr>`).join('')}</tbody>
</table>
</div>` : (!bid ? '<p class="small muted mt">事業名を押すと、その事業の取引先ごとの内訳が見られます。</p>' : '')}`;

  // 書き出す表（今までのCSVと同じ並び）
  function table() {
    const out = [['事業', '項目', ...months.map(mLabel), '年度合計']];
    for (const b of bizList) {
      const s = rowOf(sales, b.id); out.push([b.name, mainWord, ...s, sum(s)]);
      if (basis !== 'paid') {
        const e = rowOf(ex, b.id); out.push([b.name, '売上（税抜）', ...e, sum(e)]);
        const p = rowOf(paid, b.id); out.push([b.name, '入金額', ...p, sum(p)]);
        if (pd[b.id]) { const { cost, stock, prof, year: profYear } = pd[b.id]; out.push([b.name, '仕入（税込）', ...cost, sum(cost)]); if (stock) { out.push([b.name, '月末の在庫', ...stock.end.map((v, i) => (months[i] <= td.slice(0, 7) ? v : '')), stock.last]); out.push([b.name, '売れた分の仕入', ...stock.used, sum(stock.used)]); } out.push([b.name, '粗利', ...prof.map((x) => (x.profit == null ? '' : x.profit)), profYear.profit == null ? '' : profYear.profit]); out.push([b.name, '利益率（%）', ...prof.map((x) => (x.rate == null ? '' : x.rate.toFixed(1))), profYear.rate == null ? '' : profYear.rate.toFixed(1)]); const d = pd[b.id]; if (d.hasNet) { if (d.extra.some((v) => v)) out.push([b.name, 'その他の費用', ...d.extra, sum(d.extra)]); for (const f of d.fixed) out.push([b.name, f.name, ...f.row, sum(f.row)]); if (d.bad.some((v) => v)) out.push([b.name, '貸し倒れ', ...d.bad, sum(d.bad)]); out.push([b.name, '純利益', ...d.net.map((v) => (v == null ? '' : v)), sum(d.net.map((v) => v || 0))]); } }
      }
    }
    for (const [name, row] of clients) out.push([store.bizOf(bid).name + '：' + name, mainWord, ...row, sum(row)]);
    return out;
  }

  return {
    title: '月次集計', active: 'report', html,
    mount(root) {
      root.querySelectorAll('[data-fy]').forEach((b) => b.addEventListener('click', () => { sel.fy = Number(b.dataset.fy); go('report'); }));
      root.querySelectorAll('[data-basis]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); sel.basis = a.dataset.basis; go('report'); }));
      root.querySelectorAll('[data-rbiz]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); const f = state.filter, q = state.q; setBiz(a.dataset.rbiz); state.filter = f; state.q = q; go('report'); }));
      const pf = root.querySelector('#purchaseForm');
      if (pf) {
        root.querySelector('#purchaseBox').addEventListener('toggle', (e) => { purchaseOpen = e.target.open; });
        pf.addEventListener('submit', async (e) => {
          e.preventDefault();
          const intOf = (v) => parseInt(String(v).replace(/[^\d-]/g, ''), 10) || 0;
          const grid = (pre, src) => { if (!bid) return src; const cur = { ...(src[bid] || {}) }; for (const m of months) { const v = intOf(pf[pre + '_' + m].value); if (v) cur[m] = v; else delete cur[m]; } return { ...src, [bid]: cur }; };
          const zs = { ...(stocks[bid] || {}) }; // 在庫は、0（売り切れ）と空欄（前の月と同じ）を分けて覚える
          for (const m of months) { if (!pf['z_' + m]) break; const t = pf['z_' + m].value.trim(); if (t === '') delete zs[m]; else zs[m] = Math.max(0, intOf(t)); }
          const by = [];
          for (let i = 0; pf['b_name_' + i]; i++) {
            const name = pf['b_name_' + i].value.trim(), m = pf['b_m_' + i].value, qty = intOf(pf['b_qty_' + i].value), cost = intOf(pf['b_cost_' + i].value);
            if (!name && !m && !qty && !cost) continue;
            if (!name || !m || qty <= 0 || cost <= 0) { showFlash('「在庫を数える商品」は、商品名・仕入れた月・数・仕入れ値を全部入れてください。', 'err'); return; }
            by.push({ name, m, qty, cost });
          }
          const chk = by.length ? null : stockOf(zs, months, months.map((m) => intOf(pf['p_' + m].value))), ng = chk ? chk.used.findIndex((v) => v < 0) : -1;
          if (ng >= 0) { showFlash(mLabel(months[ng]) + 'の在庫が、前の月の在庫と仕入の合計より多くなっています。金額を確かめてください。', 'err'); return; }
          const fx = [];
          for (let i = 0; pf['f_name_' + i]; i++) { const name = pf['f_name_' + i].value.trim(), amount = intOf(pf['f_amt_' + i].value); if (name && amount) fx.push({ name, amount, from: pf['f_from_' + i].value || '', to: pf['f_to_' + i].value || '' }); }
          try {
            await store.saveSettings({ purchases: JSON.stringify(grid('p', purchases)), purchase_extra: JSON.stringify(grid('e', extraCost)), manual_sales: JSON.stringify(grid('s', manualSales)), fixed_costs: JSON.stringify({ ...fixedCosts, [bid]: fx }), stocks: JSON.stringify({ ...stocks, [bid]: zs }), stock_buys: JSON.stringify({ ...stockBuys(), [bid]: by }) });
            showFlash('保存しました。'); go('report');
          }
          catch (err) { showFlash(err.message || '保存できませんでした。', 'err'); }
        });
      }
      root.querySelector('#csvOut').addEventListener('click', async () => {
        if (!store.canExport()) { showFlash('CSVを書き出す権限がありません。必要なときは、権限のある人に頼んでください。', 'err'); return; }
        const t = table();
        if (store.isPreview) {
          // プレビューの中ではファイルを保存できないので、表計算ソフトに貼り付けられる形でコピーする
          try { await navigator.clipboard.writeText(t.map((r) => r.join('\t')).join('\n')); showFlash('表をコピーしました。スプレッドシートやExcelに貼り付けてください。'); }
          catch (err) { showFlash('コピーできませんでした。', 'err'); }
          return;
        }
        const csv = '﻿' + t.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : c)).join(',')).join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `monthly_${fy}_${basis}.csv`; a.click();
        URL.revokeObjectURL(a.href);
      });
    },
  };
}
