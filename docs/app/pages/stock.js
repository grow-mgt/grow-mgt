// 在庫：いま何個あるか。入庫・出庫を入れる（請求書を出した分は自動で引く）
import { store } from '../store.js';
import { go } from '../nav.js';
import { allNames, physical, stockBiz, IN_WHY, OUT_WHY } from '../stock-logic.js';
import { staffList } from './settings.js';
import { h, nf, yen, today, slashDate, isYmd, nowUtc, toIntOrNull } from '../util.js';
import { flash, showFlash, confirmBox, formBox } from '../ui.js';

const ME = 'grow-mgt-stock-who';
const lastWho = () => { try { return localStorage.getItem(ME) || ''; } catch (e) { return ''; } };
const keepWho = (v) => { try { localStorage.setItem(ME, v); } catch (e) { /* 覚えられなくても動く */ } };
const opt = (o, v) => Object.entries(o).filter(([k]) => k !== 'count').map(([k, l]) => `<option value="${k}"${k === v ? ' selected' : ''}>${h(l)}</option>`).join('');
const btns = (label) => `<div class="actions"><button type="button" class="btn" data-close>やめる</button><button class="btn primary">${label}</button></div>`;
const count = (v) => { const n = toIntOrNull(v); if (n == null || n <= 0) throw new Error('数を入れてください（1以上）。'); return n; };
let fresh = 0;

export function stockPage() {
  const goods = allNames().sort().map((n) => physical(n)), edit = store.canEdit();
  const card = (g) => `<section class="card stock-card" data-name="${h(g.name)}">
  <div class="stock-top"><div><h2>${h(g.name)}</h2><div class="stock-now${g.left <= 0 ? ' zero' : ''}"><b>${nf(g.left)}</b> 個</div></div>
    ${edit ? '<div class="btns"><button class="btn ok" data-act="in">＋ 入庫</button><button class="btn primary" data-act="out">− 出庫</button><button class="btn" data-act="count">数え直し</button></div>' : ''}</div>
  <p class="small muted" style="margin:8px 0 0">入庫 ${nf(g.in)} − 販売 ${nf(g.sold)}${g.other ? ` − その他の出庫 ${nf(g.other)}` : ''} ＝ <b>${nf(g.left)}</b>${g.lent > 0 ? `　／　貸出・サンプルに出ている数 ${nf(g.lent)}` : ''}</p>
  ${g.left < 0 ? '<div class="flash err" style="margin:12px 0 0">在庫がマイナスです。入庫の入れ忘れがないか、確かめてください。</div>' : ''}
  ${g.unbilled.length ? `<div class="flash warn" style="margin:12px 0 0">出庫したのに、請求書がまだのものがあります：${g.unbilled.map((p) => `${h(p.label)} ${nf(p.unbilled)}個`).join('、')}</div>` : ''}
  ${g.noCost.length ? `<div class="flash warn" style="margin:12px 0 0">仕入れ値がまだ入っていない入庫が${g.noCost.length}件あります。入れるまで、集計の仕入と在庫には入りません（下の表の「直す」から入れます）。</div>` : ''}
  <h3 class="mini-h">最近の動き</h3>
  <div class="table-wrap cut" data-cut><table class="list small"><thead><tr><th>日付</th><th>動き</th><th class="r">数</th><th>相手・出した先</th><th>担当</th><th>メモ</th><th></th></tr></thead><tbody>
  ${g.rows.map((r) => `<tr><td>${r.month ? h(r.date.slice(0, 7).replace('-', '/')) : h(slashDate(r.date))}</td>
    <td><span class="badge ${r.dir === 'in' ? 'b-paid' : 'b-sent'}">${r.dir === 'in' ? '入庫' : '出庫'}</span> ${h((r.dir === 'in' ? IN_WHY : OUT_WHY)[r.why] || '')}</td>
    <td class="r"><b>${r.dir === 'in' ? '＋' : '−'}${nf(r.qty)}</b></td><td>${h(r.to || '')}</td><td>${h(r.who || '')}</td>
    <td class="muted">${r.src === 'invoice' ? `請求書 <a href="#invoice-${r.invoice}">${h(r.number)}</a> から自動` : r.src === 'buy' ? '年次集計で入れた仕入' : h(r.memo || '')}${r.dir === 'in' && r.why === 'buy' && Number(r.cost) > 0 ? ` <span class="muted">1つ ${yen(r.cost)}</span>` : ''}</td>
    <td class="r">${r.src === 'hand' && edit ? `<button class="btn small" data-fix="${r.id}">直す</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">まだ動きがありません</td></tr>'}
  </tbody></table></div>${g.rows.length > 5 ? `<button type="button" class="btn small mt" data-all>全部見る（${g.rows.length}件）</button>` : ''}</section>`;
  const html = `
<div class="head-row"><h1>在庫</h1>${edit ? '<div class="btns"><button class="btn" id="newGood">＋ 新しい商品を入庫する</button></div>' : ''}</div>
${goods.map(card).join('') || '<div class="empty">在庫を数えている商品は、まだありません。<br>「新しい商品を入庫する」から始めてください。</div>'}
<p class="small muted">請求書を発行すると、品名に商品名が入っている分を自動で引きます。先に「販売・納品」で出庫してあっても、同じお客様の分は2回引きません。<br>貸出・破損・数え直しは、この画面の在庫だけに入ります。集計の在庫は、仕入れの入庫と請求書だけで計算します。</p>`;
  return { title: '在庫', active: 'stock', bizTabs: false, html, mount(root) {
    // ほかの人が入れた分を読み直す（続けて何度も読みに行かない）
    if (Date.now() - fresh > 5000) { fresh = Date.now(); store.refreshLedger().then((c) => { const d = document.getElementById('appDialog'); if (c && location.hash === '#stock' && !(d && d.open)) go('stock'); }).catch(() => {}); }
    root.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => { const n = b.closest('[data-name]').dataset.name; if (b.dataset.act === 'count') recount(n); else move(b.dataset.act, n); }));
    root.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', () => { const r = store.ledger('stock').find((x) => x.id === Number(b.dataset.fix)); if (r) move(r.dir, r.name, r); }));
    root.querySelectorAll('[data-all]').forEach((b) => b.addEventListener('click', () => { b.previousElementSibling.classList.remove('cut'); b.remove(); }));
    const ng = root.querySelector('#newGood'); if (ng) ng.addEventListener('click', () => move('in', ''));
  } };
}

