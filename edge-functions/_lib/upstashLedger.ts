import { publicProfile, type PublicProfile } from '../../src/types/profile.ts';
import { backfillMonths, expenseMutation, expenseRead, indexKeys, requestedMonths, unpackMonths } from './ledgerMonths.ts';
import type { LedgerWindow } from '../../src/types/ledgerWindow.ts';
import { ledgerSenderId } from './petChatIntent.ts';
import { runInBackground } from './supabaseRealtime.ts';
import { RENEW_BELOW_SECONDS, SESSION_TTL_SECONDS } from './sessionPolicy.ts';
import {
  DEFAULT_COIN_LEDGER_PAGE_SIZE,
  petSenderId,
  MAX_COIN_LEDGER_PAGE_SIZE,
  sanitizePetCoinLedgerEntry,
  sanitizeSharedPetState,
  type PetCoinLedgerEntry,
} from './petConfig.ts';

export interface UpstashEnv {
  GEMINI_API_KEY?: string;
  PET_GEMINI_API_KEY?: string;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  SESSION_SECRET?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  MEDIA_PRIMARY_ORIGIN?: string;
  MEDIA_BRIDGE_SECRET?: string;
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
}

export interface EdgeRequestContext {
  mediaStore?: import('./chatMedia.ts').MediaStore;
  petBlob?: import('./petAssets.ts').PetAssetBlob;
  request: Request;
  env?: UpstashEnv;
  params?: Record<string, string>;
  waitUntil?: (promise: Promise<unknown>) => void;
}

export interface StoredUserRecord {
  id: string;
  username: string;
  nickname?: string;
  normalizedUsername: string;
  passwordHash: string;
  // Absent on accounts and sessions created before their first password change.
  sessionVersion?: string;
  avatar?: string;
  partnerId?: string;
  disabled?: boolean;
  dailyDigestEnabled?: boolean;
  createdAt: string;
}

export type ExpenseCurrency = 'CNY' | 'AUD';

export interface CloudExpenseRecord {
  id: string;
  date: string;
  title: string;
  amount: number;
  currency?: ExpenseCurrency;
  userId: string;
  ownerName: string;
  isMine: boolean;
  createdAt?: string;
}

export type PublicPartnerInfo = PublicProfile;

export interface ChatShareItemPreview {
  title: string;
  amount: number;
  currency: ExpenseCurrency;
}

export interface ChatSharePayload {
  kind: 'expense' | 'day_total';
  date: string;
  ownerId: string;
  ownerName: string;
  title: string;
  amount: number;
  currency: ExpenseCurrency;
  cnyAmount?: number;
  itemCount?: number;
  previewItems?: ChatShareItemPreview[];
}

export interface PetChatMetadata {
  quote?: import('../../src/types/expense.ts').ChatQuote;
  position?: number;
  directedToPartner?: boolean;
  media?: import('../../src/types/chatMedia.ts').ChatMedia;
  petBatch?: import('./petChatIntent.ts').PetBatch;
  petUntil?: number;
  petPending?: boolean;
  replyTo?: string;
}

export interface ChatMessageRecord extends PetChatMetadata {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string | null;
  isMine: boolean;
  text?: string;
  share?: ChatSharePayload | null;
  createdAt: string;
}

const SESSION_COOKIE_NAME = 'daxi_session';
const PAIR_TTL_SECONDS = 60 * 15; // 15 minutes
const USERNAME_RE = /^[a-zA-Z0-9_\-\u4e00-\u9fa5]{2,32}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAIR_CODE_RE = /^[A-Z0-9]{6}$/;
const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function readEnv(contextEnv: UpstashEnv | undefined, key: keyof UpstashEnv): string {
  const fromContext = contextEnv?.[key];
  if (typeof fromContext === 'string' && fromContext.trim()) {
    return fromContext.trim();
  }
  const fromGlobal = (globalThis as Record<string, unknown>)[key];
  if (typeof fromGlobal === 'string' && fromGlobal.trim()) {
    return fromGlobal.trim();
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromProc = proc?.env?.[key];
  return typeof fromProc === 'string' ? fromProc.trim() : '';
}

export interface UpstashConfig {
  url: string;
  token: string;
}

export function getUpstashConfig(contextEnv?: UpstashEnv): UpstashConfig | null {
  const url = readEnv(contextEnv, 'UPSTASH_REDIS_REST_URL').replace(/\/+$/, '');
  const token = readEnv(contextEnv, 'UPSTASH_REDIS_REST_TOKEN');
  if (!url || !token) return null;
  return { url, token };
}

export function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const raw = await request.text();
  if (!raw) return null;
  return JSON.parse(raw);
}

export function verifyMutationOrigin(request: Request): boolean {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  // Require either same-origin Origin header or custom AJAX header on cookie-authenticated mutations
  const customHeader = request.headers.get('x-requested-with');
  if (customHeader === 'fetch') {
    return true;
  }

  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (origin && host) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return Boolean(request.headers.get('authorization')?.startsWith('Bearer '));
}

