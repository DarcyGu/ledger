/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { DayDetailModal } from './components/DayDetailModal';
import { MonthCalendar, type CalendarDisplayMode } from './components/MonthCalendar';
import { MonthSummaryModal } from './components/MonthSummaryModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { SEED_EXPENSES } from './data/seedExpenses';
import type { Expense } from './types/expense';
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

  const [expenses, setExpenses] = useState<Expense[]>(loadInitialExpenses);
  const [calendarDisplayMode, setCalendarDisplayMode] =
    useState<CalendarDisplayMode>('calendar');
  const [activeYm, setActiveYm] = useState<{ year: number; monthIndex: number }>({
    year: todayDate.getFullYear(),
    monthIndex: todayDate.getMonth(),
  });
  const [monthDirection, setMonthDirection] = useState<number>(1);
  const [modalDateKey, setModalDateKey] = useState<string | null>(null);
  const [isSummaryOpen, setIsSummaryOpen] = useState(false);

  // Undo Delete Toast State
  const [deletedUndo, setDeletedUndo] = useState<Expense | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(expenses));
    } catch {
      // Ignore storage errors
    }
  }, [expenses]);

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
      const newItem: Expense = {
        id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: dateKey,
        title,
        amount,
      };
      setExpenses((prev) => [...prev, newItem]);
    },
    [],
  );

  const handleUpdateRow = useCallback(
    (id: string, patch: { title?: string; amount?: number }) => {
      setExpenses((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const handleDeleteRow = useCallback((expense: Expense) => {
    setExpenses((prev) => prev.filter((item) => item.id !== expense.id));
    setDeletedUndo(expense);
  }, []);

  const handleUndoDelete = useCallback(() => {
    if (!deletedUndo) return;
    setExpenses((prev) => [...prev, deletedUndo]);
    setDeletedUndo(null);
  }, [deletedUndo]);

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
          expenses={expenses}
          onChangeDisplayMode={setCalendarDisplayMode}
          onChangeMonth={handleChangeMonth}
          onJumpToCurrentMonth={handleJumpToCurrentMonth}
          onSelectDate={handleOpenDayModal}
          onOpenMonthSummary={() => setIsSummaryOpen(true)}
        />
      </main>

      <DayDetailModal
        dateKey={modalDateKey}
        expenses={expenses}
        onClose={() => setModalDateKey(null)}
        onAddRow={handleAddRow}
        onUpdateRow={handleUpdateRow}
        onDeleteRow={handleDeleteRow}
      />

      <MonthSummaryModal
        isOpen={isSummaryOpen}
        year={activeYm.year}
        monthIndex={activeYm.monthIndex}
        expenses={expenses}
        onClose={() => setIsSummaryOpen(false)}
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
      <OfflineIndicator />
    </div>
  );
}
