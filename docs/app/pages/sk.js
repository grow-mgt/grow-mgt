// スマート介護：ジョインテックスのデータから、請求書・明細書・入居者さんごとの明細をまとめて作る
import { store } from '../store.js';
import { state as nav, go, setBiz, setFilter } from '../nav.js';
import * as sk from '../sk-logic.js';
import { h, yen, nf, isYmd } from '../util.js';
import { flash, showFlash, confirmBox } from '../ui.js';

const work = { data: null, issue: '', dueT: '', dueD: '' };
const open = (data) => { Object.assign(work, { data, issue: sk.lastDay(data.ym), dueT: sk.dueTransfer(data.ym), dueD: sk.dueDebit(data.ym) }); };
const dm = (d) => `${Number(d.slice(4, 6))}/${Number(d.slice(6))}`;
const readText = (f) => f.text();

export function skPage(ym = '') {
  const biz = sk.skBiz(); if (!biz) return null;
  if (nav.biz !== biz.id) setBiz(biz.id);
  const m = sk.master();
  if (!m) return masterPage();
  if (ym && (!work.data || work.data.ym !== ym)) return { title: '読み込み中', active: 'list', html: '<p class="muted">保存してある明細を読んでいます…</p>', async mount() {
    try { const d = await sk.loadMonth(ym); if (d) { open(d); go('sk'); } else { flash(`${sk.jpMonth(ym)}分の明細は、まだ読み込んでいません。`, 'warn'); go('sk'); } } catch (e) { flash(e.message, 'err'); go('sk'); }
  } };
  return work.data ? planPage(m) : loadPage(m);
}

/* ---------- はじめの1回：取引先の対応表 ---------- */
function masterPage() {
  return { title: 'スマート介護の請求書を作る', active: 'list', html: `
<p class="crumb"><a href="#list">請求書</a> ›</p>
<h1>スマート介護の請求書を作る</h1>
<form class="card form narrow-wide" id="mForm">
  <h2>はじめに1回だけ：取引先の対応表を入れる</h2>
  <p class="small muted">「スマート介護_取引先の対応表.json」を選んでください。どの施設をどの請求先にまとめるか、宛名・住所・振込か口座振替かが入っています。</p>
  <label>対応表のファイル<input type="file" name="file" accept=".json,application/json" required></label>
  <div class="actions"><button class="btn primary">対応表を入れる</button></div>
</form>`, mount(root) { root.querySelector('#mForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const m = sk.readMaster(await readText(e.target.file.files[0])); await sk.saveMaster(m); flash(`対応表を入れました（請求先 ${m.groups.length}件・施設 ${m.facs.length}か所）。`); go('sk'); } catch (err) { showFlash(err.message, 'err'); }
  }); } };
}

/* ---------- データを読み込む ---------- */
function loadPage(m) {
  const list = sk.months();
  return { title: 'スマート介護の請求書を作る', active: 'list', html: `
<p class="crumb"><a href="#list">請求書</a> ›</p>
<h1>スマート介護の請求書を作る</h1>
<form class="card form narrow-wide" id="fForm">
  <h2>ジョインテックスのデータを読み込む</h2>
  <ol class="small muted" style="padding-left:1.4em;margin:0 0 12px">
    <li>ジョインテックスの管理メニューで「仕入データダウンロード」を開く</li>
    <li>データ種別は「豊岡コード」、形式は「CSV」、期間は1か月分にしてダウンロードする</li>
    <li>そのファイル（jtx-siire.txt）を下で選ぶ</li>
  </ol>
  <label>ダウンロードしたファイル<input type="file" name="file" accept=".txt,.csv,text/plain,text/csv" required></label>
  <div class="actions"><button class="btn primary">読み込む</button></div>
</form>
${list.length ? `<div class="card narrow-wide"><h2>前に読み込んだ月</h2><table class="mini">${list.map((x) => `<tr><td><b>${h(sk.jpMonth(x.ym))}</b> <span class="muted small">${nf(x.rows)}行・税抜 ${yen(x.sum)}</span></td><td class="r"><a class="btn small" href="#sk-${h(x.ym)}">開く</a></td></tr>`).join('')}</table></div>` : ''}
<details class="card narrow-wide"><summary><b>取引先の対応表</b> <span class="small muted">請求先 ${m.groups.length}件・施設 ${m.facs.length}か所</span></summary>
  <form class="form" id="mForm" style="margin-top:12px"><p class="small muted">新しいファイルで入れ替えるときだけ使います。</p><label>対応表のファイル<input type="file" name="file" accept=".json,application/json" required></label><div class="actions"><button class="btn small">入れ替える</button></div></form>
</details>`, mount(root) {
    root.querySelector('#fForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const btn = e.target.querySelector('button.primary');
      try {
        const data = sk.parseFile(await e.target.file.files[0].arrayBuffer()), prev = sk.months().find((x) => x.ym === data.ym);
        if (prev && prev.sum !== data.sum && !(await confirmBox(`${sk.jpMonth(data.ym)}分は、前に読み込んだものがあります（税抜 ${yen(prev.sum)}）。今回のファイル（税抜 ${yen(data.sum)}）で入れ替えますか？`, '入れ替える'))) return;
        btn.disabled = true; btn.textContent = '保存しています…'; await sk.saveMonth(data); open(data); go('sk');
      } catch (err) { btn.disabled = false; btn.textContent = '読み込む'; showFlash(err.message, 'err'); }
    });
    root.querySelector('#mForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { const n = sk.readMaster(await readText(e.target.file.files[0])); if (!(await confirmBox('今の対応表を、このファイルの内容に入れ替えます。画面で直した住所や、足した施設も置きかわります。よろしいですか？', '入れ替える'))) return; await sk.saveMaster(n); flash('対応表を入れ替えました。'); go('sk'); } catch (err) { showFlash(err.message, 'err'); }
    });
  } };
}

