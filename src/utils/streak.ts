import type { Expense } from '../types/expense';
import { addDaysToKey } from './date';

export interface PartnerStreak {
  days: number;
  status: 'active' | 'pending' | 'none';
}

export function computePartnerStreak(
  expenses: Expense[],
  todayKey: string,
): PartnerStreak {
  const myDates = new Set<string>();
  const partnerDates = new Set<string>();

  for (const item of expenses) {
    if (item.isMine === false) {
      partnerDates.add(item.date);
    } else {
      myDates.add(item.date);
    }
  }

  const hasBothOn = (dateKey: string) =>
    myDates.has(dateKey) && partnerDates.has(dateKey);

  if (hasBothOn(todayKey)) {
    let days = 0;
    let cursor = todayKey;
    while (hasBothOn(cursor) && days < 3650) {
      days++;
      cursor = addDaysToKey(cursor, -1);
    }
    return { days, status: 'active' };
  }

  const yesterdayKey = addDaysToKey(todayKey, -1);
  if (hasBothOn(yesterdayKey)) {
    let days = 0;
    let cursor = yesterdayKey;
    while (hasBothOn(cursor) && days < 3650) {
      days++;
      cursor = addDaysToKey(cursor, -1);
    }
    return { days, status: 'pending' };
  }

  return { days: 0, status: 'none' };
}
