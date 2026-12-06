import { describe, expect, it } from 'vitest';
import { balanceRemindText, NO_WEEKLY_REPORT_TEXT, weeklyReportMessage, weeklyReportReply } from './remind';
import { jstDayStartUtc } from './util';

describe('jstDayStartUtc', () => {
  it('日本時間の0時は、UTC では前の日の15時', () => {
    expect(jstDayStartUtc('2026-11-28')).toBe('2026-11-27 15:00:00');
    expect(jstDayStartUtc('2027-01-01')).toBe('2026-12-31 15:00:00');
  });
});

describe('balanceRemindText', () => {
  it('まだの口座を並べる', () => {
    expect(balanceRemindText(['ゆうちょ', '楽天証券 NISA'])).toBe(
      '今月の残高を入れましょう。まだの口座：ゆうちょ、楽天証券 NISA\n家計簿の「資産」から入れるか、AI に伝えてください。',
    );
  });
});

describe('weeklyReportMessage', () => {
  it('文のあとに URL を置き、開くボタンを付ける', () => {
    const url = 'https://claude.ai/artifact/abc';
    expect(weeklyReportMessage({ body: '今週は ¥42,151 でした。', url })).toEqual({
      type: 'text',
      text: `今週は ¥42,151 でした。\n\n${url}`,
      quickReply: { items: [{ type: 'action', action: { type: 'uri', label: 'ふりかえりを開く', uri: url } }] },
    });
  });
});

describe('weeklyReportReply', () => {
  it('届いたものがあれば、送ったときと同じ吹き出しを返す', () => {
    const report = { body: '今週は ¥42,151 でした。', url: 'https://claude.ai/artifact/abc' };
    expect(weeklyReportReply(report)).toEqual(weeklyReportMessage(report));
  });

  it('まだなければ、届き方を伝える', () => {
    expect(weeklyReportReply(null)).toEqual({ type: 'text', text: NO_WEEKLY_REPORT_TEXT });
  });
});
