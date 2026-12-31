import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { backfillMonths, indexKeys } from '../edge-functions/_lib/ledgerMonths.ts';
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
  const [dates, calendar] = indexKeys(expensesHashKey(a));
  db('EVAL', backfillMonths, 4, expensesHashKey(a), ...indexKeys(expensesHashKey(a)), 'chat-test');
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
  // The @pet test above triggered one ordinary chat. Isolate its prompt.
  assert.equal(prompts.length, 1);
  prompts.length = 0;
  const first = await post(a, '记账 鸡排 11', 'operation-0001');
  const retry = await post(a, '记账 鸡排 11', 'operation-0001');
  assert.equal(first.expense.id, retry.expense.id);
  assert.equal(first.expense.date, '2027-01-01');
  assert.equal(first.reply.share.ownerId, a);
  assert.equal(first.reply.senderName, '快捷记账');
  assert.match(first.reply.senderId, /^ledger:/);
  const requestBooking = await post(a, '@小瑶 记账 下午茶8');
  assert.match(requestBooking.reply.senderId, /^pet:/);
  assert.match(requestBooking.reply.text, /没记账/);
  assert.equal(requestBooking.expense, undefined);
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
  assert.equal(db('ZSCORE', dates, 'zero'), null);
  assert.equal(db('ZCOUNT', dates, 20270101, 20270101), 5);
  assert.equal(db('HGET', calendar, '2027-01'), '1');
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
  assert.equal(saved.senderName, '快捷记账');
  assert.equal(saved.senderId, first.reply.senderId);
  assert.equal(saved.isMine, false);
  await post(b, '@阿青 来聊天');
  assert.equal(prompts.length, 0);
  async function poll(id: string, partnerId = a) {
    const request = new Request('https://test.invalid/api/chat?replyTo=' + id + '&partnerId=' + partnerId, {
      headers: { cookie: 'daxi_session=' + b + '.' + tokens.get(b) },
    });
    return onRequestGet({ env, request });
  }
  // Sydney is already on January 1. Yesterday's CNY total must include
  // all entries, even those beyond the 15 most recent rows in the prompt.
  for (let n = 0; n < 20; n++) {
    db('HSET', expensesHashKey(a), 'old' + n, JSON.stringify({ date: '2026-12-31', title: '车费', amount: 1.25 }));
  }
  const yesterday = await post(a, '@小瑶 我昨天花了多少');
  const total = (await (await poll(yesterday.message.id)).json()).reply;
  assert.match(total.senderId, /^pet:/);
  assert.match(total.text, /阿青昨天.*25 元人民币/);
  assert.equal(prompts.length, 0);
  db('HSET', expensesHashKey(b), 'empty', JSON.stringify({ date: '2026-12-30', title: '无消费', amount: 0 }));
  const noSpend = await post(b, '我昨天花了多少');
  assert.match((await (await poll(noSpend.message.id)).json()).reply.text, /小满昨天.*无消费/);
  assert.equal(prompts.length, 0);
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
  const correction = await post(b, '不要三句话不离小鱼干');
  const ack = await (await poll(correction.message.id)).json();
  assert.doesNotMatch(ack.reply.text, /鱼干|哼|才没有/);
  await post(b, '听话');
  const habits = room + ':shared-memory';
  assert.equal(db('TTL', habits), -1);
  assert.equal(JSON.parse(db('HGET', habits, '说话习惯:不主动提:小鱼干')).sourceId, b);
  assert.equal(db('HLEN', room + ':memory:' + b), 1); // only the existing cutoff
  assert.equal(db('HLEN', habits), 2);
  db('DEL', room);
  t.mock.timers.tick(600001);
  await post(a, '@小瑶 我回来啦');
  assert.deepEqual((prompts.at(-1) as any).猫的说话习惯.map((f: any) => f.内容).sort(), ['听话', '不要三句话不离小鱼干'].sort());
  await post(a, '以后可以提小鱼干了');
  assert.deepEqual(db('HKEYS', habits), ['说话习惯:不顶嘴']);
  await post(a, '以后每天替我转钱');
  assert.equal(db('HLEN', room + ':memory:' + a), 1);
  assert.equal((await post(a, '退出自动回复')).message.petUntil, 0);
  assert.equal((await post(b, '你好')).message.petPending, undefined);
  unavailable = true;
  const failed = await post(b, '@小瑶 你好');
  assert.deepEqual(await (await poll(failed.message.id)).json(), { state: 'failed', reason: 'http_429', reply: null, replies: [] });
  assert.equal(JSON.parse(db('LINDEX', room, -1)).id, failed.message.id);
  unavailable = false;
  disconnect = true;
  await post(a, '@小瑶 在吗？');
  assert.equal(JSON.parse(db('LINDEX', room, -1)).senderId, a);
  await post(b, '@小瑶 饭团 8', 'operation-0002', 409);
});

