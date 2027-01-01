import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatisticsChart } from '../src/components/StatisticsChart.tsx';
import { StatisticsPage } from '../src/components/StatisticsPage.tsx';
import type { Expense } from '../src/types/expense.ts';
import {
  calendarRange, comparisonRange, coverageDates, daysInRange, getStatistics, groupByTitle, makeTrend, periodRange, stepPeriod, type Period,
} from '../src/utils/statistics.ts';

const month = { mode: 'month' } as const;
const today = '2026-03-15';

test('current periods use the local calendar cutoff and previous complete periods use all days', () => {
  assert.deepEqual(periodRange(month, today), { start: '2026-03-01', end: today });
  assert.deepEqual(comparisonRange(month, today), { start: '2026-02-01', end: '2026-02-15' });
  const past = stepPeriod(month, today, -1);
  assert.deepEqual(periodRange(past, today), { start: '2026-02-01', end: '2026-02-28' });
  assert.deepEqual(comparisonRange(past, today), { start: '2026-01-01', end: '2026-01-31' });
  assert.deepEqual(stepPeriod(past, today, 1), month);
  assert.equal(comparisonRange(month, '2026-03-30').end, '2026-02-28');
  assert.equal(comparisonRange(month, '2026-02-28').end, '2026-01-31');
  assert.equal(comparisonRange({ mode: 'year' }, '2024-02-29').end, '2023-02-28');
  assert.equal(comparisonRange({ mode: 'year' }, '2025-03-01').end, '2024-03-01');
});

test('weeks start on Monday, including across New Year and daylight savings', () => {
  const week = { mode: 'week' } as const;
  assert.deepEqual(periodRange(week, '2026-01-01'), { start: '2025-12-29', end: '2026-01-01' });
  assert.deepEqual(comparisonRange(week, '2026-01-01'), { start: '2025-12-22', end: '2025-12-25' });
  assert.equal(daysInRange({ start: '2026-04-04', end: '2026-04-06' }), 3);
  assert.equal(daysInRange({ start: '2026-10-03', end: '2026-10-05' }), 3);
});

const bills: Expense[] = [
  { id: 'a', date: '2026-03-01', title: '咖啡', amount: 5.57, currency: 'AUD' },
  { id: 'b', date: '2026-03-01', title: '咖啡', amount: 10.12, isMine: false },
  { id: 'c', date: '2026-03-02', title: '无消费', amount: 0 },
  { id: 'd', date: '2026-03-02', title: '无消费', amount: 0, isMine: false },
  { id: 'e', date: '2026-03-03', title: '无消费', amount: 0 },
  { id: 'f', date: today, title: '猫粮', amount: 100.89 },
  { id: 'g', date: today, title: '无消费', amount: 0 },
  { id: 'h', date: '2026-02-16', title: '打车', amount: 200 },
  { id: 'i', date: '2026-02-15', title: '打车', amount: 8 },
  { id: 'j', date: '2026-03-16', title: '打车', amount: 99 },
];

test('AUD rounds per item, preserve the original amount, separate people, no-spend and missing records', () => {
  const both = getStatistics(bills, 'both', month, today, 4.7);
  const mine = getStatistics(bills, 'mine', month, today, 4.7);
  const other = getStatistics(bills, 'partner', month, today, 4.7);
  assert.equal(mine.total, 2618 + 10089);
  assert.equal(other.total, 1012);
  assert.equal(both.total, mine.total + other.total);
  assert.equal(both.mine, mine.total);
  assert.equal(both.previousTotal, 800);
  assert.equal(other.previousRecorded, false);
  assert.equal(mine.noSpendDays, 2);
  assert.equal(both.noSpendDays, 1);
  assert.equal(both.spendingDays, 2);
  assert.deepEqual(both.coverage, { both: 2, one: 2, neither: 11 });
  assert.deepEqual(coverageDates(both, 'both', 40), ['2026-03-02', '2026-03-01']);
  assert.deepEqual(coverageDates(both, 'one', 40), [today, '2026-03-03']);
  assert.deepEqual(coverageDates(both, 'neither', 2), ['2026-03-14', '2026-03-13']);
  assert.equal(both.rows.length, 3);
  assert.equal(both.rows.find(r => r.item.id === 'a')?.item.amount, 5.57);
  assert.deepEqual(both.peak, [today, 10089]);
  assert.equal(groupByTitle(both.rows).find(g => g.name === '咖啡')?.rows.length, 2);
});

