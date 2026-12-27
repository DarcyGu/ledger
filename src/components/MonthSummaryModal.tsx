import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { RefreshCw, Sparkles, X } from 'lucide-react';
import type { Expense, MonthlyAiSummary, OwnerFilter } from '../types/expense';
import { getExpenseCnyAmount } from '../utils/currency';
import { isNoSpendExpense } from '../utils/streak';
import {
  addMonthsToYm,
  formatChineseMonth,
  formatChineseShortDate,
  formatCurrencyExact,
  getMonthKey,
} from '../utils/date';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

interface MonthSummaryModalProps {
  isOpen: boolean;
  year: number;
  monthIndex: number;
  expenses: Expense[];
  audToCnyRate: number;
  ownerFilter?: OwnerFilter;
  myUserId?: string;
  partnerId?: string;
  onClose: () => void;
}

interface CachedSummaryRecord {
  signature: string;
  updatedAt: number;
  summary: MonthlyAiSummary;
}

const SUMMARY_CACHE_KEY = 'daxi_ledger_ai_summary_v1';

function buildExpenseSignature(items: Expense[]): string {
  const sorted = [...items].sort((a, b) =>
    a.date === b.date ? a.id.localeCompare(b.id) : a.date.localeCompare(b.date),
  );
  return sorted
    .map((item) => `${item.date}:${item.title}:${item.amount.toFixed(2)}`)
    .join('|');
}

function getSummaryCacheKeyName(scopeKey: string): string {
  return `${SUMMARY_CACHE_KEY}_${scopeKey}`;
}

