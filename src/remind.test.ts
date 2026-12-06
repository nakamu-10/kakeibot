import { beforeEach, describe, expect, it, vi } from 'vitest';
import { push } from './line';
import {
  balanceRemindText,
  NO_WEEKLY_REPORT_TEXT,
  runWeeklyReports,
  weeklyReportCutoff,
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
