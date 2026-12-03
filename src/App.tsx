/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { RotateCcw } from 'lucide-react';
import {
  TAB_CLIENT_ID,
  createExpenseApi,
  createPairCodeApi,
  deleteExpenseApi,
  fetchAudCnyRateApi,
  fetchCurrentUser,
  fetchExpenses,
  fetchRealtimeConfigApi,
  joinPairCodeApi,
  loginAccount,
  logoutAccount,
  registerAccount,
  syncLocalExpensesApi,
  unpairPartnerApi,
  updateAvatarApi,
  updateExpenseApi,
  type AuthResponse,
  type AuthUser,
} from './api/client';
import { SettingsDrawer } from './components/SettingsDrawer';
import { DayDetailModal } from './components/DayDetailModal';
import { MonthCalendar, type CalendarDisplayMode } from './components/MonthCalendar';
import { MonthSummaryModal } from './components/MonthSummaryModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { StreakModal } from './components/StreakModal';
import { SEED_EXPENSES } from './data/seedExpenses';
import type {
  ExchangeRateInfo,
  Expense,
  ExpenseCurrency,
  OwnerFilter,
  PartnerInfo,
} from './types/expense';
import { DEFAULT_AUD_CNY_RATE } from './utils/currency';
import { addMonthsToYm, formatDateKey, parseDateKey } from './utils/date';
import { computePartnerStreak } from './utils/streak';

const STORAGE_KEY = 'daxi_ledger_expenses_v1';
const AUD_MODE_STORAGE_KEY = 'daxi_ledger_aud_mode_v1';
const AUD_RATE_STORAGE_KEY = 'daxi_ledger_aud_cny_rate_v1';
const RATE_REFRESH_INTERVAL_MS = 1000 * 60 * 10;

