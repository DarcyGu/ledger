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
  selectedDateKey: string | null;
  expenses: Expense[];
  audToCnyRate: number;
  avatarUrl?: string | null;
  partnerName?: string;
  ownerFilter?: OwnerFilter;
  partnerStreak?: PartnerStreak;
  isSummaryOpen?: boolean;
  onChangeOwnerFilter?: (filter: OwnerFilter) => void;
  onOpenSettings?: () => void;
  onOpenStreak?: () => void;
  onChangeDisplayMode: (mode: CalendarDisplayMode) => void;
  onChangeMonth: (delta: number) => void;
  onSelectDate: (dateKey: string) => void;
  onOpenMonthSummary: () => void;
  detailPanel?: React.ReactNode;
}

const SWIPE_DISTANCE_THRESHOLD = 52;
const SWIPE_VELOCITY_THRESHOLD = 320;

function formatMemoAmount(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return String(rounded);
}

function getHeatmapGreenClass(total: number, maxDailyTotal: number): string {
  if (total <= 0) return '';
  const ratio = maxDailyTotal > 0 ? total / maxDailyTotal : 1;
  if (ratio > 0.75) {
    return 'bg-emerald-500 text-white';
  }
  if (ratio > 0.5) {
    return 'bg-emerald-400/80 text-emerald-950';
  }
  if (ratio > 0.25) {
    return 'bg-emerald-200 text-emerald-950';
  }
  return 'bg-emerald-100 text-emerald-900';
}

