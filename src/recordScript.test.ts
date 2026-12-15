import { describe, expect, it } from 'vitest';
import { parseRecordRequest } from './quick';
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

/** 画面から Scriptable に届く操作 */
type Message = { type: 'record'; category: string; memo: string; amount: number } | { type: 'undo'; id: number };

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
  answers?: Answer[];
  messages?: Message[];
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
  const answers = [...(opts.answers ?? [])];
  const messages = [...(opts.messages ?? [])];
  const evals: string[] = [];
  const waited: string[] = [];
  const pages: string[] = [];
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
  class WebView {
    private close: () => void = () => {};
    loadHTML(html: string) {
      pages.push(html);
      return Promise.resolve();
    }
    present() {
      return new Promise<void>((resolve) => {
        this.close = resolve;
      });
    }
    evaluateJavaScript(js: string, wait?: boolean) {
      evals.push(js);
      if (wait) waited.push(js);
      if (js !== 'drain()') return Promise.resolve(undefined);
      const next = messages.shift();
      if (next) return Promise.resolve(JSON.stringify([next]));
      // 操作が尽きたら、画面を閉じたことにする。閉じた画面の通信は返ってこない
      this.close();
      return new Promise(() => {});
    }
  }
  let widgetSet = false;
  const globals: Record<string, unknown> = {
    Alert,
    WebView,
    Timer: { schedule: (_ms: number, _repeat: boolean, callback: () => void) => setTimeout(callback, 0) },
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
  return { shown, calls, keychain, leftover: answers.length, widgetSet, evals, pages, waited };
}

const RECORD = { type: 'record', category: '食費', memo: 'ランチ', amount: 800 } as const;
const UNDO = { type: 'undo', id: 7 } as const;

/** 画面の script をつなげる。最後の、最初の候補を渡す script は除く */
const pageCode = (html: string) =>
  [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1])
    .filter((code) => !code.startsWith('start('))
    .join('\n');

/** 画面に渡した JavaScript のうち、画面を切り替える呼び出しだけを返す */
const screens = (evals: string[]) => evals.filter((e) => e !== 'drain()');

