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
export function weeklyReportMessage(report: Pick<WeeklyReport, 'body' | 'url'>): LineMessage {
  return text(`${report.body}\n\n${report.url}`, [qrUri('ふりかえりを開く', report.url)]);
}

export const NO_WEEKLY_REPORT_TEXT =
  'まだ週のふりかえりが届いていません。AI がふりかえりを作ると、次の夜9時にここへ届きます。';

/** トークの「ふりかえり」への返信。届いたものがなければ、届き方を伝える */
export function weeklyReportReply(report: Pick<WeeklyReport, 'body' | 'url'> | null): LineMessage {
  return report ? weeklyReportMessage(report) : text(NO_WEEKLY_REPORT_TEXT);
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