export async function redisCmd<T = unknown>(
  cfg: UpstashConfig,
  ...args: Array<string | number>
): Promise<T> {
  const resp = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Upstash Redis 请求失败 (${resp.status}): ${errText || resp.statusText}`);
  }

  const data = (await resp.json()) as { result?: T; error?: string };
  if (data.error) {
    throw new Error(`Upstash Redis 错误: ${data.error}`);
  }
  if (!('result' in data)) throw new Error('Upstash 返回格式异常');
  return data.result as T;
}

export async function redisPipeline(
  cfg: UpstashConfig,
  commands: Array<Array<string | number>>,
): Promise<Array<{ result?: unknown; error?: string }>> {
  if (commands.length === 0) return [];
  const resp = await fetch(`${cfg.url}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Upstash Pipeline 请求失败 (${resp.status}): ${errText || resp.statusText}`);
  }

  return (await resp.json()) as Array<{ result?: unknown; error?: string }>;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

export async function hashPasswordPbkdf2(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return `pbkdf2:${bytesToHex(salt)}:${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPasswordPbkdf2(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const salt = hexToBytes(parts[1]);
  const expected = hexToBytes(parts[2]);
  if (!salt || !expected) return false;

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt.buffer as ArrayBuffer, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return constantTimeEqual(new Uint8Array(bits), expected);
}

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function validateCredentials(
  usernameRaw: unknown,
  passwordRaw: unknown,
): { ok: true; username: string; password: string } | { ok: false; error: string } {
  if (typeof usernameRaw !== 'string' || typeof passwordRaw !== 'string') {
    return { ok: false, error: '账号和密码格式无效' };
  }
  const username = usernameRaw.trim();
  if (!USERNAME_RE.test(username)) {
    return { ok: false, error: '账号需为 2-32 位字母、数字、下划线、短横线或中文' };
  }
  if (passwordRaw.length < 6 || passwordRaw.length > 128) {
    return { ok: false, error: '密码长度需在 6 到 128 位之间' };
  }
  return { ok: true, username, password: passwordRaw };
}

export function userKeyById(userId: string): string {
  return `ledger:user:id:${userId}`;
}

export function userIdKeyByName(normalizedUsername: string): string {
  return `ledger:user:name:${normalizedUsername}`;
}

export function sessionKey(tokenHash: string): string {
  return `ledger:session:${tokenHash}`;
}

function pairCodeKey(code: string): string {
  return `ledger:pair:${code}`;
}

export function expensesHashKey(userId: string): string {
  return `ledger:expenses:${userId}`;
}

export async function getUserById(
  cfg: UpstashConfig,
  userId: string,
): Promise<StoredUserRecord | null> {
  const raw = await redisCmd<string | null>(cfg, 'GET', userKeyById(userId));
  if (raw === null) return null;
  const user = JSON.parse(raw) as StoredUserRecord;
  if (!user || user.id !== userId) throw new Error('账号记录格式异常');
  return user;
}

export async function getUserByUsername(
  cfg: UpstashConfig,
  username: string,
): Promise<StoredUserRecord | null> {
  const norm = normalizeUsername(username);
  const userId = await redisCmd<string | null>(cfg, 'GET', userIdKeyByName(norm));
  if (!userId) return null;
  const user = await getUserById(cfg, userId);
  return user && normalizeUsername(user.username) === norm ? user : null;
}

export async function registerUpstashUser(
  cfg: UpstashConfig,
  username: string,
  password: string,
): Promise<{ ok: true; user: StoredUserRecord } | { ok: false; error: string }> {
  const norm = normalizeUsername(username);
  const userId = crypto.randomUUID();
  const claimed = await redisCmd<string | null>(
    cfg,
    'SET',
    userIdKeyByName(norm),
    userId,
    'NX',
  );
  if (claimed !== 'OK') {
    return { ok: false, error: '该账号已存在，请直接登录' };
  }

  const passwordHash = await hashPasswordPbkdf2(password);
  const record: StoredUserRecord = {
    id: userId,
    username: username.trim(),
    normalizedUsername: norm,
    passwordHash,
    createdAt: new Date().toISOString(),
  };

  await redisCmd(cfg, 'SET', userKeyById(userId), JSON.stringify(record));
  return { ok: true, user: record };
}

const AVATAR_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_AVATAR_DATA_URL_LENGTH = 220_000;

export function validateAvatarDataUrl(
  raw: unknown,
): { ok: true; avatar: string | null } | { ok: false; error: string } {
  if (raw === null || raw === '') {
    return { ok: true, avatar: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: '头像格式无效' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, avatar: null };
  }
  if (trimmed.length > MAX_AVATAR_DATA_URL_LENGTH) {
    return { ok: false, error: '头像文件过大，请压缩后上传' };
  }
  if (!AVATAR_DATA_URL_RE.test(trimmed)) {
    return { ok: false, error: '仅支持 PNG、JPG 或 WebP 格式头像' };
  }
  return { ok: true, avatar: trimmed };
}

// Patch only the fields owned by this operation. An in-flight avatar, admin
// or pairing request must never restore an old username after a rename.
export function userPatchCommand(id: string, changes: {
  avatar?: string | null;
  partnerId?: string | null;
  passwordHash?: string;
  disabled?: boolean;
  dailyDigestEnabled?: boolean;
}): (string | number)[] {
  return ['EVAL', `
    local raw = redis.call('GET', KEYS[1])
    if not raw then return redis.error_reply('Account missing') end
    local u = cjson.decode(raw)
    for k,v in pairs(cjson.decode(ARGV[1])) do
      if v == cjson.null then u[k] = nil else u[k] = v end
    end
    local result = cjson.encode(u)
    redis.call('SET', KEYS[1], result)
    if ARGV[2] == '1' then return result end
    return 1
  `, 1, userKeyById(id), JSON.stringify(changes), 'avatar' in changes ? 1 : 0];
}

export async function updateUpstashUserAvatar(
  cfg: UpstashConfig,
  user: StoredUserRecord,
  avatar: string | null,
): Promise<StoredUserRecord> {
  return JSON.parse(await redisCmd<string>(cfg, ...userPatchCommand(user.id, { avatar })));
}

export async function newUpstashSessionToken() {
  const rawBytes = new Uint8Array(32);
  crypto.getRandomValues(rawBytes);
  const token = bytesToBase64Url(rawBytes);
  return { token, tokenHash: await sha256Hex(token) };
}

export async function createUpstashSession(
  cfg: UpstashConfig,
  user: StoredUserRecord,
): Promise<string> {
  const { token, tokenHash } = await newUpstashSessionToken();
  await redisCmd(
    cfg,
    'SET',
    sessionKey(tokenHash),
    JSON.stringify({ userId: user.id, username: user.username, sessionVersion: user.sessionVersion }),
    'EX',
    SESSION_TTL_SECONDS,
  );
  return token;
}

function extractCookieToken(request: Request): string | null {
  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const val = part.slice(idx + 1).trim();
      try { return val ? decodeURIComponent(val) : null; } catch { return null; }
    }
  }
  return null;
}

