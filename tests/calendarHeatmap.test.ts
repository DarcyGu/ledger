import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MonthCalendar } from '../src/components/MonthCalendar.tsx';
import type { Expense } from '../src/types/expense.ts';

const date = (day: number) => `2026-12-${String(day).padStart(2, '0')}`;

function renderDays(amounts: number[], extra: Expense[] = [], dayCount = amounts.length) {
  const expenses = amounts.map((amount, i) => ({
    id: String(i), date: date(i + 1), title: amount ? '消费' : '无消费', amount,
  }));
  const html = renderToStaticMarkup(createElement(MonthCalendar, {
    year: 2026, monthIndex: 11, direction: 0, displayMode: 'calendar', search: null,
    todayKey: date(20), selectedDateKey: date(2), ledgerPending: false, audToCnyRate: 4.7,
    expenses: [...expenses, ...extra], onSearchChange() {}, onChangeMonth() {}, onSelectDate() {}, onOpenDay() {},
  }));
  return Array.from({ length: dayCount }, (_, index) => {
    const tile = html.match(new RegExp(`aria-label="${date(index + 1)}，[^"]*"[^>]*><span class="([^"]+)"`));
    assert.ok(tile, `Missing calendar day ${index + 1}`);
    return tile[1];
  });
}

function colors(amounts: number[]) {
  return renderDays(amounts).map(tile => tile.match(/bg-emerald-([0-9/]+)/)?.[1]);
}

test('date numbers keep one ink color across heat levels, empty days, today and future days', () => {
  const tiles = renderDays([10, 20, 30, 40, 0], [], 21);
  for (const tile of tiles) {
    assert.deepEqual(tile.split(' ').filter(name => /^text-[a-z]/.test(name)), ['text-slate-900']);
  }
  assert.match(tiles[1], /ring-2 ring-emerald-600/);
  assert.equal(tiles[4], tiles[5], 'no-spend and empty days use the same neutral tile');
  assert.match(tiles[19], /ring-1\.5 ring-emerald-500/);
  assert.match(tiles[20], /bg-transparent/);
});

test('one to three spending days fill the darkest shades first, with ties sharing a shade', () => {
  assert.deepEqual(colors([1]), ['500']);
  assert.deepEqual(colors([1, 5000]), ['400/80', '500']);
  assert.deepEqual(colors([2, 1, 3]), ['400/80', '200', '500']);
  assert.deepEqual(colors([2, 2, 1]), ['500', '500', '400/80']);
});

test('daily spending quartiles preserve contrast even with a large rent payment', () => {
  const daily = [30, 50, 60, 80, 100, 120, 150];
  const expected = ['100', '100', '200', '200', '400/80', '400/80', '500', '500'];
  assert.deepEqual(colors([...daily, 180]), expected);
  assert.deepEqual(colors([...daily, 5000]), expected);
  assert.deepEqual(colors([30, 50, 50, 100, 5000]), ['100', '200', '200', '400/80', '500']);
});

test('the grid ranks daily CNY totals and ignores no-spend, future and other-month dates', () => {
  // The selected date keeps its pale selection highlight even with no spending.
  assert.deepEqual(colors([0, 0, 0]), [undefined, '50', undefined]);
  const tiles = renderDays([0.1, 0.3, 1, 0, 0.3], [
    { id: 'cny', date: date(1), title: '零食', amount: 0.2 },
    { id: 'aud', date: date(2), title: '咖啡', amount: 1, currency: 'AUD' },
    { id: 'other', date: '2026-11-30', title: '房租', amount: 5000 },
    { id: 'future', date: date(21), title: '机票', amount: 3000 },
  ]);
  assert.match(tiles[0], /bg-emerald-200/);
  assert.match(tiles[1], /bg-emerald-500.*ring-2 ring-emerald-600/);
  assert.match(tiles[2], /bg-emerald-400\/80/);
  assert.match(tiles[3], /bg-slate-100\/70/);
  assert.match(tiles[4], /bg-emerald-200/);
});
