import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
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
  return renderDays(amounts).map(tile => tile.match(/bg-heat-([1-4])/)?.[1]);
}

test('only future dates use disabled ink across the calendar', () => {
  const tiles = renderDays([10, 20, 30, 40, 0], [], 31);
  for (const [index, tile] of tiles.entries()) {
    const expected = index < 20 ? 'text-ink' : 'text-disabled';
    assert.deepEqual(tile.split(' ').filter(name => /^text-[a-z]/.test(name)), [expected]);
  }
  assert.match(tiles[1], /ring-2 ring-accent ring-offset-1 ring-offset-surface/);
  assert.equal(tiles[4], tiles[5], 'no-spend and empty days use the same neutral tile');
  assert.match(tiles[19], /ring-\[1\.5px\] ring-accent/);
  assert.match(tiles[20], /bg-transparent/);
});

test('one to three spending days use the highest heat levels first, with ties sharing a shade', () => {
  assert.deepEqual(colors([1]), ['4']);
  assert.deepEqual(colors([1, 5000]), ['3', '4']);
  assert.deepEqual(colors([2, 1, 3]), ['3', '2', '4']);
  assert.deepEqual(colors([2, 2, 1]), ['4', '4', '3']);
});

test('daily spending quartiles preserve contrast even with a large rent payment', () => {
  const daily = [30, 50, 60, 80, 100, 120, 150];
  const expected = ['1', '1', '2', '2', '3', '3', '4', '4'];
  assert.deepEqual(colors([...daily, 180]), expected);
  assert.deepEqual(colors([...daily, 5000]), expected);
  assert.deepEqual(colors([30, 50, 50, 100, 5000]), ['1', '2', '2', '3', '4']);
});

test('the grid ranks daily CNY totals and ignores no-spend, future and other-month dates', () => {
  assert.deepEqual(colors([0, 0, 0]), [undefined, undefined, undefined]);
  assert.match(renderDays([0, 0, 0])[1], /bg-accent\/15 ring-2 ring-accent/);
  const tiles = renderDays([0.1, 0.3, 1, 0, 0.3], [
    { id: 'cny', date: date(1), title: '零食', amount: 0.2 },
    { id: 'aud', date: date(2), title: '咖啡', amount: 1, currency: 'AUD' },
    { id: 'other', date: '2026-11-30', title: '房租', amount: 5000 },
    { id: 'future', date: date(21), title: '机票', amount: 3000 },
  ]);
  assert.match(tiles[0], /bg-heat-2/);
  assert.match(tiles[1], /bg-heat-4.*ring-2 ring-accent ring-offset-1 ring-offset-surface/);
  assert.match(tiles[2], /bg-heat-3/);
  assert.match(tiles[3], /bg-raised/);
  assert.match(tiles[4], /bg-heat-2/);
});

test('dark heat levels get brighter with spending and keep small date numbers legible', () => {
  const theme = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8');
  function luminance(token: string) {
    const hex = theme.match(new RegExp('--color-' + token + ':\\s*#([a-f0-9]{6});', 'i'))?.[1];
    assert.ok(hex, token);
    const [r, g, b] = hex.match(/../g)!.map(pair => {
      const c = parseInt(pair, 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const ink = luminance('ink');
  let previous = luminance('surface');
  for (const level of [1, 2, 3, 4]) {
    const tile = luminance('heat-' + level);
    assert.ok(tile > previous, 'heat level ' + level);
    assert.ok((ink + 0.05) / (tile + 0.05) >= 4.5, 'date contrast at level ' + level);
    previous = tile;
  }
});