test('daily averages count distinct recorded dates, including no-spend check-ins but not missing days', () => {
  function average(owner: 'mine' | 'partner' | 'both', expenses = bills) {
    const page = renderToStaticMarkup(createElement(StatisticsPage, {
      expenses, pending: false, today, rate: 4.7, owner, period: month,
      partner: { id: 'b', username: 'partner', nickname: '小满' },
      onOwnerChange() {}, onPeriodChange() {},
    }));
    return page.match(/日均支出<\/small><strong>([^<]+)<\/strong>/)?.[1];
  }
  assert.equal(average('mine'), '¥31.77'); // 127.07 / 4 dates
  assert.equal(average('partner'), '¥5.06'); // 10.12 / 2 dates
  assert.equal(average('both'), '¥34.30'); // 137.19 / 4 shared or individual dates
  assert.equal(average('mine', bills.filter(item => item.title === '无消费')), '¥0.00');
  assert.equal(average('mine', []), '—');
});

test('28 spending days can still include six days where only one partner recorded', () => {
  const expenses: Expense[] = [];
  for (let d = 1; d <= 28; d++) {
    const date = '2026-12-' + String(d).padStart(2, '0');
    const row = { date, title: '午饭', amount: 10, isMine: d % 2 === 0 };
    expenses.push({ ...row, id: date }, { ...row, id: date + 'b' });
    if (![2, 3, 12, 13, 22, 23].includes(d)) {
      expenses.push({ ...row, id: date + 'c', isMine: !row.isMine, title: '无消费', amount: 0 });
    }
  }
  const stats = getStatistics(expenses, 'both', month, '2026-12-28', 4.7);
  assert.deepEqual(stats.coverage, { both: 22, one: 6, neither: 0 });
  assert.equal(stats.total, 56000);
  assert.equal(stats.spendingDays, 28);
  assert.equal(stats.noSpendDays, 0);
  assert.equal(stats.recorded.get('2026-12-22'), 'mine');
  assert.equal(stats.recorded.get('2026-12-23'), 'partner');
  assert.deepEqual(coverageDates(stats, 'one', 2), ['2026-12-23', '2026-12-22']);
  assert.deepEqual(coverageDates(stats, 'neither', 40), []);
});

test('custom ranges include both bounds and compare to the preceding equal-length span', () => {
  const custom = { mode: 'custom', start: '2026-02-16', end: '2026-03-01' } as const;
  const stats = getStatistics(bills, 'mine', custom, today, 4.7);
  assert.equal(stats.days, 14);
  assert.equal(stats.total, 22618);
  assert.deepEqual(stats.previous, { start: '2026-02-02', end: '2026-02-15' });
  assert.deepEqual(stepPeriod(stepPeriod(custom, today, -1), today, 1), custom);
  assert.equal(getStatistics(bills, 'mine', { ...custom, start: custom.end }, today, 4.7).total, 2618);
});

test('trend fills empty periods and matches totals for daily, weekly, monthly and annual buckets', () => {
  const cases: [Period, string][] = [
    [month, '日'],
    [{ mode: 'custom', start: '2026-01-30', end: today }, '周'],
    [{ mode: 'year' }, '月'],
    [{ mode: 'custom', start: '2023-07-22', end: today }, '年'],
  ];
  for (const [period, label] of cases) {
    const stats = getStatistics(bills, 'both', period, today, 4.7);
    const { unit, buckets } = makeTrend(stats, period.mode);
    assert.equal(unit, label);
    assert.equal(buckets.at(-1)?.end, today);
    assert.equal(buckets[0].start, stats.range.start);
    assert.equal(buckets.reduce((sum, b) => sum + b.cents, 0), stats.total);
    assert.equal(buckets.reduce((n, b) => n + daysInRange(b), 0), stats.days);
    assert.ok(buckets.some(b => b.cents === 0));
  }
});

test('average line counts recorded days once and excludes blank dates and future entries', () => {
  const expenses = [...bills, { id: 'lunch', title: '午饭', date: '2026-03-03', amount: 18 }];
  for (const owner of ['mine', 'partner', 'both'] as const) {
    for (const period of [month, { mode: 'week', anchor: '2026-03-03' } as const]) {
      const stats = getStatistics(expenses, owner, period, today, 4.7);
      const { average } = makeTrend(stats, period.mode);
      assert.equal(average, stats.recorded.size < 2 || !stats.total ? null : stats.dailyAverage);
    }
  }
});