function readCachedSummary(scopeKey: string, monthKey: string): CachedSummaryRecord | null {
  try {
    const raw = window.localStorage.getItem(getSummaryCacheKeyName(scopeKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, CachedSummaryRecord>;
    return parsed?.[monthKey] ?? null;
  } catch {
    return null;
  }
}

function writeCachedSummary(scopeKey: string, monthKey: string, record: CachedSummaryRecord): void {
  try {
    const storageKey = getSummaryCacheKeyName(scopeKey);
    const raw = window.localStorage.getItem(storageKey);
    const parsed = raw ? (JSON.parse(raw) as Record<string, CachedSummaryRecord>) : {};
    parsed[monthKey] = record;
    window.localStorage.setItem(storageKey, JSON.stringify(parsed));
  } catch {
    // Ignore storage quota errors
  }
}

export const MonthSummaryModal: React.FC<MonthSummaryModalProps> = ({
  isOpen,
  year,
  monthIndex,
  expenses,
  audToCnyRate,
  ownerFilter = 'mine',
  myUserId,
  partnerId,
  onClose,
}) => {
  const prefersReducedMotion = useReducedMotion();
  useBodyScrollLock(isOpen);
  const monthKey = getMonthKey(year, monthIndex);
  const monthLabel = formatChineseMonth(year, monthIndex);

  const scopeKey = useMemo(() => {
    if (ownerFilter === 'partner' && partnerId) {
      return `user_${partnerId}`;
    }
    return myUserId ? `user_${myUserId}` : 'local_user';
  }, [ownerFilter, myUserId, partnerId]);

  const prevYm = useMemo(() => addMonthsToYm(year, monthIndex, -1), [year, monthIndex]);
  const prevMonthKey = getMonthKey(prevYm.year, prevYm.monthIndex);

  const {
    monthExpenses,
    monthTotal,
    previousMonthTotal,
    activeDays,
    dailyAverage,
    peakDay,
    topExpense,
    signature,
  } = useMemo(() => {
    const currentItems: Expense[] = [];
    let currentSum = 0;
    let prevSum = 0;
    const dayMap = new Map<string, number>();

    for (const item of expenses) {
      if (isNoSpendExpense(item)) continue;
      const cnyAmount = getExpenseCnyAmount(item, audToCnyRate);
      if (item.date.startsWith(monthKey)) {
        currentItems.push({ ...item, amount: cnyAmount });
        currentSum += cnyAmount;
        dayMap.set(item.date, (dayMap.get(item.date) ?? 0) + cnyAmount);
      } else if (item.date.startsWith(prevMonthKey)) {
        prevSum += cnyAmount;
      }
    }

    let bestDay: { date: string; total: number } | null = null;
    for (const [date, sum] of dayMap.entries()) {
      if (!bestDay || sum > bestDay.total) {
        bestDay = { date, total: Math.round(sum * 100) / 100 };
      }
    }

    let maxItem: Expense | null = null;
    for (const item of currentItems) {
      if (!maxItem || item.amount > maxItem.amount) {
        maxItem = item;
      }
    }

    const daysCount = dayMap.size;
    return {
      monthExpenses: currentItems,
      monthTotal: Math.round(currentSum * 100) / 100,
      previousMonthTotal: Math.round(prevSum * 100) / 100,
      activeDays: daysCount,
      dailyAverage: daysCount > 0 ? Math.round((currentSum / daysCount) * 100) / 100 : 0,
      peakDay: bestDay,
      topExpense: maxItem,
      signature: buildExpenseSignature(currentItems),
    };
  }, [audToCnyRate, expenses, monthKey, prevMonthKey]);

  const [summary, setSummary] = useState<MonthlyAiSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const requestSummary = useCallback(
    async (forceRefresh = false) => {
      if (monthExpenses.length === 0) {
        setSummary(null);
        setError(null);
        setLoading(false);
        return;
      }

      if (!forceRefresh) {
        const cached = readCachedSummary(scopeKey, monthKey);
        if (cached && cached.signature === signature) {
          setSummary(cached.summary);
          setError(null);
          setLoading(false);
          return;
        }
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      let didClientTimeout = false;
      const timeoutTimer = window.setTimeout(() => {
        didClientTimeout = true;
        controller.abort();
      }, 28_000);

      setLoading(true);
      setError(null);

      try {
        const postSummary = async (endpoint: string) => {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              monthKey,
              monthLabel,
              expenses: monthExpenses.map((item) => ({
                date: item.date,
                title: item.title,
                amount: item.amount,
              })),
              previousMonthTotal: previousMonthTotal > 0 ? previousMonthTotal : undefined,
            }),
          });

          const contentType = response.headers.get('content-type') || '';
          const isJson = contentType.toLowerCase().includes('application/json');
          const rawText = isJson ? await response.text().catch(() => '') : '';
          let payload: { summary?: MonthlyAiSummary; error?: string } | null = null;
          if (rawText.trim()) {
            try {
              payload = JSON.parse(rawText.trim()) as {
                summary?: MonthlyAiSummary;
                error?: string;
              };
            } catch {
              payload = null;
            }
          }
          return { response, isJson: Boolean(isJson && payload), payload };
        };

        let result = await postSummary('/api/ai/edge-summary');
        const missingKeyError = result.payload?.error?.includes('未检测到 ARK_API_KEY');
        const shouldTryMonthlyFallback =
          !missingKeyError &&
          (result.response.status === 404 || result.response.status === 405);

        if (shouldTryMonthlyFallback) {
          const monthlyResult = await postSummary('/api/ai/monthly-summary').catch(() => null);
          if (monthlyResult && monthlyResult.isJson && monthlyResult.response.status !== 404) {
            result = monthlyResult;
          }
        }

        const { response, isJson, payload } = result;

        if (payload?.error) {
          throw new Error(payload.error);
        }

        if (response.ok && (!isJson || !payload?.summary)) {
          throw new Error('AI 服务未就绪，请检查部署配置');
        }

        if (!isJson) {
          throw new Error(
            `服务端响应异常（${response.status}），请检查环境变量 ARK_API_KEY 或平台函数日志`,
          );
        }

        if (!response.ok || !payload?.summary) {
          throw new Error(`分析请求失败（${response.status}）`);
        }

        if (controller.signal.aborted) return;

        setSummary(payload.summary);
        setError(null);
        writeCachedSummary(scopeKey, monthKey, {
          signature,
          updatedAt: Date.now(),
          summary: payload.summary,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (didClientTimeout) {
            setError('AI 分析响应超时，请点击重试');
            setLoading(false);
          }
          return;
        }
        setError(err instanceof Error ? err.message : 'AI 分析失败，请稍后重试');
      } finally {
        window.clearTimeout(timeoutTimer);
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [monthExpenses, monthKey, monthLabel, previousMonthTotal, scopeKey, signature],
  );

  useEffect(() => {
    if (!isOpen) {
      abortControllerRef.current?.abort();
      return;
    }
    const cached = readCachedSummary(scopeKey, monthKey);
    if (cached && cached.signature === signature) {
      setSummary(cached.summary);
      setError(null);
      setLoading(false);
    } else {
      setSummary(null);
      setError(null);
      setLoading(false);
    }
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [isOpen, monthKey, scopeKey, signature]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const momDiffPct =
    previousMonthTotal > 0
      ? Math.round(((monthTotal - previousMonthTotal) / previousMonthTotal) * 1000) / 10
      : null;

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${monthLabel} 月报`}
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/55 backdrop-blur-xs touch-none"
          />

          {/* Sliding Sheet */}
          <motion.div
            initial={{ y: prefersReducedMotion ? 0 : '100%' }}
            animate={{ y: 0 }}
            exit={{ y: prefersReducedMotion ? 0 : '100%' }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 420, damping: 38, mass: 0.9 }
            }
            className="relative z-10 w-full max-w-2xl bg-[#1a1a22] rounded-t-3xl sm:rounded-3xl border border-white/10 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col pb-[var(--safe-bottom-compact)] sm:pb-0"
          >
            {/* Mobile Sheet Handle */}
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-[#1a1a22] shrink-0 touch-none">
              <div className="w-10 h-1 rounded-full bg-white/20" />
            </div>

        {/* Sticky Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-white/10 bg-[#1a1a22] shrink-0 touch-none">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-[#fbfbfa] tracking-tight truncate">
              {monthLabel}
            </h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 font-num">
              <span>{activeDays}天</span>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span>{monthExpenses.length}笔</span>
              {momDiffPct !== null && (
                <>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span>
                    环比 {momDiffPct >= 0 ? `+${momDiffPct}%` : `${momDiffPct}%`}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {(summary || loading) && monthExpenses.length > 0 && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void requestSummary(true)}
                className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-xl bg-white/14 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 disabled:opacity-50 active:opacity-75"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>重新生成</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭月报"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-300 active:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto overscroll-contain touch-pan-y flex-1 px-4 sm:px-6 py-5 space-y-5">
          {/* Deterministic Monthly Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="bg-[#fbfbfa] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="text-[11px] text-slate-500">{monthLabel}总支出</div>
              <div className="mt-1 font-num text-base sm:text-lg font-bold text-emerald-600 truncate">
                {formatCurrencyExact(monthTotal)}
              </div>
            </div>

            <div className="bg-[#fbfbfa] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="text-[11px] text-slate-500">记账日均</div>
              <div className="mt-1 font-num text-base sm:text-lg font-bold text-slate-900 truncate">
                {formatCurrencyExact(dailyAverage)}
              </div>
            </div>

            <div className="bg-[#fbfbfa] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="text-[11px] text-slate-500">
                单日最高{peakDay ? ` · ${formatChineseShortDate(peakDay.date)}` : ''}
              </div>
              <div className="mt-1 font-num text-base sm:text-lg font-bold text-slate-900 truncate">
                {peakDay ? formatCurrencyExact(peakDay.total) : '¥0.00'}
              </div>
            </div>

            <div className="bg-[#fbfbfa] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="text-[11px] text-slate-500 truncate">
                单笔最高{topExpense ? ` · ${topExpense.title}` : ''}
              </div>
              <div className="mt-1 font-num text-base sm:text-lg font-bold text-slate-900 truncate">
                {topExpense ? formatCurrencyExact(topExpense.amount) : '¥0.00'}
              </div>
            </div>
          </div>

          {/* Empty Month State */}
          {monthExpenses.length === 0 ? (
            <div className="bg-[#fbfbfa] rounded-2xl py-10 text-center text-sm text-slate-400">
              {monthLabel}暂无记录
            </div>
          ) : loading ? (
            /* Loading State */
            <div className="bg-[#fbfbfa] rounded-2xl p-4 space-y-4" aria-live="polite">
              <div className="text-xs font-medium text-slate-500">
                分析中...
              </div>
              <div className="space-y-2.5">
                <div className="h-5 w-3/4 rounded bg-slate-100" />
                <div className="h-4 w-full rounded bg-slate-100" />
                <div className="h-4 w-5/6 rounded bg-slate-100" />
              </div>
              <div className="pt-2 space-y-3">
                <div className="h-9 w-full rounded-lg bg-slate-100" />
                <div className="h-9 w-full rounded-lg bg-slate-100" />
                <div className="h-9 w-full rounded-lg bg-slate-100" />
              </div>
            </div>
          ) : error ? (
            /* Error State */
            <div className="border border-slate-200 bg-[#fbfbfa] rounded-2xl p-4 space-y-3">
              <div className="text-sm font-medium text-slate-800">{error}</div>
              <button
                type="button"
                onClick={() => void requestSummary(true)}
                className="min-h-[40px] px-4 rounded-xl bg-emerald-500 text-white text-xs font-semibold active:opacity-85"
              >
                重试
              </button>
            </div>
          ) : summary ? (
            <>
              {/* Headline & Narrative Overview */}
              <div className="bg-[#fbfbfa] rounded-2xl p-4 space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-snug text-balance">
                  {summary.headline}
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">{summary.overview}</p>
              </div>

              {/* Category Breakdown */}
              {summary.categories.length > 0 && (
                <div className="bg-[#fbfbfa] rounded-2xl p-4 space-y-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="font-semibold text-slate-900">分类占比</span>
                  </div>

                  <div className="space-y-3.5">
                    {summary.categories.map((cat, idx) => {
                      const barWidth = Math.max(4, Math.min(100, cat.percentage));
                      return (
                        <div key={`${cat.name}-${idx}`} className="space-y-1.5">
                          <div className="flex items-baseline justify-between gap-3">
                            <div className="min-w-0 flex items-baseline gap-2">
                              <span className="text-sm font-semibold text-slate-900 whitespace-nowrap">
                                {cat.name}
                              </span>
                              {cat.items.length > 0 && (
                                <span className="text-xs text-slate-400 truncate">
                                  {cat.items.join(' · ')}
                                </span>
                              )}
                            </div>

                            <div className="flex items-baseline gap-2.5 shrink-0 font-num">
                              <span className="text-xs text-slate-500">
                                {cat.percentage.toFixed(1)}%
                              </span>
                              <span className="text-sm font-semibold text-slate-900">
                                {formatCurrencyExact(cat.total)}
                              </span>
                            </div>
                          </div>

                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                idx === 0
                                  ? 'bg-emerald-500'
                                  : idx === 1
                                    ? 'bg-emerald-400'
                                    : idx === 2
                                      ? 'bg-emerald-300'
                                      : 'bg-emerald-200'
                              }`}
                              style={{ width: `${barWidth}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Concrete Highlights */}
              {summary.highlights.length > 0 && (
                <div className="bg-[#fbfbfa] rounded-2xl p-4 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <div className="text-xs font-semibold text-slate-900">消费洞察</div>
                  <ol className="divide-y divide-slate-100">
                    {summary.highlights.map((item, idx) => (
                      <li key={idx} className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-3">
                        <span className="font-num text-xs font-semibold text-emerald-600 shrink-0 mt-0.5">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="text-sm text-slate-700 leading-relaxed">{item}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* Actionable Suggestions */}
              {summary.suggestions.length > 0 && (
                <div className="bg-[#fbfbfa] rounded-2xl p-4 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <div className="text-xs font-semibold text-emerald-700">建议</div>
                  <ol className="space-y-2">
                    {summary.suggestions.map((tip, idx) => (
                      <li key={idx} className="flex items-start gap-2.5">
                        <span className="font-num text-xs font-semibold text-emerald-600 shrink-0 mt-0.5">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="text-sm text-slate-800 leading-relaxed">{tip}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          ) : (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => void requestSummary(false)}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-emerald-500 text-white text-sm font-semibold active:opacity-85 transition-opacity shadow-sm"
              >
                <Sparkles className="w-4 h-4 text-white" />
                <span>AI分析</span>
              </button>
            </div>
          )}
        </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
