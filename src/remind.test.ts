import { beforeEach, describe, expect, it, vi } from 'vitest';
import { push } from './line';
import {
  balanceRemindText,
  nextWeeklyReportDate,
  runWeeklyReports,
  weeklyReportCutoff,
  weeklyReportMessage,
  weeklyReportReply,
  weeklyReportWeek,
} from './remind';
import type { Env } from './types';
import { jstDayStartUtc } from './util';

const repo = vi.hoisted(() => ({ weeklyReportsToPush: vi.fn(), markWeeklyReportPushed: vi.fn() }));
vi.mock('./db', () => ({ Repo: vi.fn(() => repo) }));
vi.mock('./line', async (original) => ({ ...(await original<typeof import('./line')>()), push: vi.fn() }));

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

  it('見出しがあれば、文の前に置く', () => {
    const url = 'https://claude.ai/artifact/abc';
    expect(weeklyReportMessage({ body: '本文', url }, '見出し').text).toBe(`見出し\n\n本文\n\n${url}`);
  });
});

describe('weeklyReportWeek', () => {
  it('置いた日か、その前のいちばん近い日曜までの1週間', () => {
    expect(weeklyReportWeek('2026-12-06 11:05:00')).toBe('11/30〜12/6'); // 日 20:05
    expect(weeklyReportWeek('2026-12-07 01:00:00')).toBe('11/30〜12/6'); // 月 10:00
    expect(weeklyReportWeek('2026-12-12 14:59:00')).toBe('11/30〜12/6'); // 土 23:59
    expect(weeklyReportWeek('2026-12-12 15:00:00')).toBe('12/7〜12/13'); // 日 0:00
    expect(weeklyReportWeek('2027-01-03 11:00:00')).toBe('12/28〜1/3'); // 年またぎ
  });
});

describe('nextWeeklyReportDate', () => {
  it('次の日曜。日曜の21時より前ならその日', () => {
    expect(nextWeeklyReportDate(new Date('2026-12-06T23:13:00Z'))).toBe('2026-12-13'); // 月 08:13
    expect(nextWeeklyReportDate(new Date('2026-12-13T11:00:00Z'))).toBe('2026-12-13'); // 日 20:00
    expect(nextWeeklyReportDate(new Date('2026-12-13T12:30:00Z'))).toBe('2026-12-20'); // 日 21:30
    expect(nextWeeklyReportDate(new Date('2026-12-26T03:00:00Z'))).toBe('2026-12-27'); // 土 12:00
  });
});

describe('weeklyReportReply', () => {
  const now = new Date('2026-12-06T23:13:00Z');
  const report = {
    userId: 'U1',
    body: '今週は ¥42,151 でした。',
    url: 'https://claude.ai/artifact/abc',
    createdAt: '2026-12-07 01:00:00',
  };

  it('まだなければ、次に届く日を書く', () => {
    expect(weeklyReportReply(null, now)).toEqual({
      type: 'text',
      text: 'まだ週のふりかえりが届いていません。次は12月13日(日)の夜9時ごろに届く予定です。',
    });
  });

  it('あれば、どの週のものかを書く', () => {
    const heading = '11/30〜12/6の週のふりかえりです。';
    expect(weeklyReportReply(report, now)).toEqual(weeklyReportMessage(report, heading));
  });
});

describe('runWeeklyReports', () => {
  const report = {
    userId: 'U1',
    body: '今週のまとめ',
    url: 'https://claude.ai/artifact/abc',
    createdAt: '2026-12-06 11:05:00',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    repo.weeklyReportsToPush.mockResolvedValue([report]);
  });

  it('送れたら、送った印を付ける', async () => {
    vi.mocked(push).mockResolvedValue(true);
    await runWeeklyReports({} as Env, new Date('2026-12-13T12:00:00Z'));
    expect(push).toHaveBeenCalledWith({}, 'U1', [weeklyReportMessage(report)]);
    expect(repo.markWeeklyReportPushed).toHaveBeenCalledWith(report);
    expect(repo.weeklyReportsToPush).toHaveBeenCalledWith('2026-12-06 12:00:00');
  });

  it('送れなかったら印を付けず、次の夜に送り直す', async () => {
    vi.mocked(push).mockResolvedValue(false);
    await runWeeklyReports({} as Env, new Date('2026-12-13T12:00:00Z'));
    expect(repo.markWeeklyReportPushed).not.toHaveBeenCalled();
  });
});

describe('weeklyReportCutoff', () => {
  it('1週間前の時刻を、created_at と同じ UTC の形で返す', () => {
    expect(weeklyReportCutoff(new Date('2026-12-13T12:00:00Z'))).toBe('2026-12-06 12:00:00');
    expect(weeklyReportCutoff(new Date('2027-01-03T03:04:05Z'))).toBe('2026-12-27 03:04:05');
  });
});