// 保存の直前に、ほかの人の入力を取り込んでから数える
const latest = async (name) => { try { await store.refreshLedger(); } catch (e) { /* 読み直せないときは、今の画面の数で確かめる */ } return allNames().includes(name) ? physical(name) : { left: 0 }; };
const whoField = (v) => `<label>担当<input name="who" list="stWho" value="${h(v)}" autocomplete="off" required><datalist id="stWho">${staffList().map((s) => `<option value="${h(s.name)}">`).join('')}</datalist></label>`;

function move(dir, name, old) {
  const isIn = dir === 'in', fixed = old && old.why === 'count';
  const f = formBox(`<h2 style="margin-top:0">${name ? h(name) + ' の' : '新しい商品の'}${isIn ? '入庫' : '出庫'}${old ? 'を直す' : ''}</h2>
    ${name ? '' : '<label>商品名<input name="name" placeholder="請求書の品名に入る言葉（例：グランドコア）" required></label>'}
    <div class="grid2"><label>日付<input type="date" name="date" value="${h(old ? old.date : today())}" required></label><label>数<input name="qty" inputmode="numeric" value="${old ? old.qty : ''}" autocomplete="off" required></label></div>
    ${fixed ? '' : `<label>${isIn ? '何の入庫ですか' : '何の出庫ですか'}<select name="why">${opt(isIn ? IN_WHY : OUT_WHY, old && old.why)}</select></label>`}
    <label data-to><span>${isIn ? '仕入先・相手' : '出した先'}</span><input name="to" list="stTo" value="${h(old ? old.to || '' : '')}" autocomplete="off"><datalist id="stTo">${[...new Set(store.db.clients.map((c) => c.name))].map((n) => `<option value="${h(n)}">`).join('')}</datalist></label>
    ${isIn && !fixed ? `<label data-cost>1つの仕入れ値（税込）<input name="cost" inputmode="numeric" value="${old && old.cost ? nf(old.cost) : ''}" placeholder="分からなければ空のまま"></label>` : ''}
    ${whoField(old ? old.who || '' : lastWho())}
    <label>メモ<input name="memo" value="${h(old ? old.memo || '' : '')}"></label>
    ${old ? '<p style="margin:10px 0 0"><button type="button" class="btn small danger" data-del>この記録を消す</button></p>' : ''}${btns(old ? '直す' : isIn ? '入庫する' : '出庫する')}`, async (f, close) => {
    const n = name || f.name.value.trim(), qty = count(f.qty.value), why = fixed ? 'count' : f.why.value, to = f.to.value.trim();
    if (!n) throw new Error('商品名を入れてください。');
    if (!isYmd(f.date.value)) throw new Error('日付を入れてください。');
    if (f.date.value > today()) throw new Error('先の日付は入れられません。実際に動いた日に入れてください。');
    if (why === 'sale' && !to) throw new Error('出した先を入れてください。');
    const costText = f.cost && why === 'buy' ? f.cost.value.trim() : '', cost = costText ? toIntOrNull(costText) : 0;
    if (cost == null || cost < 0) throw new Error('仕入れ値を数字で入れてください。');
    const before = await latest(n);
    const row = { ...(old || { led: 'stock', id: store.newId(), client_id: 0, biz: stockBiz(n), created_at: nowUtc() }), name: n, dir, why, date: f.date.value, qty, to, cost: cost || 0, who: f.who.value.trim(), memo: f.memo.value.trim(), updated_at: nowUtc() };
    // 入れたあとの在庫がマイナスになるなら、止める
    const keep = store.db.ledger; store.db.ledger = [...keep.filter((x) => x.id !== row.id), row]; const after = physical(n).left; store.db.ledger = keep;
    if (after < 0 && after < before.left) throw new Error(`在庫が足りません（今の在庫は${nf(before.left)}個です）。`);
    keepWho(row.who); await store.saveLedger(row); close();
    flash(`${n}を${qty}個、${isIn ? '入庫' : '出庫'}${old ? 'の記録として直しました' : 'しました'}。今の在庫は${nf(after)}個です。` + (why === 'sale' && !old && after === before.left ? '（このお客様の分は、請求書ですでに引いてあるので、在庫は変わりません）' : '')); go('stock');
  });
  const sync = () => { const w = f.why ? f.why.value : 'count', c = f.querySelector('[data-cost]'); if (c) c.hidden = w !== 'buy'; f.querySelector('[data-to]').hidden = w === 'count' || w === 'broken'; };
  if (f.why) f.why.addEventListener('change', sync); sync();
  const del = f.querySelector('[data-del]'); if (del) del.addEventListener('click', async () => {
    document.getElementById('appDialog').close();
    if (!(await confirmBox(`この${isIn ? '入庫' : '出庫'}の記録（${slashDate(old.date)}・${nf(old.qty)}個）を消します。元には戻せません。`, '消す'))) return;
    try { await store.deleteLedger(old.id); flash('記録を消しました。'); go('stock'); } catch (e) { showFlash('消せませんでした：' + e.message, 'err'); }
  });
}

