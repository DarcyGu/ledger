import type { LedgerRequest, LedgerWindow } from '../types/ledgerWindow';
import type { ExpenseReceipt, ExpenseWrite } from '../types/expenseWrite';
import type { PasswordChange, ProfileChange, PublicProfile } from '../types/profile';
import type { ChatMedia } from '../types/chatMedia';
import type { ChatCursor, ChatQuery } from '../types/chatHistory';
import type {
  ChatMessage,
  ChatSharePayload,
  ExchangeRateInfo,
  Expense,
  PartnerInfo,
} from '../types/expense';
import type {
  PetClaimResponse,
  PetCoinLedgerResponse,
  PetFeedResponse,
  PetTaskInput,
  PetFoodId,
  PetStateResponse,
} from '../types/pet';

export type AuthUser = PublicProfile;

export interface AuthResponse {
  token?: string;
  user: AuthUser;
  partner: PartnerInfo | null;
}

export interface MeResponse {
  user: AuthUser;
  partner: PartnerInfo | null;
}

export interface ExpensesResponse {
  page?: LedgerWindow;
  expenses: Expense[];
  partner: PartnerInfo | null;
}

export interface SyncExpensesResponse extends ExpensesResponse {
  syncedCount: number;
}

export interface RealtimeConfigResponse {
  enabled: boolean;
  url?: string;
  anonKey?: string;
  topics?: string[];
  userId?: string;
  partnerId?: string | null;
}

export const TAB_CLIENT_ID: string =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// Cookies are shared between tabs. Prevent a tab showing A's ledger from
// accidentally sending a mutation to B after another tab switches accounts.
let verifiedUserId: string | null = null;
export function setRequestAccount(uid: string | null) {
  verifiedUserId = uid;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly data?: Partial<PetStateResponse>) {
    super(message);
  }
}

const PET_TIMEOUT = '请求超时，请稍后重试';
const PET_SERVER_ERROR = '服务器异常，请稍后重试';

export interface BootstrapResponse extends MeResponse, ExpensesResponse {
  pet?: PetStateResponse['pet'];
}

function ledgerHeaders(window?: LedgerRequest): Record<string, string> {
  return window ? { 'X-Ledger-Window': JSON.stringify(window) } : {};
}

export function fetchBootstrap(onVerified?: (uid: string, pid: string | null) => void, background = false, window?: LedgerRequest) {
  return requestJson<BootstrapResponse>('/api/bootstrap', {
    headers: { ...ledgerHeaders(window), ...(background ? { 'X-Ledger-Sync': 'background' } : {}) },
  }, null, onVerified).then(data => {
    if (!data?.user?.id || !Array.isArray(data.expenses)) throw new ApiError('账本数据暂时不可用', 503);
    return data;
  });
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
  onVerified?: (uid: string, pid: string | null) => void,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'fetch',
    'X-Client-Id': TAB_CLIENT_ID,
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (verifiedUserId && url !== '/api/bootstrap' && !headers['X-Ledger-User']) {
    headers['X-Ledger-User'] = verifiedUserId;
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const pet = url.startsWith('/api/pet');
  const petAction = pet && options.method === 'POST';
  const bounded = pet || url.startsWith('/api/chat/') || !options.method || url.startsWith('/api/auth/') ||
    url === '/api/expenses';
  const timeoutMs = url === '/api/chat/media' ? 40000 : url === '/api/chat/daily-preview' ? 90000 : url === '/api/chat' ? 15000 : bounded ? (pet ? 9000 : 15000) : 0;
  const timer = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  try {
    const res = await fetch(url, { ...options, credentials: 'include', headers, signal: controller.signal });
    // Gateways can return HTML instead of the API's JSON error body.
    if (petAction && (res.status === 408 || res.status === 504)) throw new ApiError(PET_TIMEOUT, res.status);
    if (petAction && res.status >= 500) throw new ApiError(PET_SERVER_ERROR, res.status);
    const uid = res.headers.get('X-Ledger-User');
    if (res.ok && uid) onVerified?.(uid, res.headers.get('X-Ledger-Partner') || null);
    const data = await res.json();
    if (!res.ok) throw new ApiError(data?.error || `请求失败 (${res.status})`, res.status, data);
    if (!data || typeof data !== 'object') throw new SyntaxError('Invalid response');
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (petAction) {
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw new ApiError(PET_TIMEOUT, 0);
      }
      if (error instanceof SyntaxError) throw new ApiError(PET_SERVER_ERROR, 0);
    }
    throw new ApiError('网络连接不稳定，请稍后重试', 0);
  } finally {
    clearTimeout(timer);
  }
}

