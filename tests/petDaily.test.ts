import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catComment, DAILY_FALLBACK_MODEL, DAILY_PRIMARY_MODEL, DAILY_TERTIARY_MODEL, prompt, summarize, voice } from '../edge-functions/_lib/petComment.ts';
import { onRequestPost } from '../cloud-functions/api/cron/pet-daily.ts';
import { onRequestPost as preview } from '../edge-functions/api/chat/daily-preview.ts';
import { onRequestPost as internalDailyPreview } from '../cloud-functions/api/internal/pet-daily-preview.ts';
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
    assert.deepEqual([style.min, style.max], [18, 70]);
  }
});

test('invalid replies trigger automatic retries and succeed without requiring 本喵 or a 45-char cap', async t => {
  const replies = [
    '阿甲买了咖啡超了，阿乙没花钱，他俩谁来给我喂冻干？',
    '阿甲阿乙，喵。',
    '阿甲今天买了咖啡超预算了，阿乙没花钱。',
    '阿甲咖啡稍微花超了一点点，阿乙倒是很省一分没花，今晚谁多给我加半勺冻干呀？',
  ];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: replies.shift() }] } }],
    });
  });
  const result = await catComment('test-key', date, pair, names, [spent, none], {
    maxAttempts: 4,
    retryDelayMs: 0,
  });
  assert.equal(calls, 4);
  assert.equal(result.source, 'gemini');
  assert.ok(Array.from(result.text).length > 35 && Array.from(result.text).length <= 70);
  assert.doesNotMatch(result.text, /本喵/);
  assert.match(result.text, /^阿青.*小满/);
});

test('Gemini gets pseudonyms only, aliases are restored after cleaning the single reply', async t => {
  let request: any;
  let hitUrl = '';
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    hitUrl = url;
    request = JSON.parse(String(init.body));
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [
      { text: '「阿甲的咖啡把预算挤爆了，\n阿乙没花钱，蹭蹭你的好运！」' },
    ] } }] });
  });
  const result = await catComment('test', date, pair, names, [spent, none], { retryDelayMs: 0 });
  assert.match(hitUrl, new RegExp(`/models/${DAILY_PRIMARY_MODEL}:generateContent$`));
  assert.doesNotMatch(JSON.stringify(request), /阿青|小满|pet:a:b/);
  assert.equal(request.generationConfig.maxOutputTokens, 2048);
  assert.equal(request.generationConfig.thinkingConfig.thinkingLevel, 'low');
  assert.equal(request.generationConfig.temperature, undefined);
  assert.equal(result.source, 'gemini');
  assert.equal(result.text, '阿青的咖啡把预算挤爆了， 小满没花钱，蹭蹭你的好运！');
});

