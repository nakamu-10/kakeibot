import { describe, expect, it } from 'vitest';
import { signedYen } from './util';

describe('signedYen', () => {
  it('プラスには「+」、マイナスには幅のある「−」を付ける', () => {
    expect(signedYen(92797)).toBe('+¥92,797');
    expect(signedYen(-21029)).toBe('−¥21,029');
    expect(signedYen(0)).toBe('¥0');
  });
});
