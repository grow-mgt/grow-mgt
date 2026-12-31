// 月次集計：選んだ1か月の、事業ごとの売上・仕入・粗利
import { store } from '../store.js';
import { go, setBiz, once } from '../nav.js';
import { h, yen, nf, today } from '../util.js';
import { exportCsv } from '../export.js';
import { calcReport, fyOf } from '../report-calc.js';
import { openYear } from './year.js';

const sel = { ym: '', open: 0 };
const shift = (ym, n) => { const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5)) - 1 + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const jp = (ym) => `${Number(ym.slice(0, 4))}年${Number(ym.slice(5))}月`;
const pct = (v) => (v == null ? '-' : v.toFixed(1) + '%');
const diff = (d) => (d > 0 ? '＋' : d < 0 ? '−' : '±') + nf(Math.abs(d)) + '円';

// その月の、事業ごとの数字
function monthOf(ym, R = calcReport(fyOf(ym + '-01'), 'target', 0)) {
  const i = R.months.indexOf(ym);
  return R.bizList.map((b) => {
    const d = R.pd[b.id], sales = R.rowOf(R.sales, b.id)[i], cost = d ? (d.stock ? d.stock.used : d.cost)[i] : 0, p = d ? d.prof[i] : { profit: null, rate: null };
    return { b, sales, cost, profit: p.profit, rate: p.rate, paid: R.rowOf(R.paid, b.id)[i], net: d && d.hasNet && p.profit != null ? d.net[i] : null };
  });
}
// はじめに開く月：半分より多い事業の売上が入っている、いちばん新しい月（今月まで）
function firstMonth() {
  const now = today().slice(0, 7), fy = fyOf(today());
  for (const y of [fy, fy - 1]) { const R = calcReport(y, 'target', 0); const act = R.bizList.map((b) => R.rowOf(R.sales, b.id)).filter((r) => r.some((v) => v > 0));
    for (let i = 11; i >= 0; i--) if (R.months[i] <= now && act.length && act.filter((r) => r[i] > 0).length * 2 > act.length) return R.months[i]; }
  return now;
}

