import type { Env } from './types';

const API = 'https://api.line.me/v2/bot';
const DATA_API = 'https://api-data.line.me/v2/bot';

/** Webhookの署名検証（x-line-signature） */
export async function verifySignature(secret: string, body: string, signature: string | null): Promise<boolean> {
  if (!signature) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  // 長さ・内容の比較（タイミング差を小さくする）
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

export type LineMessage = Record<string, unknown>;

export async function reply(env: Env, replyToken: string, messages: LineMessage[]): Promise<void> {
  const res = await fetch(`${API}/message/reply`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({ replyToken, messages: messages.slice(0, 5) }),
  });
  if (!res.ok) console.error('reply failed', res.status, await res.text());
}

/** こちらから送る（給料日の通知など）。無料プランは月に送れる通数に上限がある。送れたかを返す */
export async function push(env: Env, to: string, messages: LineMessage[]): Promise<boolean> {
  const res = await fetch(`${API}/message/push`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({ to, messages: messages.slice(0, 5) }),
  });
  if (!res.ok) console.error('push failed', res.status, await res.text());
  return res.ok;
}

/** LIFF のURL。path は '/shift' など */
export function liffUrl(env: Env, path = ''): string {
  return `https://liff.line.me/${env.LIFF_ID}${path}`;
}

/** 「入力中…」のローディング表示（1対1トークのみ有効） */
export async function showLoading(env: Env, userId: string, seconds = 20): Promise<void> {
  await fetch(`${API}/chat/loading/start`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({ chatId: userId, loadingSeconds: seconds }),
  }).catch(() => {});
}

/** ユーザーが送った画像を取得 */
export async function getContent(env: Env, messageId: string): Promise<{ data: ArrayBuffer; mime: string }> {
  const res = await fetch(`${DATA_API}/message/${messageId}/content`, {
    headers: { Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` },
  });
  if (!res.ok) throw new Error(`content fetch failed: ${res.status}`);
  return { data: await res.arrayBuffer(), mime: res.headers.get('content-type') ?? 'image/jpeg' };
}

export function text(t: string, quickReply?: LineMessage[]): LineMessage {
  const m: LineMessage = { type: 'text', text: t };
  if (quickReply && quickReply.length) m.quickReply = { items: quickReply.slice(0, 13) };
  return m;
}

/**
 * 最後の吹き出しのクイックリプライの先頭に leading を並べる。同じ動きのボタンがあれば先頭へ移す。
 * クイックリプライは最後の吹き出しにしか出ず、左から見えるので、いちばんよく使うものを先頭にする
 */
export function withLeadingQuickReplies(messages: LineMessage[], leading: LineMessage[]): LineMessage[] {
  if (!messages.length) return messages;
  const last = messages[messages.length - 1];
  const items = (last.quickReply as { items: LineMessage[] } | undefined)?.items ?? [];
  const keys = new Set(leading.map(actionKey));
  const rest = items.filter((i) => !keys.has(actionKey(i)));
  return [...messages.slice(0, -1), { ...last, quickReply: { items: [...leading, ...rest].slice(0, 13) } }];
}

function actionKey(item: LineMessage): string {
  return JSON.stringify({ ...(item.action as Record<string, unknown>), label: undefined });
}

export function qrMessage(label: string, msg = label): LineMessage {
  return { type: 'action', action: { type: 'message', label: label.slice(0, 20), text: msg } };
}

export function qrPostback(label: string, data: string, displayText?: string): LineMessage {
  const action: Record<string, string> = { type: 'postback', label: label.slice(0, 20), data };
  if (displayText) action.displayText = displayText;
  return { type: 'action', action };
}

/** カメラを直接起動（レシート撮影用） */
export function qrCamera(label = 'レシート撮影'): LineMessage {
  return { type: 'action', action: { type: 'camera', label } };
}

export function qrUri(label: string, uri: string): LineMessage {
  return { type: 'action', action: { type: 'uri', label: label.slice(0, 20), uri } };
}

/** LIFFのIDトークンを検証して userId を返す */
export async function verifyIdToken(env: Pick<Env, 'LOGIN_CHANNEL_ID'>, idToken: string): Promise<string | null> {
  const res = await fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: env.LOGIN_CHANNEL_ID }),
  });
  if (!res.ok) return null;
  const json = await res.json<{ sub?: string }>();
  return json.sub ?? null;
}
