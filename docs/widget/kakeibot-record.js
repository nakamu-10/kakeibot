// 家計簿っとに、文字を打たずに支出を記録する Scriptable のスクリプト（ADR 0027）。
// 置き方は docs/widget.md にある。

const BASE_URL = 'https://line-kakeibo-bot.kocchi.workers.dev/widget';
// ウィジェットのスクリプトと同じキーを使うので、すでに貼ってあれば聞かれない
const WIDGET_KEY = 'kakeibot-widget-key';
const RECORD_KEY = 'kakeibot-record-key';
// サーバー（src/quick.ts の MAX_AMOUNT）と同じ値。ずれても、サーバーの断り文が出る
const MAX_AMOUNT = 10000000;

const yen = (n) => '¥' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** 全角の数字やカンマ、「円」が混ざっていても読む。1円以上の整数でなければ null */
function parseAmount(text) {
  const half = text
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，円¥￥\s]/g, '');
  if (!/^\d+$/.test(half)) return null;
  const n = Number(half);
  return n >= 1 && n <= MAX_AMOUNT ? n : null;
}

async function say(title, message = '') {
  const alert = new Alert();
  alert.title = title;
  alert.message = message;
  alert.addAction('OK');
  await alert.presentAlert();
}

/** キーを貼ってもらう。貼らずにやめたら false */
async function askKey(name, title, message) {
  const alert = new Alert();
  alert.title = title;
  alert.message = message;
  alert.addTextField('キー', '');
  alert.addAction('保存');
  alert.addCancelAction('やめる');
  if ((await alert.presentAlert()) !== 0) return false;
  const key = alert.textFieldValue(0).trim();
  if (!key) return false;
  Keychain.set(name, key);
  return true;
}

async function ensureKeys() {
  if (!Keychain.contains(WIDGET_KEY)) {
    const ok = await askKey(
      WIDGET_KEY,
      'ウィジェットのキー',
      '家計簿っとの画面の「設定」→「iPhone のウィジェット」で作ったキーを貼ってください。',
    );
    if (!ok) return false;
  }
  if (!Keychain.contains(RECORD_KEY)) {
    return askKey(
      RECORD_KEY,
      '記録用のキー',
      '家計簿っとの画面の「設定」→「iPhone からの記録」で作ったキーを貼ってください。',
    );
  }
  return true;
}

const KEY_LABELS = {
  [WIDGET_KEY]: 'ウィジェットのキー（設定の「iPhone のウィジェット」）',
  [RECORD_KEY]: '記録用のキー（設定の「iPhone からの記録」）',
};

/**
 * 送ったあとに結果が分からないときの文。記録や取り消しが済んでいるかもしれないので、
 * 開き直して打ち直す前に、履歴を見てもらう
 */
function unsure(method) {
  if (method === 'POST') return '記録できたか分かりません。履歴を見て確かめてください。';
  if (method === 'DELETE') return '取り消せたか分かりません。履歴を見て確かめてください。';
  return '読み込めませんでした。電波のよいところで開き直してください。';
}

/** 読めたら { data }、だめなら画面に出す文を { error } で返す。使えないキーは消して、次に開いたとき貼り直せるようにする */
async function call(path, keyName, method, body) {
  const req = new Request(BASE_URL + path);
  req.method = method;
  req.headers = { Authorization: 'Bearer ' + Keychain.get(keyName), 'Content-Type': 'application/json' };
  if (body) req.body = JSON.stringify(body);
  req.timeoutInterval = 15;
  let text;
  try {
    text = await req.loadString();
  } catch {
    return { error: unsure(method) };
  }
  const status = req.response.statusCode;
  if (status === 401) {
    Keychain.remove(keyName);
    return {
      error: `${KEY_LABELS[keyName]}が使えません。家計簿っとの設定で作り直して、開き直して貼り直してください。`,
    };
  }
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    // 公衆 Wi-Fi のログイン画面などは、200 で HTML を返す
  }
  if (data && data.error) return { error: data.error };
  // サーバーの「消せるものがなかった」という答えだけが確かな404。URL の誤りやプロキシの 404 は、通信の失敗と同じに扱う
  if (method === 'DELETE' && status === 404 && data && data.ok === false) {
    return { error: '取り消せませんでした。記録して10分を過ぎたか、直したか、すでに消えています。' };
  }
  // 502 の HTML などは、サーバーが保存したあとのこともある
  if (status !== 200 || !data)
    return { error: method === 'GET' ? '読み込めませんでした。しばらくして開き直してください。' : unsure(method) };
  return { data };
}