export function extractAuthToken(request: Request): string | null {
  const authHeader = request.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  return extractCookieToken(request);
}

export function buildSetSessionCookie(
  request: Request,
  token: string,
  clear = false,
  userId?: string,
): string {
  const forwardedProto = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  const originHeader = request.headers.get('origin') ?? '';
  const isHttps =
    forwardedProto === 'https' ||
    request.url.startsWith('https://') ||
    originHeader.startsWith('https://');
  const maxAge = clear ? 0 : SESSION_TTL_SECONDS;
  const value = clear ? '' : encodeURIComponent(userId ? userId + '.' + token : token);
  const parts = [
    `${SESSION_COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

// The prefix is a lookup hint only. The random secret is still hashed and
// the authoritative session must match the hinted user before using any data.
export async function sessionLookup(request: Request) {
  const supplied = extractAuthToken(request);
  if (!supplied) return null;
  const [, hint, token] = /^(?:([\w-]{1,64})\.)?([\w-]{43})$/.exec(supplied) ?? [];
  if (!token) return null;
  return { token, hint, tokenHash: await sha256Hex(token) };
}

async function checkedBatch(cfg: UpstashConfig, commands: Array<Array<string | number>>) {
  const replies = await redisPipeline(cfg, commands);
  if (!Array.isArray(replies) || replies.length !== commands.length ||
      replies.some(r => !r || r.error || !('result' in r))) {
    throw new Error('云端批量读取失败');
  }
  return replies.map(r => r.result);
}

export async function authenticateUpstashRequest(
  cfg: UpstashConfig, request: Request, checkExpiry = false,
) {
  const lookup = await sessionLookup(request);
  if (!lookup) return null;
  const { token, hint, tokenHash } = lookup;
  const key = sessionKey(tokenHash);
  const commands: Array<Array<string | number>> = [['GET', key]];
  if (hint) commands.push(['GET', userKeyById(hint)]);
  if (checkExpiry) commands.push(['TTL', key]);
  const replies = await checkedBatch(cfg, commands);
  if (replies[0] === null) return null;
  const { userId, sessionVersion } = JSON.parse(String(replies[0]));
  if (!userId) throw new Error('登录记录格式异常');
  const expectedUser = request.headers.get('x-ledger-user');
  if ((hint && hint !== userId) || (expectedUser && expectedUser !== userId)) return null;
  // Existing 30-day cookies have no prefix. Upgrade in place on the next bootstrap.
  const user: StoredUserRecord | null = hint
    ? JSON.parse(String(replies[1]))
    : await getUserById(cfg, userId);
  if (user === null || user.disabled === true || user.sessionVersion !== sessionVersion) return null;
  if (user.id !== userId) throw new Error('账号记录格式异常');
  const renew = checkExpiry && (!hint || Number(replies.at(-1)) <= RENEW_BELOW_SECONDS);
  return { user, tokenHash, token, renew };
}

export async function logoutUpstashDevice(cfg: UpstashConfig, request: Request) {
  const lookup = await sessionLookup(request);
  const expected = request.headers.get('x-ledger-user');
  if (expected && lookup?.hint && expected !== lookup.hint) throw new Error('登录账号已切换');
  if (lookup) await revokeUpstashSession(cfg, lookup.tokenHash);
}

export async function revokeUpstashSession(
  cfg: UpstashConfig,
  tokenHash: string,
): Promise<void> {
  await redisCmd(cfg, 'DEL', sessionKey(tokenHash));
}

export async function getPartnerInfo(
  cfg: UpstashConfig,
  user: StoredUserRecord,
): Promise<PublicPartnerInfo | null> {
  if (!user.partnerId) return null;
  const partner = await getUserById(cfg, user.partnerId);
  if (!partner || partner.partnerId !== user.id) return null;
  return publicProfile(partner);
}

export async function generatePairCodeForUser(
  cfg: UpstashConfig,
  user: StoredUserRecord,
): Promise<{ code: string; expiresInSeconds: number }> {
  const bytes = new Uint8Array(6);
  for (let attempt = 0; attempt < 5; attempt++) {
    crypto.getRandomValues(bytes);
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
    }
    const created = await redisCmd<string | null>(
      cfg,
      'SET',
      pairCodeKey(code),
      JSON.stringify({ userId: user.id, username: user.username }),
      'EX',
      PAIR_TTL_SECONDS,
      'NX',
    );
    if (created === 'OK') {
      return { code, expiresInSeconds: PAIR_TTL_SECONDS };
    }
  }
  throw new Error('生成配对码失败，请稍后重试');
}

export async function joinPairCodeForUser(
  cfg: UpstashConfig,
  currentUser: StoredUserRecord,
  rawCode: unknown,
): Promise<{ ok: true; partner: PublicPartnerInfo } | { ok: false; status: number; error: string }> {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!PAIR_CODE_RE.test(code)) {
    return { ok: false, status: 400, error: '请输入 6 位有效配对码' };
  }

  const rawPair = await redisCmd<string | null>(cfg, 'GET', pairCodeKey(code));
  if (!rawPair) {
    return { ok: false, status: 404, error: '配对码不存在或已过期' };
  }

  let pairData: { userId?: string };
  try {
    pairData = JSON.parse(rawPair) as { userId?: string };
  } catch {
    return { ok: false, status: 404, error: '配对码无效' };
  }

  if (!pairData.userId || pairData.userId === currentUser.id) {
    return { ok: false, status: 400, error: '不能与自己生成或使用的账号配对' };
  }

  const creator = await getUserById(cfg, pairData.userId);
  if (!creator) {
    return { ok: false, status: 404, error: '发起配对的账号不存在' };
  }

  if (currentUser.partnerId && currentUser.partnerId !== creator.id) {
    return { ok: false, status: 409, error: '你已绑定其他共享账号，请先解除绑定' };
  }
  if (creator.partnerId && creator.partnerId !== currentUser.id) {
    return { ok: false, status: 409, error: '对方已绑定其他共享账号' };
  }

  await checkedBatch(cfg, [
    userPatchCommand(currentUser.id, { partnerId: creator.id }),
    userPatchCommand(creator.id, { partnerId: currentUser.id }),
    ['DEL', pairCodeKey(code)],
  ]);

  return {
    ok: true,
    partner: publicProfile(creator),
  };
}

export async function unpairUser(
  cfg: UpstashConfig,
  currentUser: StoredUserRecord,
): Promise<void> {
  const commands: Array<Array<string | number>> = [];
  const oldPartnerId = currentUser.partnerId;
  commands.push(userPatchCommand(currentUser.id, { partnerId: null }));

  if (oldPartnerId) {
    const room = chatRoomKey(currentUser.id, oldPartnerId);
    commands.push(['DEL', room + ':active', room + ':pending', room + ':push', ...petQueueKeys(room)]);
    const partner = await getUserById(cfg, oldPartnerId);
    if (partner && partner.partnerId === currentUser.id) {
      commands.push(userPatchCommand(partner.id, { partnerId: null }));
    }
  }

  await checkedBatch(cfg, commands);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function normalizeCurrency(raw: unknown): ExpenseCurrency {
  return raw === 'AUD' ? 'AUD' : 'CNY';
}

export function validateExpensePayload(
  body: unknown,
):
  | { ok: true; date: string; title: string; amount: number; currency: ExpenseCurrency }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: '请求体格式无效' };
  }
  const obj = body as Record<string, unknown>;
  const date = typeof obj.date === 'string' ? obj.date.trim() : '';
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  const amountRaw = typeof obj.amount === 'number' ? obj.amount : Number(obj.amount);

  if (!DATE_RE.test(date)) {
    return { ok: false, error: '日期格式无效' };
  }
  if (title.length < 1 || title.length > 60) {
    return { ok: false, error: '名称长度需在 1 到 60 字之间' };
  }
  if (!Number.isFinite(amountRaw) || amountRaw < 0 || amountRaw > 100_000_000) {
    return { ok: false, error: '金额无效' };
  }

  return {
    ok: true,
    date,
    title,
    amount: round2(amountRaw),
    currency: normalizeCurrency(obj.currency),
  };
}

interface StoredExpenseHashItem {
  id: string;
  date: string;
  title: string;
  amount: number;
  currency?: ExpenseCurrency;
  createdAt: string;
}

export function parseHashListResult(
  rawFlat: unknown,
  user: PublicProfile,
  isMine: boolean,
): CloudExpenseRecord[] {
  const out: CloudExpenseRecord[] = [];
  if (Array.isArray(rawFlat)) {
    for (let i = 0; i + 1 < rawFlat.length; i += 2) {
      const valueStr = rawFlat[i + 1];
      if (typeof valueStr !== 'string') continue;
      try {
        const parsed = JSON.parse(valueStr) as StoredExpenseHashItem;
        if (parsed && typeof parsed.id === 'string' && typeof parsed.date === 'string') {
          out.push({
            id: parsed.id,
            date: parsed.date,
            title: parsed.title,
            amount: Number(parsed.amount) || 0,
            currency: normalizeCurrency(parsed.currency),
            userId: user.id,
            ownerName: user.nickname || user.username,
            isMine,
            createdAt: parsed.createdAt,
          });
        }
      } catch {
        // Ignore malformed entry
      }
    }
  } else if (rawFlat && typeof rawFlat === 'object') {
    for (const valueStr of Object.values(rawFlat as Record<string, unknown>)) {
      if (typeof valueStr !== 'string') continue;
      try {
        const parsed = JSON.parse(valueStr) as StoredExpenseHashItem;
        if (parsed && typeof parsed.id === 'string' && typeof parsed.date === 'string') {
          out.push({
            id: parsed.id,
            date: parsed.date,
            title: parsed.title,
            amount: Number(parsed.amount) || 0,
            currency: normalizeCurrency(parsed.currency),
            userId: user.id,
            ownerName: user.nickname || user.username,
            isMine,
            createdAt: parsed.createdAt,
          });
        }
      } catch {
        // Ignore malformed entry
      }
    }
  }
  return out;
}

export async function listExpensesWithPartner(
  cfg: UpstashConfig,
  user: StoredUserRecord,
  context?: EdgeRequestContext,
  bootstrap?: { renewKey?: string },
) {
  const window = context && requestedMonths(context.request, user.id + ':' + (user.partnerId ?? ''));
  const read = (uid: string) => expenseRead(expensesHashKey(uid), uid, window);
  const commands: Array<Array<string | number>> = [read(user.id)];
  if (user.partnerId) {
    commands.push(['GET', userKeyById(user.partnerId)], read(user.partnerId));
    if (bootstrap) commands.push(['GET', petRoomKey(user.id, user.partnerId)]);
  }
  // EXPIRE cannot recreate a session revoked by a concurrent logout.
  if (bootstrap?.renewKey) commands.push(['EXPIRE', bootstrap.renewKey, SESSION_TTL_SECONDS]);
  const replies = await checkedBatch(cfg, commands);
  const other: StoredUserRecord | null = user.partnerId && replies[1] ? JSON.parse(String(replies[1])) : null;
  const partner = other && other.id === user.partnerId && other.partnerId === user.id
    ? publicProfile(other) : null;
  const page: LedgerWindow | undefined = window && { months: window.months, owners: {} };
  const unpack = (raw: unknown, owner: PublicProfile, mine: boolean) => {
    const { rows, calendar } = unpackMonths(raw, window, values => parseHashListResult(values, owner, mine), () => {
      runInBackground(context, async () => {
        const base = expensesHashKey(owner.id);
        const nonce = crypto.randomUUID();
        for (let batch = 0; batch < 16; batch++) {
          if (!await redisCmd(cfg, 'EVAL', backfillMonths, 4, base, ...indexKeys(base), nonce)) break;
        }
      });
    });
    if (page && calendar) page.owners[owner.id] = calendar;
    return rows;
  };
  const mine = unpack(replies[0], user, true);
  const theirs = partner ? unpack(replies[2], partner, false) : [];
  const expenses = [...mine, ...theirs].sort((a, b) =>
    a.date.localeCompare(b.date) || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
  const data = { expenses, partner, page };
  if (!bootstrap) return data;
  const pet = partner && replies[3] ? petSnapshot(String(replies[3])).pet : null;
  return { ...data, pet, renewed: !!bootstrap.renewKey && replies.at(-1) === 1 };
}

// Keep this separate from the user JSON. Neither avatar nor pairing updates
// can overwrite the timestamp, and out-of-order background jobs only advance it.
export function recordVerifiedVisit(context: EdgeRequestContext, cfg: UpstashConfig, userId: string) {
  const at = new Date().toISOString();
  runInBackground(context, async () => {
    await redisCmd(cfg, 'EVAL', `
      local prev = redis.call('GET', KEYS[1])
      if not prev or prev < ARGV[1] then redis.call('SET', KEYS[1], ARGV[1]) end
      return 1
    `, 1, 'ledger:user:lastVerifiedAt:' + userId, at);
  });
}

export async function bootstrapUpstash(cfg: UpstashConfig, context: EdgeRequestContext) {
  const { request } = context;
  const auth = await authenticateUpstashRequest(cfg, request, true);
  if (!auth) return jsonResponse({ error: '请先登录' }, 401);
  const { user, token, tokenHash, renew } = auth;
  const result = await listExpensesWithPartner(cfg, user, context, {
    renewKey: renew ? sessionKey(tokenHash) : undefined,
  });
  if (renew && !('renewed' in result && result.renewed)) {
    return jsonResponse({ error: '登录状态已过期' }, 401);
  }
  const headers: Record<string, string> = {
    'X-Ledger-User': user.id, 'X-Ledger-Partner': result.partner?.id ?? '',
  };
  if (renew) headers['Set-Cookie'] = buildSetSessionCookie(request, token, false, user.id);
  if (request.headers.get('x-ledger-sync') !== 'background') {
    recordVerifiedVisit(context, cfg, user.id);
  }
  return jsonResponse({
    user: publicProfile(user),
    partner: result.partner, expenses: result.expenses, page: result.page, pet: 'pet' in result ? result.pet : null,
  }, 200, headers);
}

export async function createUpstashExpense(
  cfg: UpstashConfig,
  user: StoredUserRecord,
  payload: { date: string; title: string; amount: number; currency?: ExpenseCurrency },
): Promise<CloudExpenseRecord> {
  const id = `exp-${crypto.randomUUID()}`;
  const createdAt = new Date().toISOString();
  const stored: StoredExpenseHashItem = {
    id,
    date: payload.date,
    title: payload.title,
    amount: round2(payload.amount),
    currency: normalizeCurrency(payload.currency),
    createdAt,
  };

  await redisCmd(cfg, ...expenseMutation(expensesHashKey(user.id), [id, JSON.stringify(stored)]));

  return {
    ...stored,
    userId: user.id,
    ownerName: user.nickname || user.username,
    isMine: true,
  };
}

export async function syncUpstashLocalExpenses(
  cfg: UpstashConfig,
  user: StoredUserRecord,
  rawItems: unknown,
): Promise<{ syncedCount: number }> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { syncedCount: 0 };
  }
  if (rawItems.length > 1000) {
    throw new Error('单次最多同步 1000 条本地账单');
  }

  const fields: Array<string> = [];
  let syncedCount = 0;
  const now = Date.now();

  for (let i = 0; i < rawItems.length; i++) {
    const raw = rawItems[i];
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const date = typeof obj.date === 'string' ? obj.date.trim() : '';
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const amountRaw = typeof obj.amount === 'number' ? obj.amount : Number(obj.amount);

    if (!DATE_RE.test(date) || !title || title.length > 60) continue;
    if (!Number.isFinite(amountRaw) || amountRaw < 0 || amountRaw > 100_000_000) continue;

    const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
    const id =
      rawId && rawId.length <= 64 && /^[a-zA-Z0-9_-]+$/.test(rawId)
        ? rawId
        : `sync-${now}-${i}-${crypto.randomUUID().slice(0, 8)}`;

    const item: StoredExpenseHashItem = {
      id,
      date,
      title,
      amount: round2(amountRaw),
      currency: normalizeCurrency(obj.currency),
      createdAt: new Date(now + i).toISOString(),
    };
    fields.push(id, JSON.stringify(item));
    syncedCount++;
  }

  if (fields.length > 0) {
    await redisCmd(cfg, ...expenseMutation(expensesHashKey(user.id), fields));
  }
  return { syncedCount };
}

export async function updateUpstashExpense(
  cfg: UpstashConfig,
  user: StoredUserRecord,
  expenseId: string,
  patch: { date?: string; title?: string; amount?: number; currency?: ExpenseCurrency },
): Promise<CloudExpenseRecord | null> {
  const existingRaw = await redisCmd<string | null>(
    cfg,
    'HGET',
    expensesHashKey(user.id),
    expenseId,
  );
  if (!existingRaw) return null;

  const existing = JSON.parse(existingRaw) as StoredExpenseHashItem;
  const updated: StoredExpenseHashItem = {
    ...existing,
    date: patch.date ?? existing.date,
    title: patch.title !== undefined ? patch.title : existing.title,
    amount: patch.amount !== undefined ? round2(patch.amount) : existing.amount,
    currency:
      patch.currency !== undefined
        ? normalizeCurrency(patch.currency)
        : normalizeCurrency(existing.currency),
  };

  await redisCmd(cfg, ...expenseMutation(expensesHashKey(user.id), [expenseId, JSON.stringify(updated)]));

  return {
    ...updated,
    userId: user.id,
    ownerName: user.nickname || user.username,
    isMine: true,
  };
}

export async function deleteUpstashExpense(
  cfg: UpstashConfig,
  user: StoredUserRecord,
  expenseId: string,
): Promise<CloudExpenseRecord | null> {
  const existingRaw = await redisCmd<string | null>(
    cfg,
    'HGET',
    expensesHashKey(user.id),
    expenseId,
  );
  if (!existingRaw) return null;

  await redisCmd(cfg, ...expenseMutation(expensesHashKey(user.id), [], expenseId));
  const existing = JSON.parse(existingRaw) as StoredExpenseHashItem;

  return {
    ...existing,
    userId: user.id,
    ownerName: user.nickname || user.username,
    isMine: true,
  };
}

// Fast paths validate the session inside Redis instead of making a separate
// authentication request. Keep the version check in sync with the one above.
export const checkSessionLua = `
  local function validSession(raw, user)
    if not raw or not user or user.disabled then return false end
    local s = cjson.decode(raw)
    if s.userId ~= user.id or s.sessionVersion ~= user.sessionVersion then return false end
    return s
  end
`;

// IDs supplied by a tab only name Redis keys. Check the current session and
// both sides of the relationship before reading a room AND before committing.
// Never send password hashes or base64 avatars across the pet hot path.
export const authorizePair = checkSessionLua + `
  local session = redis.call('GET', KEYS[1])
  local me = redis.call('GET', KEYS[2])
  me = me and cjson.decode(me)
  if not validSession(session, me) or me.id ~= ARGV[1] then return {'unauthorized'} end
  if me.partnerId ~= ARGV[2] then return {'unpaired'} end
  local partner = redis.call('GET', KEYS[3])
  if not partner then return {'unpaired'} end
  partner = cjson.decode(partner)
  if partner.id ~= ARGV[2] or partner.partnerId ~= me.id then return {'unpaired'} end
`;

export const authorizeRoom = authorizePair + `
  -- Pet operations use display names. IDs still identify the two owners.
  me.username = me.nickname or me.username
  partner.username = partner.nickname or partner.username
  local room = redis.call('GET', KEYS[4]) or ''
`;

export function chatRoomKey(userIdA: string, userIdB: string): string {
  const [a, b] = [userIdA, userIdB].sort();
  return `ledger:chat:${a}:${b}`;
}

export function petQueueKeys(room: string) {
  return [room + ':pet-queue', room + ':pet-turns', room + ':pet-failed'] as const;
}

export function chatReadKey(userId: string, partnerId: string): string {
  return `ledger:chat:read:${userId}:${partnerId}`;
}

function parseReadAtValue(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  }
  if (typeof raw === 'string') {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  }
  return 0;
}

interface StoredChatMessage extends PetChatMetadata {
  id: string;
  senderName?: string;
  senderId: string;
  text?: string;
  share?: ChatSharePayload | null;
  createdAt: string;
}

export function validateChatMessagePayload(
  body: unknown,
  allowedOwnerIds?: Set<string>,
  hasMedia = false,
):
  | { ok: true; text?: string; share?: ChatSharePayload | null }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: '消息格式无效' };
  }
  const obj = body as Record<string, unknown>;

  let text: string | undefined;
  if (obj.text !== undefined && obj.text !== null) {
    if (typeof obj.text !== 'string') {
      return { ok: false, error: '消息文本格式无效' };
    }
    const trimmed = obj.text.trim();
    if (trimmed.length > 500) {
      return { ok: false, error: '消息内容不能超过 500 字' };
    }
    if (trimmed) {
      text = trimmed;
    }
  }

  let share: ChatSharePayload | null = null;
  if (obj.share !== undefined && obj.share !== null) {
    if (typeof obj.share !== 'object') {
      return { ok: false, error: '分享内容格式无效' };
    }
    const s = obj.share as Record<string, unknown>;
    const kind = s.kind === 'expense' || s.kind === 'day_total' ? s.kind : null;
    const date = typeof s.date === 'string' ? s.date.trim() : '';
    const ownerId = typeof s.ownerId === 'string' ? s.ownerId.trim() : '';
    const ownerName = typeof s.ownerName === 'string' ? s.ownerName.trim() : '';
    const title = typeof s.title === 'string' ? s.title.trim() : '';
    const amountRaw = typeof s.amount === 'number' ? s.amount : Number(s.amount);

    if (!kind || !DATE_RE.test(date)) {
      return { ok: false, error: '分享内容日期或类型无效' };
    }
    if (!ownerId || ownerId.length > 64) {
      return { ok: false, error: '分享账单归属无效' };
    }
    if (
      allowedOwnerIds &&
      !allowedOwnerIds.has(ownerId) &&
      !(kind === 'day_total' && ownerId === 'both')
    ) {
      return { ok: false, error: '只能分享自己或绑定伙伴的消费记录' };
    }
    if (!ownerName || ownerName.length > 32) {
      return { ok: false, error: '分享归属人名称无效' };
    }
    if (!title || title.length > 60) {
      return { ok: false, error: '分享标题长度需在 1 到 60 字之间' };
    }
    if (!Number.isFinite(amountRaw) || amountRaw < 0 || amountRaw > 100_000_000) {
      return { ok: false, error: '分享金额无效' };
    }

    const currency = normalizeCurrency(s.currency);
    const parsedShare: ChatSharePayload = {
      kind,
      date,
      ownerId,
      ownerName,
      title,
      amount: round2(amountRaw),
      currency,
    };

    if (s.cnyAmount !== undefined && s.cnyAmount !== null) {
      const cnyRaw = typeof s.cnyAmount === 'number' ? s.cnyAmount : Number(s.cnyAmount);
      if (Number.isFinite(cnyRaw) && cnyRaw >= 0 && cnyRaw <= 1_000_000_000) {
        parsedShare.cnyAmount = round2(cnyRaw);
      }
    }

    if (s.itemCount !== undefined && s.itemCount !== null) {
      const countRaw = typeof s.itemCount === 'number' ? s.itemCount : Number(s.itemCount);
      if (Number.isInteger(countRaw) && countRaw >= 0 && countRaw <= 500) {
        parsedShare.itemCount = countRaw;
      }
    }

    if (Array.isArray(s.previewItems)) {
      const previews: ChatShareItemPreview[] = [];
      for (const item of s.previewItems.slice(0, 3)) {
        if (!item || typeof item !== 'object') continue;
        const p = item as Record<string, unknown>;
        const pTitle = typeof p.title === 'string' ? p.title.trim().slice(0, 60) : '';
        const pAmt = typeof p.amount === 'number' ? p.amount : Number(p.amount);
        if (!pTitle || !Number.isFinite(pAmt) || pAmt < 0 || pAmt > 100_000_000) continue;
        previews.push({
          title: pTitle,
          amount: round2(pAmt),
          currency: normalizeCurrency(p.currency),
        });
      }
      if (previews.length > 0) {
        parsedShare.previewItems = previews;
      }
    }

    share = parsedShare;
  }

  if (!text && !share && !hasMedia) {
    return { ok: false, error: '请输入消息或选择要分享的内容' };
  }

  return { ok: true, text, share };
}

export async function markUpstashChatRead(
  cfg: UpstashConfig,
  userId: string,
  partnerId: string,
  requestedReadAt?: number,
): Promise<number> {
  // A newer message can arrive while this receipt is in flight. Only advance
  // through the bubble the client saw, atomically across tabs and devices.
  const now = Date.now();
  const through = requestedReadAt && Number.isFinite(requestedReadAt) && requestedReadAt > 0
    ? Math.min(Math.floor(requestedReadAt), now + 5000) : now;
  return redisCmd<number>(cfg, 'EVAL', `
    local seen = tonumber(redis.call('GET', KEYS[1])) or 0
    if seen >= tonumber(ARGV[1]) then return seen end
    redis.call('SET', KEYS[1], ARGV[1])
    redis.call('SET', KEYS[1] .. ':iso', ARGV[2])
    return tonumber(ARGV[1])
  `, 1, chatReadKey(userId, partnerId), through, new Date(through).toISOString());
}

export async function listUpstashChatMessages(
  cfg: UpstashConfig,
  user: StoredUserRecord,
): Promise<{
  messages: ChatMessageRecord[];
  partner: PublicPartnerInfo | null;
  lastReadAt: number;
}> {
  const partner = await getPartnerInfo(cfg, user);
  if (!partner) {
    return { messages: [], partner: null, lastReadAt: 0 };
  }

  const results = await redisPipeline(cfg, [
    ['LRANGE', chatRoomKey(user.id, partner.id), -200, -1],
    ['GET', chatReadKey(user.id, partner.id)],
  ]);

  const rawList = results[0]?.result;
  const lastReadAt = parseReadAtValue(results[1]?.result);
  if (!Array.isArray(rawList)) {
    return { messages: [], partner, lastReadAt };
  }

  return { messages: decodeChatMessages(rawList, user, partner), partner, lastReadAt };
}

export function decodeChatMessages(
  rawList: unknown[],
  user: PublicProfile,
  partner: PublicPartnerInfo,
  start?: number,
) {
  const messages: ChatMessageRecord[] = [];
  const petId = petSenderId(user.id, partner.id);
  const ledgerId = ledgerSenderId(user.id, partner.id);
  for (const [index, item] of rawList.entries()) {
    if (typeof item !== 'string') continue;
    try {
      const parsed = JSON.parse(item) as StoredChatMessage;
      if (!parsed || typeof parsed.id !== 'string' || typeof parsed.senderId !== 'string') {
        continue;
      }
      const isMine = parsed.senderId === user.id;
      const isPet = parsed.senderId === petId;
      const isLedger = parsed.senderId === ledgerId;
      if (!isMine && !isPet && !isLedger && parsed.senderId !== partner.id) continue;
      messages.push({
        id: parsed.id,
        senderId: parsed.senderId,
        senderName: isLedger ? '快捷记账' : isPet ? (parsed.senderName || '暹罗猫')
          : isMine ? user.nickname || user.username : partner.nickname || partner.username,
        senderAvatar: isPet || isLedger ? null : isMine ? (user.avatar ?? null) : (partner.avatar ?? null),
        isMine,
        media: parsed.media,
        petUntil: parsed.petUntil,
        petPending: parsed.petPending,
        petBatch: isPet || isLedger ? parsed.petBatch : undefined,
        replyTo: parsed.replyTo,
        position: start == null ? parsed.position : start + index,
        quote: parsed.quote,
        text: parsed.text,
        share: parsed.share ?? null,
        createdAt: parsed.createdAt,
      });
    } catch {
      // Ignore malformed entry
    }
  }

  return messages;
}

export function petRoomKey(userIdA: string, userIdB: string): string {
  const [a, b] = [userIdA, userIdB].sort();
  return `ledger:pet:${a}:${b}`;
}

export function petCoinLedgerKey(userIdA: string, userIdB: string): string {
  const [a, b] = [userIdA, userIdB].sort();
  return `ledger:pet:coins:${a}:${b}`;
}

export function petSnapshot(raw: string | null) {
  return { raw, pet: raw ? sanitizeSharedPetState(JSON.parse(raw)) : null };
}

export async function listUpstashPetCoinLedger(
  cfg: UpstashConfig,
  user: StoredUserRecord,
  options: { limit?: number; offset?: number; maxPageSize?: number } = {},
): Promise<{
  entries: PetCoinLedgerEntry[];
  total: number;
  hasMore: boolean;
  partner: PublicPartnerInfo | null;
}> {
  const partner = await getPartnerInfo(cfg, user);
  if (!partner) {
    return { entries: [], total: 0, hasMore: false, partner: null };
  }
  const rawLimit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? options.limit
    : DEFAULT_COIN_LEDGER_PAGE_SIZE;
  const rawOffset = typeof options.offset === 'number' && Number.isFinite(options.offset)
    ? options.offset
    : 0;
  const safeLimit = Math.max(1, Math.min(options.maxPageSize ?? MAX_COIN_LEDGER_PAGE_SIZE, Math.floor(rawLimit)));
  const safeOffset = Math.max(0, Math.floor(rawOffset));
  const stop = safeOffset + safeLimit - 1;
  const ledgerKey = petCoinLedgerKey(user.id, partner.id);

  const results = await redisPipeline(cfg, [
    ['LRANGE', ledgerKey, safeOffset, stop],
    ['LLEN', ledgerKey],
  ]);
  const rawList = results[0]?.result;
  const rawTotal = results[1]?.result;
  const total = typeof rawTotal === 'number' && Number.isFinite(rawTotal) ? rawTotal : 0;

  if (!Array.isArray(rawList)) {
    return { entries: [], total, hasMore: false, partner };
  }
  const entries: PetCoinLedgerEntry[] = [];
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    try {
      const parsed = sanitizePetCoinLedgerEntry(JSON.parse(item));
      if (parsed) {
        entries.push(parsed);
      }
    } catch {
      // Ignore malformed entry
    }
  }
  return {
    entries,
    total,
    hasMore: safeOffset + rawList.length < total,
    partner,
  };
}

