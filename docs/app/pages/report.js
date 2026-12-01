// 事業ごとの月次集計（年度は4月〜翌3月）。今までの report.php と同じ画面
import { store } from '../store.js';
import { state, go, setBiz } from '../nav.js';
import { h, yen, nf, today } from '../util.js';
import { showFlash } from '../ui.js';
import { bizShares, targetMonth, profitOf } from '../logic.js';
import { buildKanri } from '../kanri-logic.js';

const sel = { fy: 0, basis: 'target' };
let purchaseOpen = false;
const pad = (n) => String(n).padStart(2, '0');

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
  const manualSales = jget('manual_sales'), extraCost = jget('purchase_extra'), fixedCosts = jget('fixed_costs');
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
  for (const r of invs) if (r.status !== 'paid') for (const sh of bizShares(r)) unpaidNow[sh.biz] = (unpaidNow[sh.biz] || 0) + Math.round((r.total - r.paid_amount) * sh.ratio);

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
  const pd = {};
  for (const b of bizList) {
    if (basis !== 'target') continue;
    // CBMは年次集計（卸先別の管理表）の金額。管理表に明細のない月は、手で入れた月の合計（税込）を使う
    const kan = b.id === 1 ? buildKanri(fy).totalTax : null;
    const cost = months.map((m, i) => (kan && kan[i]) || Number((purchases[b.id] || {})[m]) || 0);
    const sl = rowOf(sales, b.id);
    // カタログ代など（仕入とは別に払うもの）と、毎月の固定費。固定費は、始まりの月から今月までを数える
    const extra = months.map((m) => Number((extraCost[b.id] || {})[m]) || 0);
    const fixed = (Array.isArray(fixedCosts[b.id]) ? fixedCosts[b.id] : []).filter((f) => f && f.name && Number(f.amount))
      .map((f) => ({ name: f.name, row: months.map((m) => (m >= (f.from || '0000-00') && (!f.to || m <= f.to) && m <= td.slice(0, 7) ? Number(f.amount) : 0)) }));
    const fixedSum = months.map((_, i) => fixed.reduce((a, f) => a + f.row[i], 0));
    const hasNet = extra.some((v) => v) || fixed.length > 0;
    if (!cost.some((v) => v) && !hasNet) continue;
    const net = months.map((_, i) => (sl[i] || cost[i] || extra[i] || fixedSum[i] ? sl[i] - cost[i] - extra[i] - fixedSum[i] : null));
    pd[b.id] = { cost, extra, fixed, fixedSum, hasNet, net, sl, prof: months.map((_, i) => profitOf(sl[i], cost[i])), year: profitOf(sum(sl.filter((_, i) => cost[i] > 0)), sum(cost.filter((_, i) => sl[i] > 0))) };
  }
  // カードの経費（カード明細で仕分けたもの。利用月で数える。0 は GROW共通、-1 は経費にしない）
  const card = {}; let cardTodo = 0;
  for (const r of store.db.cardTx || []) {
    const m = String(r.d).slice(0, 7); if (!inMonths.has(m) || r.n === '前回分口座振替金額') continue;
    if (r.biz == null) { cardTodo += r.a; continue; }
    if (r.biz === -1) continue;
    (card[r.biz] = card[r.biz] || {})[m] = ((card[r.biz] || {})[m] || 0) + r.a;
  }
  const cardRow = (id) => months.map((m) => (card[id] || {})[m] || 0);
  const hasCard = Object.keys(card).length > 0;
  // GROW全体の最終利益：売上（税込）− 仕入（税込）− カード経費（事業ごと＋GROW共通）
  const allBiz = store.businesses();
  const costAll = months.map((_, i) => allBiz.reduce((a, b) => a + (pd[b.id] ? pd[b.id].cost[i] : 0), 0));
  const cardAll = months.map((m) => Object.values(card).reduce((a, row) => a + (row[m] || 0), 0));
  const fixRows = (list) => (Array.isArray(list) ? list : []).filter((f) => f && f.name && Number(f.amount))
    .map((f) => ({ name: f.name, row: months.map((m) => (m >= (f.from || '0000-00') && (!f.to || m <= f.to) && m <= td.slice(0, 7) ? Number(f.amount) : 0)) }));
  const commonFixed = fixRows(fixedCosts[0]);
  const commonAll = months.map((_, i) => commonFixed.reduce((a, f) => a + f.row[i], 0));
  const otherAll = months.map((_, i) => allBiz.reduce((a, b) => a + (pd[b.id] ? pd[b.id].extra[i] + pd[b.id].fixedSum[i] : 0), 0));
  const finalRow = months.map((_, i) => tot[i] - costAll[i] - otherAll[i] - commonAll[i] - cardAll[i]);
  const showFinal = !bid && basis === 'target' && (hasCard || commonFixed.length > 0 || Object.keys(pd).length > 0);
  const showProfit = Object.keys(pd).length > 0;
  const canInput = basis === 'target' && bid !== 1; // GROW全体（bid 0）では、どの事業にも分けない固定費だけを入れる
  const pct = (v) => (v == null ? '-' : v.toFixed(1) + '%');
  const netRows = (id) => { const d = pd[id]; if (!d.hasNet) return ''; const nsum = sum(d.net.map((v) => v || 0)), ssum = sum(d.sl); return `
      ${d.extra.some((v) => v) ? `<tr class="r-sub"><td></td><td class="small muted">その他の費用</td>${cells(d.extra)}<td class="r b">${nf(sum(d.extra))}</td></tr>` : ''}
      ${d.fixed.map((f) => `<tr class="r-sub"><td></td><td class="small muted">${h(f.name)}</td>${cells(f.row)}<td class="r b">${nf(sum(f.row))}</td></tr>`).join('')}
      <tr class="r-sub"><td></td><td class="small"><b>純利益</b></td>${d.net.map((v) => `<td class="r b${v == null ? ' zero' : (v < 0 ? ' warn' : '')}">${v == null ? '-' : nf(v)}</td>`).join('')}<td class="r b${nsum < 0 ? ' warn' : ''}">${nf(nsum)}</td></tr>
      <tr class="r-sub"><td></td><td class="small muted">純利益率</td>${d.net.map((v, i) => `<td class="r${v == null || !d.sl[i] ? ' zero' : ''}">${v == null || !d.sl[i] ? '-' : pct(Math.round(v / d.sl[i] * 1000) / 10)}</td>`).join('')}<td class="r b">${ssum ? pct(Math.round(nsum / ssum * 1000) / 10) : '-'}</td></tr>`; };
  const profitRows = (id) => { const { cost, prof, year: profYear } = pd[id]; if (!cost.some((v) => v)) return ''; return `
      <tr class="r-sub"><td></td><td class="small muted">仕入（税込）</td>${cells(cost)}<td class="r b">${nf(sum(cost))}</td></tr>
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
      + (basis === 'target' && card[b.id] ? `<tr class="r-sub"><td></td><td class="small muted">カード経費</td>${cells(cardRow(b.id))}<td class="r b">${nf(sum(cardRow(b.id)))}</td></tr>` : '')
      + (basis !== 'paid' ? `<tr class="r-sub"><td></td><td class="small muted">いまの未入金</td><td colspan="12"></td><td class="r ${unpaidNow[b.id] ? 'warn' : ''}">${nf(unpaidNow[b.id] || 0)}</td></tr>` : '');
  }).join('')}
  ${bizList.length > 1 ? `<tr class="r-total"><td>GROW合計</td><td class="small">${mainWord}</td>${tot.map((v) => `<td class="r">${v ? nf(v) : '-'}</td>`).join('')}<td class="r">${nf(sum(tot))}</td></tr>` : ''}
  ${showFinal ? `
  <tr class="r-sub"><td></td><td class="small muted">仕入の合計（税込）</td>${cells(costAll)}<td class="r b">${nf(sum(costAll))}</td></tr>
  ${otherAll.some((v) => v) ? `<tr class="r-sub"><td></td><td class="small muted">その他の費用・固定費の合計</td>${cells(otherAll)}<td class="r b">${nf(sum(otherAll))}</td></tr>` : ''}
  ${commonFixed.map((f) => `<tr class="r-sub"><td></td><td class="small muted">${h(f.name)}（GROW共通）</td>${cells(f.row)}<td class="r b">${nf(sum(f.row))}</td></tr>`).join('')}
  ${card[0] ? `<tr class="r-sub"><td></td><td class="small muted">カード経費（GROW共通）</td>${cells(cardRow(0))}<td class="r b">${nf(sum(cardRow(0)))}</td></tr>` : ''}
  <tr class="r-sub"><td></td><td class="small muted">カード経費の合計</td>${cells(cardAll)}<td class="r b">${nf(sum(cardAll))}</td></tr>
  <tr class="r-total"><td>最終利益</td><td class="small">売上 − 仕入 − 固定費など − カード経費</td>${finalRow.map((v, i) => `<td class="r${v < 0 ? ' warn' : ''}">${tot[i] || costAll[i] || otherAll[i] || commonAll[i] || cardAll[i] ? nf(v) : '-'}</td>`).join('')}<td class="r${sum(finalRow) < 0 ? ' warn' : ''}">${nf(sum(finalRow))}</td></tr>` : ''}
  </tbody>
</table>
</div>
${showProfit ? '<p class="small muted mt">※「仕入」は、CBMはCBMからの請求（年次集計と同じ金額・税込）、ほかの事業は下の「仕入を入力する」で入れた金額（税込）です。「粗利」は 売上（税込）− 仕入（税込）、「利益率」は 粗利 ÷ 売上 です。売上か仕入のどちらかがまだない月は「-」にして、年度合計の粗利にも入れていません。</p>' : ''}
${showFinal ? `<p class="small muted mt">※「最終利益」は、売上（税込）から、仕入（税込）、各事業のその他の費用（カタログ代など）・毎月の固定費、カード明細で仕分けたカード経費（利用月・税込）を引いた金額です。人件費・家賃など、ここに入れていない経費は含みません。${cardTodo ? `カード明細に未仕分けが ${nf(cardTodo)}円 あり、これは引いていません。` : ''}</p>` : ''}
${canInput ? `
<details class="card purchase-in" id="purchaseBox"${purchaseOpen ? ' open' : ''}>
  <summary><b>仕入・費用を入力する</b> <span class="muted small">${bid ? h(store.bizOf(bid).name) + '・月ごとの金額（税込）。入れると、上の表に仕入・粗利・純利益が出ます' : 'GROW共通・どの事業にも分けない毎月の固定費（経営指導料など）。最終利益から引きます'}</span></summary>
  <form id="purchaseForm">
    ${bid ? `    <h3 class="pin-h">仕入（税込）</h3>
    <div class="purchase-grid">${months.map((m) => `<label>${m.slice(0, 4)}年${mLabel(m)}<input type="text" inputmode="numeric" name="p_${m}" value="${(purchases[bid] || {})[m] ? nf((purchases[bid] || {})[m]) : ''}" placeholder="0"></label>`).join('')}</div>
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
        if (pd[b.id]) { const { cost, prof, year: profYear } = pd[b.id]; out.push([b.name, '仕入（税込）', ...cost, sum(cost)]); out.push([b.name, '粗利', ...prof.map((x) => (x.profit == null ? '' : x.profit)), profYear.profit == null ? '' : profYear.profit]); out.push([b.name, '利益率（%）', ...prof.map((x) => (x.rate == null ? '' : x.rate.toFixed(1))), profYear.rate == null ? '' : profYear.rate.toFixed(1)]); const d = pd[b.id]; if (d.hasNet) { if (d.extra.some((v) => v)) out.push([b.name, 'その他の費用', ...d.extra, sum(d.extra)]); for (const f of d.fixed) out.push([b.name, f.name, ...f.row, sum(f.row)]); out.push([b.name, '純利益', ...d.net.map((v) => (v == null ? '' : v)), sum(d.net.map((v) => v || 0))]); } }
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
          const fx = [];
          for (let i = 0; pf['f_name_' + i]; i++) { const name = pf['f_name_' + i].value.trim(), amount = intOf(pf['f_amt_' + i].value); if (name && amount) fx.push({ name, amount, from: pf['f_from_' + i].value || '', to: pf['f_to_' + i].value || '' }); }
          try {
            await store.saveSettings({ purchases: JSON.stringify(grid('p', purchases)), purchase_extra: JSON.stringify(grid('e', extraCost)), manual_sales: JSON.stringify(grid('s', manualSales)), fixed_costs: JSON.stringify({ ...fixedCosts, [bid]: fx }) });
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