function recount(name) {
  const g = physical(name);
  formBox(`<h2 style="margin-top:0">${h(name)} を数え直す</h2><p class="small muted">アプリでは、今 <b>${nf(g.left)}個</b> です。実際に数えた数を入れると、差の分を記録します。</p>
    <label>実際に数えた数<input name="real" inputmode="numeric" autocomplete="off" required></label>${whoField(lastWho())}<label>メモ<input name="memo" placeholder="例：倉庫で数えた"></label>${btns('この数に合わせる')}`, async (f, close) => {
    const real = toIntOrNull(f.real.value); if (real == null || real < 0) throw new Error('数えた数を入れてください。');
    const now = await latest(name), d = real - now.left;
    keepWho(f.who.value.trim());
    if (d) await store.saveLedger({ led: 'stock', id: store.newId(), client_id: 0, biz: stockBiz(name), name, dir: d > 0 ? 'in' : 'out', why: 'count', date: today(), qty: Math.abs(d), to: '', cost: 0, who: f.who.value.trim(), memo: f.memo.value.trim() || `数えた数 ${real}個（アプリでは${now.left}個だった）`, created_at: nowUtc() });
    close(); flash(d ? `在庫を${nf(real)}個に合わせました（差は${d > 0 ? '＋' : '−'}${nf(Math.abs(d))}個）。` : `数は合っていました（${nf(real)}個）。`); go('stock');
  });
}
