// 物件・駐車場：どの物件を管理しているか、駐車場がどこまで空いているか
import { store } from '../store.js';
import { go } from '../nav.js';
import { targetMonth } from '../logic.js';
import { h, nf, yen, today, slashDate, isYmd, addDays, nowUtc, toIntOrNull } from '../util.js';
import { flash, showFlash, confirmBox, formBox } from '../ui.js';

const biz = () => store.db.businesses.find((b) => /^不動産/.test(b.name)) || null;
const btns = (label) => `<div class="actions"><button type="button" class="btn" data-close>やめる</button><button class="btn primary">${label}</button></div>`;
const live = (c, d = today()) => (!c.start || c.start <= d) && (!c.end || c.end >= d);
const future = (c) => c.start && c.start > today();
const nm = (s) => String(s || '').normalize('NFKC').replace(/[\s様]/g, '');
const mj = (m) => `${Number(m.slice(0, 4))}年${Number(m.slice(5))}月`;
let fresh = 0;
const opened = new Set(); // 開いている「契約の一覧」
// 大家さんから借りて、また貸ししている物件（転貸）：lease = { from 大家さん, rent 毎月の支払い（税込・水道代なども含む）, start, end, memo }
const leaseOf = (p) => (p.lease && p.lease.from ? p.lease : null);
const income = (p) => p.contracts.filter((c) => live(c)).reduce((x, c) => x + (Number(c.rent) || 0), 0);
// 駐車場の番号の一覧。とびとびの番号（nos：「6-8, 10-13」）があればそれ、なければ 1〜台数
function parseNos(text) {
  const out = [];
  for (const x of String(text || '').normalize('NFKC').split(/[、,，\s]+/).filter(Boolean)) {
    const g = /^(\d+)[-~〜ー―](\d+)$/.exec(x);
    if (g) { const a = Number(g[1]), b = Number(g[2]); if (b < a || b - a > 300) throw new Error(`番号「${x}」を読めませんでした。`); for (let i = a; i <= b; i++) out.push(String(i)); } else out.push(x);
  }
  if (new Set(out).size !== out.length) throw new Error('同じ番号が2回入っています。');
  return out;
}
const unitsOf = (p) => { let l = []; try { l = parseNos(p.nos); } catch (e) { l = []; } return l.length ? l : Array.from({ length: p.count }, (_, i) => String(i + 1)); };

// 家賃の入金の記録（不動産賃貸の請求書）から、その人のいちばん新しい月
function paidTo(name) {
  const b = biz(); if (!b) return '';
  return store.db.invoices.filter((v) => v.business_id === b.id && v.status === 'paid' && nm((store.client(v.client_id) || {}).name) === nm(name)).map(targetMonth).sort().pop() || '';
}
// 今ある家賃の記録から、契約の候補を出す
function candidates() {
  const b = biz(); if (!b) return [];
  const m = new Map();
  for (const v of store.db.invoices.filter((x) => x.business_id === b.id)) {
    const name = (store.client(v.client_id) || {}).name || '', title = v.title || '', park = /駐車/.test(title); if (!name) continue;
    const k = (park ? 'p' : 'b') + name; if (!m.has(k)) m.set(k, { park, name, list: [] }); m.get(k).list.push(v);
  }
  const cut = addDays(today().slice(0, 7) + '-01', -45).slice(0, 7);
  return [...m.values()].map((x) => { x.list.sort((a, c) => (targetMonth(a) < targetMonth(c) ? -1 : 1)); const l = x.list[x.list.length - 1]; return { park: x.park, name: x.name, rent: l.total || (l.items || []).reduce((a, i) => a + i.qty * i.price, 0), last: targetMonth(l), once: /短期/.test(l.title), on: targetMonth(l) >= cut && !/短期/.test(l.title), title: l.title }; });
}

