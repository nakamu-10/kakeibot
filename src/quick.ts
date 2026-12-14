import type { Category, Env } from './types';
import { Repo } from './db';
import { childrenOf, orderCategories, parentName, savingNames } from './category';
import { bearerKey, hashWidgetKey, loadWidgetData, widgetJson, type Remaining } from './widget';
import { todayJST } from './util';

/** 候補にする期間。これより前の書き方は、今の使い方と合わないことが多い */
const QUICK_DAYS = 60;
const MAX_MEMOS = 6;
/** 取り消せる時間。押し間違いを戻すためで、あとから記録を消すためではない */
const UNDO_MINUTES = 10;
const MAX_AMOUNT = 10_000_000;

export interface QuickGroup {
  name: string;
  /** 子カテゴリの名前（並び順） */
  children: string[];
  /** よく書いたメモ。category は、そのメモで記録するカテゴリ（子のこともある） */
  memos: { memo: string; category: string }[];
}

/**
 * 記録の候補。親カテゴリを、最近の記録が多い順に並べ、それぞれによく書いたメモを添える（ADR 0027）。
 * 貯金・投資の印のカテゴリは、支出として気軽に押せないので出さない
 */
export function quickMenu(
  cats: Pick<Category, 'id' | 'name' | 'type' | 'sort' | 'parentId' | 'saving'>[],
  rows: { category: string; memo: string; count: number }[],
): QuickGroup[] {
  const ids = new Set(cats.map((c) => c.id));
  // 印は子に付いていることもあるので、API が断る基準（savingNames）と同じもので除く
  const saving = savingNames(cats);
  const tops = orderCategories(cats).filter(
    (c) => c.type === 'expense' && !saving.has(c.name) && (c.parentId === 0 || !ids.has(c.parentId)),
  );
  return tops
    .map((top) => {
      const children = childrenOf(cats, top.name)
        .map((c) => c.name)
        .filter((name) => !saving.has(name));
      const own = rows.filter((r) => r.category === top.name || children.includes(r.category));
      return {
        usage: own.reduce((sum, r) => sum + r.count, 0),
        group: {
          name: top.name,
          children,
          memos: mergeMemos(own).slice(0, MAX_MEMOS),
        },
      };
    })
    .sort((a, b) => b.usage - a.usage)
    .map((x) => x.group);
}

/**
 * 親と子の両方で同じメモを使っていたら、回数を足して1つにし、多いほうのカテゴリで記録する。
 * DB が返す順は決まっていないので、同じ回数のときは名前の順にして、候補が揺れないようにする
 */
function mergeMemos(rows: { category: string; memo: string; count: number }[]): QuickGroup['memos'] {
  const total = new Map<string, number>();
  const category = new Map<string, string>();
  const byCount = rows.filter((r) => r.memo).sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
  for (const r of byCount) {
    total.set(r.memo, (total.get(r.memo) ?? 0) + r.count);
    if (!category.has(r.memo)) category.set(r.memo, r.category);
  }
  return [...total]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([memo]) => ({ memo, category: category.get(memo) ?? '' }));
}

export interface RecordRequest {
  category: string;
  memo: string;
  amount: number;
}

/** 取り消す記録の id。正の整数でなければ null（`1e300` や空は通さない） */
export function parseUndoId(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id >= 1 ? id : null;
}

/** 記録の依頼を確かめる。支出のカテゴリだけ（貯金・投資は、メニューに出さないのと同じく受けない）。金額は1円以上の整数 */
export function parseRecordRequest(
  body: unknown,
  cats: Pick<Category, 'id' | 'name' | 'type' | 'parentId' | 'saving'>[],
): { ok: true; value: RecordRequest } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const category = typeof b.category === 'string' ? b.category : '';
  if (!cats.some((c) => c.type === 'expense' && c.name === category) || savingNames(cats).has(category)) {
    return { ok: false, error: 'カテゴリが見つかりません' };
  }
  const amount = b.amount;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > MAX_AMOUNT) {
    return { ok: false, error: '金額は1円以上の整数にしてください' };
  }
  // 絵文字などは2つ分の長さなので、コードポイントの単位で切る。国旗や ZWJ の絵文字は途中で切れうるが、100文字を超えるメモは想定していない
  const memo = typeof b.memo === 'string' ? Array.from(b.memo.trim()).slice(0, 100).join('') : '';
  return { ok: true, value: { category, memo, amount } };
}

/** 記録したカテゴリが入っている親の、予算の残り。予算がなければ null */
export function remainingOf(
  data: { categories: Remaining[] },
  cats: Pick<Category, 'id' | 'name' | 'parentId'>[],
  category: string,
): Remaining | null {
  const group = parentName(cats, category) ?? category;
  return data.categories.find((c) => c.name === group) ?? null;
}

async function userIdByKey(req: Request, lookup: (hash: string) => Promise<string | null>): Promise<string | null> {
  const key = bearerKey(req.headers.get('authorization'));
  return key ? lookup(await hashWidgetKey(key)) : null;
}

/** GET /widget/quick。記録用のキーで、記録の候補を読む。メモは個人的な言葉を含むので、予算の残りだけのウィジェットのキーでは読ませない（ADR 0027） */
export async function handleQuick(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'GET') return widgetJson({ error: 'method not allowed' }, 405);
  const repo = new Repo(env.DB);
  const userId = await userIdByKey(req, (h) => repo.userIdByRecordKey(h));
  if (!userId) return widgetJson({ error: 'unauthorized' }, 401);

  const from = todayJST(new Date(Date.now() - QUICK_DAYS * 86_400_000));
  const [cats, rows] = await Promise.all([repo.categories(userId), repo.memoCounts(userId, from)]);
  return widgetJson({ groups: quickMenu(cats, rows) });
}

/**
 * POST /widget/record は支出を1件記録し、DELETE /widget/record?id= は記録して間もないものを取り消す。
 * 使うのは記録用のキーだけで、読み取り用のキーでは記録できない（ADR 0027）
 */
export async function handleRecord(req: Request, env: Env, url: URL): Promise<Response> {
  if (req.method !== 'POST' && req.method !== 'DELETE') return widgetJson({ error: 'method not allowed' }, 405);
  const repo = new Repo(env.DB);
  const userId = await userIdByKey(req, (h) => repo.userIdByRecordKey(h));
  if (!userId) return widgetJson({ error: 'unauthorized' }, 401);

  if (req.method === 'DELETE') {
    const id = parseUndoId(url.searchParams.get('id'));
    if (!id) return widgetJson({ error: 'idを指定してください' }, 400);
    const deleted = await repo.deleteRecentWidgetEntry(userId, id, UNDO_MINUTES);
    return widgetJson({ ok: deleted }, deleted ? 200 : 404);
  }

  const cats = await repo.categories(userId);
  const parsed = parseRecordRequest(await req.json().catch(() => null), cats);
  if (!parsed.ok) return widgetJson({ error: parsed.error }, 400);
  const { category, memo, amount } = parsed.value;
  const id = await repo.addEntry(userId, {
    type: 'expense',
    category,
    amount,
    memo,
    date: todayJST(),
    source: 'widget',
  });
  // 残りが読めなくても記録は残っている。500 を返すと id が渡らず、取り消せない上に、打ち直して二重に記録される
  let remaining: Remaining | null = null;
  try {
    remaining = remainingOf(await loadWidgetData(repo, userId), cats, category);
  } catch (e) {
    console.error('widget record: remaining failed', e);
  }
  return widgetJson({ id, category, memo, amount, remaining });
}
