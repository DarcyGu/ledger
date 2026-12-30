import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react';
import { type DateRange, type Period, type getStatistics, makeTrend } from '../utils/statistics';
import { formatChineseFullDate, getMonthDaysCount, getWeekdayHeaders, parseDateKey } from '../utils/date';

interface ChartProps {
  stats: ReturnType<typeof getStatistics>;
  mode: Period['mode'];
  onSelect: (range: DateRange) => void;
  onNavigate: (direction: -1 | 1) => boolean;
  children?: ReactNode;
}

function tickLabel(key: string, unit: string) {
  const date = parseDateKey(key);
  if (unit === '年') return String(date.getFullYear());
  if (unit === '月') return (date.getMonth() + 1) + '月';
  return (date.getMonth() + 1) + '/' + date.getDate();
}

// Empty calendar slots have an axis label but never a value or a detail button.
function axisLabels(mode: Period['mode'], start: string, { buckets, unit }: ReturnType<typeof makeTrend>) {
  if (mode === 'week') return getWeekdayHeaders().map(day => '周' + day);
  if (mode === 'year') return Array.from({ length: 12 }, (_, i) => String(i + 1));
  if (mode === 'month') {
    const date = parseDateKey(start);
    const days = getMonthDaysCount(date.getFullYear(), date.getMonth());
    const ticks = [1, 5, 10, 15, 20, 25, days];
    return Array.from({ length: days }, (_, i) => ticks.includes(i + 1) ? String(i + 1) : '');
  }
  // For a short custom range avoid crowding adjacent month/day labels.
  const count = buckets.length > 5 && buckets.length < 9 ? 4 : Math.min(buckets.length, 5);
  const labels = Array<string>(buckets.length).fill('');
  for (let i = 0; i < count; i++) {
    const index = Math.round((buckets.length - 1) * i / Math.max(1, count - 1));
    labels[index] = tickLabel(buckets[index].start, unit);
  }
  return labels;
}

function axisLabel(cents: number) {
  const yuan = cents / 100;
  return yuan >= 10000 ? +(yuan / 10000).toFixed(2) + '万' : String(yuan);
}

type Gesture = {
  id: number;
  x: number;
  y: number;
  time: number;
  action: 'tap' | 'inspect' | 'swipe' | 'scroll';
};

