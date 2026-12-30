import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatisticsChart } from '../src/components/StatisticsChart.tsx';
import { StatisticsPage } from '../src/components/StatisticsPage.tsx';
import type { Expense } from '../src/types/expense.ts';
import {
  comparisonRange, coverageDates, daysInRange, getStatistics, groupByTitle, makeTrend, periodRange, stepPeriod, type Period,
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
    const { unit, buckets } = makeTrend(stats.range, stats.rows, period.mode);
    assert.equal(unit, label);
    assert.equal(buckets.at(-1)?.end, today);
    assert.equal(buckets[0].start, stats.range.start);
    assert.equal(buckets.at(-1)?.cumulative, stats.total);
    assert.equal(buckets.reduce((n, b) => n + daysInRange(b), 0), stats.days);
    assert.ok(buckets.some(b => b.cents === 0));
  }
});

test('year charts label all twelve months but only elapsed months have data and open details', () => {
  for (const end of ['2026-01-01', today, '2026-12-31']) {
    const { range, rows } = getStatistics(bills, 'both', { mode: 'year' }, end, 4.7);
    const html = renderToStaticMarkup(createElement(StatisticsChart, {
      range, rows, mode: 'year', onSelect() {},
    }));
    const axis = [...html.matchAll(/<small>([^<]+)<\/small>/g)].map(match => match[1]);
    assert.deepEqual(axis, Array.from({ length: 12 }, (_, i) => String(i + 1)));
    const elapsed = Number(end.slice(5, 7));
    assert.equal(html.match(/class="stats-bar"/g)?.length, elapsed);
    assert.equal(html.match(/支出 ¥/g)?.length, elapsed);
  }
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