export function propsPage() {
  const list = store.ledger('prop').sort((a, b) => a.id - b.id), edit = store.canEdit();
  const parks = list.filter((p) => p.type === 'parking'), all = parks.reduce((a, p) => a + p.count, 0), used = (p) => p.contracts.filter((c) => live(c)).length;
  const free = parks.reduce((a, p) => a + Math.max(0, p.count - used(p)), 0), rent = list.reduce((a, p) => a + p.contracts.filter((c) => live(c)).reduce((x, c) => x + (Number(c.rent) || 0), 0), 0);
  const pay = list.reduce((a, p) => a + (leaseOf(p) ? Number(leaseOf(p).rent) || 0 : 0), 0);
  const soon = list.flatMap((p) => p.contracts.filter((c) => live(c) && c.end && c.end <= addDays(today(), 60)).map((c) => ({ p, c }))).sort((a, b) => (a.c.end < b.c.end ? -1 : 1));
  const paid = (c) => { const m = paidTo(c.payer || c.name); return m ? mj(m) + '分まで' : '<span class="muted">記録なし</span>'; };
  const contracts = (p) => { const l = [...p.contracts].sort((a, b) => (Number(live(b)) - Number(live(a))) || String(a.unit).localeCompare(String(b.unit), 'ja', { numeric: true })); return l.length ? `<details class="more" data-con-of="${p.id}"${opened.has(p.id) ? ' open' : ''}><summary>契約の一覧（${l.length}件）・入金・連絡先</summary><div class="table-wrap"><table class="list small"><thead><tr>${p.type === 'parking' ? '<th>番号</th>' : ''}<th>借りている人</th><th>状態</th><th class="r">月の賃料</th><th>契約の期間</th><th>入金</th><th>メモ</th><th></th></tr></thead><tbody>${l.map((c) => `<tr${live(c) || future(c) ? '' : ' style="opacity:.55"'}>${p.type === 'parking' ? `<td>${c.unit ? h(c.unit) + '番' : '<span class="muted">未定</span>'}</td>` : ''}<td><b>${h(c.name)}</b></td><td><span class="badge ${live(c) ? (c.end ? 'b-reminded' : 'b-paid') : future(c) ? 'b-sent' : ''}">${live(c) ? (c.end ? '終了予定' : '契約中') : future(c) ? 'これから' : '終了'}</span></td><td class="r">${yen(c.rent)}</td><td>${c.start ? h(slashDate(c.start)) : ''}〜${c.end ? h(slashDate(c.end)) : ''}</td><td>${paid(c)}</td><td class="muted">${h(c.memo || '')}</td><td class="r">${edit ? `<button class="btn small" data-con="${p.id}:${c.id}">直す</button>` : ''}</td></tr>`).join('')}</tbody></table></div></details>` : ''; };
  const card = (p) => {
    const n = used(p), empty = Math.max(0, p.count - n), by = new Map(p.contracts.filter((c) => c.unit && (live(c) || future(c))).sort((a, b) => Number(live(a)) - Number(live(b))).map((c) => [String(c.unit), c]));
    const no = p.contracts.filter((c) => live(c) && !c.unit).length;
    return `<section class="card" data-prop="${p.id}">
  <div class="stock-top"><div><h2>${h(p.name)}</h2><div class="small muted">${h(p.address || '')}</div></div>
  <div class="btns">${edit ? `<button class="btn small" data-add="${p.id}">＋ 契約を足す</button><button class="btn small" data-edit="${p.id}">物件を直す</button>` : ''}</div></div>
  ${p.type === 'parking' ? `<div class="stock-now${empty ? '' : ' zero'}">空き <b>${nf(empty)}</b> 台 <small class="muted">／ 全${nf(p.count)}台</small></div>
  <div class="lots">${unitsOf(p).map((u) => { const c = by.get(u), st = c ? (live(c) ? (c.end ? 'end' : 'on') : 'next') : ''; return `<button type="button" class="lot ${st}" ${edit ? (c ? `data-con="${p.id}:${c.id}"` : `data-add="${p.id}" data-unit="${u}"`) : 'disabled'}><b>${u}</b><span>${c ? h(c.name) : '空き'}</span>${st === 'end' ? `<small>${h(slashDate(c.end).slice(5))}まで</small>` : st === 'next' ? `<small>${h(slashDate(c.start).slice(5))}から</small>` : ''}</button>`; }).join('')}</div>
  ${no ? `<p class="small" style="color:var(--warn);margin:8px 0">借りている番号が分からない契約が${no}件あります。空きの台数には入れて数えていますが、上の図では「空き」に見えます。下の「契約の一覧」の「直す」から番号を入れてください。</p>` : ''}${n > p.count ? '<div class="flash err">契約の数が、全部の台数より多くなっています。台数か契約を直してください。</div>' : ''}`
    : `<p style="margin:8px 0"><span class="badge ${n ? 'b-paid' : 'b-overdue'}">${n ? '賃貸中' : '空き'}</span> ${p.contracts.filter((c) => live(c)).map((c) => `<b>${h(c.name)}</b> 月 ${yen(c.rent)}`).join('、')}</p>`}
  ${leaseOf(p) ? `<div class="lease"><div><span>借りている人から</span><b>${yen(income(p))}</b></div><div><span>大家さんへ（${h(leaseOf(p).from)}）</span><b>− ${yen(leaseOf(p).rent)}</b></div><div><span>毎月の差額</span><b style="color:var(${income(p) >= leaseOf(p).rent ? '--ok' : '--danger'})">${yen(income(p) - leaseOf(p).rent)}</b></div>
    <p class="small muted">大家さんとの契約：${leaseOf(p).start ? h(slashDate(leaseOf(p).start)) : ''}〜${leaseOf(p).end ? h(slashDate(leaseOf(p).end)) : ''}${leaseOf(p).memo ? '　' + h(leaseOf(p).memo) : ''}</p></div>` : ''}
  ${contracts(p)}${p.memo ? `<p class="small muted" style="margin:10px 0 0;white-space:pre-wrap">${h(p.memo)}</p>` : ''}</section>`;
  };
  const cand = candidates();
  const html = `
<div class="head-row"><h1>物件・駐車場${list.length ? ` <span class="muted small">${list.length}件</span>` : ''}</h1>${edit && list.length ? '<div class="btns"><button class="btn" id="newProp">＋ 物件を足す</button></div>' : ''}</div>
${list.length ? `<div class="stats"><div class="stat${free ? ' warn' : ' ok'}"><span>駐車場の空き</span><b>${nf(free)}台 <small>／ 全${nf(all)}台</small></b></div><div class="stat ok"><span>毎月残るお金</span><b>${yen(rent - pay)}</b></div><div class="stat"><span>毎月の賃料</span><b>${yen(rent)}${pay ? ` <small>大家さんへ ${yen(pay)}</small>` : ''}</b></div><div class="stat"><span>60日以内に終わる契約</span><b>${soon.length}件</b></div></div>
${soon.length ? `<div class="flash warn">まもなく空きます：${soon.map(({ p, c }) => `${h(p.name)}${c.unit ? ' ' + h(c.unit) + '番' : ''}（${h(c.name)}・${h(slashDate(c.end))}まで）`).join('、')}</div>` : ''}${list.map(card).join('')}`
    : `<div class="card"><h2 style="margin-top:0">はじめに、物件を入れます</h2>${cand.length ? '<p>家賃の入金の記録から、物件と借りている人を作れます。駐車場の台数だけ入れてください。</p>' : '<p>管理している物件を、1つずつ足してください。</p>'}<div class="btn-row">${edit ? `${cand.length ? '<button class="btn primary" id="fromRent">家賃の記録から作る</button>' : ''}<button class="btn" id="newProp">自分で足す</button>` : ''}</div></div>`}`;
  return { title: '物件・駐車場', active: 'props', bizTabs: false, html, mount(root) {
    if (Date.now() - fresh > 5000) { fresh = Date.now(); store.refreshLedger().then((c) => { const d = document.getElementById('appDialog'); if (c && location.hash === '#props' && !(d && d.open)) go('props'); }).catch(() => {}); }
    root.querySelectorAll('[data-con-of]').forEach((d) => d.addEventListener('toggle', () => { const id = Number(d.dataset.conOf); if (d.open) opened.add(id); else opened.delete(id); }));
    const on = (s, fn) => root.querySelectorAll(s).forEach((el) => el.addEventListener('click', () => fn(el))), get = (id) => list.find((p) => p.id === Number(id));
    on('#newProp', () => editProp()); on('#fromRent', () => fromRent(cand)); on('[data-edit]', (el) => editProp(get(el.dataset.edit)));
    on('[data-add]', (el) => editCon(get(el.dataset.add), null, el.dataset.unit || ''));
    on('[data-con]', (el) => { const [a, b] = el.dataset.con.split(':'), p = get(a); editCon(p, p.contracts.find((c) => c.id === Number(b))); });
  } };
}
const blank = (i = 0) => ({ led: 'prop', id: store.newId() + i, client_id: 0, address: '', memo: '', contracts: [], created_at: nowUtc() });
const lots = (v) => { const n = toIntOrNull(v); if (n == null || n < 1 || n > 300) throw new Error('駐車場の台数を入れてください（1〜300）。'); return n; };
const done = async (row, msg, close) => { await store.saveLedger({ ...row, updated_at: nowUtc() }); close(); flash(msg); go('props'); };
// 開いているあいだに、ほかの人が直しているかもしれないので、保存の直前に読み直す
const newest = async (id) => { try { await store.refreshLedger(); } catch (e) { /* 読み直せないときは、今の内容で続ける */ } const p = store.ledger('prop').find((x) => x.id === id); if (!p) throw new Error('この物件は、ほかの人が消したようです。'); return structuredClone(p); };

