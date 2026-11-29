import { describe, expect, it } from 'vitest';
import { qrCamera, qrMessage, qrPostback, qrUri, text, withLeadingQuickReplies } from './line';

const leading = [qrUri('グラフ', 'https://liff.line.me/x'), qrCamera()];
const labels = (m: Record<string, unknown>) =>
  (m.quickReply as { items: { action: { label: string } }[] }).items.map((i) => i.action.label);

describe('withLeadingQuickReplies', () => {
  it('ボタンのない返信にも付ける', () => {
    const [m] = withLeadingQuickReplies([text('取り消しました')], leading);
    expect(labels(m)).toEqual(['グラフ', 'レシート撮影']);
  });

  it('今あるボタンの前に置く', () => {
    const [m] = withLeadingQuickReplies(
      [text('記録しました', [qrMessage('今月'), qrPostback('取り消す', 'a')])],
      leading,
    );
    expect(labels(m)).toEqual(['グラフ', 'レシート撮影', '今月', '取り消す']);
  });

  it('同じ動きのボタンは、名前が違っても重ねない', () => {
    const [m] = withLeadingQuickReplies(
      [text('今月', [qrMessage('先月'), qrUri('グラフで見る', 'https://liff.line.me/x'), qrCamera('撮る')])],
      leading,
    );
    expect(labels(m)).toEqual(['グラフ', 'レシート撮影', '先月']);
  });

  it('最後の吹き出しにだけ付ける', () => {
    const [first, last] = withLeadingQuickReplies([text('記録しました'), text('予算の8割を超えました')], leading);
    expect(first.quickReply).toBeUndefined();
    expect(labels(last)).toEqual(['グラフ', 'レシート撮影']);
  });

  it('13個を超える分は後ろから落とす', () => {
    const many = Array.from({ length: 13 }, (_, i) => qrMessage(`c${i}`));
    const [m] = withLeadingQuickReplies([text('どのカテゴリに変更しますか？', many)], leading);
    expect(labels(m)).toHaveLength(13);
    expect(labels(m).slice(0, 3)).toEqual(['グラフ', 'レシート撮影', 'c0']);
  });
});
