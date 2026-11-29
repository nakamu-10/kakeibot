import { describe, expect, it } from 'vitest';
import { qrMessage, qrPostback, qrUri, text, withFirstQuickReply } from './line';

const graph = qrUri('グラフ', 'https://liff.line.me/x');
const labels = (m: Record<string, unknown>) =>
  (m.quickReply as { items: { action: { label: string } }[] }).items.map((i) => i.action.label);

describe('withFirstQuickReply', () => {
  it('ボタンのない返信にも付ける', () => {
    const [m] = withFirstQuickReply([text('取り消しました')], graph);
    expect(labels(m)).toEqual(['グラフ']);
  });

  it('今あるボタンの前に置く', () => {
    const [m] = withFirstQuickReply([text('記録しました', [qrMessage('今月'), qrPostback('取り消す', 'a')])], graph);
    expect(labels(m)).toEqual(['グラフ', '今月', '取り消す']);
  });

  it('同じ URL のボタンは、名前が違っても重ねない', () => {
    const [m] = withFirstQuickReply(
      [text('今月', [qrMessage('先月'), qrUri('グラフで見る', 'https://liff.line.me/x')])],
      graph,
    );
    expect(labels(m)).toEqual(['グラフ', '先月']);
  });

  it('最後の吹き出しにだけ付ける', () => {
    const [first, last] = withFirstQuickReply([text('記録しました'), text('予算の8割を超えました')], graph);
    expect(first.quickReply).toBeUndefined();
    expect(labels(last)).toEqual(['グラフ']);
  });

  it('13個を超える分は後ろから落とす', () => {
    const many = Array.from({ length: 13 }, (_, i) => qrMessage(`c${i}`));
    const [m] = withFirstQuickReply([text('どのカテゴリに変更しますか？', many)], graph);
    expect(labels(m)).toHaveLength(13);
    expect(labels(m)[0]).toBe('グラフ');
  });
});