test('catComment uses hydrogen low first and falls back to flash lite low on quota or timeout', async t => {
  const hits: Array<{ url: string; body: any }> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    hits.push({ url, body: JSON.parse(String(init.body)) });
    if (hits.length === 1) {
      return Response.json({
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message: 'You exceeded your current quota, please check your plan and billing details.',
        },
      }, { status: 429 });
    }
    return Response.json({
      candidates: [{
        finishReason: 'STOP',
        content: { parts: [{ text: '阿甲的咖啡稍微超了一点，阿乙没花钱真稳，今晚谁先给我加餐呀？' }] },
      }],
    });
  });

  const result = await catComment('test-key', date, pair, names, [spent, none], { maxAttempts: 1, retryDelayMs: 5000 });
  assert.equal(hits.length, 2);
  assert.match(hits[0].url, new RegExp(`/models/${DAILY_PRIMARY_MODEL}:generateContent$`));
  assert.match(hits[1].url, new RegExp(`/models/${DAILY_FALLBACK_MODEL}:generateContent$`));
  assert.equal(hits[0].body.generationConfig.thinkingConfig.thinkingLevel, 'low');
  assert.equal(hits[1].body.generationConfig.thinkingConfig.thinkingLevel, 'low');
  assert.equal(hits[0].body.generationConfig.temperature, undefined);
  assert.equal(hits[1].body.generationConfig.temperature, undefined);
  assert.equal(result.source, 'gemini');
  assert.match(result.text, /^阿青.*小满/);

  // Primary timeout should immediately fall back to flash-lite low without wasting retry attempts on hydrogen.
  const timeoutHits: Array<{ url: string; body: any }> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    timeoutHits.push({ url, body: JSON.parse(String(init.body)) });
    if (timeoutHits.length === 1) {
      return new Promise<Response>((_, reject) => {
        init.signal!.addEventListener('abort', () => reject(new Error('timeout')));
      });
    }
    return Response.json({
      candidates: [{
        finishReason: 'STOP',
        content: { parts: [{ text: '阿甲的咖啡稍微超了一点，阿乙没花钱真稳，今晚谁先给我加餐呀？' }] },
      }],
    });
  });
  const timeoutResult = await catComment('test-key', date, pair, names, [spent, none], {
    maxAttempts: 3,
    retryDelayMs: 5000,
    timeoutMs: 1000,
  });
  assert.equal(timeoutHits.length, 2);
  assert.match(timeoutHits[0].url, new RegExp(`/models/${DAILY_PRIMARY_MODEL}:generateContent$`));
  assert.match(timeoutHits[1].url, new RegExp(`/models/${DAILY_FALLBACK_MODEL}:generateContent$`));
  assert.equal(timeoutHits[1].body.generationConfig.thinkingConfig.thinkingLevel, 'low');
  assert.equal(timeoutResult.source, 'gemini');

  // Primary timeout -> 3.5-flash-lite 503 -> 3.1-flash-lite low succeeds on attempt 3.
  const chainHits: Array<{ url: string; body: any }> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    chainHits.push({ url, body: JSON.parse(String(init.body)) });
    if (chainHits.length === 1) {
      return new Promise<Response>((_, reject) => {
        init.signal!.addEventListener('abort', () => reject(new Error('timeout')));
      });
    }
    if (chainHits.length === 2) {
      return Response.json({
        error: { code: 503, status: 'UNAVAILABLE', message: 'The model is overloaded.' },
      }, { status: 503 });
    }
    return Response.json({
      candidates: [{
        finishReason: 'STOP',
        content: { parts: [{ text: '阿甲的咖啡稍微超了一点，阿乙没花钱真稳，今晚谁先给我加餐呀？' }] },
      }],
    });
  });
  const chainResult = await catComment('test-key', date, pair, names, [spent, none], {
    maxAttempts: 3,
    retryDelayMs: 0,
    timeoutMs: 1000,
  });
  assert.equal(chainHits.length, 3);
  assert.match(chainHits[0].url, new RegExp(`/models/${DAILY_PRIMARY_MODEL}:generateContent$`));
  assert.match(chainHits[1].url, new RegExp(`/models/${DAILY_FALLBACK_MODEL}:generateContent$`));
  assert.match(chainHits[2].url, new RegExp(`/models/${DAILY_TERTIARY_MODEL}:generateContent$`));
  assert.equal(chainHits[2].body.generationConfig.thinkingConfig.thinkingLevel, 'low');
  assert.equal(chainResult.source, 'gemini');
});

test('missing or unauthorized keys fail fast without fallback or extra retries', async t => {
  await assert.rejects(() => catComment(undefined, date, pair, names, [missing, spent]), /API Key/);
  await assert.rejects(() => catComment('MY_GEMINI_API_KEY', date, pair, names, [missing, spent]), /API Key/);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response('bad key', { status: 403 });
  });
  await assert.rejects(
    () => catComment('bad-key', date, pair, names, [spent, none], { maxAttempts: 3, retryDelayMs: 0 }),
    /http_403/,
  );
  assert.equal(calls, 1);
});

test('rate limits, timeouts and invalid outputs retry up to maxAttempts then throw without logging private details', async t => {
  const warnings: unknown[][] = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => warnings.push(args));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    calls++;
    if (calls === 1) return new Response('private details', { status: 429 });
    if (calls === 2) {
      return Response.json({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '昨晚阿甲和阿乙完美过关！' }] } }],
      });
    }
    return new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(new Error('timeout')));
    });
  });
  const over = summarize(date, [{ date, title: '火锅', amount: 136 }], 120, 1);
  const under = summarize(date, [{ date, title: '煲仔饭', amount: 60 }], 80, 1);
  const promise = catComment('mock', date, pair, names, [over, under], {
    maxAttempts: 3,
    retryDelayMs: 100,
    timeoutMs: 2000,
  });
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  await flush();
  t.mock.timers.tick(100);
  await flush();
  t.mock.timers.tick(200);
  await flush();
  t.mock.timers.tick(2000);
  await assert.rejects(promise, /timeout/);
  assert.equal(calls, 3);
  assert.deepEqual(warnings.map(row => row[2]), ['http_429', 'invalid_output', 'timeout']);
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

