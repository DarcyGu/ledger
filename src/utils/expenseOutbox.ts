import type { Expense } from '../types/expense';
import { isExpenseWrite, type ExpenseFields, type ExpenseWrite } from '../types/expenseWrite';

export function operationId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function newExpense(item: ExpenseFields, replaceIds: string[]): ExpenseWrite {
  const key = operationId();
  return { kind: 'create', operationId: key, id: 'exp-' + key, date: item.date, item, replaceIds };
}

// The queue is a separate layer over confirmed data. A monthly refresh or a
// late POST response can update the base without erasing a newer local edit.
export function applyExpenseWrite(rows: Expense[], op: ExpenseWrite, value: Expense | null) {
  const replace = op.kind === 'create' ? new Set(op.replaceIds) : null;
  const next: Expense[] = [];
  let found = false;
  for (const row of rows) {
    if (row.isMine === false) next.push(row);
    else if (row.id === op.id) {
      if (value && !found) next.push(value);
      found = true;
    } else if (!replace?.has(row.id)) next.push(row);
  }
  if (!found && value) next.push(value);
  return next;
}

type Queued = { order: number; write: ExpenseWrite; volatile?: boolean; conflict?: string };
type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

export class ExpenseOutbox {
  private readonly prefix: string;
  private items: Queued[] = [];
  private readonly storage?: StorageLike;
  private lastOrder = 0;

  constructor(readonly userId: string, storage?: StorageLike) {
    this.prefix = 'daxi_ledger_write_v1:' + userId + ':';
    try {
      this.storage = storage ?? window.localStorage;
      for (let i = 0; i < this.storage.length; i++) {
        const key = this.storage.key(i);
        if (!key?.startsWith(this.prefix)) continue;
        try {
          const data = JSON.parse(this.storage.getItem(key) ?? 'null');
          if (Number.isSafeInteger(data?.order) && isExpenseWrite(data.write) &&
              key === this.prefix + data.write.operationId) {
            this.items.push({ order: data.order, write: data.write });
            this.lastOrder = Math.max(this.lastOrder, data.order);
          }
        } catch { /* One invalid item must not prevent recovery of other writes. */ }
      }
      this.items.sort((a, b) => a.order - b.order);
    } catch { /* No local storage. Keep pending writes in memory and warn the user. */ }
  }

  get pending() { return this.items; }

  // A missing or changed cloud row needs a decision. Keep its day in order
  // (including no-spend replacements) without stalling other days' writes.
  get next() {
    const blocked = new Set<string>();
    for (const entry of this.items) {
      if (entry.conflict) blocked.add(entry.write.date);
      else if (!blocked.has(entry.write.date)) return entry.write;
    }
  }

  setConflict(write: ExpenseWrite, conflict?: string) {
    this.items = this.items.map(entry => entry.write === write ? { ...entry, conflict } : entry);
  }

  enqueue(write: ExpenseWrite) {
    const entry: Queued = { write, order: this.lastOrder = Math.max(Date.now(), this.lastOrder + 1) };
    // One key per operation so another tab can never overwrite the entire queue.
    try {
      if (!this.storage) entry.volatile = true;
      else this.storage.setItem(this.prefix + write.operationId, JSON.stringify(entry));
    } catch { entry.volatile = true; }
    this.items = [...this.items, entry];
  }

  finish(write: ExpenseWrite) {
    try { this.storage?.removeItem(this.prefix + write.operationId); }
    catch { /* Replaying the same operation ID is safe. */ }
    this.items = this.items.filter(entry => entry.write !== write);
  }

  project(confirmed: Expense[]) {
    return this.items.reduce((rows, { write }) => applyExpenseWrite(rows, write,
      write.kind === 'delete' ? null : {
        ...write.item, id: write.id, userId: this.userId, isMine: true, pendingSync: true,
      }), confirmed);
  }
}
