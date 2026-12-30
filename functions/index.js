// メール送信（Cloud Functions）。
// 送信サービス Brevo の鍵は Firebase のシークレット（BREVO_API_KEY）に入れる。コードには書かない。
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");

admin.initializeApp();
const BREVO_API_KEY = defineSecret("BREVO_API_KEY");

const isEmail = (s) => typeof s === "string" && /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(s);
const splitList = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);

// 権限の名簿（meta/access）で、その人にチェックが入っているか。key：edit, send, del, settings, export, backup, roles
async function can(auth, key) {
  const email = String((auth && auth.token && auth.token.email) || "").toLowerCase();
  if (!email) return false;
  const snap = await admin.firestore().doc("meta/access").get();
  const people = snap.exists ? snap.data().people || {} : {};
  return !!(people[email] && people[email][key] === true);
}

// 設定画面に登録してある担当者（差し出し人にできるのは、この人たちだけ）
async function loadSettings() {
  const snap = await admin.firestore().doc("settings/main").get();
  return snap.exists ? snap.data().values || {} : {};
}
function staffOf(values) {
  try {
    const a = JSON.parse(values.staff || "[]");
    return Array.isArray(a) ? a.filter((x) => x && x.email) : [];
  } catch (e) {
    return [];
  }
}

// 請求書を見るページの置き場所（ここ以外のリンクは、ボタンにしない）
const ALLOWED_VIEW = ["https://grow-mgt.github.io/grow-mgt/view.html?t="];
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const para = (text) => esc(text.trim()).replace(/\n/g, "<br>");

