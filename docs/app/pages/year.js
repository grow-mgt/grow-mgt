// 年次集計：GROW全体の1年の成績。事業を押すと、4月〜3月の月ごとの数字が開く
import { store } from '../store.js';
import { go, setBiz, once } from '../nav.js';
import { h, yen, nf, today } from '../util.js';
import { showFlash } from '../ui.js';
import { exportCsv } from '../export.js';
import { stockBuys, ledgerBuys } from '../stock-logic.js';
import { calcReport, stockOf, fyOf } from '../report-calc.js';

const sel = { fy: 0, basis: 'target', open: 0 };
let purchaseOpen = false;
export const openYear = (bid, fy) => { sel.open = bid; if (fy) sel.fy = fy; };
const pct = (v) => (v == null ? '-' : v.toFixed(1) + '%');
const pct1 = (a, b) => (b ? Math.round(a / b * 1000) / 10 : null);
const keep = (root, s) => { const el = root.querySelector(s); once.keepTop = el ? el.getBoundingClientRect().top : null; once.keepSel = s; };
const diffText = (d) => (d > 0 ? '＋' : d < 0 ? '−' : '±') + nf(Math.abs(d)) + '円';

// 事業を開いたときの中身：12か月の表・取引先ごとの内訳・仕入の入力
function detailOf(R) {
  const { td, fy, basis, bid, months, sales, ex, paid, unpaidNow, noBreak, manualUsed, manualSales, extraCost, fixedCosts, stocks, purchases, autoBuy, pd, bizList, rowOf, sum, mLabel, tot, clients, cells, mainWord } = R;
  const showProfit = Object.keys(pd).length > 0, canInput = basis === 'target' && bid && bid !== 1 && store.canEdit();
  const netRows = (id) => { const d = pd[id]; if (!d.hasNet) return ''; const nsum = sum(d.net.map((v) => v || 0)), ssum = sum(d.sl); return `
      ${d.extra.some((v) => v) ? `<tr class="r-sub"><td></td><td class="small muted">その他の費用</td>${cells(d.extra)}<td class="r b">${nf(sum(d.extra))}</td></tr>` : ''}
      ${d.fixed.map((f) => `<tr class="r-sub"><td></td><td class="small muted">${h(f.name)}</td>${cells(f.row)}<td class="r b">${nf(sum(f.row))}</td></tr>`).join('')}
      ${d.bad.some((v) => v) ? `<tr class="r-sub"><td></td><td class="small muted">貸し倒れ</td>${cells(d.bad)}<td class="r b">${nf(sum(d.bad))}</td></tr>` : ''}
      <tr class="r-sub"><td></td><td class="small"><b>純利益</b></td>${d.net.map((v) => `<td class="r b${v == null ? ' zero' : (v < 0 ? ' warn' : '')}">${v == null ? '-' : nf(v)}</td>`).join('')}<td class="r b${nsum < 0 ? ' warn' : ''}">${nf(nsum)}</td></tr>
      <tr class="r-sub"><td></td><td class="small muted">純利益率</td>${d.net.map((v, i) => `<td class="r${v == null || !d.sl[i] ? ' zero' : ''}">${v == null || !d.sl[i] ? '-' : pct(Math.round(v / d.sl[i] * 1000) / 10)}</td>`).join('')}<td class="r b">${ssum ? pct(Math.round(nsum / ssum * 1000) / 10) : '-'}</td></tr>`; };
  const profitRows = (id) => { const { free, cost, stock, counted, prof, year: profYear } = pd[id]; if (!cost.some((v) => v) && !stock && !free) return ''; return `
      <tr class="r-sub"><td></td><td class="small muted">仕入（税込）</td>${cells(cost)}<td class="r b">${nf(sum(cost))}</td></tr>${stock ? `
      <tr class="r-sub"><td></td><td class="small muted">月末の在庫</td>${cells(stock.end.map((v, i) => (months[i] <= td.slice(0, 7) ? v : 0)))}<td class="r b" title="いちばん新しい在庫">${nf(stock.last)}</td></tr>${(counted ? counted.goods : []).map((g) => { const n = months.map((m) => (m <= td.slice(0, 7) && m >= g.buys[0].m ? g.left(m) : null)); return `
      <tr class="r-sub"><td></td><td class="small muted">└ ${h(g.name)}の数</td>${n.map((v) => `<td class="r${v == null ? ' zero' : (v < 0 ? ' warn' : '')}">${v == null ? '-' : nf(v)}</td>`).join('')}<td class="r b${g.left(months[11]) < 0 ? ' warn' : ''}">${nf(g.left(months[11]))}</td></tr>`; }).join('')}
      <tr class="r-sub"><td></td><td class="small muted">売れた分の仕入</td>${cells(stock.used)}<td class="r b">${nf(sum(stock.used))}</td></tr>` : ''}
      <tr class="r-sub"><td></td><td class="small muted">粗利（税込）</td>${prof.map((x) => `<td class="r${x.profit == null ? ' zero' : (x.profit < 0 ? ' warn' : '')}">${x.profit == null ? '-' : nf(x.profit)}</td>`).join('')}<td class="r b">${profYear.profit == null ? '-' : nf(profYear.profit)}</td></tr>
      <tr class="r-sub"><td></td><td class="small muted">利益率</td>${prof.map((x) => `<td class="r${x.rate == null ? ' zero' : ''}">${pct(x.rate)}</td>`).join('')}<td class="r b">${pct(profYear.rate)}</td></tr>`; };

  return `
<div class="table-wrap">
<table class="list report">
  <thead><tr><th>事業</th><th></th>${months.map((m) => `<th class="r">${mLabel(m)}</th>`).join('')}<th class="r">年度合計</th></tr></thead>
  <tbody>
  ${bizList.map((b) => {
    const lines = basis === 'paid' ? [['入金額', rowOf(sales, b.id)]] : [['売上（税込）', rowOf(sales, b.id)], ['売上（税抜）', rowOf(ex, b.id)], ['入金額', rowOf(paid, b.id)]];
    return lines.map(([ln, row], i) => `
      <tr class="${i === 0 ? 'r-top' : 'r-sub'}">
        <td>${i === 0 ? `${h(b.name)}` : ''}</td>
        <td class="small muted">${ln}</td>${cells(row)}<td class="r b">${nf(sum(row))}</td>
      </tr>`).join('')
      + (pd[b.id] ? profitRows(b.id) + netRows(b.id) : '')
      + (basis !== 'paid' ? `<tr class="r-sub"><td></td><td class="small muted">いまの未入金</td><td colspan="12"></td><td class="r ${unpaidNow[b.id] ? 'warn' : ''}">${nf(unpaidNow[b.id] || 0)}</td></tr>` : '');
  }).join('')}
  ${bizList.length > 1 ? `<tr class="r-total"><td>GROW合計</td><td class="small">${mainWord}</td>${tot.map((v) => `<td class="r">${v ? nf(v) : '-'}</td>`).join('')}<td class="r">${nf(sum(tot))}</td></tr>` : ''}
  </tbody>
</table>
</div>
${showProfit ? '<p class="small muted mt">※「仕入」は、CBMはCBMからの請求（「卸先別の仕入」と同じ金額・税込）、ほかの事業は下の「仕入を入力する」で入れた金額（税込）です。「粗利」は 売上（税込）− 仕入（税込）、「利益率」は 粗利 ÷ 売上 です。売上か仕入のどちらかがまだない月は「-」にして、年度合計の粗利にも入れていません。</p>' : ''}
${Object.values(pd).some((d) => d.stock) ? '<p class="small muted mt">※「月末の在庫」を入れている事業は、仕入のかわりに「売れた分の仕入」（前の月の在庫 ＋ 仕入 − 月末の在庫）を引いて、粗利を出しています。年度合計の「月末の在庫」は、いちばん新しい在庫です。商品の数で数えている在庫は、発行した請求書（下書き以外）の明細から自動で引いています。</p>' : ''}
${canInput ? `
<details class="card purchase-in" id="purchaseBox"${purchaseOpen ? ' open' : ''}>
  <summary><b>仕入・費用を入力する</b> <span class="muted small">${bid ? h(store.bizOf(bid).name) + '・月ごとの金額（税込）。入れると、上の表に仕入・粗利・純利益が出ます' : ''}</span></summary>
  <form id="purchaseForm">
    ${bid ? `    <h3 class="pin-h">仕入（税込）${ledgerBuys(bid).length ? ` <span class="muted small">「在庫」の画面で入庫した分（${h(months.filter((m) => autoBuy(bid, m)).map((m) => mLabel(m) + ' ' + nf(autoBuy(bid, m)) + '円').join('、') || 'この年度はなし')}）は自動で足しています。ここには入れないでください</span>` : ''}</h3>
    <div class="purchase-grid">${months.map((m) => `<label>${m.slice(0, 4)}年${mLabel(m)}<input type="text" inputmode="numeric" name="p_${m}" value="${(purchases[bid] || {})[m] ? nf((purchases[bid] || {})[m]) : ''}" placeholder="0"></label>`).join('')}</div>
    <h3 class="pin-h">在庫を数える商品 <span class="muted small">これから仕入れる分は、「節電・節水」の「在庫」で入庫してください（ここと「仕入」には入れません）。売れた数は、請求書を発行すると品名と数量から自動で引きます</span></h3>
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
</div>` : ''}`;

}

// 書き出す表（今までのCSVと同じ並び）
function csvTable(R) {
  const { td, basis, bid, months, sales, ex, paid, pd, bizList, rowOf, sum, mLabel, clients, mainWord } = R;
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

// 仕入・費用の入力を保存する
function mountForm(root, R) {
  const { bid, months, mLabel, purchases, extraCost, manualSales, fixedCosts, stocks } = R;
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
            showFlash('保存しました。'); keep(root, `[data-open="${bid}"]`); go('year');
          }
          catch (err) { showFlash(err.message || '保存できませんでした。', 'err'); }
        });
      }
}

export function yearPage() {
  const fy = sel.fy || fyOf(today()), basis = sel.basis, profitOn = basis === 'target';
  const R = calcReport(fy, basis, 0), P = calcReport(fy - 1, basis, 0), { months, sales, pd, sum, rowOf, mLabel, tot, max, mainWord } = R;
  if (sel.open && !R.bizList.some((b) => b.id === sel.open)) sel.open = 0;
  // 前の年度：今年度に売上がある月の分が、前の年度にも全部そろっているときだけ比べる
  const items = R.bizList.map((b) => {
    const row = rowOf(sales, b.id), before = rowOf(P.sales, b.id), d = pd[b.id], total = sum(row), on = row.map((v) => v > 0);
    const same = total > 0 && on.every((v, i) => !v || before[i] > 0);
    return { b, row, total, d, cost: d ? sum(d.stock ? d.stock.used : d.cost) : 0, profit: d ? d.year.profit : null, rate: d ? d.year.rate : null, miss: R.missing[b.id] || [], noSales: R.noSales[b.id] || [], matched: R.matched[b.id] || 0, diff: same ? total - sum(before.filter((_, i) => on[i])) : null };
  }).sort((a, b) => b.total - a.total);
  const all = sum(tot), withP = items.filter((x) => x.profit != null), profit = withP.reduce((a, x) => a + x.profit, 0), base = withP.reduce((a, x) => a + x.matched, 0);
  const left = all - base, cost = withP.reduce((a, x) => a + x.cost, 0), used = items.filter((x) => x.total > 0), cmp = used.length && used.every((x) => x.diff != null) ? used.reduce((a, x) => a + x.diff, 0) : null;
  const ms = (l) => l.map((m) => Number(m.slice(5))).join('・') + '月';
  const row = (x) => {
    const open = sel.open === x.b.id, none = profitOn && x.total > 0 && x.profit == null;
    return `<section class="yr${open ? ' open' : ''}">
  <button type="button" class="yr-row" data-open="${x.b.id}" aria-expanded="${open}">
    <span class="yr-name"><i class="c${(x.b.id - 1) % 6}"></i>${h(x.b.name)}</span>
    <span class="yr-n"><small>${mainWord}</small><b>${x.total ? nf(x.total) : '-'}</b></span>
    ${profitOn ? `<span class="yr-n"><small>仕入</small>${x.cost ? nf(x.cost) : '-'}</span>
    <span class="yr-n"><small>粗利</small>${none ? '<em>仕入が未入力</em>' : x.profit == null ? '-' : `<b${x.profit < 0 ? ' class="minus"' : ''}>${nf(x.profit)}</b>`}</span>
    <span class="yr-n yr-s"><small>利益率</small>${pct(x.rate)}</span>` : ''}
    <span class="yr-n"><small>前の年度との差</small>${x.diff == null ? '-' : diffText(x.diff)}</span>
  </button>
  ${!none && profitOn && x.miss.length ? `<p class="yr-miss">${ms(x.miss)}は仕入が未入力です。粗利には入れていません。</p>` : ''}
  ${profitOn && x.noSales.length ? `<p class="yr-miss">${ms(x.noSales)}は仕入だけが入っていて、売上がまだありません。粗利には入れていません。</p>` : ''}
  ${open ? `<div class="yr-body">${detailOf(calcReport(fy, basis, x.b.id))}<p class="mt"><button type="button" class="btn small" data-go="${x.b.id}">${h(x.b.name)}の画面を開く</button></p></div>` : ''}
</section>`;
  };
  const html = `
<div class="head-row">
  <h1>年次集計 <span class="muted small">GROW全体・${fy}年度（${fy}年4月〜${fy + 1}年3月）</span></h1>
  <div class="btns">
    <button class="btn small" data-fy="${fy - 1}">← ${fy - 1}年度</button>
    <button class="btn small" data-fy="${fy + 1}">${fy + 1}年度 →</button>
    <button class="btn small" id="csvOut">${store.isPreview ? '表をコピーする' : 'CSVで書き出す'}</button>
  </div>
</div>
<div class="stats">
  <div class="stat"><span>${mainWord}</span><b>${yen(all)}</b></div>
  ${profitOn ? `<div class="stat ok"><span>粗利（税込）</span><b>${withP.length ? yen(profit) : '-'}</b></div>
  <div class="stat"><span>利益率</span><b>${withP.length ? pct(pct1(profit, base)) : '-'}</b></div>` : ''}
  <div class="stat"><span>前の年度との差</span><b>${cmp == null ? '-' : diffText(cmp)}</b>${cmp == null ? '<small class="muted">前の年度の記録が足りません</small>' : '<small class="muted">同じ月どうしで比較</small>'}</div>
</div>
${profitOn && left > 0 ? `<p class="flash warn">粗利と利益率は、仕入が入っている月だけで計算しています。仕入が未入力の売上が<b>${yen(left)}</b>あります。</p>` : ''}
<h2>事業ごと <span class="muted small">押すと、月ごとの数字が開きます</span></h2>
<div class="yrs">${items.map(row).join('')}</div>
<div class="card" style="margin-top:18px">
  <div class="mchart">
    ${months.map((m, i) => `
      <div class="mcol" title="${mLabel(m)} ${yen(tot[i])}">
        <div class="mbar-wrap">${R.bizList.map((b) => { const v = (sales[b.id] || {})[m] || 0; return v ? `<div class="mbar c${(b.id - 1) % 6}" style="height:${Math.round(v / max * 10000) / 100}%" title="${mLabel(m)} ${h(b.name)} ${yen(v)}"></div>` : ''; }).join('')}</div>
        <span class="mlbl">${mLabel(m)}</span>
      </div>`).join('')}
  </div>
  <div class="mlegend">${R.bizList.map((b) => `<span><i class="c${(b.id - 1) % 6}"></i>${h(b.name)}</span>`).join('')}</div>
</div>
<div class="filters">
  <span class="muted small">集計の基準：</span>
  ${Object.entries({ target: '対象月（◯月分）', issue: '発行月', paid: '入金月' }).map(([k, l]) => `<a class="chip${basis === k ? ' on' : ''}" href="#year" data-basis="${k}">${l}</a>`).join('')}
</div>
<p class="small muted">${h(R.label)}で集計した${mainWord}です。下書きは入れていません。${profitOn ? '在庫を数えている事業の「仕入」は、売れた分だけです。コンサルと「その他」は仕入のない事業なので、売上をそのまま粗利に数えています。' : '粗利は、「対象月」を選ぶと出ます。'}</p>`;

  return { title: '年次集計', active: 'year', html, mount(root) {
    const on = (s, fn) => root.querySelectorAll(s).forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); fn(el); }));
    on('[data-fy]', (el) => { sel.fy = Number(el.dataset.fy); go('year'); });
    on('[data-basis]', (el) => { keep(root, '.filters'); sel.basis = el.dataset.basis; go('year'); });
    on('[data-open]', (el) => { const id = Number(el.dataset.open); keep(root, `[data-open="${id}"]`); if (sel.open !== id) purchaseOpen = false; sel.open = sel.open === id ? 0 : id; go('year'); });
    on('[data-go]', (el) => { setBiz(el.dataset.go); go('list'); });
    on('#csvOut', () => exportCsv(csvTable(sel.open ? calcReport(fy, basis, sel.open) : R), `yearly_${fy}_${basis}.csv`));
    if (sel.open) mountForm(root, calcReport(fy, basis, sel.open));
  } };
}