describe('記録のスクリプト', () => {
  it('候補を読んで画面に渡し、記録して、残りを画面に出す', async () => {
    const run = await runRecord({ messages: [RECORD] });
    expect(run.calls).toEqual([
      { method: 'GET', path: '/quick', auth: 'Bearer rk', body: undefined },
      { method: 'POST', path: '/record', auth: 'Bearer rk', body: { category: '食費', memo: 'ランチ', amount: 800 } },
    ]);
    expect(run.pages[0]).toContain(`<script>start(${JSON.stringify(QUICK.groups)});</script>`);
    expect(screens(run.evals)[0]).toBe(
      `showResult(${JSON.stringify({ id: 7, title: 'ランチ（食費） ¥800', message: '食費の残り ¥8,900' })})`,
    );
  });

  it('画面の中身は、WebView にだけ渡す（Alert のメニューは出さない）', async () => {
    const run = await runRecord({ messages: [RECORD] });
    expect(run.pages).toHaveLength(1);
    expect(run.shown).toEqual([]);
  });

  it('画面の script は、構文として読める', async () => {
    const run = await runRecord({ messages: [] });
    const code = pageCode(run.pages[0]);
    expect(code).toContain('function showCategories');
    const compile = (() => {}).constructor as new (source: string) => unknown;
    expect(() => new compile(code)).not.toThrow();
  });

  it('取り消せなかったときは、失敗の見た目で出す', async () => {
    const run = await runRecord({ messages: [RECORD, UNDO], deleteStatus: 404 });
    expect(screens(run.evals).at(-1)).toMatch(/, false\)$/);
  });

  describe('画面のメモ', () => {
    const cleanMemo = async () => {
      const run = await runRecord({ messages: [] });
      const compile = (() => {}).constructor as new (
        ...args: string[]
      ) => (document: unknown, window: unknown) => unknown;
      const factory = new compile('document', 'window', `${pageCode(run.pages[0])}\nreturn cleanMemo;`);
      return factory({ getElementById: () => ({}) }, {}) as (text: string) => string;
    };

    it('メモを決める Enter は、変換を確定する Enter を含めない', async () => {
      const run = await runRecord({ messages: [] });
      const compile = (() => {}).constructor as new (
        ...args: string[]
      ) => (document: unknown, window: unknown) => unknown;
      const factory = new compile('document', 'window', `${pageCode(run.pages[0])}\nreturn isDoneKey;`);
      const isDoneKey = factory({ getElementById: () => ({}) }, {}) as (e: object) => boolean;
      expect(isDoneKey({ key: 'Enter', isComposing: false, keyCode: 13 })).toBe(true);
      expect(isDoneKey({ key: 'Enter', isComposing: true, keyCode: 13 })).toBe(false);
      expect(isDoneKey({ key: 'Enter', isComposing: false, keyCode: 229 })).toBe(false);
      expect(isDoneKey({ key: 'a', isComposing: false, keyCode: 65 })).toBe(false);
    });

    it('前後の空白を除く', async () => {
      const clean = await cleanMemo();
      expect(clean('  友だちとランチ \n')).toBe('友だちとランチ');
      expect(clean('   ')).toBe('');
    });

    it('サーバー（parseRecordRequest）と、同じ入力で同じメモになる', async () => {
      const clean = await cleanMemo();
      const cats = [{ id: 1, name: '食費', type: 'expense' as const, parentId: 0, saving: false }];
      for (const text of ['  友だちとランチ \n', '   ', 'あ'.repeat(120), '😀'.repeat(101), '']) {
        const parsed = parseRecordRequest({ category: '食費', memo: text, amount: 1 }, cats);
        expect(parsed.ok && parsed.value.memo).toBe(clean(text));
      }
    });

    it('100文字までにする。絵文字を途中で切らない', async () => {
      const clean = await cleanMemo();
      expect(Array.from(clean('あ'.repeat(120)))).toHaveLength(100);
      expect(clean('😀'.repeat(101))).toBe('😀'.repeat(100));
    });
  });

  describe('画面の数字キー', () => {
    const nextAmount = async () => {
      const run = await runRecord({ messages: [] });
      const code = pageCode(run.pages[0]);
      const compile = (() => {}).constructor as new (
        ...args: string[]
      ) => (document: unknown, window: unknown) => unknown;
      const factory = new compile('document', 'window', `${code}\nreturn nextAmount;`);
      return factory({ getElementById: () => ({}) }, {}) as (
        current: number,
        key: string,
      ) => { amount: number; limited: boolean };
    };

    it('押した数字を、金額の末尾に足す。「00」は2桁足す', async () => {
      const next = await nextAmount();
      expect(next(0, '8')).toEqual({ amount: 8, limited: false });
      expect(next(8, '0')).toEqual({ amount: 80, limited: false });
      expect(next(80, '00')).toEqual({ amount: 8000, limited: false });
      expect(next(0, '00')).toEqual({ amount: 0, limited: false });
    });

    it('「⌫」は末尾を消す', async () => {
      const next = await nextAmount();
      expect(next(8000, '⌫')).toEqual({ amount: 800, limited: false });
      expect(next(5, '⌫')).toEqual({ amount: 0, limited: false });
      expect(next(0, '⌫')).toEqual({ amount: 0, limited: false });
    });

    it('1,000万円までは入り、超えるキーは金額を変えずに知らせる', async () => {
      const next = await nextAmount();
      expect(next(1000000, '0')).toEqual({ amount: 10000000, limited: false });
      expect(next(10000000, '0')).toEqual({ amount: 10000000, limited: true });
      expect(next(1000001, '00')).toEqual({ amount: 1000001, limited: true });
    });
  });

  it('候補に </script> が入っていても、画面の script を終わらせない', async () => {
    const run = await runRecord({
      messages: [],
      quick: { groups: [{ name: 'a</script><b>', children: [], memos: [] }] },
    });
    const tail = run.pages[0].slice(run.pages[0].lastIndexOf('<script>'));
    expect(tail.match(/<\/script>/g)).toHaveLength(1);
    expect(tail).toContain('a\\u003c/script>\\u003cb>');
  });

  it('画面でエラーが起きたら、画面を消さずに、エラーの文を足す', async () => {
    const run = await runRecord({ messages: [] });
    const code = pageCode(run.pages[0]);
    const added: { textContent: string }[] = [];
    const body = { textContent: '画面', appendChild: (e: { textContent: string }) => added.push(e) };
    const win: { onerror?: (message: string) => void } = {};
    const compile = (() => {}).constructor as new (
      ...args: string[]
    ) => (document: unknown, window: unknown) => unknown;
    new compile('document', 'window', code)(
      { getElementById: () => ({}), body, createElement: () => ({ textContent: '', className: '' }) },
      win,
    );
    win.onerror?.('boom');
    expect(body.textContent).toBe('画面');
    expect(added.map((e) => e.textContent)).toEqual(['画面でエラーが起きました：boom']);
  });

  it('エラーの表示は、本体とは別の script に置く（本体が構文エラーでも出すため）', async () => {
    const run = await runRecord({ messages: [] });
    const scripts = [...run.pages[0].matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts).toHaveLength(3);
    expect(scripts[0]).toContain('window.onerror');
    expect(scripts[0]).not.toContain('function showCategories');
    expect(scripts[1]).toContain('function showCategories');
  });

  it('script が動く前から、読み込み中の文字を HTML に入れておく', async () => {
    const run = await runRecord({ messages: [] });
    expect(run.pages[0]).toContain(
      '<div id="app"><p class="m" style="text-align:center;margin-top:40vh">画面を読み込んでいます…</p></div>',
    );
  });

  it('画面の答えを待つ形の evaluateJavaScript は使わない（実機で画面が描かれなくなった）', async () => {
    const run = await runRecord({ messages: [RECORD, UNDO] });
    expect(run.waited).toEqual([]);
  });

  it('画面が閉じられたら、操作を読みに行くのをやめる', async () => {
    const run = await runRecord({ messages: [RECORD] });
    // 操作1件を読む1回と、閉じられたと分かる1回だけ。閉じたあとは読みに行かない
    expect(run.evals.filter((e) => e === 'drain()')).toHaveLength(2);
  });

  it('メモなしの記録は、カテゴリだけで書く', async () => {
    const run = await runRecord({
      messages: [{ type: 'record', category: '交通費', memo: '', amount: 320 }],
      recordBody: { id: 3, category: '交通費', memo: '', amount: 320, remaining: null },
    });
    expect(run.calls[1].body).toEqual({ category: '交通費', memo: '', amount: 320 });
    expect(screens(run.evals)[0]).toBe(`showResult(${JSON.stringify({ id: 3, title: '交通費 ¥320', message: '' })})`);
  });

  it('途中で閉じたら、何も記録しない', async () => {
    const run = await runRecord({ messages: [] });
    expect(run.calls.map((c) => c.method)).toEqual(['GET']);
  });

  it('「取り消す」を押すと、記録した id を消す', async () => {
    const run = await runRecord({ messages: [RECORD, UNDO] });
    expect(run.calls[2]).toEqual({ method: 'DELETE', path: '/record?id=7', auth: 'Bearer rk', body: undefined });
    expect(screens(run.evals).at(-1)).toBe(`showNotice(${JSON.stringify('取り消しました')}, "", true)`);
  });

  it('予算を超えたら「超過」と書き、予算がなければ残りは書かない', async () => {
    const over = await runRecord({
      messages: [{ type: 'record', category: '交通費', memo: '', amount: 1 }],
      recordBody: {
        id: 1,
        category: '交通費',
        memo: '',
        amount: 1,
        remaining: { name: '交通費', budget: 1000, spent: 1500 },
      },
    });
    expect(screens(over.evals)[0]).toContain('交通費は ¥500 超過しています');
  });

  it('キーがなければ貼ってもらい、Keychain に置く。貼らなければ何もしない', async () => {
    const run = await runRecord({ keys: {}, answers: [{ pick: 0, typed: 'rk2' }], messages: [RECORD] });
    expect(run.keychain.get('kakeibot-record-key')).toBe('rk2');
    expect(run.calls.map((c) => c.auth)).toEqual(['Bearer rk2', 'Bearer rk2']);

    const skipped = await runRecord({ keys: {}, answers: [{ pick: -1 }] });
    expect(skipped.calls).toEqual([]);
    expect(skipped.pages).toEqual([]);
  });

  it('記録でキーが使えないと言われたら、そのキーを消して、画面に伝える', async () => {
    const run = await runRecord({ messages: [RECORD], recordStatus: 401, recordBody: { error: 'unauthorized' } });
    expect(run.keychain.has('kakeibot-record-key')).toBe(false);
    expect(screens(run.evals)[0]).toContain('記録用のキーが使えません');
  });

  it('候補を読むときにキーが使えないと言われたら、画面を出さずに、キーを消して貼り直してもらう', async () => {
    const run = await runRecord({ answers: [{ pick: 0 }], quickStatus: 401 });
    expect(run.keychain.has('kakeibot-record-key')).toBe(false);
    expect(run.calls.map((c) => c.method)).toEqual(['GET']);
    expect(run.pages).toEqual([]);
    expect(run.shown.at(-1)?.message).toContain('記録用のキーが使えません');
  });

  it('サーバーの断り文をそのまま出す', async () => {
    const run = await runRecord({
      messages: [RECORD],
      recordStatus: 400,
      recordBody: { error: 'カテゴリが見つかりません' },
    });
    expect(screens(run.evals)[0]).toContain('カテゴリが見つかりません');
  });

  it('送ったあとに電波が切れたら、記録できたか分からないと伝える', async () => {
    const run = await runRecord({ messages: [RECORD], offlineOnPost: true });
    expect(screens(run.evals)[0]).toContain('記録できたか分かりません');
  });

  it('記録の応答が JSON でない 502 のときも、記録できたか分からないと伝える', async () => {
    const run = await runRecord({
      messages: [RECORD],
      recordStatus: 502,
      recordBody: '<html>bad gateway</html>',
      rawBody: true,
    });
    expect(screens(run.evals)[0]).toContain('記録できたか分かりません');
  });

  it('取り消しの通信が切れたら、取り消せたか分からないと伝える', async () => {
    const run = await runRecord({ messages: [RECORD, UNDO], offlineOnDelete: true });
    const last = screens(run.evals).at(-1);
    expect(last).toContain('取り消せませんでした');
    expect(last).toContain('取り消せたか分かりません');
  });

  it('取り消しが 404 なら、通信の失敗ではなく、取り消せなかったと伝える', async () => {
    const run = await runRecord({ messages: [RECORD, UNDO], deleteStatus: 404 });
    const last = screens(run.evals).at(-1);
    expect(last).toContain('10分を過ぎた');
    expect(last).not.toContain('分かりません');
  });

  it('取り消しの 404 が、サーバーの答えでない（HTML など）ときは、取り消せたか分からないと伝える', async () => {
    const run = await runRecord({
      messages: [RECORD, UNDO],
      deleteStatus: 404,
      deleteBody: '<html>not found</html>',
    });
    expect(screens(run.evals).at(-1)).toContain('取り消せたか分かりません');
  });

  it('ウィジェットに置かれたら、開き方を案内するだけ', async () => {
    const run = await runRecord({ inWidget: true });
    expect(run.widgetSet).toBe(true);
    expect(run.calls).toEqual([]);
    expect(run.pages).toEqual([]);
  });
});
