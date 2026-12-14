import { describe, expect, it } from 'vitest';
import script from '../docs/widget/kakeibot-record.js?raw';

// iPhone の Scriptable でしか動かないので、使う部品だけをまねて、スクリプトをそのまま動かす

interface Shown {
  title: string;
  message: string;
  actions: string[];
  fields: number;
}

interface Answer {
  /** 押したボタンの番号。やめるは -1 */
  pick: number;
  typed?: string;
}

interface Call {
  method: string;
  path: string;
  auth: string;
  body: unknown;
}

const QUICK = {
  groups: [
    {
      name: '食費',
      children: [],
      memos: [
        { memo: 'ランチ', category: '食費' },
        { memo: 'コンビニ', category: '食費' },
      ],
    },
    {
      name: '日用品',
      children: ['服・雑貨'],
      memos: [
        { memo: '洗剤', category: '日用品' },
        { memo: '靴下', category: '服・雑貨' },
      ],
    },
    { name: '交通費', children: [], memos: [] },
  ],
};

async function runRecord(opts: {
  answers: Answer[];
  keys?: Record<string, string>;
  quick?: unknown;
  recordStatus?: number;
  recordBody?: unknown;
  offlineOnPost?: boolean;
  offlineOnDelete?: boolean;
  deleteStatus?: number;
  quickStatus?: number;
  deleteBody?: string;
  /** recordBody を JSON にせず、そのまま返す */
  rawBody?: boolean;
  inWidget?: boolean;
}) {
  const keychain = new Map<string, string>(Object.entries(opts.keys ?? { 'kakeibot-record-key': 'rk' }));
  const shown: Shown[] = [];
  const calls: Call[] = [];
  const answers = [...opts.answers];
  let typed = '';
  class Alert {
    title = '';
    message = '';
    actions: string[] = [];
    fields = 0;
    addTextField() {
      this.fields += 1;
      return { setNumberPadKeyboard() {} };
    }
    addAction(t: string) {
      this.actions.push(t);
    }
    addDestructiveAction(t: string) {
      this.actions.push(t);
    }
    addCancelAction() {}
    private show() {
      shown.push({ title: this.title, message: this.message, actions: this.actions, fields: this.fields });
      const a = answers.shift();
      if (!a) throw new Error(`想定していない画面: ${this.title}`);
      typed = a.typed ?? '';
      return Promise.resolve(a.pick);
    }
    presentAlert() {
      return this.show();
    }
    presentSheet() {
      return this.show();
    }
    textFieldValue() {
      return ` ${typed} `;
    }
  }
  class Request {
    method = 'GET';
    headers: Record<string, string> = {};
    body: string | undefined;
    timeoutInterval = 0;
    response = { statusCode: 0 };
    constructor(private url: string) {}
    loadString() {
      const path = new URL(this.url).pathname.replace('/widget', '') + new URL(this.url).search;
      calls.push({
        method: this.method,
        path,
        auth: this.headers.Authorization,
        body: this.body ? JSON.parse(this.body) : undefined,
      });
      if (this.method === 'POST' && opts.offlineOnPost) return Promise.reject(new Error('offline'));
      if (this.method === 'DELETE' && opts.offlineOnDelete) return Promise.reject(new Error('offline'));
      if (this.method === 'GET') {
        this.response.statusCode = opts.quickStatus ?? 200;
        return Promise.resolve(JSON.stringify(opts.quick ?? QUICK));
      }
      this.response.statusCode =
        this.method === 'DELETE' && opts.deleteStatus ? opts.deleteStatus : (opts.recordStatus ?? 200);
      if (this.method === 'DELETE' && opts.deleteStatus)
        return Promise.resolve(opts.deleteBody ?? JSON.stringify({ ok: false }));
      if (opts.rawBody) return Promise.resolve(String(opts.recordBody));
      return Promise.resolve(
        JSON.stringify(
          opts.recordBody ?? {
            id: 7,
            category: '食費',
            memo: 'ランチ',
            amount: 800,
            remaining: { name: '食費', budget: 10000, spent: 1100, remaining: 8900 },
          },
        ),
      );
    }
  }
  let widgetSet = false;
  const globals: Record<string, unknown> = {
    Alert,
    Request,
    ListWidget: class {
      addText() {}
    },
    Keychain: {
      contains: (k: string) => keychain.has(k),
      get: (k: string) => keychain.get(k),
      set: (k: string, v: string) => keychain.set(k, v),
      remove: (k: string) => keychain.delete(k),
    },
    config: { runsInWidget: opts.inWidget === true },
    Script: {
      setWidget: () => {
        widgetSet = true;
      },
      complete: () => {},
    },
  };
  const AsyncFunction = (async () => {}).constructor as new (
    ...args: string[]
  ) => (...values: unknown[]) => Promise<void>;
  await new AsyncFunction(...Object.keys(globals), script)(...Object.values(globals));
  return { shown, calls, keychain, leftover: answers.length, widgetSet };
}