test('manual recovery trigger works outside midnight window only with a valid secret on production', async t => {
  const env = {
    PET_DAILY_CRON_ENABLED: '1',
    PET_DAILY_MANUAL_SECRET: 'super-secret-recovery-token',
    UPSTASH_REDIS_REST_URL: 'https://redis.invalid',
    UPSTASH_REDIS_REST_TOKEN: 'mock',
  };
  const calls: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return Response.json({ result: null });
  });
  // 00:10 Asia/Shanghai on 2027-01-01 -> targets 2026-12-31
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T16:10:00Z') });
  const prodUrl = 'https://example.invalid/api/cron/pet-daily?date=2000-01-01';
  assert.equal((await onRequestPost({ env, request: new Request(prodUrl, { method: 'POST' }) })).status, 404);
  assert.equal((await onRequestPost({
    env,
    request: new Request(prodUrl, { method: 'POST', headers: { authorization: 'Bearer wrong-token' } }),
  })).status, 404);
  assert.equal((await onRequestPost({
    env: { ...env, PET_DAILY_MANUAL_SECRET: 'MY_SECRET' },
    request: new Request(prodUrl, { method: 'POST', headers: { authorization: 'Bearer MY_SECRET' } }),
  })).status, 404);
  assert.equal((await onRequestPost({
    env,
    request: new Request('https://ledger-45ghsawf.edgeone.dev/api/cron/pet-daily', {
      method: 'POST',
      headers: { authorization: 'Bearer super-secret-recovery-token' },
    }),
  })).status, 404);
  assert.equal(calls.length, 0);

  assert.equal((await onRequestPost({
    env,
    request: new Request(prodUrl, {
      method: 'POST',
      headers: { authorization: 'Bearer super-secret-recovery-token' },
    }),
  })).status, 204);
  assert.equal((await onRequestPost({
    env,
    request: new Request(prodUrl, {
      method: 'POST',
      headers: { 'x-cron-secret': 'super-secret-recovery-token' },
    }),
  })).status, 204);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ['SET', 'ledger:digest:run:2026-12-31', 'busy', 'NX', 'EX', 150]);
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
    if (url === origin + '/api/internal/pet-daily-preview') {
      assert.equal(new Headers(init.headers).get('cookie'), null);
      return internalDailyPreview({
        request: new Request('http://internal.cloud/api/internal/pet-daily-preview', {
          method: init.method,
          headers: init.headers,
          body: init.body,
        }),
        env,
      });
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

test('preview generation failures stay on the server without returning error payloads to the frontend', async t => {
  const origin = 'https://ledger-45ghsawf.edgeone.dev';
  const env = { UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'mock', PET_GEMINI_API_KEY: 'mock' };
  const serverErrors: unknown[][] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => serverErrors.push(args));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T18:00:00Z') });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const data = JSON.parse(String(init.body));
    if (url.endsWith('/pipeline')) {
      return Response.json([{ result: JSON.stringify({ userId: 'b' }) },
        { result: JSON.stringify({ id: 'b', username: 'test', partnerId: 'a' }) }]);
    }
    if (url === env.UPSTASH_REDIS_REST_URL) {
      if (data[0] === 'SET') return Response.json({ result: 'OK' });
      return Response.json({ result: [JSON.stringify({ name: '小瑶' }), 'test1', 'test', [], []] });
    }
    if (url === origin + '/api/internal/pet-daily-preview') {
      return internalDailyPreview({
        request: new Request('http://internal.cloud/api/internal/pet-daily-preview', {
          method: init.method,
          headers: init.headers,
          body: init.body,
        }),
        env,
      });
    }
    return new Response('invalid api key', { status: 403 });
  });
  const response = await preview({
    request: new Request(origin + '/api/chat/daily-preview', {
      method: 'POST',
      headers: { origin, 'x-requested-with': 'fetch', cookie: 'daxi_session=b.' + 'z'.repeat(43) },
    }),
    env,
  });
  assert.equal(response.status, 204);
  assert.equal(await response.text(), '');
  assert.equal(serverErrors.length, 1);
  assert.match(String(serverErrors[0][0]), /Preview generation failed/);
});

test('internal pet-daily-preview Cloud Function rejects wrong method, invalid payload, and missing/bad HMAC even on internal host', async () => {
  const env = {
    UPSTASH_REDIS_REST_URL: 'https://redis.invalid',
    UPSTASH_REDIS_REST_TOKEN: 'mock-secret',
  };
  const validJob = { a: 'a', b: 'b', day: '2026-12-31', expectedNames: ['test', 'test1'] };

  const getRes = await internalDailyPreview({
    request: new Request('http://internal.cloud/api/internal/pet-daily-preview', { method: 'GET' }),
    env,
  });
  assert.equal(getRes.status, 405);

  const badPayloadRes = await internalDailyPreview({
    request: new Request('http://internal.cloud/api/internal/pet-daily-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...validJob, expectedNames: ['alice', 'bob'] }),
    }),
    env,
  });
  assert.equal(badPayloadRes.status, 400);

  const badSigRes = await internalDailyPreview({
    request: new Request('http://internal.cloud/api/internal/pet-daily-preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-pet-preview-ts': String(Date.now()),
        'x-pet-preview-sig': '0'.repeat(64),
      },
      body: JSON.stringify(validJob),
    }),
    env,
  });
  assert.equal(badSigRes.status, 403);
});
