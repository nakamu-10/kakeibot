import { McpServer } from '@modelcontextprotocol/server';
import { describe, expect, it, vi } from 'vitest';
import type { McpEnv } from './env';
import { callsWriteTool } from './scopes';
import { createServer, WEEKLY_REPORT_URL, weeklyReportInput } from './tools';

// 登録されたツールの名前と annotations を集める（DB には触らない）
function registeredTools() {
  const tools: { name: string; readOnly: boolean }[] = [];
  const spy = vi.spyOn(McpServer.prototype, 'registerTool').mockImplementation(function (
    this: McpServer,
    name: string,
    config: { annotations?: { readOnlyHint?: boolean } },
  ) {
    tools.push({ name, readOnly: config.annotations?.readOnlyHint === true });
    return {} as never;
  });
  try {
    createServer({} as McpEnv, 'U');
  } finally {
    // 失敗しても、ほかのテストに差し替えたままの registerTool を残さない
    spy.mockRestore();
  }
  return tools;
}

describe('書き込みの許可', () => {
  it('読み取りでないツールは、すべて書き込みの許可が要る（足し忘れを防ぐ）', () => {
    const tools = registeredTools();
    expect(tools.length).toBeGreaterThan(10);
    for (const t of tools) {
      const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: t.name, arguments: {} } };
      expect([t.name, callsWriteTool(call)]).toEqual([t.name, !t.readOnly]);
    }
  });
});

describe('WEEKLY_REPORT_URL', () => {
  it('claude.ai のページだけ通す', () => {
    expect(WEEKLY_REPORT_URL.test('https://claude.ai/artifact/Xbk51USeiukrHBC6wxWPhi')).toBe(true);
    expect(WEEKLY_REPORT_URL.test('https://claude.ai.example.com/x')).toBe(false);
    expect(WEEKLY_REPORT_URL.test('http://claude.ai/artifact/x')).toBe(false);
    expect(WEEKLY_REPORT_URL.test('https://example.com/?u=https://claude.ai/')).toBe(false);
    expect(WEEKLY_REPORT_URL.test('https://claude.ai/')).toBe(false);
    expect(WEEKLY_REPORT_URL.test('https://claude.ai/a b')).toBe(false);
    expect(WEEKLY_REPORT_URL.test('https://claude.ai/a\nhttps://example.com')).toBe(false);
    expect(WEEKLY_REPORT_URL.test('https://claude.ai/ふりかえり')).toBe(false);
  });
});

describe('weeklyReportInput', () => {
  const url = 'https://claude.ai/artifact/abc';

  it('文の前後の空白を落とす', () => {
    expect(weeklyReportInput.parse({ body: '  今週のまとめ\n', url }).body).toBe('今週のまとめ');
  });

  it('空白だけの文と、1000文字をこえる URL は通さない', () => {
    expect(weeklyReportInput.safeParse({ body: ' \n ', url }).success).toBe(false);
    expect(weeklyReportInput.safeParse({ body: 'a', url: url + 'x'.repeat(1000) }).success).toBe(false);
  });
});
