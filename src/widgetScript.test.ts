import { describe, expect, it } from 'vitest';
import script from '../docs/widget/kakeibot.js?raw';

// iPhone の Scriptable でしか動かないので、使う部品だけをまねて、スクリプトをそのまま動かす

interface Line {
  text: string;
  font: string;
  textColor?: { hex: string };
}

interface Box {
  size?: { width: number; height: number };
  backgroundColor?: { hex: string };
  backgroundImage?: { strokes: string[] };
  parent?: Box;
}

interface Run {
  lines: Line[];
  boxes: Box[];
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
  family?: string;
}): Promise<Run> {
  const keychain = new Map<string, string>(opts.key === undefined ? [] : [['kakeibot-widget-key', opts.key]]);
  const run: Run = { lines: [], boxes: [], url: undefined, auth: undefined, key: undefined, presented: false };
  class Stack implements Box {
    size?: { width: number; height: number };
    parent?: Box;
    addText(text: string) {
      const line: Line = { text, font: '' };
      run.lines.push(line);
      return line;
    }
    addSpacer() {}
    addStack() {
      const child = new Stack();
      child.parent = this;
      run.boxes.push(child);
      return child;
    }
    layoutVertically() {}
    topAlignContent() {}
    centerAlignContent() {}
  }
  class ListWidget extends Stack {
    url: string | undefined;
    presentSmall() {
      run.presented = true;
      return Promise.resolve();
    }
    presentMedium() {
      run.presented = true;
      return Promise.resolve();
    }
  }
  class DrawContext {
    strokes: string[] = [];
    color = '';
    setLineWidth() {}
    setStrokeColor(c: { hex: string }) {
      this.color = c.hex;
    }
    addPath() {}
    strokePath() {
      this.strokes.push(this.color);
    }
    getImage() {
      return { strokes: this.strokes };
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
    DrawContext,
    Path: class {
      addLines() {}
    },
    Point: function Point() {},
    Size: class {
      constructor(
        public width: number,
        public height: number,
      ) {}
    },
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
    config: {
      runsInApp: opts.inApp === true,
      runsInWidget: opts.inApp !== true,
      widgetFamily: opts.family ?? 'small',
    },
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
  it('全体の残りを緑で大きく出し、カテゴリは3行まで。超えたカテゴリは赤で「超過」と書く', async () => {
    const run = await runWidget({ key: 'k' });
    expect(run.auth).toBe('Bearer k');
    expect(texts(run)).toEqual([
      '12月の残り・あと27日',
      '¥22,500',
      expect.stringMatching(/^予算 ¥50,000・\d{1,2}:\d{2} 時点$/),
      '食費 ¥12,000',
      '娯楽 ¥1,500 超過',
      '交通費 ¥5,000',
    ]);
    expect(run.lines.slice(1).map((l) => l.textColor?.hex)).toEqual([
      '#06b860',
      '#6b7280',
      '#06b860',
      '#e5484d',
      '#06b860',
    ]);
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

  it('中の大きさでは、全体とカテゴリの残りの割合を、リングと棒にする', async () => {
    const run = await runWidget({ key: 'k', family: 'medium' });
    expect(texts(run)).toEqual([
      expect.stringMatching(/^12月の残り・あと27日・\d{1,2}:\d{2} 時点$/),
      '45%',
      '残り',
      '¥22,500',
      '予算 ¥50,000',
      '食費',
      '¥12,000',
      '娯楽',
      '¥1,500 超過',
      '交通費',
      '¥5,000',
      '日用品',
      '¥4,000',
    ]);
    const ring = run.boxes.find((b) => b.backgroundImage);
    expect(ring?.backgroundImage?.strokes).toEqual(['#8e8e93', '#22b35e']);
    // 棒の中身：食費は4割、娯楽は超えたので全部を赤、交通費は使っていないので全部、日用品は8割
    const fills = run.boxes.filter((b) => b.parent?.size?.height === 5);
    expect(fills.map((b) => [b.size?.width, b.backgroundColor?.hex])).toEqual([
      [67, '#06b860'],
      [168, '#e5484d'],
      [168, '#06b860'],
      [134, '#06b860'],
    ]);
  });

  it('残りがちょうど ¥0 なら、額と割合を緑にしない', async () => {
    const total = { name: '全体', budget: 50000, spent: 50000, remaining: 0 };
    const run = await runWidget({ key: 'k', family: 'medium', body: JSON.stringify({ ...OK, total }) });
    const zero = run.lines.filter((l) => l.text === '¥0' || l.text === '0%');
    expect(zero.map((l) => l.textColor?.hex)).toEqual(['#1a1d21', '#1a1d21']);
  });

  it('中の大きさで全体の予算を超えたら、リングを赤くして「超過」と出す', async () => {
    const total = { name: '全体', budget: 50000, spent: 52000, remaining: -2000 };
    const run = await runWidget({ key: 'k', family: 'medium', body: JSON.stringify({ ...OK, total }) });
    expect(texts(run)).toContain('超過');
    expect(texts(run)).toContain('¥2,000 超過');
    expect(texts(run)).not.toContain('残り');
    expect(run.boxes.find((b) => b.backgroundImage)?.backgroundImage?.strokes).toEqual(['#8e8e93', '#ef4444']);
  });

  it('リングの割合は、トークの「…% 使用」と足して100になる。少しだけ使ったときは 100% のまま', async () => {
    const total = { name: '全体', budget: 1000, spent: 796, remaining: 204 };
    const run = await runWidget({ key: 'k', family: 'medium', body: JSON.stringify({ ...OK, total }) });
    expect(texts(run)).toContain('21%');
    const little = { name: '全体', budget: 50000, spent: 100, remaining: 49900 };
    const run2 = await runWidget({ key: 'k', family: 'medium', body: JSON.stringify({ ...OK, total: little }) });
    expect(texts(run2)).toContain('100%');
  });

  it('中の大きさで全体の予算がなければ、リングを出さずに棒を広げる', async () => {
    const run = await runWidget({ key: 'k', family: 'medium', body: JSON.stringify({ ...OK, total: null }) });
    expect(run.boxes.some((b) => b.backgroundImage)).toBe(false);
    expect(
      run.boxes.filter((b) => b.size?.height === 5 && b.parent?.size?.height !== 5).map((b) => b.size?.width),
    ).toEqual([260, 260, 260, 260]);
  });

  it.each([
    ['medium', 4],
    ['large', 8],
    ['extraLarge', 8],
  ])('%s の大きさでは、カテゴリを%i行まで出す', async (family, rows) => {
    const categories = Array.from({ length: 9 }, (_, i) => ({
      name: `c${String(i)}`,
      budget: 1000,
      spent: 0,
      remaining: 1000,
    }));
    const run = await runWidget({ key: 'k', family, body: JSON.stringify({ ...OK, categories }) });
    expect(texts(run).filter((t) => /^c\d$/.test(t))).toHaveLength(rows);
  });

  it('リングの割合は、少しでも残っていれば0%と出さず、返金で使った額が負なら100%と出す', async () => {
    const tiny = { name: '全体', budget: 50000, spent: 49990, remaining: 10 };
    const extra = { name: '全体', budget: 50000, spent: -1000, remaining: 51000 };
    const a = await runWidget({ key: 'k', family: 'medium', body: JSON.stringify({ ...OK, total: tiny }) });
    const b = await runWidget({ key: 'k', family: 'medium', body: JSON.stringify({ ...OK, total: extra }) });
    expect(texts(a)).toContain('1%');
    expect(texts(b)).toContain('100%');
  });

  it('アプリで開いたときの見本は、グラフの入る中の大きさで出す', async () => {
    const run = await runWidget({ key: 'k', inApp: true, typed: 'k' });
    expect(run.presented).toBe(true);
    expect(texts(run)).toContain('45%');
  });

  it('アプリで開くと、貼ったキーを前後の空白を除いてしまい、見本を出す', async () => {
    const run = await runWidget({ inApp: true, typed: 'newkey' });
    expect(run.key).toBe('newkey');
    expect(run.auth).toBe('Bearer newkey');
    expect(run.presented).toBe(true);
  });
});
