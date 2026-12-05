import { describe, expect, it } from 'vitest';
import script from '../docs/widget/kakeibot.js?raw';

// iPhone の Scriptable でしか動かないので、使う部品だけをまねて、スクリプトをそのまま動かす

interface Line {
  text: string;
  font: string;
  textColor?: { hex: string };
}

interface Run {
  lines: Line[];
  url: string | undefined;
  auth: string | undefined;
  key: string | undefined;
  presented: boolean;
}

const OK = {
  month: '2026-12',
  daysLeft: 27,
  total: { name: '全体', budget: 50000, spent: 27500, remaining: 22500 },
  categories: [
    { name: '食費', budget: 30000, spent: 18000, remaining: 12000 },
    { name: '娯楽', budget: 10000, spent: 11500, remaining: -1500 },
    { name: '交通費', budget: 5000, spent: 0, remaining: 5000 },
    { name: '日用品', budget: 5000, spent: 1000, remaining: 4000 },
  ],
};

async function runWidget(opts: {
  status?: number;
  body?: string;
  offline?: boolean;
  key?: string;
  inApp?: boolean;
  typed?: string;
}): Promise<Run> {
  const keychain = new Map<string, string>(opts.key === undefined ? [] : [['kakeibot-widget-key', opts.key]]);
  const run: Run = { lines: [], url: undefined, auth: undefined, key: undefined, presented: false };
  class ListWidget {
    url: string | undefined;
    addText(text: string) {
      const line: Line = { text, font: '' };
      run.lines.push(line);
      return line;
    }
    addSpacer() {}
    presentSmall() {
      run.presented = true;
      return Promise.resolve();
    }
  }
  class Request {
    headers: Record<string, string> = {};
    response = { statusCode: 0 };
    loadString() {
      run.auth = this.headers.Authorization;
      if (opts.offline) return Promise.reject(new Error('offline'));
      this.response.statusCode = opts.status ?? 200;
      return Promise.resolve(opts.body ?? JSON.stringify(OK));
    }
  }
  class Alert {
    addTextField() {}
    addAction() {}
    addDestructiveAction() {}
    addCancelAction() {}
    present() {
      return Promise.resolve(0);
    }
    textFieldValue() {
      return ` ${opts.typed ?? ''} `;
    }
  }
  const globals: Record<string, unknown> = {
    ListWidget,
    Request,
    Alert,
    Color: Object.assign(
      function Color(this: { hex: string }, hex: string) {
        this.hex = hex;
      },
      { dynamic: (light: unknown) => light },
    ),
    Font: new Proxy({}, { get: (_, name) => (size: number) => `${String(name)}(${String(size)})` }),
    Keychain: {
      contains: (k: string) => keychain.has(k),
      get: (k: string) => keychain.get(k),
      set: (k: string, v: string) => keychain.set(k, v),
      remove: (k: string) => keychain.delete(k),
    },
    config: { runsInApp: opts.inApp === true, runsInWidget: opts.inApp !== true },
    Script: {
      setWidget: (w: ListWidget) => {
        run.url = w.url;
      },
      complete: () => {},
    },
  };
  // スクリプトは最上位で await するので、async 関数の本文として動かす
  const AsyncFunction = (async () => {}).constructor as new (
    ...args: string[]
  ) => (...values: unknown[]) => Promise<void>;
  await new AsyncFunction(...Object.keys(globals), script)(...Object.values(globals));
  run.key = keychain.get('kakeibot-widget-key');
  return run;
}

const texts = (run: Run) => run.lines.map((l) => l.text);

describe('Scriptable のウィジェット', () => {
  it('全体の残りを大きく出し、カテゴリは3行まで。超えたカテゴリは赤', async () => {
    const run = await runWidget({ key: 'k' });
    expect(run.auth).toBe('Bearer k');
    expect(texts(run)).toEqual([
      '12月の残り・あと27日',
      '¥22,500',
      expect.stringMatching(/^予算 ¥50,000・\d{1,2}:\d{2} 時点$/),
      '食費 ¥12,000',
      '娯楽 -¥1,500',
      '交通費 ¥5,000',
    ]);
    expect(run.lines[4].textColor?.hex).toBe('#e5484d');
    expect(run.url).toBe('https://liff.line.me/2012810933-rTm4Ah4U');
  });

  it('全体の予算がなければ、カテゴリを5行まで出す', async () => {
    const categories = [
      ...OK.categories,
      { name: '交際費', budget: 8000, spent: 0, remaining: 8000 },
      OK.categories[0],
    ];
    const run = await runWidget({ key: 'k', body: JSON.stringify({ ...OK, total: null, categories }) });
    expect(texts(run)).toHaveLength(6);
  });

  it('全体の予算がなければ、読んだ時刻を見出しに添える', async () => {
    const run = await runWidget({ key: 'k', body: JSON.stringify({ ...OK, total: null }) });
    expect(texts(run)[0]).toMatch(/^12月の残り・あと27日・\d{1,2}:\d{2} 時点$/);
  });

  it('予算がなければ、決めると出ることを知らせる', async () => {
    const run = await runWidget({ key: 'k', body: JSON.stringify({ ...OK, total: null, categories: [] }) });
    expect(texts(run)).toContain('予算を決めると、ここに残りが出ます。');
  });

  it('キーが使えなければ、作り直しを促す', async () => {
    const run = await runWidget({ key: 'k', status: 401, body: '{"error":"unauthorized"}' });
    expect(texts(run)).toContain('キーが使えません。家計簿っとの設定で作り直して、貼り直してください。');
  });

  it('サーバーが JSON でないエラーを返しても、電波のせいにしない', async () => {
    const run = await runWidget({ key: 'k', status: 500, body: '<html>error</html>' });
    expect(texts(run)).toContain('読み込めませんでした。しばらくして開き直してください。');
  });

  it('200 でも JSON でなければ（公衆 Wi-Fi のログイン画面など）、止まらずに電波を疑うよう知らせる', async () => {
    const run = await runWidget({ key: 'k', body: '<html>login</html>' });
    expect(texts(run)).toContain('読み込めませんでした。電波のよいところで開き直してください。');
    expect(run.url).toBe('https://liff.line.me/2012810933-rTm4Ah4U');
  });

  it('つながらなければ、電波を疑うよう知らせる', async () => {
    const run = await runWidget({ key: 'k', offline: true });
    expect(texts(run)).toContain('読み込めませんでした。電波のよいところで開き直してください。');
  });

  it('キーがなければ、読みに行かずに貼り方を知らせる', async () => {
    const run = await runWidget({});
    expect(run.auth).toBeUndefined();
    expect(texts(run)).toContain('Scriptable でこのスクリプトを開いて、キーを貼ってください。');
  });

  it('アプリで開くと、貼ったキーを前後の空白を除いてしまい、見本を出す', async () => {
    const run = await runWidget({ inApp: true, typed: 'newkey' });
    expect(run.key).toBe('newkey');
    expect(run.auth).toBe('Bearer newkey');
    expect(run.presented).toBe(true);
  });
});
