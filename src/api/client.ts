import type { Expense } from '../types/expense';

export interface AuthUser {
  id: string;
  username: string;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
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

export function logoutAccount(token: string): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(
    '/api/auth/logout',
    { method: 'POST' },
    token,
  );
}

export function fetchExpenses(token: string): Promise<{ expenses: Expense[] }> {
  return requestJson<{ expenses: Expense[] }>('/api/expenses', {}, token);
}

export function createExpenseApi(
  token: string,
  payload: { date: string; title: string; amount: number },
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
  token: string,
  id: string,
  patch: { date?: string; title?: string; amount?: number },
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
  token: string,
  id: string,
): Promise<{ deleted: Expense }> {
  return requestJson<{ deleted: Expense }>(
    `/api/expenses/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
    token,
  );
}