export const MonthCalendar: React.FC<MonthCalendarProps> = ({
  year,
  monthIndex,
  direction,
  displayMode,
  todayKey,
  selectedDateKey,
  expenses,
  audToCnyRate,
  avatarUrl,
  partnerName,
  ownerFilter = 'mine',
  partnerStreak,
  isSummaryOpen = false,
  onChangeOwnerFilter,
  onOpenSettings,
  onOpenStreak,
  onChangeDisplayMode,
  onChangeMonth,
  onSelectDate,
  onOpenMonthSummary,
  detailPanel,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const isDraggingRef = useRef(false);
  const weekdayHeaders = useMemo(() => getWeekdayHeaders(), []);
  const currentYear = Number(todayKey.slice(0, 4));

  const cells = useMemo(
    () => getMonthGrid(year, monthIndex, todayKey),
    [year, monthIndex, todayKey],
  );

  const monthKeyPrefix = getMonthKey(year, monthIndex);

  const { dailyTotals, noSpendDates, monthTotal, monthMaxDailyTotal, monthDayGroups } =
    useMemo(() => {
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

      let maxDaySpend = 0;
      for (const [dateKey, total] of map.entries()) {
        if (dateKey.startsWith(monthKeyPrefix) && total > maxDaySpend) {
          maxDaySpend = total;
        }
      }

      const sortedGroups = Array.from(groupMap.entries())
        .map(([dateKey, data]) => ({
          dateKey,
          total: Math.round(data.total * 100) / 100,
          items: data.items,
        }))
        .sort((a, b) => b.dateKey.localeCompare(a.dateKey));

      return {
        dailyTotals: map,
        noSpendDates: noSpendSet,
        monthTotal: Math.round(mTotal * 100) / 100,
        monthMaxDailyTotal: maxDaySpend,
        monthDayGroups: sortedGroups,
      };
    }, [audToCnyRate, expenses, monthKeyPrefix]);

  const monthKey = `${year}-${monthIndex}`;
  const monthLabel = formatChineseMonth(year, monthIndex, currentYear);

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
      x: prefersReducedMotion ? 0 : dir >= 0 ? 40 : -40,
      opacity: 0,
    }),
    center: {
      x: 0,
      opacity: 1,
    },
    exit: (dir: number) => ({
      x: prefersReducedMotion ? 0 : dir >= 0 ? -40 : 40,
      opacity: 0,
    }),
  };

  const showDetailCard = displayMode === 'calendar' && Boolean(detailPanel);

  return (
    <section
      aria-label="月度记账视图"
      className="w-full flex-1 flex flex-col"
    >
      {/* Compact Fixed Top Navigation Bar */}
      <header className="fixed top-0 inset-x-0 z-30 bg-[#1a1a22] pt-[env(safe-area-inset-top)]">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-2 px-3.5 sm:px-6 h-12 sm:h-13">
          <div className="flex items-center gap-1 min-w-0">
            {/* Icon-Only View Switcher (No Background, Active Highlight) */}
            <div
              role="tablist"
              aria-label="视图切换"
              className="flex items-center gap-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={displayMode === 'calendar'}
                aria-label="日历"
                title="日历"
                onClick={() => onChangeDisplayMode('calendar')}
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors active:opacity-70 shrink-0 ${
                  displayMode === 'calendar' ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                <CalendarDays className="w-[19px] h-[19px]" />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={displayMode === 'list'}
                aria-label="列表"
                title="列表"
                onClick={() => onChangeDisplayMode('list')}
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors active:opacity-70 shrink-0 ${
                  displayMode === 'list' ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                <List className="w-[19px] h-[19px]" />
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenMonthSummary}
              aria-label="月报"
              title="月报"
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors active:opacity-70 shrink-0 ${
                isSummaryOpen ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              <BarChart3 className="w-[19px] h-[19px]" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                aria-label="账号与设置"
                className="relative min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full active:scale-95 transition-transform shrink-0"
              >
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt="用户头像"
                    className="w-8 h-8 rounded-full object-cover ring-2 ring-[#fbfbfa] shadow-xs"
                  />
                ) : (
                  <IosUserIcon className="w-8 h-8 text-slate-400" />
                )}
              </button>
            )}
          </div>
        </div>
      </header>
      <div aria-hidden="true" className="pt-[env(safe-area-inset-top)] shrink-0">
        <div className="h-12 sm:h-13" />
      </div>

      {/* Main Content Canvas */}
      <div className="max-w-5xl mx-auto w-full px-3.5 sm:px-6 pt-0.5 pb-6 space-y-2.5 sm:space-y-3.5">
        {/* Monthly Overview + Two-Person Switcher + Streak Spark */}
        <div className="flex items-center justify-between gap-2 px-0.5">
          {partnerName && onChangeOwnerFilter ? (
            <div className="flex items-center gap-3 min-w-0">
              <div
                role="tablist"
                aria-label="账单归属"
                className="flex items-center gap-3 shrink-0"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={ownerFilter === 'mine'}
                  onClick={() => onChangeOwnerFilter('mine')}
                  className={`min-h-[36px] px-1 text-sm whitespace-nowrap shrink-0 transition-colors active:opacity-70 ${
                    ownerFilter === 'mine'
                      ? 'text-emerald-400 font-semibold'
                      : 'text-slate-400 font-medium'
                  }`}
                >
                  我的
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={ownerFilter === 'partner'}
                  onClick={() => onChangeOwnerFilter('partner')}
                  className={`min-h-[36px] px-1 text-sm whitespace-nowrap shrink-0 transition-colors active:opacity-70 ${
                    ownerFilter === 'partner'
                      ? 'text-emerald-400 font-semibold'
                      : 'text-slate-400 font-medium'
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
                  className={`min-h-[36px] inline-flex items-center gap-1 px-1 text-xs font-num font-semibold active:opacity-70 transition-opacity shrink-0 ${
                    partnerStreak.status === 'active'
                      ? 'text-amber-400'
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
          ) : (
            <div className="text-xs font-medium text-slate-400">
              {monthLabel}支出
            </div>
          )}

          <div className="text-right shrink-0">
            {partnerName && (
              <div className="text-[11px] text-slate-400 leading-tight">
                {ownerFilter === 'partner' ? `${partnerName} · 本月` : '我的 · 本月'}
              </div>
            )}
            <div className="font-num text-lg sm:text-2xl font-bold tracking-tight text-[#fbfbfa] leading-tight">
              {formatCurrencyExact(monthTotal)}
            </div>
          </div>
        </div>

        {/* Responsive Card Layout: Stacked Half-Height Calendar + Detail Card on Mobile, 2-Column on Desktop */}
        <div
          className={`grid grid-cols-1 gap-3 sm:gap-4 items-start ${
            showDetailCard ? 'lg:grid-cols-12' : ''
          }`}
        >
          {/* Card 1: Compact Calendar Card / Read-Only List Card */}
          <div className={showDetailCard ? 'lg:col-span-7' : 'w-full'}>
            <div className="bg-[#fbfbfa] rounded-3xl shadow-[0_8px_28px_rgba(0,0,0,0.24)] overflow-hidden">
              {/* Card 1 Header: Month Title + Right Chevrons */}
              <div className="flex items-center justify-between gap-2 px-4 sm:px-5 pt-3 pb-1">
                <div className="flex items-center gap-2 min-w-0">
                  <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
                    {monthLabel}
                  </h1>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onChangeMonth(-1)}
                    aria-label="上个月"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-slate-500 active:bg-slate-100 active:text-slate-800 transition-colors"
                  >
                    <ChevronLeft className="w-4.5 h-4.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeMonth(1)}
                    aria-label="下个月"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-slate-500 active:bg-slate-100 active:text-slate-800 transition-colors"
                  >
                    <ChevronRight className="w-4.5 h-4.5" />
                  </button>
                </div>
              </div>

              {displayMode === 'calendar' ? (
                <div className="px-2.5 sm:px-4 pb-2.5 pt-0.5">
                  {/* Weekday Strip */}
                  <div className="grid grid-cols-7 mb-0.5">
                    {weekdayHeaders.map((wd) => (
                      <div
                        key={wd}
                        className="py-1 text-center text-[11px] font-medium text-slate-400"
                      >
                        {wd}
                      </div>
                    ))}
                  </div>

                  {/* Compact Half-Screen Heatmap Calendar Grid */}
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
                        className="grid grid-cols-7 gap-y-0.5 sm:gap-y-1 py-1 px-0.5 cursor-grab active:cursor-grabbing"
                      >
                        {cells.map((cell) => {
                          if (!cell.inCurrentMonth) {
                            return (
                              <div
                                key={cell.dateKey}
                                aria-hidden="true"
                                className="min-h-[42px] sm:min-h-[48px]"
                              />
                            );
                          }

                          const total = dailyTotals.get(cell.dateKey) ?? 0;
                          const isFuture = cell.dateKey > todayKey;
                          const isSelected = cell.dateKey === selectedDateKey;
                          const isNoSpend = noSpendDates.has(cell.dateKey);

                          let tileStyle: string;
                          if (isFuture) {
                            tileStyle = 'bg-transparent text-slate-300';
                          } else if (total > 0) {
                            const heatClass = getHeatmapGreenClass(
                              total,
                              monthMaxDailyTotal,
                            );
                            const ringClass = isSelected
                              ? 'ring-2 ring-emerald-600 ring-offset-1'
                              : cell.isToday
                                ? 'ring-1.5 ring-emerald-500/80'
                                : '';
                            tileStyle = `${heatClass} ${ringClass}`.trim();
                          } else if (isSelected) {
                            tileStyle =
                              'bg-emerald-50 text-emerald-700 ring-2 ring-emerald-600 ring-offset-1';
                          } else if (cell.isToday) {
                            tileStyle =
                              'bg-emerald-50/70 text-emerald-700 ring-1.5 ring-emerald-500/75';
                          } else if (isNoSpend) {
                            tileStyle = 'bg-slate-100 text-slate-500';
                          } else {
                            tileStyle = 'bg-slate-100/70 text-slate-800';
                          }

                          return (
                            <button
                              key={cell.dateKey}
                              type="button"
                              disabled={isFuture}
                              onClick={() => {
                                if (isFuture || isDraggingRef.current) return;
                                onSelectDate(cell.dateKey);
                              }}
                              aria-pressed={isSelected}
                              aria-label={
                                isFuture
                                  ? `${cell.dateKey}，未来日期不可编辑`
                                  : `${cell.dateKey}，${total.toFixed(2)} 元`
                              }
                              className={`flex flex-col items-center justify-start min-h-[42px] sm:min-h-[48px] py-1 px-0.5 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-xl ${
                                isFuture
                                  ? 'cursor-default'
                                  : 'active:scale-95 transition-transform'
                              }`}
                            >
                              <span
                                className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg inline-flex items-center justify-center font-num text-[13px] sm:text-[14px] font-semibold leading-none transition-all ${tileStyle}`}
                              >
                                {cell.day}
                              </span>

                              <div className="mt-0.5 w-full min-h-[11px] flex items-center justify-center">
                                {!isFuture &&
                                  (total > 0 ? (
                                    <>
                                      <span
                                        className={`sm:hidden font-num text-[9.5px] font-semibold tracking-tighter leading-none whitespace-nowrap ${
                                          isSelected
                                            ? 'text-emerald-700'
                                            : 'text-emerald-600'
                                        }`}
                                      >
                                        {formatCalendarNumber(total, true)}
                                      </span>
                                      <span
                                        className={`hidden sm:inline font-num text-[10.5px] font-semibold tracking-tight leading-none whitespace-nowrap ${
                                          isSelected
                                            ? 'text-emerald-700'
                                            : 'text-emerald-600'
                                        }`}
                                      >
                                        {formatCalendarNumber(total, false)}
                                      </span>
                                    </>
                                  ) : (
                                    isNoSpend && (
                                      <span className="text-[9.5px] font-medium leading-none whitespace-nowrap text-slate-400">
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
                </div>
              ) : (
                /* Mode 2: Non-Clickable Read-Only Monthly Transaction List */
                <div className="relative overflow-hidden touch-pan-y select-none pb-2 pt-1">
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
                        <div className="space-y-1">
                          {monthDayGroups.map((day) => {
                            const isToday = day.dateKey === todayKey;

                            return (
                              <div key={day.dateKey} className="w-full text-left">
                                {/* Full-width Date + Total Header Bar */}
                                <div className="px-4 sm:px-5 py-1.5 flex items-center justify-between font-num text-[11px] sm:text-xs font-semibold bg-slate-100/90 text-slate-700">
                                  <div className="flex items-center gap-1.5">
                                    <span>
                                      {formatChineseShortDate(day.dateKey)}{' '}
                                      {getWeekdayLabel(day.dateKey)}
                                    </span>
                                    {isToday && (
                                      <span className="text-[10px] font-semibold text-emerald-600">
                                        今天
                                      </span>
                                    )}
                                  </div>
                                  <div className="font-semibold font-num text-slate-800">
                                    ¥{formatMemoAmount(day.total)}
                                  </div>
                                </div>

                                {/* Items / No-spend (No category icons, read-only) */}
                                {day.items.every(isNoSpendExpense) ? (
                                  <div className="px-4 sm:px-5 py-2.5 text-xs text-slate-400 bg-[#fbfbfa]">
                                    无消费
                                  </div>
                                ) : (
                                  <div className="px-4 sm:px-5 py-2 font-num text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-1.5 bg-[#fbfbfa]">
                                    {day.items
                                      .filter((item) => !isNoSpendExpense(item))
                                      .map((item) => {
                                        const cnyAmount = getExpenseCnyAmount(
                                          item,
                                          audToCnyRate,
                                        );
                                        return (
                                          <span
                                            key={item.id}
                                            className="inline-flex items-baseline gap-1"
                                          >
                                            <span className="text-slate-900 font-medium">
                                              {item.title || '未命名'}
                                            </span>
                                            <span className="text-slate-500">
                                              ¥{formatMemoAmount(cnyAmount)}
                                            </span>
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
            </div>
          </div>

          {/* Card 2: Selected Day Detail Card (Shown in Calendar Mode Only) */}
          {showDetailCard && (
            <div className="lg:col-span-5 lg:sticky lg:top-16">{detailPanel}</div>
          )}
        </div>
      </div>
    </section>
  );
};
