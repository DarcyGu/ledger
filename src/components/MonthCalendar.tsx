import React, { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'motion/react';
import { ChevronDown, ChevronLeft, ChevronRight, CircleX, Search } from 'lucide-react';
import type { Expense, OwnerFilter } from '../types/expense';
import { getExpenseCnyAmount } from '../utils/currency';
import { searchExpenses, type ListSearch } from '../utils/expenseSearch';
import { StatisticsSegment } from './StatisticsSegment';
import { StatisticsSheet } from './StatisticsSheet';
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
  accountButton?: React.ReactNode;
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
  'bg-heat-4',
  'bg-heat-3',
  'bg-heat-2',
  'bg-heat-1',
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

function MonthPicker({ year, monthIndex, todayKey, onChangeMonth, onClose }: Pick<MonthCalendarProps,
  'year' | 'monthIndex' | 'todayKey' | 'onChangeMonth'> & { onClose: () => void }) {
  const [viewYear, setViewYear] = useState(year);
  const choose = (y: number, m: number) => {
    const delta = (y - year) * 12 + m - monthIndex;
    if (delta) onChangeMonth(delta);
    onClose();
  };
  return (
    <StatisticsSheet title="选择月份" onClose={onClose}>
      <div className="flex items-center justify-center gap-5 mb-2">
        <button type="button" className="grid size-11 place-items-center text-secondary disabled:opacity-30"
          disabled={viewYear <= 1000} aria-label="上一年" onClick={() => setViewYear(viewYear - 1)}>
          <ChevronLeft size={19} />
        </button>
        <strong className="tabular-nums" aria-live="polite">{viewYear}年</strong>
        <button type="button" className="grid size-11 place-items-center text-secondary disabled:opacity-30"
          disabled={viewYear >= 9999} aria-label="下一年" onClick={() => setViewYear(viewYear + 1)}>
          <ChevronRight size={19} />
        </button>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {Array.from({ length: 12 }, (_, i) => (
          <button key={i} type="button" aria-pressed={year === viewYear && monthIndex === i}
            className="h-12 rounded-2xl bg-raised text-sm font-medium aria-pressed:bg-action aria-pressed:text-on-action"
            onClick={() => choose(viewYear, i)}>{i + 1}月</button>
        ))}
      </div>
      <button className="mt-2 w-full min-h-11 text-sm font-semibold text-accent" type="button"
        onClick={() => choose(Number(todayKey.slice(0, 4)), Number(todayKey.slice(5, 7)) - 1)}>回到本月</button>
    </StatisticsSheet>
  );
}

export const MonthCalendar: React.FC<MonthCalendarProps> = ({
  accountButton,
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
  const [choosingMonth, setChoosingMonth] = useState(false);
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

  function stepMonth(delta: -1 | 1) {
    // The list toolbar stays visible even when the first days are offscreen.
    if (displayMode === 'list' && window.scrollY > 0) window.scrollTo(0, 0);
    onChangeMonth(delta);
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
  const searchSummary = !query ? '月合计' : ledgerPending ? '搜索中…' : `${results.length} 条结果`;
  const amount = ledgerPending || awaitingQuery ? '—' : formatCurrencyExact(monthTotal);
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
      <div className="max-w-5xl mx-auto w-full px-3.5 sm:px-6">
        <header className="ledger-heading">
          {partnerName && onChangeOwnerFilter ? (
            <StatisticsSegment variant="tabs" label="账单归属" value={ownerFilter} onChange={onChangeOwnerFilter}
              options={[['mine', '我的'], ['partner', partnerName, '搭档']]}>
              {partnerStreak && partnerStreak.days > 0 && (
                <button type="button" onClick={onOpenStreak}
                  aria-label={`双人连续记录 ${partnerStreak.days} 天`}
                  className={`min-h-11 inline-flex items-center justify-center gap-0.5 text-[13px] tabular-nums font-semibold shrink-0 ${partnerStreak.status === 'active' ? 'text-streak' : 'text-muted'}`}>
                  <MiniSparkIcon lit={partnerStreak.status === 'active'} className="size-[18px]" />
                  {partnerStreak.days}
                </button>
              )}
            </StatisticsSegment>
          ) : <strong className="flex-1 text-base">我的账本</strong>}
          {accountButton}
        </header>
        {choosingMonth && <MonthPicker year={year} monthIndex={monthIndex} todayKey={todayKey}
          onChangeMonth={onChangeMonth} onClose={() => setChoosingMonth(false)} />}

        {/* Responsive Card Layout: Stacked Half-Height Calendar + Detail Card on Mobile, 2-Column on Desktop */}
        <div
          className={`grid grid-cols-1 gap-3 sm:gap-4 items-start ${
            showDetailCard ? 'lg:grid-cols-12' : ''
          }`}
        >
          {/* Calendar or monthly list */}
          <div className={showDetailCard ? 'lg:col-span-7' : 'w-full'}>
            <div className={`bg-surface rounded-3xl shadow-sm ${displayMode === 'list' ? 'overflow-clip' : 'overflow-hidden'}`}>
              <div className={`px-4 sm:px-5 pt-3 pb-1.5 ${displayMode === 'list' ? 'sticky z-10 top-[env(safe-area-inset-top)] bg-surface' : ''}`}>
                {search && (
                  <div role="search" className="flex items-center gap-3 pb-2">
                    <div className="flex items-center min-w-0 flex-1 rounded-xl bg-raised pl-3 text-muted">
                      <Search aria-hidden size={17} className="shrink-0" />
                      <input ref={searchField} type="search" enterKeyHint="search" autoComplete="off"
                        aria-label="搜索账单" placeholder="搜索名称或金额" value={search.query}
                        className="min-w-0 flex-1 h-11 px-2 text-base text-ink placeholder:text-muted caret-accent outline-none appearance-none [&::-webkit-search-cancel-button]:hidden"
                        onChange={e => updateSearch({ ...search, query: e.target.value })}
                        onKeyDown={e => {
                          if (e.nativeEvent.isComposing) return;
                          if (e.key === 'Enter') e.currentTarget.blur();
                          if (e.key === 'Escape') { e.preventDefault(); toggleSearch(false); }
                        }} />
                      {search.query && (
                        <button type="button" aria-label="清空搜索" className="size-10 grid place-items-center text-muted"
                          onPointerDown={e => e.preventDefault()}
                          onClick={() => { updateSearch({ ...search, query: '' }); searchField.current?.focus(); }}>
                          <CircleX size={18} fill="currentColor" stroke="white" />
                        </button>
                      )}
                    </div>
                    <button type="button" className="h-10 text-sm font-medium text-accent active:opacity-60"
                      onClick={() => toggleSearch(false)}>取消</button>
                  </div>
                )}
                <div className="flex min-h-11 items-center justify-between gap-2">
                  {search && (
                    <div className="list-search">
                      <StatisticsSegment label="搜索范围" value={allMonths}
                        options={[[false, monthLabel], [true, '全部月份']]}
                        onChange={value => updateSearch({ ...search, allMonths: value })} />
                    </div>
                  )}
                  {!allMonths && (
                    <div className={`flex items-center gap-0.5 shrink-0 ${search ? '' : '-ml-3'}`}>
                      <button type="button" aria-label="上个月" onClick={() => stepMonth(-1)}
                        className="size-9 grid place-items-center rounded-full text-muted active:bg-raised active:text-ink transition-colors">
                        <ChevronLeft className="w-4.5 h-4.5" />
                      </button>
                      {!search && (
                        <h1 className="text-base sm:text-lg font-bold tracking-tight text-ink whitespace-nowrap">
                          <button type="button" className="ledger-month"
                            aria-haspopup="dialog" aria-expanded={choosingMonth}
                            onClick={() => setChoosingMonth(true)}
                            onKeyDown={event => {
                              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                                event.preventDefault();
                                stepMonth(event.key === 'ArrowLeft' ? -1 : 1);
                              }
                            }}>
                            {monthLabel}
                          </button>
                        </h1>
                      )}
                      <button type="button" aria-label="下个月" onClick={() => stepMonth(1)}
                        className="size-9 grid place-items-center rounded-full text-muted active:bg-raised active:text-ink transition-colors">
                        <ChevronRight className="w-4.5 h-4.5" />
                      </button>
                      {displayMode === 'list' && !search && (
                        <button ref={searchButton} type="button" aria-label="搜索账单" onClick={() => toggleSearch(true)}
                          className="size-9 grid place-items-center rounded-full text-muted active:bg-raised">
                          <Search aria-hidden size={18} />
                        </button>
                      )}
                    </div>
                  )}
                  {!search && (
                    <span className="ledger-amount font-num text-lg sm:text-2xl font-bold tracking-tight text-ink leading-tight">
                      <span className="sr-only">月支出</span>
                      <span style={{ '--characters': amount.length } as React.CSSProperties}>{amount}</span>
                    </span>
                  )}
                </div>
                {search && !awaitingQuery && (
                  <div className="flex items-center justify-between gap-2 text-sm text-muted">
                    <span className="flex flex-wrap gap-x-2 py-1" aria-live="polite">
                      {searchSummary}
                      <span className="font-medium tabular-nums text-secondary">{amount}</span>
                    </span>
                    {!allMonths && (
                      <button type="button" aria-haspopup="dialog" aria-expanded={choosingMonth}
                        className="flex h-9 shrink-0 items-center gap-1 text-[13px]"
                        onClick={() => setChoosingMonth(true)}>
                        选择月份<ChevronDown aria-hidden size={14} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {displayMode === 'calendar' ? (
                <div className="px-2.5 sm:px-4 pb-2.5">
                  {/* Weekday Strip */}
                  <div className="grid grid-cols-7 mb-0.5">
                    {weekdayHeaders.map((wd) => (
                      <div
                        key={wd}
                        className="py-1 text-center text-[11px] font-medium text-muted"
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

                          const background = heatClass
                            ?? (isSelected ? 'bg-accent/15' : cell.isToday ? 'bg-accent/10' : 'bg-raised');
                          const ring = isSelected
                            ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface'
                            : cell.isToday ? 'ring-[1.5px] ring-accent/80' : '';
                          const tileStyle = isFuture
                            ? 'text-disabled bg-transparent'
                            : `text-ink ${background} ${ring}`.trim();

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
                              className={`flex flex-col items-center justify-start min-h-[42px] sm:min-h-[48px] pt-1 pb-0.5 px-0.5 text-center rounded-xl ${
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

                              <div className="mt-1 w-full min-h-[11px] flex items-center justify-center text-accent leading-none whitespace-nowrap">
                                {!isFuture &&
                                  (total > 0 ? (
                                    <>
                                      <span className="sm:hidden font-num text-[9.5px] font-semibold tracking-tighter">
                                        {formatCalendarNumber(total, true)}
                                      </span>
                                      <span className="hidden sm:inline font-num text-[10.5px] font-semibold tracking-tight">
                                        {formatCalendarNumber(total, false)}
                                      </span>
                                    </>
                                  ) : (
                                    isNoSpend && (
                                      <span className="text-[9.5px] font-medium text-muted">无消费</span>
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
                        <div role="status" className="px-6 py-14 text-center text-sm text-muted">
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
                                  className="w-full px-4 sm:px-5 py-1.5 flex items-center justify-between font-num text-[11px] sm:text-xs font-semibold bg-raised text-secondary active:bg-pressed">
                                  <span className="flex items-center gap-1.5">
                                    <span>
                                      {allMonths ? formatChineseFullDate(day.dateKey, currentYear) : formatChineseShortDate(day.dateKey)}{' '}
                                      {getWeekdayLabel(day.dateKey)}
                                    </span>
                                    {isToday && (
                                      <span className="text-[10px] font-semibold text-accent">
                                        今天
                                      </span>
                                    )}
                                  </span>
                                  <span className="flex items-center gap-1 font-semibold font-num text-ink">
                                    {isNoSpendDay ? '无消费' : `¥${formatMemoAmount(day.total)}`}
                                    <ChevronRight aria-hidden size={12} className="text-muted" />
                                  </span>
                                </button>

                                {!isNoSpendDay && (
                                  <div className="px-4 sm:px-5 py-2 font-num text-xs text-secondary flex flex-wrap gap-x-3 gap-y-1.5 bg-surface">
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
                                            className="inline-flex min-w-0 max-w-full flex-wrap items-baseline gap-1 rounded-md px-1.5 py-1 -mx-1.5 -my-0.5 text-left active:bg-accent/15"
                                          >
                                            <span className="text-ink font-medium wrap-anywhere">
                                              {item.title || '未命名'}
                                            </span>
                                            {query && item.currency === 'AUD' && (
                                              <span className="text-accent">A${formatMemoAmount(item.amount)}</span>
                                            )}
                                            <span className="text-muted">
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
                              className="w-full py-3 text-sm font-medium text-accent">显示更多</button>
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
            <div className="lg:col-span-5 lg:sticky lg:top-3 lg:has-[.fixed]:z-40">{detailPanel}</div>
          )}
          {displayMode === 'list' && detailPanel}
        </div>
      </div>
    </section>
  );
};
