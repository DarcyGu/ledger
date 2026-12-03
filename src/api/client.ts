import type {
  ExchangeRateInfo,
  Expense,
  ExpenseCurrency,
  PartnerInfo,
} from '../types/expense';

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

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'fetch',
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

export function fetchAudCnyRateApi(): Promise<ExchangeRateInfo> {
  return requestJson<ExchangeRateInfo>('/api/fx/aud-cny');
}
