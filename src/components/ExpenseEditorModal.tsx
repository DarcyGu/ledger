import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Delete, Trash2, X } from 'lucide-react';
import type { Expense, ExpenseCurrency } from '../types/expense';
import { convertToCny, normalizeCurrency } from '../utils/currency';
import { formatChineseFullDate, getWeekdayLabel } from '../utils/date';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

interface ExpenseEditorModalProps {
  isOpen: boolean;
  mode: 'add' | 'edit';
  dateKey: string;
  currentYear: number;
  initialExpense?: Expense | null;
  audMode: boolean;
  audToCnyRate: number;
  onClose: () => void;
  onSave: (payload: {
    title: string;
    amount: number;
    currency: ExpenseCurrency;
  }) => void;
  onDelete?: () => void;
}

const KEYPAD_ROWS: { digit: string; sub?: string }[][] = [
  [
    { digit: '1' },
    { digit: '2', sub: 'ABC' },
    { digit: '3', sub: 'DEF' },
  ],
  [
    { digit: '4', sub: 'GHI' },
    { digit: '5', sub: 'JKL' },
    { digit: '6', sub: 'MNO' },
  ],
  [
    { digit: '7', sub: 'PQRS' },
    { digit: '8', sub: 'TUV' },
    { digit: '9', sub: 'WXYZ' },
  ],
];

function sanitizeAmountValue(raw: string): string | null {
  if (raw === '') return '';
  if (!/^\d*(\.\d*)?$/.test(raw)) return null;

  const dotIdx = raw.indexOf('.');
  if (dotIdx === -1) {
    if (raw.length > 8) return null;
    if (raw.length > 1 && raw.startsWith('0')) {
      return raw.replace(/^0+(?=\d)/, '');
    }
    return raw;
  }

  let intPart = raw.slice(0, dotIdx);
  const decPart = raw.slice(dotIdx + 1);
  if (intPart.length > 8 || decPart.length > 2) return null;
  if (intPart === '') intPart = '0';
  else if (intPart.length > 1 && intPart.startsWith('0')) {
    intPart = intPart.replace(/^0+(?=\d)/, '');
  }
  return `${intPart}.${decPart}`;
}

function applyKeypadKeyAtSelection(
  prev: string,
  start: number,
  end: number,
  key: string,
): { value: string; caret: number } {
  if (key === 'backspace') {
    if (start !== end) {
      return {
        value: prev.slice(0, start) + prev.slice(end),
        caret: start,
      };
    }
    if (start > 0) {
      return {
        value: prev.slice(0, start - 1) + prev.slice(start),
        caret: start - 1,
      };
    }
    return { value: prev, caret: 0 };
  }

  if (key === '.') {
    const before = prev.slice(0, start);
    const after = prev.slice(end);
    if (before.includes('.') || after.includes('.')) {
      return { value: prev, caret: end };
    }
    let nextInt = before;
    let caretOffset = 1;
    if (nextInt === '') {
      nextInt = '0';
      caretOffset = 2;
    }
    const nextDec = after.slice(0, 2);
    const candidate = `${nextInt}.${nextDec}`;
    const sanitized = sanitizeAmountValue(candidate);
    if (sanitized === null) {
      return { value: prev, caret: end };
    }
    return {
      value: sanitized,
      caret: Math.min(before.length + caretOffset, sanitized.length),
    };
  }

  if (!/^\d$/.test(key)) {
    return { value: prev, caret: end };
  }

  // Replace single leading zero when typing at the end
  if (prev === '0' && start === 1 && end === 1) {
    return {
      value: key === '0' ? '0' : key,
      caret: 1,
    };
  }

  const raw = prev.slice(0, start) + key + prev.slice(end);
  const sanitized = sanitizeAmountValue(raw);
  if (sanitized === null) {
    return { value: prev, caret: end };
  }
  const delta = sanitized.length - prev.length;
  const nextCaret =
    start !== end
      ? start + 1
      : Math.max(0, Math.min(sanitized.length, start + Math.max(0, delta)));
  return {
    value: sanitized,
    caret: nextCaret,
  };
}

