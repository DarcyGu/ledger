import { useId, useMemo, useRef, useState } from 'react';
import { type DateRange, type Period, type StatRow, makeTrend } from '../utils/statistics';
import { formatChineseFullDate, getWeekdayLabel, parseDateKey } from '../utils/date';
import { StatisticsSegment } from './StatisticsSegment';

interface ChartProps {
  range: DateRange;
  rows: StatRow[];
  mode: Period['mode'];
  onSelect: (range: DateRange) => void;
}

function tickLabel(key: string, unit: string, mode: Period['mode']) {
  const date = parseDateKey(key);
  if (unit === '年') return String(date.getFullYear());
  if (unit === '月') return (date.getMonth() + 1) + '月';
  if (mode === 'week') return getWeekdayLabel(key);
  if (mode === 'month') return date.getDate() + '日';
  return (date.getMonth() + 1) + '/' + date.getDate();
}

function axisLabel(cents: number) {
  const yuan = cents / 100;
  return yuan >= 10000 ? +(yuan / 10000).toFixed(2) + '万' : String(yuan);
}

export function StatisticsChart({ range, rows, mode, onSelect }: ChartProps) {
  const [running, setRunning] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const { buckets, unit } = useMemo(() => makeTrend(range, rows, mode), [range, rows, mode]);
  const fill = useId();
  const amounts = buckets.map(b => running ? b.cumulative : b.cents);
  const peak = Math.max(...amounts);
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, peak / 6))));
  const interval = Math.max(1, Math.ceil(peak / (3 * step))) * step;
  const top = interval * 3;
  const count = buckets.length;
  // Reserve the full year on the axis without inventing values for future months.
  const annual = mode === 'year';
  const slots = annual ? 12 : count;
  const tickCount = Math.min(count, mode === 'week' ? 7 : unit === '年' || mode === 'custom' ? 5 : 6);
  const ticks = new Set(Array.from({ length: tickCount }, (_, i) =>
    Math.round((count - 1) * i / Math.max(1, tickCount - 1))));
  const points = amounts.map((v, i) => [100 * (i + 0.5) / slots, 100 - v / top * 100]);
  const line = points.map(([x, y]) => x + ',' + y).join(' ');
  const selected = cursor === null ? null : buckets[cursor];
  const cursorLabel = selected && (running ? formatChineseFullDate(selected.end) + ' 累计' :
    unit === '日' ? formatChineseFullDate(selected.start) :
    unit === '周' ? tickLabel(selected.start, unit, mode) + '–' + tickLabel(selected.end, unit, mode) :
    tickLabel(selected.start, unit, mode));

  return (
    <div className="stats-chart">
      <div className="stats-between">
        {selected && cursor !== null ? (
          <div className="stats-cursor">{cursorLabel} <strong>¥{(amounts[cursor] / 100).toFixed(2)}</strong></div>
        ) : <h2>支出趋势</h2>}
        <StatisticsSegment label="趋势类型" value={running} onChange={setRunning}
          options={[[false, '按' + unit], [true, '累计']]} />
      </div>
      <div className="stats-plot">
        <div className="stats-axis" aria-hidden>
          {[3, 2, 1, 0].map(n => <span key={n}>{axisLabel(n * interval)}</span>)}
        </div>
        <div className="stats-series" data-annual={annual || undefined} role="group" aria-label="查看各时段明细"
          onPointerDown={e => {
            if (e.isPrimary) drag.current = { x: e.clientX, moved: false };
          }}
          onPointerMove={e => {
            if (!drag.current || !e.buttons || !e.isPrimary) return;
            if (!drag.current.moved && Math.abs(e.clientX - drag.current.x) < 5) return;
            drag.current.moved = true;
            const { left, width } = e.currentTarget.getBoundingClientRect();
            const index = Math.max(0, Math.min(slots - 1, Math.floor((e.clientX - left) * slots / width)));
            setCursor(index < count ? index : null);
          }}
          onPointerUp={() => setCursor(null)}
          onPointerCancel={() => { drag.current = null; setCursor(null); }}
          onPointerLeave={() => setCursor(null)}>
          {[0, 1, 2, 3].map(n => <i key={n} style={{ bottom: n * 100 / 3 + '%' }} />)}
          {running && (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
              <defs>
                <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor="var(--color-accent)" stopOpacity=".25"/>
                  <stop offset="1" stopColor="var(--color-accent)" stopOpacity=".01"/>
                </linearGradient>
              </defs>
              <polygon points={points[0][0] + ',100 ' + line + ' ' + points[count - 1][0] + ',100'} fill={'url(#' + fill + ')'}/>
              <polyline points={line} fill="none" stroke="var(--color-accent)" strokeWidth="2.5"
                strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
          )}
          {Array.from({ length: slots }, (_, i) => {
            const bucket = buckets[i];
            if (!bucket) return <span key={i} className="stats-future-month" aria-hidden><small>{i + 1}</small></span>;
            const start = running ? range.start : bucket.start;
            const label = formatChineseFullDate(start) + (bucket.end === start ? '' : '至' + formatChineseFullDate(bucket.end));
            return (
              <button key={bucket.start} data-selected={i === cursor}
                onClick={e => { if (!e.detail || !drag.current?.moved) onSelect({ start, end: bucket.end }); }}
                aria-label={label + (running ? '累计' : '') + '支出 ¥' + (amounts[i] / 100).toFixed(2)}>
                {running
                  ? <span className="stats-dot" style={{ bottom: (100 - points[i][1]) + '%' }} />
                  : <span className="stats-bar" data-peak={amounts[i] === peak}
                      style={{ height: amounts[i] / top * 100 + '%', minHeight: amounts[i] ? 2 : 0 }} />}
                {annual ? <small>{i + 1}</small> : ticks.has(i) && <small>{tickLabel(bucket.start, unit, mode)}</small>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
