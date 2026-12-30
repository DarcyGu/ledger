import type { Expense, OwnerFilter } from '../types/expense';
import { getExpenseCnyAmount } from './currency';
import { addDaysToKey, formatDateKey, parseDateKey } from './date';
import { isNoSpendExpense } from './streak';

export type StatisticsOwner = OwnerFilter | 'both';
export type Coverage = 'both' | 'one' | 'neither';
export type DateRange = { start: string; end: string };
export type Period =
  | { mode: 'week' | 'month' | 'year'; anchor?: string }
  | ({ mode: 'custom' } & DateRange);

// Count calendar days, even across a daylight-saving transition in Australia.
export function daysInRange({ start, end }: DateRange) {
  return (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
}

// The chart and period picker show the whole calendar period. Ledger queries
// and all totals use periodRange, which ends at today for an ongoing period.
export function calendarRange(period: Period, today: string): DateRange {
  if (period.mode === 'custom') return { start: period.start, end: period.end };
  const anchor = period.anchor && period.anchor < today ? period.anchor : today;
  const d = parseDateKey(anchor);
  const y = d.getFullYear();
  const m = d.getMonth();
  if (period.mode === 'week') {
    const start = addDaysToKey(anchor, -((d.getDay() + 6) % 7));
    return { start, end: addDaysToKey(start, 6) };
  }
  const start = formatDateKey(new Date(y, period.mode === 'year' ? 0 : m, 1));
  const end = formatDateKey(new Date(y, period.mode === 'year' ? 12 : m + 1, 0));
  return { start, end };
}

export function periodRange(period: Period, today: string): DateRange {
  const range = calendarRange(period, today);
  return range.end > today ? { ...range, end: today } : range;
}

export function stepPeriod(period: Period, today: string, direction: 1 | -1): Period {
  const current = periodRange(period, today);
  if (period.mode === 'custom') {
    const delta = daysInRange(current) * direction;
    if (direction === 1 && daysInRange({ start: current.end, end: today }) - 1 < delta) return period;
    return { mode: 'custom', start: addDaysToKey(current.start, delta), end: addDaysToKey(current.end, delta) };
  }
  const anchor = addDaysToKey(direction === -1 ? current.start : current.end, direction);
  if (anchor > today || periodRange({ mode: period.mode, anchor }, today).end === today) {
    return { mode: period.mode };
  }
  return { mode: period.mode, anchor };
}

export function comparisonRange(period: Period, today: string): DateRange {
  const current = calendarRange(period, today);
  const previous = periodRange(stepPeriod(period, today, -1), today);
  if (current.end <= today || period.mode === 'custom') return previous;
  // For a completed month/year compare the two entire periods. Otherwise use
  // the same calendar cutoff (Feb 29 becomes Feb 28 in a non-leap year).
  if (period.mode === 'year') {
    const cutoff = previous.start.slice(0, 4) + today.slice(4);
    return { ...previous, end: formatDateKey(parseDateKey(cutoff)) === cutoff ? cutoff : cutoff.slice(0, 8) + '28' };
  }
  const cutoff = addDaysToKey(previous.start, daysInRange({ start: current.start, end: today }) - 1);
  return { ...previous, end: cutoff < previous.end ? cutoff : previous.end };
}

export interface StatRow {
  item: Expense;
  cents: number;
}
interface Group {
  name: string;
  cents: number;
  rows: StatRow[];
}

export function groupByTitle(rows: StatRow[]) {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const name = row.item.title.trim() || '未命名';
    let group = groups.get(name);
    if (!group) {
      group = { name, cents: 0, rows: [] };
      groups.set(name, group);
    }
    group.cents += row.cents;
    group.rows.push(row);
  }
  return [...groups.values()].sort((a, b) => b.cents - a.cents);
}