export function fetchRealtimeConfigApi(
  token?: string | null,
): Promise<RealtimeConfigResponse> {
  return requestJson<RealtimeConfigResponse>('/api/realtime/config', {}, token);
}

export function fetchCurrentUser(token?: string | null): Promise<MeResponse> {
  return requestJson<MeResponse>('/api/auth/me', {}, token);
}

export function registerAccount(
  username: string,
  password: string,
): Promise<AuthResponse> {
  return requestJson<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function loginAccount(
  username: string,
  password: string,
): Promise<AuthResponse> {
  return requestJson<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function logoutAccount(token?: string | null): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(
    '/api/auth/logout',
    { method: 'POST' },
    token,
  );
}

export function updateProfileApi(change: ProfileChange, token?: string | null) {
  return requestJson<{ user: AuthUser }>('/api/auth/profile', {
    method: 'POST',
    body: JSON.stringify(change),
  }, token);
}

export function changePasswordApi(change: PasswordChange, token?: string | null) {
  return requestJson<{ ok: boolean }>('/api/auth/password', {
    method: 'POST',
    body: JSON.stringify(change),
  }, token);
}

export function updateAvatarApi(
  avatar: string | null,
  token?: string | null,
): Promise<{ user: AuthUser }> {
  return requestJson<{ user: AuthUser }>(
    '/api/auth/avatar',
    {
      method: 'POST',
      body: JSON.stringify({ avatar }),
    },
    token,
  );
}

export function fetchExpenses(token?: string | null, window?: LedgerRequest): Promise<ExpensesResponse> {
  return requestJson<ExpensesResponse>('/api/expenses', { headers: ledgerHeaders(window) }, token);
}

export function syncLocalExpensesApi(
  expenses: Expense[],
  token?: string | null,
  window?: LedgerRequest,
): Promise<SyncExpensesResponse> {
  return requestJson<SyncExpensesResponse>(
    '/api/expenses/sync',
    {
      headers: ledgerHeaders(window),
      method: 'POST',
      body: JSON.stringify({
        expenses: expenses.map((item) => ({
          id: item.id,
          date: item.date,
          title: item.title,
          amount: item.amount,
          currency: item.currency === 'AUD' ? 'AUD' : 'CNY',
        })),
      }),
    },
    token,
  );
}

export async function writeExpenseApi(write: ExpenseWrite, uid: string, token?: string | null) {
  const receipt = await requestJson<ExpenseReceipt>('/api/expenses', {
    method: 'POST', headers: { 'X-Ledger-User': uid }, body: JSON.stringify({ write }),
  }, token);
  const row = receipt.expense;
  if (receipt.operationId !== write.operationId || (row !== null &&
      (!row || row.id !== write.id || row.userId !== uid || row.isMine !== true))) {
    throw new ApiError('账单结果待确认', 0);
  }
  return row;
}

export function createPairCodeApi(
  token?: string | null,
): Promise<{ code: string; expiresInSeconds: number }> {
  return requestJson<{ code: string; expiresInSeconds: number }>(
    '/api/pair/create',
    { method: 'POST' },
    token,
  );
}

export function joinPairCodeApi(
  code: string,
  token?: string | null,
): Promise<{ partner: PartnerInfo }> {
  return requestJson<{ partner: PartnerInfo }>(
    '/api/pair/join',
    {
      method: 'POST',
      body: JSON.stringify({ code }),
    },
    token,
  );
}

export function unpairPartnerApi(
  token?: string | null,
): Promise<{ ok: boolean; partner: null }> {
  return requestJson<{ ok: boolean; partner: null }>(
    '/api/pair/unpair',
    { method: 'POST' },
    token,
  );
}

export interface ChatMessagesResponse {
  messages: ChatMessage[];
  petExitIds?: string[];
  page?: ChatCursor;
  partner: PartnerInfo;
  lastReadAt?: number;
  canPreviewDigest?: boolean;
}

export interface DailyPreview {
  day: string;
  source: 'gemini';
  message: ChatMessage;
}

export async function previewDailyApi(token?: string | null): Promise<DailyPreview | null> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'fetch',
    'X-Client-Id': TAB_CLIENT_ID,
  };
  if (verifiedUserId) {
    headers['X-Ledger-User'] = verifiedUserId;
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    const res = await fetch('/api/chat/daily-preview', {
      method: 'POST',
      credentials: 'include',
      headers,
      signal: controller.signal,
    });
    if (res.status === 204 || !res.ok) return null;
    const data = await res.json();
    if (!data || typeof data !== 'object') return null;
    return data as DailyPreview;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchChatMessagesApi(
  userId: string, partnerId: string, token: string | null, query: ChatQuery,
): Promise<ChatMessagesResponse> {
  const fetchPage = (params: ChatQuery) => {
    const search = new URLSearchParams({ partnerId });
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) search.set(key, String(value));
    }
    return requestJson<ChatMessagesResponse>('/api/chat?' + search, {
      headers: { 'X-Ledger-User': userId },
    }, token);
  };
  const result = await fetchPage(query);
  // Large gaps span multiple bounded responses. Publish a contiguous range
  // before freezing the unread divider or advancing either cursor.
  const page = result.page;
  while (page && (page.moreUnread || page.moreAfter)) {
    const older = page.moreUnread;
    const before = page.before ?? 0;
    if (older && !before) throw new Error('聊天记录位置无效');
    const next = await fetchPage(older
      ? { before, readAt: Math.max(query.readAt ?? 0, result.lastReadAt ?? 0) }
      : { after: page.after });
    if (next.partner.id !== partnerId || !next.page ||
        (older ? next.page.after !== before || (next.page.before ?? 0) >= before
          : next.page.after <= page.after)) {
      throw new Error('聊天记录已更新，请重试');
    }
    result.lastReadAt = Math.max(result.lastReadAt ?? 0, next.lastReadAt ?? 0);
    if (next.petExitIds?.length) (result.petExitIds ??= []).push(...next.petExitIds);
    if (older) {
      result.messages.unshift(...next.messages);
      page.before = next.page.before;
      page.moreUnread = next.page.moreUnread;
    } else {
      result.messages.push(...next.messages);
      page.after = next.page.after;
      page.moreAfter = next.page.moreAfter;
    }
  }
  return result;
}

