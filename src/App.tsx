/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  createExpenseApi,
  createPairCodeApi,
  deleteExpenseApi,
  fetchCurrentUser,
  fetchExpenses,
  joinPairCodeApi,
  loginAccount,
  logoutAccount,
  registerAccount,
  syncLocalExpensesApi,
  unpairPartnerApi,
  updateExpenseApi,
  type AuthResponse,
  type AuthUser,
} from './api/client';
import { AccountSyncModal } from './components/AccountSyncModal';
import { DayDetailModal } from './components/DayDetailModal';
import { MonthCalendar, type CalendarDisplayMode } from './components/MonthCalendar';
import { MonthSummaryModal } from './components/MonthSummaryModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { SEED_EXPENSES } from './data/seedExpenses';
import type { Expense, OwnerFilter, PartnerInfo } from './types/expense';
import { addMonthsToYm, formatDateKey, parseDateKey } from './utils/date';

const STORAGE_KEY = 'daxi_ledger_expenses_v1';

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

  // Optional cloud auth & two-person sharing state (token held in React memory only)
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [partner, setPartner] = useState<PartnerInfo | null>(null);
  const [cloudExpenses, setCloudExpenses] = useState<Expense[]>([]);
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>('mine');
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);

  const [calendarDisplayMode, setCalendarDisplayMode] =
    useState<CalendarDisplayMode>('calendar');
  const [activeYm, setActiveYm] = useState<{ year: number; monthIndex: number }>({
    year: todayDate.getFullYear(),
    monthIndex: todayDate.getMonth(),
  });
  const [monthDirection, setMonthDirection] = useState<number>(1);
  const [modalDateKey, setModalDateKey] = useState<string | null>(null);
  const [isSummaryOpen, setIsSummaryOpen] = useState(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);

  // Undo Delete Toast + Cloud Error Toast
  const [deletedUndo, setDeletedUndo] = useState<Expense | null>(null);
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);

  const pendingPatchRef = useRef<
    Map<string, { timer: number; patch: { title?: string; amount?: number } }>
  >(new Map());
  const tempIdMapRef = useRef<Map<string, string>>(new Map());

  const isCloudMode = Boolean(authUser);

  // Persist local expenses when in guest mode
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(localExpenses));
    } catch {
      // Ignore storage errors
    }
  }, [localExpenses]);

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

  const showCloudNotice = useCallback((msg: string) => {
    setCloudNotice(msg);
  }, []);

  useEffect(() => {
    if (!cloudNotice) return;
    const timer = window.setTimeout(() => setCloudNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [cloudNotice]);

  const refreshCloudExpenses = useCallback(
    async (tokenOverride?: string | null) => {
      setIsSyncingCloud(true);
      try {
        const res = await fetchExpenses(tokenOverride ?? authToken);
        setCloudExpenses(res.expenses);
        setPartner(res.partner);
        if (!res.partner) {
          setOwnerFilter('mine');
        }
      } finally {
        setIsSyncingCloud(false);
      }
    },
    [authToken],
  );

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

  const handleManualSyncLocal = useCallback(async (): Promise<number> => {
    const syncRes = await syncLocalExpensesApi(localExpenses, authToken);
    setCloudExpenses(syncRes.expenses);
    setPartner(syncRes.partner);
    return syncRes.syncedCount;
  }, [authToken, localExpenses]);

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
    (dateKey: string, title: string, amount: number) => {
      if (!isCloudMode) {
        const newItem: Expense = {
          id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: dateKey,
          title,
          amount,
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
        userId: authUser?.id,
        ownerName: authUser?.username,
        isMine: true,
      };
      setCloudExpenses((prev) => [...prev, optimistic]);

      void createExpenseApi({ date: dateKey, title, amount }, authToken)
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
    [authToken, authUser, isCloudMode, ownerFilter, partner, showCloudNotice],
  );

  const handleUpdateRow = useCallback(
    (id: string, patch: { title?: string; amount?: number }) => {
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

    handleAddRow(restored.date, restored.title || '未命名', restored.amount);
  }, [deletedUndo, handleAddRow, isCloudMode]);

  useEffect(() => {
    if (!deletedUndo) return;
    const timer = window.setTimeout(() => {
      setDeletedUndo(null);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [deletedUndo]);

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#0F172A] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <main className="flex-1 w-full">
        <MonthCalendar
          year={activeYm.year}
          monthIndex={activeYm.monthIndex}
          direction={monthDirection}
          displayMode={calendarDisplayMode}
          todayKey={todayKey}
          expenses={filteredExpenses}
          username={authUser?.username}
          partnerName={partner?.username}
          ownerFilter={ownerFilter}
          isSyncingCloud={isSyncingCloud}
          onChangeOwnerFilter={setOwnerFilter}
          onOpenAccountModal={() => setIsAccountModalOpen(true)}
          onRefreshCloud={() => void refreshCloudExpenses()}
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
        onClose={() => setIsSummaryOpen(false)}
      />

      <AccountSyncModal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
        user={authUser}
        partner={partner}
        localExpenseCount={localExpenses.length}
        onLogin={handleLogin}
        onRegister={handleRegister}
        onManualSyncLocal={handleManualSyncLocal}
        onCreatePairCode={handleCreatePairCode}
        onJoinPairCode={handleJoinPairCode}
        onUnpairPartner={handleUnpairPartner}
        onRefreshCloud={() => refreshCloudExpenses()}
        onLogout={handleLogout}
      />

      {/* Undo Toast */}
      {deletedUndo && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-3 rounded-xl bg-slate-900 text-white text-xs sm:text-sm shadow-lg"
        >
          <span className="truncate max-w-[200px] sm:max-w-xs">
            已删除「{deletedUndo.title || '未命名'}」
          </span>
          <button
            type="button"
            onClick={handleUndoDelete}
            className="inline-flex items-center gap-1 font-semibold text-teal-300 whitespace-nowrap shrink-0"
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
