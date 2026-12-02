export interface Expense {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  amount: number;
}

export type AppView = 'calendar' | 'day';

export interface MonthlySummaryCategory {
  name: string;
  total: number;
  percentage: number;
  items: string[];
}

export interface MonthlyAiSummary {
  headline: string;
  overview: string;
  categories: MonthlySummaryCategory[];
  highlights: string[];
  suggestions: string[];
}
