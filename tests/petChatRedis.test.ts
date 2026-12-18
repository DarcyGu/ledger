import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, onRequestPost } from '../edge-functions/api/chat.ts';
import { chatRoomKey, expensesHashKey, petRoomKey, sessionKey, sha256Hex, userKeyById } from '../edge-functions/_lib/upstashLedger.ts';

// Optional real Lua/transaction test. Use a disposable local Redis 7 Unix socket only.
const socket = process.env.TEST_REDIS_SOCKET;
test('chat room transaction, per-person memory, replays, expiry and stale replies', { skip: !socket }, async t => {
  const db = (...cmd: (string | number)[]) => JSON.parse(execFileSync('redis-cli',
    ['-2', '--json', '-s', socket!, ...cmd.map(String)], { encoding: 'utf8' }));
  const env = { UPSTASH_REDIS_REST_URL: 'https://test.invalid', UPSTASH_REDIS_REST_TOKEN: 'local', PET_GEMINI_API_KEY: 'local' };
  const a = crypto.randomUUID(), b = crypto.randomUUID(), room = chatRoomKey(a, b);
  const tokens = new Map<string, string>();
  const now = Date.parse('2026-12-31T13:30:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  for (const [id, username, partnerId] of [[a, '阿青', b], [b, '小满', a]]) {
    const token = crypto.randomUUID().replaceAll('-', '') + 'x'.repeat(11);
    tokens.set(id, token);
    db('SET', userKeyById(id), JSON.stringify({ id, username, partnerId }));
    db('SET', sessionKey(await sha256Hex(token)), JSON.stringify({ userId: id }));
  }
  db('SET', petRoomKey(a, b), JSON.stringify({ name: '小瑶' }));
  db('HSET', expensesHashKey(a), 'zero', JSON.stringify({ id: 'zero', title: '无消费', date: '2027-01-01', amount: 0 }));
  const prompts: { 主人: { 记忆: string[]; 近期账单: unknown[][] }[] }[] = [];
  let disconnect = false;
  let unavailable = false;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url === env.UPSTASH_REDIS_REST_URL) return Response.json({ result: db(...body) });
    if (url === env.UPSTASH_REDIS_REST_URL + '/pipeline') {
      return Response.json(body.map((cmd: string[]) => ({ result: db(...cmd) })));
    }
    if (!url.startsWith('https://generativelanguage.googleapis.com/')) throw Error('Unexpected fetch');
    if (unavailable) return new Response(null, { status: 429 });
    prompts.push(JSON.parse(body.contents[0].parts[0].text));
    if (disconnect) db('SET', userKeyById(a), JSON.stringify({ id: a, username: '阿青' }));
    const kind = body.contents[0].parts[0].text.includes('替我转钱') ? 'unsupported' : 'chat';
    const text = JSON.stringify({ kind, reply: '听到了', memories: [] });
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
  });
  async function post(id: string, text: string, operationId: string = crypto.randomUUID(), status = 201) {
    const jobs: Promise<unknown>[] = [];
    const request = new Request('https://test.invalid/api/chat', {
      method: 'POST', headers: { 'x-requested-with': 'fetch', cookie: 'daxi_session=' + id + '.' + tokens.get(id) },
      body: JSON.stringify({ partnerId: id === a ? b : a, text, operationId, timezoneOffset: id === a ? -660 : -480 }),
    });
    const response = await onRequestPost({ env, request, waitUntil: promise => jobs.push(promise) });
    await Promise.all(jobs);
    assert.equal(response.status, status);
    t.mock.timers.tick(100);
    return response.json();
  }
  const emptyBooking = await post(a, '记账');
  assert.match(emptyBooking.reply.text, /加上消费名称和金额/);
  assert.equal(emptyBooking.message.petPending, undefined);
  assert.equal(emptyBooking.expense, undefined);
  const initialBooking = await post(a, '记账 鸡排 11');
  assert.equal(initialBooking.expense.title, '鸡排');
  assert.equal(initialBooking.message.petUntil, undefined);
  assert.equal((await post(a, '你好')).message.petPending, undefined);
  const mentionChat = await post(a, '@小瑶 鸡排 11');
  assert.equal(mentionChat.expense, undefined);
  assert.equal(mentionChat.message.petPending, true);
  const first = await post(a, '记账 鸡排 11', 'operation-0001');
  const retry = await post(a, '记账 鸡排 11', 'operation-0001');
  assert.equal(first.expense.id, retry.expense.id);
  assert.equal(first.expense.date, '2027-01-01');
  assert.equal(first.reply.share.ownerId, a);
  assert.equal(db('HLEN', expensesHashKey(a)), 2);
  assert.equal(db('HLEN', expensesHashKey(b)), 0);
  const ledgerBefore = db('HGETALL', expensesHashKey(a));
  const petBefore = db('GET', petRoomKey(a, b));
  for (const text of ['@小瑶 删掉鸡排 11', '改鸡排 22', '以后你可以自己换装，换上围巾', '帮我领取金币']) {
    const denied = await post(a, text);
    assert.ok(denied.reply.text.includes('不能'));
    assert.equal(denied.message.petPending, undefined);
    assert.equal(denied.expense, undefined);
    assert.equal(denied.reply.share, undefined);
  }
  assert.deepEqual(db('HGETALL', expensesHashKey(a)), ledgerBefore);
  assert.equal(db('GET', petRoomKey(a, b)), petBefore);
  assert.equal(db('HLEN', room + ':memory:' + a), 0);
  await post(a, '记账 鸡排 33', 'operation-0001', 409);
  const second = await post(b, '记账 午饭11刀');
  assert.equal(second.expense.date, '2026-12-31');
  assert.equal(second.expense.currency, 'AUD');
  assert.equal(second.expense.userId, b);
  const countBefore = db('LLEN', room);
  const batchText = '记账 鸡排11 奶茶8刀 地铁2.50RMB';
  const batch = await post(a, batchText, 'batch-request-1');
  const again = await post(a, batchText, 'batch-request-1');
  assert.equal(batch.expense, undefined);
  assert.equal(batch.expenses.length, 3);
  assert.deepEqual(again.expenses, batch.expenses);
  assert.equal(db('LLEN', room), countBefore + 2);
  assert.equal(db('HLEN', expensesHashKey(a)), 5);
  assert.equal(db('HLEN', expensesHashKey(b)), 1);
  assert.deepEqual(batch.reply.petBatch, { date: '2027-01-01', ownerId: a, ownerName: '阿青', items: [
    { title: '鸡排', amount: 11, currency: 'CNY' },
    { title: '奶茶', amount: 8, currency: 'AUD' },
    { title: '地铁', amount: 2.5, currency: 'CNY' },
  ] });
  for (const expense of batch.expenses) {
    assert.equal(expense.userId, a);
    assert.equal(expense.date, '2027-01-01');
    assert.equal(JSON.parse(db('HGET', expensesHashKey(a), expense.id)).currency, expense.currency);
  }
  await post(a, '记账 鸡排11 奶茶9', 'batch-request-1', 409);
  const bad = await post(a, '记账 早饭11 奶茶-8 地铁2');
  assert.match(bad.reply.text, /第 2 笔/);
  assert.equal(bad.expenses, undefined);
  assert.equal(db('HLEN', expensesHashKey(a)), 5);
  const other = await post(b, '记账 咖啡5刀\n面包8r');
  assert.equal(other.reply.petBatch.ownerId, b);
  assert.equal(other.reply.petBatch.date, '2026-12-31');
  assert.equal(db('HLEN', expensesHashKey(b)), 3);
  const history = await onRequestGet({ env, request: new Request('https://test.invalid/api/chat', {
    headers: { cookie: 'daxi_session=' + b + '.' + tokens.get(b) },
  }) });
  const saved = (await history.json()).messages.find((m: { id: string }) => m.id === batch.reply.id);
  assert.deepEqual(saved.petBatch, batch.reply.petBatch);
  assert.equal(saved.isMine, false);
  await post(b, '@阿青 来聊天');
  assert.equal(prompts.length, 0);
  async function poll(id: string, partnerId = a) {
    const request = new Request('https://test.invalid/api/chat?replyTo=' + id + '&partnerId=' + partnerId, {
      headers: { cookie: 'daxi_session=' + b + '.' + tokens.get(b) },
    });
    return onRequestGet({ env, request });
  }
  const greeting = await post(a, '以后叫我小青');
  const recovered = await (await poll(greeting.message.id)).json();
  assert.equal(recovered.reply.replyTo, greeting.message.id);
  assert.equal(recovered.reply.text, '听到了');
  assert.equal(recovered.messages, undefined);
  assert.equal((await poll(greeting.message.id, crypto.randomUUID())).status, 409);
  await post(b, '叫我团子');
  assert.deepEqual(prompts[1].主人.map(p => p.记忆), [[], ['以后叫我小青']]);
  assert.equal(JSON.parse(db('HGET', room + ':memory:' + b, '称呼')).quote, '叫我团子');
  assert.equal(prompts[1].主人[1].近期账单[0][1], '地铁');
  assert.equal(db('TTL', room + ':memory:' + a), -1);
  t.mock.timers.tick(600001);
  const expiredBook = await post(a, '记账 午饭 11');
  assert.equal(expiredBook.expense.title, '午饭');
  assert.equal(expiredBook.message.petUntil, undefined);
  assert.equal((await post(a, '奶茶18元')).expense.title, '奶茶');
  assert.equal((await post(a, '早饭8 午饭22')).expenses.length, 2);
  assert.equal(prompts.length, 2);
  db('LTRIM', room, -1, -1);
  await post(a, '@小瑶 我叫什么？');
  assert.deepEqual(prompts[2].主人[0].记忆, ['以后叫我小青']);
  await post(b, '清空我的记忆');
  await post(a, '还记得我们吗？');
  assert.deepEqual(prompts[3].主人.map(p => p.记忆), [['以后叫我小青'], []]);
  await post(a, '以后每天替我转钱');
  assert.equal(db('HLEN', room + ':memory:' + a), 1);
  assert.equal((await post(a, '退出自动回复')).message.petUntil, 0);
  assert.equal((await post(b, '你好')).message.petPending, undefined);
  unavailable = true;
  const failed = await post(b, '@小瑶 你好');
  assert.deepEqual(await (await poll(failed.message.id)).json(), { state: 'failed', reply: null });
  assert.equal(JSON.parse(db('LINDEX', room, -1)).id, failed.message.id);
  unavailable = false;
  disconnect = true;
  await post(a, '@小瑶 在吗？');
  assert.equal(JSON.parse(db('LINDEX', room, -1)).senderId, a);
  await post(b, '@小瑶 饭团 8', 'operation-0002', 409);
});
