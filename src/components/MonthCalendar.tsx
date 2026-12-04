import React, { useMemo, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'motion/react';
import {
  BarChart3,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  List,
} from 'lucide-react';
import type { Expense, OwnerFilter } from '../types/expense';
import { getExpenseCnyAmount } from '../utils/currency';
import { isNoSpendExpense, type PartnerStreak } from '../utils/streak';
import { IosUserIcon, MiniSparkIcon } from './IosIcons';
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
  audToCnyRate: number;
  username?: string;
  avatarUrl?: string | null;
  partnerName?: string;
  ownerFilter?: OwnerFilter;
  partnerStreak?: PartnerStreak;
  onChangeOwnerFilter?: (filter: OwnerFilter) => void;
  onOpenSettings?: () => void;
  onOpenStreak?: () => void;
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
  audToCnyRate,
  username,
  avatarUrl,
  partnerName,
  ownerFilter = 'mine',
  partnerStreak,
  onChangeOwnerFilter,
  onOpenSettings,
  onOpenStreak,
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

  const { dailyTotals, noSpendDates, monthTotal, monthDayGroups } = useMemo(() => {
    const map = new Map<string, number>();
    const noSpendSet = new Set<string>();
    const regularCountMap = new Map<string, number>();
    const groupMap = new Map<string, { total: number; items: Expense[] }>();
    let mTotal = 0;

    for (const item of expenses) {
      if (isNoSpendExpense(item)) {
        noSpendSet.add(item.date);
      } else {
        regularCountMap.set(item.date, (regularCountMap.get(item.date) ?? 0) + 1);
      }
      const cnyAmount = getExpenseCnyAmount(item, audToCnyRate);
      map.set(item.date, (map.get(item.date) ?? 0) + cnyAmount);
      if (item.date.startsWith(monthKeyPrefix)) {
        mTotal += cnyAmount;
        const existing = groupMap.get(item.date);
        if (existing) {
          existing.total += cnyAmount;
          existing.items.push(item);
        } else {
          groupMap.set(item.date, { total: cnyAmount, items: [item] });
        }
      }
    }

    for (const dateKey of Array.from(noSpendSet)) {
      if ((regularCountMap.get(dateKey) ?? 0) > 0) {
        noSpendSet.delete(dateKey);
      }
    }

    const sortedGroups = Array.from(groupMap.entries())
      .map(([dateKey, data]) => ({
        dateKey,
        total: Math.round(data.total * 100) / 100,
        items: data.items,
      }))
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

    return {
      dailyTotals: map,
      noSpendDates: noSpendSet,
      monthTotal: Math.round(mTotal * 100) / 100,
      monthDayGroups: sortedGroups,
    };
  }, [audToCnyRate, expenses, monthKeyPrefix]);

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
      className="w-full flex-1 min-h-0 bg-white flex flex-col overflow-hidden"
    >
      {/* iOS Translucent Top Navigation Bar */}
      <header className="shrink-0 z-30 bg-white/85 backdrop-blur-xl pt-[var(--safe-top)] hairline-b">
        <div className="flex items-center justify-between gap-2 px-3 sm:px-6 h-12 sm:h-13">
          <div className="flex items-center gap-1 min-w-0">
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => onChangeMonth(-1)}
                aria-label="上个月"
                className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-700 active:scale-95 transition-transform"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <h1 className="text-[17px] sm:text-lg font-semibold tracking-tight text-slate-900 whitespace-nowrap px-0.5">
                {formatChineseMonth(year, monthIndex)}
              </h1>
              <button
                type="button"
                onClick={() => onChangeMonth(1)}
                aria-label="下个月"
                className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-700 active:scale-95 transition-transform"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>

            {!isViewingCurrentMonth && (
              <button
                type="button"
                onClick={onJumpToCurrentMonth}
                className="min-h-[30px] px-2.5 text-xs font-medium text-slate-900 bg-slate-100 rounded-lg whitespace-nowrap shrink-0 active:opacity-75"
              >
                本月
              </button>
            )}
          </div>

          {/* Top-Right: User Avatar or iOS User Icon */}
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="账号与设置"
              className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full active:scale-95 transition-transform shrink-0"
            >
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt="用户头像"
                  className="w-7 h-7 rounded-full object-cover ring-1 ring-slate-200/80"
                />
              ) : (
                <IosUserIcon className="w-7 h-7 text-slate-400" />
              )}
            </button>
          )}
        </div>
      </header>

      {/* Toolbar Row: Segmented View Switcher + Monthly Report + Monthly Total */}
      <div className="shrink-0 flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6 py-2 hairline-b bg-white">
        <div className="flex items-center gap-2">
          {/* iOS Segmented Control */}
          <div
            role="tablist"
            aria-label="视图切换"
            className="flex items-center gap-0.5 p-0.5 bg-slate-100/90 rounded-[10px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={displayMode === 'calendar'}
              onClick={() => onChangeDisplayMode('calendar')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] text-xs font-medium whitespace-nowrap shrink-0 transition-all ${
                displayMode === 'calendar'
                  ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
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
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] text-xs font-medium whitespace-nowrap shrink-0 transition-all ${
                displayMode === 'list'
                  ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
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
            className="min-h-[32px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-slate-100/90 text-slate-900 text-xs font-medium whitespace-nowrap shrink-0 active:bg-slate-200 transition-colors"
          >
            <BarChart3 className="w-3.5 h-3.5 text-slate-900" />
            <span>月报</span>
          </button>
        </div>

        {/* Monthly Total */}
        <div className="text-right shrink-0">
          <div className="text-[11px] text-slate-400 leading-tight">
            {partnerName
              ? ownerFilter === 'partner'
                ? partnerName
                : '我的'
              : '本月'}
          </div>
          <div className="font-num text-base sm:text-xl font-bold tracking-tight text-slate-900 leading-tight">
            {formatCurrencyExact(monthTotal)}
          </div>
        </div>
      </div>

      {/* Paired Two-Person Filter Strip */}
      {partnerName && onChangeOwnerFilter && (
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-6 py-1.5 hairline-b bg-white">
          <div className="flex items-center gap-2 min-w-0">
            <div
              role="tablist"
              aria-label="账单归属"
              className="flex items-center gap-0.5 p-0.5 bg-slate-100/90 rounded-[10px] shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={ownerFilter === 'mine'}
                onClick={() => onChangeOwnerFilter('mine')}
                className={`min-h-[30px] px-3.5 rounded-[8px] text-xs font-medium whitespace-nowrap shrink-0 transition-all ${
                  ownerFilter === 'mine'
                    ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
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
                className={`min-h-[30px] px-3.5 rounded-[8px] text-xs font-medium whitespace-nowrap shrink-0 transition-all ${
                  ownerFilter === 'partner'
                    ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
                    : 'text-slate-500'
                }`}
              >
                {partnerName}
              </button>
            </div>

            {partnerStreak && partnerStreak.days > 0 && (
              <button
                type="button"
                onClick={onOpenStreak}
                aria-label={`双人连续记录 ${partnerStreak.days} 天`}
                className={`min-h-[30px] inline-flex items-center gap-0.5 px-1 text-xs font-num font-semibold active:opacity-70 active:scale-95 transition-all shrink-0 ${
                  partnerStreak.status === 'active'
                    ? 'text-orange-500'
                    : 'text-slate-400'
                }`}
              >
                <MiniSparkIcon
                  lit={partnerStreak.status === 'active'}
                  className="w-4 h-4 shrink-0"
                />
                <span>{partnerStreak.days}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mode 1: Calendar Grid (iOS Calendar Style - Locked Single Screen) */}
      {displayMode === 'calendar' ? (
        <>
          <div className="shrink-0 grid grid-cols-7 hairline-b bg-white">
            {weekdayHeaders.map((wd) => (
              <div
                key={wd}
                className="py-1.5 text-center text-[11px] sm:text-xs font-medium text-slate-400"
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="relative flex-1 min-h-0 overflow-x-hidden overflow-y-auto no-scrollbar overscroll-y-contain touch-pan-y select-none bg-white">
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
                className="grid grid-cols-7 bg-white cursor-grab active:cursor-grabbing"
              >
                {cells.map((cell, index) => {
                  const isLastRow = index >= cells.length - 7;

                  if (!cell.inCurrentMonth) {
                    return (
                      <div
                        key={cell.dateKey}
                        aria-hidden="true"
                        className={`relative min-h-[64px] sm:min-h-[84px] bg-white ${
                          isLastRow ? '' : 'hairline-b'
                        }`}
                      />
                    );
                  }

                  const total = dailyTotals.get(cell.dateKey) ?? 0;
                  const isFuture = cell.dateKey > todayKey;

                  return (
                    <button
                      key={cell.dateKey}
                      type="button"
                      disabled={isFuture}
                      onClick={() => {
                        if (isFuture || isDraggingRef.current) return;
                        onSelectDate(cell.dateKey);
                      }}
                      aria-label={
                        isFuture
                          ? `${cell.dateKey}，未来日期不可编辑`
                          : `${cell.dateKey}，${total.toFixed(2)} 元`
                      }
                      className={`relative flex flex-col items-center justify-start min-h-[64px] sm:min-h-[84px] pt-2 pb-2 sm:py-2.5 px-0.5 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 bg-white ${
                        isLastRow ? '' : 'hairline-b'
                      } ${isFuture ? 'cursor-default' : 'active:bg-slate-50'}`}
                    >
                      <span
                        className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full inline-flex items-center justify-center font-num text-[15px] sm:text-base font-semibold leading-none ${
                          cell.isToday
                            ? 'bg-emerald-500 text-white'
                            : isFuture
                              ? 'text-slate-300'
                              : 'text-slate-800'
                        }`}
                      >
                        {cell.day}
                      </span>

                      <div className="mt-1.5 w-full min-h-[14px] flex items-center justify-center">
                        {!isFuture &&
                          (total > 0 ? (
                            <>
                              <span className="sm:hidden font-num text-[11px] font-semibold tracking-tighter leading-none whitespace-nowrap text-emerald-600">
                                {formatCalendarNumber(total, true)}
                              </span>
                              <span className="hidden sm:inline font-num text-xs font-semibold tracking-tight leading-none whitespace-nowrap text-emerald-600">
                                {formatCalendarNumber(total, false)}
                              </span>
                            </>
                          ) : (
                            noSpendDates.has(cell.dateKey) && (
                              <span className="text-[10px] sm:text-[11px] font-medium leading-none whitespace-nowrap text-slate-400">
                                无消费
                              </span>
                            )
                          ))}
                      </div>
                    </button>
                  );
                })}
              </motion.div>
            </AnimatePresence>
          </div>
        </>
      ) : (
        /* Mode 2: Internal-Scrolling Memo List */
        <div className="relative flex-1 min-h-0 overflow-x-hidden overflow-y-auto overscroll-y-contain touch-pan-y select-none bg-white pb-[calc(env(safe-area-inset-bottom,0px)+84px)]">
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
              className="cursor-grab active:cursor-grabbing"
            >
              {monthDayGroups.length === 0 ? (
                <div className="px-6 py-14 text-center text-xs text-slate-400">
                  暂无记录
                </div>
              ) : (
                <div>
                  {monthDayGroups.map((day) => {
                    const isToday = day.dateKey === todayKey;
                    const isFuture = day.dateKey > todayKey;

                    return (
                      <div
                        key={day.dateKey}
                        onClick={() => {
                          if (isFuture || isDraggingRef.current) return;
                          onSelectDate(day.dateKey);
                        }}
                        className={`w-full text-left ${
                          isFuture
                            ? 'cursor-default opacity-60'
                            : 'cursor-pointer active:bg-slate-50'
                        }`}
                      >
                        {/* Header row: Date + Total merged on one line with full-width gray background */}
                        <div className="px-4 sm:px-6 py-1.5 bg-slate-100/90 flex items-center justify-between font-num text-[11px] sm:text-xs font-semibold text-slate-800">
                          <div className="flex items-center gap-1.5">
                            <span>
                              {formatChineseShortDate(day.dateKey)} {getWeekdayLabel(day.dateKey)}
                            </span>
                            {isToday && (
                              <span className="text-[10px] font-semibold text-emerald-600">
                                今天
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-slate-900 font-num">
                            ¥{formatMemoAmount(day.total)}
                          </div>
                        </div>

                        {/* Items row / No-spend indicator */}
                        {day.items.every(isNoSpendExpense) ? (
                          <div className="px-4 sm:px-6 py-2 text-xs text-slate-400 bg-white">
                            无消费
                          </div>
                        ) : (
                          <div className="px-4 sm:px-6 py-2 font-num text-xs text-slate-600 leading-relaxed break-words flex flex-wrap gap-x-2.5 gap-y-1 bg-white">
                            {day.items
                              .filter((item) => !isNoSpendExpense(item))
                              .map((item) => {
                                const cnyAmount = getExpenseCnyAmount(item, audToCnyRate);
                                return (
                                  <span key={item.id} className="inline-flex items-center gap-1">
                                    <span className="text-slate-800">{item.title}</span>
                                    <span className="text-slate-500">{formatMemoAmount(cnyAmount)}</span>
                                  </span>
                                );
                              })}
                          </div>
                        )}
                      </div>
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
