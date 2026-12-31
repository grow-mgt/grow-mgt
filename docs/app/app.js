// 入口：データを読み、画面（ページ）を切り替える
import { store } from './store.js';
import { isReconcile } from './logic.js';
import { h } from './util.js';
import { takeFlash, showFlash, confirmBox } from './ui.js';
import { listPage } from './pages/list.js';
import { detailPage } from './pages/detail.js';
import { editPage } from './pages/edit.js';
import { printPage } from './pages/print.js';
import { clientsPage, clientEditPage } from './pages/clients.js';
import { productsPage, matrixPage } from './pages/products.js';
import { cbmPage } from './pages/cbm.js';
import { stockPage } from './pages/stock.js';
import { propsPage } from './pages/props.js';
import { skPage } from './pages/sk.js';
import { kanriPage } from './pages/kanri.js';
import { fixedPage } from './pages/fixed.js';
import { paymentsPage } from './pages/payments.js';
import { reportPage } from './pages/report.js';
import { yearPage } from './pages/year.js';
import { settingsPage } from './pages/settings.js';
import { catalogPage, catalogEditPage } from './pages/catalog.js';
import { expectPage, bulkMailPage } from './pages/batch.js';
import { artifactBackendOrNull } from './backend-artifact.js';

import { state, go, setBiz, once } from './nav.js';

// 事業の中の画面。並びの1つ目が、事業の名前を押したときに開く画面
function tabsOf(b) {
  const inv = ['list', isReconcile(b) ? '入金予定・請求' : '請求書'], n = b.name;
  const prices = () => store.db.clientPrices.some((x) => (store.client(x.client_id) || {}).business_id === b.id);
  if (b.id === 1) return [inv, ['kanri', '卸先別の仕入'], ['matrix', '商品・単価']];
  const list = /^不動産/.test(n) ? [['props', '物件・駐車場'], inv] : /節電/.test(n) ? [['stock', '在庫'], inv] : /^スマート介護/.test(n) ? [inv, ['sk', '明細書づくり']] : [inv];
  return prices() ? [...list, ['matrix', '商品・単価']] : list;
}
const COMMON = [['payments', '入金照合'], ['report', '月次集計'], ['year', '年次集計'], ['clients', '取引先'], ['catalog', '商品データ格納庫'], ['settings', '設定']];
// 1つの事業だけの画面を直接開いたときは、その事業に切り替える
const HOME = { stock: /節電/, props: /^不動産/, sk: /^スマート介護/ };
function homeBiz(route) {
  const b = HOME[route] ? store.businesses().find((x) => HOME[route].test(x.name)) : ['kanri', 'cbm'].includes(route) || (['matrix', 'products'].includes(route) && !(state.biz && tabsOf(store.bizOf(state.biz)).some(([k]) => k === 'matrix'))) ? store.bizOf(1) : null;
  if (b && b.id !== state.biz) setBiz(b.id);
}

function header(active) {
  const bid = state.biz, common = COMMON.some(([k]) => k === active);
  const key = active === 'products' ? 'matrix' : active;
  let html = `<header class="top"><a class="brand" href="#list" data-biz="0">GROW 請求・入金管理</a><nav>`;
  for (const [k, label] of COMMON) html += `<a href="#${k}"${k === active ? ' class="on"' : ''}>${label}</a>`;
  if (store.backend.kind === 'firestore') html += `<a href="#" class="logout" id="logoutLink" title="${h(store.backend.userEmail())}">ログアウト</a>`;
  html += `</nav></header><div class="biz-tabs"><div class="biz-in"><a href="#list" data-biz="0"${!common && bid === 0 ? ' class="on"' : ''}>GROW全体</a>`;
  for (const b of store.businesses()) html += `<a href="#${tabsOf(b)[0][0]}" data-biz="${b.id}"${!common && bid === b.id ? ' class="on"' : ''}>${h(b.name)}</a>`;
  html += `</div></div>`;
  if (['clients', 'payments'].includes(active)) { // 取引先・入金照合は、画面はそのままで事業をしぼる
    html += `<div class="sub-tabs"><div class="biz-in"><span>事業でしぼる</span><a href="#${active}" data-only="0"${bid === 0 ? ' class="on"' : ''}>すべて</a>${store.businesses().map((b) => `<a href="#${active}" data-only="${b.id}"${bid === b.id ? ' class="on"' : ''}>${h(b.name)}</a>`).join('')}</div></div>`;
  } else if (!common && bid) {
    const t = tabsOf(store.bizOf(bid));
    if (t.length > 1) html += `<div class="sub-tabs"><div class="biz-in">${t.map(([k, l]) => `<a href="#${k}"${k === key ? ' class="on"' : ''}>${h(l)}</a>`).join('')}</div></div>`;
  }
  return html;
}

