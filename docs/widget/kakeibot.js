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

const yen = (n) => '¥' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// 残りは緑、超えたら赤で「超過」と書く。リングと棒も残りの割合にする（ADR 0023）
const leftText = ({ spent, budget }) => (spent > budget ? `${yen(spent - budget)} 超過` : yen(budget - spent));
// 残りがちょうど ¥0 のときは、よい知らせではないので緑にしない
const leftColor = ({ spent, budget }) => (spent > budget ? RED : spent < budget ? GREEN : INK);

/**
 * 残りの割合（%）。トークや家計簿っとの画面の「…% 使用」と足して 100 になるよう、使った割合を切り捨ててから引く。
 * 四捨五入だと 79.6% 使ったときに「20%」と出て、まだ8割に届いていないのに届いたように見える
 */
function leftPercent({ spent, budget }) {
  return 100 - Math.min(100, Math.max(0, Math.floor((spent * 100) / budget)));
}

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

// 描いた絵はダークモードで色が変わらないので、リングはどちらの背景でも見える色で描く
const RING_TRACK = new Color('#8e8e93', 0.35);
const RING_GREEN = new Color('#22b35e');
const RING_RED = new Color('#ef4444');
const TRACK = color('#e8eaed', '#3a3a3c');
const BAR_WIDTH = 168;
// 4.7 インチの iPhone SE の中のウィジェットは、余白を除くと約289pt しかない
const BAR_WIDTH_WIDE = 260;

/** 残りの割合のリング。Path に弧がないので、短い線をつないで描く */
function ringImage(ratio, over) {
  const size = 64;
  const line = 8;
  const ctx = new DrawContext();
  ctx.size = new Size(size, size);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const r = (size - line) / 2;
  const arc = (from, to) => {
    const points = [];
    const steps = Math.max(2, Math.ceil((to - from) * 60));
    for (let i = 0; i <= steps; i++) {
      const a = 2 * Math.PI * (from + ((to - from) * i) / steps) - Math.PI / 2;
      points.push(new Point(size / 2 + r * Math.cos(a), size / 2 + r * Math.sin(a)));
    }
    const path = new Path();
    path.addLines(points);
    return path;
  };
  ctx.setLineWidth(line);
  ctx.setStrokeColor(RING_TRACK);
  ctx.addPath(arc(0, 1));
  ctx.strokePath();
  if (over || ratio > 0) {
    ctx.setStrokeColor(over ? RING_RED : RING_GREEN);
    ctx.addPath(arc(0, over ? 1 : ratio));
    ctx.strokePath();
  }
  return ctx.getImage();
}

/** 残りの割合の棒。超えたら赤でいっぱいにする。中身の幅が 0 だと幅を自動で決めてしまうので、残っていなければ足さない */
function addBar(stack, use, width) {
  const bar = stack.addStack();
  bar.size = new Size(width, 5);
  bar.cornerRadius = 2.5;
  bar.backgroundColor = TRACK;
  const over = use.spent > use.budget;
  const filled = over ? width : Math.round((width * leftPercent(use)) / 100);
  if (filled >= 1) {
    const fill = bar.addStack();
    fill.size = new Size(filled, 5);
    fill.cornerRadius = 2.5;
    fill.backgroundColor = over ? RED : GREEN;
  }
  bar.addSpacer(null);
}

// 中のウィジェットの高さ（約158pt）に4行を収めるため、最後の行の下には余白を置かない
function addCategories(stack, categories, width) {
  categories.forEach((c, i) => {
    if (i > 0) stack.addSpacer(4);
    const row = stack.addStack();
    row.size = new Size(width, 0);
    addLine(row, c.name, Font.mediumSystemFont(12), INK);
    row.addSpacer(null);
    addLine(row, leftText(c), Font.mediumSystemFont(12), leftColor(c));
    stack.addSpacer(2);
    addBar(stack, c, width);
  });
}

