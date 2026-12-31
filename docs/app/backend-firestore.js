// 本番の保存先：Firebase（Firestore）。ログインした担当者だけが読み書きできる。
// 置き方：コレクション（invoices, clients, …）の下に、idを名前にした文書を1件ずつ。設定は settings/main、明細の控えは cbmPacks/p0, p1, …
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, setPersistence, browserLocalPersistence }
  from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, deleteDoc, writeBatch }
  from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-lite.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';
import { firebaseConfig } from './firebase-config.js';

const COLLECTIONS = ['businesses', 'clients', 'products', 'clientPrices', 'recurring', 'invoices', 'catalog'];
const CHUNK = 100; // 明細の控え（cbmLines）は100行ずつ1つにまとめて置く
const plain = (o) => JSON.parse(JSON.stringify(o)); // undefined を落とす（Firestoreは受け付けないため）
const priceKey = (r) => r.client_id + '_' + r.product_id;
const packs = (lines) => { const out = []; for (let n = 0; n * CHUNK < lines.length; n++) out.push({ n, lines: lines.slice(n * CHUNK, (n + 1) * CHUNK) }); return out; };

export class FirestoreBackend {
  constructor() {
    this.kind = 'firestore';
    this.app = initializeApp(firebaseConfig);
    this.auth = getAuth(this.app);
    this.fs = getFirestore(this.app);
    this.fn = getFunctions(this.app, 'asia-northeast1');
    this.packCount = 0;
    this.people = {}; // 権限の名簿：{ メールアドレス: { name, edit, send, del, settings, export, backup, roles } }
  }

  /* ---- 権限（人ごとに、できることをチェックで決める） ---- */
  // 自分にその権限があるか。名簿にいない人は、見るだけ
  can(key) { const me = this.people[String(this.userEmail() || '').toLowerCase()]; return !!(me && me[key] === true); }
  async savePeople(people) {
    await setDoc(doc(this.fs, 'meta', 'access'), { people, updated_at: new Date().toISOString(), updated_by: this.userEmail() });
    this.people = people;
  }

  /* ---- バックアップ ---- */
  // 最後のバックアップ（毎日3時の自動、または手動）
  async backupInfo() { const d = await getDoc(doc(this.fs, 'meta', 'backup')); return d.exists() ? d.data() : null; }
  // action：run（今すぐ）／list（一覧）／get（1つ取り出す）
  async backups(action, name) {
    try { return (await httpsCallable(this.fn, 'backups', { timeout: 120000 })({ action, name })).data; }
    catch (e) {
      if (e && e.code === 'functions/not-found') throw new Error('バックアップの仕組みが、まだFirebaseに入っていません。');
      throw new Error(e && e.message ? e.message : 'バックアップを扱えませんでした。');
    }
  }

  /* ---- メール ---- */
  // 送るのは Cloud Functions の sendMail（差し出し人は、設定に登録した担当者だけ）
  async sendMail({ from, to, cc, subject, body, attachments, invoiceUrl }) {
    try {
      const r = await httpsCallable(this.fn, 'sendMail')({ from, to, cc: cc || '', subject, body, attachments: attachments || [], invoiceUrl: invoiceUrl || '' });
      return r.data;
    } catch (e) {
      if (e && e.code === 'functions/not-found') throw new Error('メール送信の仕組みが、まだFirebaseに入っていません。');
      throw new Error(e && e.message ? e.message : 'メールを送れませんでした。');
    }
  }

  /* ---- ログイン ---- */
  // 今ログインしている人（いなければ null）。最初の1回は、前回のログインが残っているかの確認を待つ
  // コンサルの請求：スプレッドシートを読んだ結果（サーバーが残す）と、今すぐ読みに行く
  async consulStatus() { const d = await getDoc(doc(this.fs, 'meta', 'consulSheets')); return d.exists() ? d.data() : null; }
  async consulRun() { return (await httpsCallable(this.fn, 'consulSheets')({})).data; }

  // 資料のファイル（PDFなど）を Firebase Storage に置き、開くためのURLを返す
  async uploadFile(file, folder) {
    const { getStorage, ref, uploadBytes, getDownloadURL } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js');
    const safe = String(file.name || 'file').replace(/[^\w.\-ぁ-んァ-ヶ一-龠ー]+/g, '_').slice(-80);
    const r = ref(getStorage(this.app), `${folder}/${Date.now()}_${safe}`);
    await uploadBytes(r, file, { contentType: file.type || 'application/pdf' });
    return { url: await getDownloadURL(r) };
  }