function previewBar() {
  if (!store.canEdit()) return `<div class="no-print" style="background:#eef4ff;border-bottom:1px solid #2f6fde;font-size:12px;padding:5px 24px"><b>閲覧専用</b>：このアカウントは、内容を見ることだけができます。登録・変更などが必要なときは、権限を変えられる人に頼んでください。</div>`;
  if (!store.isPreview) return '';
  if (store.durable) {
    return `<div class="no-print" style="background:#e8f5ee;border-bottom:1px solid #1f8a5b;font-size:12px;padding:5px 24px">
      <b>開発中のプレビュー</b>：入力したデータは保存されます（ブラウザを閉じても残ります）。メールは実際には送りません。</div>`;
  }
  return `<div class="no-print" style="background:#fff8e6;border-bottom:1px solid #eda100;font-size:12px;padding:5px 24px;display:flex;gap:12px;align-items:center;flex-wrap:wrap">
    <span><b>保存先につながっていません</b>：変更はこのブラウザの中だけに仮に保存されます。大事なデータは入力しないでください。</span>
    <button class="btn small" id="resetPreview" style="margin-left:auto">データを最初の状態に戻す</button></div>`;
}

function render() {
  const name = (location.hash || '#list').slice(1);
  const m = /^([a-z]+)(?:-(.+))?$/.exec(name) || ['', 'list'];
  const route = m[1], arg = m[2] || '';
  homeBiz(route);
  let page;
  if (route === 'list') page = listPage();
  else if (route === 'invoice') page = detailPage(Number(arg));
  else if (route === 'edit') page = editPage({ id: Number(arg) });
  else if (route === 'copy') page = editPage({ copy: Number(arg) });
  else if (route === 'new') page = editPage({});
  else if (route === 'print') page = printPage(arg.split('-').map(Number).filter(Boolean));
  else if (route === 'clients') page = clientsPage();
  else if (route === 'client') page = clientEditPage(arg);
  else if (route === 'products') page = productsPage();
  else if (route === 'matrix') page = matrixPage();
  else if (route === 'cbm') page = cbmPage();
  else if (route === 'stock') page = stockPage();
  else if (route === 'props') page = propsPage();
  else if (route === 'sk') page = skPage(arg);
  else if (route === 'kanri') page = kanriPage();
  else if (route === 'fixed') page = fixedPage();
  else if (route === 'payments') page = paymentsPage();
  else if (route === 'report') page = reportPage();
  else if (route === 'year') page = yearPage();
  else if (route === 'settings') page = settingsPage();
  else if (route === 'expect') page = expectPage();
  else if (route === 'bulkmail') page = bulkMailPage(arg.split('-').map(Number).filter(Boolean));
  else if (route === 'catalog') page = catalogPage();
  else if (route === 'citem') page = catalogEditPage(arg);
  else page = listPage();
  if (!page) { location.hash = 'list'; return; }

  const f = takeFlash();
  const app = document.getElementById('app');
  if (page.bare) {
    app.innerHTML = previewBar() + page.html;
  } else {
    app.innerHTML = previewBar() + header(page.active || 'list')
      + `<main>${f ? `<div class="flash ${h(f[1])}">${h(f[0])}</div>` : ''}${page.html}</main>`;
  }
  document.title = (page.title ? page.title + ' | ' : '') + 'GROW 請求・入金管理';
  // ふつうは画面の一番上へ。一覧の絞り込みを変えたときだけ、絞り込みボタンが同じ高さに残るようにする
  const keep = once.keepTop; once.keepTop = null;
  const fl = keep != null ? app.querySelector(once.keepSel || '#filters') : null; once.keepSel = null;
  if (fl) {
    const y = Math.max(0, fl.getBoundingClientRect().top + window.scrollY - keep);
    const mainEl = app.querySelector('main'); if (mainEl) mainEl.style.minHeight = (y + window.innerHeight) + 'px'; // 件数が少なくても、位置が動かないだけの高さを確保する
    window.scrollTo(0, y);
  } else window.scrollTo(0, 0);

  // 事業タブ
  app.querySelectorAll('[data-biz]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault(); setBiz(a.dataset.biz); go(state.biz ? tabsOf(store.bizOf(state.biz))[0][0] : 'list');
  }));
  app.querySelectorAll('[data-only]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); setBiz(a.dataset.only); go(route === 'client' ? 'clients' : route); }));
  app.querySelectorAll('.biz-in, .top nav').forEach((w) => { const a = w.querySelector('a.on'); if (a && w.scrollWidth > w.clientWidth) w.scrollLeft = a.offsetLeft - w.offsetLeft - 40; }); // スマホ：選んでいる名前が見える位置に寄せる
  const rp = document.getElementById('resetPreview');
  if (rp) rp.addEventListener('click', async () => {
    if (!(await confirmBox('プレビューで行った変更を消して、最初のデータに戻します。よろしいですか？', '戻す'))) return;
    store.resetPreview(); await store.init(); go('list'); showFlash('最初の状態に戻しました。');
  });
  const lo = document.getElementById('logoutLink');
  if (lo) lo.addEventListener('click', async (e) => { e.preventDefault(); try { sessionStorage.removeItem('grow-mgt-state'); } catch (err) { /* 何もしない */ } await store.backend.signOut(); location.hash = ''; location.reload(); });
  if (page.mount) page.mount(app);
}