/** 選んだ番号を返す。やめたら -1 */
async function choose(title, labels) {
  const sheet = new Alert();
  sheet.title = title;
  for (const label of labels) sheet.addAction(label);
  sheet.addCancelAction('やめる');
  return sheet.presentSheet();
}

/** 親カテゴリ → 子カテゴリかよく書いたメモ → （子なら）その子のメモ。やめたら null */
async function pickTarget(groups) {
  const gi = await choose(
    'カテゴリ',
    groups.map((g) => g.name),
  );
  if (gi < 0) return null;
  const group = groups[gi];
  if (!group.children.length && !group.memos.length) return { category: group.name, memo: '' };

  const options = [
    ...group.memos.map((m) => ({
      label: m.category === group.name ? m.memo : `${m.memo}（${m.category}）`,
      category: m.category,
      memo: m.memo,
    })),
    ...group.children.map((c) => ({ label: `${c} ▸`, child: c })),
    { label: 'メモなし', category: group.name, memo: '' },
  ];
  const oi = await choose(
    group.name,
    options.map((o) => o.label),
  );
  if (oi < 0) return null;
  const picked = options[oi];
  if (!picked.child) return picked;

  const memos = group.memos.filter((m) => m.category === picked.child);
  if (!memos.length) return { category: picked.child, memo: '' };
  const inChild = [
    ...memos.map((m) => ({ label: m.memo, category: picked.child, memo: m.memo })),
    { label: 'メモなし', category: picked.child, memo: '' },
  ];
  const ci = await choose(
    picked.child,
    inChild.map((o) => o.label),
  );
  return ci < 0 ? null : inChild[ci];
}

/** 金額を数字キーで入れてもらう。やめたら null */
async function askAmount(title) {
  let message = '';
  for (;;) {
    const alert = new Alert();
    alert.title = title;
    alert.message = message;
    alert.addTextField('金額（円）', '').setNumberPadKeyboard();
    alert.addAction('記録する');
    alert.addCancelAction('やめる');
    if ((await alert.presentAlert()) !== 0) return null;
    const amount = parseAmount(alert.textFieldValue(0));
    if (amount) return amount;
    message = '1円以上の数字で入れてください。';
  }
}

// 残りは緑ではなく文で書く。超えたら「超過」と書く（ADR 0023）
function remainingText(r) {
  if (!r) return '';
  return r.spent > r.budget
    ? `${r.name}は ${yen(r.spent - r.budget)} 超過しています`
    : `${r.name}の残り ${yen(r.budget - r.spent)}`;
}

async function undoable(rec) {
  const label = rec.memo ? `${rec.memo}（${rec.category}）` : rec.category;
  const alert = new Alert();
  alert.title = `✓ ${label} ${yen(rec.amount)}`;
  alert.message = remainingText(rec.remaining);
  alert.addAction('OK');
  alert.addDestructiveAction('取り消す');
  if ((await alert.presentAlert()) !== 1) return;
  const res = await call(`/record?id=${rec.id}`, RECORD_KEY, 'DELETE');
  await say(res.error ? '取り消せませんでした' : '取り消しました', res.error ?? '');
}

async function record() {
  if (!(await ensureKeys())) return;
  const quick = await call('/quick', WIDGET_KEY, 'GET');
  if (quick.error) return say('家計簿っと', quick.error);

  const target = await pickTarget(quick.data.groups);
  if (!target) return;
  const amount = await askAmount(target.memo ? `${target.memo}（${target.category}）` : target.category);
  if (!amount) return;

  const res = await call('/record', RECORD_KEY, 'POST', { category: target.category, memo: target.memo, amount });
  if (res.error) return say('家計簿っと', res.error);
  await undoable(res.data);
}

if (config.runsInWidget) {
  const widget = new ListWidget();
  widget.addText('ウィジェットではなく、ホーム画面のアイコンやショートカットから開いてください。');
  Script.setWidget(widget);
} else {
  await record();
}
Script.complete();
