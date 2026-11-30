export interface Expense {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  amount: number;
}

export type AppView = 'calendar' | 'day';
