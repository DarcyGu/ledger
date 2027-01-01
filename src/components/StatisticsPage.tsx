import { useMemo, useState, type ReactNode } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Expense, PartnerInfo } from '../types/expense';
import { addDaysToKey, formatChineseFullDate, formatChineseShortDate, parseDateKey } from '../utils/date';
import {
  calendarRange, coverageDates, getStatistics, groupByTitle, periodRange, stepPeriod, type Coverage, type DateRange, type Period,
  type StatisticsOwner, type StatRow,
} from '../utils/statistics';
import { StatisticsChart } from './StatisticsChart';
import { StatisticsSegment } from './StatisticsSegment';
import { StatisticsSheet } from './StatisticsSheet';

interface PageProps {
  accountButton?: ReactNode;
  expenses: Expense[];
  pending: boolean;
  today: string;
  rate: number;
  owner: StatisticsOwner;
  onOwnerChange: (next: StatisticsOwner) => void;
  period: Period;
  onPeriodChange: (period: Period) => void;
  partner: PartnerInfo | null;
}

const money = new Intl.NumberFormat('zh-CN', {
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const yuan = (cents: number) => '¥' + money.format(Math.round(cents) / 100);
const percent = (value: number, total: number) => total ? +(value * 100 / total).toFixed(1) + '%' : '0%';
const modes = { week: '周', month: '月', year: '年', custom: '自定义' };
const periodOptions = Object.entries(modes) as [Period['mode'], string][];
type Stats = ReturnType<typeof getStatistics>;
type Detail = { type: 'all' | 'mine' | 'partner' } | { type: 'range'; range: DateRange }
  | { type: 'title'; name: string };

function expenseDate(item: Expense, partnerName?: string) {
  const date = formatChineseFullDate(item.date);
  return partnerName ? date + ' · ' + (item.isMine === false ? partnerName : '我') : date;
}

function rangeLabel({ start, end }: DateRange) {
  if (start === end) return formatChineseFullDate(start);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const compact = (date: string) => date.slice(sameYear && date.slice(0, 4) === String(new Date().getFullYear()) ? 5 : 2).replaceAll('-', '.');
  return compact(start) + ' – ' + compact(end);
}

function periodLabel(mode: Period['mode'], range: DateRange, today: string) {
  const date = parseDateKey(range.start);
  if (mode === 'year') return date.getFullYear() + '年';
  if (mode === 'month') return date.getFullYear() + '年' + (date.getMonth() + 1) + '月';
  if (mode === 'week') {
    const year = today.slice(0, 4);
    const includeYear = !range.start.startsWith(year) && !range.end.startsWith(year);
    return range.start.slice(includeYear ? 2 : 5).replaceAll('-', '.') + '–' + range.end.slice(5).replace('-', '.');
  }
  return rangeLabel(range);
}

function DatePicker({ today, range, onApply, onClose }: {
  today: string; range: DateRange; onApply: (period: Period) => void; onClose: () => void;
}) {
  const [start, setStart] = useState(range.start);
  const [end, setEnd] = useState(range.end);
  const lastMonth = stepPeriod({ mode: 'month' }, today, -1);
  const lastRange = periodRange(lastMonth, today);
  const invalid = !start || !end || start.length !== 10 || end.length !== 10 || start < '1000-01-01' || end > today || start > end;
  return (
    <StatisticsSheet title="选择时间段" onClose={onClose}>
      <div className="stats-presets">
        {[7, 30, 90].map(n => (
          <button key={n} aria-pressed={start === addDaysToKey(today, 1 - n) && end === today}
            onClick={() => { setStart(addDaysToKey(today, 1 - n)); setEnd(today); }}>近 {n} 天</button>
        ))}
        <button aria-pressed={start === lastRange.start && end === lastRange.end}
          onClick={() => { setStart(lastRange.start); setEnd(lastRange.end); }}>上个月</button>
      </div>
      <div className="stats-dates">
        <label>开始日期<input type="date" value={start} min="1000-01-01" max={today}
          onChange={e => setStart(e.target.value)} /></label>
        <label>结束日期<input type="date" value={end} min={start || '1000-01-01'} max={today}
          onChange={e => setEnd(e.target.value)} /></label>
      </div>
      {invalid && <p role="alert">请选择有效的起止日期，最晚可选今天</p>}
      <button className="stats-apply" disabled={invalid}
        onClick={() => onApply({ mode: 'custom', start, end })}>确定</button>
    </StatisticsSheet>
  );
}

function Comparison({ stats, mode, partial }: { stats: Stats; mode: Period['mode']; partial: boolean }) {
  const { total, previous, previousTotal, previousRecorded } = stats;
  if (!previousRecorded || (!stats.rows.length && !stats.noSpendDays)) return null;
  const delta = total - previousTotal;
  const label = { week: '上周', month: '上月', year: '去年', custom: '上个时段' }[mode];
  return (
    <p className="stats-comparison" title={rangeLabel(previous) + ' ' + yuan(previousTotal)}>
      较{label}{partial && '同期'}
      <strong className={delta > 0 ? 'more' : delta < 0 ? 'less' : ''}>
        {!delta ? '持平' : (delta > 0 ? '多 ' : '少 ') + yuan(Math.abs(delta))}
        {!!delta && previousTotal > 0 && ' (' + percent(Math.abs(delta), previousTotal) + ')'}
      </strong>
    </p>
  );
}

function Ranking({ rows, total, partnerName, onSelect }: {
  rows: StatRow[]; total: number; partnerName?: string; onSelect: (detail: Detail) => void;
}) {
  const [grouped, setGrouped] = useState(false);
  const [more, setMore] = useState(false);
  const ranked = useMemo(() => grouped ? groupByTitle(rows) :
    rows.map(row => ({ name: row.item.title, cents: row.cents, rows: [row] })).sort((a,b) => b.cents - a.cents),
  [grouped, rows]);
  return (
    <section className="stats-card">
      <div className="stats-between">
        <h2>支出排行</h2>
        <StatisticsSegment label="排行方式" value={grouped} onChange={setGrouped}
          options={[[false, '单笔'], [true, '同名合计']]} />
      </div>
      <div className="stats-ranks">
        {ranked.slice(0, more ? 20 : 5).map(({ name, rows: items, cents }, i) => {
          const item = items[0].item;
          const content = (
            <>
              <span className="stats-rank-number">{i + 1}</span>
              <span className="stats-rank-caption">
                <span className={grouped ? 'flex-1 truncate' : undefined}>
                  {name || '未命名'}
                  {!grouped && item.currency === 'AUD' && <small className="ml-1.5 whitespace-nowrap">A${money.format(item.amount)}</small>}
                </span>
                <small>{grouped ? items.length + ' 笔' : expenseDate(item, partnerName)}</small>
                <span className="stats-rank-track" aria-hidden><i style={{ width: percent(cents, total) }} /></span>
              </span>
              <span className="stats-rank-value">
                <strong>{yuan(cents)}</strong>
                <small>{percent(cents, total)}</small>
              </span>
            </>
          );
          return grouped ? (
            <button key={name} type="button" aria-haspopup="dialog" onClick={() => onSelect({ type: 'title', name })}>
              {content}<ChevronRight size={14} />
            </button>
          ) : <div key={item.id}>{content}</div>;
        })}
      </div>
      {ranked.length > 5 && <button className="stats-expand" onClick={() => setMore(!more)}>
        {more ? '收起' : '查看前 ' + Math.min(20, ranked.length) + ' 名'}<ChevronDown size={14} className={more ? 'rotate-180' : ''} />
      </button>}
    </section>
  );
}

function Details({ detail, rows, partner, onClose }: {
  detail: Detail; rows: StatRow[]; partner: PartnerInfo | null; onClose: () => void;
}) {
  const partnerName = partner?.nickname || partner?.username || '搭档';
  const [limit, setLimit] = useState(40);
  const title = detail.type === 'range' ? rangeLabel(detail.range)
    : detail.type === 'mine' ? '我的支出'
    : detail.type === 'partner' ? partnerName + '的支出' : 'name' in detail ? detail.name : '全部明细';
  const selected = rows.filter(({ item }) => {
    switch (detail.type) {
      case 'all': return true;
      case 'mine': return item.isMine !== false;
      case 'partner': return item.isMine === false;
      case 'range': return item.date >= detail.range.start && item.date <= detail.range.end;
      case 'title': return (item.title.trim() || '未命名') === detail.name;
    }
  });
  return (
    <StatisticsSheet title={title} onClose={onClose}>
      <div className="stats-between stats-detail-total">
        <span>{selected.length} 笔支出</span>
        <strong>{yuan(selected.reduce((sum, row) => sum + row.cents, 0))}</strong>
      </div>
      {selected.slice(0, limit).map(({ item, cents }) => (
        <div className="stats-between stats-detail-row" key={item.id}>
          <div>
            <strong>{item.title}</strong>
            <small>{expenseDate(item, partner ? partnerName : undefined)}</small>
          </div>
          <div>
            <strong>{yuan(cents)}</strong>
            {item.currency === 'AUD' && <small>A${money.format(item.amount)}</small>}
          </div>
        </div>
      ))}
      {selected.length > limit && <button className="stats-expand" onClick={() => setLimit(limit + 40)}>加载更多</button>}
    </StatisticsSheet>
  );
}

const coverageLabels = { both: '双方已记录', one: '仅一人记录', neither: '均未记录' };

function PairCoverage({ stats, partnerName }: { stats: Stats; partnerName: string }) {
  const [group, setGroup] = useState<Coverage | null>(null);
  const [limit, setLimit] = useState(40);
  return (
    <>
      <div className="stats-metrics stats-coverage">
        {(['both', 'one', 'neither'] as const).map(key => (
          <button key={key} disabled={!stats.coverage[key]} onClick={() => { setLimit(40); setGroup(key); }}>
            <small>{coverageLabels[key]}</small>
            <strong>{stats.coverage[key]} 天{!!stats.coverage[key] && <ChevronRight size={14} />}</strong>
          </button>
        ))}
      </div>
      {group && <StatisticsSheet title={coverageLabels[group] + ' · ' + stats.coverage[group] + ' 天'}
        onClose={() => setGroup(null)}>
        {coverageDates(stats, group, limit).map(date => (
          <div className="stats-between stats-detail-row" key={date}>
            <span className="shrink-0">{formatChineseFullDate(date)}</span>
            <div className="wrap-anywhere">{group === 'one'
              ? (stats.recorded.get(date) === 'mine' ? partnerName : '我') + '未记录'
              : coverageLabels[group]}</div>
          </div>
        ))}
        {stats.coverage[group] > limit && <button className="stats-expand" onClick={() => setLimit(limit + 40)}>加载更多</button>}
      </StatisticsSheet>}
    </>
  );
}

export function StatisticsPage({ expenses, pending, today, rate, owner, onOwnerChange, period, onPeriodChange, partner, accountButton }: PageProps) {
  const partnerName = partner?.nickname || partner?.username || '搭档';
  const [picking, setPicking] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const stats = useMemo(() => getStatistics(expenses, owner, period, today, rate),
    [expenses, owner, period, today, rate]);
  const { range, rows, total, mine, days, dailyAverage, spendingDays, noSpendDays, peak } = stats;
  const calendar = calendarRange(period, today);
  const label = periodLabel(period.mode, calendar, today);
  const pickerLabel = period.mode === 'week' ? rangeLabel(calendar) : label;
  const partial = range.end < calendar.end;
  const next = stepPeriod(period, today, 1);
  const canGoBack = stats.previous.start.length === 10;
  const canGoForward = range.end < today && next !== period;
  const navigate = (direction: -1 | 1) => {
    if (direction === -1 ? !canGoBack : !canGoForward) return false;
    onPeriodChange(direction === -1 ? stepPeriod(period, today, -1) : next);
    return true;
  };
  const current = range.end === today && period.mode !== 'custom';
  const hasRows = rows.length > 0;
  const hasAud = rows.some(row => row.item.currency === 'AUD');
  const major = money.format(total / 100).split('.');
  const onApply = (next: Period) => {
    onPeriodChange(next);
    setPicking(false);
  };
  const periodControl = (
    <StatisticsSegment label="统计周期" value={period.mode} options={periodOptions}
      onChange={mode => mode === 'custom' ? setPicking(true) : onPeriodChange({ mode })} />
  );
  const periodNavigation = (
    <div className="stats-period">
      <button aria-label="上一时段" disabled={!canGoBack}
        onClick={() => navigate(-1)}><ChevronLeft size={18} /></button>
      <button aria-label={'选择时间段，' + pickerLabel} aria-haspopup="dialog" onClick={() => setPicking(true)}>
        {period.mode === 'custom' || period.mode === 'week' ? <CalendarDays size={15} /> : null}
        <span>{label}</span>
      </button>
      <button aria-label="下一时段" disabled={!canGoForward}
        onClick={() => navigate(1)}><ChevronRight size={18} /></button>
    </div>
  );

  return (
    <section className="stats-page" aria-label="支出统计" aria-busy={pending}>
      <header className="ledger-heading">
        {partner ? (
          <StatisticsSegment variant="tabs" label="统计对象" value={owner} onChange={onOwnerChange}
            options={[['mine', '我的'], ['partner', partnerName, '搭档'], ['both', '双人']]} />
        ) : periodControl}
        {accountButton}
      </header>
      {partner && <div className="stats-controls">{periodControl}</div>}
      {pending ? (
        <div className="stats-card stats-overview">
          {periodNavigation}
          <p role="status" className="stats-empty">正在同步账本…</p>
        </div>
      ) : (
        <div className="stats-grid">
          <section className="stats-card stats-overview" aria-label="总支出">
            <div className="stats-between">
              {periodNavigation}
              {hasRows && <button className="stats-link" onClick={() => setDetail({ type: 'all' })}>
                全部明细<ChevronRight size={14} />
              </button>}
            </div>
            <div className="stats-total">
              <div className={major[0].length > 8 ? 'stats-amount long' : 'stats-amount'}>
                <span>¥</span>{major[0]}<span>.{major[1]}</span>
              </div>
              {partial && <small>截至 {formatChineseShortDate(today)}</small>}
              {!current && <button onClick={() => onPeriodChange({ mode: period.mode === 'custom' ? 'month' : period.mode })}>
                回到本{period.mode === 'custom' ? '月' : modes[period.mode]}
              </button>}
            </div>
            <Comparison stats={stats} mode={period.mode} partial={partial} />
            <div className="stats-metrics">
              <div><small>日均支出</small><strong>{dailyAverage === null ? '—' : yuan(dailyAverage)}</strong></div>
              <div><small>笔均支出</small><strong>{hasRows ? yuan(total / rows.length) : '—'}</strong></div>
              <div><small>支出笔数</small><strong>{rows.length} 笔</strong></div>
            </div>
            {owner === 'both' && partner && total > 0 && (
              <div className="stats-split">
                <div><i style={{ width: (mine * 100 / total) + '%' }} /></div>
                <div className="stats-between">
                  <button onClick={() => setDetail({ type: 'mine' })}>
                    <span>我 · {percent(mine, total)}</span><strong>{yuan(mine)}</strong>
                  </button>
                  <button onClick={() => setDetail({ type: 'partner' })}>
                    <span><span className="truncate">{partnerName}</span> · {percent(total - mine, total)}</span>
                    <strong>{yuan(total - mine)}</strong>
                  </button>
                </div>
              </div>
            )}
            <StatisticsChart stats={stats} mode={period.mode} onNavigate={navigate}
              onSelect={selected => setDetail({ type: 'range', range: selected })}>
              {!hasRows && (
                <div className="stats-empty">
                  {noSpendDays === days ? '这段时间没有消费' : stats.recorded.size ? '这段时间没有支出记录' : '这段时间暂无记录'}
                  <button onClick={() => setPicking(true)}>选择其他时间</button>
                </div>
              )}
            </StatisticsChart>
            {peak && <button className="stats-peak" onClick={() => setDetail({ type: 'range', range: { start: peak[0], end: peak[0] } })}>
              <span>单日最高 · {formatChineseFullDate(peak[0])}</span>
              <strong>{yuan(peak[1])}</strong><ChevronRight size={14} />
            </button>}
          </section>
          {hasRows && <Ranking rows={rows} total={total} partnerName={owner === 'both' ? partnerName : undefined} onSelect={setDetail} />}
          <section className="stats-card stats-records">
            <div className="stats-between"><h2>记账概览</h2><small>共 {days} 天</small></div>
            {owner === 'both' ? <PairCoverage stats={stats} partnerName={partnerName} /> : (
              <div className="stats-metrics">
                <div><small>有支出</small><strong>{spendingDays} 天</strong></div>
                <div><small>无消费</small><strong>{noSpendDays} 天</strong></div>
                <div><small>未记账</small><strong>{days - spendingDays - noSpendDays} 天</strong></div>
              </div>
            )}
            <p>日均支出按已记录天数计算，含无消费打卡。{owner === 'both' && '两人同日记录只算一天。'}</p>
            {hasAud && <p>澳元按 A$1 ≈ ¥{rate} 折算，明细保留原币金额。</p>}
          </section>
        </div>
      )}
      {picking && <DatePicker today={today} range={range} onApply={onApply} onClose={() => setPicking(false)} />}
      {detail && <Details detail={detail} rows={rows} partner={partner} onClose={() => setDetail(null)} />}
    </section>
  );
}