  currentUser() {
    return new Promise((resolve) => { const off = onAuthStateChanged(this.auth, (u) => { off(); resolve(u); }); });
  }
  async signIn(email, password) {
    await setPersistence(this.auth, browserLocalPersistence);
    return (await signInWithEmailAndPassword(this.auth, email, password)).user;
  }
  signOut() { return signOut(this.auth); }
  resetPassword(email) { return sendPasswordResetEmail(this.auth, email); }
  userEmail() { return this.auth.currentUser ? this.auth.currentUser.email : ''; }

  /* ---- 読む ---- */
  async load() {
    const out = { settings: {} };
    const snaps = await Promise.all(COLLECTIONS.map((c) => getDocs(collection(this.fs, c))));
    COLLECTIONS.forEach((c, i) => { out[c] = snaps[i].docs.map((d) => d.data()); });
    const st = await getDoc(doc(this.fs, 'settings', 'main'));
    if (st.exists()) out.settings = st.data().values || {};
    const ac = await getDoc(doc(this.fs, 'meta', 'access'));
    this.people = ac.exists() ? (ac.data().people || {}) : {};
    const ps = await getDocs(collection(this.fs, 'cbmPacks'));
    this.packCount = ps.size;
    out.cbmLines = ps.docs.map((d) => d.data()).sort((a, b) => a.n - b.n).flatMap((p) => p.lines || []);
    return out;
  }
  async readAll(col) { return (await getDocs(collection(this.fs, col))).docs.map((d) => d.data()); }
  // まだ何も入っていないか（最初のデータの取り込みが必要か）
  async isEmpty() {
    const meta = await getDoc(doc(this.fs, 'meta', 'main'));
    return !meta.exists();
  }

  /* ---- 書く ---- */
  async put(db, col, id, data) {
    if (col === 'settings') { await setDoc(doc(this.fs, 'settings', 'main'), { values: plain(db.settings) }); return; }
    if (col === 'cbmLines') { // 明細の控えは、100行ずつにまとめて置き直す
      const list = packs(db.cbmLines);
      for (const p of list) await setDoc(doc(this.fs, 'cbmPacks', 'p' + p.n), plain(p));
      for (let k = list.length; k < this.packCount; k++) await deleteDoc(doc(this.fs, 'cbmPacks', 'p' + k));
      this.packCount = list.length; return;
    }
    await setDoc(doc(this.fs, col, String(id)), plain(data));
  }
  // 長い文字のデータ：20万文字ずつに分けて meta の下に置く
  async putBlob(key, text) {
    const N = 200000, count = Math.ceil(text.length / N) || 1, stamp = new Date().toISOString();
    for (let i = 0; i < count; i++) await setDoc(doc(this.fs, 'meta', `${key}_${i}`), { text: text.slice(i * N, (i + 1) * N), stamp });
    await setDoc(doc(this.fs, 'meta', key), { count, stamp, by: this.userEmail() });
  }
  async getBlob(key) {
    const head = await getDoc(doc(this.fs, 'meta', key)); if (!head.exists()) return null;
    const { count, stamp } = head.data();
    const parts = await Promise.all(Array.from({ length: count }, (_, i) => getDoc(doc(this.fs, 'meta', `${key}_${i}`))));
    if (parts.some((p) => !p.exists() || p.data().stamp !== stamp)) throw new Error('保存した明細がそろっていません。もう一度ファイルを読み込んでください。');
    return parts.map((p) => p.data().text).join('');
  }
  async remove(db, col, id) { await deleteDoc(doc(this.fs, col, String(id))); }

  // 最初の1回：プレビューから書き出したデータをまとめて入れる
  async importAll(data, onProgress) {
    const jobs = [];
    for (const col of COLLECTIONS) for (const row of data[col] || []) jobs.push([col, col === 'clientPrices' ? priceKey(row) : String(row.id), row]);
    jobs.push(['settings', 'main', { values: data.settings || {} }]);
    for (const p of packs(data.cbmLines || [])) jobs.push(['cbmPacks', 'p' + p.n, p]);
    let done = 0;
    for (let i = 0; i < jobs.length; i += 200) { // まとめて書く（1回に200件まで）
      const batch = writeBatch(this.fs);
      for (const [col, id, row] of jobs.slice(i, i + 200)) batch.set(doc(this.fs, col, id), plain(row));
      await batch.commit();
      done = Math.min(jobs.length, i + 200);
      if (onProgress) onProgress(done, jobs.length);
    }
    await setDoc(doc(this.fs, 'meta', 'main'), { importedAt: new Date().toISOString(), by: this.userEmail(), counts: Object.fromEntries(COLLECTIONS.map((c) => [c, (data[c] || []).length])) });
    return jobs.length;
  }
}