/* ---------- 確認して作る ---------- */
function planPage(m) {
  const p = sk.plan(work.data, m), month = sk.jpMonth(p.ym);
  const state = (g) => { const v = sk.registered(p.ym, g.no); return !v ? ['', '未登録'] : Number(v.total) !== g.tax.total ? ['b-overdue', `登録済の金額が違います（${yen(v.total)}）`] : ['b-paid', v.status === 'draft' ? '下書きに登録済' : '登録済']; };
  const todo = p.groups.filter((g) => { const v = sk.registered(p.ym, g.no); return !v || (v.status === 'draft' && Number(v.total) !== g.tax.total); });
  const people = p.groups.reduce((a, g) => a + g.people, 0), homes = p.groups.reduce((a, g) => a + g.facs.filter((f) => f.people.length).length, 0);
  const gross = p.base - p.cost - (work.data.ownCost || 0);
  const html = `
<p class="crumb"><a href="#list">請求書</a> ›</p>
<div class="head-row"><h1>スマート介護 ${h(month)}分</h1><div class="btns"><button class="btn small" id="other">別の月を読み込む</button></div></div>
${p.unknown.length ? `<form class="card form" id="uForm"><h2 style="margin-top:0">はじめて出てきた施設が${p.unknown.length}か所あります <span class="badge b-overdue">請求先を選んでください</span></h2>
  <p class="small muted">選ぶと、次の月からは聞きません。全部決まるまで、PDFと登録はできません。</p>
  <div class="table-wrap"><table class="list small"><thead><tr><th>施設（データの名前）</th><th class="r">税抜</th><th>請求先</th><th>請求書にのせる名前</th></tr></thead>
  ${p.unknown.map((u, i) => `<tr><td>${h(u.title)}<br><span class="muted">${h(u.code)}</span></td><td class="r">${nf(u.base)}</td><td><select name="g${i}" required><option value="">選んでください</option><option value="new">＋ 新しい請求先を作る</option>${m.groups.map((g) => `<option value="${h(g.no)}"${g.no === u.guess.no ? ' selected' : ''}>${h(g.no + ' ' + g.to)}</option>`).join('')}</select></td><td><input name="n${i}" value="${h(u.guess.name)}" required></td></tr>`).join('')}
  </table></div><div class="actions"><button class="btn primary">この内容で決める</button></div></form>`
    : p.ok ? `<div class="flash ok">データの合計（税抜 ${yen(p.fileSum)}）と、請求書の合計が一致しました。<br><span class="small">データの期間：${dm(p.from)}〜${dm(p.to)}（${nf(work.data.lines.length)}行）。月の途中までのデータになっていないか、確かめてください。</span></div>` : `<div class="flash err">データの合計（税抜 ${yen(p.fileSum)}）と、請求書の合計（${yen(p.base)}）が合いません。PDFと登録は止めています。</div>`}
<div class="stats">
  <div class="stat"><span>請求の合計（税込）</span><b>${yen(p.total)}</b></div>
  <div class="stat"><span>請求書</span><b>${p.groups.length}件</b></div>
  <div class="stat"><span>粗利（税抜・配送料を引いたあと）</span><b>${yen(gross)} <small>${p.base ? (gross / p.base * 100).toFixed(1) : 0}%</small></b></div>
  <div class="stat"><span>入居者さんごとの明細</span><b>${homes}施設 <small>${people}名</small></b></div>
</div>
${p.ok ? `<form class="card form" id="doForm">
  <div class="grid4">
    <label>発行日<input type="date" name="issue" value="${h(work.issue)}"></label>
    <label>お支払期限（振込）<input type="date" name="dueT" value="${h(work.dueT)}"></label>
    <label>振替日（口座振替）<input type="date" name="dueD" value="${h(work.dueD)}"></label>
  </div>
  <div class="btn-row"><button type="button" class="btn primary" id="zip">PDFを全部まとめて保存</button><button type="button" class="btn" id="reg"${todo.length ? '' : ' disabled'}>${todo.length ? `${todo.length}件を下書きに登録` : '全部登録済です'}</button></div>
  <p class="small muted" id="msg">「まとめて保存」は、請求書と入居者さんごとの明細が、フォルダに分かれて1つのZIPに入ります。メールは送りません。</p>
</form>` : ''}
<div class="table-wrap"><table class="list"><thead><tr><th>番号</th><th>請求先</th><th>支払い</th><th class="r">請求額（税込）</th><th class="r">粗利率</th><th>状態</th><th></th></tr></thead>
${p.groups.map((g) => { const [cls, label] = state(g), gr = g.tax.base ? (g.tax.base - g.cost) / g.tax.base * 100 : 0; return `<tr>
  <td>${h(g.no)}</td><td><b>${h(g.to)}</b><br><span class="small muted">${g.facs.length}施設${g.people ? `・入居者 ${g.people}名` : ''}</span></td>
  <td class="small">${g.pay === 'debit' ? '口座振替' : '振込'}${g.via ? '<br>' + h(g.via) : ''}</td><td class="r">${yen(g.tax.total)}</td><td class="r"${gr < 5 ? ' style="color:#c0392b"' : ''}>${gr.toFixed(1)}%</td><td><span class="badge ${cls}">${h(label)}</span></td>
  <td class="r" style="white-space:nowrap">${p.ok ? `<button class="btn small" data-pdf="${h(g.no)}">請求書＋明細</button> ${g.people ? `<button class="btn small" data-res="${h(g.no)}">入居者別</button> ` : ''}` : ''}<button class="btn small" data-edit="${h(g.no)}">宛先</button></td></tr>`; }).join('')}
</table></div>`;
  return { title: `スマート介護 ${month}分`, active: 'list', html, mount(root) {
    const on = (s, ev, fn) => { const el = root.querySelector(s); if (el) el.addEventListener(ev, fn); };
    const say = (t) => { const el = root.querySelector('#msg'); if (el) el.textContent = t; };
    const save = (blob, name) => {
      if (store.isPreview && store.durable) { showFlash('プレビューの中ではファイルを保存できません。本番では、ここで保存されます。', 'warn'); return false; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true;
    };
    const dates = () => { const f = root.querySelector('#doForm'); for (const k of ['issue', 'dueT', 'dueD']) { if (!isYmd(f[k].value)) throw new Error('日付を入れてください。'); work[k] = f[k].value; } return work; };
    const due = (g) => (g.pay === 'debit' ? work.dueD : work.dueT);
    on('#other', 'click', () => { work.data = null; go('sk'); });
    on('#uForm', 'submit', async (e) => {
      e.preventDefault(); const f = e.target, nm = structuredClone(m);
      for (const [i, u] of p.unknown.entries()) {
        let no = f['g' + i].value; const name = f['n' + i].value.trim();
        if (no === 'new') { const same = nm.groups.find((g) => g.made && g.corp === u.corp); if (same) no = same.no; else { no = String(Math.max(...nm.groups.map((g) => Number(/^\d+/.exec(g.no)[0]))) + 1); const to = sk.half(u.lines[0].to1) || name; nm.groups.push({ no, to, contact: '経理ご担当者', postal: '', addr: '', addr2: '', pay: 'transfer', via: '', client: to, sub: '', made: 1, corp: u.corp }); } }
        nm.facs.push({ code: u.code, no, name, short: name, sort: u.guess.no === no && u.guess.sort ? u.guess.sort : 'Z', corp: u.corp });
      }
      await sk.saveMaster(nm); flash('決めた内容を対応表に足しました。新しい請求先があるときは、「宛先」で住所と支払い方法を入れてください。'); go('sk');
    });
    const run = async (btn, fn) => { const t = btn.textContent; btn.disabled = true; btn.textContent = '作っています…'; try { dates(); await fn(); } catch (err) { showFlash('作れませんでした：' + err.message, 'err'); } finally { btn.disabled = false; btn.textContent = t; } };
    const blob = (u8) => new Blob([u8], { type: 'application/pdf' });
    root.querySelectorAll('[data-pdf]').forEach((b) => b.addEventListener('click', () => run(b, async () => {
      const { invoicePdf } = await import('../sk-pdf.js'), g = p.groups.find((x) => x.no === b.dataset.pdf);
      save(blob(await invoicePdf(p, g, m, { issue: work.issue, due: due(g) })), sk.invoiceFile(p, g, work.issue));
    })));
    root.querySelectorAll('[data-res]').forEach((b) => b.addEventListener('click', () => run(b, async () => {
      const { residentPdf } = await import('../sk-pdf.js'), g = p.groups.find((x) => x.no === b.dataset.res), fs = g.facs.filter((f) => f.people.length);
      if (fs.length === 1) { save(blob(await residentPdf(p, g, fs[0])), sk.residentFile(p, fs[0])); return; }
      const { makeZip } = await import('../zip.js'), files = []; for (const f of fs) files.push({ name: sk.residentFile(p, f), data: await residentPdf(p, g, f) });
      save(makeZip(files), `入居者様別お買い物明細_${month}_${sk.safe(g.to)}.zip`);
    })));
    on('#zip', 'click', (e) => run(e.target, async () => {
      const { invoicePdf, residentPdf } = await import('../sk-pdf.js'), { makeZip } = await import('../zip.js'), files = [], top = `スマート介護_${month}分/`;
      let i = 0; const all = p.groups.length + homes;
      for (const g of p.groups) {
        say(`作っています… ${++i} / ${all}`);
        files.push({ name: top + (g.via ? g.via : g.pay === 'debit' ? '口座振替通知書' : '請求書（振込）') + '/' + sk.invoiceFile(p, g, work.issue), data: await invoicePdf(p, g, m, { issue: work.issue, due: due(g) }) });
        for (const f of g.facs.filter((x) => x.people.length)) { say(`作っています… ${++i} / ${all}`); files.push({ name: `${top}入居者様別お買い物明細/${sk.safe(g.to)}/${sk.residentFile(p, f)}`, data: await residentPdf(p, g, f) }); }
        await new Promise((r) => setTimeout(r));
      }
      if (save(makeZip(files), `スマート介護_${month}分.zip`)) say(`保存しました（請求書 ${p.groups.length}件・入居者さんごとの明細 ${homes}施設）。パソコンの「ダウンロード」に入ります。`);
    }));
    on('#reg', 'click', async (e) => {
      try { dates(); } catch (err) { showFlash(err.message, 'err'); return; }
      if (!(await confirmBox(`${todo.length}件を、請求書の下書きとして登録します。\n合計 ${yen(todo.reduce((a, g) => a + g.tax.total, 0))}（税込）\n\nメールは送りません。送付済・入金済のものは書き換えません。`, '登録する'))) return;
      e.target.disabled = true; e.target.textContent = '登録しています…';
      const r = await sk.register(p, work);
      flash(`${r.made}件を下書きに登録しました。` + (r.redone ? `下書き${r.redone}件は金額を直しました。` : '') + (r.clients ? `取引先を${r.clients}件、新しく作りました。` : '')); setBiz(sk.skBiz().id); setFilter('draft', ''); go('sk');
    });
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editGroup(m, b.dataset.edit)));
  } };
}

