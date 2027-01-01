// だれが、どの AI アプリから家計簿につなげるか（ADR 0016）。ライブラリを読み込まないので Node のテストから呼べる

/**
 * ログインのあとに戻ってよい先（AI アプリ）。アプリの登録はだれでもできるので、
 * 似た名前の偽アプリに許可を渡しても、トークンが本物の AI アプリにしか届かないようにする。
 * ドメインでなく URL 全体で比べる。Gemini の戻り先は Google アカウントごとにパスが違い、
 * ドメインだけで許すと、ほかの人の Gemini にもトークンが届くため
 */
const FIXED_REDIRECTS = new Set([
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  // Meta の Muse
  'https://agent.meta.ai/api/hatch/oauth/callback',
]);

/**
 * extraRedirects は、シークレット EXTRA_REDIRECT_URIS（カンマ区切り）。
 * 持ち主の Gemini の戻り先のように、個人の ID を含むものを公開リポジトリに書かずに足す
 */
export function allowedRedirect(redirectUri: string, extraRedirects = ''): boolean {
  if (FIXED_REDIRECTS.has(redirectUri)) return true;
  return extraRedirects
    .split(',')
    .map((s) => s.trim())
    .some((s) => s !== '' && s === redirectUri);
}

/** 許可した LINE userId（カンマ区切り）だけを通す。設定がなければだれも通さない（ADR 0028） */
export function isAllowedUser(allowedUserIds: string | undefined, userId: string): boolean {
  return splitUserIds(allowedUserIds).includes(userId);
}

/**
 * EXTRA_REDIRECT_URIS の戻り先は持ち主の分なので、持ち主（許可リストの先頭）だけが使える。
 * ほかの人が使えると、その人の家計簿へのトークンが持ち主の Gemini に届く
 */
export function canUseRedirect(allowedUserIds: string | undefined, userId: string, redirectUri: string): boolean {
  return FIXED_REDIRECTS.has(redirectUri) || userId === splitUserIds(allowedUserIds)[0];
}

/** 日本語入力の「、」や改行で区切っても、全員が締め出されないように */
export function splitUserIds(userIds: string | undefined): string[] {
  return (userIds ?? '').split(/[,、，\s]+/).filter((s) => s !== '');
}

/** ログに出す userId。だれのログインかを見分けられるだけ残し、全部は出さない */
export function maskUserId(userId: string | undefined): string {
  const id = userId?.trim() ?? '';
  if (!id) return '(なし)';
  return id.length <= 8 ? '…' : `${id.slice(0, 3)}…${id.slice(-4)}`;
}
