import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { Expense, OwnerFilter } from '../types/expense';
import {
  formatChineseFullDate,
  formatCurrencyExact,
  getWeekdayLabel,
} from '../utils/date';

interface DayDetailModalProps {
  dateKey: string | null;
  expenses: Expense[];
  ownerFilter?: OwnerFilter;
  partnerName?: string;
  onClose: () => void;
  onAddRow: (dateKey: string, title: string, amount: number) => void;
  onUpdateRow: (id: string, patch: { title?: string; amount?: number }) => void;
  onDeleteRow: (expense: Expense) => void;
}

interface EditableRowProps {
  index: number;
  expense: Expense;
  onUpdateRow: (id: string, patch: { title?: string; amount?: number }) => void;
  onDeleteRow: (expense: Expense) => void;
  registerRef: (rowIndex: number, col: 'title' | 'amount', el: HTMLInputElement | null) => void;
  onNavigateCell: (rowIndex: number, col: 'title' | 'amount', direction: 'next' | 'up' | 'down') => void;
}

const EditableRow: React.FC<EditableRowProps> = ({
  index,
  expense,
  onUpdateRow,
  onDeleteRow,
  registerRef,
  onNavigateCell,
}) => {
  const [titleDraft, setTitleDraft] = useState(expense.title);
  const [amountDraft, setAmountDraft] = useState(
    expense.amount > 0 ? String(expense.amount) : '',
  );
  const isEditingAmountRef = useRef(false);

  useEffect(() => {
    setTitleDraft(expense.title);
  }, [expense.title, expense.id]);

  useEffect(() => {
    if (!isEditingAmountRef.current) {
      setAmountDraft(expense.amount > 0 ? String(expense.amount) : '');
    }
  }, [expense.amount, expense.id]);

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
    <tr className="border-b border-slate-200/80 focus-within:bg-emerald-50/25">
      <td className="w-10 sm:w-11 border-r border-slate-200/80 bg-slate-50/60 text-center font-num text-xs text-slate-400 select-none">
        {index + 1}
      </td>

      <td className="border-r border-slate-200/80 p-0">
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
          aria-label={`第 ${index + 1} 行名称`}
          className="w-full h-11 px-3 bg-transparent text-[16px] text-slate-900 placeholder:text-slate-300 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-slate-900"
        />
      </td>

      <td className="w-32 sm:w-40 border-r border-slate-200/80 p-0">
        <div className="relative flex items-center h-11">
          <span className="pl-2.5 sm:pl-3 font-num text-xs text-slate-400 pointer-events-none select-none">
            ¥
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
            aria-label={`第 ${index + 1} 行金额`}
            className="w-full h-full pl-1 pr-2.5 sm:pr-3 bg-transparent text-right font-num text-[16px] font-medium text-slate-900 placeholder:text-slate-300 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-slate-900"
          />
        </div>
      </td>

      <td className="w-10 sm:w-11 p-0 text-center">
        <button
          type="button"
          onClick={() => onDeleteRow(expense)}
          aria-label={`删除 ${expense.title || `第 ${index + 1} 行`}`}
          className="w-full h-11 flex items-center justify-center text-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rose-600"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </td>
    </tr>
  );
};

const ReadOnlyRow: React.FC<{
  index: number;
  expense: Expense;
  partnerName?: string;
}> = ({ index, expense, partnerName }) => {
  const ownerLabel =
    expense.isMine === false ? expense.ownerName || partnerName || '对方' : '我';
  return (
    <tr className="border-b border-slate-200/80 bg-slate-50/35">
      <td className="w-10 sm:w-11 border-r border-slate-200/80 bg-slate-50/60 text-center font-num text-xs text-slate-400 select-none">
        {index + 1}
      </td>

      <td className="border-r border-slate-200/80 px-3 h-11">
        <div className="flex items-baseline justify-between gap-2 min-w-0">
          <span className="text-[15px] text-slate-700 truncate">
            {expense.title || '未命名'}
          </span>
          <span className="text-xs text-slate-400 shrink-0 whitespace-nowrap">
            {ownerLabel}
          </span>
        </div>
      </td>

      <td className="w-32 sm:w-40 border-r border-slate-200/80 px-3 h-11">
        <div className="flex items-center justify-between font-num text-[15px] text-slate-700">
          <span className="text-xs text-slate-400 select-none">¥</span>
          <span className="font-medium">{expense.amount.toFixed(2)}</span>
        </div>
      </td>

      <td className="w-10 sm:w-11 text-center font-num text-xs text-slate-300 select-none">
        只读
      </td>
    </tr>
  );
};

