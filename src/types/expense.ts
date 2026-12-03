export interface Expense {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  amount: number;
  userId?: string;
  ownerName?: string;
  isMine?: boolean;
}

export type OwnerFilter = 'mine' | 'partner';

export interface PartnerInfo {
  id: string;
  username: string;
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
