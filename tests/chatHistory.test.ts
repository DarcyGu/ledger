import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequestGet } from '../edge-functions/api/chat.ts';
import { onRequestPost as daily } from '../cloud-functions/api/cron/pet-daily.ts';
import { parseChatQuery } from '../edge-functions/_lib/chatHistory.ts';
import {
  chatRoomKey, chatReadKey, petRoomKey, userKeyById, sessionKey, sha256Hex, markUpstashChatRead,
} from '../edge-functions/_lib/upstashLedger.ts';
import { fetchChatMessagesApi } from '../src/api/client.ts';
import { initialChatStart, resolveEntryUnreadSnapshot } from '../src/components/ChatModal.tsx';

test('history rejects ambiguous or invalid ranges and treats zero as a real cursor', () => {
  for (const query of ['before=-1', 'after=1.5', 'after=2&before=0', 'after=3&readAt=1', 'readAt=Infinity']) {
    assert.equal(parseChatQuery(new URLSearchParams(query)), null);
  }
  assert.equal(parseChatQuery(new URLSearchParams('after=0'))?.after, 0);
});

test('opening chat mounts the entire unread interval, with a minimum of one recent page if available', () => {
  const messages = Array.from({ length: 300 }, (_, i) => ({
    id: String(i), createdAt: new Date(i + 1).toISOString(), senderId: 'b', senderName: '乙', isMine: false,
  }));
  assert.equal(initialChatStart(messages, 0), 0);
  assert.equal(initialChatStart(messages, 200), 200);
  assert.equal(initialChatStart(messages, 295), 260);
  assert.equal(initialChatStart(messages, 300), 260);
  assert.equal(initialChatStart(messages.slice(0, 5), 300), 0);
});

const socket = process.env.TEST_REDIS_SOCKET;
test('paged chat keeps all unread, paginates across appends and retains history through daily posts', { skip: !socket }, async t => {
  const db = (...cmd: (string | number)[]) => JSON.parse(execFileSync('redis-cli',
    ['-2', '--json', '-s', socket!, ...cmd.map(String)], { encoding: 'utf8' }));
  const cfg = { url: 'https://redis.invalid', token: 'mock' };
  const env = {
    UPSTASH_REDIS_REST_URL: cfg.url, UPSTASH_REDIS_REST_TOKEN: cfg.token,
    PET_DAILY_CRON_ENABLED: '1', PET_GEMINI_API_KEY: 'mock',
  };
  const [a, b] = [crypto.randomUUID(), crypto.randomUUID()].sort();
  const token = crypto.randomUUID().replaceAll('-', '') + 'x'.repeat(11);
  const room = chatRoomKey(a, b);
  const pet = petRoomKey(a, b);
  const now = Date.parse('2027-01-01T16:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  db('SET', sessionKey(await sha256Hex(token)), JSON.stringify({ userId: a }));
  db('SET', pet, JSON.stringify({ name: '麻薯' }));
  for (const [id, partnerId, username] of [[a, b, '阿甲'], [b, a, '阿乙']]) {
    db('SET', userKeyById(id), JSON.stringify({ id, partnerId, username, avatar: 'large-image' }));
  }
  const time = (i: number) => now - 5000 + i;
  const row = (i: number) => JSON.stringify({ id: 'm' + i, senderId: b, text: '消息', createdAt: new Date(time(i)).toISOString() });
  db('RPUSH', room, ...Array.from({ length: 600 }, (_, i) => row(i + 1)));
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith('/api/chat?')) {
      const headers = new Headers(init.headers);
      headers.set('cookie', 'daxi_session=' + a + '.' + token);
      return onRequestGet({ env, request: new Request('https://app.invalid' + url, { headers }) });
    }
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [
        { text: '阿甲和阿乙都还没记账，本喵等得尾巴都快打结啦！' },
      ] } }] });
    }
    assert.equal(url, cfg.url);
    const cmd = JSON.parse(String(init.body));
    if (cmd[0] === 'SCAN') return Response.json({ result: ['0', [pet]] });
    if (cmd[0] === 'SET' && cmd[1].startsWith('ledger:digest:run:')) return Response.json({ result: 'OK' });
    reads++;
    return Response.json({ result: db(...cmd) });
  });
  const get = (params: Parameters<typeof fetchChatMessagesApi>[3]) => fetchChatMessagesApi(a, b, null, params);
  const all = await get({ readAt: 0 });
  assert.equal(all.messages.length, 600);
  assert.equal(all.page?.before, null);
  assert.equal(all.messages[0].id, 'm1');
  const reconnected = await get({ after: 0 });
  assert.deepEqual(reconnected.messages.map(m => m.id), all.messages.map(m => m.id));
  assert.equal(reconnected.page?.after, 600);
  await markUpstashChatRead(cfg, a, b, time(500));
  reads = 0;
  const initial = await get({ readAt: 0 });
  assert.equal(reads, 1);
  assert.equal(initial.messages.length, 100);
  assert.equal(initial.page?.before, 500);
  assert.equal(initial.page?.after, 600);
  assert.doesNotMatch(JSON.stringify(initial), /large-image/);
  assert.equal(resolveEntryUnreadSnapshot(initial.messages, initial.lastReadAt).firstUnreadId, 'm501');
  db('RPUSH', room, row(601), row(602));
  const older = await get({ before: 500 });
  assert.equal(older.messages.length, 40);
  assert.equal(older.messages[0].id, 'm461');
  assert.equal(older.messages.at(-1)?.id, 'm500');
  assert.deepEqual((await get({ after: 600 })).messages.map(m => m.id), ['m601', 'm602']);
  assert.deepEqual((await get({ after: 602 })).messages, []);
  await markUpstashChatRead(cfg, a, b, time(602));
  assert.equal((await get({ readAt: 0 })).messages.length, 40);
  db('DEL', chatReadKey(a, b) + ':iso');
  db('SET', chatReadKey(a, b), time(502));
  const legacy = await get({ readAt: 0 });
  assert.equal(legacy.messages.length, 100);
  assert.equal(legacy.messages[0].id, 'm503');
  assert.equal((await get({ readAt: time(602) })).messages.length, 40);

  const request = new Request('https://app.invalid/api/cron/pet-daily', { method: 'POST' });
  assert.equal((await daily({ env, request })).status, 204);
  assert.equal(db('LLEN', room), 603);
  assert.equal(db('LINDEX', room, 0), row(1));
  assert.equal((await get({ after: 602 })).messages[0].senderName, '麻薯');
  db('DEL', userKeyById(b));
  await assert.rejects(get({ after: 602 }), { status: 400 });
});