test('month and custom averages include periods with only a check-in and ignore gaps', () => {
  const expenses: Expense[] = [
    { id: '1', title: '午饭', date: '2026-01-30', amount: 30 },
    { id: '2', title: '交通', date: '2026-01-31', amount: 50 },
    { id: '3', title: '无消费', date: '2026-03-01', amount: 0, isMine: false },
  ];
  for (const period of [{ mode: 'year' }, { mode: 'custom', start: '2026-01-30', end: today }] as const) {
    const both = getStatistics(expenses, 'both', period, today, 4.7);
    const mine = getStatistics(expenses, 'mine', period, today, 4.7);
    assert.equal(makeTrend(both, period.mode).average, 4000);
    assert.equal(makeTrend(mine, period.mode).average, null);
  }
});

test('chart shows one average label without a duplicate amount and hides it on zero or insufficient data', () => {
  function chart(expenses: Expense[]) {
    const stats = getStatistics(expenses, 'mine', month, today, 4.7);
    return renderToStaticMarkup(createElement(StatisticsChart, {
      stats, mode: 'month', onSelect() {}, onNavigate: () => true,
    }));
  }
  const html = chart(bills);
  assert.equal(html.match(/class="stats-average-line"/g)?.length, 1);
  assert.equal(html.match(/>平均<\/span>/g)?.length, 1);
  assert.match(html, /aria-description="日均支出 ¥31.77"/);
  assert.doesNotMatch(html, />¥31.77</);
  for (const rows of [[], [bills[0]], bills.filter(b => b.title === '无消费')]) {
    assert.doesNotMatch(chart(rows), /stats-average|>平均</);
  }
});

function renderChart(period: Period, end: string) {
  const first = calendarRange(period, end).start;
  const stats = getStatistics([
    { id: 'start', date: first, title: '早餐', amount: 10 },
    { id: 'future', date: '2027-01-01', title: '预订', amount: 300 },
  ], 'both', period, end, 4.7);
  const html = renderToStaticMarkup(createElement(StatisticsChart, {
    stats, mode: period.mode, onSelect() {}, onNavigate: () => true,
  }));
  assert.doesNotMatch(html, /累计|趋势类型|<polyline|¥300\.00/);
  const axis = [...html.matchAll(/<small>([^<]+)<\/small>/g)].map(match => match[1]);
  const slots = html.match(/class="stats-slot"/g)?.length;
  const elapsed = html.match(/class="stats-bar"/g)?.length;
  assert.equal(html.match(/支出 ¥/g)?.length, elapsed);
  return { axis, slots, elapsed };
}

test('an ongoing week spans Monday to Sunday without counting future days', () => {
  const week = { mode: 'week' } as const;
  const wed = '2026-12-30';
  assert.deepEqual(calendarRange(week, wed), { start: '2026-12-28', end: '2027-01-03' });
  assert.deepEqual(periodRange(week, wed), { start: '2026-12-28', end: wed });
  assert.deepEqual(comparisonRange(week, wed), { start: '2026-12-21', end: '2026-12-23' });
  const stats = getStatistics([
    { id: 'prev-wed', date: '2026-12-23', title: '早茶', amount: 10 },
    { id: 'prev-thu', date: '2026-12-24', title: '出行', amount: 30 },
    { id: 'wed', date: wed, title: '午饭', amount: 60 },
    { id: 'fri', date: '2027-01-01', title: '午饭', amount: 60 },
  ], 'mine', week, wed, 4.7);
  assert.equal(stats.days, 3);
  assert.equal(stats.total, 6000);
  assert.equal(stats.previousTotal, 1000);
  assert.equal(stats.coverage.neither, 2);
  const { axis, slots, elapsed } = renderChart(week, wed);
  assert.deepEqual(axis, ['周一', '周二', '周三', '周四', '周五', '周六', '周日']);
  assert.equal(slots, 7);
  assert.equal(elapsed, 3);
  const past = stepPeriod(week, wed, -1);
  assert.equal(renderChart(past, wed).elapsed, 7);
  assert.deepEqual(stepPeriod(past, wed, 1), week);
});

test('month charts reserve every calendar day including leap day, with no future details', () => {
  for (const [end, days] of [['2026-02-01', 28], ['2024-02-14', 29], ['2026-04-20', 30], [today, 31]] as const) {
    const { axis, slots, elapsed } = renderChart(month, end);
    assert.equal(slots, days);
    assert.equal(axis[0], '1');
    assert.equal(axis.at(-1), String(days));
    assert.equal(elapsed, Number(end.slice(8)));
  }
});