window.addEventListener('hashchange', render);
window.addEventListener('app:render', render);

// 保存に失敗したときは、黙って進めずに知らせる
window.addEventListener('unhandledrejection', async (e) => {
  const m = (e.reason && e.reason.message) || '';
  if (e.reason && e.reason.readOnly) { // 閲覧だけの人が変更しようとした：知らせて、画面のデータを元に戻す
    e.preventDefault();
    try { await store.init(store.backend); } catch (err) { /* 読み直せなくても、知らせは出す */ }
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    setTimeout(() => showFlash(m, 'err'), 50);
    return;
  }
  showFlash('保存できませんでした。画面を読み込み直して、もう一度お試しください。' + (m ? '（' + m + '）' : ''), 'err');
});

// どこにデータを置くかを決める
//  - Claudeのプレビューの中：プレビューに付いているデータベース
//  - 自分のパソコンでの試験（localhost）：ブラウザの中だけ
//  - それ以外（公開したアプリ）：Firebase
async function pickBackend() {
  const artifact = await artifactBackendOrNull();
  if (artifact) return artifact;
  let force = ''; try { force = localStorage.getItem('grow-mgt-backend') || ''; } catch (e) { force = ''; }
  const local = ['localhost', '127.0.0.1'].includes(location.hostname) || (window.claude && typeof window.claude.use === 'function');
  if (force !== 'firestore' && (local || force === 'local')) return null;
  const { FirestoreBackend } = await import('./backend-firestore.js');
  return new FirestoreBackend();
}

(async () => {
  const app = document.getElementById('app');
  try {
    const backend = await pickBackend();
    if (backend && backend.kind === 'artifact-db') backend.onProgress = (done, total) => {
      app.innerHTML = `<main><div class="card"><b>今までのデータを保存先に入れています…（${done} / ${total}）</b><p class="small muted">最初の1回だけ行います。終わるまで、この画面を閉じないでください。</p></div></main>`;
    };
    if (backend && backend.kind === 'firestore') {
      const { loginScreen, importScreen } = await import('./pages/boot.js');
      if (!(await backend.currentUser())) await loginScreen(app, backend);
      app.innerHTML = '<main><p class="muted">読み込み中…</p></main>';
      if (await backend.isEmpty()) await importScreen(app, backend);
      app.innerHTML = '<main><p class="muted">読み込み中…</p></main>';
    }
    await store.init(backend);
    if (state.biz !== 0 && !store.db.businesses.some((b) => b.id === state.biz)) state.biz = store.businesses()[0].id;
    render();
  } catch (e) {
    const denied = e && e.code === 'permission-denied';
    app.innerHTML = `<main><div class="flash err">${denied ? 'このアカウントには、データを見る権限がありません。管理者に確認してください。' : 'データを読み込めませんでした：' + h(e.message)}</div></main>`;
  }
})();