function newWidget() {
  const widget = new ListWidget();
  widget.backgroundColor = BG;
  widget.url = APP_URL;
  // iOS が決める間隔より早くはならないが、30分ほどで読み直すよう頼む
  widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);
  return widget;
}

function renderMessage(message) {
  const widget = newWidget();
  addLine(widget, '予算の残り', Font.semiboldSystemFont(13), SUB);
  widget.addSpacer(6);
  const t = widget.addText(message);
  t.font = Font.systemFont(13);
  t.textColor = INK;
  return widget;
}

function header(data) {
  return `${Number(data.month.slice(5, 7))}月の残り・あと${data.daysLeft}日`;
}

function renderSmall(data) {
  const widget = newWidget();
  const at = readAt(new Date());
  addLine(widget, data.total ? header(data) : `${header(data)}・${at}`, Font.semiboldSystemFont(12), SUB);
  widget.addSpacer(4);
  if (data.total) {
    addLine(widget, leftText(data.total), Font.boldRoundedSystemFont(26), leftColor(data.total));
    addLine(widget, `予算 ${yen(data.total.budget)}・${at}`, Font.systemFont(11), SUB);
  }
  widget.addSpacer(null);
  // 全体の額を出すと、小さいウィジェットにはカテゴリが3行しか入らない
  for (const c of data.categories.slice(0, data.total ? 3 : 5)) {
    addLine(widget, `${c.name} ${leftText(c)}`, Font.mediumSystemFont(13), leftColor(c));
  }
  return widget;
}

/** 中・大・iPad の特大：左に全体の残りの割合のリング、右にカテゴリの残りの割合の棒 */
function renderWide(data, rows) {
  const widget = newWidget();
  // 中身は幅いっぱいにならないので、左右の空きが同じになるよう真ん中に置く
  const outer = widget.addStack();
  outer.addSpacer(null);
  const content = outer.addStack();
  content.layoutVertically();
  outer.addSpacer(null);
  addLine(content, `${header(data)}・${readAt(new Date())}`, Font.semiboldSystemFont(12), SUB);
  content.addSpacer(8);
  const body = content.addStack();
  body.topAlignContent();
  if (data.total) {
    const total = data.total;
    const over = total.spent > total.budget;
    const left = body.addStack();
    left.layoutVertically();
    const ring = left.addStack();
    ring.size = new Size(64, 64);
    ring.backgroundImage = ringImage(leftPercent(total) / 100, over);
    ring.centerAlignContent();
    const label = ring.addStack();
    label.layoutVertically();
    label.centerAlignContent();
    addLine(label, over ? '超過' : `${leftPercent(total)}%`, Font.boldRoundedSystemFont(14), leftColor(total));
    // 割合だけだと、残りか使ったかが分からない
    if (!over) addLine(label, '残り', Font.systemFont(9), SUB);
    left.addSpacer(4);
    addLine(left, leftText(total), Font.boldRoundedSystemFont(16), leftColor(total));
    addLine(left, `予算 ${yen(total.budget)}`, Font.systemFont(10), SUB);
    body.addSpacer(24);
  }
  const right = body.addStack();
  right.layoutVertically();
  addCategories(right, data.categories.slice(0, rows), data.total ? BAR_WIDTH : BAR_WIDTH_WIDE);
  return widget;
}

function render({ data, message }, family) {
  if (!data) return renderMessage(message);
  if (!data.total && !data.categories.length) return renderMessage('予算を決めると、ここに残りが出ます。');
  if (family === 'medium') return renderWide(data, 4);
  if (family === 'large' || family === 'extraLarge') return renderWide(data, 8);
  return renderSmall(data);
}

if (config.runsInApp) await askKey();
// アプリで見本を出すときは、グラフの入る中の大きさで見せる
const family = config.runsInWidget ? config.widgetFamily : 'medium';
const widget = render(await load(), family);
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
