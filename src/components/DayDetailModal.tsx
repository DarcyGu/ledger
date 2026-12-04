import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import { Check, Forward, MoreHorizontal, Plus, Trash2, X } from 'lucide-react';
import type {
  ChatSharePayload,
  Expense,
  ExpenseCurrency,
  OwnerFilter,
} from '../types/expense';
import { convertToCny, getExpenseCnyAmount, normalizeCurrency } from '../utils/currency';
import {
  formatChineseFullDate,
  formatCurrencyExact,
  getWeekdayLabel,
} from '../utils/date';
import { IosUserIcon } from './IosIcons';
import { LedgerShareCard } from './LedgerShareCard';
import { isNoSpendExpense } from '../utils/streak';
import { useModalViewport } from '../hooks/useVisualViewportStyle';

interface DayDetailModalProps {
  dateKey: string | null;
  expenses: Expense[];
  audMode: boolean;
  audToCnyRate: number;
  ownerFilter?: OwnerFilter;
  myUserId?: string;
  myName?: string;
  partnerId?: string;
  partnerName?: string;
  partnerAvatar?: string | null;
  onClose: () => void;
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
}

interface EditableRowProps {
  index: number;
  expense: Expense;
  audMode: boolean;
  audToCnyRate: number;
  canShare: boolean;
  isMenuOpen: boolean;
  openMenuUpward: boolean;
  isSwipeOpen: boolean;
  onToggleMenu: (id: string | null) => void;
  onSwipeOpenChange: (id: string | null) => void;
  onUpdateRow: (
    id: string,
    patch: { title?: string; amount?: number; currency?: ExpenseCurrency },
  ) => void;
  onDeleteRow: (expense: Expense) => void;
  onShareRow?: (expense: Expense) => void;
  registerRef: (rowIndex: number, col: 'title' | 'amount', el: HTMLInputElement | null) => void;
  onNavigateCell: (rowIndex: number, col: 'title' | 'amount', direction: 'next' | 'up' | 'down') => void;
}

