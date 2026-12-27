export type ExpenseCurrency = 'CNY' | 'AUD';

export interface Expense {
  id: string;
  createdAt?: string;
  date: string; // YYYY-MM-DD
  title: string;
  amount: number;
  currency?: ExpenseCurrency;
  userId?: string;
  ownerName?: string;
  isMine?: boolean;
}

export interface ExchangeRateInfo {
  rate: number;
  updatedAt: number;
  source: string;
  isFallback: boolean;
}

export type OwnerFilter = 'mine' | 'partner';

export interface PartnerInfo {
  id: string;
  username: string;
  avatar?: string | null;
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

export interface ChatShareItemPreview {
  title: string;
  amount: number;
  currency: ExpenseCurrency;
}

export interface ChatSharePayload {
  kind: 'expense' | 'day_total';
  date: string; // YYYY-MM-DD
  ownerId: string;
  ownerName: string;
  title: string;
  amount: number;
  currency: ExpenseCurrency;
  cnyAmount?: number;
  itemCount?: number;
  previewItems?: ChatShareItemPreview[];
}

export interface ChatQuote {
  id: string;
  position?: number;
  senderId: string;
  senderName: string;
  kind: 'user' | 'pet' | 'ledger';
  createdAt: string;
  text: string;
  media?: import('./chatMedia').ChatMedia;
}

export interface ChatMessage {
  quote?: ChatQuote;
  position?: number;
  media?: import('./chatMedia').ChatMedia;
  localFile?: Blob;
  uploadProgress?: number;
  petBatch?: import('../../edge-functions/_lib/petChatIntent').PetBatch;
  petUntil?: number;
  petPending?: boolean;
  replyTo?: string;
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string | null;
  isMine: boolean;
  text?: string;
  share?: ChatSharePayload | null;
  createdAt: string;
  deliveryStatus?: 'sending' | 'failed';
  operationId?: string;
  sendError?: string;
}
