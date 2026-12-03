import React, { useMemo, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'motion/react';
import {
  BarChart3,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  List,
  RefreshCw,
  User,
} from 'lucide-react';
import type { Expense, OwnerFilter } from '../types/expense';
import {
  formatCalendarNumber,
  formatChineseMonth,
  formatChineseShortDate,
  formatCurrencyExact,
  getMonthGrid,
  getMonthKey,
  getWeekdayHeaders,
  getWeekdayLabel,
} from '../utils/date';

export type CalendarDisplayMode = 'calendar' | 'list';

interface MonthCalendarProps {
  year: number;
  monthIndex: number;
  direction: number;
  displayMode: CalendarDisplayMode;
  todayKey: string;
  expenses: Expense[];
  username?: string;
  partnerName?: string;
  ownerFilter?: OwnerFilter;
  isSyncingCloud?: boolean;
  onChangeOwnerFilter?: (filter: OwnerFilter) => void;
  onOpenAccountModal?: () => void;
  onRefreshCloud?: () => void;
  onChangeDisplayMode: (mode: CalendarDisplayMode) => void;
  onChangeMonth: (delta: number) => void;
  onJumpToCurrentMonth: () => void;
  onSelectDate: (dateKey: string) => void;
  onOpenMonthSummary: () => void;
}

const SWIPE_DISTANCE_THRESHOLD = 52;
const SWIPE_VELOCITY_THRESHOLD = 320;

function formatMemoAmount(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

export const MonthCalendar: React.FC<MonthCalendarProps> = ({
  year,
  monthIndex,
  direction,
  displayMode,
  todayKey,
  expenses,
  username,
  partnerName,
  ownerFilter = 'mine',
  isSyncingCloud = false,
  onChangeOwnerFilter,
  onOpenAccountModal,
  onRefreshCloud,
  onChangeDisplayMode,
  onChangeMonth,
  onJumpToCurrentMonth,
  onSelectDate,
  onOpenMonthSummary,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const isDraggingRef = useRef(false);
  const weekdayHeaders = useMemo(() => getWeekdayHeaders(), []);

  const cells = useMemo(
    () => getMonthGrid(year, monthIndex, todayKey),
    [year, monthIndex, todayKey],
  );

  const monthKeyPrefix = getMonthKey(year, monthIndex);

  const { dailyTotals, monthTotal, monthDayGroups } = useMemo(() => {
    const map = new Map<string, number>();
    const groupMap = new Map<string, { total: number; items: Expense[] }>();
    let mTotal = 0;

    for (const item of expenses) {
      map.set(item.date, (map.get(item.date) ?? 0) + item.amount);
      if (item.date.startsWith(monthKeyPrefix)) {
        mTotal += item.amount;
        const existing = groupMap.get(item.date);
        if (existing) {
          existing.total += item.amount;
          existing.items.push(item);
        } else {
          groupMap.set(item.date, { total: item.amount, items: [item] });
        }
      }
    }

    const sortedGroups = Array.from(groupMap.entries())
      .map(([dateKey, data]) => ({
        dateKey,
        total: data.total,
        items: data.items,
      }))
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

    return { dailyTotals: map, monthTotal: mTotal, monthDayGroups: sortedGroups };
  }, [expenses, monthKeyPrefix]);

  const todayDate = useMemo(() => {
    const [y, m] = todayKey.split('-').map(Number);
    return { year: y, monthIndex: m - 1 };
  }, [todayKey]);

  const isViewingCurrentMonth =
    year === todayDate.year && monthIndex === todayDate.monthIndex;

  const monthKey = `${year}-${monthIndex}`;

  const handleDragStart = () => {
    isDraggingRef.current = true;
  };

  const handleDragEnd = (
    _event: MouseEvent | TouchEvent | PointerEvent,
    info: PanInfo,
  ) => {
    window.setTimeout(() => {
      isDraggingRef.current = false;
    }, 60);

    if (
      info.offset.x < -SWIPE_DISTANCE_THRESHOLD ||
      info.velocity.x < -SWIPE_VELOCITY_THRESHOLD
    ) {
      onChangeMonth(1);
    } else if (
      info.offset.x > SWIPE_DISTANCE_THRESHOLD ||
      info.velocity.x > SWIPE_VELOCITY_THRESHOLD
    ) {
      onChangeMonth(-1);
    }
  };

  const slideVariants = {
    enter: (dir: number) => ({
      x: prefersReducedMotion ? 0 : dir >= 0 ? 48 : -48,
      opacity: 0,
    }),
    center: {
      x: 0,
      opacity: 1,
    },
    exit: (dir: number) => ({
      x: prefersReducedMotion ? 0 : dir >= 0 ? -48 : 48,
      opacity: 0,
    }),
  };

  return (
    <section
      aria-label="月度记账视图"
      className="w-full min-h-screen bg-white flex flex-col"
    >
      {/* Header: Month Switcher + Top-Right Account + Mode Toggle + Monthly Total */}
      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-2.5 px-3 sm:px-6 py-3.5 sm:py-4 border-b border-slate-100">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => onChangeMonth(-1)}
              aria-label="上个月"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 active:scale-95 transition-transform"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap px-1">
              {formatChineseMonth(year, monthIndex)}
            </h1>
            <button
              type="button"
              onClick={() => onChangeMonth(1)}
              aria-label="下个月"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 active:scale-95 transition-transform"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          {!isViewingCurrentMonth && (
            <button
              type="button"
              onClick={onJumpToCurrentMonth}
              className="min-h-[30px] px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg whitespace-nowrap shrink-0"
            >
              回到本月
            </button>
          )}
        </div>

        {/* Top-Right: Account Icon Button */}
        {onOpenAccountModal && (
          <div className="order-2 sm:order-3 shrink-0">
            <button
              type="button"
              onClick={onOpenAccountModal}
              aria-label={username ? `账号 ${username}，云同步与共享设置` : '账号与云同步设置'}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 active:scale-95 transition-transform"
            >
              <User
                className={`w-5 h-5 ${
                  username ? 'text-emerald-700' : 'text-slate-600'
                }`}
              />
            </button>
          </div>
        )}

        <div className="order-3 sm:order-2 w-full sm:w-auto sm:flex-1 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2">
            {/* Calendar / List Segmented Toggle */}
            <div
              role="tablist"
              aria-label="显示模式切换"
              className="flex items-center gap-0.5 p-1 bg-slate-100 rounded-xl"
            >
              <button
                type="button"
                role="tab"
                aria-selected={displayMode === 'calendar'}
                onClick={() => onChangeDisplayMode('calendar')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                  displayMode === 'calendar'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5" />
                <span>日历</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={displayMode === 'list'}
                onClick={() => onChangeDisplayMode('list')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                  displayMode === 'list'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>列表</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenMonthSummary}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-medium whitespace-nowrap shrink-0 active:scale-[0.98] transition-transform"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>AI总结</span>
            </button>
          </div>

          {/* Monthly Total */}
          <div className="text-right shrink-0">
            <div className="text-[11px] text-slate-500 leading-tight">
              {partnerName
                ? ownerFilter === 'partner'
                  ? `${partnerName}本月总计`
                  : '我的本月总计'
                : '本月总计'}
            </div>
            <div className="font-num text-base sm:text-xl font-bold tracking-tight text-slate-900 leading-tight">
              {formatCurrencyExact(monthTotal)}
            </div>
          </div>
        </div>
      </div>

      {/* Paired Two-Person Filter Strip */}
      {partnerName && onChangeOwnerFilter && (
        <div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-2 border-b border-slate-100 bg-slate-50/50">
          <div
            role="tablist"
            aria-label="账单归属筛选"
            className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-xl"
          >
            <button
              type="button"
              role="tab"
              aria-selected={ownerFilter === 'mine'}
              onClick={() => onChangeOwnerFilter('mine')}
              className={`min-h-[32px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                ownerFilter === 'mine'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              我的
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={ownerFilter === 'partner'}
              onClick={() => onChangeOwnerFilter('partner')}
              className={`min-h-[32px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                ownerFilter === 'partner'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              {partnerName}
            </button>
          </div>

          {onRefreshCloud && (
            <button
              type="button"
              disabled={isSyncingCloud}
              onClick={onRefreshCloud}
              aria-label="刷新双人账单"
              className="min-h-[32px] inline-flex items-center gap-1 px-2.5 rounded-lg text-xs text-slate-600 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCloud ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
          )}
        </div>
      )}

      {/* Mode 1: Calendar Grid */}
      {displayMode === 'calendar' ? (
        <>
          <div className="grid grid-cols-7 border-b border-slate-100 bg-slate-50/60">
            {weekdayHeaders.map((wd, idx) => (
              <div
                key={wd}
                className={`py-2.5 text-center text-xs font-medium ${
                  idx >= 5 ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="relative overflow-hidden touch-pan-y select-none">
            <AnimatePresence mode="popLayout" initial={false} custom={direction}>
              <motion.div
                key={monthKey}
                custom={direction}
                variants={slideVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{
                  duration: prefersReducedMotion ? 0 : 0.22,
                  ease: [0.16, 1, 0.3, 1],
                }}
                drag="x"
                dragConstraints={{ left: 0, right: 0 }}
                dragElastic={0.2}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                className="grid grid-cols-7 divide-x divide-y divide-slate-100 border-b border-slate-100 cursor-grab active:cursor-grabbing"
              >
                {cells.map((cell) => {
                  const total = dailyTotals.get(cell.dateKey) ?? 0;

                  return (
                    <button
                      key={cell.dateKey}
                      type="button"
                      onClick={() => {
                        if (isDraggingRef.current) return;
                        onSelectDate(cell.dateKey);
                      }}
                      aria-label={`${cell.dateKey}，当日总计 ${total.toFixed(2)} 元`}
                      className={`relative flex flex-col justify-between min-h-[76px] sm:min-h-[104px] p-2 sm:p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-900 ${
                        !cell.inCurrentMonth
                          ? 'bg-slate-50/50 text-slate-300'
                          : cell.isToday
                            ? 'bg-slate-900 text-white'
                            : 'bg-white text-slate-900'
                      }`}
                    >
                      <div className="flex items-center justify-between w-full gap-1">
                        <span
                          className={`font-num text-xs sm:text-sm font-semibold leading-none ${
                            !cell.inCurrentMonth
                              ? 'text-slate-300'
                              : cell.isToday
                                ? 'text-white'
                                : cell.isWeekend
                                  ? 'text-slate-500'
                                  : 'text-slate-800'
                          }`}
                        >
                          {cell.day}
                        </span>
                        {cell.isToday && (
                          <span className="text-[10px] font-medium leading-none text-slate-300">
                            今天
                          </span>
                        )}
                      </div>

                      <div className="mt-auto pt-2 w-full">
                        {total > 0 ? (
                          <>
                            <div
                              className={`sm:hidden font-num text-[10px] font-semibold tracking-tight truncate ${
                                !cell.inCurrentMonth
                                  ? 'text-emerald-800/35'
                                  : cell.isToday
                                    ? 'text-emerald-400'
                                    : 'text-emerald-800'
                              }`}
                            >
                              {formatCalendarNumber(total, true)}
                            </div>
                            <div
                              className={`hidden sm:block font-num text-xs sm:text-sm font-semibold tracking-tight truncate ${
                                !cell.inCurrentMonth
                                  ? 'text-emerald-800/35'
                                  : cell.isToday
                                    ? 'text-emerald-400'
                                    : 'text-emerald-800'
                              }`}
                            >
                              {formatCalendarNumber(total, false)}
                            </div>
                          </>
                        ) : (
                          <div
                            className={`font-num text-[10px] sm:text-xs leading-none ${
                              !cell.inCurrentMonth
                                ? 'text-transparent'
                                : cell.isToday
                                  ? 'text-slate-500'
                                  : 'text-slate-300'
                            }`}
                          >
                            0
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </motion.div>
            </AnimatePresence>
          </div>
        </>
      ) : (
        /* Mode 2: Compact Memo-Style List (6-7 days visible per screen) */
        <div className="relative overflow-hidden touch-pan-y select-none">
          <AnimatePresence mode="popLayout" initial={false} custom={direction}>
            <motion.div
              key={`${monthKey}-list`}
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{
                duration: prefersReducedMotion ? 0 : 0.22,
                ease: [0.16, 1, 0.3, 1],
              }}
              drag="x"
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.2}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              className="border-b border-slate-100 cursor-grab active:cursor-grabbing"
            >
              {monthDayGroups.length === 0 ? (
                <div className="px-6 py-12 text-center text-xs text-slate-400">
                  本月暂无记录，切换回日历点击任意日期即可记账
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {monthDayGroups.map((day) => {
                    const isToday = day.dateKey === todayKey;

                    return (
                      <button
                        key={day.dateKey}
                        type="button"
                        onClick={() => {
                          if (isDraggingRef.current) return;
                          onSelectDate(day.dateKey);
                        }}
                        className="w-full text-left pt-2 pb-[5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-900"
                      >
                        {/* Line 1: Date (slightly larger & bold, unified font-num) */}
                        <div className="px-4 sm:px-6 font-num text-[13px] sm:text-sm font-bold text-slate-900 leading-tight">
                          {formatChineseShortDate(day.dateKey)} {getWeekdayLabel(day.dateKey)}
                          {isToday && (
                            <span className="ml-1.5 text-[11px] font-semibold text-emerald-800">
                              今天
                            </span>
                          )}
                        </div>

                        {/* Line 2: All items merged on one line separated by space (unified font-num) */}
                        <div className="px-4 sm:px-6 mt-0.5 pb-1.5 font-num text-xs text-slate-600 leading-snug break-words flex flex-wrap gap-x-2 gap-y-0.5">
                          {day.items.map((item) => (
                            <span key={item.id}>
                              {item.title}
                              {formatMemoAmount(item.amount)}
                            </span>
                          ))}
                        </div>

                        {/* Line 3: Daily Total with gray background behind text only */}
                        <div className="px-4 sm:px-6">
                          <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100/90 text-xs font-num font-semibold text-slate-900 leading-tight">
                            合计 {formatMemoAmount(day.total)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      )}
    </section>
  );
};