export const ExpenseEditorModal: React.FC<ExpenseEditorModalProps> = ({
  isOpen,
  mode,
  dateKey,
  currentYear,
  initialExpense,
  audMode,
  audToCnyRate,
  onClose,
  onSave,
  onDelete,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaretRef = useRef<number | null>(null);
  const wasOpenRef = useRef(false);
  const lockFocusFieldRef = useRef<'amount' | 'title' | null>(null);
  const lockFocusTimerRef = useRef<number | null>(null);
  const savePressRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const didSaveOnPointerUpRef = useRef(false);
  const deletePressRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const didDeleteOnPointerUpRef = useRef(false);
  const closePressRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const didCloseOnPointerUpRef = useRef(false);
  const sessionActionTakenRef = useRef(false);

  const isIosTouch = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    return (
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    );
  }, []);

  const [title, setTitle] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [currency, setCurrency] = useState<ExpenseCurrency>(audMode ? 'AUD' : 'CNY');
  const [activeField, setActiveField] = useState<'amount' | 'title' | null>(null);
  const [isAmountFocused, setIsAmountFocused] = useState(false);
  const [caretIndex, setCaretIndex] = useState(0);
  const [inputScrollLeft, setInputScrollLeft] = useState(0);

  useBodyScrollLock(isOpen);

  const clearFocusLock = useCallback(() => {
    if (lockFocusTimerRef.current !== null) {
      window.clearTimeout(lockFocusTimerRef.current);
      lockFocusTimerRef.current = null;
    }
    lockFocusFieldRef.current = null;
  }, []);

  const holdFocusLock = useCallback(
    (field: 'amount' | 'title' | null) => {
      if (lockFocusTimerRef.current !== null) {
        window.clearTimeout(lockFocusTimerRef.current);
        lockFocusTimerRef.current = null;
      }
      lockFocusFieldRef.current = field;
    },
    [],
  );

  const scheduleReleaseFocusLock = useCallback(() => {
    if (!lockFocusFieldRef.current) return;
    if (lockFocusTimerRef.current !== null) {
      window.clearTimeout(lockFocusTimerRef.current);
    }
    lockFocusTimerRef.current = window.setTimeout(() => {
      lockFocusTimerRef.current = null;
      lockFocusFieldRef.current = null;
    }, 120);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      clearFocusLock();
      savePressRef.current = null;
      deletePressRef.current = null;
      closePressRef.current = null;
      setActiveField(null);
      setIsAmountFocused(false);
      setCaretIndex(0);
      setInputScrollLeft(0);
      return;
    }

    const isOpening = !wasOpenRef.current;
    wasOpenRef.current = true;
    if (!isOpening) return;

    clearFocusLock();
    sessionActionTakenRef.current = false;
    didSaveOnPointerUpRef.current = false;
    didDeleteOnPointerUpRef.current = false;
    didCloseOnPointerUpRef.current = false;
    let initialAmt = '';
    if (mode === 'edit' && initialExpense) {
      initialAmt = initialExpense.amount > 0 ? String(initialExpense.amount) : '';
      setTitle(initialExpense.title);
      setAmountStr(initialAmt);
      setCurrency(normalizeCurrency(initialExpense.currency));
    } else {
      setTitle('');
      setAmountStr('');
      setCurrency(audMode ? 'AUD' : 'CNY');
    }
    setActiveField('amount');
    setCaretIndex(initialAmt.length);
    setInputScrollLeft(0);

    const tryFocusAmount = () => {
      const input = amountInputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      const len = input.value.length;
      try {
        input.setSelectionRange(len, len);
      } catch {
        // Ignore selection errors
      }
      setIsAmountFocused(document.activeElement === input);
    };

    tryFocusAmount();
    const rafId = window.requestAnimationFrame(tryFocusAmount);
    return () => window.cancelAnimationFrame(rafId);
  }, [audMode, initialExpense, isOpen, mode]);

  useLayoutEffect(() => {
    if (pendingCaretRef.current === null) return;
    const pos = pendingCaretRef.current;
    pendingCaretRef.current = null;
    const input = amountInputRef.current;
    if (input && document.activeElement === input) {
      try {
        input.setSelectionRange(pos, pos);
      } catch {
        // Ignore selection errors
      }
      setInputScrollLeft(input.scrollLeft);
    }
  }, [amountStr]);

  const numericAmount = useMemo(() => {
    const parsed = Number.parseFloat(amountStr);
    return Number.isFinite(parsed) && parsed > 0
      ? Math.round(parsed * 100) / 100
      : 0;
  }, [amountStr]);

  const canSave = title.trim().length > 0 && numericAmount > 0;
  const showCurrencySelector = audMode || currency === 'AUD';
  const cnyEquivalent = convertToCny(numericAmount, currency, audToCnyRate);

  const handleSave = useCallback(() => {
    if (sessionActionTakenRef.current) return;
    const liveTitle = (titleInputRef.current?.value ?? title).trim();
    if (!liveTitle || numericAmount <= 0) return;
    sessionActionTakenRef.current = true;
    clearFocusLock();
    titleInputRef.current?.blur();
    amountInputRef.current?.blur();
    setActiveField(null);
    onSave({
      title: liveTitle,
      amount: numericAmount,
      currency,
    });
  }, [clearFocusLock, currency, numericAmount, onSave, title]);

  const handleCloseClick = useCallback(() => {
    if (sessionActionTakenRef.current) return;
    sessionActionTakenRef.current = true;
    clearFocusLock();
    titleInputRef.current?.blur();
    amountInputRef.current?.blur();
    setActiveField(null);
    onClose();
  }, [clearFocusLock, onClose]);

  const handleDeleteClick = useCallback(() => {
    if (!onDelete || sessionActionTakenRef.current) return;
    sessionActionTakenRef.current = true;
    clearFocusLock();
    titleInputRef.current?.blur();
    amountInputRef.current?.blur();
    setActiveField(null);
    onDelete();
  }, [clearFocusLock, onDelete]);

  const syncCaretFromInput = useCallback(() => {
    const input = amountInputRef.current;
    if (!input) return;
    const pos =
      typeof input.selectionStart === 'number'
        ? input.selectionStart
        : input.value.length;
    setCaretIndex(pos);
    setInputScrollLeft(input.scrollLeft);
  }, []);

  const handleKeypadPress = useCallback(
    (key: string) => {
      const input = amountInputRef.current;
      if (activeField !== 'amount') {
        titleInputRef.current?.blur();
        setActiveField('amount');
      }
      const wasFocused = Boolean(input && document.activeElement === input);
      if (input && !wasFocused) {
        input.focus({ preventScroll: true });
        setIsAmountFocused(document.activeElement === input);
      }

      const start =
        wasFocused && input && typeof input.selectionStart === 'number'
          ? input.selectionStart
          : caretIndex;
      const end =
        wasFocused && input && typeof input.selectionEnd === 'number'
          ? input.selectionEnd
          : start;

      const result = applyKeypadKeyAtSelection(amountStr, start, end, key);
      pendingCaretRef.current = result.caret;
      setCaretIndex(result.caret);
      setAmountStr(result.value);
    },
    [activeField, amountStr, caretIndex],
  );

  const handleAmountNativeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/[^\d.]/g, '');
    const sanitized = sanitizeAmountValue(raw);
    if (sanitized === null) return;
    const rawCaret = e.target.selectionStart ?? sanitized.length;
    const delta = sanitized.length - e.target.value.length;
    const nextCaret = Math.max(0, Math.min(sanitized.length, rawCaret + delta));
    pendingCaretRef.current = nextCaret;
    setCaretIndex(nextCaret);
    setAmountStr(sanitized);
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCloseClick();
        return;
      }
      if (
        document.activeElement === titleInputRef.current ||
        document.activeElement === amountInputRef.current
      ) {
        return;
      }
      if (e.key === 'Enter' && canSave) {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canSave, handleCloseClick, handleSave, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener('pointerup', scheduleReleaseFocusLock);
    window.addEventListener('pointercancel', scheduleReleaseFocusLock);
    return () => {
      window.removeEventListener('pointerup', scheduleReleaseFocusLock);
      window.removeEventListener('pointercancel', scheduleReleaseFocusLock);
    };
  }, [isOpen, scheduleReleaseFocusLock]);

  useEffect(() => {
    return () => {
      if (lockFocusTimerRef.current !== null) {
        window.clearTimeout(lockFocusTimerRef.current);
      }
    };
  }, []);

  const focusAmountField = () => {
    clearFocusLock();
    titleInputRef.current?.blur();
    setActiveField('amount');
    const input = amountInputRef.current;
    if (input && document.activeElement !== input) {
      input.focus({ preventScroll: true });
      setIsAmountFocused(document.activeElement === input);
    }
  };

  const focusTitleField = () => {
    clearFocusLock();
    amountInputRef.current?.blur();
    setActiveField('title');
    const input = titleInputRef.current;
    if (input && document.activeElement !== input) {
      input.focus({ preventScroll: true });
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={mode === 'edit' ? '编辑消费' : '记一笔'}
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.18 }}
            onClick={handleCloseClick}
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px] touch-none"
          />

          {/* Bottom Sheet / Modal (#1a1a22 Theme Gray) */}
          <motion.div
            initial={{
              y: prefersReducedMotion ? 0 : '100%',
              opacity: prefersReducedMotion ? 1 : 0.96,
            }}
            animate={{ y: 0, opacity: 1 }}
            exit={{
              y: prefersReducedMotion ? 0 : '100%',
              opacity: prefersReducedMotion ? 1 : 0.96,
            }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 430, damping: 38, mass: 0.9 }
            }
            onPointerDown={(e) => {
              const target = e.target as HTMLElement | null;
              if (
                target === amountInputRef.current ||
                target === titleInputRef.current
              ) {
                clearFocusLock();
                return;
              }
              if (target?.closest('[data-header-action="true"]')) {
                clearFocusLock();
                return;
              }
              if (target?.closest('[data-save-action="true"]') && canSave) {
                clearFocusLock();
                return;
              }
              if (
                target?.closest('[data-amount-zone="true"]') &&
                !target.closest('[data-currency-action="true"]')
              ) {
                if (activeField === 'amount') {
                  holdFocusLock('amount');
                } else {
                  clearFocusLock();
                }
                return;
              }
              if (
                target?.closest('[data-title-zone="true"]') &&
                !target.closest('[data-clear-title="true"]')
              ) {
                if (activeField === 'title') {
                  holdFocusLock('title');
                } else {
                  clearFocusLock();
                }
                return;
              }
              if (activeField) {
                holdFocusLock(activeField);
              }
            }}
            onMouseDown={(e) => {
              const target = e.target as HTMLElement | null;
              if (
                target === amountInputRef.current ||
                target === titleInputRef.current
              ) {
                return;
              }
              e.preventDefault();
            }}
            className="relative z-10 w-full sm:max-w-md bg-[#1a1a22] rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[94dvh] flex flex-col border border-white/10"
          >
            {/* Header Bar */}
            <div className="flex items-center justify-between px-3 py-2.5 bg-[#1a1a22] border-b border-white/10 shrink-0 touch-none">
              <button
                type="button"
                data-header-action="true"
                onPointerDown={(e) => {
                  e.preventDefault();
                  didCloseOnPointerUpRef.current = false;
                  closePressRef.current = {
                    pointerId: e.pointerId,
                    x: e.clientX,
                    y: e.clientY,
                  };
                }}
                onPointerUp={(e) => {
                  const press = closePressRef.current;
                  closePressRef.current = null;
                  if (!press || press.pointerId !== e.pointerId) return;
                  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 16) {
                    e.preventDefault();
                    didCloseOnPointerUpRef.current = true;
                    handleCloseClick();
                  }
                }}
                onPointerCancel={() => {
                  closePressRef.current = null;
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (didCloseOnPointerUpRef.current) {
                    didCloseOnPointerUpRef.current = false;
                    return;
                  }
                  handleCloseClick();
                }}
                aria-label="关闭"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-slate-300 active:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="text-center min-w-0">
                <h2 className="text-[15px] font-semibold text-[#fbfbfa] leading-tight">
                  {mode === 'edit' ? '编辑消费' : '记一笔'}
                </h2>
                <div className="text-[11px] text-slate-400 font-num mt-0.5">
                  {formatChineseFullDate(dateKey, currentYear)} {getWeekdayLabel(dateKey)}
                </div>
              </div>

              {mode === 'edit' && onDelete ? (
                <button
                  type="button"
                  data-header-action="true"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    didDeleteOnPointerUpRef.current = false;
                    deletePressRef.current = {
                      pointerId: e.pointerId,
                      x: e.clientX,
                      y: e.clientY,
                    };
                  }}
                  onPointerUp={(e) => {
                    const press = deletePressRef.current;
                    deletePressRef.current = null;
                    if (!press || press.pointerId !== e.pointerId) return;
                    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 16) {
                      e.preventDefault();
                      didDeleteOnPointerUpRef.current = true;
                      handleDeleteClick();
                    }
                  }}
                  onPointerCancel={() => {
                    deletePressRef.current = null;
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (didDeleteOnPointerUpRef.current) {
                      didDeleteOnPointerUpRef.current = false;
                      return;
                    }
                    handleDeleteClick();
                  }}
                  aria-label="删除此笔消费"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-rose-400 active:bg-rose-500/15"
                >
                  <Trash2 className="w-4.5 h-4.5" />
                </button>
              ) : (
                <div className="w-10 shrink-0" aria-hidden="true" />
              )}
            </div>

            {/* Entry Inputs (Directly on #1a1a22) + Save Action */}
            <div className="px-4 sm:px-5 pt-4 pb-3 space-y-4 overflow-y-auto overscroll-contain touch-pan-y">
              <div className="space-y-3.5">
                {/* Amount Row (Native <input inputMode="none"> + mobile/iOS-safe blinking caret overlay) */}
                <div
                  data-amount-zone="true"
                  onClick={(e) => {
                    if (e.target === amountInputRef.current) return;
                    focusAmountField();
                  }}
                  className="cursor-text"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="expense-editor-amount"
                      className="text-xs font-medium text-slate-400 cursor-pointer"
                    >
                      金额
                    </label>

                    {showCurrencySelector && (
                      <div
                        data-currency-action="true"
                        className="inline-flex items-center p-0.5 rounded-lg bg-white/10"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onPointerDown={(e) => {
                            e.preventDefault();
                            holdFocusLock(activeField);
                          }}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setCurrency('AUD')}
                          className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                            currency === 'AUD'
                              ? 'bg-emerald-500 text-white shadow-2xs'
                              : 'text-slate-300'
                          }`}
                        >
                          澳元
                        </button>
                        <button
                          type="button"
                          onPointerDown={(e) => {
                            e.preventDefault();
                            holdFocusLock(activeField);
                          }}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setCurrency('CNY')}
                          className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                            currency === 'CNY'
                              ? 'bg-emerald-500 text-white shadow-2xs'
                              : 'text-slate-300'
                          }`}
                        >
                          人民币
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-baseline justify-between gap-3 min-h-[42px]">
                    <div className="flex items-baseline gap-1 min-w-0 flex-1">
                      <span
                        className={`font-num text-xl font-semibold shrink-0 select-none ${
                          currency === 'AUD' ? 'text-emerald-400' : 'text-slate-400'
                        }`}
                      >
                        {currency === 'AUD' ? 'A$' : '¥'}
                      </span>
                      <div className="relative flex-1 min-w-0">
                        <input
                          id="expense-editor-amount"
                          ref={amountInputRef}
                          type="text"
                          inputMode="none"
                          autoComplete="off"
                          autoCorrect="off"
                          spellCheck={false}
                          value={amountStr}
                          onFocus={(e) => {
                            setActiveField('amount');
                            setIsAmountFocused(true);
                            const pos =
                              typeof e.currentTarget.selectionStart === 'number'
                                ? e.currentTarget.selectionStart
                                : e.currentTarget.value.length;
                            setCaretIndex(pos);
                            setInputScrollLeft(e.currentTarget.scrollLeft);
                          }}
                          onBlur={() => {
                            if (lockFocusFieldRef.current === 'amount') {
                              window.requestAnimationFrame(() => {
                                const input = amountInputRef.current;
                                if (!input) return;
                                input.focus({ preventScroll: true });
                                setIsAmountFocused(document.activeElement === input);
                              });
                              return;
                            }
                            setIsAmountFocused(false);
                            setActiveField((prev) => (prev === 'amount' ? null : prev));
                          }}
                          onSelect={syncCaretFromInput}
                          onClick={syncCaretFromInput}
                          onKeyUp={syncCaretFromInput}
                          onScroll={(e) => setInputScrollLeft(e.currentTarget.scrollLeft)}
                          onChange={handleAmountNativeChange}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && canSave) {
                              e.preventDefault();
                              handleSave();
                            }
                          }}
                          placeholder="0.00"
                          aria-label="金额"
                          className={`w-full min-w-0 bg-transparent font-num text-[32px] leading-none font-bold tracking-tight text-[#fbfbfa] placeholder:text-slate-500 focus:outline-none selection:bg-emerald-500/30 ${
                            activeField === 'amount' && (isIosTouch || !isAmountFocused)
                              ? 'caret-transparent'
                              : 'caret-emerald-400'
                          }`}
                        />
                        {activeField === 'amount' && (isIosTouch || !isAmountFocused) && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 flex items-center overflow-hidden"
                          >
                            <div
                              className="flex items-center whitespace-pre font-num text-[32px] leading-none font-bold tracking-tight"
                              style={{ transform: `translateX(-${inputScrollLeft}px)` }}
                            >
                              <span className="invisible">
                                {amountStr.slice(0, caretIndex)}
                              </span>
                              <span
                                key={`${caretIndex}-${amountStr.length}`}
                                className="animate-caret-blink inline-block w-[2.5px] h-[30px] rounded-full bg-emerald-400 shrink-0"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {currency === 'AUD' && (
                      <span className="font-num text-xs font-medium text-emerald-400 shrink-0 select-none">
                        ≈ ¥{cnyEquivalent.toFixed(2)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="h-px bg-white/10" />

                {/* Name / Message Row (Uses Native System Keyboard Only) */}
                <div
                  data-title-zone="true"
                  onClick={(e) => {
                    const target = e.target as HTMLElement | null;
                    if (
                      target === titleInputRef.current ||
                      target?.closest('[data-clear-title="true"]')
                    ) {
                      return;
                    }
                    focusTitleField();
                  }}
                  className="flex items-center gap-2 min-h-[40px] cursor-text"
                >
                  <label
                    htmlFor="expense-editor-title"
                    className="text-xs font-medium text-slate-400 shrink-0 w-9 cursor-pointer"
                  >
                    名称
                  </label>
                  <input
                    id="expense-editor-title"
                    ref={titleInputRef}
                    type="text"
                    maxLength={60}
                    enterKeyHint="done"
                    value={title}
                    onFocus={() => setActiveField('title')}
                    onBlur={() => {
                      if (lockFocusFieldRef.current === 'title') {
                        window.requestAnimationFrame(() => {
                          const input = titleInputRef.current;
                          if (input && document.activeElement !== input) {
                            input.focus({ preventScroll: true });
                          }
                        });
                        return;
                      }
                      setActiveField((prev) => (prev === 'title' ? null : prev));
                    }}
                    onChange={(e) => setTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        clearFocusLock();
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder="输入消费名称..."
                    className="flex-1 min-w-0 bg-transparent text-[16px] text-[#fbfbfa] placeholder:text-slate-500 caret-emerald-400 focus:outline-none"
                  />
                  {title.length > 0 && (
                    <button
                      type="button"
                      data-clear-title="true"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        holdFocusLock(activeField);
                      }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setTitle('')}
                      aria-label="清空名称"
                      className="w-6 h-6 rounded-full bg-white/12 text-slate-300 flex items-center justify-center shrink-0 active:bg-white/20"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <button
                type="button"
                data-save-action="true"
                disabled={!canSave}
                onPointerDown={(e) => {
                  e.preventDefault();
                  if (!canSave) return;
                  didSaveOnPointerUpRef.current = false;
                  savePressRef.current = {
                    pointerId: e.pointerId,
                    x: e.clientX,
                    y: e.clientY,
                  };
                }}
                onPointerUp={(e) => {
                  const press = savePressRef.current;
                  savePressRef.current = null;
                  if (!press || press.pointerId !== e.pointerId || !canSave) return;
                  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 16) {
                    e.preventDefault();
                    didSaveOnPointerUpRef.current = true;
                    handleSave();
                  }
                }}
                onPointerCancel={() => {
                  savePressRef.current = null;
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (didSaveOnPointerUpRef.current) {
                    didSaveOnPointerUpRef.current = false;
                    return;
                  }
                  handleSave();
                }}
                className="w-full min-h-[46px] rounded-2xl bg-emerald-500 text-white text-[15px] font-semibold shadow-sm active:opacity-85 disabled:opacity-40 transition-opacity"
              >
                {mode === 'edit' ? '保存' : '记一笔'}
              </button>
            </div>

            {/* Custom Front-End Numeric Keypad (Shown ONLY when Amount is focused; hidden otherwise) */}
            {activeField === 'amount' && (
              <div
                data-keypad-zone="true"
                onPointerDown={(e) => {
                  e.preventDefault();
                  holdFocusLock('amount');
                }}
                onMouseDown={(e) => e.preventDefault()}
                className="bg-[#20202a] border-t border-white/10 rounded-t-2xl px-2.5 pt-2.5 pb-[var(--safe-bottom-compact)] sm:pb-3.5 shrink-0 touch-none select-none"
                role="group"
                aria-label="数字键盘"
              >
                <div className="grid grid-cols-3 gap-1.5">
                  {KEYPAD_ROWS.flat().map((item) => (
                    <button
                      key={item.digit}
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        holdFocusLock('amount');
                      }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleKeypadPress(item.digit)}
                      className="h-[50px] sm:h-[52px] rounded-xl bg-[#2f2f3b] border border-white/[0.06] text-[#fbfbfa] shadow-xs flex flex-col items-center justify-center active:bg-[#3d3d4b] active:scale-[0.97] transition-all"
                    >
                      <span className="text-[22px] font-normal leading-none">
                        {item.digit}
                      </span>
                      <span className="h-2.5 text-[9px] font-semibold tracking-[0.14em] text-slate-400 mt-0.5 leading-none">
                        {item.sub ?? ''}
                      </span>
                    </button>
                  ))}

                  {/* Bottom Row: Dot, 0, Backspace */}
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      holdFocusLock('amount');
                    }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleKeypadPress('.')}
                    aria-label="小数点"
                    className="h-[50px] sm:h-[52px] rounded-xl flex items-center justify-center text-[24px] font-semibold text-[#fbfbfa]/90 active:bg-white/10 active:scale-95 transition-all"
                  >
                    .
                  </button>

                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      holdFocusLock('amount');
                    }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleKeypadPress('0')}
                    className="h-[50px] sm:h-[52px] rounded-xl bg-[#2f2f3b] border border-white/[0.06] text-[#fbfbfa] shadow-xs flex items-center justify-center text-[22px] font-normal active:bg-[#3d3d4b] active:scale-[0.97] transition-all"
                  >
                    0
                  </button>

                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      holdFocusLock('amount');
                    }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleKeypadPress('backspace')}
                    aria-label="退格"
                    className="h-[50px] sm:h-[52px] rounded-xl flex items-center justify-center text-[#fbfbfa]/90 active:bg-white/10 active:scale-95 transition-all"
                  >
                    <Delete className="w-6 h-6" />
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
