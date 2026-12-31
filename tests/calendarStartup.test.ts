import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import App from '../src/App.tsx';
import { AppNavigation } from '../src/components/AppNavigation.tsx';
import { formatDateKey } from '../src/utils/date.ts';

test('first render has the real month and today, with no unverified balances or writes', () => {
  const html = renderToStaticMarkup(createElement(App));
  assert.match(html, /aria-label="月度记账视图" aria-busy="true"/);
  assert.match(html, /class="ledger-month"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/);
  assert.ok(html.includes((new Date().getMonth() + 1) + '月支出'));
  assert.match(html, /<h1[^>]*>\d{1,2}月<\/h1>.*aria-label="上个月".*aria-label="下个月"/);
  assert.match(html, /<header class="ledger-heading">.*账号与设置.*<\/header>/);
  assert.doesNotMatch(html, /账单归属|打开双人聊天|暹罗猫小窝/);
  assert.ok(html.includes(`aria-pressed="true" aria-label="${formatDateKey(new Date())}"`));
  assert.equal(html.match(/>—</g)?.length, 2);
  assert.doesNotMatch(html, /正在同步账本|暂无记录|¥\d|，0\.00 元|同步中/);
  const addButton = html.match(/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*?记一笔/);
  assert.match(addButton?.[0] ?? '', /disabled=""/);
  const noSpendButton = html.match(/<button\b[^>]*aria-label="无消费"[^>]*>/)?.[0] ?? '';
  assert.match(noSpendButton, /role="switch"/);
  assert.match(noSpendButton, / disabled=""/);
});

test('navigation keeps the same three ledger tabs and includes both paired destinations on statistics', () => {
  for (const paired of [false, true]) {
    const html = renderToStaticMarkup(createElement(AppNavigation, {
      activePage: 'statistics', ledgerPending: false, paired, hasPetReward: true, unreadChatCount: 101, onSelectPage() {},
    }));
    assert.equal(html.match(/<button /g)?.length, paired ? 5 : 3);
    assert.match(html, /aria-label="日历".*aria-label="列表".*aria-current="page" aria-label="统计"/);
    if (paired) {
      assert.match(html, /暹罗猫小窝，有奖励可领取.*打开双人聊天，有 101 条未读消息.*99\+.*<\/nav>/);
    } else {
      assert.doesNotMatch(html, /聊天|小窝|ledger-unread|ledger-reward-dot/);
    }
  }
});

test('a pending ledger disables statistics and cleared badges leave the buttons in place', () => {
  const html = renderToStaticMarkup(createElement(AppNavigation, {
    activePage: 'calendar', ledgerPending: true, paired: true, hasPetReward: false, unreadChatCount: 0, onSelectPage() {},
  }));
  assert.match(html, /aria-label="统计" disabled=""/);
  assert.match(html, /aria-label="暹罗猫小窝".*aria-label="打开双人聊天"/);
  assert.doesNotMatch(html, /ledger-reward-dot|ledger-unread/);
});