function editGroup(m, no) {
  const g = m.groups.find((x) => x.no === no), dlg = document.createElement('dialog');
  dlg.style.cssText = 'border:0;border-radius:10px;padding:20px 22px;width:min(480px,92vw);box-shadow:0 10px 30px rgba(0,0,0,.25)';
  const inp = (k, l) => `<label>${l}<input name="${k}" value="${h(g[k])}"></label>`;
  dlg.innerHTML = `<form class="form"><h2 style="margin-top:0">${h(no)} の宛先</h2>${inp('to', '宛名')}${inp('contact', 'ご担当者（「様」は自動で付きます）')}${inp('postal', '郵便番号')}${inp('addr', '住所')}${inp('addr2', '住所（建物名など）')}
    <label>支払い方法<select name="pay"><option value="transfer"${g.pay !== 'debit' ? ' selected' : ''}>振込</option><option value="debit"${g.pay === 'debit' ? ' selected' : ''}>口座振替</option></select></label>
    <label>提出方法<select name="via"><option value="">ふつう</option><option value="BillOne"${g.via === 'BillOne' ? ' selected' : ''}>BillOne</option></select></label>
    <div class="actions"><button type="button" class="btn" id="x">やめる</button><button class="btn primary">保存</button></div></form>`;
  document.body.appendChild(dlg); dlg.showModal(); dlg.addEventListener('close', () => dlg.remove()); dlg.querySelector('#x').addEventListener('click', () => dlg.close());
  dlg.querySelector('form').addEventListener('submit', async (e) => { e.preventDefault(); const f = e.target, nm = structuredClone(m), t = nm.groups.find((x) => x.no === no); for (const k of ['to', 'contact', 'postal', 'addr', 'addr2', 'pay', 'via']) t[k] = f[k].value.trim(); await sk.saveMaster(nm); dlg.close(); flash('宛先を直しました。'); go('sk'); });
}
