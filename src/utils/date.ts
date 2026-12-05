const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const WEEKDAYS_SHORT = ['一', '二', '三', '四', '五', '六', '日'];

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function formatDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function getMonthKey(year: number, monthIndex: number): string {
  return `${year}-${pad2(monthIndex + 1)}`;
}

export function getMonthDaysCount(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

export interface CalendarCell {
  dateKey: string;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
}

/**
 * Generates a 35 or 42 cell Monday-first calendar grid for a given year & 0-indexed month.
 */
export function getMonthGrid(year: number, monthIndex: number, todayKey: string): CalendarCell[] {
  const firstDay = new Date(year, monthIndex, 1);
  // Convert Sunday=0..Saturday=6 into Monday=0..Sunday=6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = getMonthDaysCount(year, monthIndex);
  const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(year, monthIndex, 1 - startOffset + i);
    const key = formatDateKey(d);
    const dayOfWeek = d.getDay();
    cells.push({
      dateKey: key,
      day: d.getDate(),
      inCurrentMonth: d.getMonth() === monthIndex && d.getFullYear() === year,
      isToday: key === todayKey,
      isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
    });
  }
  return cells;
}

export function getWeekdayHeaders(): string[] {
  return WEEKDAYS_SHORT;
}

export function formatChineseMonth(
  year: number,
  monthIndex: number,
  currentYear: number = new Date().getFullYear(),
): string {
  return year === currentYear ? `${monthIndex + 1}月` : `${year}年${monthIndex + 1}月`;
}

export function formatChineseFullDate(
  dateKey: string,
  currentYear: number = new Date().getFullYear(),
): string {
  const d = parseDateKey(dateKey);
  return d.getFullYear() === currentYear
    ? `${d.getMonth() + 1}月${d.getDate()}日`
    : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export function formatChineseShortDate(dateKey: string): string {
  const d = parseDateKey(dateKey);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function getWeekdayLabel(dateKey: string): string {
  const d = parseDateKey(dateKey);
  return WEEKDAYS[d.getDay()];
}

export function addDaysToKey(dateKey: string, delta: number): string {
  const d = parseDateKey(dateKey);
  d.setDate(d.getDate() + delta);
  return formatDateKey(d);
}

export function addMonthsToYm(year: number, monthIndex: number, delta: number): { year: number; monthIndex: number } {
  const d = new Date(year, monthIndex + delta, 1);
  return { year: d.getFullYear(), monthIndex: d.getMonth() };
}

export function formatCalendarNumber(amount: number, compact = false): string {
  const rounded = Math.round(amount * 100) / 100;
  if (compact && rounded >= 10000) {
    return `${(rounded / 10000).toFixed(1)}w`;
  }
  const hasDecimals = Math.abs(rounded - Math.round(rounded)) > 0.001;
  if (compact && !hasDecimals) {
    return `${Math.round(rounded)}`;
  }
  return hasDecimals ? rounded.toFixed(2).replace(/\.?0+$/, '') : `${Math.round(rounded)}`;
}

export function formatCurrency(amount: number, compact = false): string {
  if (compact && amount >= 10000) {
    return `¥${(amount / 10000).toFixed(1)}w`;
  }
  const rounded = Math.round(amount * 100) / 100;
  const hasDecimals = Math.abs(rounded - Math.round(rounded)) > 0.001;
  if (compact && !hasDecimals) {
    return `¥${Math.round(rounded)}`;
  }
  return hasDecimals ? `¥${rounded.toFixed(2)}` : `¥${Math.round(rounded)}`;
}

export function formatCurrencyExact(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return `¥${rounded.toFixed(2)}`;
}

export function getAdjacentDaysStrip(centerDateKey: string, radius = 3): { dateKey: string; day: number; weekdayShort: string }[] {
  const result: { dateKey: string; day: number; weekdayShort: string }[] = [];
  for (let i = -radius; i <= radius; i++) {
    const key = addDaysToKey(centerDateKey, i);
    const d = parseDateKey(key);
    const wdIndex = (d.getDay() + 6) % 7;
    result.push({
      dateKey: key,
      day: d.getDate(),
      weekdayShort: WEEKDAYS_SHORT[wdIndex],
    });
  }
  return result;
}