describe('記録のスクリプト', () => {
  it('カテゴリ → メモ → 金額の順に選んで記録し、残りを出す', async () => {
    const run = await runRecord({ answers: [{ pick: 0 }, { pick: 0 }, { pick: 0, typed: '800' }, { pick: 0 }] });
    expect(run.shown.map((s) => s.title)).toEqual(['カテゴリ', '食費', 'ランチ（食費）', '✓ ランチ（食費） ¥800']);
    expect(run.shown[0].actions).toEqual(['食費', '日用品', '交通費']);
    expect(run.shown[1].actions).toEqual(['ランチ', 'コンビニ', 'メモなし']);
    expect(run.shown[2].fields).toBe(1);
    expect(run.shown[3].message).toBe('食費の残り ¥8,900');
    expect(run.calls).toEqual([
      { method: 'GET', path: '/quick', auth: 'Bearer rk', body: undefined },
      { method: 'POST', path: '/record', auth: 'Bearer rk', body: { category: '食費', memo: 'ランチ', amount: 800 } },
    ]);
  });

  it('メモも子もないカテゴリは、すぐ金額を聞く', async () => {
    const run = await runRecord({ answers: [{ pick: 2 }, { pick: 0, typed: '320' }, { pick: 0 }] });
    expect(run.shown.map((s) => s.title).slice(0, 2)).toEqual(['カテゴリ', '交通費']);
    expect(run.calls[1].body).toEqual({ category: '交通費', memo: '', amount: 320 });
  });

  it('子を選ぶと、その子のメモを選べ、子のカテゴリで記録する', async () => {
    const run = await runRecord({
      answers: [{ pick: 1 }, { pick: 2 }, { pick: 0 }, { pick: 0, typed: '500' }, { pick: 0 }],
    });
    expect(run.shown[1].actions).toEqual(['洗剤', '靴下（服・雑貨）', '服・雑貨 ▸', 'メモなし']);
    expect(run.shown[2].actions).toEqual(['靴下', 'メモなし']);
    expect(run.calls[1].body).toEqual({ category: '服・雑貨', memo: '靴下', amount: 500 });
  });

  it('メモなしを選ぶと、親のカテゴリでメモなしに記録する', async () => {
    const run = await runRecord({ answers: [{ pick: 0 }, { pick: 2 }, { pick: 0, typed: '100' }, { pick: 0 }] });
    expect(run.calls[1].body).toEqual({ category: '食費', memo: '', amount: 100 });
  });

  it('全角の数字やカンマも読み、数字でなければ聞き直す', async () => {
    const run = await runRecord({
      answers: [{ pick: 2 }, { pick: 0, typed: 'あ' }, { pick: 0, typed: '１,２００円' }, { pick: 0 }],
    });
    expect(run.shown[2].message).toBe('1円以上の数字で入れてください。');
    expect(run.calls[1].body).toMatchObject({ amount: 1200 });
  });

  it('途中でやめたら、何も記録しない', async () => {
    for (const answers of [[{ pick: -1 }], [{ pick: 0 }, { pick: -1 }], [{ pick: 2 }, { pick: -1 }]]) {
      const run = await runRecord({ answers });
      expect(run.calls.map((c) => c.method)).toEqual(['GET']);
    }
  });

  it('「取り消す」を押すと、記録した id を消す', async () => {
    const run = await runRecord({
      answers: [{ pick: 0 }, { pick: 0 }, { pick: 0, typed: '800' }, { pick: 1 }, { pick: 0 }],
    });
    expect(run.calls[2]).toEqual({ method: 'DELETE', path: '/record?id=7', auth: 'Bearer rk', body: undefined });
    expect(run.shown.at(-1)?.title).toBe('取り消しました');
  });

  it('予算を超えたら「超過」と書き、予算がなければ残りは書かない', async () => {
    const over = await runRecord({
      answers: [{ pick: 2 }, { pick: 0, typed: '1' }, { pick: 0 }],
      recordBody: {
        id: 1,
        category: '交通費',
        memo: '',
        amount: 1,
        remaining: { name: '交通費', budget: 1000, spent: 1500 },
      },
    });
    expect(over.shown.at(-1)?.message).toBe('交通費は ¥500 超過しています');
    const none = await runRecord({
      answers: [{ pick: 2 }, { pick: 0, typed: '1' }, { pick: 0 }],
      recordBody: { id: 1, category: '交通費', memo: '', amount: 1, remaining: null },
    });
    expect(none.shown.at(-1)?.message).toBe('');
  });

  it('キーがなければ貼ってもらい、Keychain に置く。貼らなければ何もしない', async () => {
    const run = await runRecord({
      keys: {},
      answers: [{ pick: 0, typed: 'rk2' }, { pick: 2 }, { pick: 0, typed: '1' }, { pick: 0 }],
    });
    expect(run.keychain.get('kakeibot-record-key')).toBe('rk2');
    expect(run.calls.map((c) => c.auth)).toEqual(['Bearer rk2', 'Bearer rk2']);

    const skipped = await runRecord({ keys: {}, answers: [{ pick: -1 }] });
    expect(skipped.calls).toEqual([]);
  });

  it('キーが使えないと言われたら、そのキーを消して貼り直してもらう', async () => {
    const run = await runRecord({
      answers: [{ pick: 2 }, { pick: 0, typed: '1' }, { pick: 0 }],
      recordStatus: 401,
      recordBody: { error: 'unauthorized' },
    });
    expect(run.keychain.has('kakeibot-record-key')).toBe(false);
    expect(run.shown.at(-1)?.message).toContain('記録用のキーが使えません');
  });

  it('候補を読むときにキーが使えないと言われたら、そのキーを消して貼り直してもらう', async () => {
    const run = await runRecord({ answers: [{ pick: 0 }], quickStatus: 401 });
    expect(run.keychain.has('kakeibot-record-key')).toBe(false);
    expect(run.calls.map((c) => c.method)).toEqual(['GET']);
    expect(run.shown.at(-1)?.message).toContain('記録用のキーが使えません');
  });

  it('サーバーの断り文をそのまま出す', async () => {
    const run = await runRecord({
      answers: [{ pick: 2 }, { pick: 0, typed: '1' }, { pick: 0 }],
      recordStatus: 400,
      recordBody: { error: 'カテゴリが見つかりません' },
    });
    expect(run.shown.at(-1)?.message).toBe('カテゴリが見つかりません');
  });

  it('送ったあとに電波が切れたら、記録できたか分からないと伝える', async () => {
    const run = await runRecord({
      answers: [{ pick: 2 }, { pick: 0, typed: '1' }, { pick: 0 }],
      offlineOnPost: true,
    });
    expect(run.shown.at(-1)?.message).toContain('記録できたか分かりません');
  });

  it('全角の ￥ も読む', async () => {
    const run = await runRecord({ answers: [{ pick: 2 }, { pick: 0, typed: '￥1,000' }, { pick: 0 }] });
    expect(run.calls[1].body).toMatchObject({ amount: 1000 });
  });

  it('記録の応答が JSON でない 502 のときも、記録できたか分からないと伝える', async () => {
    const run = await runRecord({
      answers: [{ pick: 2 }, { pick: 0, typed: '1' }, { pick: 0 }],
      recordStatus: 502,
      recordBody: '<html>bad gateway</html>',
      rawBody: true,
    });
    expect(run.shown.at(-1)?.message).toContain('記録できたか分かりません');
  });

  it('取り消しの通信が切れたら、取り消せたか分からないと伝える', async () => {
    const run = await runRecord({
      answers: [{ pick: 2 }, { pick: 0, typed: '1' }, { pick: 1 }, { pick: 0 }],
      offlineOnDelete: true,
    });
    expect(run.shown.at(-1)).toMatchObject({ title: '取り消せませんでした' });
    expect(run.shown.at(-1)?.message).toContain('取り消せたか分かりません');
  });

  it('取り消しが 404 なら、通信の失敗ではなく、取り消せなかったと伝える', async () => {
    const run = await runRecord({
      answers: [{ pick: 2 }, { pick: 0, typed: '1' }, { pick: 1 }, { pick: 0 }],
      deleteStatus: 404,
    });
    expect(run.shown.at(-1)?.message).toContain('10分を過ぎた');
    expect(run.shown.at(-1)?.message).not.toContain('分かりません');
  });

  it('取り消しの 404 が、サーバーの答えでない（HTML など）ときは、取り消せたか分からないと伝える', async () => {
    const run = await runRecord({
      answers: [{ pick: 2 }, { pick: 0, typed: '1' }, { pick: 1 }, { pick: 0 }],
      deleteStatus: 404,
      deleteBody: '<html>not found</html>',
    });
    expect(run.shown.at(-1)?.message).toContain('取り消せたか分かりません');
  });

  it('ウィジェットに置かれたら、開き方を案内するだけ', async () => {
    const run = await runRecord({ answers: [], inWidget: true });
    expect(run.widgetSet).toBe(true);
    expect(run.calls).toEqual([]);
  });
});
