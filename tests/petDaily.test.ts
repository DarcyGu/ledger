import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catComment, prompt, summarize, voice } from '../cloud-functions/_lib/petComment.ts';
import { onRequestPost } from '../cloud-functions/api/cron/pet-daily.ts';
import { onRequestPost as preview } from '../cloud-functions/api/chat/daily-preview.ts';
import { canPreviewDaily } from '../edge-functions/_lib/digestPreview.ts';
import { petSenderId, shiftUtcDateKey } from '../edge-functions/_lib/petConfig.ts';
import { listUpstashChatMessages } from '../edge-functions/_lib/upstashLedger.ts';
import { ChatModal } from '../src/components/ChatModal.tsx';

const date = '2026-12-31';
const pair = petSenderId('b', 'a');
const names: [string, string] = ['阿青', '小满'];
const beer = { date, title: '面包，，咖啡 甜品 车票', currency: 'AUD' as const, amount: 8 };
const spent = summarize(date, [beer], 30, 4.8);
const none = summarize(date, [{ date, title: '无消费', amount: 0 }], 50, 4.8);
const missing = summarize(date, [], 20, 4.8);

test('cents and budget are calculated on all entries, only six largest details leave the ledger', () => {
  const summary = summarize(date, [
    beer, { ...beer, date: '2026-12-30', title: '其他日期', amount: 888 },
    ...[1, 2, 3, 4, 5, 6, 7].map(amount => ({ date, amount, title: '物品' + amount })),
    { date, amount: 0, title: '无消费' },
  ], 80, 4.8);
  assert.equal(summary.totalSpentCny, 66.4);
  assert.equal(summary.diff, 13.6);
  assert.equal(summary.itemsSummary.split(' ； ').length, 6);
  assert.ok(summary.itemsSummary.startsWith('「面包、咖啡、甜品、车票」A$8(≈¥38.4) ； 「物品7」¥7'));
  assert.doesNotMatch(summary.itemsSummary, /其他日期|物品1|物品2|无消费/);
  assert.equal(spent.diff, -8.4);
  assert.equal(summarize(date, [beer], null, 4.8).diff, null);
  assert.equal(summarize(date, [{ date, amount: 80, title: '购物' }], 80, 4.8).diff, 0);
});

test('missing records never earn fictitious savings, explicit zero-spend days count', () => {
  assert.equal(missing.hasRecord, false);
  assert.equal(missing.diff, null);
  assert.equal(none.hasRecord, true);
  assert.equal(none.noSpend, true);
  assert.equal(none.diff, 50);
  const text = prompt(date, pair, [missing, none]).contents[0].parts[0].text;
  assert.match(text, /未记账，不评价预算/);
  assert.match(text, /无消费（¥0）/);
  assert.doesNotMatch(text, /剩余 ¥20/);
});

test('only the angle rotates, including across a year boundary', () => {
  assert.equal(pair, petSenderId('a', 'b'));
  const days = Array.from({ length: 16 }, (_, i) => voice(shiftUtcDateKey(date, i), pair));
  assert.equal(new Set(days.map(d => d.angle)).size, 8);
  assert.deepEqual(days[0], days[8]);
  for (const { style } of days) {
    assert.match(style.guide, /简短抓重点/);
    assert.deepEqual([style.min, style.max], [25, 45]);
  }
});

test('too long or rambling responses produce a short two-person fallback', async t => {
  const replies = [
    '阿甲阿乙本喵' + '喵'.repeat(42),
    '阿甲的咖啡超了预算。阿乙昨天没花钱。本喵蹭蹭你的好运！',
    '阿甲阿乙，本喵来啦。',
    '本喵觉得阿甲超预算啦，阿乙昨天没花钱，爪子借朕踩踩。',
  ];
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: replies.shift() }] } }],
  }));
  while (replies.length) {
    const { text } = await catComment('mock', date, pair, names, [spent, none]);
    assert.match(text, /阿青.*超预算.*小满没花钱/);
    assert.ok(Array.from(text).length >= 25 && Array.from(text).length <= 45);
  }
});