export function fetchPetReplyApi(replyTo: string, partnerId: string, token?: string | null) {
  const query = new URLSearchParams({ replyTo, partnerId });
  return requestJson<{ state: 'pending' | 'failed' | 'stale' | 'done'; reason?: string; reply: ChatMessage | null; replies?: ChatMessage[] }>(
    '/api/chat?' + query, {}, token);
}

export function chatMediaApi<T>(data: Record<string, unknown>, token?: string | null) {
  return requestJson<T>('/api/chat/media', { method: 'POST', body: JSON.stringify(data) }, token);
}

export function exitPetChatApi(partnerId: string, petUntil: number, token?: string | null) {
  return requestJson<{ afterId: string }>('/api/chat', {
    method: 'POST', body: JSON.stringify({ action: 'exitPetChat', partnerId, petUntil }),
  }, token);
}

export function sendChatMessageApi(
  payload: { quoteId?: string; quotePosition?: number; media?: Pick<ChatMedia, 'id' | 'kind'> & { letPetSee?: boolean }; text?: string; share?: ChatSharePayload | null; partnerId: string; audMode: boolean;
    timezoneOffset: number; sentAt: number; operationId?: string },
  token?: string | null,
) {
  return requestJson<{ message: ChatMessage; reply?: ChatMessage; expense?: Expense; expenses?: Expense[] }>(
    '/api/chat',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
}

let presenceSequence = 0;
export function reportChatPresence(visible: boolean, token?: string | null) {
  return requestJson('/api/chat/presence', {
    method: 'POST', keepalive: true,
    body: JSON.stringify({ visible, seq: ++presenceSequence }),
  }, token);
}

export function chatPushKeyApi(token?: string | null) {
  return requestJson<{ publicKey: string }>('/api/chat/push', {
    method: 'POST', body: JSON.stringify({ action: 'key' }),
  }, token);
}

export function updateChatPushApi(action: 'enable' | 'disable' | 'ack', subscription: PushSubscription, token?: string | null) {
  return requestJson<{ ok: true }>('/api/chat/push', {
    method: 'POST', body: JSON.stringify({ action, subscription: subscription.toJSON() }),
  }, token);
}

export function markChatReadApi(
  readAt?: number,
  token?: string | null,
): Promise<{ lastReadAt: number }> {
  return requestJson<{ lastReadAt: number }>(
    '/api/chat/read',
    {
      method: 'POST', keepalive: true,
      body: JSON.stringify(
        typeof readAt === 'number' && Number.isFinite(readAt) ? { readAt } : {},
      ),
    },
    token,
  );
}

export interface PetContext {
  userId: string;
  partnerId: string;
  revision?: number;
  token?: string | null;
}

function roomHeaders(ctx: PetContext) {
  return { 'X-Ledger-User': ctx.userId, 'X-Pet-Partner': ctx.partnerId };
}

export function fetchPetStateApi(ctx: PetContext): Promise<PetStateResponse> {
  return requestJson('/api/pet', { headers: roomHeaders(ctx) }, ctx.token);
}

export function fetchPetCoinLedgerApi(
  limit = 200,
  offset = 0,
  token?: string | null,
): Promise<PetCoinLedgerResponse> {
  return requestJson<PetCoinLedgerResponse>(
    `/api/pet/coins?limit=${encodeURIComponent(String(limit))}&offset=${encodeURIComponent(String(offset))}`,
    {},
    token,
  );
}

// Retain an unanswered intent for manual retries, including after a reload.
// No pet name, budget, credentials or bill data go into session storage.
type PendingPetOperation = { id: string; at: number; hash: string };
const pendingOps = new Map<string, PendingPetOperation>();
async function petWrite<T extends PetStateResponse>(action: string, ctx: PetContext, payload: object): Promise<T> {
  const body = JSON.stringify({ ...payload, expectedRevision: ctx.revision });
  const key = `pet-op:${ctx.userId}:${ctx.partnerId}:${action}`;
  const hash = crypto.subtle
    ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))).join('.')
    : body;
  let previous = pendingOps.get(key);
  if (!previous && crypto.subtle) {
    try { previous = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { /* Memory only. */ }
  }
  const operation = previous?.hash === hash && Date.now() - previous.at < 86400000
    ? previous
    : { id: crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'), hash, at: Date.now() };
  pendingOps.set(key, operation);
  try { if (crypto.subtle) sessionStorage.setItem(key, JSON.stringify(operation)); } catch { /* Memory only. */ }
  const clear = () => {
    pendingOps.delete(key);
    try { sessionStorage.removeItem(key); } catch { /* Memory only. */ }
  };
  try {
    const data = await requestJson<T>('/api/pet/' + action, {
      method: 'POST', body, headers: { ...roomHeaders(ctx), 'X-Pet-Operation': operation.id },
    }, ctx.token);
    if (!data.pet) throw new ApiError(PET_SERVER_ERROR, 0);
    clear();
    return data;
  } catch (error) {
    if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) clear();
    throw error;
  }
}

