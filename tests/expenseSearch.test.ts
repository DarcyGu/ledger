import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MonthCalendar } from '../src/components/MonthCalendar.tsx';
import { DayDetailPanel } from '../src/components/DayDetailPanel.tsx';
import type { Expense } from '../src/types/expense.ts';
import { searchExpenses, type ListSearch } from '../src/utils/expenseSearch.ts';

const rows: Expense[] = [
  { id: 'a', date: '2026-12-12', title: 'Coffee 咖啡', amount: 4.5, currency: 'AUD' },
  { id: 'b', date: '2026-12-12', title: '奶茶', amount: 4.5 },
  { id: 'c', date: '2026-12-09', title: '无消费', amount: 0 },
  { id: 'd', date: '2025-04-18', title: '咖啡豆', amount: 45 },
];
const ids = (query: string) => searchExpenses(rows, query, 4.7).map(row => row.id);

test('search normalizes case and full-width characters and requires every term', () => {
  assert.equal(searchExpenses(rows, '  ', 4.7), rows);
  assert.deepEqual(ids('  ｃＯｆＦＥｅ  咖啡 '), ['a']);
  assert.deepEqual(ids('咖啡 45'), ['d']);
  assert.deepEqual(ids('奶茶 咖啡'), []);
  assert.deepEqual(ids('无消费'), ['c']);
  assert.deepEqual(ids('0'), []);
});

test('amount matches original or displayed CNY to the cent, respecting currency prefixes', () => {
  assert.deepEqual(ids('４.５０'), ['a', 'b']);
  assert.deepEqual(ids('4'), []);
  assert.deepEqual(ids('A$4.5'), ['a']);
  assert.deepEqual(ids('￥4.50'), ['b']);
  assert.deepEqual(ids('¥21.15'), ['a']);
  assert.deepEqual(ids('A$21.15'), []);
});

function render(search: ListSearch | null, ledgerPending = false, displayMode: 'calendar' | 'list' = 'list') {
  const all = search?.allMonths && search.query.trim();
  return renderToStaticMarkup(createElement(MonthCalendar, {
    year: 2026, monthIndex: 11, direction: 0, todayKey: '2026-12-12', selectedDateKey: null,
    expenses: all ? rows : rows.slice(0, 3), audToCnyRate: 4.7, ledgerPending, displayMode,
    search, onSearchChange() {}, onChangeMonth() {}, onSelectDate() {}, onOpenDay() {},
  }));
}

test('list keeps month controls beside search except when searching all months', () => {
  assert.match(render(null), /aria-label="上个月".*<h1.*12月.*<\/h1>.*aria-label="下个月".*aria-label="搜索账单".*月支出.*¥25\.65/);
  assert.doesNotMatch(render(null), /<h1[^>]*>.*?2026年12月.*?<\/h1>/);
  assert.match(render({ query: '咖啡', allMonths: false }), /搜索范围.*aria-label="上个月".*aria-label="下个月".*选择月份/);
  assert.doesNotMatch(render({ query: '咖啡', allMonths: true }), /aria-label="(上|下)个月"|选择月份|ledger-month/);
});

test('both ledger views keep the owner, streak and settings separate from the month and its total', () => {
  for (const displayMode of ['calendar', 'list'] as const) {
    const html = renderToStaticMarkup(createElement(MonthCalendar, {
      year: 2025, monthIndex: 3, direction: 0, todayKey: '2026-12-12', selectedDateKey: null,
      expenses: rows.slice(3), audToCnyRate: 4.7, ledgerPending: false, displayMode,
      partnerName: '小满今天也要早点睡', ownerFilter: 'partner', onChangeOwnerFilter() {},
      partnerStreak: { status: 'active', days: 128 }, accountButton: createElement('button', null, '账号与设置'),
      search: null, onSearchChange() {}, onChangeMonth() {}, onSelectDate() {}, onOpenDay() {},
    }));
    const [header, content] = html.split('</header>');
    assert.match(header, /账单归属.*我的.*aria-label="小满今天也要早点睡" aria-pressed="true".*搭档.*双人连续记录 128 天.*账号与设置/);
    assert.doesNotMatch(header, /ledger-month|¥45/);
    assert.match(content, /上个月.*<h1.*2025年4月.*<\/h1>.*下个月.*月支出.*¥45\.00/);
  }
});