function loadInitialAudMode(): boolean {
  try {
    return window.localStorage.getItem(AUD_MODE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function loadInitialAudRate(): ExchangeRateInfo {
  try {
    const raw = window.localStorage.getItem(AUD_RATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ExchangeRateInfo>;
      if (typeof parsed.rate === 'number' && Number.isFinite(parsed.rate) && parsed.rate > 1) {
        return {
          rate: parsed.rate,
          updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
          source: typeof parsed.source === 'string' ? parsed.source : 'cached',
          isFallback: Boolean(parsed.isFallback),
        };
      }
    }
  } catch {
    // Ignore cache parse error
  }
  return {
    rate: DEFAULT_AUD_CNY_RATE,
    updatedAt: 0,
    source: 'default',
    isFallback: true,
  };
}

function loadInitialExpenses(): Expense[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return SEED_EXPENSES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .filter(
          (item) =>
            item &&
            typeof item.id === 'string' &&
            typeof item.date === 'string' &&
            typeof item.title === 'string' &&
            typeof item.amount === 'number',
        )
        .map((item) => {
          let title = item.title;
          if (item.id === 'init-1125-10' && title === '學食') {
            title = '零食';
          }
          if (item.id === 'init-1125-5' && title === '和') {
            title = '暖宝宝';
          }
          return {
            id: item.id,
            date: item.date,
            title,
            amount: item.amount,
            currency: item.currency === 'AUD' ? ('AUD' as const) : ('CNY' as const),
          };
        });
    }
  } catch {
    // Fallback to seed data
  }
  return SEED_EXPENSES;
}

export default function App() {
  const [todayKey] = useState(() => formatDateKey(new Date()));
  const todayDate = parseDateKey(todayKey);

  // Guest local storage state (default, non-blocking)
  const [localExpenses, setLocalExpenses] = useState<Expense[]>(loadInitialExpenses);
  const [audMode, setAudMode] = useState<boolean>(loadInitialAudMode);
  const [audRateInfo, setAudRateInfo] = useState<ExchangeRateInfo>(loadInitialAudRate);

  // Optional cloud auth & two-person sharing state (token held in React memory only)
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [partner, setPartner] = useState<PartnerInfo | null>(null);
  const [cloudExpenses, setCloudExpenses] = useState<Expense[]>([]);
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>('mine');

  const [calendarDisplayMode, setCalendarDisplayMode] =
    useState<CalendarDisplayMode>('calendar');
  const [activeYm, setActiveYm] = useState<{ year: number; monthIndex: number }>({
    year: todayDate.getFullYear(),
    monthIndex: todayDate.getMonth(),
  });
  const [monthDirection, setMonthDirection] = useState<number>(1);
  const [modalDateKey, setModalDateKey] = useState<string | null>(null);
  const [isSummaryOpen, setIsSummaryOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isStreakOpen, setIsStreakOpen] = useState(false);

  // Undo Delete Toast + Cloud Error Toast
  const [deletedUndo, setDeletedUndo] = useState<Expense | null>(null);
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);

  const pendingPatchRef = useRef<
    Map<
      string,
      {
        timer: number;
        patch: { title?: string; amount?: number; currency?: ExpenseCurrency };
      }
    >
  >(new Map());
  const tempIdMapRef = useRef<Map<string, string>>(new Map());
  const supabaseClientRef = useRef<{ key: string; client: SupabaseClient } | null>(null);
  const lastCloudSyncAtRef = useRef<number>(0);

  const isCloudMode = Boolean(authUser);

  // Persist local expenses when in guest mode
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(localExpenses));
    } catch {
      // Ignore storage errors
    }
  }, [localExpenses]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUD_MODE_STORAGE_KEY, String(audMode));
    } catch {
      // Ignore storage errors
    }
  }, [audMode]);

  const audRateInfoRef = useRef(audRateInfo);
  audRateInfoRef.current = audRateInfo;
  const isRefreshingRateRef = useRef(false);
  const lastAutoRateAttemptRef = useRef(0);

  const refreshAudRate = useCallback(async () => {
    if (isRefreshingRateRef.current) return;
    isRefreshingRateRef.current = true;
    lastAutoRateAttemptRef.current = Date.now();
    try {
      const info = await fetchAudCnyRateApi();
      if (typeof info.rate === 'number' && Number.isFinite(info.rate) && info.rate > 1) {
        setAudRateInfo(info);
        try {
          window.localStorage.setItem(AUD_RATE_STORAGE_KEY, JSON.stringify(info));
        } catch {
          // Ignore cache error
        }
      }
    } catch {
      // Keep last cached or fallback rate
    } finally {
      isRefreshingRateRef.current = false;
    }
  }, []);

  const hasAudExpense = useMemo(
    () =>
      localExpenses.some((item) => item.currency === 'AUD') ||
      cloudExpenses.some((item) => item.currency === 'AUD'),
    [cloudExpenses, localExpenses],
  );

  const refreshAudRateIfStale = useCallback(() => {
    const now = Date.now();
    if (now - lastAutoRateAttemptRef.current < 60_000) return;
    const currentInfo = audRateInfoRef.current;
    const isStale =
      currentInfo.isFallback ||
      now - currentInfo.updatedAt > RATE_REFRESH_INTERVAL_MS;
    if (isStale) {
      void refreshAudRate();
    }
  }, [refreshAudRate]);

  useEffect(() => {
    if (!audMode && !hasAudExpense) return;
    refreshAudRateIfStale();
  }, [audMode, hasAudExpense, refreshAudRateIfStale]);

  useEffect(() => {
    if (isSettingsOpen && audMode) {
      refreshAudRateIfStale();
    }
  }, [audMode, isSettingsOpen, refreshAudRateIfStale]);

  useEffect(() => {
    if (!audMode && !hasAudExpense) return;
    const handleFxResume = () => {
      if (document.visibilityState === 'hidden') return;
      refreshAudRateIfStale();
    };
    document.addEventListener('visibilitychange', handleFxResume);
    window.addEventListener('online', handleFxResume);
    return () => {
      document.removeEventListener('visibilitychange', handleFxResume);
      window.removeEventListener('online', handleFxResume);
    };
  }, [audMode, hasAudExpense, refreshAudRateIfStale]);

  const handleToggleAudMode = useCallback(
    (enabled: boolean) => {
      setAudMode(enabled);
      if (enabled) {
        void refreshAudRate();
      }
    },
    [refreshAudRate],
  );

  const handleUpdateAvatar = useCallback(
    async (avatar: string | null) => {
      if (!isCloudMode) return;
      const res = await updateAvatarApi(avatar, authToken);
      setAuthUser(res.user);
    },
    [authToken, isCloudMode],
  );

  // Silent session restoration via HttpOnly cookie on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = await fetchCurrentUser();
        if (cancelled) return;
        setAuthUser(me.user);
        setPartner(me.partner);
        const listRes = await fetchExpenses();
        if (cancelled) return;
        setCloudExpenses(listRes.expenses);
        setPartner(listRes.partner);
        lastCloudSyncAtRef.current = Date.now();
      } catch {
        // Guest mode by default; ignore 401/503 silently
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeExpenses = isCloudMode ? cloudExpenses : localExpenses;

  const filteredExpenses = useMemo(() => {
    if (!isCloudMode || !partner) {
      return activeExpenses;
    }
    if (ownerFilter === 'mine') {
      return activeExpenses.filter((item) => item.isMine !== false);
    }
    return activeExpenses.filter((item) => item.isMine === false);
  }, [activeExpenses, isCloudMode, ownerFilter, partner]);

  const partnerStreak = useMemo(() => {
    if (!isCloudMode || !partner) {
      return { days: 0, status: 'none' as const };
    }
    return computePartnerStreak(cloudExpenses, todayKey);
  }, [cloudExpenses, isCloudMode, partner, todayKey]);

  const showCloudNotice = useCallback((msg: string) => {
    setCloudNotice(msg);
  }, []);

  useEffect(() => {
    if (!cloudNotice) return;
    const timer = window.setTimeout(() => setCloudNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [cloudNotice]);

  const applyRemoteExpensesSnapshot = useCallback((remoteExpenses: Expense[]) => {
    setCloudExpenses((prev) => {
      const pendingMap = pendingPatchRef.current;
      const mergedRemote = remoteExpenses.map((item) => {
        const pending = pendingMap.get(item.id);
        return pending ? { ...item, ...pending.patch } : item;
      });
      const remoteIds = new Set(mergedRemote.map((item) => item.id));
      const inFlightTemps = prev.filter((item) => {
        if (!item.id.startsWith('temp-')) return false;
        const mappedId = tempIdMapRef.current.get(item.id);
        return !mappedId || !remoteIds.has(mappedId);
      });
      return [...mergedRemote, ...inFlightTemps];
    });
    lastCloudSyncAtRef.current = Date.now();
  }, []);

  const refreshCloudExpenses = useCallback(
    async (tokenOverride?: string | null) => {
      const res = await fetchExpenses(tokenOverride ?? authToken);
      applyRemoteExpensesSnapshot(res.expenses);
      setPartner(res.partner);
      if (!res.partner) {
        setOwnerFilter('mine');
      }
    },
    [applyRemoteExpensesSnapshot, authToken],
  );

  const syncCloudQuietly = useCallback(
    async (includeProfile: boolean) => {
      if (!isCloudMode) return;
      try {
        if (includeProfile) {
          const [me, listRes] = await Promise.all([
            fetchCurrentUser(authToken),
            fetchExpenses(authToken),
          ]);
          setAuthUser(me.user);
          applyRemoteExpensesSnapshot(listRes.expenses);
          setPartner(listRes.partner ?? me.partner);
          if (!(listRes.partner ?? me.partner)) {
            setOwnerFilter('mine');
          }
        } else {
          const listRes = await fetchExpenses(authToken);
          applyRemoteExpensesSnapshot(listRes.expenses);
          setPartner(listRes.partner);
          if (!listRes.partner) {
            setOwnerFilter('mine');
          }
        }
      } catch {
        // Silent background sync; keep current state on transient failure
      }
    },
    [applyRemoteExpensesSnapshot, authToken, isCloudMode],
  );

  useEffect(() => {
    if (!isCloudMode || !authUser?.id) return;

    let cancelled = false;
    let activeClient: SupabaseClient | null = null;
    const channels: RealtimeChannel[] = [];
    let debounceTimer: number | null = null;
    let pendingIncludeProfile = false;
    let hasSubscribedOnce = false;

    const scheduleSync = (includeProfile: boolean) => {
      pendingIncludeProfile = pendingIncludeProfile || includeProfile;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        const withProfile = pendingIncludeProfile;
        pendingIncludeProfile = false;
        void syncCloudQuietly(withProfile);
      }, 200);
    };

    (async () => {
      let rtCfg;
      try {
        rtCfg = await fetchRealtimeConfigApi(authToken);
      } catch {
        return;
      }
      if (
        cancelled ||
        !rtCfg.enabled ||
        !rtCfg.url ||
        !rtCfg.anonKey ||
        !rtCfg.topics ||
        rtCfg.topics.length === 0
      ) {
        return;
      }

      const clientKey = `${rtCfg.url}|${rtCfg.anonKey}`;
      if (supabaseClientRef.current?.key === clientKey) {
        activeClient = supabaseClientRef.current.client;
      } else {
        if (supabaseClientRef.current) {
          void supabaseClientRef.current.client.removeAllChannels();
        }
        activeClient = createClient(rtCfg.url, rtCfg.anonKey, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
        });
        supabaseClientRef.current = { key: clientKey, client: activeClient };
      }

      for (const topic of rtCfg.topics) {
        const channel = activeClient
          .channel(topic, {
            config: {
              broadcast: { self: false },
            },
          })
          .on('broadcast', { event: 'ledger:changed' }, (msg) => {
            const payload = msg?.payload as { clientId?: string | null } | undefined;
            if (payload?.clientId && payload.clientId === TAB_CLIENT_ID) return;
            scheduleSync(false);
          })
          .on('broadcast', { event: 'profile:changed' }, (msg) => {
            const payload = msg?.payload as { clientId?: string | null } | undefined;
            if (payload?.clientId && payload.clientId === TAB_CLIENT_ID) return;
            scheduleSync(true);
          })
          .on('broadcast', { event: 'pair:changed' }, (msg) => {
            const payload = msg?.payload as { clientId?: string | null } | undefined;
            if (payload?.clientId && payload.clientId === TAB_CLIENT_ID) return;
            scheduleSync(true);
          })
          .subscribe((status) => {
            if (status === 'SUBSCRIBED') {
              if (hasSubscribedOnce || Date.now() - lastCloudSyncAtRef.current > 2000) {
                scheduleSync(true);
              }
              hasSubscribedOnce = true;
            }
          });
        channels.push(channel);
      }
    })();

    const handleResumeSync = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastCloudSyncAtRef.current < 2000) return;
      scheduleSync(true);
    };

    document.addEventListener('visibilitychange', handleResumeSync);
    window.addEventListener('online', handleResumeSync);

    return () => {
      cancelled = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      document.removeEventListener('visibilitychange', handleResumeSync);
      window.removeEventListener('online', handleResumeSync);
      if (activeClient && channels.length > 0) {
        for (const ch of channels) {
          void activeClient.removeChannel(ch);
        }
      }
    };
  }, [authToken, authUser?.id, isCloudMode, partner?.id, syncCloudQuietly]);

  const completeAuthTransition = useCallback(
    async (auth: AuthResponse, shouldSyncLocal: boolean) => {
      setAuthToken(auth.token);
      setAuthUser(auth.user);
      setPartner(auth.partner);
      setOwnerFilter('mine');

      if (shouldSyncLocal && localExpenses.length > 0) {
        const syncRes = await syncLocalExpensesApi(localExpenses, auth.token);
        setCloudExpenses(syncRes.expenses);
        setPartner(syncRes.partner);
      } else {
        const listRes = await fetchExpenses(auth.token);
        setCloudExpenses(listRes.expenses);
        setPartner(listRes.partner);
      }
      lastCloudSyncAtRef.current = Date.now();
    },
    [localExpenses],
  );

  const handleLogin = useCallback(
    async (username: string, password: string, syncLocal: boolean) => {
      const auth = await loginAccount(username, password);
      await completeAuthTransition(auth, syncLocal);
    },
    [completeAuthTransition],
  );

  const handleRegister = useCallback(
    async (username: string, password: string, syncLocal: boolean) => {
      const auth = await registerAccount(username, password);
      await completeAuthTransition(auth, syncLocal);
    },
    [completeAuthTransition],
  );

  const handleCreatePairCode = useCallback(() => {
    return createPairCodeApi(authToken);
  }, [authToken]);

  const handleJoinPairCode = useCallback(
    async (code: string) => {
      const res = await joinPairCodeApi(code, authToken);
      setPartner(res.partner);
      setOwnerFilter('mine');
      await refreshCloudExpenses(authToken);
    },
    [authToken, refreshCloudExpenses],
  );

  const handleUnpairPartner = useCallback(async () => {
    await unpairPartnerApi(authToken);
    setPartner(null);
    setOwnerFilter('mine');
    await refreshCloudExpenses(authToken);
  }, [authToken, refreshCloudExpenses]);

  const handleLogout = useCallback(async () => {
    for (const entry of pendingPatchRef.current.values()) {
      window.clearTimeout(entry.timer);
    }
    pendingPatchRef.current.clear();
    tempIdMapRef.current.clear();

    if (supabaseClientRef.current) {
      void supabaseClientRef.current.client.removeAllChannels();
      supabaseClientRef.current = null;
    }
    await logoutAccount(authToken).catch(() => null);
    setAuthUser(null);
    setAuthToken(null);
    setPartner(null);
    setCloudExpenses([]);
    setOwnerFilter('mine');
    setDeletedUndo(null);
  }, [authToken]);

  const handleChangeMonth = useCallback((delta: number) => {
    setMonthDirection(delta);
    setActiveYm((prev) => addMonthsToYm(prev.year, prev.monthIndex, delta));
  }, []);

  const handleJumpToCurrentMonth = useCallback(() => {
    const nowY = todayDate.getFullYear();
    const nowM = todayDate.getMonth();
    const currentTotalMonths = activeYm.year * 12 + activeYm.monthIndex;
    const targetTotalMonths = nowY * 12 + nowM;
    setMonthDirection(targetTotalMonths >= currentTotalMonths ? 1 : -1);
    setActiveYm({ year: nowY, monthIndex: nowM });
  }, [activeYm, todayDate]);

  const handleOpenDayModal = useCallback((dateKey: string) => {
    setModalDateKey(dateKey);
  }, []);

  const handleAddRow = useCallback(
    (dateKey: string, title: string, amount: number, currency?: ExpenseCurrency) => {
      const resolvedCurrency: ExpenseCurrency =
        currency === 'AUD' || currency === 'CNY'
          ? currency
          : audMode
            ? 'AUD'
            : 'CNY';

      if (!isCloudMode) {
        const newItem: Expense = {
          id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: dateKey,
          title,
          amount,
          currency: resolvedCurrency,
        };
        setLocalExpenses((prev) => [...prev, newItem]);
        return;
      }

      if (partner && ownerFilter !== 'mine') {
        return;
      }

      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const optimistic: Expense = {
        id: tempId,
        date: dateKey,
        title,
        amount,
        currency: resolvedCurrency,
        userId: authUser?.id,
        ownerName: authUser?.username,
        isMine: true,
      };
      setCloudExpenses((prev) => [...prev, optimistic]);

      void createExpenseApi(
        { date: dateKey, title, amount, currency: resolvedCurrency },
        authToken,
      )
        .then(({ expense }) => {
          tempIdMapRef.current.set(tempId, expense.id);
          setCloudExpenses((prev) =>
            prev.map((item) => (item.id === tempId ? { ...expense, isMine: true } : item)),
          );
        })
        .catch((err) => {
          setCloudExpenses((prev) => prev.filter((item) => item.id !== tempId));
          showCloudNotice(err instanceof Error ? err.message : '云端保存失败，请重试');
        });
    },
    [audMode, authToken, authUser, isCloudMode, ownerFilter, partner, showCloudNotice],
  );

  const handleUpdateRow = useCallback(
    (
      id: string,
      patch: { title?: string; amount?: number; currency?: ExpenseCurrency },
    ) => {
      if (!isCloudMode) {
        setLocalExpenses((prev) =>
          prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
        );
        return;
      }

      if (partner && ownerFilter !== 'mine') {
        return;
      }

      const resolvedId = tempIdMapRef.current.get(id) ?? id;
      setCloudExpenses((prev) =>
        prev.map((item) =>
          item.id === id || item.id === resolvedId ? { ...item, ...patch } : item,
        ),
      );

      const existing = pendingPatchRef.current.get(resolvedId);
      if (existing) {
        window.clearTimeout(existing.timer);
      }
      const mergedPatch = { ...(existing?.patch ?? {}), ...patch };
      const timer = window.setTimeout(() => {
        pendingPatchRef.current.delete(resolvedId);
        const finalId = tempIdMapRef.current.get(resolvedId) ?? resolvedId;
        if (finalId.startsWith('temp-')) return;
        void updateExpenseApi(finalId, mergedPatch, authToken).catch((err) => {
          showCloudNotice(err instanceof Error ? err.message : '云端更新失败');
          void refreshCloudExpenses();
        });
      }, 360);

      pendingPatchRef.current.set(resolvedId, { timer, patch: mergedPatch });
    },
    [authToken, isCloudMode, ownerFilter, partner, refreshCloudExpenses, showCloudNotice],
  );

  const handleDeleteRow = useCallback(
    (expense: Expense) => {
      if (expense.isMine === false) return;
      if (isCloudMode && partner && ownerFilter !== 'mine') return;

      if (!isCloudMode) {
        setLocalExpenses((prev) => prev.filter((item) => item.id !== expense.id));
        setDeletedUndo(expense);
        return;
      }

      const resolvedId = tempIdMapRef.current.get(expense.id) ?? expense.id;
      const pending = pendingPatchRef.current.get(resolvedId);
      if (pending) {
        window.clearTimeout(pending.timer);
        pendingPatchRef.current.delete(resolvedId);
      }

      setCloudExpenses((prev) =>
        prev.filter((item) => item.id !== expense.id && item.id !== resolvedId),
      );
      setDeletedUndo(expense);

      if (!resolvedId.startsWith('temp-')) {
        void deleteExpenseApi(resolvedId, authToken).catch((err) => {
          showCloudNotice(err instanceof Error ? err.message : '云端删除失败');
          void refreshCloudExpenses();
        });
      }
    },
    [authToken, isCloudMode, ownerFilter, partner, refreshCloudExpenses, showCloudNotice],
  );

  const handleUndoDelete = useCallback(() => {
    if (!deletedUndo) return;
    const restored = deletedUndo;
    setDeletedUndo(null);

    if (!isCloudMode) {
      setLocalExpenses((prev) => [...prev, restored]);
      return;
    }

    handleAddRow(
      restored.date,
      restored.title || '未命名',
      restored.amount,
      restored.currency,
    );
  }, [deletedUndo, handleAddRow, isCloudMode]);

  useEffect(() => {
    if (!deletedUndo) return;
    const timer = window.setTimeout(() => {
      setDeletedUndo(null);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [deletedUndo]);

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#0F172A] pb-[var(--safe-bottom)]">
      <main className="flex-1 flex flex-col w-full">
        <MonthCalendar
          year={activeYm.year}
          monthIndex={activeYm.monthIndex}
          direction={monthDirection}
          displayMode={calendarDisplayMode}
          todayKey={todayKey}
          expenses={filteredExpenses}
          audToCnyRate={audRateInfo.rate}
          username={authUser?.username}
          avatarUrl={authUser?.avatar ?? null}
          partnerName={partner?.username}
          ownerFilter={ownerFilter}
          partnerStreak={partnerStreak}
          onChangeOwnerFilter={setOwnerFilter}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onOpenStreak={() => setIsStreakOpen(true)}
          onChangeDisplayMode={setCalendarDisplayMode}
          onChangeMonth={handleChangeMonth}
          onJumpToCurrentMonth={handleJumpToCurrentMonth}
          onSelectDate={handleOpenDayModal}
          onOpenMonthSummary={() => setIsSummaryOpen(true)}
        />
      </main>

      <DayDetailModal
        dateKey={modalDateKey}
        expenses={filteredExpenses}
        audMode={audMode}
        audToCnyRate={audRateInfo.rate}
        ownerFilter={ownerFilter}
        partnerName={partner?.username}
        onClose={() => setModalDateKey(null)}
        onAddRow={handleAddRow}
        onUpdateRow={handleUpdateRow}
        onDeleteRow={handleDeleteRow}
      />

      <MonthSummaryModal
        isOpen={isSummaryOpen}
        year={activeYm.year}
        monthIndex={activeYm.monthIndex}
        expenses={filteredExpenses}
        audToCnyRate={audRateInfo.rate}
        onClose={() => setIsSummaryOpen(false)}
      />

      <StreakModal
        isOpen={isStreakOpen}
        streak={partnerStreak}
        myName={authUser?.username}
        myAvatar={authUser?.avatar ?? null}
        partnerName={partner?.username}
        partnerAvatar={partner?.avatar ?? null}
        onClose={() => setIsStreakOpen(false)}
      />

      <SettingsDrawer
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        user={authUser}
        avatarUrl={authUser?.avatar ?? null}
        partner={partner}
        localExpenseCount={localExpenses.length}
        audMode={audMode}
        audRateInfo={audRateInfo}
        onUpdateAvatar={handleUpdateAvatar}
        onToggleAudMode={handleToggleAudMode}
        onLogin={handleLogin}
        onRegister={handleRegister}
        onCreatePairCode={handleCreatePairCode}
        onJoinPairCode={handleJoinPairCode}
        onUnpairPartner={handleUnpairPartner}
        onLogout={handleLogout}
      />

      {/* Undo Toast */}
      {deletedUndo && (
        <div
          role="status"
          className="fixed bottom-[var(--safe-bottom)] left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-3 rounded-xl bg-slate-900 text-white text-xs sm:text-sm shadow-lg"
        >
          <span className="truncate max-w-[200px] sm:max-w-xs">
            已删除「{deletedUndo.title || '未命名'}」
          </span>
          <button
            type="button"
            onClick={handleUndoDelete}
            className="inline-flex items-center gap-1 font-semibold text-emerald-400 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>撤销</span>
          </button>
        </div>
      )}

      {/* Cloud Notice Toast */}
      {cloudNotice && (
        <div
          role="alert"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-rose-900 text-white text-xs sm:text-sm shadow-lg max-w-[90vw] truncate"
        >
          {cloudNotice}
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
