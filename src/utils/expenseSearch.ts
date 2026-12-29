import type { Expense } from '../types/expense';
import { getExpenseCnyAmount } from './currency';
import { isNoSpendExpense } from './streak';

export type ListSearch = { query: string; allMonths: boolean };

// A bare number can be part of a title, the original amount or the displayed
// yuan amount. An explicit currency narrows the match to that amount only.
export function searchExpenses(rows: Expense[], query: string, rate: number) {
  const text = query.normalize('NFKC').trim().toLowerCase();
  if (!text) return rows;
  const terms = text.split(/\s+/).map(word => {
    const amount = /^(a\$|\$|¥)?(\d+(?:\.\d{1,2})?)$/.exec(word);
    return { word, unit: amount?.[1], cents: amount ? Math.round(Number(amount[2]) * 100) : null };
  });
  return rows.filter(item => {
    const title = item.title.normalize('NFKC').trim().toLowerCase() || '未命名';
    return terms.every(({ word, unit, cents }) => {
      if (!unit && title.includes(word)) return true;
      if (cents === null || isNoSpendExpense(item)) return false;
      if (unit !== '¥' && item.currency === 'AUD' && Math.round(item.amount * 100) === cents) return true;
      return (!unit || unit === '¥') && Math.round(getExpenseCnyAmount(item, rate) * 100) === cents;
    });
  });
}