export function StatisticsChart({ stats, mode, onSelect, onNavigate, children }: ChartProps) {
  const { range, rows } = stats;
  const trend = useMemo(() => makeTrend(stats, mode), [stats, mode]);
  const { buckets, unit, average } = trend;
  const labels = axisLabels(mode, range.start, trend);
  const peak = Math.max(...buckets.map(b => b.cents));
  // Leave room over the tallest bar, then round ticks to whole cents or more.
  const target = Math.max(1, peak * 1.05 / 3);
  const step = Math.max(1, 10 ** Math.floor(Math.log10(target)) / 2);
  const interval = Math.ceil(target / step) * step;
  const top = interval * 3;
  const averageHeight = average === null ? null : average / top * 100 + '%';
  const lowerTick = average === null ? 0 : Math.floor(average / interval);
  const [cursor, setCursor] = useState<number | null>(null);
  const selected = cursor === null ? null : buckets[cursor];
  const cursorLabel = selected && (unit === '日' ? formatChineseFullDate(selected.start) :
    unit === '周' ? tickLabel(selected.start, unit) + '–' + tickLabel(selected.end, unit) :
    tickLabel(selected.start, unit));

  const series = useRef<HTMLDivElement>(null);
  const drag = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const hold = useRef<number | undefined>(undefined);
  const reducedMotion = useReducedMotion();
  const x = useMotionValue(0);
  useEffect(() => () => window.clearTimeout(hold.current), []);

  function inspect(clientX: number) {
    const { left, width } = series.current!.getBoundingClientRect();
    const index = Math.floor((clientX - left) * labels.length / width);
    setCursor(index >= 0 && index < buckets.length ? index : null);
  }

  function startGesture(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    const target = e.target as Element;
    // Keep the original button as the click target even when starting on its bar.
    (target.closest('button') ?? e.currentTarget).setPointerCapture(e.pointerId);
    suppressClick.current = false;
    x.stop();
    window.clearTimeout(hold.current);
    const start: Gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, action: 'tap' };
    drag.current = start;
    if (rows.length && series.current?.contains(target)) {
      hold.current = window.setTimeout(() => {
        start.action = 'inspect';
        inspect(start.x);
      }, 350);
    }
  }

  function moveGesture(e: PointerEvent) {
    const start = drag.current;
    if (!start || start.id !== e.pointerId) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (start.action === 'tap') {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      window.clearTimeout(hold.current);
      start.action = Math.abs(dx) > Math.abs(dy) ? 'swipe' : 'scroll';
    }
    if (start.action === 'inspect') inspect(e.clientX);
    if (start.action === 'swipe' && !reducedMotion) x.set(Math.max(-40, Math.min(40, dx * .25)));
  }

  function endGesture(e: PointerEvent) {
    const start = drag.current;
    if (!start || start.id !== e.pointerId) return;
    drag.current = null;
    window.clearTimeout(hold.current);
    setCursor(null);
    const dx = e.clientX - start.x;
    const distance = Math.abs(dx);
    const vertical = Math.abs(e.clientY - start.y);
    suppressClick.current = start.action !== 'tap' || Math.max(distance, vertical) >= 8;
    const flick = distance >= 18 && distance > (e.timeStamp - start.time) * .35;
    const canSwipe = start.action === 'swipe' || start.action === 'tap';
    if (e.type === 'pointerup' && canSwipe && distance > vertical && (distance >= 44 || flick)) {
      const changed = onNavigate(dx > 0 ? -1 : 1);
      if (changed && !reducedMotion) x.jump(dx > 0 ? -28 : 28);
    }
    if (x.get()) animate(x, 0, { duration: reducedMotion ? 0 : .18, ease: 'easeOut' });
  }

  return (
    <div className="stats-chart" onPointerDown={startGesture} onPointerMove={moveGesture}
      onPointerUp={endGesture} onPointerCancel={endGesture} onLostPointerCapture={endGesture}
      onClickCapture={e => {
        if (e.detail && suppressClick.current) e.stopPropagation();
      }}>
      <div className="stats-cursor">
        {selected && <>{cursorLabel} <strong>¥{(selected.cents / 100).toFixed(2)}</strong></>}
      </div>
      <div className="stats-plot">
        <div className="stats-gridlines" aria-hidden>
          {[0, 1, 2, 3].map(n => <i key={n} />)}
        </div>
        <motion.div ref={series} className="stats-series" data-mode={mode} style={{ x }}
          role="group" aria-label={rows.length ? '支出柱状图，左右滑动切换时段，轻点查看明细，长按查看金额' : '支出柱状图，左右滑动切换时段'}
          aria-description={average === null ? undefined : unit + '均支出 ¥' + (Math.round(average) / 100).toFixed(2)}>
          {labels.map((tick, i) => {
            const bucket = buckets[i];
            const label = tick && <small>{tick}</small>;
            if (!bucket || !rows.length) {
              return <span key={i} className="stats-slot" data-future={!bucket || undefined} aria-hidden>{label}</span>;
            }
            const { start, end, cents } = bucket;
            const date = formatChineseFullDate(start) + (end === start ? '' : '至' + formatChineseFullDate(end));
            return (
              <button type="button" className="stats-slot" key={start} data-selected={i === cursor}
                onClick={() => onSelect({ start, end })} aria-label={date + '支出 ¥' + (cents / 100).toFixed(2)}>
                <span className="stats-bar" data-peak={cents === peak}
                  style={{ height: cents / top * 100 + '%', minHeight: cents ? 2 : 0 }} />
                {label}
              </button>
            );
          })}
        </motion.div>
        {averageHeight && <div className="stats-average-line" style={{ bottom: averageHeight }} aria-hidden />}
        <div className="stats-axis" aria-hidden>
          {[3, 2, 1, 0].map(n => <span key={n}>{peak || n === 0 ? axisLabel(n * interval) : ''}</span>)}
          {averageHeight && (
            <span className="stats-average-label" style={{
              bottom: `clamp(calc(${lowerTick * 100 / 3}% + 14px), ${averageHeight}, calc(${(lowerTick + 1) * 100 / 3}% - 14px))`,
            }}>平均</span>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