test('search is list-only and totals include only matched rows, including across years', () => {
  assert.doesNotMatch(render(null, false, 'calendar'), /搜索账单/);
  assert.match(render(null), /搜索账单/);
  const month = render({ query: '咖啡', allMonths: false });
  assert.match(month, /1 条结果/);
  assert.match(month, /A\$4.5/);
  assert.doesNotMatch(month, /奶茶|咖啡豆|¥25.65/);
  const all = render({ query: '咖啡', allMonths: true });
  assert.match(all, /2 条结果/);
  assert.match(all, /¥66.15/);
  assert.match(all, /2025年4月18日/);
  assert.doesNotMatch(all, /ledger-month|选择月份/);
  assert.match(render({ query: '书', allMonths: true }), /未找到相关账单/);
  const pending = render({ query: '咖啡', allMonths: true }, true);
  assert.match(pending, /搜索中/);
  assert.doesNotMatch(pending, /条结果|¥66.15|未找到相关账单/);
});

test('both dates and entries open details, including no-spend dates', () => {
  const detailCount = (html: string) => html.match(/aria-haspopup="dialog"(?! aria-expanded)/g)?.length;
  assert.equal(detailCount(render(null)), 4);
  const matches = render({ query: '咖啡', allMonths: false });
  assert.equal(detailCount(matches), 2);
  assert.match(matches, /¥21.15/);
});

function dayDetail(partner: boolean, sheet: boolean, dateKey = '2026-12-12') {
  return renderToStaticMarkup(createElement(DayDetailPanel, {
    ledgerPending: false, sync: new Map(), dateKey, todayKey: '2026-12-29',
    expenses: rows.map(row => ({ ...row, isMine: !partner })),
    ownerFilter: partner ? 'partner' : 'mine', audMode: true, audToCnyRate: 4.7,
    myUserId: 'a', partnerId: 'b', partnerName: '小满',
    sheet: sheet ? { highlightId: 'a', onClose() {} } : undefined,
    onAddRow() {}, onUpdateRow() {}, onDeleteRow() {}, onSetNoSpendDay() {},
    onClearNoSpendDay() {}, async onShareToChat() {},
  }));
}

test('a day sheet includes the complete day and highlights just the selected expense', () => {
  const sheet = dayDetail(false, true);
  assert.match(sheet, /<dialog[^>]*aria-label="12月12日 消费详情"/);
  assert.equal(sheet.match(/data-day-highlight=/g)?.length, 1);
  assert.match(sheet, /编辑 Coffee 咖啡，A\$4.50/);
  assert.match(sheet, /编辑 奶茶，¥4.50/);
  assert.match(sheet, /¥25.65/);
  assert.doesNotMatch(sheet, /咖啡豆/);
  assert.match(sheet, /记一笔/);
  assert.doesNotMatch(dayDetail(false, false), /<dialog|data-day-highlight|关闭账单详情/);
});

test('calendar and list show the no-spend switch only on empty days, including undo', () => {
  for (const sheet of [false, true]) {
    assert.doesNotMatch(dayDetail(false, sheet), /role="switch"/);
    assert.match(dayDetail(false, sheet, '2026-12-10'), /role="switch"[^>]*aria-checked="false"/);
    const marked = dayDetail(false, sheet, '2026-12-09');
    assert.match(marked, /role="switch"[^>]*aria-checked="true"/);
    assert.doesNotMatch(marked, /合计/);
    assert.doesNotMatch(dayDetail(true, sheet, '2026-12-09'), /role="switch"/);
  }
});

test('partner day details allow forwarding but no changes', () => {
  const sheet = dayDetail(true, true);
  assert.match(sheet, /转发 奶茶 到聊天/);
  assert.match(sheet, /转发当日总额到聊天/);
  assert.doesNotMatch(sheet, /编辑|删除|记一笔|role="switch"/);
});
