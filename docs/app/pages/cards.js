// カード明細：クレジットカード（アメックス）の利用履歴CSVを読み込み、1件ずつ「どの事業の費用か」を仕分ける
import { store } from '../store.js';
import { go } from '../nav.js';
import { h, yen, nf } from '../util.js';
import { showFlash } from '../ui.js';
import { decodeBytes, parseCsv } from '../csv.js';

const view = { ym: '', member: '', todo: false, q: '', limit: 200, msg: '' };
const NONE = -1; // 経費にしない（私用・立替など）
const COMMON = 0; // GROW共通（どの事業にも分けない会社の経費）
// 勘定科目（マネーフォワード クラウド会計の標準的な経費科目の名前にそろえる）
export const ACCOUNTS = ['仕入高', '外注費', '荷造運賃', '広告宣伝費', '販売手数料', '交際費', '会議費', '旅費交通費', '車両費', '通信費', '消耗品費', '事務用品費', '修繕費', '水道光熱費', '新聞図書費', '諸会費', '支払手数料', '支払報酬料', '地代家賃', '賃借料', 'リース料', '保険料', '租税公課', '福利厚生費', '研修費', '雑費'];
// 店名から科目の見当をつける（交通まわりだけ。ほかは人が選ぶ）
const GUESS = [[/ＥＴＣ|ETC|高速道路|パーキング|駐車場|ＧＯアプリ|LUUP|ＪＲ|JR|電車|鉄道|タクシー|ＩＣＯＣＡ|ICOCA|新幹線|航空|ＡＮＡ|ＪＡＬ/i, '旅費交通費'], [/ＥＮＥＯＳ|ENEOS|出光|コスモ石油|ガソリン/i, '車両費']];
const guessAcct = (name) => { for (const [re, a] of GUESS) if (re.test(name)) return a; return ''; };
const ruleOf = (v) => (v != null && typeof v === 'object' ? { b: v.b == null ? null : Number(v.b), a: v.a || '' } : { b: v == null ? null : Number(v), a: '' });
const DEBIT = '前回分口座振替金額'; // 前月分の引き落とし（利用ではない）

const toHalf = (s) => String(s).replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
const amount = (s) => parseInt(toHalf(s).replace(/[^\d-]/g, ''), 10) || 0;
const ymd = (s) => { const m = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})/.exec(toHalf(s).trim()); return m ? `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}` : ''; };
const clean = (s) => String(s).replace(/[\s　]+/gu, ' ').trim();
// 同じ店かどうかを見る名前（店名のうしろの都道府県・市などは除く）
export const shopKey = (name) => toHalf(clean(name)).split(' ')[0].toUpperCase().slice(0, 24);
const col = (header, words) => header.findIndex((x) => words.some((w) => x.includes(w)));
const rules = () => { try { return JSON.parse(store.setting('card_rules') || '{}') || {}; } catch (e) { return {}; } };
const baseKey = (r) => [r.d, r.p, r.n, r.m, r.a].join('|');

// CSV → 明細（アメックスの「ご利用履歴」の形）
export function parseCardCsv(text) {
  const rows = parseCsv(text); const head = rows[0];
  const iD = col(head, ['ご利用日', '利用日']), iP = col(head, ['データ処理日', '処理日']), iN = col(head, ['ご利用内容', '利用内容', 'ご利用店名']);
  const iM = col(head, ['カード会員様名', '会員様名', '利用者']), iC = col(head, ['会員番号']), iA = head.findIndex((x) => x === '金額' || x.includes('ご利用金額'));
  if (iD < 0 || iN < 0 || iA < 0) throw new Error('カードの利用履歴CSVとして読めませんでした（「ご利用日」「ご利用内容」「金額」の列が必要です）。');
  const out = [];
  for (const r of rows.slice(1)) {
    const d = ymd(r[iD] || ''); if (!d) continue;
    out.push({ d, p: iP >= 0 ? ymd(r[iP] || '') : '', n: clean(r[iN] || ''), m: iM >= 0 ? clean(r[iM] || '') : '', c: iC >= 0 ? clean(r[iC] || '') : '', a: amount(r[iA] || '') });
  }
  if (!out.length) throw new Error('明細が1件も見つかりませんでした。');
  return out;
}
// すでに入っている明細は足さない（同じ日・同じ店・同じ金額が複数あるときは、件数で比べる）
export function mergeCards(existing, incoming) {
  const have = new Map(); for (const r of existing) have.set(baseKey(r), (have.get(baseKey(r)) || 0) + 1);
  const seen = new Map(); const rl = rules(); const added = [];
  for (const r of incoming) {
    const k = baseKey(r); const n = (seen.get(k) || 0) + 1; seen.set(k, n);
    if (n <= (have.get(k) || 0)) continue;
    const ru = ruleOf(rl[shopKey(r.n)]);
    added.push({ ...r, id: store.newId() + added.length, biz: r.n === DEBIT ? NONE : ru.b, acct: r.n === DEBIT ? '' : (ru.a || guessAcct(r.n)), memo: '' });
  }
  return added;
}
const bizLabel = (v) => v === NONE ? '経費にしない' : v === COMMON ? 'GROW共通' : (store.bizOf(v) || {}).name || '';