test('one room drains both senders in order, handles a dropped answer and never replays a committed turn',
  { skip: !socket, timeout: 15_000 }, async t => {
  const db = (...args: string[]) => JSON.parse(execFileSync('redis-cli',
    ['-2', '--json', '-s', socket!, ...args], { encoding: 'utf8' }));
  const env = { UPSTASH_REDIS_REST_URL: 'https://test.invalid', UPSTASH_REDIS_REST_TOKEN: 'local', PET_GEMINI_API_KEY: 'local' };
  const dad = crypto.randomUUID(), mom = crypto.randomUUID(), room = chatRoomKey(dad, mom);
  const cookies = new Map<string, string>();
  for (const [id, username, partnerId, role] of [[dad, '阿青', mom, '爸爸'], [mom, '小满', dad, '妈妈']]) {
    const token = crypto.randomUUID().replaceAll('-', '') + 'x'.repeat(11);
    cookies.set(id, 'daxi_session=' + id + '.' + token);
    db('SET', userKeyById(id), JSON.stringify({ id, username, partnerId }));
    db('SET', sessionKey(await sha256Hex(token)), JSON.stringify({ userId: id }));
    db('HSET', room + ':memory:' + id, '关系', JSON.stringify({ topic: '关系', at: 1, quote: '我是你' + role }));
  }
  db('SET', petRoomKey(dad, mom), JSON.stringify({ name: '小瑶' }));
  const jobs: Promise<unknown>[] = [];
  const post = async (from: string, text: string, operationId: string = crypto.randomUUID(),
    source?: { id: string; position: number }, status = 201) => {
    const request = new Request('https://test.invalid/api/chat', {
      method: 'POST', headers: { cookie: cookies.get(from)!, 'x-requested-with': 'fetch' },
      body: JSON.stringify({
        text, operationId, partnerId: from === dad ? mom : dad, timezoneOffset: -480,
        quoteId: source?.id, quotePosition: source?.position,
        quote: source && { text: '伪造的原文' },
      }),
    });
    const res = await onRequestPost({ env, request, waitUntil: job => jobs.push(job) });
    assert.equal(res.status, status);
    return res.json();
  };
  const poll = async (id: string) => {
    const request = new Request('https://test.invalid/api/chat?replyTo=' + id + '&partnerId=' + mom,
      { headers: { cookie: cookies.get(dad)! } });
    return (await onRequestGet({ request, env, waitUntil: job => jobs.push(job) })).json();
  };
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const cancelling = Promise.withResolvers<void>();
  const drainCancelled = Promise.withResolvers<void>();
  const prompts: any[] = [];
  const events: { event: string; topic: string; payload: { afterId: string } }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url === env.UPSTASH_REDIS_REST_URL) return Response.json({ result: db(...body) });
    if (url === 'https://realtime.invalid/realtime/v1/api/broadcast') {
      events.push(...body.messages);
      return Response.json({});
    }
    if (!url.startsWith('https://generativelanguage.googleapis.com/')) throw Error('Unexpected fetch');
    const prompt = JSON.parse(body.contents[0].parts[0].text);
    prompts.push(prompt);
    if (prompts.length === 1) {
      started.resolve();
      await release.promise;
    }
    if (prompt.当前消息 === '以后叫我草莓') {
      cancelling.resolve();
      await drainCancelled.promise;
    }
    const row = (id: string, question: string) => ({
      kind: 'chat', id, replies: question === '在吗' ? ['一', '二', '三', '四'] : ['回应' + question],
      // Deliberately reverse the strawberry target to check server-side subject binding.
      memories: question === '妈妈爱吃草莓' ? [{ topic: '饮食', quote: question, target: 'me' }] : [],
    });
    const answers = prompt.待回复消息?.map((item: any) => row(item.id, item.内容)).reverse();
    if (prompts.length === 2) {
      answers.splice(1, 1);
      answers.push(answers[0], row('unknown', '错的'));
    }
    const text = JSON.stringify(answers ? { answers } : row('single', prompt.当前消息));
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
  });

  const first = await post(dad, '@小瑶 在吗');
  await started.promise;
  const second = await post(dad, '妈妈爱吃草莓', 'strawberry-00001');
  const same = await post(dad, '妈妈爱吃草莓', 'strawberry-00001');
  assert.equal(second.message.id, same.message.id);
  const third = await post(mom, '爸爸爱喝咖啡', undefined, second.message);
  const booking = await post(mom, '记账 午饭11');
  assert.equal(booking.expense.userId, mom);
  const fourth = await post(dad, '以后高冷一点');
  assert.equal((await poll(first.message.id)).state, 'pending');
  assert.equal((await poll(third.message.id)).state, 'pending');
  assert.equal(prompts.length, 1);
  release.resolve();
  await Promise.all(jobs);

  const rows = () => db('LRANGE', room, '0', '-1').map((row: string) => JSON.parse(row));
  const replies = rows().filter((m: any) => m.replyTo && m.replyTo !== booking.message.id);
  assert.deepEqual(replies.map((m: any) => m.replyTo), [
    ...Array(4).fill(first.message.id), second.message.id, third.message.id, fourth.message.id,
  ]);
  assert.deepEqual(replies.slice(4).map((m: any) => m.text), ['回应妈妈爱吃草莓', '回应爸爸爱喝咖啡', '回应以后高冷一点']);
  assert.equal(prompts.length, 3);
  assert.deepEqual(prompts[1].待回复消息.map((m: any) => m.发言人), ['甲方(阿青·爸爸)', '乙方(小满·妈妈)', '甲方(阿青·爸爸)']);
  assert.deepEqual(prompts[2].待回复消息.map((m: any) => m.内容), ['爸爸爱喝咖啡']);
  assert.equal(prompts[1].待回复消息[1].引用.原文, '妈妈爱吃草莓');
  assert.equal(prompts[1].待回复消息[1].引用.原发言人, '甲方(阿青·爸爸)');
  assert.deepEqual(prompts[2].待回复消息[0].引用, prompts[1].待回复消息[1].引用);
  assert.ok(prompts[1].刚才的聊天.some((m: any) => m.内容 === '四'));
  assert.equal(db('LLEN', room + ':pet-queue'), 0);
  assert.equal(db('HLEN', room + ':pet-turns'), 0);
  assert.equal((await poll(first.message.id)).replies.length, 4);
  assert.equal((await poll(third.message.id)).reply.text, '回应爸爸爱喝咖啡');
  const dadArchive = room + ':memory:' + dad, momArchive = room + ':memory:' + mom;
  assert.equal(JSON.parse(db('HGET', momArchive, '事实:饮食:草莓')).sourceId, dad);
  assert.equal(JSON.parse(db('HGET', dadArchive, '事实:饮食:咖啡')).sourceId, mom);
  assert.equal(db('HEXISTS', dadArchive, '事实:饮食:草莓'), 0);
  assert.equal(db('HEXISTS', momArchive, '事实:饮食:咖啡'), 0);
  assert.equal(JSON.parse(db('HGET', room + ':shared-memory', '人设')).sourceId, dad);

  await post(mom, '我喜欢吃什么？');
  await Promise.all(jobs);
  const latest = prompts.at(-1);
  assert.equal(latest.主人[0].名字, '小满');
  assert.equal(latest.主人[0].记忆档案.find((f: any) => f.内容 === '妈妈爱吃草莓').告知者, '乙方(阿青·爸爸)');
  assert.ok(latest.主人[1].记忆.includes('爸爸爱喝咖啡'));
  assert.equal(latest.共同记忆[0].内容, '以后高冷一点');
  assert.ok(!JSON.stringify(prompts).includes(dad) && !JSON.stringify(prompts).includes(mom));

  // Simulate an interrupted worker and concurrent polling from two clients.
  db('SET', room + ':pending', 'crashed');
  const next = await post(mom, '我不爱吃草莓了');
  db('DEL', room + ':pending');
  await Promise.all([poll(next.message.id), poll(next.message.id)]);
  await Promise.all(jobs);
  assert.equal(rows().filter((m: any) => m.replyTo === next.message.id).length, 1);
  assert.equal(JSON.parse(db('HGET', momArchive, '事实:饮食:草莓')).quote, '我不爱吃草莓了');
  assert.equal(JSON.parse(db('HGET', momArchive, '事实:饮食:草莓')).sourceId, mom);

  const cancelled = await post(mom, '以后叫我草莓');
  await cancelling.promise;
  const queued = await post(dad, '以后叫我咖啡');
  const exit = async (from: string, petUntil: number, status = 200) => {
    const request = new Request('https://test.invalid/api/chat', {
      method: 'POST', headers: { cookie: cookies.get(from)!, 'x-requested-with': 'fetch' },
      body: JSON.stringify({ action: 'exitPetChat', partnerId: from === dad ? mom : dad, petUntil }),
    });
    const broadcasts: Promise<unknown>[] = [];
    const response = await onRequestPost({
      env: { ...env, SUPABASE_URL: 'https://realtime.invalid', SUPABASE_ANON_KEY: 'mock' },
      request, waitUntil: job => broadcasts.push(job),
    });
    await Promise.all(broadcasts);
    assert.equal(response.status, status);
    return response.json();
  };
  const beforeExit = rows();
  const exits = await Promise.all([exit(dad, queued.message.petUntil), exit(mom, queued.message.petUntil)]);
  assert.deepEqual(exits, [{ afterId: queued.message.id }, { afterId: queued.message.id }]);
  assert.equal(new Set(events.map(event => event.topic)).size, 2);
  assert.deepEqual(events.map(event => event.event), ['chat:pet-exit', 'chat:pet-exit']);
  assert.ok(events.every(event => event.payload.afterId === queued.message.id));
  assert.deepEqual(rows(), beforeExit);
  assert.equal(db('ZCARD', room + ':pet-exits'), 1);
  const catchUp = await onRequestGet({ env, request: new Request(
    'https://test.invalid/api/chat?partnerId=' + dad + '&after=' + beforeExit.length,
    { headers: { cookie: cookies.get(mom)! } },
  ) });
  const page = await catchUp.json();
  assert.deepEqual(page.messages, []);
  assert.deepEqual(page.petExitIds, [queued.message.id]);
  drainCancelled.resolve();
  await Promise.all(jobs);
  assert.equal((await poll(cancelled.message.id)).state, 'stale');
  assert.equal((await poll(queued.message.id)).state, 'stale');
  assert.equal(db('HEXISTS', momArchive, '称呼'), 0);
  assert.equal(db('HEXISTS', dadArchive, '称呼'), 0);
  assert.equal(db('EXISTS', room + ':pending', room + ':pet-queue', room + ':pet-turns'), 0);
  assert.equal((await post(mom, '在吗')).message.petPending, undefined);
  await Promise.all(jobs);

  // The source is outside both the latest page and the model's context window.
  db('RPUSH', room, ...Array.from({ length: 220 }, (_, i) => JSON.stringify({
    id: 'history' + i, senderId: dad, text: '旧消息', createdAt: new Date().toISOString(),
  })));
  const op = crypto.randomUUID();
  const quoted = await post(mom, '就这个', op, replies[2]);
  assert.equal(quoted.message.petPending, true);
  await exit(dad, queued.message.petUntil, 409);
  assert.equal(Number(db('GET', room + ':active')), quoted.message.petUntil);
  assert.equal(quoted.message.quote.text, '三');
  assert.equal(quoted.message.replyTo, undefined);
  await Promise.all(jobs);
  assert.equal(prompts.at(-1).引用.原文, '三');
  assert.match(prompts.at(-1).引用.原发言人, /猫/);
  assert.equal((await post(mom, '就这个', op, replies[2])).message.id, quoted.message.id);
  await post(mom, '就这个', op, replies[1], 409);
  await post(mom, '就这个', undefined, { id: 'unavailable', position: 0 }, 400);
  const count = prompts.length;
  for (const text of ['@阿青 记得带伞', '@小瑶 @阿青 还是去公园吧']) {
    const result = await post(mom, text, undefined, replies[1]);
    assert.equal(result.message.petPending, undefined);
    assert.ok(result.message.petUntil);
  }
  await Promise.all(jobs);
  assert.equal(prompts.length, count);
  await post(dad, '要带什么？');
  await Promise.all(jobs);
  const followUp = prompts.at(-1);
  assert.equal(followUp.当前消息, '要带什么？');
  assert.ok(followUp.刚才的聊天.some((m: any) => m.内容 === '@阿青 记得带伞' && m.状态.includes('仅作背景')));
  assert.equal(followUp.待回应的连续消息, undefined);
});
