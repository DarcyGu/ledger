import type { Expense, ExpenseCurrency } from '../types/expense';

export const DEFAULT_AUD_CNY_RATE = 4.7;

export function normalizeCurrency(currency?: string | null): ExpenseCurrency {
  return currency === 'AUD' ? 'AUD' : 'CNY';
}

export function convertToCny(
  amount: number,
  currency: ExpenseCurrency | undefined,
  audToCnyRate: number,
): number {
  const safeRate =
    Number.isFinite(audToCnyRate) && audToCnyRate > 0
      ? audToCnyRate
      : DEFAULT_AUD_CNY_RATE;
  if (currency === 'AUD') {
    return Math.round(amount * safeRate * 100) / 100;
  }
  return Math.round(amount * 100) / 100;
}

export function getExpenseCnyAmount(expense: Expense, audToCnyRate: number): number {
  return convertToCny(expense.amount, expense.currency, audToCnyRate);
}