const EditableRow: React.FC<EditableRowProps> = ({
  index,
  expense,
  audMode,
  audToCnyRate,
  canShare,
  isMenuOpen,
  openMenuUpward,
  isSwipeOpen,
  onToggleMenu,
  onSwipeOpenChange,
  onUpdateRow,
  onDeleteRow,
  onShareRow,
  registerRef,
  onNavigateCell,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [titleDraft, setTitleDraft] = useState(expense.title);
  const [amountDraft, setAmountDraft] = useState(
    expense.amount > 0 ? String(expense.amount) : '',
  );
  const isEditingAmountRef = useRef(false);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const justSwipedRef = useRef(false);
  const swipeCleanupRef = useRef<(() => void) | null>(null);
  const x = useMotionValue(0);
  const deleteBgOpacity = useTransform(x, [0, -8], [0, 1]);
  const rowCurrency = normalizeCurrency(expense.currency);
  const showCurrencyRow = audMode || rowCurrency === 'AUD';
  const parsedDraftAmount = Number.parseFloat(amountDraft);
  const numericAmount =
    Number.isFinite(parsedDraftAmount) && parsedDraftAmount > 0
      ? Math.round(parsedDraftAmount * 100) / 100
      : 0;
  const showShareOption = Boolean(canShare && onShareRow && !expense.id.startsWith('temp-'));

  useEffect(() => {
    setTitleDraft(expense.title);
  }, [expense.title, expense.id]);

  useEffect(() => {
    if (!isEditingAmountRef.current) {
      setAmountDraft(expense.amount > 0 ? String(expense.amount) : '');
    }
  }, [expense.amount, expense.id]);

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
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLElement && rowRef.current?.contains(activeEl)) {
          activeEl.blur();
        }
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

  const handleRowClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (justSwipedRef.current) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (isSwipeOpen) {
      e.preventDefault();
      e.stopPropagation();
      snapSwipe(false);
    }
  };

  const handleTitleChange = (val: string) => {
    setTitleDraft(val);
    onUpdateRow(expense.id, { title: val });
  };

  const handleTitleBlur = () => {
    const trimmed = titleDraft.trim();
    if (trimmed !== titleDraft) {
      setTitleDraft(trimmed);
      onUpdateRow(expense.id, { title: trimmed });
    }
  };

  const handleAmountChange = (val: string) => {
    setAmountDraft(val);
    if (val === '') {
      onUpdateRow(expense.id, { amount: 0 });
      return;
    }
    const parsed = Number.parseFloat(val);
    if (Number.isFinite(parsed) && parsed >= 0) {
      onUpdateRow(expense.id, { amount: Math.round(parsed * 100) / 100 });
    }
  };

  const handleAmountBlur = () => {
    isEditingAmountRef.current = false;
    const parsed = Number.parseFloat(amountDraft);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setAmountDraft('0');
      onUpdateRow(expense.id, { amount: 0 });
    } else {
      const normalized = Math.round(parsed * 100) / 100;
      setAmountDraft(String(normalized));
      onUpdateRow(expense.id, { amount: normalized });
    }
  };

  return (
    <div className="relative first:rounded-t-2xl last:rounded-b-2xl">
      {/* Swipe-to-Delete Track */}
      <div className="relative overflow-hidden first:rounded-t-2xl last:rounded-b-2xl">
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

        {/* Draggable Foreground Row (Swipeable Anywhere Across Row) */}
        <motion.div
          ref={rowRef}
          style={{ x }}
          onPointerDownCapture={handleRowPointerDownCapture}
          onClickCapture={handleRowClickCapture}
          className="relative z-10 bg-white touch-pan-y"
        >
          <div className="px-3.5 sm:px-4 py-2.5 focus-within:bg-emerald-50/35 transition-colors">
            {/* Line 1: Name + Amount + Three-dot Menu Trigger (All Midline-Aligned) */}
            <div className="flex items-center gap-2 min-h-[38px]">
              <input
                ref={(el) => registerRef(index, 'title', el)}
                type="text"
                maxLength={60}
                value={titleDraft}
                onChange={(e) => handleTitleChange(e.target.value)}
                onBlur={handleTitleBlur}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onNavigateCell(index, 'title', 'next');
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    onNavigateCell(index, 'title', 'down');
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    onNavigateCell(index, 'title', 'up');
                  }
                }}
                placeholder="输入名称..."
                aria-label={`第 ${index + 1} 项名称`}
                className="flex-1 min-w-0 py-1 bg-transparent text-[13px] sm:text-sm leading-5 font-medium text-slate-900 placeholder:text-slate-300 focus:outline-none touch-pan-y"
              />

              <div className="w-28 sm:w-34 shrink-0 flex items-center justify-end gap-0.5">
                <span
                  className={`font-num text-xs leading-5 pointer-events-none select-none ${
                    rowCurrency === 'AUD' ? 'text-emerald-600 font-semibold' : 'text-slate-400'
                  }`}
                >
                  {rowCurrency === 'AUD' ? 'A$' : '¥'}
                </span>
                <input
                  ref={(el) => registerRef(index, 'amount', el)}
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  value={amountDraft}
                  onFocus={() => {
                    isEditingAmountRef.current = true;
                  }}
                  onChange={(e) => handleAmountChange(e.target.value)}
                  onBlur={handleAmountBlur}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onNavigateCell(index, 'amount', 'next');
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      onNavigateCell(index, 'amount', 'down');
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      onNavigateCell(index, 'amount', 'up');
                    }
                  }}
                  placeholder="0.00"
                  aria-label={`第 ${index + 1} 项金额`}
                  className="w-full py-1 bg-transparent text-right font-num text-[13px] sm:text-sm leading-5 font-semibold text-slate-900 placeholder:text-slate-300 focus:outline-none touch-pan-y"
                />
              </div>

              <div className="w-9 shrink-0 flex items-center justify-end">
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
                  className="w-9 h-9 flex items-center justify-center rounded-full text-slate-400 active:bg-slate-100 active:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Line 2 (AUD Mode): Currency Toggle + Converted CNY Amount (Midline-Aligned) */}
            {showCurrencyRow && (
              <div className="mt-1 flex items-center gap-2 min-h-[24px]">
                <div className="flex-1 min-w-0 flex items-center">
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100">
                    <button
                      type="button"
                      onClick={() => onUpdateRow(expense.id, { currency: 'AUD' })}
                      className={`px-2 py-0.5 rounded-md text-[11px] leading-tight font-medium transition-colors ${
                        rowCurrency === 'AUD'
                          ? 'bg-emerald-500 text-white'
                          : 'text-slate-500'
                      }`}
                    >
                      澳元
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateRow(expense.id, { currency: 'CNY' })}
                      className={`px-2 py-0.5 rounded-md text-[11px] leading-tight font-medium transition-colors ${
                        rowCurrency === 'CNY'
                          ? 'bg-emerald-500 text-white'
                          : 'text-slate-500'
                      }`}
                    >
                      人民币
                    </button>
                  </div>
                </div>

                <div className="w-28 sm:w-34 shrink-0 flex items-center justify-end font-num text-[11px] leading-none">
                  {rowCurrency === 'AUD' ? (
                    <span className="text-emerald-600 font-medium">
                      ≈ ¥{convertToCny(numericAmount, 'AUD', audToCnyRate).toFixed(2)}
                    </span>
                  ) : (
                    <span className="text-slate-400">人民币</span>
                  )}
                </div>

                <div className="w-9 shrink-0" />
              </div>
            )}
          </div>
        </motion.div>
      </div>

      {/* Three-Dot Overflow Menu (Outside overflow-hidden track so it never clips) */}
      <AnimatePresence>
        {isMenuOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: openMenuUpward ? 4 : -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: openMenuUpward ? 4 : -4 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.14 }}
            onPointerDown={(e) => e.stopPropagation()}
            className={`absolute right-3.5 z-30 min-w-[118px] bg-white rounded-xl border border-slate-200/90 shadow-lg py-1 ${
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
                className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-medium text-slate-700 active:bg-slate-50"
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
  audToCnyRate: number;
  canShare: boolean;
  onShareRow?: (expense: Expense) => void;
}> = ({ index, expense, audToCnyRate, canShare, onShareRow }) => {
  const isAud = expense.currency === 'AUD';
  const cnyAmount = getExpenseCnyAmount(expense, audToCnyRate);

  return (
    <div className="px-3.5 sm:px-4 py-2.5">
      <div className="flex items-center gap-2 min-h-[38px]">
        <div className="min-w-0 flex-1 text-[13px] sm:text-sm font-medium text-slate-800 truncate">
          {expense.title || '未命名'}
        </div>

        <div className="shrink-0 flex items-center justify-end gap-0.5 font-num text-[13px] sm:text-sm font-semibold text-slate-900">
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
          <div className="w-9 shrink-0 flex items-center justify-end">
            <button
              type="button"
              onClick={() => onShareRow(expense)}
              aria-label={`转发 ${expense.title || `第 ${index + 1} 项`} 到聊天`}
              className="w-9 h-9 flex items-center justify-center rounded-full text-slate-400 active:bg-slate-100 active:text-emerald-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <Forward className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {isAud && (
        <div className="mt-0.5 flex items-center gap-2 min-h-[18px]">
          <div className="flex-1 min-w-0 text-[11px] text-slate-400">澳元</div>
          <div className="shrink-0 font-num text-[11px] font-medium text-emerald-600 text-right leading-none">
            ≈ ¥{cnyAmount.toFixed(2)}
          </div>
          {canShare && onShareRow && <div className="w-9 shrink-0" />}
        </div>
      )}
    </div>
  );
};

export const DayDetailModal: React.FC<DayDetailModalProps> = ({
  dateKey,
  expenses,
  audMode,
  audToCnyRate,
  ownerFilter = 'mine',
  myUserId,
  myName,
  partnerId,
  partnerName,
  partnerAvatar,
  onClose,
  onAddRow,
  onUpdateRow,
  onDeleteRow,
  onSetNoSpendDay,
  onClearNoSpendDay,
  onShareToChat,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [newTitle, setNewTitle] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [newCurrency, setNewCurrency] = useState<ExpenseCurrency>(audMode ? 'AUD' : 'CNY');
  const [shareDraft, setShareDraft] = useState<ChatSharePayload | null>(null);
  const { containerRef, viewportStyle, isKeyboardOpen } = useModalViewport(Boolean(dateKey));
  const shareViewport = useModalViewport(Boolean(shareDraft));
  const [shareNote, setShareNote] = useState('');
  const [isSendingShare, setIsSendingShare] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareSentTip, setShareSentTip] = useState<string | null>(null);
  const [confirmNoSpendOpen, setConfirmNoSpendOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null);
  const cellRefs = useRef<Map<string, HTMLInputElement | null>>(new Map());

  const canShare = Boolean(onShareToChat && partnerName && partnerId && myUserId);

  const dayExpenses = useMemo(
    () => (dateKey ? expenses.filter((item) => item.date === dateKey) : []),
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

  const draftAmountNum = useMemo(() => {
    const n = Number.parseFloat(newAmount);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  }, [newAmount]);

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

  const draftCnyNum = convertToCny(draftAmountNum, newCurrency, audToCnyRate);
  const liveTotal = Math.round((savedTotal + (isReadOnlyView ? 0 : draftCnyNum)) * 100) / 100;
  const editableIndices = useMemo(() => {
    const map = new Map<string, number>();
    let seq = 0;
    for (const item of regularExpenses) {
      if (!isReadOnlyView && item.isMine !== false) {
        map.set(item.id, seq++);
      }
    }
    return { map, count: seq };
  }, [isReadOnlyView, regularExpenses]);
  const newRowIndex = editableIndices.count;

  useEffect(() => {
    setNewTitle('');
    setNewAmount('');
    setNewCurrency(audMode ? 'AUD' : 'CNY');
    setShareDraft(null);
    setShareNote('');
    setShareError(null);
    setShareSentTip(null);
    setConfirmNoSpendOpen(false);
    setOpenMenuId(null);
    setOpenSwipeId(null);
  }, [audMode, dateKey]);

  useEffect(() => {
    if (!openMenuId) return;
    const handlePointerDown = () => {
      setOpenMenuId(null);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [openMenuId]);

  const handleOpenShareExpense = (expense: Expense) => {
    if (!canShare || !myUserId || !partnerId || !partnerName) return;
    if (expense.id.startsWith('temp-')) return;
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
    if (!canShare || !dateKey || !myUserId || !partnerId || !partnerName || dayExpenses.length === 0) {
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
        ? `${formatChineseFullDate(dateKey)} 无消费`
        : `${formatChineseFullDate(dateKey)} 消费合计`,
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
      setShareSentTip(`已发送给 ${partnerName}`);
      window.setTimeout(() => setShareSentTip(null), 2400);
    } catch (err) {
      setShareError(err instanceof Error ? err.message : '转发失败，请重试');
    } finally {
      setIsSendingShare(false);
    }
  };

  const registerRef = (
    rowIndex: number,
    col: 'title' | 'amount',
    el: HTMLInputElement | null,
  ) => {
    const key = `${rowIndex}-${col}`;
    if (el) {
      cellRefs.current.set(key, el);
    } else {
      cellRefs.current.delete(key);
    }
  };

  const commitNewRowIfReady = (focusNextTitle = false) => {
    if (!dateKey) return false;
    const cleanTitle = newTitle.trim();
    const parsed = Number.parseFloat(newAmount);
    const validAmount =
      Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : 0;

    if (!cleanTitle && validAmount <= 0) return false;

    onAddRow(dateKey, cleanTitle || '未命名', validAmount, newCurrency);
    setNewTitle('');
    setNewAmount('');
    setNewCurrency(audMode ? 'AUD' : 'CNY');

    if (focusNextTitle) {
      window.setTimeout(() => {
        cellRefs.current.get(`${editableIndices.count + 1}-title`)?.focus();
      }, 20);
    }
    return true;
  };

  const handleClose = () => {
    if (!dateKey) return;
    commitNewRowIfReady(false);
    onClose();
  };

  useEffect(() => {
    if (!dateKey) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmNoSpendOpen) {
          setConfirmNoSpendOpen(false);
        } else if (shareDraft) {
          setShareDraft(null);
          setShareNote('');
        } else if (openMenuId) {
          setOpenMenuId(null);
        } else {
          handleClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  const handleNavigateCell = (
    rowIndex: number,
    col: 'title' | 'amount',
    direction: 'next' | 'up' | 'down',
  ) => {
    if (direction === 'next') {
      if (col === 'title') {
        cellRefs.current.get(`${rowIndex}-amount`)?.focus();
      } else {
        const nextRow = Math.min(newRowIndex, rowIndex + 1);
        cellRefs.current.get(`${nextRow}-title`)?.focus();
      }
      return;
    }

    if (direction === 'up' && rowIndex > 0) {
      cellRefs.current.get(`${rowIndex - 1}-${col}`)?.focus();
      return;
    }

    if (direction === 'down' && rowIndex < newRowIndex) {
      cellRefs.current.get(`${rowIndex + 1}-${col}`)?.focus();
    }
  };

  const handleNewRowBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
      return;
    }
    commitNewRowIfReady(false);
  };

  const hasNewDraft = Boolean(newTitle.trim() || draftAmountNum > 0);

  return (
    <AnimatePresence>
      {dateKey && (
        <div
          className="fixed inset-0 z-40"
          role="dialog"
          aria-modal="true"
          aria-label={`${formatChineseFullDate(dateKey)} 明细`}
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
            onClick={handleClose}
            className="fixed inset-0 bg-slate-950/35 backdrop-blur-[2px]"
          />

          {/* Viewport-Bounded Positioning Layer */}
          <div
            ref={containerRef}
            style={viewportStyle}
            onClick={(e) => {
              if (e.target === e.currentTarget) handleClose();
            }}
            className={`fixed inset-x-0 top-0 h-dvh z-10 flex flex-col items-center pt-[max(env(safe-area-inset-top),16px)] sm:p-4 ${
              isKeyboardOpen ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden'
            }`}
          >
            {/* Consumer Bottom Sheet / Modal */}
            <motion.div
              initial={{ y: prefersReducedMotion ? 0 : '100%' }}
              animate={{ y: 0 }}
              exit={{ y: prefersReducedMotion ? 0 : '100%' }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 420, damping: 38, mass: 0.9 }
              }
              className={`mt-auto sm:my-auto shrink-0 relative w-full max-w-lg bg-[#F7F8FA] rounded-t-3xl sm:rounded-2xl border border-slate-200/90 shadow-xl overflow-hidden ${
                isKeyboardOpen ? 'max-h-[86dvh]' : 'max-h-[min(86dvh,100%)]'
              } flex flex-col`}
            >
              {/* Mobile Drag Handle */}
              <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center bg-white shrink-0">
                <div className="w-9 h-1 rounded-full bg-slate-200" />
              </div>

            {/* Clean Consumer Header */}
            <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 bg-white border-b border-slate-200/75 shrink-0">
              <div className="min-w-0">
                <div className="text-[17px] font-semibold text-slate-900 truncate tabular-nums">
                  {formatChineseFullDate(dateKey)} {getWeekdayLabel(dateKey)}
                </div>
                {(regularExpenses.length > 0 || isNoSpendDay || isReadOnlyView) && (
                  <div className="text-xs text-slate-400 mt-0.5 flex items-center gap-1.5">
                    {isReadOnlyView && <span>{partnerName || '对方'}</span>}
                    {isReadOnlyView && (regularExpenses.length > 0 || isNoSpendDay) && (
                      <span aria-hidden="true">·</span>
                    )}
                    {isNoSpendDay ? (
                      <span>无消费</span>
                    ) : (
                      regularExpenses.length > 0 && (
                        <span className="font-num">{regularExpenses.length} 笔</span>
                      )
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleClose}
                aria-label="关闭"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-500 active:bg-slate-100 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Consumer Card List */}
            <div className="overflow-y-auto overscroll-contain flex-1 min-h-0 p-3.5 sm:p-4 space-y-3">
              {/* No-Spend Toggle Card */}
              {!isReadOnlyView && (
                <div className="bg-white rounded-2xl border border-slate-200/75 px-4 py-3 flex items-center justify-between gap-3">
                  <span className="text-[15px] font-medium text-slate-800">无消费</span>
                  <button
                    type="button"
                    role="switch"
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
                    className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
                      isNoSpendDay ? 'bg-emerald-500' : 'bg-slate-200'
                    }`}
                  >
                    <span
                      className={`block w-6 h-6 rounded-full bg-white shadow-sm transition-transform ${
                        isNoSpendDay ? 'translate-x-5.5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              )}

              {regularExpenses.length > 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200/75 divide-y divide-slate-100">
                  {regularExpenses.map((item, idx) =>
                    isReadOnlyView || item.isMine === false ? (
                      <ReadOnlyRow
                        key={item.id}
                        index={idx}
                        expense={item}
                        audToCnyRate={audToCnyRate}
                        canShare={canShare}
                        onShareRow={handleOpenShareExpense}
                      />
                    ) : (
                      <EditableRow
                        key={item.id}
                        index={editableIndices.map.get(item.id) ?? idx}
                        expense={item}
                        audMode={audMode}
                        audToCnyRate={audToCnyRate}
                        canShare={canShare}
                        isMenuOpen={openMenuId === item.id}
                        openMenuUpward={
                          regularExpenses.length > 1 && idx === regularExpenses.length - 1
                        }
                        isSwipeOpen={openSwipeId === item.id}
                        onToggleMenu={setOpenMenuId}
                        onSwipeOpenChange={setOpenSwipeId}
                        onUpdateRow={onUpdateRow}
                        onDeleteRow={onDeleteRow}
                        onShareRow={handleOpenShareExpense}
                        registerRef={registerRef}
                        onNavigateCell={handleNavigateCell}
                      />
                    ),
                  )}
                </div>
              ) : (
                isReadOnlyView && (
                  <div className="bg-white rounded-2xl border border-slate-200/75 py-8 px-4 text-center text-xs text-slate-400">
                    {isNoSpendDay ? `${partnerName || '对方'}当日无消费` : '无记录'}
                  </div>
                )
              )}

              {/* Quick Add Card */}
              {!isReadOnlyView && !isNoSpendDay && (
                <div
                  onBlur={handleNewRowBlur}
                  className="bg-white rounded-2xl border border-slate-200/75 px-3.5 sm:px-4 py-2.5 focus-within:border-emerald-400/80 focus-within:ring-2 focus-within:ring-emerald-500/15 transition-all"
                >
                  {/* Line 1: Plus + Name + Amount + Confirm Check (All Midline-Aligned) */}
                  <div className="flex items-center gap-2 min-h-[38px]">
                    <Plus className="w-4 h-4 text-emerald-500 shrink-0" />

                    <input
                      ref={(el) => registerRef(newRowIndex, 'title', el)}
                      type="text"
                      maxLength={60}
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          cellRefs.current.get(`${newRowIndex}-amount`)?.focus();
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          handleNavigateCell(newRowIndex, 'title', 'up');
                        }
                      }}
                      placeholder="记一笔..."
                      aria-label="新增消费名称"
                      className="flex-1 min-w-0 py-1 bg-transparent text-[13px] sm:text-sm leading-5 text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    />

                    <div className="w-28 sm:w-34 shrink-0 flex items-center justify-end gap-0.5">
                      <span
                        className={`font-num text-xs leading-5 pointer-events-none select-none ${
                          newCurrency === 'AUD'
                            ? 'text-emerald-600 font-semibold'
                            : 'text-slate-400'
                        }`}
                      >
                        {newCurrency === 'AUD' ? 'A$' : '¥'}
                      </span>
                      <input
                        ref={(el) => registerRef(newRowIndex, 'amount', el)}
                        type="number"
                        step="0.01"
                        min="0"
                        inputMode="decimal"
                        value={newAmount}
                        onChange={(e) => setNewAmount(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitNewRowIfReady(true);
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            handleNavigateCell(newRowIndex, 'amount', 'up');
                          }
                        }}
                        placeholder="0.00"
                        aria-label="新增消费金额"
                        className="w-full py-1 bg-transparent text-right font-num text-[13px] sm:text-sm leading-5 font-semibold text-slate-900 placeholder:text-slate-300 focus:outline-none"
                      />
                    </div>

                    {hasNewDraft && (
                      <div className="w-9 shrink-0 flex items-center justify-end">
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            commitNewRowIfReady(true);
                          }}
                          aria-label="确认添加"
                          className="w-9 h-9 flex items-center justify-center rounded-full bg-emerald-500 text-white active:opacity-85 shrink-0"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Line 2 (AUD Mode): Currency Toggle + Converted CNY Amount (Midline-Aligned) */}
                  {audMode && (
                    <div className="mt-1 flex items-center gap-2 min-h-[24px]">
                      <div className="flex-1 min-w-0 pl-6 flex items-center">
                        <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100">
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setNewCurrency('AUD')}
                            className={`px-2 py-0.5 rounded-md text-[11px] leading-tight font-medium transition-colors ${
                              newCurrency === 'AUD'
                                ? 'bg-emerald-500 text-white'
                                : 'text-slate-500'
                            }`}
                          >
                            澳元
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setNewCurrency('CNY')}
                            className={`px-2 py-0.5 rounded-md text-[11px] leading-tight font-medium transition-colors ${
                              newCurrency === 'CNY'
                                ? 'bg-emerald-500 text-white'
                                : 'text-slate-500'
                            }`}
                          >
                            人民币
                          </button>
                        </div>
                      </div>

                      <div className="w-28 sm:w-34 shrink-0 flex items-center justify-end font-num text-[11px] leading-none">
                        {newCurrency === 'AUD' ? (
                          <span className="text-emerald-600 font-medium">
                            ≈ ¥{convertToCny(draftAmountNum, 'AUD', audToCnyRate).toFixed(2)}
                          </span>
                        ) : (
                          <span className="text-slate-400">人民币</span>
                        )}
                      </div>

                      {hasNewDraft && <div className="w-9 shrink-0" />}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Pinned Total Summary Footer */}
            <div className="flex items-center justify-between gap-3 px-4 sm:px-5 pt-3 pb-[var(--safe-bottom-compact)] sm:pb-3.5 bg-white border-t border-slate-200/80 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-medium text-slate-500">合计</span>
                {(audMode || dayExpenses.some((item) => item.currency === 'AUD')) && (
                  <span className="font-num text-[11px] text-slate-400 truncate">
                    1 AUD ≈ ¥{audToCnyRate.toFixed(2)}
                  </span>
                )}
                {shareSentTip && (
                  <span className="text-xs font-medium text-emerald-600 truncate">
                    {shareSentTip}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <span className="font-num text-lg font-bold text-emerald-600">
                  {formatCurrencyExact(liveTotal)}
                </span>
                {canShare && regularExpenses.length > 0 && (
                  <button
                    type="button"
                    onClick={handleOpenShareDayTotal}
                    aria-label="转发当日总额到聊天"
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full bg-slate-100 text-slate-600 active:bg-slate-200 active:text-emerald-600"
                  >
                    <Forward className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            </motion.div>
          </div>

          {/* Confirm Clear Records for No-Spend Day */}
          {confirmNoSpendOpen && (
            <div className="fixed inset-0 z-20">
              <div
                onClick={() => setConfirmNoSpendOpen(false)}
                className="fixed inset-0 bg-slate-950/35 backdrop-blur-[2px]"
              />
              <div
                style={viewportStyle}
                className="fixed inset-x-0 top-0 h-dvh z-10 flex items-end sm:items-center justify-center pt-[max(env(safe-area-inset-top),16px)] sm:p-4 pointer-events-none"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="pointer-events-auto w-full sm:max-w-sm max-h-[min(86dvh,100%)] overflow-y-auto overscroll-contain bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl p-5 pb-[var(--safe-bottom-compact)] sm:pb-5 space-y-4"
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
                </div>
              </div>
            </div>
          )}

          {/* Forward Confirm Sheet (Unclipped, Slide-In/Out, No Backdrop Dimming/Blur, Click Outside Closes & Clears Note) */}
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
                className="fixed inset-0 z-20 bg-transparent"
              >
                <div
                  ref={shareViewport.containerRef}
                  style={shareViewport.viewportStyle}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) {
                      setShareDraft(null);
                      setShareNote('');
                    }
                  }}
                  className={`fixed inset-x-0 top-0 h-dvh flex flex-col items-center pt-[max(env(safe-area-inset-top),16px)] sm:p-4 ${
                    shareViewport.isKeyboardOpen
                      ? 'overflow-y-auto overscroll-contain'
                      : 'overflow-hidden'
                  }`}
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
                    className={`mt-auto sm:my-auto shrink-0 w-full sm:max-w-sm ${
                      shareViewport.isKeyboardOpen
                        ? 'max-h-[90dvh]'
                        : 'max-h-[min(90dvh,100%)]'
                    } overflow-y-auto overscroll-contain bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200/90 shadow-2xl p-4 pb-[var(--safe-bottom-compact)] sm:pb-4 space-y-3`}
                  >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {partnerAvatar ? (
                        <img
                          src={partnerAvatar}
                          alt={partnerName || ''}
                          referrerPolicy="no-referrer"
                          className="w-7 h-7 rounded-full object-cover ring-1 ring-slate-200/80 shrink-0"
                        />
                      ) : (
                        <IosUserIcon className="w-7 h-7 text-slate-400 shrink-0" />
                      )}
                      <span className="text-sm font-semibold text-slate-900 truncate">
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
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-slate-400 active:bg-slate-100"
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
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-100 text-[16px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-slate-50 focus:ring-2 focus:ring-emerald-500/40"
                  />

                  {shareError && (
                    <div className="text-xs text-rose-600">{shareError}</div>
                  )}

                  <button
                    type="submit"
                    disabled={isSendingShare}
                    className="w-full min-h-[44px] rounded-xl bg-emerald-500 text-white text-sm font-semibold active:opacity-85 disabled:opacity-50"
                  >
                    {isSendingShare ? '发送中...' : '发送到聊天'}
                  </button>
                  </motion.form>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </AnimatePresence>
  );
};