// 本文（文字）から、ボタンつきのHTMLメールを作る。リンクの行はボタンに置き換える
function invoiceHtml(body, url) {
  const lines = String(body).replace(/\r\n?/g, "\n").split("\n");
  const at = lines.findIndex((l) => l.includes(url));
  const before = (at >= 0 ? lines.slice(0, at) : lines).join("\n");
  const after = at >= 0 ? lines.slice(at + 1).join("\n") : "";
  // 書体はゴシック体（端末の標準の書体）。メールソフトによっては指定が引き継がれないので、すべての部品に直接付ける
  const ff = "font-family:-apple-system,BlinkMacSystemFont,Helvetica Neue,Hiragino Sans,Hiragino Kaku Gothic ProN,Yu Gothic,Meiryo,Arial,sans-serif;";
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body,table,td,div,p,a,span{${ff}}</style></head><body style="margin:0;padding:0;background:#f4f5f7;${ff}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;${ff}"><tr><td align="center" style="padding:24px 12px;${ff}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;${ff}"><tr><td style="padding:32px 28px;${ff}font-size:15px;line-height:1.8;color:#222222;">
<div style="${ff}">${para(before)}</div>
<div style="${ff}text-align:center;padding:28px 0 8px;font-weight:bold;font-size:14px;">下のボタンから請求書の内容をご確認ください。<br>PDFで保存・印刷することもできます。</div>
<div style="${ff}text-align:center;padding:12px 0 28px;"><a href="${esc(url)}" style="${ff}display:inline-block;background:#2f6fde;color:#ffffff;text-decoration:none;font-weight:bold;font-size:19px;padding:15px 44px;border-radius:999px;">請求書を確認する</a></div>
${after.trim() !== "" ? `<div style="${ff}">${para(after)}</div>` : ""}
<div style="${ff}border-top:1px solid #dddddd;margin-top:24px;padding-top:14px;font-size:12px;line-height:1.7;color:#777777;">ボタンが開けない場合は、下のリンクをブラウザに貼り付けてください。<br><a href="${esc(url)}" style="${ff}color:#777777;word-break:break-all;">${esc(url)}</a><br>このメールにそのまま返信すると、担当者に届きます。</div>
</td></tr></table></td></tr></table></body></html>`;
}

exports.sendMail = onCall(
  { secrets: [BREVO_API_KEY], region: "asia-northeast1", maxInstances: 5 },
  async (request) => {
    // ログインしていない人からの送信は受け付けない
    if (!request.auth) throw new HttpsError("unauthenticated", "ログインが必要です。");
    if (!(await can(request.auth, "send"))) throw new HttpsError("permission-denied", "メール送信の権限がありません。");

    const { from, to, cc, subject, body, attachments, invoiceUrl } = request.data || {};
    const toList = splitList(to);
    const ccList = splitList(cc);

    if (!isEmail(from)) throw new HttpsError("invalid-argument", "差し出し人を選んでください。");
    if (!toList.length) throw new HttpsError("invalid-argument", "送付先のメールアドレスを入力してください。");
    for (const a of toList.concat(ccList)) {
      if (!isEmail(a)) throw new HttpsError("invalid-argument", "メールアドレスの形式が正しくありません：" + a);
    }
    if (toList.length + ccList.length > 10) throw new HttpsError("invalid-argument", "宛先は合わせて10件までにしてください。");
    if (typeof subject !== "string" || subject.trim() === "") throw new HttpsError("invalid-argument", "件名が空です。");
    if (typeof body !== "string" || body.trim() === "") throw new HttpsError("invalid-argument", "本文が空です。");

    // 添付（CSVなど）：3つまで、合わせて約3MBまで
    const files = Array.isArray(attachments) ? attachments : [];
    if (files.length && !(await can(request.auth, "export"))) throw new HttpsError("permission-denied", "CSVを添付して送る権限がありません。");
    if (files.length > 3) throw new HttpsError("invalid-argument", "添付は3つまでにしてください。");
    let size = 0;
    for (const f of files) {
      if (!f || typeof f.name !== "string" || !/^[^\\/:*?"<>|\r\n]{1,80}\.(csv|pdf)$/i.test(f.name)) throw new HttpsError("invalid-argument", "添付のファイル名が正しくありません。");
      if (typeof f.content !== "string" || !/^[A-Za-z0-9+/=]+$/.test(f.content)) throw new HttpsError("invalid-argument", "添付の中身が正しくありません。");
      size += f.content.length;
    }
    if (size > 4000000) throw new HttpsError("invalid-argument", "添付が大きすぎます。");

    const values = await loadSettings();
    const me = staffOf(values).find((s) => String(s.email).toLowerCase() === from.toLowerCase());
    if (!me) throw new HttpsError("permission-denied", "この差し出し人は、設定の担当者に登録されていません。");

    const company = String(values.company || "").trim();
    // 差出人の表示は会社名。設定の「相手に見える名前」に入れた人は「会社名 名前」にする
    const show = String(me.show || "").replace(/[\r\n<>"]/g, "").trim().slice(0, 30);
    const senderName = show ? (company + " " + show).trim() : company;

    const payload = {
      sender: senderName ? { email: me.email, name: senderName } : { email: me.email },
      replyTo: { email: me.email }, // 返信は担当者のアドレスへ
      to: toList.map((email) => ({ email })),
      subject: subject.trim(),
      textContent: body,
    };
    // 請求書のメール：リンクの行を「請求書を確認する」ボタンにしたHTML版も付ける（文字だけの版も一緒に送る）
    if (invoiceUrl != null && invoiceUrl !== "") {
      if (typeof invoiceUrl !== "string" || !ALLOWED_VIEW.some((p) => invoiceUrl.startsWith(p)) || /[\s"'<>]/.test(invoiceUrl)) {
        throw new HttpsError("invalid-argument", "請求書のリンクが正しくありません。");
      }
      payload.htmlContent = invoiceHtml(body, invoiceUrl);
    }
    if (ccList.length) payload.cc = ccList.map((email) => ({ email }));
    // 請求書のメールを担当者個人のアドレスから送ったときは、控えを共通の受信箱（設定の mail_copy_to）にも届ける
    const copyTo = String(values.mail_copy_to || "").trim();
    if (payload.htmlContent && isEmail(copyTo)) {
      const used = toList.concat(ccList, [me.email]).map((a) => a.toLowerCase());
      if (!used.includes(copyTo.toLowerCase())) payload.bcc = [{ email: copyTo }];
    }
    if (files.length) payload.attachment = files.map((f) => ({ name: f.name, content: f.content }));

    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": BREVO_API_KEY.value(), "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      let detail = "";
      try { detail = (await res.json()).message || ""; } catch (e) { detail = ""; }
      console.error("brevo error", res.status, detail);
      throw new HttpsError("internal", "送信サービスが受け付けませんでした（" + res.status + "）" + (detail ? "：" + detail : ""));
    }
    const data = await res.json();
    return { ok: true, messageId: data.messageId || null };
  }
);

// 先方が請求書を見るページ（view.html）に、その請求書1枚分のデータを渡す。ログイン不要。リンクの合言葉（token）を知っている人だけが見られる
exports.viewInvoice = onRequest(
  { region: "asia-northeast1", maxInstances: 5, cors: ["https://grow-mgt.github.io"] },
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    const t = String(req.query.t || "");
    if (req.method !== "GET" || !/^[a-f0-9]{32,64}$/.test(t)) { res.status(400).json({ error: "リンクが正しくありません。" }); return; }
    const db = admin.firestore();
    const snap = await db.collection("invoices").where("token", "==", t).limit(1).get();
    if (snap.empty) { res.status(404).json({ error: "請求書が見つかりません。リンクをもう一度お確かめください。" }); return; }
    const ref = snap.docs[0].ref, inv = snap.docs[0].data();
    if (inv.status === "draft") { res.status(404).json({ error: "この請求書は、まだ発行されていません。" }); return; }

    const [cSnap, bSnap, values] = await Promise.all([
      db.doc("clients/" + inv.client_id).get(),
      db.doc("businesses/" + (inv.business_id || 1)).get(),
      loadSettings(),
    ]);
    const c = cSnap.exists ? cSnap.data() : {};
    const b = bSnap.exists ? bSnap.data() : {};

    // 開いた記録を残す（送付済み → 開封済み）
    try {
      const now = new Date().toISOString().slice(0, 19).replace("T", " ");
      const upd = { open_count: admin.firestore.FieldValue.increment(1) };
      if (!inv.opened_at) upd.opened_at = now;
      if (inv.status === "sent") {
        upd.status = "opened";
        upd.events = admin.firestore.FieldValue.arrayUnion({ id: Date.now() * 1000, type: "open", detail: "先方が請求書を開きました", created_at: now });
      }
      await ref.update(upd);
    } catch (e) { console.error("open mark failed", e); }

    const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k] == null ? "" : o[k]]));
    res.json({
      invoice: {
        ...pick(inv, ["number", "title", "issue_date", "due_date", "notes", "withholding", "tax_mode", "business_id", "status"]),
        items: (inv.items || []).map((it) => pick(it, ["name", "qty", "unit", "price", "tax_rate", "product_id", "item_date", "ship_to"])),
        client_name: c.name || "", honorific: c.honorific || "", corp_name: c.corp_name || "", merge_items: Number(c.merge_items) === 1 ? 1 : 0,
      },
      settings: pick(values, ["company", "representative", "reg_no", "postal", "address", "tel", "fax", "email", "seal_image", "bank"]),
      business: { id: inv.business_id || 1, bank: b.bank || "" },
    });
  }
);

/* ---------- バックアップ ----------
   毎日3時（日本時間）に、全部のデータを1つのファイル（JSON）にして、バックアップ用の置き場所（Cloud Storage）に保存する。
   ファイルの形は、アプリの「最初のデータを取り込む」と同じ。90日たったファイルは自動で消える（置き場所の設定）。 */
const BACKUP_BUCKET = "grow-mgt-backups-922316623607";
const BACKUP_COLS = ["businesses", "clients", "products", "clientPrices", "recurring", "invoices", "catalog"];
const BACKUP_NAME = /^backup_\d{4}-\d{2}-\d{2}_\d{4}\.json$/;

async function makeBackup(by) {
  const db = admin.firestore();
  const out = { version: "backup-1", exported_at: new Date().toISOString(), by };
  const snaps = await Promise.all(BACKUP_COLS.map((c) => db.collection(c).get()));
  BACKUP_COLS.forEach((c, i) => { out[c] = snaps[i].docs.map((d) => d.data()); });
  const st = await db.doc("settings/main").get();
  out.settings = st.exists ? st.data().values || {} : {};
  const packs = await db.collection("cbmPacks").get();
  out.cbmLines = packs.docs.map((d) => d.data()).sort((a, b) => a.n - b.n).flatMap((p) => p.lines || []);
  const jst = new Date(Date.now() + 9 * 3600 * 1000).toISOString();
  const name = `backup_${jst.slice(0, 10)}_${jst.slice(11, 13)}${jst.slice(14, 16)}.json`;
  const text = JSON.stringify(out);
  await admin.storage().bucket(BACKUP_BUCKET).file(name).save(text, { contentType: "application/json", resumable: false });
  const counts = Object.fromEntries(BACKUP_COLS.map((c) => [c, out[c].length]).concat([["cbmLines", out.cbmLines.length]]));
  const at = jst.slice(0, 16).replace("T", " ");
  await db.doc("meta/backup").set({ last_at: at, last_file: name, size: text.length, counts, by });
  return { name, at, size: text.length, counts };
}

exports.dailyBackup = onSchedule(
  { schedule: "every day 03:00", timeZone: "Asia/Tokyo", region: "asia-northeast1", timeoutSeconds: 300, retryCount: 2 },
  async () => { await makeBackup("自動（毎日3時）"); }
);

// アプリの設定画面から：今すぐバックアップ（run）／一覧（list）／1つを取り出す（get）
exports.backups = onCall(
  { region: "asia-northeast1", maxInstances: 2, timeoutSeconds: 120 },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "ログインが必要です。");
    const { action, name } = request.data || {};
    if (!(await can(request.auth, "backup"))) throw new HttpsError("permission-denied", "バックアップの権限がありません。");
    const bucket = admin.storage().bucket(BACKUP_BUCKET);
    if (action === "run") return makeBackup(request.auth.token.email || "アプリから");
    if (action === "list") {
      const [files] = await bucket.getFiles({ prefix: "backup_" });
      return {
        files: files.filter((f) => BACKUP_NAME.test(f.name))
          .map((f) => ({ name: f.name, size: Number(f.metadata.size || 0) }))
          .sort((a, b) => b.name.localeCompare(a.name)).slice(0, 100),
      };
    }
    if (action === "get") {
      if (typeof name !== "string" || !BACKUP_NAME.test(name)) throw new HttpsError("invalid-argument", "ファイル名が正しくありません。");
      const [buf] = await bucket.file(name).download();
      return { name, text: buf.toString("utf8") };
    }
    throw new HttpsError("invalid-argument", "操作が正しくありません。");
  }
);

/* ---------- コンサルの請求：取引先が数字を入れるスプレッドシートを読み、請求書の下書きを作る ---------- */
// どのスプシを読むかは、設定（settings/main の consul_sheets）に入れておく。コードには書かない。
// 形：[{ client_id, kind: "yushikai" | "beconnect" | "fulltize", spreadsheet_id, sheet }]（sheet の {year} は年に置き換わる）
const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const CONSUL_BIZ = 5;
const pad2 = (n) => String(n).padStart(2, "0");
const jstNow = () => new Date(Date.now() + 9 * 3600 * 1000);
const num = (v) => (typeof v === "number" && isFinite(v) ? v : 0);
const cellIs = (v, s) => String(v == null ? "" : v).replace(/\s/g, "") === s;

async function readSheet(spreadsheetId, sheet) {
  const { GoogleAuth } = require("google-auth-library");
  const client = await new GoogleAuth({ scopes: [SHEETS_SCOPE] }).getClient();
  const range = encodeURIComponent(`'${sheet}'!A1:Z60`);
  const r = await client.request({ url: `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}?valueRenderOption=UNFORMATTED_VALUE` });
  return (r.data && r.data.values) || [];
}

// 表から、その年・月の行を探して金額を出す。入力がまだなら filled:false
function parseConsul(kind, rows, year, month) {
  const at = (r, c) => (rows[r] ? rows[r][c] : undefined);
  const label = month + "月";
  if (kind === "yushikai") { // A列＝月、C・D列＝報酬、次の行のE列＝請求額の合計
    const r = rows.findIndex((row) => cellIs(row[0], label));
    if (r < 0) return { error: "月の行が見つかりません" };
    const filled = num(at(r, 2)) + num(at(r, 3)) > 0;
    const amount = Math.round(num(at(r + 1, 4)));
    return { filled: filled && amount > 0, items: [{ name: "コンサルティング料", qty: 1, price: amount, tax_rate: 0 }], tax_mode: "exclude" };
  }
  const head = rows[0] || [];
  const c0 = head.findIndex((v) => cellIs(v, year + "年度") || cellIs(v, year + "年"));
  if (c0 < 0) return { error: year + "年の欄が見つかりません" };
  const r = rows.findIndex((row) => cellIs(row[c0], label));
  if (r < 0) return { error: "月の行が見つかりません" };
  if (kind === "beconnect") { // 月の行＝報酬、次の行＝請求額（合計は3列右）
    const amount = Math.round(num(at(r + 1, c0 + 3)));
    return { filled: num(at(r, c0 + 2)) > 0 && amount > 0, items: [{ name: "コンサルティング料", qty: 1, price: amount, tax_rate: 0 }], tax_mode: "exclude" };
  }
  if (kind === "fulltize") { // 人数×単価（税込）
    const g = num(at(r, c0 + 1)), e = num(at(r, c0 + 2));
    const items = [{ name: "グランテージ聖", qty: g, price: 2000, tax_rate: 10 }, { name: "英乃里", qty: e, price: 800, tax_rate: 10 }].filter((x) => x.qty > 0);
    return { filled: items.length > 0, items, tax_mode: "include" };
  }
  return { error: "表の種類が正しくありません" };
}

function totalsOf(items, mode) {
  const byRate = {};
  for (const it of items) byRate[it.tax_rate] = (byRate[it.tax_rate] || 0) + Math.round(it.qty * Math.trunc(it.price));
  let subtotal = 0, tax = 0;
  for (const k of Object.keys(byRate)) {
    const rate = Number(k), sum = byRate[k];
    const t = mode === "include" && rate > 0 ? Math.floor(sum * rate / (100 + rate)) : Math.floor(sum * rate / 100);
    subtotal += mode === "include" && rate > 0 ? sum - t : sum; tax += t;
  }
  return { subtotal, tax, total: subtotal + tax };
}

// 前の月の分を読み、まだ無ければ下書きを作る。結果は meta/consulSheets に残す（アプリの画面に出す）
async function runConsulSheets(by, opt = {}) {
  const db = admin.firestore();
  const values = await loadSettings();
  let conf = [];
  try { conf = JSON.parse(values.consul_sheets || "[]"); } catch (e) { conf = []; }
  if (!Array.isArray(conf) || !conf.length) return { skipped: "スプレッドシートが未登録です。" };

  const now = jstNow();
  const today = now.toISOString().slice(0, 10);
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const year = prev.getUTCFullYear(), month = prev.getUTCMonth() + 1, ym = year + "-" + pad2(month);
  const title = `コンサルティング料 ${month}月分`;
  const due = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 0)).toISOString().slice(0, 10); // 発行の翌月末
  const stamp = now.toISOString().slice(0, 19).replace("T", " ");
  const nowUtc = new Date().toISOString().slice(0, 19).replace("T", " ");

  // 今日の日付で始まる請求書番号の続き
  const d8 = today.replace(/-/g, "");
  const sameDay = await db.collection("invoices").where("number", ">=", d8 + "-").where("number", "<", d8 + ".").get();
  let seq = 0;
  sameDay.forEach((doc) => { const m = /^\d{8}-(\d+)$/.exec(doc.data().number || ""); if (m) seq = Math.max(seq, Number(m[1])); });

  const result = {};
  for (const c of conf) {
    const key = String(c.client_id);
    try {
      const ref = `consul:${c.client_id}:${ym}`;
      const mine = await db.collection("invoices").where("client_id", "==", Number(c.client_id)).get();
      const exists = mine.docs.map((x) => x.data()).find((v) => v.source_ref === ref || (v.title === title && String(v.issue_date || "") >= ym + "-01"));
      if (exists) { result[key] = { state: "exists", number: exists.number, total: exists.total, status: exists.status }; continue; }
      const rows = await readSheet(c.spreadsheet_id, String(c.sheet || "").replace("{year}", String(year)));
      const p = parseConsul(c.kind, rows, year, month);
      if (p.error) { result[key] = { state: "error", msg: p.error }; continue; }
      if (!p.filled) { result[key] = { state: "empty" }; continue; }
      const t = totalsOf(p.items, p.tax_mode);
      const id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
      seq += 1;
      const inv = {
        id, number: `${d8}-${seq}`, client_id: Number(c.client_id), business_id: CONSUL_BIZ, title, issue_date: today, due_date: due, notes: "",
        withholding: 0, withholding_amount: 0, tax_mode: p.tax_mode, subtotal: t.subtotal, tax: t.tax, total: t.total,
        items: p.items.map((it, i) => ({ id: id + 1 + i, name: it.name, qty: it.qty, price: it.price, amount: Math.round(it.qty * it.price), tax_rate: it.tax_rate, unit: "", item_date: "", ship_to: "", product_id: null })),
        token: require("crypto").randomBytes(20).toString("hex"), status: "draft", incomplete: 0,
        sent_at: null, opened_at: null, open_count: 0, paid_at: null, paid_amount: 0, payments: [],
        events: [{ id: id + 50, type: "create", detail: `スプレッドシートから下書きを作成（${month}月分）`, created_at: nowUtc }],
        source_ref: ref, created_at: nowUtc, updated_at: nowUtc,
      };
      await db.doc("invoices/" + id).set(inv);
      result[key] = { state: "created", number: inv.number, total: inv.total, status: "draft" };
    } catch (e) {
      console.error("consulSheets", key, e);
      result[key] = { state: "error", msg: "読み取れませんでした（共有の設定を確かめてください）" };
    }
  }
  // 催促メール：期限（25日）を過ぎても入力がない取引先へ、1回だけ自動で送る。
  // 設定の consul_remind_auto が "1" のときだけ。毎朝の自動実行のときだけ（画面のボタンからは送らない）
  const prevSnap = await db.doc("meta/consulSheets").get();
  const reminded = prevSnap.exists && prevSnap.data().ym === ym ? prevSnap.data().reminded || {} : {};
  if (opt.remind && values.consul_remind_auto === "1" && now.getUTCDate() >= 26) {
    const staff = staffOf(values);
    const from = isEmail(values.consul_remind_from) ? values.consul_remind_from : (staff[0] && staff[0].email) || "";
    const company = String(values.company || "").trim();
    for (const c of conf) {
      const key = String(c.client_id);
      if (!result[key] || result[key].state !== "empty" || reminded[key]) continue;
      try {
        const cs = await db.doc("clients/" + c.client_id).get();
        const cl = cs.exists ? cs.data() : {};
        const toList = splitList(cl.email).filter(isEmail), ccList = splitList(cl.cc).filter(isEmail);
        if (!isEmail(from) || !toList.length) { result[key].remind = "no_email"; continue; }
        const url = `https://docs.google.com/spreadsheets/d/${c.spreadsheet_id}/edit`;
        const body = `${cl.name || ""}\n${cl.contact ? cl.contact + "\n" : ""}\nいつもお世話になっております。${company}です。\n${month}月分の数値のご入力がまだのようです。\nお手数ですが、下記のスプレッドシートへご入力をお願いいたします。\n\n${url}\n\n行き違いでご入力いただいておりましたら、ご容赦ください。\nどうぞよろしくお願いいたします。`;
        const payload = { sender: company ? { email: from, name: company } : { email: from }, replyTo: { email: from }, to: toList.map((email) => ({ email })), subject: `${month}月分の数値ご入力のお願い`, textContent: body };
        if (ccList.length) payload.cc = ccList.map((email) => ({ email }));
        const res = await fetch("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": BREVO_API_KEY.value(), "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload) });
        if (!res.ok) { console.error("consul remind brevo", key, res.status); result[key].remind = "failed"; continue; }
        reminded[key] = today;
      } catch (e) { console.error("consul remind", key, e); result[key].remind = "failed"; }
    }
  }
  for (const key of Object.keys(reminded)) if (result[key]) result[key].reminded_at = reminded[key];
  const out = { ym, month, checked_at: stamp, by, result, reminded };
  await db.doc("meta/consulSheets").set(out);
  return out;
}

// 毎月10日から月末まで、毎朝9時5分に読みに行く（入力がまだの取引先は、次の日にまた読む）。
// 先方の入力の期限は25日。26日からはアプリの画面に「催促しましょう」と出す（遅れて入力された分も拾えるよう、読むのは月末まで続ける）
exports.consulSheetsDaily = onSchedule(
  { schedule: "5 9 10-31 * *", timeZone: "Asia/Tokyo", region: "asia-northeast1", timeoutSeconds: 120, retryCount: 0, secrets: [BREVO_API_KEY] },
  async () => { await runConsulSheets("自動（毎朝9時）", { remind: true }); }
);

// アプリから：今すぐ読みに行く
exports.consulSheets = onCall(
  { region: "asia-northeast1", maxInstances: 2, timeoutSeconds: 120 },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "ログインが必要です。");
    if (!(await can(request.auth, "edit"))) throw new HttpsError("permission-denied", "請求書を作る権限がありません。");
    return runConsulSheets(request.auth.token.email || "アプリから");
  }
);
