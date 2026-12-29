import React, { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'motion/react';
import { ChevronLeft, ChevronRight, CircleX, Search } from 'lucide-react';
import type { Expense, OwnerFilter } from '../types/expense';
import { getExpenseCnyAmount } from '../utils/currency';
import { searchExpenses, type ListSearch } from '../utils/expenseSearch';
import { StatisticsSegment } from './StatisticsSegment';
import { isNoSpendExpense, type PartnerStreak } from '../utils/streak';
import { MiniSparkIcon } from './IosIcons';
import {
  formatCalendarNumber,
  formatChineseFullDate,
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
  search: ListSearch | null;
  onSearchChange: (next: ListSearch | null) => void;
  todayKey: string;
  selectedDateKey: string | null;
  expenses: Expense[];
  ledgerPending: boolean;
  audToCnyRate: number;
  partnerName?: string;
  ownerFilter?: OwnerFilter;
  partnerStreak?: PartnerStreak;
  onChangeOwnerFilter?: (filter: OwnerFilter) => void;
  onOpenStreak?: () => void;
  onChangeMonth: (delta: number) => void;
  onSelectDate: (dateKey: string) => void;
  onOpenDay: (date: string, highlightId?: string) => void;
  detailPanel?: React.ReactNode;
}

const SWIPE_DISTANCE_THRESHOLD = 52;
const SWIPE_VELOCITY_THRESHOLD = 320;
const RESULT_DAYS = 40;

function formatMemoAmount(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return String(rounded);
}

const HEAT_COLORS = [
  'bg-emerald-500 text-white',
  'bg-emerald-400/80 text-emerald-950',
  'bg-emerald-200 text-emerald-950',
  'bg-emerald-100 text-emerald-900',
];

function getMonthHeatmap(groups: { dateKey: string; total: number }[], todayKey: string) {
  const days = groups
    .filter(day => day.total > 0 && day.dateKey <= todayKey)
    .sort((a, b) => b.total - a.total);
  const colors = new Map<string, string>();
  let shade = 0;
  days.forEach(({ dateKey, total }, index) => {
    // Equal totals share the darker rank. With fewer than four spending days, don't skip shades.
    if (index > 0 && total !== days[index - 1].total) {
      shade = days.length < HEAT_COLORS.length
        ? shade + 1
        : Math.ceil((index + 1) * HEAT_COLORS.length / days.length) - 1;
    }
    colors.set(dateKey, HEAT_COLORS[shade]);
  });
  return colors;
}

export const MonthCalendar: React.FC<MonthCalendarProps> = ({
  year,
  monthIndex,
  direction,
  displayMode,
  search,
  onSearchChange,
  todayKey,
  selectedDateKey,
  expenses,
  ledgerPending,
  audToCnyRate,
  partnerName,
  ownerFilter = 'mine',
  partnerStreak,
  onChangeOwnerFilter,
  onOpenStreak,
  onChangeMonth,
  onSelectDate,
  onOpenDay,
  detailPanel,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const isDraggingRef = useRef(false);
  const searchField = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [dayLimit, setDayLimit] = useState(RESULT_DAYS);
  const weekdayHeaders = useMemo(() => getWeekdayHeaders(), []);
  const currentYear = Number(todayKey.slice(0, 4));

  const cells = useMemo(
    () => getMonthGrid(year, monthIndex, todayKey),
    [year, monthIndex, todayKey],
  );

  const monthKeyPrefix = getMonthKey(year, monthIndex);
  const query = search?.query.trim() ?? '';
  const allMonths = !!search?.allMonths;
  const awaitingQuery = allMonths && !query;
  const results = useMemo(
    () => awaitingQuery ? [] : searchExpenses(expenses, query, audToCnyRate),
    [expenses, query, audToCnyRate, awaitingQuery],
  );

  function updateSearch(next: ListSearch | null) {
    setDayLimit(RESULT_DAYS);
    onSearchChange(next);
    if (window.scrollY > 0) window.scrollTo(0, 0);
  }

  function toggleSearch(open: boolean) {
    // Focus during the tap so iOS opens the keyboard on the first press.
    flushSync(() => updateSearch(open ? { query: '', allMonths: false } : null));
    (open ? searchField : searchButton).current?.focus({ preventScroll: true });
  }

  const { dailyTotals, noSpendDates, monthTotal, monthDayGroups } =
    useMemo(() => {
      const map = new Map<string, number>();
      const noSpendSet = new Set<string>();
      const regularCountMap = new Map<string, number>();
      const groupMap = new Map<string, { total: number; items: Expense[] }>();
      let mTotal = 0;

      for (const item of results) {
        if (isNoSpendExpense(item)) {
          noSpendSet.add(item.date);
        } else {
          regularCountMap.set(item.date, (regularCountMap.get(item.date) ?? 0) + 1);
        }
        const cnyAmount = getExpenseCnyAmount(item, audToCnyRate);
        map.set(item.date, (map.get(item.date) ?? 0) + cnyAmount);
        if (allMonths || item.date.startsWith(monthKeyPrefix)) {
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
        .sort((a, b) => b.dateKey.localeCompare(a.dateKey));

      return {
        dailyTotals: map,
        noSpendDates: noSpendSet,
        monthTotal: Math.round(mTotal * 100) / 100,
        monthDayGroups: sortedGroups,
      };
    }, [audToCnyRate, results, monthKeyPrefix, allMonths]);

  const heatmap = useMemo(
    () => displayMode === 'calendar' ? getMonthHeatmap(monthDayGroups, todayKey) : null,
    [displayMode, monthDayGroups, todayKey],
  );

  const monthKey = `${year}-${monthIndex}`;
  const monthLabel = formatChineseMonth(year, monthIndex, currentYear);
  const totalLabel = query ? (ledgerPending ? '搜索中…' : `${results.length} 条结果`)
    : awaitingQuery ? '全部月份' : monthLabel;
  const groups = allMonths ? monthDayGroups.slice(0, dayLimit) : monthDayGroups;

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

  function openListDay(date: string, id?: string) {
    if (isDraggingRef.current || date > todayKey) return;
    searchField.current?.blur();
    onOpenDay(date, id);
  }

  return (
    <section
      aria-label="月度记账视图"
      aria-busy={ledgerPending}
      className="w-full flex-1 flex flex-col"
    >
      {/* Main Content Canvas */}
      <div className="max-w-5xl mx-auto w-full px-3.5 sm:px-6 pt-0.5 pb-6 space-y-2.5 sm:space-y-3.5">
        {/* Monthly Overview + Two-Person Switcher + Streak Spark */}
        <div className="flex min-h-[37px] sm:min-h-[44px] items-center justify-between gap-2 px-0.5">
          {partnerName && onChangeOwnerFilter ? (
            <div className="flex items-center gap-3 min-w-0">
              <div
                role="tablist"
                aria-label="账单归属"
                className="flex items-center gap-3 min-w-0"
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
                  className={`min-h-[36px] px-1 text-sm truncate transition-colors active:opacity-70 ${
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
              {query || awaitingQuery ? totalLabel : monthLabel + '支出'}
            </div>
          )}

          <div className="text-right shrink-0 max-w-[50%]" aria-live={search ? 'polite' : 'off'}>
            {partnerName && (
              <div className="flex justify-end gap-1 text-[11px] text-slate-400 leading-tight">
                <span className="truncate">{ownerFilter === 'partner' ? partnerName : '我的'}</span>
                <span className="shrink-0">· {totalLabel}</span>
              </div>
            )}
            <div className="font-num text-lg sm:text-2xl font-bold tracking-tight text-[#fbfbfa] leading-tight">
              {ledgerPending || awaitingQuery ? '—' : formatCurrencyExact(monthTotal)}
            </div>
          </div>
        </div>

        {/* Responsive Card Layout: Stacked Half-Height Calendar + Detail Card on Mobile, 2-Column on Desktop */}
        <div
          className={`grid grid-cols-1 gap-3 sm:gap-4 items-start ${
            showDetailCard ? 'lg:grid-cols-12' : ''
          }`}
        >
          {/* Calendar or monthly list */}
          <div className={showDetailCard ? 'lg:col-span-7' : 'w-full'}>
            <div className={`bg-[#fbfbfa] rounded-3xl shadow-[0_8px_28px_rgba(0,0,0,0.24)] ${displayMode === 'list' ? 'overflow-clip' : 'overflow-hidden'}`}>
              <div className={`px-4 sm:px-5 pt-3 pb-1 ${displayMode === 'list' ? 'sticky z-10 top-[calc(env(safe-area-inset-top)+3rem)] sm:top-[calc(env(safe-area-inset-top)+3.25rem)] bg-[#fbfbfa]' : ''}`}>
                {search && (
                  <div role="search" className="flex items-center gap-3 pb-2">
                    <div className="flex items-center min-w-0 flex-1 rounded-xl bg-slate-100 pl-3 text-slate-500">
                      <Search aria-hidden size={17} className="shrink-0" />
                      <input ref={searchField} type="search" enterKeyHint="search" autoComplete="off"
                        aria-label="搜索账单" placeholder="搜索名称或金额" value={search.query}
                        className="min-w-0 flex-1 h-10 px-2 text-base text-slate-900 placeholder:text-slate-400 caret-emerald-600 outline-none appearance-none [&::-webkit-search-cancel-button]:hidden"
                        onChange={e => updateSearch({ ...search, query: e.target.value })}
                        onKeyDown={e => {
                          if (e.nativeEvent.isComposing) return;
                          if (e.key === 'Enter') e.currentTarget.blur();
                          if (e.key === 'Escape') { e.preventDefault(); toggleSearch(false); }
                        }} />
                      {search.query && (
                        <button type="button" aria-label="清空搜索" className="size-10 grid place-items-center text-slate-400"
                          onPointerDown={e => e.preventDefault()}
                          onClick={() => { updateSearch({ ...search, query: '' }); searchField.current?.focus(); }}>
                          <CircleX size={18} fill="currentColor" stroke="white" />
                        </button>
                      )}
                    </div>
                    <button type="button" className="h-10 text-sm font-medium text-emerald-700 active:opacity-60"
                      onClick={() => toggleSearch(false)}>取消</button>
                  </div>
                )}
                <div className="flex min-h-9 items-center justify-between gap-2">
                  {search ? (
                    <div className="list-search">
                      <StatisticsSegment label="搜索范围" value={allMonths}
                        options={[[false, monthLabel], [true, '全部月份']]}
                        onChange={value => updateSearch({ ...search, allMonths: value })} />
                    </div>
                  ) : (
                    <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
                      {monthLabel}
                    </h1>
                  )}
                  {!allMonths && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      {displayMode === 'list' && !search && (
                        <button ref={searchButton} type="button" aria-label="搜索账单" title="搜索账单"
                          className="size-9 grid place-items-center rounded-full text-slate-500 active:bg-slate-100 mr-1"
                          onClick={() => toggleSearch(true)}>
                          <Search size={18} />
                        </button>
                      )}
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
                  )}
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
                          const heatClass = heatmap?.get(cell.dateKey);
                          const isFuture = cell.dateKey > todayKey;
                          const isSelected = cell.dateKey === selectedDateKey;
                          const isNoSpend = noSpendDates.has(cell.dateKey);

                          let tileStyle: string;
                          if (isFuture) {
                            tileStyle = 'bg-transparent text-slate-300';
                          } else if (heatClass) {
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
                                  : ledgerPending ? cell.dateKey : `${cell.dateKey}，${total.toFixed(2)} 元`
                              }
                              className={`flex flex-col items-center justify-start min-h-[42px] sm:min-h-[48px] py-1 px-0.5 text-center rounded-xl ${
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
                /* Keep horizontal month swipes separate from taps on entries. */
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
                      drag={allMonths ? false : 'x'}
                      dragConstraints={{ left: 0, right: 0 }}
                      dragElastic={0.2}
                      onDragStart={handleDragStart}
                      onDragEnd={handleDragEnd}
                      className={allMonths ? '' : 'cursor-grab active:cursor-grabbing'}
                    >
                      {!groups.length ? (
                        <div role="status" className="px-6 py-14 text-center text-sm text-slate-500">
                          {awaitingQuery ? '输入名称或金额，搜索全部月份'
                            : ledgerPending ? (query ? '正在搜索…' : '—')
                            : query ? '未找到相关账单' : '暂无记录'}
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {groups.map((day) => {
                            const isToday = day.dateKey === todayKey;
                            const isNoSpendDay = noSpendDates.has(day.dateKey);

                            return (
                              <div key={day.dateKey} className="w-full text-left">
                                {/* Full-width Date + Total Header Bar */}
                                <button type="button" aria-haspopup="dialog"
                                  onClick={() => openListDay(day.dateKey)}
                                  className="w-full px-4 sm:px-5 py-1.5 flex items-center justify-between font-num text-[11px] sm:text-xs font-semibold bg-slate-100/90 text-slate-700 active:bg-slate-200">
                                  <span className="flex items-center gap-1.5">
                                    <span>
                                      {allMonths ? formatChineseFullDate(day.dateKey, currentYear) : formatChineseShortDate(day.dateKey)}{' '}
                                      {getWeekdayLabel(day.dateKey)}
                                    </span>
                                    {isToday && (
                                      <span className="text-[10px] font-semibold text-emerald-600">
                                        今天
                                      </span>
                                    )}
                                  </span>
                                  <span className="flex items-center gap-1 font-semibold font-num text-slate-800">
                                    {isNoSpendDay ? '无消费' : `¥${formatMemoAmount(day.total)}`}
                                    <ChevronRight aria-hidden size={12} className="text-slate-400" />
                                  </span>
                                </button>

                                {!isNoSpendDay && (
                                  <div className="px-4 sm:px-5 py-2 font-num text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-1.5 bg-[#fbfbfa]">
                                    {day.items
                                      .filter((item) => !isNoSpendExpense(item))
                                      .map((item) => {
                                        const cnyAmount = getExpenseCnyAmount(
                                          item,
                                          audToCnyRate,
                                        );
                                        return (
                                          <button type="button" aria-haspopup="dialog"
                                            key={item.id}
                                            onClick={() => openListDay(item.date, item.id)}
                                            className="inline-flex min-w-0 max-w-full flex-wrap items-baseline gap-1 rounded-md px-1.5 py-1 -mx-1.5 -my-0.5 text-left active:bg-emerald-50"
                                          >
                                            <span className="text-slate-900 font-medium wrap-anywhere">
                                              {item.title || '未命名'}
                                            </span>
                                            {query && item.currency === 'AUD' && (
                                              <span className="text-emerald-700">A${formatMemoAmount(item.amount)}</span>
                                            )}
                                            <span className="text-slate-500">
                                              {query && item.currency === 'AUD' && '≈'}¥{formatMemoAmount(cnyAmount)}
                                            </span>
                                          </button>
                                        );
                                      })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          {groups.length < monthDayGroups.length && (
                            <button type="button" onClick={() => setDayLimit(n => n + RESULT_DAYS)}
                              className="w-full py-3 text-sm font-medium text-emerald-700">显示更多</button>
                          )}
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
          {displayMode === 'list' && detailPanel}
        </div>
      </div>
    </section>
  );
};
