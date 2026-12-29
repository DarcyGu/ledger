import type { Expense } from '../types/expense';
import { MAX_MONTHS, type LedgerRequest, type LedgerWindow } from '../types/ledgerWindow';
import { addDaysToKey, getMonthKey } from './date';
import { comparisonRange, periodRange, type Period } from './statistics';

export type MonthlyBook = {
  scope: string;
  page: LedgerWindow;
  // Only server-confirmed records, never temporary rows or pending edits.
  rows: Expense[];
};

export function petMonths(today: string) {
  return [...new Set([today.slice(0, 7), addDaysToKey(today, -1).slice(0, 7)])];
}

export function adjacentMonths(active: string) {
  const [year, month] = active.split('-').map(Number);
  return [-1, 1, -2, 2].map(offset => {
    const d = new Date(year, month - 1 + offset, 1);
    return getMonthKey(d.getFullYear(), d.getMonth());
  });
}

export function reportMonths(page: LedgerWindow, period: Period, today: string) {
  const ranges = [periodRange(period, today), comparisonRange(period, today)];
  const recorded = Object.values(page.owners).flatMap(owner => Object.keys(owner.days));
  return [...new Set(recorded)].filter(m => ranges.some(r => m >= r.start.slice(0, 7) && m <= r.end.slice(0, 7)));
}

export function searchMonths(page: LedgerWindow, ownerId: string) {
  const days = page.owners[ownerId]?.days ?? {};
  return Object.keys(days).filter(month => days[month]).sort().reverse();
}

export function needsMonth(page: LedgerWindow, m: string) {
  return !page.months.includes(m) && Object.values(page.owners).some(owner => owner.days[m]);
}

export function streakDay(page: LedgerWindow, key: string) {
  const month = key.slice(0, 7);
  if (page.months.includes(month)) return;
  const flag = 1 << (Number(key.slice(8)) - 1);
  return Object.values(page.owners).every(owner => !!(owner.days[month] & flag));
}

export function monthVersion(page: LedgerWindow, month: string) {
  return JSON.stringify(Object.entries(page.owners).map(([id, owner]) =>
    [id, owner.epoch, owner.revisions[month] ?? 0, owner.days[month] ?? 0]));
}

export function ledgerRequest(months: string[], page?: LedgerWindow): LedgerRequest {
  const selected = [...new Set(months)].slice(0, MAX_MONTHS);
  if (!page) return { months: selected };
  const loaded = selected.filter(m => page.months.includes(m));
  const known = Object.fromEntries(Object.entries(page.owners).map(([id, owner]) => [id, {
    epoch: owner.epoch,
    revisions: Object.fromEntries(loaded.map(m => [m, owner.revisions[m] ?? 0])),
  }]));
  const [uid, pid = ''] = Object.keys(page.owners);
  return { months: selected, known, scope: uid + ':' + pid };
}

// Disjoint background requests can finish in either order. Only attach
// months whose versions still match the latest authenticated manifest.
export function appendMonths(book: MonthlyBook, months: string[], rows: Expense[]) {
  const selected = new Set(months);
  const merge = (prev: Expense[]) => [...prev.filter(e => !selected.has(e.date.slice(0, 7))), ...rows];
  const page = { ...book.page, months: [...book.page.months, ...months] };
  return { book: { ...book, page, rows: merge(book.rows) }, merge };
}

// An incoming page is either a full owner/month or a patch against the exact
// revision sent in the request. A changed, offscreen month is invalidated, not
// treated as empty. Don't let a late prefetch overwrite a newer foreground read.
export function mergeWindow(
  previous: MonthlyBook | null, scope: string, incoming: LedgerWindow, rows: Expense[],
  request: LedgerRequest,
) {
  const old = previous?.scope === scope ? previous : null;
  const requested = new Set(incoming.months);
  const keep = new Set(old?.page.months.filter(m =>
    !requested.has(m) && monthVersion(old.page, m) === monthVersion(incoming, m)));
  const changes = new Map<string, Set<string> | null>();
  for (const [id, owner] of Object.entries(incoming.owners)) {
    for (const month of requested) {
      const ids = owner.patches[month];
      if (ids) {
        const base = request.known?.[id];
        const current = old?.page.owners[id];
        if (!base || !current || !old.page.months.includes(month) || current.epoch !== base.epoch ||
            owner.epoch !== base.epoch) return null;
        const rev = current.revisions[month] ?? 0;
        if (rev !== base.revisions[month] && rev !== (owner.revisions[month] ?? 0)) return null;
      }
      changes.set(id + ':' + month, ids ? new Set(ids) : null);
    }
  }
  const page = { months: [...keep, ...requested], owners: incoming.owners };
  const merge = (prior: Expense[]) => {
    if (!old) return rows;
    const preserved = prior.filter(item => {
      const month = item.date.slice(0, 7);
      if (!requested.has(month)) return keep.has(month);
      const ids = changes.get(item.userId + ':' + month);
      return ids && !ids.has(item.id);
    });
    // Preserve stable order within a day when an edit replaces just one row.
    const result = [...preserved, ...rows];
    if (request.known && rows.length) {
      result.sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
    }
    return result;
  };
  return { book: { scope, page, rows: merge(old?.rows ?? []) }, merge };
}
