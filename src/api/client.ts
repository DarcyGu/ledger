import type {
  ChatMessage,
  ChatSharePayload,
  ExchangeRateInfo,
  Expense,
  ExpenseCurrency,
  PartnerInfo,
} from '../types/expense';
import type {
  PetClaimResponse,
  PetCoinLedgerResponse,
  PetFeedResponse,
  PetStateResponse,
} from '../types/pet';

export interface AuthUser {
  id: string;
  username: string;
  avatar?: string | null;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
  partner: PartnerInfo | null;
}

export interface MeResponse {
  user: AuthUser;
  partner: PartnerInfo | null;
}

export interface ExpensesResponse {
  expenses: Expense[];
  partner: PartnerInfo | null;
}

export interface SyncExpensesResponse {
  syncedCount: number;
  expenses: Expense[];
  partner: PartnerInfo | null;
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

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'fetch',
    'X-Client-Id': TAB_CLIENT_ID,
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    ...options,
    credentials: 'include',
    headers,
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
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

export function fetchExpenses(token?: string | null): Promise<ExpensesResponse> {
  return requestJson<ExpensesResponse>('/api/expenses', {}, token);
}

export function syncLocalExpensesApi(
  expenses: Expense[],
  token?: string | null,
): Promise<SyncExpensesResponse> {
  return requestJson<SyncExpensesResponse>(
    '/api/expenses/sync',
    {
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

export function createExpenseApi(
  payload: {
    date: string;
    title: string;
    amount: number;
    currency?: ExpenseCurrency;
  },
  token?: string | null,
): Promise<{ expense: Expense }> {
  return requestJson<{ expense: Expense }>(
    '/api/expenses',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
}

export function updateExpenseApi(
  id: string,
  patch: {
    date?: string;
    title?: string;
    amount?: number;
    currency?: ExpenseCurrency;
  },
  token?: string | null,
): Promise<{ expense: Expense }> {
  return requestJson<{ expense: Expense }>(
    `/api/expenses/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
    token,
  );
}

export function deleteExpenseApi(
  id: string,
  token?: string | null,
): Promise<{ deleted: Expense }> {
  return requestJson<{ deleted: Expense }>(
    `/api/expenses/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
    token,
  );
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
  partner: PartnerInfo;
  lastReadAt?: number;
}

export function fetchChatMessagesApi(
  token?: string | null,
): Promise<ChatMessagesResponse> {
  return requestJson<ChatMessagesResponse>('/api/chat', {}, token);
}

export function sendChatMessageApi(
  payload: { text?: string; share?: ChatSharePayload | null },
  token?: string | null,
): Promise<{ message: ChatMessage }> {
  return requestJson<{ message: ChatMessage }>(
    '/api/chat',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
}

export function markChatReadApi(
  readAt?: number,
  token?: string | null,
): Promise<{ lastReadAt: number }> {
  return requestJson<{ lastReadAt: number }>(
    '/api/chat/read',
    {
      method: 'POST',
      body: JSON.stringify(
        typeof readAt === 'number' && Number.isFinite(readAt) ? { readAt } : {},
      ),
    },
    token,
  );
}

export function fetchPetStateApi(token?: string | null): Promise<PetStateResponse> {
  return requestJson<PetStateResponse>('/api/pet', {}, token);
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

export function adoptPetApi(
  name: string,
  partnerDailyBudget: number,
  token?: string | null,
): Promise<PetStateResponse> {
  return requestJson<PetStateResponse>(
    '/api/pet/adopt',
    {
      method: 'POST',
      body: JSON.stringify({ name, partnerDailyBudget }),
    },
    token,
  );
}

export function claimYesterdayCoinsApi(
  payload: { yesterdayKey: string; todayKey: string; audToCnyRate: number },
  token?: string | null,
): Promise<PetClaimResponse> {
  return requestJson<PetClaimResponse>(
    '/api/pet/claim',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
}

export function feedPetApi(
  payload: { mode?: 'once' | 'all' } = {},
  token?: string | null,
): Promise<PetFeedResponse> {
  return requestJson<PetFeedResponse>(
    '/api/pet/feed',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
}

export function setPartnerBudgetApi(
  payload: { targetUserId: string; dailyBudget: number },
  token?: string | null,
): Promise<PetStateResponse> {
  return requestJson<PetStateResponse>(
    '/api/pet/budget',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
}

export function updatePetApi(
  payload: { name?: string; itemId?: string; equip?: boolean },
  token?: string | null,
): Promise<PetStateResponse> {
  return requestJson<PetStateResponse>(
    '/api/pet/update',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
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
