import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchExpenses, type AuthUser, type ExpensesResponse } from '../api/client';
import type { Expense, PartnerInfo } from '../types/expense';
import type { LedgerRequest } from '../types/ledgerWindow';
import { readMonthCache, writeLedgerCache, writeMonthCache } from '../utils/ledgerCache';
import {
  adjacentMonths, appendMonths, ledgerRequest, mergeWindow, monthVersion, needsMonth,
  petMonths, reportMonths, searchMonths, type MonthlyBook,
} from '../utils/monthlyLedger';
import type { Period } from '../utils/statistics';

type Ticket = { id: number; query: LedgerRequest };
type ApplyRows = (merge: (previous: Expense[]) => Expense[]) => void;

type Options = {
  user: AuthUser | null;
  partner: PartnerInfo | null;
  token: string | null;
  today: string;
  active: string;
  screen: string;
  searchOwnerId?: string;
  period: Period;
  ready: boolean;
  applyRows: ApplyRows;
  restoreSession: () => void;
};

export function useMonthlyLedger({
  user, partner, token, today, active, screen, searchOwnerId, period, ready, applyRows, restoreSession,
}: Options) {
  const scope = user ? user.id + ':' + (partner?.id ?? '') : '';
  const current = useRef<MonthlyBook | null>(null);
  const [state, setState] = useState<MonthlyBook | null>(null);
  const book = state?.scope === scope ? state : null;
  const clock = useRef(0);
  const committed = useRef(0);
  const [failed, setFailed] = useState<string[]>([]);
  const inFlight = useRef(new Set<string>());
  const [attempt, retry] = useState(0);
  const tasks = useMemo(() => petMonths(today), [today]);
  const visible = useMemo(() => {
    const shown = screen === 'statistics' && book ? reportMonths(book.page, period, today)
      : screen === 'calendar' || screen === 'list' ? [active] : [];
    return [...new Set([...tasks, ...shown])];
  }, [active, book, period, screen, tasks, today]);
  const view = useRef({ visible, tasks });
  view.current = { visible, tasks };

  const publish = useCallback((next: MonthlyBook | null) => {
    current.current = next;
    setState(next);
    setFailed([]);
  }, []);

  const reset = useCallback(() => {
    committed.current = ++clock.current;
    inFlight.current = new Set();
    publish(null);
  }, [publish]);

  // A read already in flight may predate an acknowledged write. Fence it
  // out just like an older read, including any outstanding month prefetch.
  const commitWrite = useCallback((merge: (rows: Expense[]) => Expense[]) => {
    committed.current = ++clock.current;
    if (inFlight.current.size) {
      inFlight.current = new Set();
      retry(n => n + 1);
    }
    applyRows(merge);
  }, [applyRows]);

  // Kept stable so changing the displayed month never restarts session restore
  // or resubscribes the pair's realtime channels.
  const begin = useCallback((incremental = false, affectedDate?: string): Ticket => {
    const months = view.current.visible;
    return {
      id: ++clock.current,
      query: ledgerRequest(affectedDate ? [affectedDate.slice(0, 7), ...months] : months,
        incremental ? current.current?.page : undefined),
    };
  }, []);

  const hydrate = useCallback((cache: ExpensesResponse & { user: AuthUser }) => {
    const { page, expenses: rows } = cache;
    if (page && view.current.tasks.some(m => !page.months.includes(m))) return false;
    publish(page ? { scope: cache.user.id + ':' + (cache.partner?.id ?? ''), page, rows } : null);
    applyRows(() => rows);
    return true;
  }, [applyRows, publish]);

  const accept = useCallback((actor: AuthUser, data: ExpensesResponse, ticket: Ticket) => {
    if (ticket.id < committed.current) return false;
    const { page, expenses, partner } = data;
    if (!page) {
      // Older deployments and local standalone databases send a full snapshot.
      committed.current = ticket.id;
      publish(null);
      applyRows(() => expenses);
      void writeLedgerCache(actor.id, { user: actor, expenses, partner });
      return true;
    }
    const key = actor.id + ':' + (partner?.id ?? '');
    const result = mergeWindow(current.current, key, page, expenses, ticket.query);
    if (!result) {
      // A concurrent account or pairing change made the delta inapplicable.
      // Reauthenticate and fetch a clean window without version hints.
      restoreSession();
      return false;
    }
    committed.current = ticket.id;
    publish(result.book);
    applyRows(result.merge);
    const changed = page.months.filter(m => Object.values(page.owners).some(o => o.patches[m]?.length !== 0));
    if (changed.length) void writeMonthCache(result.book, changed);
    const months = view.current.tasks;
    if (months.every(m => result.book.page.months.includes(m))) {
      void writeLedgerCache(actor.id, {
        user: actor, partner, page: { months, owners: page.owners },
        expenses: result.book.rows.filter(row => months.includes(row.date.slice(0, 7))),
      });
    }
    return true;
  }, [applyRows, publish, restoreSession]);

  // Fill history through the existing versioned cache and bounded month batches.
  // Keep startup and realtime requests scoped to the normal visible window.
  const required = useMemo(() => screen === 'list' && book && searchOwnerId
    ? [...new Set([...visible, ...searchMonths(book.page, searchOwnerId)])]
    : visible, [book, screen, searchOwnerId, visible]);
  const missing = book ? required.filter(m => needsMonth(book.page, m)) : [];
  const blocked = missing.some(m => failed.includes(m));
  useEffect(() => {
    if (!book || !ready || blocked) return;
    const pending = inFlight.current;
    const needed = required.filter(m => needsMonth(book.page, m));
    const neighbors = screen === 'calendar' || screen === 'list' ? adjacentMonths(active) : [];
    const candidates = needed.length ? needed : neighbors;
    const months = ledgerRequest(candidates.filter(m =>
      needsMonth(book.page, m) && !pending.has(m) && !failed.includes(m))).months;
    if (!months.length) return;

    const load = async () => {
      for (const m of months) pending.add(m);
      try {
        const hits = await Promise.race([
          readMonthCache(book, months),
          new Promise<Map<string, Expense[]>>(resolve => window.setTimeout(() => resolve(new Map()), 30)),
        ]);
        if (inFlight.current !== pending || current.current !== book) return;
        const absent = months.filter(m => !hits.has(m));
        let base = book;
        if (hits.size) {
          const cached = appendMonths(book, [...hits.keys()], [...hits.values()].flat());
          base = cached.book;
          publish(base);
          applyRows(cached.merge);
        }
        if (!absent.length) return;
        const query = ledgerRequest(absent);
        const res = await fetchExpenses(token, query);
        const latest = current.current;
        if (inFlight.current !== pending || latest?.scope !== scope) return;
        if (res.partner?.id !== partner?.id) {
          restoreSession();
          setFailed(months);
          return;
        }
        if (!res.page) {
          if (latest !== base) return;
          applyRows(() => res.expenses);
          publish(null);
          return;
        }
        const page = res.page;
        const matches = page.months.every(m => !latest.page.months.includes(m) &&
          monthVersion(page, m) === monthVersion(latest.page, m));
        // A prefetch with the expected versions cannot invalidate or replace
        // the visible month, even if a local edit was committed in parallel.
        const result = matches ? appendMonths(latest, page.months, res.expenses)
          : latest === base ? mergeWindow(base, scope, page, res.expenses, query) : null;
        if (!result) return;
        publish(result.book);
        applyRows(result.merge);
        void writeMonthCache(result.book, page.months);
      } catch {
        if (inFlight.current === pending && current.current?.scope === scope) {
          setFailed(old => [...old, ...months]);
        }
      } finally {
        for (const m of months) pending.delete(m);
        // A newer foreground response may have superseded this request.
        if (inFlight.current === pending) retry(n => n + 1);
      }
    };
    if (needed.length) { void load(); return; }
    const timer = window.setTimeout(() => void load(), 80);
    return () => window.clearTimeout(timer);
  }, [book, ready, required, blocked, screen, active, token, failed, partner?.id, scope, applyRows, publish, attempt, restoreSession]);

  useEffect(() => {
    if (!failed.length) return;
    const resume = () => setFailed([]);
    const timer = window.setTimeout(resume, 5000);
    window.addEventListener('online', resume);
    return () => { window.clearTimeout(timer); window.removeEventListener('online', resume); };
  }, [failed]);

  return { begin, accept, hydrate, reset, commitWrite, page: book?.page, pending: !!missing.length,
    tasksPending: missing.some(m => tasks.includes(m)), blocked, retry: () => setFailed([]) };
}