function fromRent(cand) {
  const parks = cand.filter((c) => c.park), blds = cand.filter((c) => !c.park), place = parks.map((c) => /^(.+?)[\s　]+月極駐車場/.exec(c.title)).filter(Boolean).map((m) => m[1])[0] || '';
  const line = (c, k, i) => `<label class="check"><input type="checkbox" name="${k}${i}"${c.on ? ' checked' : ''}> ${h(c.name)}（月 ${yen(c.rent)}・${mj(c.last)}分まで記録あり${c.once ? '・短期の利用' : ''}）</label>`;
  formBox(`<h2 style="margin-top:0">家賃の記録から作る</h2><p class="small muted">今も契約中の人にチェックを入れてください。</p>
    ${parks.length ? `<label>駐車場の名前<input name="pname" value="${h((place ? place + ' ' : '') + '月極駐車場')}" required></label><label>全部で何台分ありますか<input name="count" inputmode="numeric" placeholder="例：12" required></label>${parks.map((c, i) => line(c, 'p', i)).join('')}` : ''}
    ${blds.map((c, i) => `<label style="margin-top:12px">店舗の名前<input name="bn${i}" value="${h(c.title.replace(/\s*賃料.*$/, '') || '店舗')}"></label>${line(c, 'b', i)}`).join('')}${btns('作る')}`, async (f, close) => {
    const con = (c, i) => ({ id: store.newId() + 100 + i, unit: '', name: c.name, rent: c.rent, start: '', end: '', memo: '' });
    const rows = [];
    if (parks.length) rows.push({ ...blank(), type: 'parking', name: f.pname.value.trim(), count: lots(f.count.value), contracts: parks.filter((_, i) => f['p' + i].checked).map(con) });
    blds.forEach((c, i) => rows.push({ ...blank(i + 1), type: 'building', name: f['bn' + i].value.trim() || '店舗', count: 1, contracts: f['b' + i].checked ? [con(c, 50 + i)] : [] }));
    for (const r of rows) await store.saveLedger(r);
    close(); flash(`物件を${rows.length}件作りました。駐車場の番号は、「直す」から入れてください。`); go('props');
  });
}
function editProp(old) {
  const p = old || { type: 'parking', name: '', count: '', address: '', memo: '' };
  const f = formBox(`<h2 style="margin-top:0">${old ? '物件を直す' : '物件を足す'}</h2><label>種類<select name="type"><option value="parking"${p.type === 'parking' ? ' selected' : ''}>駐車場</option><option value="building"${p.type !== 'parking' ? ' selected' : ''}>店舗・部屋・土地</option></select></label>
    <label>物件の名前<input name="name" value="${h(p.name)}" required></label><label data-count>全部の台数<input name="count" inputmode="numeric" value="${h(p.count)}"></label><label data-count>番号がとびとびのとき<input name="nos" value="${h(p.nos || '')}" placeholder="例：6-8, 10-13, 15-18（1番から順番なら空のまま）"></label><label>住所<input name="address" value="${h(p.address || '')}"></label><label>メモ<textarea name="memo" rows="2">${h(p.memo || '')}</textarea></label>
    <details${leaseOf(p) ? ' open' : ''} style="margin-top:10px"><summary>大家さんから借りている物件（転貸）のとき</summary><label>大家さん<input name="lfrom" value="${h((p.lease || {}).from || '')}"></label><label>毎月の支払い（税込・水道代なども含む）<input name="lrent" inputmode="numeric" value="${(p.lease || {}).rent ? nf(p.lease.rent) : ''}"></label>
    <div class="grid2"><label>契約の始まり<input type="date" name="lstart" value="${h((p.lease || {}).start || '')}"></label><label>契約の終わり<input type="date" name="lend" value="${h((p.lease || {}).end || '')}"></label></div><label>契約のメモ<input name="lmemo" value="${h((p.lease || {}).memo || '')}"></label></details>
    ${old ? '<p style="margin:10px 0 0"><button type="button" class="btn small danger" data-del>この物件を消す</button></p>' : ''}${btns('保存')}`, async (f, close) => {
    const base = old ? await newest(old.id) : blank(), type = f.type.value; if (!f.name.value.trim()) throw new Error('物件の名前を入れてください。');
    const nos = type === 'parking' ? f.nos.value.trim() : '', got = parseNos(nos), count = type !== 'parking' ? 1 : got.length ? got.length : lots(f.count.value);
    const units = unitsOf({ nos, count }), over = type === 'parking' && base.contracts.find((c) => (live(c) || future(c)) && c.unit && !units.includes(String(c.unit)));
    if (over) throw new Error(`${over.unit}番に契約があるので、その番号はなくせません。先に契約の番号を直してください。`);
    const lrent = f.lrent.value.trim() ? toIntOrNull(f.lrent.value) : 0; if (lrent == null || lrent < 0) throw new Error('大家さんへの支払いを、数字で入れてください。');
    if (lrent && !f.lfrom.value.trim()) throw new Error('大家さんの名前を入れてください。');
    const lease = f.lfrom.value.trim() ? { from: f.lfrom.value.trim(), rent: lrent, start: f.lstart.value, end: f.lend.value, memo: f.lmemo.value.trim() } : null;
    await done({ ...base, lease, type, name: f.name.value.trim(), count, nos, address: f.address.value.trim(), memo: f.memo.value.trim() }, '物件を保存しました。', close);
  });
  const sync = () => { f.querySelectorAll('[data-count]').forEach((x) => { x.hidden = f.type.value !== 'parking'; }); }; f.type.addEventListener('change', sync); sync();
  const d = f.querySelector('[data-del]'); if (d) d.addEventListener('click', async () => { document.getElementById('appDialog').close(); if (!(await confirmBox(`「${old.name}」と、入っている契約${old.contracts.length}件を消します。元には戻せません。`, '消す'))) return; try { await store.deleteLedger(old.id); flash('物件を消しました。'); go('props'); } catch (e) { showFlash('消せませんでした：' + e.message, 'err'); } });
}
function editCon(p, old, unit = '') {
  const c = old || { unit, name: '', rent: '', start: '', end: '', memo: '' }, park = p.type === 'parking', b = biz();
  const names = b ? [...new Set(store.db.invoices.filter((v) => v.business_id === b.id).map((v) => (store.client(v.client_id) || {}).name).filter(Boolean))] : [];
  const f = formBox(`<h2 style="margin-top:0">${h(p.name)}の契約</h2>${park ? `<label>番号<select name="unit"><option value="">未定</option>${unitsOf(p).map((u) => `<option${u === String(c.unit) ? ' selected' : ''}>${h(u)}</option>`).join('')}</select></label>` : ''}
    <label>借りている人<input name="name" list="prNames" value="${h(c.name)}" autocomplete="off" required><datalist id="prNames">${names.map((n) => `<option value="${h(n)}">`).join('')}</datalist></label><label>入金の名義（借りている人と違うとき）<input name="payer" list="prNames" value="${h(c.payer || '')}" autocomplete="off"></label><label>月の賃料（税込）<input name="rent" inputmode="numeric" value="${c.rent ? nf(c.rent) : ''}"></label>
    <div class="grid2"><label>始まり<input type="date" name="start" value="${h(c.start || '')}"></label><label>終わり<input type="date" name="end" value="${h(c.end || '')}"></label></div><p class="small muted" style="margin:0">終わりが決まっていなければ、空のままにします。解約が決まったら日付を入れると、次の日から自動で「空き」になります。</p>
    <label>メモ<input name="memo" value="${h(c.memo || '')}" placeholder="車の番号・連絡先など"></label>${old ? '<p style="margin:10px 0 0"><button type="button" class="btn small danger" data-del>入力まちがいなので消す</button></p>' : ''}${btns('保存')}`, async (f, close) => {
    const name = f.name.value.trim(), rent = f.rent.value.trim() ? toIntOrNull(f.rent.value) : 0, start = f.start.value, end = f.end.value, u = park ? f.unit.value : '';
    if (!name) throw new Error('借りている人の名前を入れてください。'); if (rent == null || rent < 0) throw new Error('賃料を数字で入れてください。');
    if ((start && !isYmd(start)) || (end && !isYmd(end)) || (start && end && end < start)) throw new Error('終わりの日が、始まりの日より前になっています。');
    const q = await newest(p.id), hit = q.contracts.find((x) => (!old || x.id !== old.id) && (park ? u && String(x.unit) === u : true) && (x.start || '0') <= (end || '9') && (start || '0') <= (x.end || '9'));
    if (hit) throw new Error(`${park ? u + '番は、' : ''}${hit.name}様の契約と期間が重なっています。先に、そちらの終わりの日を入れてください。`);
    const row = { ...(old || { id: store.newId() }), unit: u, name, payer: f.payer.value.trim(), rent: rent || 0, start, end, memo: f.memo.value.trim() };
    q.contracts = [...q.contracts.filter((x) => x.id !== row.id), row]; await done(q, '契約を保存しました。', close);
  });
  const d = f.querySelector('[data-del]'); if (d) d.addEventListener('click', async () => { document.getElementById('appDialog').close(); if (!(await confirmBox(`${old.name}様の契約を消します。解約のときは、消さずに「終わり」の日付を入れてください。`, '消す'))) return; try { const q = await newest(p.id); q.contracts = q.contracts.filter((x) => x.id !== old.id); await store.saveLedger(q); flash('契約を消しました。'); go('props'); } catch (e) { showFlash('消せませんでした：' + e.message, 'err'); } });
}
