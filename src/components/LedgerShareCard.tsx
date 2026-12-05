import React from 'react';
import { CalendarDays, Receipt } from 'lucide-react';
import type { ChatSharePayload } from '../types/expense';
import { formatChineseShortDate } from '../utils/date';

interface LedgerShareCardProps {
  share: ChatSharePayload;
  compact?: boolean;
}

export const LedgerShareCard: React.FC<LedgerShareCardProps> = ({
  share,
  compact = false,
}) => {
  const isDayTotal = share.kind === 'day_total';
  const symbol = share.currency === 'AUD' ? 'A$' : '¥';

  return (
    <div
      className={`bg-[#fbfbfa] rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden text-left ${
        compact ? 'w-full' : 'w-[244px] sm:w-[268px]'
      }`}
    >
      {/* Card Header Strip */}
      <div className="px-3 py-2 bg-slate-100/90 border-b border-slate-200/70 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isDayTotal ? (
            <CalendarDays className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          ) : (
            <Receipt className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          )}
          <span className="text-[11px] font-medium text-slate-500 truncate">
            {isDayTotal ? '单日总额' : '消费记录'} · {share.ownerName}
          </span>
        </div>
        <span className="font-num text-[11px] text-slate-400 shrink-0">
          {formatChineseShortDate(share.date)}
        </span>
      </div>

      {/* Card Body */}
      <div className="px-3.5 py-2.5">
        <div className="text-[14px] font-semibold text-slate-900 leading-snug break-words">
          {share.title}
        </div>

        <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
          <span className="font-num text-lg font-bold text-slate-900 leading-tight">
            {symbol}
            {share.amount.toFixed(2)}
          </span>
          {share.currency === 'AUD' && typeof share.cnyAmount === 'number' && (
            <span className="font-num text-[11px] text-emerald-600 font-medium">
              ≈ ¥{share.cnyAmount.toFixed(2)}
            </span>
          )}
        </div>

        {isDayTotal && share.previewItems && share.previewItems.length > 0 && (
          <div className="mt-2 pt-2 border-t border-slate-100 space-y-1">
            {share.previewItems.map((item, idx) => (
              <div
                key={`${item.title}-${idx}`}
                className="flex items-center justify-between gap-2 text-xs text-slate-600"
              >
                <span className="truncate">{item.title || '未命名'}</span>
                <span className="font-num text-slate-500 shrink-0">
                  {item.currency === 'AUD' ? 'A$' : '¥'}
                  {item.amount.toFixed(2)}
                </span>
              </div>
            ))}
            {typeof share.itemCount === 'number' &&
              share.itemCount > share.previewItems.length && (
                <div className="text-[11px] text-slate-400 pt-0.5">
                  共 {share.itemCount} 笔消费
                </div>
              )}
          </div>
        )}
      </div>
    </div>
  );
};