export function adoptPetApi(name: string, partnerDailyBudget: number, ctx: PetContext) {
  return petWrite<PetStateResponse>('adopt', ctx, { name, partnerDailyBudget });
}

export function claimYesterdayCoinsApi(
  payload: { yesterdayKey: string; todayKey: string; audToCnyRate: number }, ctx: PetContext,
) {
  return petWrite<PetClaimResponse>('claim', ctx, payload);
}

export function feedPetApi(payload: { mode: 'once'; foodId?: PetFoodId; expectedCost?: number; todayKey?: string }, ctx: PetContext) {
  return petWrite<PetFeedResponse>('feed', ctx, { ...payload, timezoneOffset: new Date().getTimezoneOffset() });
}

export function petTasksApi(payload: PetTaskInput & { todayKey: string; audToCnyRate?: number }, ctx: PetContext) {
  return petWrite<PetStateResponse & { earnedCoins: number }>('tasks', ctx, {
    ...payload, timezoneOffset: new Date().getTimezoneOffset(),
  });
}

export function setPartnerBudgetApi(payload: { targetUserId: string; dailyBudget: number }, ctx: PetContext) {
  return petWrite<PetStateResponse>('budget', ctx, payload);
}

export function updatePetApi(payload: { name?: string; itemId?: string; equip?: boolean; expectedPrice?: number }, ctx: PetContext) {
  return petWrite<PetStateResponse>('update', ctx, payload);
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchDirectPublicFxRate(): Promise<ExchangeRateInfo | null> {
  const isRate = (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v > 1 && v < 20;

  try {
    return await Promise.any([
      fetchJsonWithTimeout<{ aud?: Record<string, unknown> }>(
        'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/aud.json',
        4000,
      ).then((d) => {
        const cny = d?.aud?.cny;
        if (!isRate(cny)) throw new Error('invalid');
        return {
          rate: Math.round(cny * 10000) / 10000,
          updatedAt: Date.now(),
          source: 'jsdelivr-currency-api',
          isFallback: false,
        };
      }),
      fetchJsonWithTimeout<{ rates?: Record<string, unknown>; time_last_update_unix?: number }>(
        'https://open.er-api.com/v6/latest/AUD',
        4000,
      ).then((d) => {
        const cny = d?.rates?.CNY;
        if (!isRate(cny)) throw new Error('invalid');
        return {
          rate: Math.round(cny * 10000) / 10000,
          updatedAt:
            typeof d.time_last_update_unix === 'number'
              ? d.time_last_update_unix * 1000
              : Date.now(),
          source: 'open.er-api.com',
          isFallback: false,
        };
      }),
      fetchJsonWithTimeout<{ rates?: Record<string, unknown> }>(
        'https://api.frankfurter.app/latest?from=AUD&to=CNY',
        4000,
      ).then((d) => {
        const cny = d?.rates?.CNY;
        if (!isRate(cny)) throw new Error('invalid');
        return {
          rate: Math.round(cny * 10000) / 10000,
          updatedAt: Date.now(),
          source: 'frankfurter.app',
          isFallback: false,
        };
      }),
    ]);
  } catch {
    return null;
  }
}

export async function fetchAudCnyRateApi(): Promise<ExchangeRateInfo> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('/api/fx/aud-cny', {
      signal: controller.signal,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'fetch',
      },
    });
    if (res.ok) {
      const data = (await res.json()) as ExchangeRateInfo;
      if (
        typeof data?.rate === 'number' &&
        Number.isFinite(data.rate) &&
        data.rate > 1 &&
        !data.isFallback
      ) {
        return data;
      }
      const direct = await fetchDirectPublicFxRate();
      if (direct) return direct;
      return data;
    }
  } catch {
    // Fall through to direct CORS fallback
  } finally {
    window.clearTimeout(timer);
  }

  const direct = await fetchDirectPublicFxRate();
  if (direct) return direct;

  throw new Error('实时汇率拉取失败，请稍后重试');
}
