import { describe, expect, it } from 'vitest';
import { allowedRedirect, canUseRedirect, isAllowedUser, maskUserId } from './access';

const GEMINI_OWNER = 'https://oauth-redirect.googleusercontent.com/r/owner-connector-id';

describe('allowedRedirect', () => {
  it('Claude・Muse の決まった戻り先と、シークレットで足した戻り先だけを通す', () => {
    expect(allowedRedirect('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(allowedRedirect('https://claude.com/api/mcp/auth_callback')).toBe(true);
    expect(allowedRedirect('https://agent.meta.ai/api/hatch/oauth/callback')).toBe(true);
    expect(allowedRedirect(GEMINI_OWNER, ` ${GEMINI_OWNER} ,https://example.com/x`)).toBe(true);
  });
  it('同じドメインでもほかのパス（ほかの人の Gemini など）は通さない', () => {
    expect(allowedRedirect('https://oauth-redirect.googleusercontent.com/r/attacker-connector-id', GEMINI_OWNER)).toBe(
      false,
    );
    expect(allowedRedirect('https://claude.ai/other/callback')).toBe(false);
    expect(allowedRedirect('https://claude.ai/api/mcp/auth_callback?x=1')).toBe(false);
  });
  it('似た名前・http・知らないドメイン・空のシークレットは通さない', () => {
    expect(allowedRedirect('https://evil.example.com/callback', '')).toBe(false);
    expect(allowedRedirect('https://claude.ai.evil.example.com/api/mcp/auth_callback')).toBe(false);
    expect(allowedRedirect('http://claude.ai/api/mcp/auth_callback')).toBe(false);
    expect(allowedRedirect('', ',,')).toBe(false);
  });
});

describe('isAllowedUser', () => {
  it('許可した userId だけ。設定がなければだれも通さない', () => {
    expect(isAllowedUser('Uowner', 'Uowner')).toBe(true);
    expect(isAllowedUser('Uowner', 'Uother')).toBe(false);
    expect(isAllowedUser(undefined, 'Uowner')).toBe(false);
    expect(isAllowedUser('', '')).toBe(false);
  });
  it('カンマで区切って何人か入れられる', () => {
    expect(isAllowedUser('Uowner,Uinvited', 'Uowner')).toBe(true);
    expect(isAllowedUser('Uowner,Uinvited', 'Uinvited')).toBe(true);
    expect(isAllowedUser('Uowner,Uinvited', 'Uother')).toBe(false);
    expect(isAllowedUser('Uowner,Uinvited', 'Uowner,Uinvited')).toBe(false);
    expect(isAllowedUser('Uowner,,', '')).toBe(false);
  });
  it('「、」「，」や改行で区切っても読める', () => {
    for (const ids of ['Uowner、Uinvited', 'Uowner，Uinvited', 'Uowner\nUinvited']) {
      expect(isAllowedUser(ids, 'Uinvited')).toBe(true);
    }
  });
  it('シークレットに付いた空白や改行は無視する', () => {
    expect(isAllowedUser(' Uowner , Uinvited\n', 'Uinvited')).toBe(true);
    expect(isAllowedUser('  ', '')).toBe(false);
  });
});

describe('canUseRedirect', () => {
  it('決まった戻り先はだれでも、足した戻り先は先頭の持ち主だけ', () => {
    expect(canUseRedirect('Uowner,Uinvited', 'Uinvited', 'https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(canUseRedirect('Uowner,Uinvited', 'Uowner', GEMINI_OWNER)).toBe(true);
    expect(canUseRedirect('Uowner,Uinvited', 'Uinvited', GEMINI_OWNER)).toBe(false);
  });
});

describe('maskUserId', () => {
  it('前の3文字と後ろの4文字だけ出す', () => {
    expect(maskUserId('U1234567890abcdef1234567890abcdef')).toBe('U12…cdef');
    expect(maskUserId(' Uabc\n')).toBe('…');
    expect(maskUserId(undefined)).toBe('(なし)');
  });
});
