// コンサルの請求：取引先が数字を入れるスプレッドシートを、サーバーが毎月読みに行く。
// ここは、その結果（入力済み／まだ／下書きを作った）を請求書の一覧に出す部品。
import { store } from './store.js';
import { h, yen, today } from './util.js';
import { showFlash } from './ui.js';

const conf = () => { try { const a = JSON.parse(store.setting('consul_sheets') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const LABEL = { created: ['下書きを作りました', 'b-sent'], exists: ['請求書あり', 'b-paid'], empty: ['先方の入力待ち', 'b-partial'], error: ['読み取れません', 'warn'] };

// プレビュー用：本物のスプレッドシートは読まず、見本を出す
function sample() {
  const t = today(), y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7));
  const back = Number(t.slice(8, 10)) > 25 ? 1 : 2; // 見本では「期限切れ」の表示も見えるよう、期限を過ぎた月を出す
  const d0 = new Date(Date.UTC(y, m - 1 - back, 1)); const pm = d0.getUTCMonth() + 1, py = d0.getUTCFullYear();
  const cs = store.db.clients.filter((c) => c.business_id === 5).slice(0, 3);
  const states = [{ state: 'created', number: t.replace(/-/g, '') + '-1', total: 251340, status: 'draft' }, { state: 'empty' }, { state: 'exists', number: '（作成済み）', total: 68000, status: 'sent' }];
  const result = {}; const list = [];
  states.forEach((s, i) => { const id = cs[i] ? cs[i].id : -(i + 1); result[id] = s; list.push({ client_id: id, name: cs[i] ? '' : '取引先' + 'ABC'[i] }); });
  return { conf: list, st: { ym: py + '-' + String(pm).padStart(2, '0'), month: pm, checked_at: t + ' 09:05:00', by: '自動（毎朝9時）', result }, simulated: true };
}

// 先方の入力の期限：対象の月の翌月25日。過ぎても未入力なら催促する
const deadlineOf = (ym) => { const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)); return (m === 12 ? y + 1 : y) + '-' + String(m === 12 ? 1 : m + 1).padStart(2, '0') + '-25'; };
const remindText = (name, month, url) => `${name} 御中\n\nいつもお世話になっております。${store.setting('company') || ''}です。\n${month}月分の数値のご入力がまだのようです。\nお手数ですが、下記のスプレッドシートへご入力をお願いいたします。\n${url ? '\n' + url + '\n' : ''}\nどうぞよろしくお願いいたします。`;

async function load() {
  const be = store.backend;
  if (be.consulStatus) return { conf: conf(), st: await be.consulStatus() };
  return store.isPreview ? sample() : { conf: [], st: null };
}

export async function mountConsul(box) {
  if (!box) return;
  let data;
  try { data = await load(); } catch (e) { return; }
  if (!data.conf.length) return; // スプレッドシートが未登録なら何も出さない
  const { st, simulated } = data;
  const rows = data.conf.map((c) => {
    const r = (st && st.result && st.result[String(c.client_id)]) || null;
    const name = (store.client(c.client_id) || {}).name || c.name || '（取引先なし）';
    const late = !!(r && r.state === 'empty' && st.ym && today() > deadlineOf(st.ym));
    const sentAt = r && r.reminded_at ? String(r.reminded_at).slice(5).replace('-', '/') : '';
    const [label, cls] = late && sentAt ? ['期限切れ・催促メール送信済（' + sentAt + '）', 'b-overdue'] : late ? ['期限切れ・催促しましょう', 'b-overdue'] : r ? (LABEL[r.state] || ['—', '']) : ['まだ読んでいません', ''];
    const url = c.spreadsheet_id ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(c.spreadsheet_id)}/edit` : '';
    const inv = r && r.number ? store.db.invoices.find((v) => v.number === r.number && v.client_id === c.client_id) : null;
    return `<tr><td>${h(name)}</td>
      <td><span class="badge ${cls}">${h(label)}</span>${r && r.state === 'error' && r.msg ? `<br><small class="muted">${h(r.msg)}</small>` : ''}</td>
      <td class="num">${r && r.total ? yen(r.total) : ''}</td>
      <td>${inv ? `<a href="#invoice-${inv.id}">${inv.status === 'draft' ? '下書きを確認する' : '請求書を開く'}</a>` : ''}${late ? `<button class="btn small" data-remind="${h(remindText(name, Number(st.month), url))}">催促の文面をコピー</button>` : ''}</td>
      <td>${url ? `<a href="${url}" target="_blank" rel="noopener">スプシを開く</a>` : ''}</td></tr>`;
  }).join('');
  box.innerHTML = `<section class="card" style="margin-bottom:14px">
    <div class="head-row" style="margin-bottom:6px">
      <b>スプレッドシートからの請求${st ? `（${Number(st.month)}月分）` : ''}</b>
      ${store.can('edit') ? '<button class="btn small" id="consulRun">今すぐ読みに行く</button>' : ''}
    </div>
    <p class="small muted" style="margin:0 0 8px">毎月10日から、毎朝9時に先方のスプレッドシートを読みます。入力が済んでいれば、前の月の分の請求書を「下書き」で作ります。内容を確かめてから送ってください。先方の入力の期限は25日です。過ぎても入力がないときは、催促の連絡をしてください。</p>
    <div class="table-wrap"><table class="mini"><tr><th>取引先</th><th>状況</th><th class="num">金額</th><th></th><th></th></tr>${rows}</table></div>
    <p class="small muted" style="margin:8px 0 0">${st ? `最後に読んだ日時：${h(String(st.checked_at).slice(0, 16))}（${h(st.by || '')}）` : 'まだ一度も読んでいません。'}　／　催促メールの自動送信：${store.setting('consul_remind_auto') === '1' ? 'オン（26日の朝、未入力の先方へ1回送ります）' : 'オフ'}${simulated ? '　※プレビューの見本です（実際のスプレッドシートは読んでいません）' : ''}</p>
  </section>`;
  box.querySelectorAll('[data-remind]').forEach((b) => b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(b.dataset.remind); b.textContent = 'コピーしました'; }
    catch (e) { showFlash('コピーできませんでした。', 'err'); }
  }));
  const btn = box.querySelector('#consulRun');
  if (btn) btn.addEventListener('click', async () => {
    if (!store.backend.consulRun) { showFlash('プレビューでは、スプレッドシートを読みに行きません。', 'warn'); return; }
    btn.disabled = true; btn.textContent = '読んでいます…';
    try {
      const r = await store.backend.consulRun();
      if (r && r.skipped) { showFlash(r.skipped, 'err'); btn.disabled = false; btn.textContent = '今すぐ読みに行く'; return; }
      location.reload(); // 新しくできた下書きを一覧に出すため、読み込み直す
    } catch (e) { showFlash('読みに行けませんでした。' + (e && e.message ? '（' + e.message + '）' : ''), 'err'); btn.disabled = false; btn.textContent = '今すぐ読みに行く'; }
  });
}