test('Gemini gets pseudonyms only, aliases are restored after cleaning the single reply', async t => {
  let request: any;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    request = JSON.parse(String(init.body));
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [
      { text: '「阿甲的咖啡把预算挤爆了，\n阿乙没花钱，本喵蹭蹭你的好运！」' },
    ] } }] });
  });
  const result = await catComment('test', date, pair, names, [spent, none]);
  assert.doesNotMatch(JSON.stringify(request), /阿青|小满|pet:a:b/);
  assert.equal(request.generationConfig.maxOutputTokens, 160);
  assert.equal(request.generationConfig.thinkingConfig.thinkingLevel, 'minimal');
  assert.equal(result.source, 'gemini');
  assert.equal(result.text, '阿青的咖啡把预算挤爆了， 小满没花钱，本喵蹭蹭你的好运！');
});

test('timeouts and ungrounded comments fall back to verified facts', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (!calls++) throw new Error('timeout');
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '昨晚阿甲和阿乙完美过关！' }] } }] });
  });
  for (let i = 0; i < 2; i++) {
    const { text: comment } = await catComment('mock', date, pair, names, [missing, spent]);
    assert.match(comment, /阿青还没记账/);
    assert.match(comment, /小满.*超预算/);
    assert.doesNotMatch(comment, /昨晚|完美过关/);
  }
});

test('rate limits and local timeouts are distinct, without retries or logging private details', async t => {
  const warnings: unknown[][] = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => warnings.push(args));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    if (++calls === 1) return new Response('private details', { status: 429 });
    return new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(new Error('timeout')));
    });
  });
  const over = summarize(date, [{date, title: '火锅', amount: 136}], 120, 1);
  const under = summarize(date, [{date, title: '煲仔饭', amount: 60}], 80, 1);
  const run = () => catComment('mock', date, pair, names, [over, under]);
  const first = await run();
  assert.match(first.text, /阿青超预算16块，小满预算还剩20块/);
  const second = run();
  t.mock.timers.tick(30000);
  assert.deepEqual(await second, first);
  assert.equal(calls, 2);
  assert.deepEqual(warnings.map(row => row[1]), ['http_429', 'timeout']);
  assert.doesNotMatch(JSON.stringify(warnings), /private details|阿青|小满|火锅|煲仔饭/);
});

test('Shanghai midnight and recovery target the previous ledger date; outside callers cannot choose it', async t => {
  const { schedules } = JSON.parse(readFileSync(new URL('../edgeone.json', import.meta.url), 'utf8'));
  assert.deepEqual(schedules.map((s: any) => [s.cron, s.timezone]), [['0 0 * * *', 'Asia/Shanghai'], ['5 0 * * *', 'Asia/Shanghai']]);
  const ctx = {
    env: { PET_DAILY_CRON_ENABLED: '1', UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'mock' },
    request: new Request('https://example.invalid/api/cron/pet-daily?date=2000-01-01', { method: 'POST' }),
  };
  const calls: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return Response.json({ result: null });
  });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T15:59:59Z') });
  assert.equal((await onRequestPost(ctx)).status, 404);
  assert.equal(calls.length, 0);
  t.mock.timers.tick(1000);
  assert.equal((await onRequestPost({ ...ctx, env: { ...ctx.env, PET_DAILY_CRON_ENABLED: '0' } })).status, 404);
  assert.equal((await onRequestPost({ ...ctx, request: new Request(
    'https://ledger-45ghsawf.edgeone.dev/api/cron/pet-daily', { method: 'POST' },
  ) })).status, 404);
  assert.equal((await onRequestPost(ctx)).status, 204);
  t.mock.timers.tick(300000);
  assert.equal((await onRequestPost(ctx)).status, 204);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ['SET', 'ledger:digest:run:2026-12-31', 'busy', 'NX', 'EX', 150]);
  assert.deepEqual(calls[1], calls[0]);
});

test('the cat has a separate name and portrait for both readers, unrelated senders are ignored', async t => {
  const stored = { id: 'pet:a:b:daily:' + date, senderId: pair, senderName: '麻薯', text: '本喵来啦', createdAt: new Date().toISOString() };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/pipeline')) return Response.json([
      { result: [JSON.stringify(stored), JSON.stringify({ ...stored, senderId: 'pet:c:d' })] }, { result: '0' },
    ]);
    const id = JSON.parse(String(init.body))[1].split(':').at(-1);
    return Response.json({ result: JSON.stringify({ id, partnerId: id === 'a' ? 'b' : 'a', username: '对方', avatar: 'other.png' }) });
  });
  for (const id of ['a', 'b']) {
    const user = { id, username: '我', partnerId: id === 'a' ? 'b' : 'a', normalizedUsername: '', createdAt: '', passwordHash: '' };
    const { messages, partner } = await listUpstashChatMessages({ url: 'https://test.invalid', token: 'mock' }, user);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].isMine, false);
    assert.equal(messages[0].senderAvatar, null);
    const html = renderToStaticMarkup(createElement(ChatModal, {
      isOpen: true, onClose() {}, messages, isLoading: false, myAvatar: null, partner: partner!, onSendMessage: async () => {},
    }));
    assert.match(html, /麻薯/);
    assert.match(html, /href="\/assets\/siamese\/seal-point\.png"/);
    assert.doesNotMatch(html, /\/assets\/pet\/acc_/);
    assert.match(html, /本喵来啦/);
    assert.doesNotMatch(html, /预览日报/);
  }
});

