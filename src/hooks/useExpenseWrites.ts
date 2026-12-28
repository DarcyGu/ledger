import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { ApiError, writeExpenseApi } from '../api/client';
import type { Expense } from '../types/expense';
import type { ExpenseWrite } from '../types/expenseWrite';
import { applyExpenseWrite, ExpenseOutbox } from '../utils/expenseOutbox';
import { isNoSpendExpense } from '../utils/streak';

type Options = {
  userId?: string;
  token: string | null;
  ready: boolean;
  confirmed: Expense[];
  commit: (merge: (rows: Expense[]) => Expense[]) => void;
  saved: (notice: { title: string } | null) => void;
  restoreSession: () => void;
};

type Problem = { write: ExpenseWrite; message: string; canDiscard: boolean };

export function useExpenseWrites({ userId, token, ready, confirmed, commit, saved, restoreSession }: Options) {
  // Do not access persisted bills until the account has been verified.
  const queue = useMemo(() => userId ? new ExpenseOutbox(userId) : null, [userId]);
  const [, redraw] = useReducer(n => n + 1, 0);
  const [attempt, retry] = useReducer(n => n + 1, 0);
  const [failure, setFailure] = useState<Problem | null>(null);
  const pending = queue?.pending;
  const head = queue?.next;
  const blocked = pending?.find(entry => entry.conflict);
  const problem = failure && failure.write === head ? failure : blocked ? {
    write: blocked.write, message: blocked.write.date + ' ' + blocked.conflict, canDiscard: true,
  } : null;
  const rows = useMemo(() => queue?.project(confirmed) ?? confirmed, [confirmed, queue, pending]);

  const enqueue = useCallback((write: ExpenseWrite) => {
    if (!queue) return;
    saved(null);
    queue.enqueue(write);
    redraw();
  }, [queue, saved]);

  const discard = useCallback(() => {
    if (!queue || !problem?.canDiscard) return;
    if (!window.confirm('放弃这次未同步的修改并重新读取云端账单？')) return;
    queue.finish(problem.write);
    redraw();
    restoreSession();
  }, [queue, problem, restoreSession]);

  const retryWrite = () => {
    if (problem?.canDiscard) queue?.setConflict(problem.write);
    retry();
  };

  // Only the first ready operation can run. Edits made before a create is
  // acknowledged keep the same row ID and survive a reload in their original order.
  useEffect(() => {
    if (!ready || !queue || !head) return;
    let stopped = false;
    let busy = false;
    let failures = 0;
    let timer: number | undefined;
    const send = async () => {
      if (stopped || busy) return;
      window.clearTimeout(timer);
      busy = true;
      let row: Expense | null;
      try {
        row = await writeExpenseApi(head, queue.userId, token);
      } catch (err) {
        if (stopped) return;
        const status = err instanceof ApiError ? err.status : 0;
        const transient = !status || status === 408 || status === 429 || status >= 500;
        busy = false;
        if (!transient && status !== 401) {
          queue.setConflict(head, (err as Error).message);
          redraw();
          return;
        }
        setFailure({
          write: head, canDiscard: false,
          message: transient ? '账单待同步，网络恢复后自动重试' : (err as Error).message,
        });
        if (status === 401) restoreSession();
        if (transient) timer = window.setTimeout(send, Math.min(30000, 1500 * 2 ** failures++));
        return;
      }
      if (stopped) return;
      commit(prev => applyExpenseWrite(prev, head, row));
      queue.finish(head);
      setFailure(null);
      redraw();
      if (!queue.pending.length && row && !isNoSpendExpense(row)) saved({ title: row.title });
    };
    const resume = () => { if (failures && document.visibilityState !== 'hidden') void send(); };
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    void send();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [ready, queue, head, token, attempt, commit, saved, restoreSession]);

  const deleting = (id: string) => pending?.some(({ write }) => write.kind === 'delete' && write.id === id);
  return { rows, enqueue, problem, retry: retryWrite, discard, deleting, volatile: pending?.some(entry => entry.volatile) };
}
