// 家計簿っとに、文字を打たずに支出を記録する Scriptable のスクリプト（ADR 0027）。
// 置き方は docs/widget.md にある。

const BASE_URL = 'https://line-kakeibo-bot.kocchi.workers.dev/widget';
// 記録の候補も記録もこのキーだけで行う。ウィジェットのキーは、予算の残りを読むだけのものなので使わない
const RECORD_KEY = 'kakeibot-record-key';
const yen = (n) => '¥' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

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

async function ensureKey() {
  if (Keychain.contains(RECORD_KEY)) return true;
  return askKey(
    RECORD_KEY,
    '記録用のキー',
    '家計簿っとの画面の「設定」→「iPhone からの記録」で作ったキーを貼ってください。',
  );
}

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
async function call(path, method, body) {
  const req = new Request(BASE_URL + path);
  req.method = method;
  req.headers = { Authorization: 'Bearer ' + Keychain.get(RECORD_KEY), 'Content-Type': 'application/json' };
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
    Keychain.remove(RECORD_KEY);
    return {
      error:
        '記録用のキーが使えません。家計簿っとの設定の「iPhone からの記録」で作り直して、開き直して貼り直してください。',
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

// 画面は WebView で全画面に出す。Alert のメニューだと、ショートカットから開いたとき
// 後ろに Scriptable のスクリプト一覧が見えてしまう。通信とキーは、画面ではなくこちらで扱う
// 画面の上の余白は、固定の 116px をとる。実機の WebView では safe-area-inset-top が 0 になり、
// Scriptable の「×」と共有ボタン（上から約 110px）に見出しが重なったため（iPhone、402×874 で確かめた）
// 配色は src/ui.css と同じ明るい配色だけにして、ダークモードでも LIFF 画面と同じ見た目にする
const PAGE = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<style>
:root{--bg:#f2f4f6;--surface:#fff;--ink:#1a1d21;--sub:#6b7280;--green:#06b860;--green-soft:#e3f7ec;--red:#e5484d;--red-soft:#fde8e8}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}
input{-webkit-user-select:text;user-select:text}
html,body{margin:0;height:100%}
body{font-family:'Hiragino Maru Gothic ProN','Hiragino Sans',sans-serif;background:var(--bg);color:var(--ink);font-size:17px;line-height:1.5;touch-action:manipulation}
#app{min-height:100dvh;display:flex;flex-direction:column;padding:max(116px,calc(env(safe-area-inset-top) + 60px)) 24px max(36px,calc(env(safe-area-inset-bottom) + 20px))}
button{font:inherit;color:inherit;border:0;cursor:pointer}
header{display:flex;justify-content:center;margin-bottom:16px}
.pill{display:flex;align-items:center;gap:4px;max-width:100%;background:var(--surface);border-radius:999px;padding:4px;min-height:52px}
.pill h1{font-size:17px;margin:0;padding:0 18px;font-weight:700;text-align:center;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.back{width:44px;height:44px;border-radius:50%;background:none;font-size:24px;line-height:1;color:var(--sub)}
.back:active{background:var(--bg)}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.tile,.row{background:var(--surface);border-radius:20px;font-weight:700;font-size:17px;text-align:center}
.tile{min-height:64px;padding:8px}
.list{display:flex;flex-direction:column;gap:12px}
.row{min-height:56px;padding:8px 16px;text-align:left;display:flex;align-items:center}
.row.plain{color:var(--sub);font-weight:500}
.amount{font-size:44px;font-weight:700;text-align:center;margin:0;padding:22px 0;background:var(--surface);border-radius:20px;color:var(--red);letter-spacing:.5px}
.memo-btn{align-self:center;min-height:44px;max-width:100%;padding:0 20px;margin-top:12px;border-radius:999px;background:var(--surface);color:var(--sub);font-size:15px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.memo-btn.set{color:var(--ink)}
.field{width:100%;min-height:56px;padding:0 20px;border:0;border-radius:20px;background:var(--surface);color:var(--ink);font:inherit;font-size:17px;outline:none}
.hint{text-align:center;color:var(--red);min-height:26px;margin:8px 0;font-size:15px}
.keys{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:auto}
.key{min-height:58px;border-radius:20px;background:var(--surface);font-size:24px;font-weight:700}
.go,.big{width:100%;min-height:56px;border-radius:999px;font-size:17px;font-weight:700;margin-top:14px;background:var(--green);color:#fff}
.big.line{background:var(--surface);color:var(--ink)}
.big.warn{background:var(--red-soft);color:var(--red)}
.center{flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:6px;background:var(--surface);border-radius:20px;padding:32px 20px;margin-bottom:12px}
.check{width:84px;height:84px;border-radius:50%;background:var(--green-soft);color:var(--green);font-size:46px;display:flex;align-items:center;justify-content:center;margin-bottom:12px}
.check.off{background:var(--bg);color:var(--sub)}
.t{font-size:22px;font-weight:700}
.m{color:var(--sub);font-size:16px;white-space:pre-wrap}
.actions{margin-top:auto}
</style></head>
<body><div id="app"><p class="m" style="text-align:center;margin-top:40vh">画面を読み込んでいます…</p></div>
<script>
// 画面の中で起きたエラーは、画面に出す（実機では、ログが画面の後ろに隠れる）。
// 本体が構文エラーでも動くように、本体とは別の script にしてある
window.onerror = function (message) {
  var note = document.createElement('p');
  note.className = 'hint';
  note.textContent = '画面でエラーが起きました：' + message;
  document.body.appendChild(note);
};
</script>
<script>
// サーバー（src/quick.ts の MAX_AMOUNT）と同じ値。ずれても、サーバーの断り文が出る
var MAX_AMOUNT = 10000000;
var groups = [], amount = 0, busy = false, queue = [];
var app = document.getElementById('app');

function send(message) {
  queue.push(message);
}
// Scriptable が一定の間隔で読みに来る。読んだら空にする
function drain() {
  var messages = queue;
  queue = [];
  return JSON.stringify(messages);
}
function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(cls, text, onclick) {
  var b = el('button', cls, text);
  b.onclick = onclick;
  return b;
}
/** 数字キーを押したあとの金額。上限を超えるときは、金額を変えずに limited を true にする */
function nextAmount(current, key) {
  if (key === '⌫') return { amount: Math.floor(current / 10), limited: false };
  var next = current * Math.pow(10, key.length) + Number(key);
  return next > MAX_AMOUNT ? { amount: current, limited: true } : { amount: next, limited: false };
}
function yen(n) { return '¥' + String(n).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ','); }
function reset(title, onBack) {
  app.textContent = '';
  if (!title) return;
  var h = el('header');
  var pill = el('div', 'pill');
  if (onBack) {
    var back = button('back', '‹', onBack);
    back.setAttribute('aria-label', '戻る');
    pill.appendChild(back);
  }
  pill.appendChild(el('h1', '', title));
  h.appendChild(pill);
  app.appendChild(h);
}
/** 前後の空白を除き、100文字までにする。サーバー（src/quick.ts）と同じ決まり */
function cleanMemo(text) { return Array.from(text.trim()).slice(0, 100).join(''); }
/** メモを決める Enter か。日本語の変換を確定する Enter は含めない。
 *  iOS は、確定の Enter に isComposing を付けず、keyCode 229 で送ることがある */
function isDoneKey(e) { return e.key === 'Enter' && !e.isComposing && e.keyCode !== 229; }
function labelOf(t) { return t.memo ? t.memo + '（' + t.category + '）' : t.category; }

function start(g) { groups = g; showCategories(); }

function showCategories() {
  reset('カテゴリ');
  var grid = el('div', 'grid');
  groups.forEach(function (group) {
    grid.appendChild(button('tile', group.name, function () { pickGroup(group); }));
  });
  app.appendChild(grid);
}
function showList(title, rows, onBack, onPick) {
  reset(title, onBack);
  var list = el('div', 'list');
  rows.forEach(function (row) {
    list.appendChild(button('row' + (row.plain ? ' plain' : ''), row.label, function () { onPick(row); }));
  });
  app.appendChild(list);
}
function memoRow(m, withCategory) {
  return { label: withCategory ? m.memo + '（' + m.category + '）' : m.memo, target: { category: m.category, memo: m.memo } };
}
function pickGroup(group) {
  if (!group.children.length && !group.memos.length) return askAmount({ category: group.name, memo: '' }, showCategories);
  var rows = group.memos.map(function (m) { return memoRow(m, m.category !== group.name); })
    .concat(group.children.map(function (c) { return { label: c + ' ▸', child: c }; }))
    .concat([{ label: 'メモなし', plain: true, target: { category: group.name, memo: '' } }]);
  showList(group.name, rows, showCategories, function (row) {
    if (row.child) pickChild(group, row.child);
    else askAmount(row.target, function () { pickGroup(group); });
  });
}
function pickChild(group, child) {
  var back = function () { pickGroup(group); };
  var memos = group.memos.filter(function (m) { return m.category === child; });
  if (!memos.length) return askAmount({ category: child, memo: '' }, back);
  var rows = memos.map(function (m) { return memoRow(m, false); })
    .concat([{ label: 'メモなし', plain: true, target: { category: child, memo: '' } }]);
  showList(child, rows, back, function (row) {
    askAmount(row.target, function () { pickChild(group, child); });
  });
}

function askAmount(target, onBack, keepAmount) {
  if (!keepAmount) amount = 0;
  reset(labelOf(target), onBack);
  var shown = el('div', 'amount', yen(amount));
  var memoButton = button('memo-btn' + (target.memo ? ' set' : ''), target.memo ? 'メモ：' + target.memo : '＋ メモを入力', function () {
    askMemo(target, onBack);
  });
  var hint = el('p', 'hint');
  var keys = el('div', 'keys');
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '⌫'].forEach(function (k) {
    keys.appendChild(button('key', k, function () {
      var next = nextAmount(amount, k);
      amount = next.amount;
      shown.textContent = yen(amount);
      hint.textContent = next.limited ? '上限は1,000万円です' : '';
    }));
  });
  var go = button('go', '記録する', function () {
    if (busy) return;
    if (!amount) { hint.textContent = '金額を入れてください'; return; }
    busy = true;
    showBusy('記録しています…');
    send({ type: 'record', category: target.category, memo: target.memo, amount: amount });
  });
  app.appendChild(shown);
  app.appendChild(memoButton);
  app.appendChild(hint);
  app.appendChild(keys);
  app.appendChild(go);
}
function askMemo(target, onBack) {
  var back = function () { askAmount(target, onBack, true); };
  reset('メモ', back);
  var field = el('input', 'field');
  field.type = 'text';
  field.maxLength = 100;
  field.placeholder = '例：友だちとランチ';
  field.value = target.memo;
  var done = function () {
    target.memo = cleanMemo(field.value);
    back();
  };
  field.enterKeyHint = 'done';
  field.autocomplete = 'off';
  field.onkeydown = function (e) { if (isDoneKey(e)) done(); };
  app.appendChild(field);
  app.appendChild(button('big', 'メモを決める', done));
  app.appendChild(button('big line', 'メモを消す', function () { target.memo = ''; back(); }));
  field.focus();
}

function showBusy(text) {
  reset(text);
}
function showResult(r) {
  busy = false;
  reset('');
  var c = el('div', 'center');
  c.appendChild(el('div', 'check', '✓'));
  c.appendChild(el('div', 't', r.title));
  if (r.message) c.appendChild(el('div', 'm', r.message));
  app.appendChild(c);
  var actions = el('div', 'actions');
  actions.appendChild(button('big', 'もう1件記録する', showCategories));
  actions.appendChild(button('big warn', '取り消す', function () {
    if (busy) return;
    busy = true;
    showBusy('取り消しています…');
    send({ type: 'undo', id: r.id });
  }));
  app.appendChild(actions);
}
function showNotice(title, message, ok) {
  busy = false;
  reset('');
  var c = el('div', 'center');
  c.appendChild(ok ? el('div', 'check', '✓') : el('div', 'check off', '!'));
  c.appendChild(el('div', 't', title));
  if (message) c.appendChild(el('div', 'm', message));
  app.appendChild(c);
  var actions = el('div', 'actions');
  actions.appendChild(button('big line', '最初に戻る', showCategories));
  app.appendChild(actions);
}
</script></body></html>`;

// <script> の中にも埋めるので、</script> で終わらないように < を逃がす
const json = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

const remainingText = (r) => {
  if (!r) return '';
  // 残りは緑ではなく文で書く。超えたら「超過」と書く（ADR 0023）
  return r.spent > r.budget
    ? `${r.name}は ${yen(r.spent - r.budget)} 超過しています`
    : `${r.name}の残り ${yen(r.budget - r.spent)}`;
};

/** 画面の「記録する」を受けて送り、結果を画面に出す */
async function onRecord(msg, show) {
  const res = await call('/record', 'POST', { category: msg.category, memo: msg.memo, amount: msg.amount });
  if (res.error) return show(`showNotice(${json('家計簿っと')}, ${json(res.error)})`);
  const rec = res.data;
  const label = rec.memo ? `${rec.memo}（${rec.category}）` : rec.category;
  await show(
    `showResult(${json({ id: rec.id, title: `${label} ${yen(rec.amount)}`, message: remainingText(rec.remaining) })})`,
  );
}

async function onUndo(msg, show) {
  const res = await call(`/record?id=${msg.id}`, 'DELETE');
  const title = res.error ? '取り消せませんでした' : '取り消しました';
  await show(`showNotice(${json(title)}, ${json(res.error ?? '')}, ${json(!res.error)})`);
}

async function record() {
  if (!(await ensureKey())) return;
  const quick = await call('/quick', 'GET');
  if (quick.error) return say('家計簿っと', quick.error);

  const view = new WebView();
  // 最初のデータは HTML に入れて、画面が読み込まれたときに自分で出す。開いた直後に送ると、実機で届かず真っ黒になった
  await view.loadHTML(`${PAGE}<script>start(${json(quick.data.groups)});</script>`);
  let isClosed = false;
  const closed = view.present(true).then(() => {
    isClosed = true;
    return null;
  });
  // 閉じられたら、待っている通信より先にここで終わる
  const run = (js) => Promise.race([closed, view.evaluateJavaScript(js)]);
  // 画面からの操作は、待たずに一定の間隔で読む。evaluateJavaScript を「画面が答えるまで待つ」形で
  // 出しっぱなしにすると、実機で画面が描かれず真っ黒になった
  for (;;) {
    await new Promise((resolve) => Timer.schedule(300, false, resolve));
    if (isClosed) return;
    const out = await run('drain()');
    if (out === null) return;
    for (const msg of JSON.parse(out)) {
      if (msg.type === 'record') await onRecord(msg, run);
      else if (msg.type === 'undo') await onUndo(msg, run);
    }
  }
}

if (config.runsInWidget) {
  const widget = new ListWidget();
  widget.addText('ウィジェットではなく、ホーム画面のアイコンやショートカットから開いてください。');
  Script.setWidget(widget);
} else {
  await record();
}
Script.complete();