export function reportPage() {
  const ym = sel.ym || (sel.ym = firstMonth()), rows = monthOf(ym), before = monthOf(shift(ym, -1));
  const add = (l, k) => l.reduce((a, x) => a + (x[k] || 0), 0), known = rows.filter((x) => x.profit != null);
  const sales = add(rows, 'sales'), last = add(before, 'sales'), profit = add(known, 'profit'), base = add(known, 'sales'), miss = rows.filter((x) => x.sales > 0 && x.profit == null);
  const list = [...rows].sort((a, b) => b.sales - a.sales);
  const clientsOf = (id) => { const R = calcReport(fyOf(ym + '-01'), 'target', id), i = R.months.indexOf(ym); return R.clients.map(([n, r]) => [n, r[i]]).filter(([, v]) => v).sort((a, b) => b[1] - a[1]); };
  const row = (x) => {
    const open = sel.open === x.b.id, cs = open ? clientsOf(x.b.id) : [];
    return `<section class="yr${open ? ' open' : ''}">
  <button type="button" class="yr-row" data-open="${x.b.id}" aria-expanded="${open}">
    <span class="yr-name"><i class="c${(x.b.id - 1) % 6}"></i>${h(x.b.name)}</span>
    <span class="yr-n"><small>売上（税込）</small><b>${x.sales ? nf(x.sales) : '-'}</b></span>
    <span class="yr-n"><small>仕入</small>${x.cost ? nf(x.cost) : '-'}</span>
    <span class="yr-n"><small>粗利</small>${x.profit != null ? `<b${x.profit < 0 ? ' class="minus"' : ''}>${nf(x.profit)}</b>` : x.sales > 0 ? '<em>仕入が未入力</em>' : '-'}</span>
    <span class="yr-n yr-s"><small>利益率</small>${pct(x.rate)}</span>
    <span class="yr-n"><small>この月の入金</small>${x.paid ? nf(x.paid) : '-'}</span>
  </button>
  ${open ? `<div class="yr-body">${x.net != null ? `<p>固定費などの費用も引いた利益は <b>${yen(x.net)}</b> です。</p>` : ''}
    ${cs.length ? `<table class="list small"><thead><tr><th>取引先</th><th class="r">売上（税込）</th></tr></thead><tbody>${cs.map(([n, v]) => `<tr><td>${h(n)}</td><td class="r">${nf(v)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">この月の売上はまだありません。</p>'}
    <div class="btns mt"><button type="button" class="btn small" data-go="${x.b.id}">${h(x.b.name)}の画面を開く</button><button type="button" class="btn small" data-year="${x.b.id}">1年分の数字${x.b.id === 1 ? '' : '・仕入の入力'}</button></div></div>` : ''}
</section>`;
  };
  const html = `
<div class="head-row">
  <h1>月次集計 <span class="muted small">GROW全体</span></h1>
  <div class="btns"><button class="btn small" id="csvOut">${store.isPreview ? '表をコピーする' : 'CSVで書き出す'}</button></div>
</div>
<div class="mpick"><button class="btn" data-ym="${shift(ym, -1)}" aria-label="前の月">←</button><b>${jp(ym)}分</b><button class="btn" data-ym="${shift(ym, 1)}" aria-label="次の月">→</button><input type="month" id="ymIn" value="${ym}" aria-label="月を選ぶ"></div>
<div class="stats">
  <div class="stat"><span>売上（税込）</span><b>${yen(sales)}</b></div>
  <div class="stat ok"><span>粗利（税込）</span><b>${known.length ? yen(profit) : '-'}</b></div>
  <div class="stat"><span>利益率</span><b>${base ? pct(Math.round(profit / base * 1000) / 10) : '-'}</b></div>
  <div class="stat"><span>前の月との売上の差</span><b>${last ? diff(sales - last) : '-'}</b></div>
</div>
${miss.length ? `<p class="flash warn">${miss.map((x) => h(x.b.name)).join('・')}は、この月の仕入が未入力です。粗利と利益率には入れていません。</p>` : ''}
<h2>事業ごと <span class="muted small">押すと、取引先ごとの売上が開きます</span></h2>
<div class="yrs">${list.map(row).join('')}</div>
<p class="small muted">請求書の件名の「◯月分」で集計しています。下書きは入れていません。「この月の入金」は、入金日がこの月のものです。</p>`;
  return { title: '月次集計', active: 'report', html, mount(root) {
    const on = (s, fn) => root.querySelectorAll(s).forEach((el) => el.addEventListener('click', () => fn(el)));
    on('[data-ym]', (el) => { sel.ym = el.dataset.ym; go('report'); });
    root.querySelector('#ymIn').addEventListener('change', (e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { sel.ym = e.target.value; go('report'); } });
    on('[data-open]', (el) => { const id = Number(el.dataset.open); once.keepTop = el.getBoundingClientRect().top; once.keepSel = `[data-open="${id}"]`; sel.open = sel.open === id ? 0 : id; go('report'); });
    on('[data-go]', (el) => { setBiz(el.dataset.go); go('list'); });
    on('[data-year]', (el) => { const id = Number(el.dataset.year); openYear(id, fyOf(ym + '-01')); once.keepTop = 130; once.keepSel = `[data-open="${id}"]`; go('year'); });
    on('#csvOut', () => exportCsv([['事業', '売上（税込）', '仕入（税込）', '粗利', '利益率（%）', '入金額'], ...list.map((x) => [x.b.name, x.sales, x.cost || '', x.profit == null ? '' : x.profit, x.rate == null ? '' : x.rate.toFixed(1), x.paid])], `monthly_${ym}.csv`));
  } };
}
