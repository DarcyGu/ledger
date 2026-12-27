import type { Expense, OwnerFilter } from '../types/expense';
import { getExpenseCnyAmount } from './currency';
import { addDaysToKey, formatDateKey, parseDateKey } from './date';
import { isNoSpendExpense } from './streak';

export type StatisticsOwner = OwnerFilter | 'both';
export type DateRange = { start: string; end: string };
export type Period =
  | { mode: 'week' | 'month' | 'year'; anchor?: string }
  | ({ mode: 'custom' } & DateRange);

// Count calendar days, even across a daylight-saving transition in Australia.
export function daysInRange({ start, end }: DateRange) {
  return (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
}

export function periodRange(period: Period, today: string): DateRange {
  if (period.mode === 'custom') return { start: period.start, end: period.end };
  const anchor = period.anchor && period.anchor < today ? period.anchor : today;
  const d = parseDateKey(anchor);
  const y = d.getFullYear();
  const m = d.getMonth();
  if (period.mode === 'week') {
    const start = addDaysToKey(anchor, -((d.getDay() + 6) % 7));
    const end = addDaysToKey(start, 6);
    return { start, end: end < today ? end : today };
  }
  const start = formatDateKey(new Date(y, period.mode === 'year' ? 0 : m, 1));
  const end = formatDateKey(new Date(y, period.mode === 'year' ? 12 : m + 1, 0));
  return { start, end: end < today ? end : today };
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
  const current = periodRange(period, today);
  const previous = periodRange(stepPeriod(period, today, -1), today);
  if (current.end !== today || period.mode === 'custom') return previous;
  const tomorrow = addDaysToKey(today, 1);
  // For a completed month/year compare the two entire periods. Otherwise use
  // the same calendar cutoff (Feb 29 becomes Feb 28 in a non-leap year).
  if (period.mode === 'year') {
    if (tomorrow.endsWith('-01-01')) return previous;
    const cutoff = previous.start.slice(0, 4) + today.slice(4);
    return { ...previous, end: formatDateKey(parseDateKey(cutoff)) === cutoff ? cutoff : cutoff.slice(0, 8) + '28' };
  }
  if (period.mode === 'month' && tomorrow.endsWith('-01')) return previous;
  const cutoff = addDaysToKey(previous.start, daysInRange(current) - 1);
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
  const zeroDays = new Map<string, Set<boolean>>();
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
    if (isNoSpendExpense(item)) {
      if (!zeroDays.has(date)) zeroDays.set(date, new Set());
      zeroDays.get(date)!.add(myExpense);
      continue;
    }
    total += cents;
    if (myExpense) mine += cents;
    daily.set(date, (daily.get(date) ?? 0) + cents);
    rows.push({ item, cents });
  }
  const noSpendDays = [...zeroDays].filter(([date, people]) =>
    !daily.has(date) && (owner !== 'both' || people.size === 2)).length;
  rows.sort((a, b) => b.item.date.localeCompare(a.item.date));
  const peak = [...daily].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return {
    range, previous, previousTotal, previousRecorded, days, total, mine, rows, peak,
    spendingDays: daily.size, noSpendDays,
  };
}

export function makeTrend(range: DateRange, rows: StatRow[], mode: Period['mode']) {
  const days = daysInRange(range);
  const unit = mode === 'year' ? '月' : days <= 35 ? '日' : days <= 168 ? '周' : days <= 730 ? '月' : '年';
  const buckets: (DateRange & { cents: number; cumulative: number })[] = [];
  let start = range.start;
  let cumulative = 0;
  let pos = rows.length - 1; // getStatistics returns newest first
  while (start <= range.end) {
    const d = parseDateKey(start);
    let end = unit === '年' ? start.slice(0, 4) + '-12-31'
      : unit === '月' ? formatDateKey(new Date(d.getFullYear(), d.getMonth() + 1, 0))
      : unit === '周' ? addDaysToKey(start, 6) : start;
    if (end > range.end) end = range.end;
    let cents = 0;
    while (pos >= 0 && rows[pos].item.date <= end) cents += rows[pos--].cents;
    cumulative += cents;
    buckets.push({ start, end, cents, cumulative });
    start = addDaysToKey(end, 1);
  }
  return { unit, buckets };
}