test('manual preview is restricted to the test site, test login and paired test partner', async t => {
  const origin = 'https://ledger-45ghsawf.edgeone.dev';
  const env = { UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'mock', PET_GEMINI_API_KEY: 'mock' };
  const makeRequest = (host = origin, caller = origin) => new Request(host + '/api/chat/daily-preview?date=2000-01-01', {
    method: 'POST', headers: { origin: caller, 'x-requested-with': 'fetch', cookie: 'daxi_session=b.' + 'z'.repeat(43) },
    body: JSON.stringify({ userId: 'other', partnerId: 'other', date: '2000-01-01' }),
  });
  const request = makeRequest();
  const run = (req = request) => preview({ request: req, env });
  assert.equal(canPreviewDaily(request, 'test', 'test1'), true);
  assert.equal(canPreviewDaily(request, 'test1', 'test'), false);
  assert.equal(canPreviewDaily(request, 'test', 'other'), false);
  assert.equal(canPreviewDaily(makeRequest('https://other.invalid'), 'test', 'test1'), false);
  let username = 'other', partnerName = 'other', permitted = true;
  let models = 0;
  const calls: string[][] = [];
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T18:00:00Z') });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const data = JSON.parse(String(init.body));
    if (url.endsWith('/pipeline')) {
      return Response.json([{ result: JSON.stringify({ userId: 'b' }) },
        { result: JSON.stringify({ id: 'b', username, partnerId: 'a' }) }]);
    }
    if (url === env.UPSTASH_REDIS_REST_URL) {
      calls.push(data);
      if (data[0] === 'SET') return Response.json({ result: permitted ? 'OK' : null });
      return Response.json({ result: [JSON.stringify({ name: '小瑶' }), partnerName, username,
        [], [JSON.stringify({ date, amount: 12, title: '面包' })]] });
    }
    if (!url.startsWith('https://generativelanguage.googleapis.com/')) throw Error('unexpected external call');
    models++;
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [
      { text: '阿甲还没记账，阿乙买了面包。本喵只闻到香味就馋了！' },
    ] } }] });
  });
  assert.equal((await run(makeRequest('https://other.invalid'))).status, 403);
  assert.equal((await run(makeRequest(origin, 'https://other.invalid'))).status, 403);
  const anonymous = makeRequest();
  anonymous.headers.delete('cookie');
  assert.equal((await run(anonymous)).status, 401);
  assert.equal((await run()).status, 403);
  assert.equal(calls.length, 0);
  username = 'test';
  assert.equal((await run()).status, 409);
  assert.equal(models, 0);
  partnerName = 'test1';
  const response = await run();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.equal(body.day, date);
  assert.equal(body.source, 'gemini');
  assert.equal(body.message.senderName, '小瑶');
  assert.match(body.message.text, /test1还没记账，test买了面包/);
  assert.equal(body.message.isMine, false);
  assert.equal(body.message.id, 'preview:pet:a:b:daily:' + date);
  permitted = false;
  assert.equal((await run()).status, 429);
  assert.equal(models, 1);
  for (const call of calls) {
    if (call[0] === 'SET') {
      assert.deepEqual(call, ['SET', 'ledger:preview:daily:b', '1', 'NX', 'EX', 10]);
    } else {
      assert.equal(call[0], 'EVAL');
      assert.deepEqual(call.slice(2), [5, 'ledger:pet:a:b', 'ledger:user:id:a', 'ledger:user:id:b',
        'ledger:expenses:a', 'ledger:expenses:b', 'a', 'b', date]);
      assert.doesNotMatch(call[1], /RPUSH|LTRIM|\bSET\b|SCAN|ledger:digest/);
    }
  }
});
