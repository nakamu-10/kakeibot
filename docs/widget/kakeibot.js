// 家計簿っとの予算の残りを、iPhone のホーム画面に出す Scriptable のウィジェット（ADR 0020）。
// 置き方は docs/widget.md にある。

const API_URL = 'https://line-kakeibo-bot.kocchi.workers.dev/widget/remaining';
const APP_URL = 'https://liff.line.me/2012810933-rTm4Ah4U';
const KEY_NAME = 'kakeibot-widget-key';

// ホーム画面がダークモードでも読めるように、明暗で色を分ける
const color = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const BG = color('#ffffff', '#1c1c1e');
const INK = color('#1a1d21', '#f2f4f6');
const SUB = color('#6b7280', '#9ca3af');
const GREEN = color('#06b860', '#30d158');
const RED = color('#e5484d', '#ff6b6b');

// 読み直す時刻は iOS が決めて遅れることがあるので、いつの数字かを添える
const readAt = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')} 時点`;

const yen = (n) => (n < 0 ? '-¥' : '¥') + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

async function askKey() {
  const alert = new Alert();
  alert.title = 'ウィジェットのキー';
  alert.message = '家計簿っとの画面の「設定」→「iPhone のウィジェット」で作ったキーを貼ってください。';
  alert.addTextField('キー', '');
  alert.addAction('保存');
  if (Keychain.contains(KEY_NAME)) alert.addDestructiveAction('この iPhone からキーを消す');
  alert.addCancelAction('やめる');
  const choice = await alert.present();
  if (choice === 0) {
    const key = alert.textFieldValue(0).trim();
    if (key) Keychain.set(KEY_NAME, key);
  }
  if (choice === 1 && Keychain.contains(KEY_NAME)) Keychain.remove(KEY_NAME);
}

/** 読めたら予算の残り、読めなければ画面に出す文 */
async function load() {
  if (!Keychain.contains(KEY_NAME)) return { message: 'Scriptable でこのスクリプトを開いて、キーを貼ってください。' };
  const req = new Request(API_URL);
  req.headers = { Authorization: 'Bearer ' + Keychain.get(KEY_NAME) };
  req.timeoutInterval = 15;
  let body;
  try {
    body = await req.loadString();
  } catch {
    return { message: '読み込めませんでした。電波のよいところで開き直してください。' };
  }
  // エラーのときは JSON でない本文が返ることがあるので、状態を見てから読む
  if (req.response.statusCode === 401) {
    return { message: 'キーが使えません。家計簿っとの設定で作り直して、貼り直してください。' };
  }
  if (req.response.statusCode !== 200) return { message: '読み込めませんでした。しばらくして開き直してください。' };
  try {
    return { data: JSON.parse(body) };
  } catch {
    // 公衆 Wi-Fi のログイン画面などは、200 で HTML を返す
    return { message: '読み込めませんでした。電波のよいところで開き直してください。' };
  }
}

function addLine(widget, text, font, textColor) {
  const t = widget.addText(text);
  t.font = font;
  t.textColor = textColor;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

function render({ data, message }) {
  const widget = new ListWidget();
  widget.backgroundColor = BG;
  widget.url = APP_URL;
  // iOS が決める間隔より早くはならないが、30分ほどで読み直すよう頼む
  widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

  if (!data) {
    addLine(widget, '予算の残り', Font.semiboldSystemFont(13), SUB);
    widget.addSpacer(6);
    const t = widget.addText(message);
    t.font = Font.systemFont(13);
    t.textColor = INK;
    return widget;
  }

  const month = Number(data.month.slice(5, 7));
  const at = readAt(new Date());
  const header = `${month}月の残り・あと${data.daysLeft}日`;
  addLine(widget, data.total ? header : `${header}・${at}`, Font.semiboldSystemFont(12), SUB);
  widget.addSpacer(4);

  if (data.total) {
    const left = data.total.remaining;
    addLine(widget, yen(left), Font.boldRoundedSystemFont(26), left < 0 ? RED : GREEN);
    addLine(widget, `予算 ${yen(data.total.budget)}・${at}`, Font.systemFont(11), SUB);
  }
  if (!data.total && !data.categories.length) {
    const t = widget.addText('予算を決めると、ここに残りが出ます。');
    t.font = Font.systemFont(13);
    t.textColor = INK;
    return widget;
  }

  widget.addSpacer(null);
  // 中のウィジェットは小と同じ高さなので、行の数は大きさで変えない
  const rows = data.total ? 3 : 5;
  for (const c of data.categories.slice(0, rows)) {
    addLine(widget, `${c.name} ${yen(c.remaining)}`, Font.mediumSystemFont(13), c.remaining < 0 ? RED : INK);
  }
  return widget;
}

if (config.runsInApp) await askKey();
const widget = render(await load());
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentSmall();
Script.complete();