export const DayDetailModal: React.FC<DayDetailModalProps> = ({
  dateKey,
  expenses,
  ownerFilter = 'mine',
  partnerName,
  onClose,
  onAddRow,
  onUpdateRow,
  onDeleteRow,
}) => {
  const [newTitle, setNewTitle] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const cellRefs = useRef<Map<string, HTMLInputElement | null>>(new Map());

  const dayExpenses = useMemo(
    () => (dateKey ? expenses.filter((item) => item.date === dateKey) : []),
    [expenses, dateKey],
  );

  const draftAmountNum = useMemo(() => {
    const n = Number.parseFloat(newAmount);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  }, [newAmount]);

  const savedTotal = useMemo(
    () => dayExpenses.reduce((sum, item) => sum + item.amount, 0),
    [dayExpenses],
  );

  const isReadOnlyView = Boolean(partnerName) && ownerFilter === 'partner';

  const liveTotal = savedTotal + (isReadOnlyView ? 0 : draftAmountNum);
  const editableIndices = useMemo(() => {
    const map = new Map<string, number>();
    let seq = 0;
    for (const item of dayExpenses) {
      if (!isReadOnlyView && item.isMine !== false) {
        map.set(item.id, seq++);
      }
    }
    return { map, count: seq };
  }, [dayExpenses, isReadOnlyView]);
  const newRowIndex = editableIndices.count;

  useEffect(() => {
    setNewTitle('');
    setNewAmount('');
  }, [dateKey]);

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

    onAddRow(dateKey, cleanTitle || '未命名', validAmount);
    setNewTitle('');
    setNewAmount('');

    if (focusNextTitle) {
      window.setTimeout(() => {
        cellRefs.current.get(`${editableIndices.count + 1}-title`)?.focus();
      }, 20);
    }
    return true;
  };

  const handleClose = () => {
    commitNewRowIfReady(false);
    onClose();
  };

  useEffect(() => {
    if (!dateKey) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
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

  const handleNewRowBlur = (e: React.FocusEvent<HTMLTableRowElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
      return;
    }
    commitNewRowIfReady(false);
  };

  if (!dateKey) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/45 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${formatChineseFullDate(dateKey)} 开支编辑`}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden max-h-[86vh] flex flex-col">
        {/* Compact Header: Date + Total + Close */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-white shrink-0">
          <div className="min-w-0">
            <div className="text-sm sm:text-base font-bold text-slate-900 truncate tabular-nums">
              {formatChineseFullDate(dateKey)} {getWeekdayLabel(dateKey)}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <span className="text-xs text-slate-500 mr-1.5">总计</span>
              <span className="font-num text-base sm:text-lg font-bold text-slate-900">
                {formatCurrencyExact(liveTotal)}
              </span>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label="关闭弹窗"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Excel-Style Two-Column Table */}
        <div className="overflow-y-auto flex-1">
          <table className="w-full border-collapse table-fixed">
            <thead className="sticky top-0 z-10">
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="w-10 sm:w-11 py-2 border-r border-slate-200/80 text-center font-num">
                  #
                </th>
                <th className="py-2 px-3 border-r border-slate-200/80 text-left">
                  名称
                </th>
                <th className="w-32 sm:w-40 py-2 px-3 border-r border-slate-200/80 text-right">
                  金额
                </th>
                <th className="w-10 sm:w-11 py-2 text-center" aria-label="操作" />
              </tr>
            </thead>

            <tbody>
              {dayExpenses.map((item, idx) =>
                isReadOnlyView || item.isMine === false ? (
                  <ReadOnlyRow
                    key={item.id}
                    index={idx}
                    expense={item}
                    partnerName={partnerName}
                  />
                ) : (
                  <EditableRow
                    key={item.id}
                    index={editableIndices.map.get(item.id) ?? idx}
                    expense={item}
                    onUpdateRow={onUpdateRow}
                    onDeleteRow={onDeleteRow}
                    registerRef={registerRef}
                    onNavigateCell={handleNavigateCell}
                  />
                ),
              )}

              {/* Blank Row for Direct Entry */}
              {isReadOnlyView ? (
                <tr className="border-b border-slate-200/80 bg-slate-50/35">
                  <td
                    colSpan={4}
                    className="py-3 px-4 text-center text-xs text-slate-400"
                  >
                    当前正在查看 {partnerName || '对方'} 的账单（只读），切换到「我的」即可记账
                  </td>
                </tr>
              ) : (
                <tr
                  onBlur={handleNewRowBlur}
                  className="border-b border-slate-200/80 bg-slate-50/25 focus-within:bg-emerald-50/25"
                >
                  <td className="w-10 sm:w-11 border-r border-slate-200/80 bg-slate-50/60 text-center font-num text-xs text-slate-400 select-none">
                    <Plus className="w-3.5 h-3.5 mx-auto text-slate-400" />
                  </td>

                <td className="border-r border-slate-200/80 p-0">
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
                    placeholder="点击输入名称..."
                    aria-label="新增行名称"
                    className="w-full h-11 px-3 bg-transparent text-[16px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-slate-900"
                  />
                </td>

                <td className="w-32 sm:w-40 border-r border-slate-200/80 p-0">
                  <div className="relative flex items-center h-11">
                    <span className="pl-2.5 sm:pl-3 font-num text-xs text-slate-400 pointer-events-none select-none">
                      ¥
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
                      aria-label="新增行金额"
                      className="w-full h-full pl-1 pr-2.5 sm:pr-3 bg-transparent text-right font-num text-[16px] font-medium text-slate-900 placeholder:text-slate-300 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-slate-900"
                    />
                  </div>
                </td>

                <td className="w-10 sm:w-11 p-0 text-center">
                  {(newTitle.trim() || draftAmountNum > 0) && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        commitNewRowIfReady(true);
                      }}
                      aria-label="确认添加该行"
                      className="w-full h-11 flex items-center justify-center text-emerald-700"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  )}
                </td>
              </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pinned Total Footer */}
        <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-t border-slate-200 shrink-0">
          <span className="text-xs font-medium text-slate-500">当日总计</span>
          <span className="font-num text-base font-bold text-slate-900">
            {formatCurrencyExact(liveTotal)}
          </span>
        </div>
      </div>
    </div>
  );
};
