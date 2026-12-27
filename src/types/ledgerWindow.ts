// Only IDs from the authenticated account and its reciprocal partner are read.
export type MonthVersions = { epoch: string; revisions: Record<string, number> };
export type LedgerRequest = { months: string[]; scope?: string; known?: Record<string, MonthVersions> };

export interface OwnerCalendar extends MonthVersions {
  days: Record<string, number>; // bit 0 = first day, including explicit no-spend entries
  // Absent = replace this month. [] = unchanged. Otherwise replace just these
  // IDs, including deletions (IDs with no corresponding expense in the reply).
  patches: Record<string, string[]>;
}

export type LedgerWindow = { months: string[]; owners: Record<string, OwnerCalendar> };
export const MAX_MONTHS = 48;
