import { readEnv, type UpstashEnv } from './upstashLedger.ts';

// This test site and pair are deliberately narrow. Neither a URL parameter
// nor an account supplied by the browser can grant preview access.
export const testOrigin = 'https://ledger-45ghsawf.edgeone.dev';
const testHost = 'ledger-45ghsawf.edgeone.dev';
export const testPair = ['test', 'test1'] as const;

export const PREVIEW_JOB_TS_HEADER = 'x-pet-preview-ts';
export const PREVIEW_JOB_SIG_HEADER = 'x-pet-preview-sig';
const PREVIEW_JOB_MAX_SKEW_MS = 2 * 60 * 1000;

export interface PreviewJobPayload {
  a: string;
  b: string;
  day: string;
  expectedNames: [string, string];
}

function firstHeader(value: string | null): string {
  return value?.split(',')[0]?.trim().toLowerCase() ?? '';
}

export function isPreviewSite(request: Request) {
  const url = new URL(request.url);
  if (url.origin === testOrigin) return true;
  // Defense-in-depth for Cloud Functions behind a reverse proxy (e.g. cron/pet-daily.ts).
  const host = firstHeader(request.headers.get('x-forwarded-host')) ||
    firstHeader(request.headers.get('host')) ||
    url.host.toLowerCase();
  return host === testHost;
}

export function canPreviewDaily(request: Request, username: string, partnerName: string) {
  return isPreviewSite(request) && username === testPair[0] && partnerName === testPair[1];
}

function previewSigningSecret(env?: UpstashEnv): string {
  return readEnv(env, 'SESSION_SECRET') || readEnv(env, 'UPSTASH_REDIS_REST_TOKEN');
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function safeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function canonicalPreviewMessage(ts: string, job: PreviewJobPayload): string {
  return `${ts}:${job.a}:${job.b}:${job.day}:${job.expectedNames[0]}:${job.expectedNames[1]}`;
}

export function validatePreviewJobPayload(raw: unknown): PreviewJobPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const a = typeof obj.a === 'string' && /^[\w-]{1,64}$/.test(obj.a) ? obj.a : '';
  const b = typeof obj.b === 'string' && /^[\w-]{1,64}$/.test(obj.b) ? obj.b : '';
  const day = typeof obj.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.day) ? obj.day : '';
  const names = Array.isArray(obj.expectedNames) ? obj.expectedNames : null;
  const n0 = typeof names?.[0] === 'string' ? names[0] : '';
  const n1 = typeof names?.[1] === 'string' ? names[1] : '';
  const validPair = (n0 === testPair[0] && n1 === testPair[1]) || (n0 === testPair[1] && n1 === testPair[0]);
  if (!a || !b || a === b || !day || !validPair) return null;
  return { a, b, day, expectedNames: [n0, n1] };
}

export async function signPreviewJob(
  env: UpstashEnv | undefined,
  job: PreviewJobPayload,
  ts = String(Date.now()),
): Promise<{ ts: string; sig: string } | null> {
  const secret = previewSigningSecret(env);
  if (!secret) return null;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(canonicalPreviewMessage(ts, job)));
  return { ts, sig: bytesToHex(new Uint8Array(digest)) };
}

export async function verifyPreviewJob(
  env: UpstashEnv | undefined,
  headers: Headers,
  job: PreviewJobPayload,
  nowMs = Date.now(),
): Promise<boolean> {
  const ts = headers.get(PREVIEW_JOB_TS_HEADER)?.trim() ?? '';
  const sig = headers.get(PREVIEW_JOB_SIG_HEADER)?.trim() ?? '';
  if (!/^\d{13}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(nowMs - tsNum) > PREVIEW_JOB_MAX_SKEW_MS) return false;
  const expected = await signPreviewJob(env, job, ts);
  return Boolean(expected && safeEqualString(sig, expected.sig));
}
