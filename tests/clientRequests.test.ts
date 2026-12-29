import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiError, feedPetApi, fetchBootstrap, fetchExpenses, petTasksApi, setRequestAccount, updatePetApi,
} from '../src/api/client.ts';

test('a lost pet response keeps the operation ID until confirmed, even on a manual retry', async t => {
  const ctx = { userId: 'a', partnerId: 'b', revision: 5 };
  const ids: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    const body = JSON.parse(String(init.body));
    assert.equal(headers.get('x-ledger-user'), 'a');
    assert.equal(headers.get('x-pet-partner'), 'b');
    assert.equal(body.expectedRevision, 5);
    ids.push(headers.get('x-pet-operation')!);
    if (ids.length === 1) throw new TypeError('connection lost');
    if (ids.length === 4) return Response.json({ error: 'temporary' }, { status: 503 });
    return Response.json({ pet: { revision: 6 }, partner: { id: 'b' } });
  });
  const feed = () => feedPetApi({ mode: 'once' }, ctx);
  await assert.rejects(feed, (err: ApiError) => err.status === 0);
  await feed();
  await feed();
  assert.ok(ids[0]);
  assert.equal(ids[0], ids[1]);
  assert.notEqual(ids[1], ids[2]);
  const buy = () => updatePetApi({ itemId: 'toy_kuromi', equip: true }, ctx);
  await assert.rejects(buy, (err: ApiError) => err.status === 503);
  await buy();
  assert.equal(ids[3], ids[4]);
});

test('a stale room returns the latest confirmed state without replaying the write', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ error: '余额已更新', pet: { coins: 310, revision: 3 } }, { status: 409 });
  });
  await assert.rejects(feedPetApi({ mode: 'once', expectedCost: 10 }, { userId: 'a', partnerId: 'b', revision: 2 }),
    (err: ApiError) => err.status === 409 && err.data?.pet?.coins === 310);
  assert.equal(calls, 1);
});

test('claim-all waits for a manual retry and reuses the original operation after a network failure', async t => {
  const sent: Array<{ id: string | null; body: string }> = [];
  const ctx = { userId: 'claimant', partnerId: 'partner', revision: 4 };
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    sent.push({ id: new Headers(init.headers).get('x-pet-operation'), body: String(init.body) });
    if (sent.length === 1) throw new TypeError('connection lost before delivery');
    return Response.json({ pet: { revision: 5 }, partner: { id: ctx.partnerId }, earnedCoins: 245 });
  });
  const claim = () => petTasksApi({
    op: 'claim', rewards: ['touch', 'feed', 'record', 'yesterday'], todayKey: '2026-12-28', audToCnyRate: 4.7,
  }, ctx);
  await assert.rejects(claim, { message: '网络连接不稳定，请稍后重试' });
  assert.equal(sent.length, 1);
  const result = await claim();
  assert.equal(result.earnedCoins, 245);
  assert.equal(sent.length, 2);
  assert.ok(sent[0].id);
  assert.deepEqual(sent[1], sent[0]);
});

test('single reward claims distinguish timeouts, server failures and business errors without resubmitting', async t => {
  const responses = [
    new DOMException('aborted', 'AbortError'),
    new Response('Request Timeout', { status: 408 }),
    new Response('Gateway Timeout', { status: 504 }),
    Response.json({ error: 'failed' }, { status: 503 }),
    new Response('<html>Bad Gateway</html>', { status: 502 }),
    new Response('<html>Invalid response</html>'),
    Response.json({ error: '任务尚未完成或奖励已领取' }, { status: 409 }),
  ];
  const ids: (string | null)[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    ids.push(new Headers(init.headers).get('x-pet-operation'));
    const response = responses.shift();
    if (response instanceof DOMException) throw response;
    return response;
  });
  const ctx = { userId: 'claim-limit', partnerId: 'partner', revision: 5 };
  const claim = () => petTasksApi({ op: 'claim', rewards: ['record'], todayKey: '2026-12-28' }, ctx);
  for (const status of [0, 408, 504]) await assert.rejects(claim, { status, message: '请求超时，请稍后重试' });
  for (const status of [503, 502, 0]) await assert.rejects(claim, { status, message: '服务器异常，请稍后重试' });
  await assert.rejects(claim, { status: 409, message: '任务尚未完成或奖励已领取' });
  assert.equal(ids.length, 7);
  assert.equal(new Set(ids).size, 1);
});

test('only verified bootstrap headers can unlock a matching cached account', async t => {
  const ids: string[] = [];
  const verified = (uid: string, pid: string | null) => ids.push(uid + ':' + pid);
  let res = Response.json({ error: '暂时无法连接' }, { status: 503, headers: { 'X-Ledger-User': 'a' } });
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    if (_url === '/api/bootstrap') assert.equal(headers.get('x-ledger-user'), null);
    else assert.equal(headers.get('x-ledger-user'), 'b');
    return res;
  });
  await assert.rejects(fetchBootstrap(verified), (err: ApiError) => err.status === 503);
  res = new Response('<html>Error</html>', { status: 502 });
  await assert.rejects(fetchBootstrap(verified), (err: ApiError) => err.status === 0);
  res = Response.json({ error: '未登录' }, { status: 401 });
  await assert.rejects(fetchBootstrap(verified), (err: ApiError) => err.status === 401);
  assert.deepEqual(ids, []);
  res = Response.json({ user: { id: 'b' }, expenses: [] }, { headers: { 'X-Ledger-User': 'b', 'X-Ledger-Partner': 'a' } });
  await fetchBootstrap(verified);
  assert.deepEqual(ids, ['b:a']);
  setRequestAccount('b');
  try {
    res = Response.json({ expenses: [] });
    await fetchExpenses();
  } finally {
    setRequestAccount(null);
  }
});
