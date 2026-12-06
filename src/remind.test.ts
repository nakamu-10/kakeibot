import { beforeEach, describe, expect, it, vi } from 'vitest';
import { push } from './line';
import {
  balanceRemindText,
  nextWeeklyReportDate,
  runWeeklyReports,
  weeklyReportCutoff,
  weeklyReportDeliveryDate,
  weeklyReportMessage,
  weeklyReportReply,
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

describe('weeklyReportDeliveryDate', () => {
  it('日本時間の21時より前に置けばその日、過ぎていれば次の日', () => {
    expect(weeklyReportDeliveryDate('2026-12-13 11:05:00')).toBe('2026-12-13'); // 20:05
    expect(weeklyReportDeliveryDate('2026-12-13 12:30:00')).toBe('2026-12-14'); // 21:30
    expect(weeklyReportDeliveryDate('2026-12-31 13:00:00')).toBe('2027-01-01'); // 22:00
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
    createdAt: '2026-12-13 11:05:00',
    pushedAt: null,
  };

  it('まだなければ、次に届く日を書く', () => {
    expect(weeklyReportReply(null, now)).toEqual({
      type: 'text',
      text: 'まだ週のふりかえりが届いていません。次は12月13日(日)の夜9時ごろに届く予定です。',
    });
  });

  it('届いたものには、いつのふりかえりかを書く', () => {
    const pushed = { ...report, pushedAt: '2026-12-13 12:00:05' };
    expect(weeklyReportReply(pushed, now)).toEqual(weeklyReportMessage(pushed, '12月13日(日)のふりかえりです。'));
  });

  it('送れずに届く日が過ぎていたら、次の夜を書く', () => {
    const monday = new Date('2026-12-14T03:00:00Z'); // 月 12:00
    expect(weeklyReportReply(report, monday)).toEqual(
      weeklyReportMessage(report, '12月14日(月)の夜9時ごろ届くふりかえりです。'),
    );
    const saturdayNight = new Date('2026-12-19T13:00:00Z'); // 土 22:00。翌日曜の Cron ではまだ1週間たたない
    const placedAfter9 = { ...report, createdAt: '2026-12-13 12:30:00' }; // 日 21:30
    expect(weeklyReportReply(placedAfter9, saturdayNight)).toEqual(
      weeklyReportMessage(placedAfter9, '12月20日(日)の夜9時ごろ届くふりかえりです。'),
    );
    const mondayNight = new Date('2026-12-14T13:00:00Z'); // 月 22:00
    expect(weeklyReportReply(report, mondayNight)).toEqual(
      weeklyReportMessage(report, '12月15日(火)の夜9時ごろ届くふりかえりです。'),
    );
  });

  it('1週間を過ぎて送れなかったものは、送れなかったと書く', () => {
    const sameSundayBefore9 = new Date('2026-12-20T11:00:00Z'); // 1週間後の日曜 20:00。今夜の Cron では期限を過ぎる
    expect(weeklyReportReply(report, sameSundayBefore9)).toEqual(
      weeklyReportMessage(report, '12月13日(日)のふりかえりです。LINE の通知では送れませんでした。'),
    );
    const saturdayNightBefore = new Date('2026-12-19T13:00:00Z'); // 土 22:00。次の Cron は翌日曜で、期限を過ぎる
    expect(weeklyReportReply(report, saturdayNightBefore)).toEqual(
      weeklyReportMessage(report, '12月13日(日)のふりかえりです。LINE の通知では送れませんでした。'),
    );
    const later = new Date('2026-12-21T03:00:00Z');
    expect(weeklyReportReply(report, later)).toEqual(
      weeklyReportMessage(report, '12月13日(日)のふりかえりです。LINE の通知では送れませんでした。'),
    );
  });

  it('まだ送っていないものは、先に見せて、届く日を書く', () => {
    expect(weeklyReportReply(report, now)).toEqual(
      weeklyReportMessage(report, '12月13日(日)の夜9時ごろ届くふりかえりです。'),
    );
  });
});

describe('runWeeklyReports', () => {
  const report = {
    userId: 'U1',
    body: '今週のまとめ',
    url: 'https://claude.ai/artifact/abc',
    createdAt: '2026-12-06 11:05:00',
    pushedAt: null,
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