export function cardsPage() {
  const all = store.db.cardTx.slice().sort((a, b) => (b.d < a.d ? -1 : b.d > a.d ? 1 : 0) || b.id - a.id);
  const use = all.filter((r) => r.n !== DEBIT);
  const months = [...new Set(use.map((r) => r.d.slice(0, 7)))].sort().reverse();
  const members = [...new Set(use.map((r) => r.m).filter(Boolean))].sort();
  const q = toHalf(view.q).trim().toUpperCase(); const qn = q.replace(/[,¥円\s]/g, '');
  const rows = use.filter((r) => (!view.ym || r.d.startsWith(view.ym)) && (!view.member || r.m === view.member) && (!view.todo || r.biz == null)
    && (!q || toHalf(r.n).toUpperCase().includes(q) || (qn !== '' && /^-?\d+$/.test(qn) && String(r.a) === qn)));
  const shown = rows.slice(0, view.limit);
  const sum = (list) => list.reduce((a, r) => a + r.a, 0);
  const todo = use.filter((r) => r.biz == null).length;
  const biz = store.businesses();
  const opts = (v) => `<option value=""${v == null ? ' selected' : ''}>（未仕分け）</option>` + biz.map((b) => `<option value="${b.id}"${v === b.id ? ' selected' : ''}>${h(b.name)}</option>`).join('') + `<option value="${COMMON}"${v === COMMON ? ' selected' : ''}>GROW共通</option><option value="${NONE}"${v === NONE ? ' selected' : ''}>経費にしない</option>`;
  const aopts = (v) => `<option value=""${!v ? ' selected' : ''}>（科目なし）</option>` + ACCOUNTS.concat(v && !ACCOUNTS.includes(v) ? [v] : []).map((a) => `<option${v === a ? ' selected' : ''}>${h(a)}</option>`).join('');
  // 勘定科目ごと・月ごとの合計（経費にしないものは除く）
  const ba = {}; for (const r of use) { if (r.biz === NONE) continue; const k = r.acct || '（科目なし）'; (ba[k] = ba[k] || {})[r.d.slice(0, 7)] = ((ba[k] || {})[r.d.slice(0, 7)] || 0) + r.a; }
  const acctRows = Object.keys(ba).sort((a, b) => (a === '（科目なし）') - (b === '（科目なし）') || Object.values(ba[b]).reduce((x, y) => x + y, 0) - Object.values(ba[a]).reduce((x, y) => x + y, 0));
  const mAsc = months.slice().reverse();
  // 月ごと・事業ごとの合計
  const by = {}; for (const r of use) { const m = r.d.slice(0, 7); const k = r.biz == null ? 'todo' : String(r.biz); (by[m] = by[m] || {})[k] = ((by[m] || {})[k] || 0) + r.a; }
  const cols = [...biz.map((b) => [String(b.id), b.name]), [String(COMMON), 'GROW共通'], [String(NONE), '経費にしない'], ['todo', '未仕分け']];
  const debits = all.filter((r) => r.n === DEBIT);
  const can = store.canEdit();

  const html = `
<div class="head-row">
  <h1>カード明細 <span class="muted small">クレジットカードの利用を、事業ごとに仕分けます</span></h1>
</div>
${view.msg ? `<div class="flash ok">${h(view.msg)}</div>` : ''}
<div class="card form">
  <h2>利用履歴のCSVを読み込む</h2>
  <p class="small muted">アメックスの会員サイトの「ご利用履歴」からダウンロードしたCSVを選んでください。同じ明細を何度読み込んでも、二重には入りません。${store.backend.kind === 'artifact-db' ? '<br><b>このプレビューでは、読み込んだ明細は保存されません（画面を読み込み直すと消えます）。</b>' : ''}</p>
  <input type="file" id="cardFile" accept=".csv,text/csv"${can ? '' : ' disabled'}>
</div>
${!all.length ? '<div class="empty">カード明細は、まだ読み込まれていません。</div>' : `
<h2>月ごとの合計</h2>
<div class="table-wrap">
<table class="list small">
  <thead><tr><th>利用月</th><th class="r">合計</th>${cols.map(([, n]) => `<th class="r">${h(n)}</th>`).join('')}</tr></thead>
  <tbody>${months.map((m) => `<tr><td><a href="#" data-ym="${m}">${m.replace('-', '年')}月</a></td><td class="r">${nf(Object.values(by[m] || {}).reduce((a, v) => a + v, 0))}</td>${cols.map(([k]) => `<td class="r${k === 'todo' && (by[m] || {})[k] ? ' warn' : ''}">${(by[m] || {})[k] ? nf(by[m][k]) : ''}</td>`).join('')}</tr>`).join('')}
  <tr class="total"><td>合計</td><td class="r">${nf(sum(use))}</td>${cols.map(([k]) => `<td class="r">${nf(months.reduce((a, m) => a + ((by[m] || {})[k] || 0), 0)) }</td>`).join('')}</tr></tbody>
</table>
</div>
${debits.length ? `<p class="small muted">口座からの引き落とし：${debits.slice().sort((a, b) => (a.d < b.d ? -1 : 1)).map((r) => `${Number(r.d.slice(5, 7))}/${Number(r.d.slice(8))} ${nf(-r.a)}円`).join('　')}</p>` : ''}

<h2>勘定科目ごとの合計 <span class="muted small">「経費にしない」を除く</span></h2>
<div class="table-wrap">
<table class="list small">
  <thead><tr><th>勘定科目</th>${mAsc.map((m) => `<th class="r">${Number(m.slice(5))}月</th>`).join('')}<th class="r">合計</th></tr></thead>
  <tbody>${acctRows.map((k) => `<tr><td>${h(k)}</td>${mAsc.map((m) => `<td class="r">${ba[k][m] ? nf(ba[k][m]) : ''}</td>`).join('')}<td class="r b${k === '（科目なし）' ? ' warn' : ''}">${nf(Object.values(ba[k]).reduce((x, y) => x + y, 0))}</td></tr>`).join('')}</tbody>
</table>
</div>

<h2>明細 <span class="muted small">${todo ? `未仕分け ${nf(todo)}件` : 'すべて仕分け済み'}</span></h2>
<div class="card-filters" id="filters">
  <select id="fYm"><option value="">すべての月</option>${months.map((m) => `<option value="${m}"${view.ym === m ? ' selected' : ''}>${m.replace('-', '年')}月</option>`).join('')}</select>
  <select id="fMember"><option value="">すべての利用者</option>${members.map((m) => `<option${view.member === m ? ' selected' : ''}>${h(m)}</option>`).join('')}</select>
  <label class="check"><input type="checkbox" id="fTodo"${view.todo ? ' checked' : ''}> 未仕分けだけ</label>
  <input id="fQ" value="${h(view.q)}" placeholder="店名・金額で探す">
  <span class="muted small">${nf(rows.length)}件　${yen(sum(rows))}</span>
  <button class="btn small" id="cardCsv">${store.isPreview ? '明細をコピーする' : '明細をCSVで書き出す'}</button>
</div>
<div class="table-wrap">
<table class="list small cards">
  <thead><tr><th>利用日</th><th>ご利用内容</th><th>利用者</th><th class="r">金額</th><th>事業</th><th>勘定科目</th></tr></thead>
  <tbody>${shown.map((r) => `<tr><td class="mono">${r.d.replace(/-/g, '/')}</td><td>${h(r.n)}</td><td class="muted">${h(r.m)}</td><td class="r${r.a < 0 ? ' neg' : ''}">${nf(r.a)}</td>
    <td>${can ? `<select data-id="${r.id}" data-f="biz" class="bizsel${r.biz == null ? ' todo' : ''}">${opts(r.biz)}</select>` : h(bizLabel(r.biz) || '（未仕分け）')}</td>
    <td>${can ? `<select data-id="${r.id}" data-f="acct" class="bizsel${!r.acct && r.biz !== NONE ? ' todo' : ''}">${aopts(r.acct)}</select>` : h(r.acct || '')}</td></tr>`).join('')}</tbody>
</table>
</div>
${rows.length > shown.length ? `<button class="btn small" id="more">さらに表示（残り ${nf(rows.length - shown.length)}件）</button>` : ''}
<p class="small muted">事業や勘定科目を選ぶと、同じ店でまだ決めていない明細にも同じものが入り、次に読み込むときも自動で入ります。「GROW共通」は、どの事業にも分けない会社の経費です。「経費にしない」は、月次集計に入れません。高速・駐車場・電車などは、読み込んだときに「旅費交通費」を仮に入れています。</p>`}`;

  return {
    title: 'カード明細', active: 'cards', bizTabs: false, html,
    mount(root) {
      view.msg = '';
      const redraw = () => go('cards');
      const f = root.querySelector('#cardFile');
      if (f) f.addEventListener('change', async () => {
        const file = f.files[0]; if (!file) return;
        try {
          const incoming = parseCardCsv(decodeBytes(await file.arrayBuffer()));
          const added = mergeCards(store.db.cardTx, incoming);
          if (added.length) await store.addCards(added);
          view.msg = `${nf(incoming.length)}件を読み、新しい ${nf(added.length)}件を取り込みました。${incoming.length - added.length ? `（${nf(incoming.length - added.length)}件は取り込み済み）` : ''}`;
          view.limit = 200; redraw();
        } catch (e) { showFlash(e.message || '読み込めませんでした。', 'err'); }
      });
      const set = (id, fn) => { const el = root.querySelector(id); if (el) el.addEventListener('change', () => { fn(el); view.limit = 200; redraw(); }); };
      set('#fYm', (el) => { view.ym = el.value; }); set('#fMember', (el) => { view.member = el.value; });
      set('#fTodo', (el) => { view.todo = el.checked; }); set('#fQ', (el) => { view.q = el.value; });
      root.querySelectorAll('[data-ym]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); view.ym = a.dataset.ym; view.limit = 200; redraw(); }));
      const cc = root.querySelector('#cardCsv');
      if (cc) cc.addEventListener('click', async () => {
        if (!store.canExport()) { showFlash('CSVを書き出す権限がありません。', 'err'); return; }
        const t = [['利用日', 'ご利用内容', '利用者', '金額', '事業', '勘定科目']].concat(rows.map((r) => [r.d.replace(/-/g, '/'), r.n, r.m, r.a, bizLabel(r.biz) || '未仕分け', r.acct || '']));
        if (store.isPreview) { try { await navigator.clipboard.writeText(t.map((r) => r.join('\t')).join('\n')); showFlash('明細をコピーしました。Excelなどに貼り付けてください。'); } catch (e) { showFlash('コピーできませんでした。', 'err'); } return; }
        const csv = '\uFEFF' + t.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : c)).join(',')).join('\r\n');
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'card_meisai.csv'; a.click(); URL.revokeObjectURL(a.href);
      });
      const more = root.querySelector('#more'); if (more) more.addEventListener('click', () => { view.limit += 300; redraw(); });
      root.querySelectorAll('select.bizsel').forEach((s) => s.addEventListener('change', async () => {
        const f = s.dataset.f; const v = f === 'acct' ? s.value : (s.value === '' ? null : Number(s.value));
        try { const n = await store.setCardField(Number(s.dataset.id), f, v, shopKey); if (n > 1) view.msg = `同じ店の明細 ${nf(n)}件に「${f === 'acct' ? (v || '科目なし') : (v == null ? '未仕分け' : bizLabel(v))}」を入れました。`; }
        catch (e) { showFlash(e.message || '保存できませんでした。', 'err'); }
        const y = window.scrollY; redraw(); requestAnimationFrame(() => window.scrollTo(0, y));
      }));
    },
  };
}
