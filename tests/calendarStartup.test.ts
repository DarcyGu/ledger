import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import App from '../src/App.tsx';
import { formatDateKey } from '../src/utils/date.ts';

test('first render has the real month and today, with no unverified balances or writes', () => {
  const html = renderToStaticMarkup(createElement(App));
  assert.match(html, /aria-label="月度记账视图" aria-busy="true"/);
  assert.match(html, /aria-label="上个月"/);
  assert.match(html, /aria-label="下个月"/);
  assert.ok(html.includes(`aria-pressed="true" aria-label="${formatDateKey(new Date())}"`));
  assert.equal(html.match(/>—</g)?.length, 2);
  assert.doesNotMatch(html, /正在同步账本|暂无记录|¥\d|，0\.00 元|同步中/);
  const addButton = html.match(/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*?记一笔/);
  assert.match(addButton?.[0] ?? '', /disabled=""/);
  const noSpendButton = html.match(/<button\b[^>]*aria-label="无消费"[^>]*>/)?.[0] ?? '';
  assert.match(noSpendButton, /role="switch"/);
  assert.match(noSpendButton, / disabled=""/);
});