export function getStatistics(
  expenses: Expense[], owner: StatisticsOwner, period: Period, today: string, rate: number,
) {
  const range = periodRange(period, today);
  const previous = comparisonRange(period, today);
  const days = daysInRange(range);
  let total = 0;
  let mine = 0;
  let previousTotal = 0;
  let previousRecorded = false;
  const rows: StatRow[] = [];
  const daily = new Map<string, number>();
  const recorded = new Map<string, StatisticsOwner>();
  for (const item of expenses) {
    const myExpense = item.isMine !== false;
    if (owner !== 'both' && (owner === 'mine') !== myExpense) continue;
    const { date } = item;
    if (date > range.end || date < previous.start) continue;
    const cents = Math.round(getExpenseCnyAmount(item, rate) * 100);
    if (date < range.start) {
      if (date <= previous.end) {
        previousTotal += cents;
        previousRecorded = true;
      }
      continue;
    }
    const person = myExpense ? 'mine' : 'partner';
    const prior = recorded.get(date);
    recorded.set(date, prior && prior !== person ? 'both' : person);
    if (isNoSpendExpense(item)) continue;
    total += cents;
    if (myExpense) mine += cents;
    daily.set(date, (daily.get(date) ?? 0) + cents);
    rows.push({ item, cents });
  }
  let noSpendDays = 0;
  let both = 0;
  for (const [date, people] of recorded) {
    if (people === 'both') both++;
    if (!daily.has(date) && (owner !== 'both' || people === 'both')) noSpendDays++;
  }
  const coverage = { both, one: recorded.size - both, neither: days - recorded.size };
  rows.sort((a, b) => b.item.date.localeCompare(a.item.date));
  const peak = [...daily].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return {
    range, previous, previousTotal, previousRecorded, days, total, mine, rows, peak,
    dailyAverage: recorded.size ? total / recorded.size : null,
    spendingDays: daily.size, noSpendDays, recorded, coverage,
  };
}

// Only enumerate absent dates when their detail sheet is opened. A custom
// period may span many years even when hardly any expenses were recorded.
export function coverageDates({ recorded, range }: ReturnType<typeof getStatistics>, group: Coverage, limit: number) {
  if (group !== 'neither') {
    return [...recorded.keys()].filter(date => (recorded.get(date) === 'both') === (group === 'both'))
      .sort().reverse().slice(0, limit);
  }
  const dates: string[] = [];
  for (let date = range.end; date >= range.start && dates.length < limit; date = addDaysToKey(date, -1)) {
    if (!recorded.has(date)) dates.push(date);
    if (date === range.start) break;
  }
  return dates;
}

export function makeTrend(stats: ReturnType<typeof getStatistics>, mode: Period['mode']) {
  const { range, rows, recorded, total, dailyAverage } = stats;
  const days = daysInRange(range);
  const unit = mode === 'year' ? '月' : days <= 35 ? '日' : days <= 168 ? '周' : days <= 730 ? '月' : '年';
  const buckets: (DateRange & { cents: number })[] = [];
  // Only check-ins can distinguish an empty period from a recorded zero.
  // Group them by the exact same boundaries as the bars, including partial weeks.
  const dates = unit === '日' ? [] : [...recorded.keys()].sort();
  let recordedPeriods = unit === '日' ? recorded.size : 0;
  let dateIndex = 0;
  let start = range.start;
  let pos = rows.length - 1; // getStatistics returns newest first
  while (start <= range.end) {
    const d = parseDateKey(start);
    let end = unit === '年' ? start.slice(0, 4) + '-12-31'
      : unit === '月' ? formatDateKey(new Date(d.getFullYear(), d.getMonth() + 1, 0))
      : unit === '周' ? addDaysToKey(start, 6) : start;
    if (end > range.end) end = range.end;
    let cents = 0;
    while (pos >= 0 && rows[pos].item.date <= end) cents += rows[pos--].cents;
    if (dateIndex < dates.length && dates[dateIndex] <= end) {
      recordedPeriods++;
      while (dateIndex < dates.length && dates[dateIndex] <= end) dateIndex++;
    }
    buckets.push({ start, end, cents });
    start = addDaysToKey(end, 1);
  }
  const average = recordedPeriods < 2 || total <= 0 ? null
    : unit === '日' ? dailyAverage : total / recordedPeriods;
  return { unit, buckets, average };
}
