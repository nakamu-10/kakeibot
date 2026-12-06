import type { Env, WeeklyReport } from './types';
import { Repo } from './db';
import { type LineMessage, liffUrl, push, qrCamera, qrMessage, qrUri, text } from './line';
import { daysInMonth, jstDayStartUtc, monthOf, todayJST } from './util';

const REMIND_TEXT =
  '今日はまだ記録がありません。「ランチ 800」のように送るか、レシートの写真を送ってください。\n何件かあるときは、改行してまとめて送れます。';

/** 記録忘れ通知（Cron から毎晩呼ぶ）。オンにしていて、今日まだ1件も記録していない人に送る */
export async function runReminders(env: Env, now: Date): Promise<void> {
  const repo = new Repo(env.DB);
  const users = await repo.usersToRemind(jstDayStartUtc(todayJST(now)));
  for (const userId of users) {
    // 1人の失敗で、ほかの人への通知を止めない（push は失敗をログに出すだけで例外を出さない）
    await push(env, userId, [text(REMIND_TEXT, [qrCamera(), qrMessage('今月')])]);
  }
}

export function balanceRemindText(names: string[]): string {
  return `今月の残高を入れましょう。まだの口座：${names.join('、')}\n家計簿の「資産」から入れるか、AI に伝えてください。`;
}

/** 月末の残高の知らせ（記録忘れ通知と同じ Cron）。月末の日だけ、今月の残高をまだ入れていない口座がある人に送る */
export async function runBalanceReminders(env: Env, now: Date): Promise<void> {
  const today = todayJST(now);
  const month = monthOf(today);
  if (Number(today.slice(8, 10)) !== daysInMonth(month)) return;
  const byUser = new Map<string, string[]>();
  for (const { userId, name } of await new Repo(env.DB).accountsMissingBalance(month)) {
    byUser.set(userId, [...(byUser.get(userId) ?? []), name]);
  }
  for (const [userId, names] of byUser) {
    await push(env, userId, [text(balanceRemindText(names), [qrUri('残高を入れる', liffUrl(env, '?tab=assets'))])]);
  }
}

/** 週のふりかえり。PC 版の LINE にはクイックリプライが出ないので、URL も文に入れる */
export function weeklyReportMessage(report: Pick<WeeklyReport, 'body' | 'url'>, heading?: string): LineMessage {
  const body = heading ? `${heading}\n\n${report.body}` : report.body;
  return text(`${body}\n\n${report.url}`, [qrUri('ふりかえりを開く', report.url)]);
}

const WEEKDAYS = '日月火水木金土';

/** '2026-12-13' → '12月13日(日)' */
function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${WEEKDAYS[d.getUTCDay()]})`;
}

const jstHour = (t: Date) => new Date(t.getTime() + 9 * 3600_000).getUTCHours();
const addDays = (date: string, n: number) =>
  todayJST(new Date(Date.parse(`${date}T00:00:00+09:00`) + n * 24 * 3600_000));
/** created_at などの UTC の 'YYYY-MM-DD HH:MM:SS' */
const parseUtc = (s: string) => new Date(`${s.replace(' ', 'T')}Z`);

/** 夜9時の Cron が次に動く日。21時を過ぎていれば次の日 */
const nextNight = (t: Date) => (jstHour(t) < 21 ? todayJST(t) : addDays(todayJST(t), 1));

/** 夜9時の Cron が送る日。日本時間の21時より前に置かれたらその日、過ぎていれば次の日 */
export function weeklyReportDeliveryDate(createdAt: string): string {
  return nextNight(parseUtc(createdAt));
}

/** 持ち主の定期実行は毎週日曜にふりかえりを作るので、次に届くのは日曜の夜9時（ADR 0025） */
export function nextWeeklyReportDate(now: Date): string {
  const date = nextNight(now);
  return addDays(date, (7 - new Date(`${date}T00:00:00Z`).getUTCDay()) % 7);
}

/** トークの「ふりかえり」への返信。いつのものか、いつ届くかを日付で書く */
export function weeklyReportReply(report: WeeklyReport | null, now: Date): LineMessage {
  if (!report) {
    return text(
      `まだ週のふりかえりが届いていません。次は${dayLabel(nextWeeklyReportDate(now))}の夜9時ごろに届く予定です。`,
    );
  }
  const placed = dayLabel(todayJST(parseUtc(report.createdAt)));
  if (report.pushedAt) return weeklyReportMessage(report, `${placed}のふりかえりです。`);
  const tonight = nextNight(now);
  // 1週間の期限は、問い合わせた時刻ではなく Cron が動く時刻で決まる
  if (report.createdAt < weeklyReportCutoff(new Date(`${tonight}T21:00:00+09:00`))) {
    return weeklyReportMessage(report, `${placed}のふりかえりです。LINE の通知では送れませんでした。`);
  }
  // 送れなかったものは毎晩送り直すので、届く日が過ぎていれば次の夜に届く
  const delivery = weeklyReportDeliveryDate(report.createdAt);
  return weeklyReportMessage(
    report,
    `${dayLabel(delivery > tonight ? delivery : tonight)}の夜9時ごろ届くふりかえりです。`,
  );
}

/** 送れなかったふりかえりを送り直すのは、置いてから1週間まで。古いものは次の週のふりかえりに任せる */
export function weeklyReportCutoff(now: Date): string {
  return new Date(now.getTime() - 7 * 24 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
}

/** AI が置いた、まだ送っていない週のふりかえりを送る（記録忘れ通知と同じ Cron） */
export async function runWeeklyReports(env: Env, now: Date): Promise<void> {
  const repo = new Repo(env.DB);
  for (const report of await repo.weeklyReportsToPush(weeklyReportCutoff(now))) {
    // 通数の上限などで送れなかったら印を付けず、1週間までは毎晩送り直す
    if (await push(env, report.userId, [weeklyReportMessage(report)])) await repo.markWeeklyReportPushed(report);
  }
}