test('year charts label all twelve months but only elapsed months have data and open details', () => {
  for (const end of ['2026-01-01', today, '2026-12-31']) {
    const { axis, elapsed } = renderChart({ mode: 'year' }, end);
    assert.deepEqual(axis, Array.from({ length: 12 }, (_, i) => String(i + 1)));
    assert.equal(elapsed, Number(end.slice(5, 7)));
  }
});

test('paired statistics separates owner tabs from the period picker and keeps the single-user header compact', () => {
  for (const partner of [null, { id: 'b', username: '小满' }]) {
    for (const pending of [true, false]) {
      const html = renderToStaticMarkup(createElement(StatisticsPage, {
        expenses: bills, pending, today, rate: 4.7, owner: 'mine', period: month, partner,
        accountButton: createElement('button', null, '账号与设置'), onOwnerChange() {}, onPeriodChange() {},
      }));
      const [header, content] = html.split('</header>');
      assert.doesNotMatch(header, />支出统计</);
      assert.equal(html.match(/aria-label="统计周期"/g)?.length, 1);
      if (partner) {
        assert.match(header, /aria-label="统计对象".*我的.*小满.*双人.*账号与设置/);
        assert.doesNotMatch(header, /统计周期/);
        assert.match(content, /aria-label="统计周期".*自定义.*上一时段/);
      } else {
        assert.match(header, /aria-label="统计周期".*自定义.*账号与设置/);
        assert.doesNotMatch(header, /统计对象/);
      }
      assert.match(content, /上一时段.*选择时间段，2026年3月.*下一时段/);
      assert.equal(content.includes('全部明细'), !pending);
    }
  }
});

test('headings distinguish ongoing and completed periods and keep navigation on empty charts', () => {
  function page(period: Period, expenses = bills) {
    return renderToStaticMarkup(createElement(StatisticsPage, {
      expenses, pending: false, today, rate: 4.7, owner: 'mine', period,
      partner: null, onOwnerChange() {}, onPeriodChange() {},
    }));
  }
  const current = page(month);
  assert.match(current, /截至 3月15日/);
  assert.match(current, /较上月同期/);
  assert.match(current, /共 15 天/);
  const past = page(stepPeriod(month, today, -1), [
    ...bills, { id: 'jan', date: '2026-01-02', title: '晚餐', amount: 58 },
  ]);
  assert.match(past, /较上月<strong/);
  assert.doesNotMatch(past, /截至|同期/);
  const empty = page({ mode: 'week' }, []);
  assert.match(empty, /这段时间暂无记录/);
  assert.match(empty, /周日/);
  assert.doesNotMatch(empty, /支出 ¥/);
  assert.equal(renderChart({ mode: 'custom', start: '2026-03-11', end: today }, today).slots, 5);
});

test('only identical expense titles are combined, without guessing categories', () => {
  const { rows } = getStatistics([...bills,
    { id: 'k', date: today, title: '拿铁', amount: 11 },
  ], 'both', month, today, 4.7);
  assert.deepEqual(groupByTitle(rows).map(g => [g.name, g.cents]),
    [['猫粮', 10089], ['咖啡', 3630], ['拿铁', 1100]]);
});

test('single spending ranks show original AUD and owners inline without opening a sheet', () => {
  function ranks(owner: 'mine' | 'partner' | 'both') {
    const page = renderToStaticMarkup(createElement(StatisticsPage, {
      expenses: bills, pending: false, today, rate: 4.7, owner, period: month,
      partner: { id: 'b', username: 'partner', nickname: '小满' },
      onOwnerChange() {}, onPeriodChange() {},
    }));
    return page.split('<div class="stats-ranks">')[1].split('</section>')[0];
  }
  const both = ranks('both');
  assert.doesNotMatch(both, /<button|role="button"|lucide-chevron-right/);
  assert.match(both, /A\$5\.57.*3月1日 · 我.*¥26\.18/);
  assert.match(both, /3月1日 · 小满.*¥10\.12/);
  const mine = ranks('mine');
  assert.match(mine, /A\$5\.57/);
  assert.doesNotMatch(mine, / · 我|小满/);
  assert.doesNotMatch(ranks('partner'), / · 小满|A\$/);
});
