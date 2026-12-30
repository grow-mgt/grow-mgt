// PDF保存用：選んだ請求書を1つずつ改ページして並べる（今までの print_bulk.php と同じ）
import { store } from '../store.js';
import { renderInvoiceDoc, fitDocs } from '../doc.js';
import { h } from '../util.js';
import { wireOutput } from '../pdf-save.js';

export function printPage(ids) {
  const invs = ids.map((id) => store.invoiceFull(id)).filter(Boolean);
  if (!invs.length) return null;
  const back = invs.length === 1 ? 'invoice-' + invs[0].id : 'list';
  return {
    bare: true, title: '印刷・PDFで保存',
    html: `<div class="no-print" style="background:#1f2430;color:#fff;padding:10px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;position:sticky;top:0;z-index:5">
        <b>${invs.length}件の請求書</b>
        <span id="printMsg" class="small" style="color:#ffd27a"></span>
        <span style="margin-left:auto;display:flex;gap:8px"><a class="btn small" href="#${h(back)}">戻る</a><button class="btn small" id="doPrint">印刷</button><button class="btn primary small" id="doPdf">PDFで保存</button></span>
      </div>
      <div style="background:#fff">${invs.map((v) => `<div class="pb">${renderInvoiceDoc(v)}</div>`).join('')}</div>`,
    mount(root) {
      fitDocs(root);
      wireOutput(root.querySelector('#doPrint'), root.querySelector('#doPdf'), () => invs, { isPreview: store.isPreview, say: (m) => { root.querySelector('#printMsg').textContent = m; } });
    },
  };
}
