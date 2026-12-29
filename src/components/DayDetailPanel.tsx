import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import { CircleAlert, Forward, MoreHorizontal, Plus, Trash2, X } from 'lucide-react';
import type {
  ChatSharePayload,
  Expense,
  ExpenseCurrency,
  OwnerFilter,
} from '../types/expense';
import { getExpenseCnyAmount, normalizeCurrency } from '../utils/currency';
import {
  formatChineseFullDate,
  formatChineseShortDate,
  formatCurrencyExact,
  getWeekdayLabel,
} from '../utils/date';
import { isNoSpendExpense } from '../utils/streak';
import { IosUserIcon } from './IosIcons';
import { LedgerShareCard } from './LedgerShareCard';
import { ExpenseEditorModal } from './ExpenseEditorModal';
import { DayDetailSheet } from './DayDetailSheet';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import type { ExpenseSyncStatus } from '../hooks/useExpenseWrites';

function SyncIndicator({ status, label }: { status?: ExpenseSyncStatus; label: string }) {
  const since = status?.since;
  const retry = status?.onRetry;
  const reduced = useReducedMotion();
  const [visibleSince, setVisibleSince] = useState<number>();
  useEffect(() => {
    if (since === undefined || retry) return;
    // Use queue time so reopening the day doesn't restart the one-second grace period.
    const delay = Math.min(1000, since + 1000 - Date.now());
    if (delay <= 0) { setVisibleSince(since); return; }
    const timer = window.setTimeout(() => setVisibleSince(since), delay);
    return () => window.clearTimeout(timer);
  }, [since, retry]);

  return (
    <span className="relative flex h-6 w-8 shrink-0 items-center justify-center">
      <AnimatePresence>
        {retry ? (
          <motion.button key="retry" type="button" aria-label={`${label}同步失败，点击重试`}
            className="absolute grid size-9 place-items-center rounded-full text-red-500 active:bg-red-50"
            exit={{ opacity: 0, pointerEvents: 'none' }} transition={{ duration: reduced ? 0 : 0.12 }}
            onKeyDown={event => event.stopPropagation()}
            onClick={event => { event.stopPropagation(); retry(); }}>
            <CircleAlert aria-hidden size={17} fill="currentColor" stroke="white" strokeWidth={2.5} />
          </motion.button>
        ) : since !== undefined && visibleSince === since && (
          <motion.span key="loading" role="status" aria-label={`${label}同步中`} className="absolute text-slate-400"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.14 }}>
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden
              className="motion-safe:animate-spin" style={{ animationTimingFunction: 'steps(8)' }}>
              {Array.from({ length: 8 }, (_, i) => (
                <path key={i} d="M8 1v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                  opacity={(i + 1) / 8} transform={`rotate(${i * 45} 8 8)`} />
              ))}
            </svg>
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

interface DayDetailPanelProps {
  sheet?: { highlightId?: string; onClose: () => void };
  ledgerPending: boolean;
  sync: ReadonlyMap<string, ExpenseSyncStatus>;
  dateKey: string;
  todayKey: string;
  expenses: Expense[];
  audMode: boolean;
  audToCnyRate: number;
  ownerFilter?: OwnerFilter;
  myUserId?: string;
  myName?: string;
  partnerId?: string;
  partnerName?: string;
  partnerAvatar?: string | null;
  onAddRow: (
    dateKey: string,
    title: string,
    amount: number,
    currency?: ExpenseCurrency,
  ) => void;
  onUpdateRow: (
    id: string,
    patch: { title?: string; amount?: number; currency?: ExpenseCurrency },
  ) => void;
  onDeleteRow: (expense: Expense) => void;
  onSetNoSpendDay: (dateKey: string) => void;
  onClearNoSpendDay: (dateKey: string) => void;
  onShareToChat?: (payload: {
    text?: string;
    share: ChatSharePayload;
  }) => Promise<void>;
  onOpenChat?: () => void;
}

interface SwipeableRowProps {
  index: number;
  expense: Expense;
  highlighted?: boolean;
  sync?: ExpenseSyncStatus;
  audToCnyRate: number;
  canShare: boolean;
  isMenuOpen: boolean;
  openMenuUpward: boolean;
  isSwipeOpen: boolean;
  onToggleMenu: (id: string | null) => void;
  onSwipeOpenChange: (id: string | null) => void;
  onEditRow: (expense: Expense) => void;
  onDeleteRow: (expense: Expense) => void;
  onShareRow?: (expense: Expense) => void;
}

const SwipeableRow: React.FC<SwipeableRowProps> = ({
  index,
  expense,
  highlighted,
  sync,
  audToCnyRate,
  canShare,
  isMenuOpen,
  openMenuUpward,
  isSwipeOpen,
  onToggleMenu,
  onSwipeOpenChange,
  onEditRow,
  onDeleteRow,
  onShareRow,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const justSwipedRef = useRef(false);
  const swipeCleanupRef = useRef<(() => void) | null>(null);
  const x = useMotionValue(0);
  const deleteBgOpacity = useTransform(x, [0, -8], [0, 1]);
  const rowCurrency = normalizeCurrency(expense.currency);
  const isAud = rowCurrency === 'AUD';
  const cnyAmount = getExpenseCnyAmount(expense, audToCnyRate);
  const showShareOption = Boolean(canShare && onShareRow && !expense.pendingSync);

  useEffect(() => {
    if (!isSwipeOpen) {
      animate(
        x,
        0,
        prefersReducedMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 450, damping: 38 },
      );
    }
  }, [isSwipeOpen, prefersReducedMotion, x]);

  useEffect(() => {
    return () => {
      swipeCleanupRef.current?.();
      swipeCleanupRef.current = null;
    };
  }, []);

  const snapSwipe = (open: boolean) => {
    if (open) {
      onSwipeOpenChange(expense.id);
      animate(
        x,
        -80,
        prefersReducedMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 450, damping: 38 },
      );
    } else {
      onSwipeOpenChange(null);
      animate(
        x,
        0,
        prefersReducedMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 450, damping: 38 },
      );
    }
  };

  const handleRowPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target instanceof Element && e.target.closest('button')) return;

    swipeCleanupRef.current?.();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const startOffset = x.get();
    let phase: 'pending' | 'horizontal' | 'vertical' = 'pending';
    let lastX = startX;
    let lastTime = performance.now();
    let velocityX = 0;

    const cleanup = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
      swipeCleanupRef.current = null;
    };

    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;

      if (phase === 'pending') {
        if (Math.hypot(dx, dy) < 6) return;
        if (Math.abs(dy) > Math.abs(dx)) {
          phase = 'vertical';
          cleanup();
          return;
        }
        phase = 'horizontal';
        justSwipedRef.current = true;
        if (isMenuOpen) onToggleMenu(null);
        window.getSelection()?.removeAllRanges();
      }

      if (phase === 'horizontal') {
        if (moveEvent.cancelable) {
          moveEvent.preventDefault();
        }
        window.getSelection()?.removeAllRanges();

        const now = performance.now();
        const dt = now - lastTime;
        if (dt > 0) {
          velocityX = (moveEvent.clientX - lastX) / dt;
        }
        lastX = moveEvent.clientX;
        lastTime = now;

        const raw = startOffset + dx;
        let clamped = raw;
        if (raw > 0) {
          clamped = 0;
        } else if (raw < -80) {
          clamped = Math.max(-88, -80 + (raw + 80) * 0.2);
        }
        x.set(clamped);
      }
    };

    const handleEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      cleanup();
      if (phase === 'horizontal') {
        const currentX = x.get();
        const dx = endEvent.clientX - startX;
        const shouldOpen =
          currentX <= -32 || (dx < -18 && velocityX < -0.25);
        snapSwipe(shouldOpen);
        window.setTimeout(() => {
          justSwipedRef.current = false;
        }, 120);
      }
    };

    window.addEventListener('pointermove', handleMove, { passive: false });
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
    swipeCleanupRef.current = cleanup;
  };

  const handleRowClick = () => {
    if (justSwipedRef.current) return;
    if (isSwipeOpen) {
      snapSwipe(false);
      return;
    }
    if (isMenuOpen) {
      onToggleMenu(null);
      return;
    }
    onEditRow(expense);
  };

  return (
    <div className="relative" data-day-highlight={highlighted || undefined}>
      {/* Swipe-to-Delete Track */}
      <div className="relative overflow-hidden">
        {/* Red Delete Action Revealed Behind Row on Left Swipe */}
        <motion.div
          style={{ opacity: deleteBgOpacity }}
          className="absolute inset-y-0 right-0 w-20 bg-rose-500 flex items-center justify-center"
        >
          <button
            type="button"
            onClick={() => {
              onSwipeOpenChange(null);
              onDeleteRow(expense);
            }}
            aria-label={`删除 ${expense.title || `第 ${index + 1} 项`}`}
            className="w-full h-full flex flex-col items-center justify-center gap-0.5 text-white text-xs font-medium active:bg-rose-600"
          >
            <Trash2 className="w-4 h-4" />
            <span>删除</span>
          </button>
        </motion.div>

        {/* Draggable Foreground Row (Tap to Edit in Popup, Swipe Left to Delete) */}
        <motion.div
          ref={rowRef}
          style={{ x }}
          onPointerDownCapture={handleRowPointerDownCapture}
          onClick={handleRowClick}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleRowClick();
            }
          }}
          aria-label={`编辑 ${expense.title || '未命名'}，${isAud ? 'A$' : '¥'}${expense.amount.toFixed(2)}`}
          className="relative z-10 bg-[#fbfbfa] touch-pan-y cursor-pointer active:bg-slate-100/70 transition-colors"
        >
          <div className="px-4 py-2.5">
            {/* Line 1: Name + Amount + Three-dot Menu Trigger (All Midline-Aligned) */}
            <div className="flex items-center gap-2.5 min-h-[38px]">
              <div className="flex-1 min-w-0 text-[14px] leading-5 font-medium text-slate-900 truncate">
                {expense.title || '未命名'}
              </div>

              <div className="min-w-24 sm:min-w-28 shrink-0 flex items-center justify-end gap-0.5 font-num text-[14px] leading-5 font-semibold text-slate-900">
                <SyncIndicator status={sync} label={expense.title || '账单'} />
                <span
                  className={`text-xs ${
                    isAud ? 'text-emerald-600 font-semibold' : 'text-slate-400 font-normal'
                  }`}
                >
                  {isAud ? 'A$' : '¥'}
                </span>
                <span>{expense.amount.toFixed(2)}</span>
              </div>

              <div className="w-8 shrink-0 flex items-center justify-end">
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSwipeOpenChange(null);
                    onToggleMenu(isMenuOpen ? null : expense.id);
                  }}
                  aria-label={`更多操作 ${expense.title || `第 ${index + 1} 项`}`}
                  aria-expanded={isMenuOpen}
                  className="w-8 h-8 flex items-center justify-center rounded-full text-slate-400 active:bg-slate-100 active:text-slate-700"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Line 2 (AUD Mode): Label + Converted CNY Amount Right-Aligned to Amount */}
            {isAud && (
              <div className="mt-0.5 flex items-center gap-2.5 min-h-[18px]">
                <div className="flex-1 min-w-0 text-[11px] text-slate-400">澳元</div>
                <div className="w-24 sm:w-28 shrink-0 text-right font-num text-[11px] font-medium text-emerald-600 leading-none">
                  ≈ ¥{cnyAmount.toFixed(2)}
                </div>
                <div className="w-8 shrink-0" />
              </div>
            )}
          </div>
        </motion.div>
      </div>

      {/* Three-Dot Overflow Menu */}
      <AnimatePresence>
        {isMenuOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: openMenuUpward ? 4 : -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: openMenuUpward ? 4 : -4 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.14 }}
            onPointerDown={(e) => e.stopPropagation()}
            className={`absolute right-4 z-30 min-w-[118px] bg-[#fbfbfa] rounded-2xl border border-slate-200/90 shadow-xl py-1 ${
              openMenuUpward ? 'bottom-full mb-1' : 'top-12'
            }`}
          >
            {showShareOption && onShareRow && (
              <button
                type="button"
                onClick={() => {
                  onToggleMenu(null);
                  onShareRow(expense);
                }}
                className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-medium text-slate-800 active:bg-slate-50"
              >
                <Forward className="w-4 h-4 text-slate-500 shrink-0" />
                <span>转发</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onToggleMenu(null);
                onDeleteRow(expense);
              }}
              className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-medium text-rose-600 active:bg-rose-50"
            >
              <Trash2 className="w-4 h-4 text-rose-500 shrink-0" />
              <span>删除</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const ReadOnlyRow: React.FC<{
  index: number;
  expense: Expense;
  highlighted?: boolean;
  audToCnyRate: number;
  canShare: boolean;
  onShareRow?: (expense: Expense) => void;
}> = ({ index, expense, highlighted, audToCnyRate, canShare, onShareRow }) => {
  const isAud = expense.currency === 'AUD';
  const cnyAmount = getExpenseCnyAmount(expense, audToCnyRate);

  return (
    <div className="px-4 py-2.5" data-day-highlight={highlighted || undefined}>
      <div className="flex items-center gap-2.5 min-h-[38px]">
        <div className="min-w-0 flex-1 text-[14px] font-medium text-slate-900 truncate">
          {expense.title || '未命名'}
        </div>

        <div className="w-24 sm:w-28 shrink-0 flex items-center justify-end gap-0.5 font-num text-[14px] font-semibold text-slate-900">
          <span
            className={`text-xs ${
              isAud ? 'text-emerald-600' : 'text-slate-400 font-normal'
            }`}
          >
            {isAud ? 'A$' : '¥'}
          </span>
          <span>{expense.amount.toFixed(2)}</span>
        </div>

        {canShare && onShareRow && (
          <div className="w-8 shrink-0 flex items-center justify-end">
            <button
              type="button"
              onClick={() => onShareRow(expense)}
              aria-label={`转发 ${expense.title || `第 ${index + 1} 项`} 到聊天`}
              className="w-8 h-8 flex items-center justify-center rounded-full text-slate-400 active:bg-slate-100 active:text-emerald-600"
            >
              <Forward className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {isAud && (
        <div className="mt-0.5 flex items-center gap-2.5 min-h-[18px]">
          <div className="flex-1 min-w-0 text-[11px] text-slate-400">澳元</div>
          <div className="w-24 sm:w-28 shrink-0 font-num text-[11px] font-medium text-emerald-600 text-right leading-none">
            ≈ ¥{cnyAmount.toFixed(2)}
          </div>
          {canShare && onShareRow && <div className="w-8 shrink-0" />}
        </div>
      )}
    </div>
  );
};

export const DayDetailPanel: React.FC<DayDetailPanelProps> = ({
  sheet,
  ledgerPending,
  sync,
  dateKey,
  todayKey,
  expenses,
  audMode,
  audToCnyRate,
  ownerFilter = 'mine',
  myUserId,
  myName,
  partnerId,
  partnerName,
  partnerAvatar,
  onAddRow,
  onUpdateRow,
  onDeleteRow,
  onSetNoSpendDay,
  onClearNoSpendDay,
  onShareToChat,
  onOpenChat,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const currentYear = Number(todayKey.slice(0, 4));
  const [editorState, setEditorState] = useState<
    { mode: 'add' } | { mode: 'edit'; expense: Expense } | null
  >(null);
  const [shareDraft, setShareDraft] = useState<ChatSharePayload | null>(null);
  const [shareNote, setShareNote] = useState('');
  const [isSendingShare, setIsSendingShare] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [confirmNoSpendOpen, setConfirmNoSpendOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null);

  useBodyScrollLock(Boolean(shareDraft || confirmNoSpendOpen));

  const canShare = Boolean(onShareToChat && partnerName && partnerId && myUserId);

  const dayExpenses = useMemo(
    () => expenses.filter((item) => item.date === dateKey),
    [expenses, dateKey],
  );

  const regularExpenses = useMemo(
    () => dayExpenses.filter((item) => !isNoSpendExpense(item)),
    [dayExpenses],
  );

  const hasNoSpendMarker = useMemo(
    () => dayExpenses.some((item) => isNoSpendExpense(item)),
    [dayExpenses],
  );

  const isNoSpendDay = hasNoSpendMarker && regularExpenses.length === 0;

  const savedTotal = useMemo(
    () =>
      Math.round(
        regularExpenses.reduce(
          (sum, item) => sum + getExpenseCnyAmount(item, audToCnyRate),
          0,
        ) * 100,
      ) / 100,
    [audToCnyRate, regularExpenses],
  );

  const isReadOnlyView = Boolean(partnerName) && ownerFilter === 'partner';
  const daySync = isReadOnlyView ? [] : [...sync].filter(([, status]) => status.date === dateKey);
  const markerSync = daySync.find(([, status]) => status.noSpend)?.[1];
  const removedSync = daySync.find(([id, status]) => !status.noSpend && !dayExpenses.some(row => row.id === id))?.[1];

  useEffect(() => {
    setEditorState(null);
    setShareDraft(null);
    setShareNote('');
    setShareError(null);
    setConfirmNoSpendOpen(false);
    setOpenMenuId(null);
    setOpenSwipeId(null);
  }, [dateKey, ownerFilter]);

  useEffect(() => {
    if (!openMenuId) return;
    const handlePointerDown = () => {
      setOpenMenuId(null);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [openMenuId]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmNoSpendOpen || shareDraft || openMenuId) e.preventDefault();
        if (confirmNoSpendOpen) {
          setConfirmNoSpendOpen(false);
        } else if (shareDraft) {
          setShareDraft(null);
          setShareNote('');
        } else if (openMenuId) {
          setOpenMenuId(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmNoSpendOpen, openMenuId, shareDraft]);

  const handleOpenShareExpense = (expense: Expense) => {
    if (!canShare || !myUserId || !partnerId || !partnerName) return;
    if (expense.pendingSync) return;
    const isMine = expense.isMine !== false;
    const currency = normalizeCurrency(expense.currency);
    const cnyAmount =
      currency === 'AUD' ? getExpenseCnyAmount(expense, audToCnyRate) : undefined;
    setShareDraft({
      kind: 'expense',
      date: expense.date,
      ownerId: isMine ? myUserId : partnerId,
      ownerName: isMine ? (myName || '我') : partnerName,
      title: expense.title || '未命名',
      amount: Math.round(expense.amount * 100) / 100,
      currency,
      ...(cnyAmount !== undefined ? { cnyAmount } : {}),
    });
    setShareNote('');
    setShareError(null);
  };

  const handleOpenShareDayTotal = () => {
    if (!canShare || !myUserId || !partnerId || !partnerName || dayExpenses.length === 0) {
      return;
    }
    const isPartnerView = ownerFilter === 'partner';
    const ownerId = isPartnerView ? partnerId : myUserId;
    const ownerName = isPartnerView ? partnerName : (myName || '我');
    setShareDraft({
      kind: 'day_total',
      date: dateKey,
      ownerId,
      ownerName,
      title: isNoSpendDay
        ? `${formatChineseFullDate(dateKey, currentYear)} 无消费`
        : `${formatChineseFullDate(dateKey, currentYear)} 消费合计`,
      amount: savedTotal,
      currency: 'CNY',
      itemCount: isNoSpendDay ? 0 : regularExpenses.length,
      previewItems: isNoSpendDay
        ? []
        : regularExpenses.slice(0, 3).map((item) => ({
            title: item.title || '未命名',
            amount: Math.round(item.amount * 100) / 100,
            currency: normalizeCurrency(item.currency),
          })),
    });
    setShareNote('');
    setShareError(null);
  };

  const handleConfirmShare = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!shareDraft || !onShareToChat || isSendingShare) return;
    setIsSendingShare(true);
    setShareError(null);
    try {
      await onShareToChat({
        text: shareNote.trim() || undefined,
        share: shareDraft,
      });
      setShareDraft(null);
      setShareNote('');
      onOpenChat?.();
    } catch (err) {
      setShareError(err instanceof Error ? err.message : '转发失败，请重试');
    } finally {
      setIsSendingShare(false);
    }
  };

  const isToday = dateKey === todayKey;
  const title = `${formatChineseFullDate(dateKey, currentYear)} 消费详情`;
  const addButton = !isReadOnlyView && (
    <button
      type="button"
      disabled={ledgerPending}
      onClick={() => setEditorState({ mode: 'add' })}
      className={`disabled:opacity-50 px-3.5 py-1.5 rounded-full bg-emerald-500 text-white font-semibold shadow-[0_4px_12px_rgba(16,185,129,0.24)] inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 active:scale-95 transition-transform ${sheet ? 'w-full min-h-11 text-sm' : 'min-h-[36px] text-xs'}`}
    >
      <Plus className={sheet ? 'size-4' : 'size-3.5'} />
      <span>记一笔</span>
    </button>
  );

  const heading = (
    <div className={`pb-3 flex items-center justify-between gap-2.5 ${sheet ? 'pl-4 pr-14 pt-7 shrink-0' : 'px-4 sm:px-5 pt-3.5'}`}>
      <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
        <h2 className="text-[15px] sm:text-base font-semibold text-slate-900 tabular-nums tracking-tight whitespace-nowrap">
          {formatChineseFullDate(dateKey, currentYear)} {getWeekdayLabel(dateKey)}
        </h2>
        <div className="flex items-center gap-1.5 text-xs text-slate-400">
          {isToday && <span className="text-emerald-600 font-medium">今天</span>}
          {isReadOnlyView && (
            <>
              {isToday && <span aria-hidden="true">·</span>}
              <span>{partnerName || '对方'}</span>
            </>
          )}
          {isReadOnlyView && isNoSpendDay && (
            <>
              <span aria-hidden="true">·</span>
              <span>无消费</span>
            </>
          )}
          {regularExpenses.length > 0 && (
            <>
              {(isToday || isReadOnlyView) && <span aria-hidden="true">·</span>}
              <span className="font-num">{regularExpenses.length} 笔</span>
            </>
          )}
          {removedSync && <SyncIndicator status={removedSync} label="账单删除" />}
        </div>
      </div>
      {!sheet && addButton}
    </div>
  );

  const content = (
    <>
      {/* Compact No-Spend Toggle Strip (Own View Only) */}
      {!isReadOnlyView && (
        <div className="px-4 sm:px-5 pt-3 pb-3.5 border-t border-slate-100 flex items-center justify-between gap-3">
          <span className="mr-auto text-xs sm:text-[13px] font-medium text-slate-600">无消费</span>
          <SyncIndicator status={markerSync} label="无消费" />
          <button
            type="button"
            role="switch"
            aria-label="无消费"
            disabled={ledgerPending}
            aria-checked={isNoSpendDay}
            onClick={() => {
              if (isNoSpendDay) {
                onClearNoSpendDay(dateKey);
              } else if (regularExpenses.length > 0) {
                setConfirmNoSpendOpen(true);
              } else {
                onSetNoSpendDay(dateKey);
              }
            }}
            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
              isNoSpendDay ? 'bg-emerald-500' : 'bg-slate-200'
            }`}
          >
            <span
              className={`block w-5 h-5 rounded-full bg-[#fbfbfa] shadow-sm transition-transform ${
                isNoSpendDay ? 'translate-x-5.5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>
      )}

      {!isNoSpendDay && (
        <>
          {/* Expense Item Feed */}
          <div className="border-t border-slate-100/90 divide-y divide-slate-100/90">
            {regularExpenses.length > 0 ? (
              regularExpenses.map((item, idx) =>
                isReadOnlyView || item.isMine === false ? (
                  <ReadOnlyRow
                    key={item.id}
                    highlighted={sheet?.highlightId === item.id}
                    index={idx}
                    expense={item}
                    audToCnyRate={audToCnyRate}
                    canShare={canShare}
                    onShareRow={handleOpenShareExpense}
                  />
                ) : (
                  <SwipeableRow
                    key={item.id}
                    highlighted={sheet?.highlightId === item.id}
                    index={idx}
                    expense={item}
                    sync={sync.get(item.id)}
                    audToCnyRate={audToCnyRate}
                    canShare={canShare}
                    isMenuOpen={openMenuId === item.id}
                    openMenuUpward={
                      regularExpenses.length > 1 && idx === regularExpenses.length - 1
                    }
                    isSwipeOpen={openSwipeId === item.id}
                    onToggleMenu={setOpenMenuId}
                    onSwipeOpenChange={setOpenSwipeId}
                    onEditRow={(exp) => setEditorState({ mode: 'edit', expense: exp })}
                    onDeleteRow={onDeleteRow}
                    onShareRow={handleOpenShareExpense}
                  />
                ),
              )
            ) : (
              <div className="py-8 px-4 text-center text-xs text-slate-400">
                {ledgerPending ? null : isReadOnlyView ? '无记录' : '暂无记录'}
              </div>
            )}
          </div>

          {/* Card Footer: Total + Forward */}
          <div className="px-4 sm:px-5 py-3.5 border-t border-slate-100 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <span className="text-xs font-medium text-slate-400">合计</span>
                <span className="font-num text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                  {ledgerPending ? '—' : formatCurrencyExact(savedTotal)}
                </span>
              </div>
              {(audMode || dayExpenses.some((item) => item.currency === 'AUD')) && (
                <div className="mt-0.5 flex items-center gap-2 text-[11px]">
                  <span className="font-num text-slate-400 truncate">
                    1 AUD ≈ ¥{audToCnyRate.toFixed(2)}
                  </span>
                </div>
              )}
            </div>

            {canShare && regularExpenses.length > 0 && (
              <button
                type="button"
                onClick={handleOpenShareDayTotal}
                aria-label="转发当日总额到聊天"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full bg-slate-100 text-slate-600 active:bg-slate-200 active:text-emerald-600 shrink-0"
              >
                <Forward className="w-4 h-4" />
              </button>
            )}
          </div>
        </>
      )}
    </>
  );

  const panel = (
    <section
      aria-label={title}
      className={sheet ? 'flex max-h-[70dvh] flex-col pb-[var(--safe-bottom-compact)]'
        : 'bg-[#fbfbfa] rounded-3xl shadow-[0_8px_28px_rgba(0,0,0,0.24)] flex flex-col'}
    >
      {heading}
      {sheet ? (
        <div data-day-scroll className="relative min-h-0 overflow-y-auto overscroll-contain no-scrollbar">
          {content}
        </div>
      ) : content}
      {sheet && addButton && <div className="shrink-0 px-4 pt-2">{addButton}</div>}
    </section>
  );

  const overlays = (
    <>
      {/* Add / Edit Popup with Front-End Numeric Keypad */}
      <ExpenseEditorModal
        isOpen={Boolean(editorState)}
        mode={editorState?.mode ?? 'add'}
        dateKey={dateKey}
        currentYear={currentYear}
        initialExpense={editorState?.mode === 'edit' ? editorState.expense : null}
        audMode={audMode}
        audToCnyRate={audToCnyRate}
        onClose={() => setEditorState(null)}
        onSave={({ title, amount, currency }) => {
          if (!editorState) return;
          if (editorState.mode === 'edit') {
            onUpdateRow(editorState.expense.id, { title, amount, currency });
          } else {
            onAddRow(dateKey, title, amount, currency);
          }
          setEditorState(null);
        }}
        onDelete={
          editorState?.mode === 'edit'
            ? () => {
                const target = editorState.expense;
                setEditorState(null);
                onDeleteRow(target);
              }
            : undefined
        }
      />

      {/* Confirm Clear Records for No-Spend Day */}
      <AnimatePresence>
        {confirmNoSpendOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.16 }}
            onClick={() => setConfirmNoSpendOpen(false)}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4 touch-none"
          >
            <motion.div
              initial={{ y: prefersReducedMotion ? 0 : 28, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: prefersReducedMotion ? 0 : 28, opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-sm bg-[#fbfbfa] rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl p-5 pb-[var(--safe-bottom-compact)] sm:pb-5 space-y-4"
            >
              <div className="space-y-1.5">
                <h3 className="text-base font-semibold text-slate-900">
                  设为当日无消费？
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  当日已有 {regularExpenses.length} 条消费记录，选择「无消费」将会清空当日已记录的账目。
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setConfirmNoSpendOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl bg-slate-100 text-slate-700 text-sm font-medium active:bg-slate-200"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmNoSpendOpen(false);
                    onSetNoSpendDay(dateKey);
                  }}
                  className="flex-1 min-h-[44px] rounded-xl bg-rose-600 text-white text-sm font-semibold active:opacity-85"
                >
                  清空并设为无消费
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Forward Confirm Sheet (#1a1a22 Theme Gray + #fbfbfa Card & Input) */}
      <AnimatePresence>
        {shareDraft && (
          <motion.div
            key="share-confirm-sheet"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.18 }}
            onClick={() => {
              setShareDraft(null);
              setShareNote('');
            }}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4 touch-none"
          >
            <motion.form
              initial={{ y: prefersReducedMotion ? 0 : '100%' }}
              animate={{ y: 0 }}
              exit={{ y: prefersReducedMotion ? 0 : '100%' }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 420, damping: 38, mass: 0.9 }
              }
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleConfirmShare}
              className="w-full sm:max-w-sm max-h-[92vh] overflow-y-auto overscroll-contain touch-pan-y bg-[#1a1a22] rounded-t-3xl sm:rounded-3xl border border-white/10 shadow-2xl p-4 pb-[var(--safe-bottom-compact)] sm:pb-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {partnerAvatar ? (
                    <img
                      src={partnerAvatar}
                      alt={partnerName || ''}
                      referrerPolicy="no-referrer"
                      className="w-7 h-7 rounded-full object-cover ring-1 ring-white/20 shrink-0"
                    />
                  ) : (
                    <IosUserIcon className="w-7 h-7 text-slate-400 shrink-0" />
                  )}
                  <span className="text-sm font-semibold text-[#fbfbfa] truncate">
                    发送给 {partnerName}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShareDraft(null);
                    setShareNote('');
                  }}
                  aria-label="取消发送"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-slate-300 active:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <LedgerShareCard share={shareDraft} compact />

              <input
                type="text"
                maxLength={500}
                value={shareNote}
                onChange={(e) => setShareNote(e.target.value)}
                placeholder="附带留言（可选）..."
                aria-label="附带留言"
                className="w-full min-h-[44px] px-4 rounded-2xl bg-[#fbfbfa] text-[16px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
              />

              {shareError && (
                <div className="text-xs text-rose-400 px-1">{shareError}</div>
              )}

              <button
                type="submit"
                disabled={isSendingShare}
                className="w-full min-h-[44px] rounded-2xl bg-emerald-500 text-white text-sm font-semibold shadow-sm active:opacity-85 disabled:opacity-50"
              >
                {isSendingShare ? '发送中...' : '发送到聊天'}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );

  return sheet ? (
    <DayDetailSheet {...sheet} title={title} overlays={overlays}
      overlayOpen={Boolean(editorState || shareDraft || confirmNoSpendOpen)}>
      {panel}
    </DayDetailSheet>
  ) : <>{panel}{overlays}</>;
};
