import { readEnv, type UpstashEnv } from './upstashLedger.ts';

// Only Cloud Functions on the primary site touch its native Blob stores.
// Authorize the user/room or administrator before constructing an operation.
export type MediaOperation =
  | { op: 'chat-sign'; key: string; mime: string }
  | { op: 'chat-read'; key: string }
  | { op: 'asset-read' | 'asset-delete'; key: string }
  | { op: 'asset-save'; key: string; base64: string };

const endpoint = '/api/internal/media';
const encoder = new TextEncoder();
const payload = (ts: string, body: string) => encoder.encode('ledger-media-v1\n' + ts + '\n' + body);

function bridgeKey(env?: UpstashEnv) {
  const secret = readEnv(env, 'MEDIA_BRIDGE_SECRET');
  if (!/^[a-f\d]{64}$/i.test(secret)) throw Error('Missing media bridge secret');
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export function mediaBridge(env?: UpstashEnv) {
  const origin = readEnv(env, 'MEDIA_PRIMARY_ORIGIN');
  if (!origin) return null;
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/') {
    throw Error('Invalid media primary origin');
  }
  return async (operation: MediaOperation) => {
    const ts = String(Date.now());
    const body = JSON.stringify(operation);
    const sig = await crypto.subtle.sign('HMAC', await bridgeKey(env), payload(ts, body));
    const response = await fetch(url.origin + endpoint, {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
      headers: {
        'content-type': 'application/json',
        'x-media-time': ts, 'x-media-signature': btoa(String.fromCharCode(...new Uint8Array(sig))),
      },
      body,
    });
    // A deployment error or SPA rewrite must never count as a successful write or a missing object.
    if (response.headers.get('x-ledger-media') !== '1' || (!response.ok && response.status !== 404)) {
      throw Error('Media bridge unavailable');
    }
    return response;
  };
}

export async function verifyMediaOperation(request: Request, env?: UpstashEnv): Promise<MediaOperation | null> {
  if (readEnv(env, 'MEDIA_PRIMARY_ORIGIN') || !readEnv(env, 'MEDIA_BRIDGE_SECRET')) return null;
  const ts = request.headers.get('x-media-time') ?? '';
  const sig = request.headers.get('x-media-signature') ?? '';
  if (!/^\d{13}$/.test(ts) || Math.abs(Date.now() - Number(ts)) > 60_000 || !/^[A-Za-z0-9+/]{43}=$/.test(sig)) return null;
  const body = await request.text();
  if (body.length > 820_000) return null;
  const signature = Uint8Array.from(atob(sig), c => c.charCodeAt(0));
  if (!await crypto.subtle.verify('HMAC', await bridgeKey(env), signature, payload(ts, body))) return null;
  return JSON.parse(body);
}
