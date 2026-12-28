import type { Expense } from './expense';

export type ExpenseFields = Pick<Expense, 'date' | 'title' | 'amount' | 'currency'>;

export type ExpenseWrite = {
  operationId: string;
  id: string;
  date: string;
} & (
  | { kind: 'create'; item: ExpenseFields; replaceIds: string[] }
  | { kind: 'update'; item: ExpenseFields }
  | { kind: 'delete' }
);

export type ExpenseReceipt = { operationId: string; expense: Expense | null };

const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);

// Shared by storage recovery and the API. Only permit removal of explicitly
// selected IDs. The database also checks their owner, date and marker type.
export function isExpenseWrite(value: unknown): value is ExpenseWrite {
  if (!value || typeof value !== 'object') return false;
  const op = value as ExpenseWrite;
  if (typeof op.operationId !== 'string' || !/^[a-f0-9]{32}$/.test(op.operationId) ||
      !validId(op.id) || typeof op.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(op.date)) return false;
  if (op.kind === 'delete') return true;
  if (op.kind !== 'update' && op.kind !== 'create') return false;
  const item = op.item;
  if (!item || item.date !== op.date || typeof item.title !== 'string' || !item.title.trim() ||
      item.title.length > 60 || !Number.isFinite(item.amount) || item.amount < 0 ||
      item.amount > 100_000_000 || (item.currency !== 'CNY' && item.currency !== 'AUD')) return false;
  return op.kind === 'update' || (op.id === 'exp-' + op.operationId && Array.isArray(op.replaceIds) &&
    op.replaceIds.length <= 1000 && op.replaceIds.every(validId) && !op.replaceIds.includes(op.id));
}
