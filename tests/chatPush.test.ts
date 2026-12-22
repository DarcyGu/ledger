import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { onRequestPost as register } from '../cloud-functions/api/chat/push.ts';
import { onRequestPost as deliver } from '../cloud-functions/api/internal/chat-push.ts';
import { notifyChat, validSubscription } from '../cloud-functions/_lib/chatPush.ts';
import { chatPushJob } from '../edge-functions/_lib/chatPush.ts';
import { onRequestPost as presence } from '../edge-functions/api/chat/presence.ts';
import { onRequestPost as send } from '../edge-functions/api/chat.ts';
import {
  chatRoomKey, getUpstashConfig, markUpstashChatRead, sessionKey, sha256Hex, userKeyById,
} from '../edge-functions/_lib/upstashLedger.ts';

test('only HTTPS push providers receive encrypted data', () => {
  const keys = { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) };
  assert.ok(validSubscription({ endpoint: 'https://web.push.apple.com/push/test', keys }));
  assert.ok(validSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys }));
  for (const endpoint of ['http://web.push.apple.com/x', 'https://web.push.apple.com.invalid/x',
    'https://web.push.apple.com@127.0.0.1/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com:8888/x']) {
    assert.equal(validSubscription({ endpoint, keys }), false);
  }
});

test('worker shows only a generic count, updates badge and opens the homepage like tapping the icon', async () => {
  const listeners: Record<string, Function> = {};
  const events: unknown[] = [];
  const self = {
    addEventListener: (type: string, cb: Function) => { listeners[type] = cb; },
    registration: {
      getNotifications: async () => [],
      showNotification: async (title: string, options: NotificationOptions) => events.push([title, options.body, options.data]),
    },
    navigator: { setAppBadge: async (count: number) => events.push(count) },
    clients: { matchAll: async () => [], openWindow: async (url: string) => events.push(url) },
  };
  runInNewContext(readFileSync('public/chat-push.js', 'utf8'), { self });
  const dispatch = (type: string, fields: object) => new Promise<void>((resolve, reject) => {
    listeners[type]({ ...fields, waitUntil: (p: Promise<void>) => p.then(resolve, reject) });
  });
  await dispatch('push', { data: { json: () => ({ count: 3, at: 42, text: '私密内容' }) } });
  await dispatch('notificationclick', { notification: { tag: 'ledger-chat', close() {} } });
  assert.equal(JSON.stringify(events), JSON.stringify([['你有新消息', null, { count: 3, at: 42 }], 3, '/']));
});

test('notification click focuses an existing window as-is without navigating or calling openWindow', async () => {
  const listeners: Record<string, Function> = {};
  const posted: unknown[] = [];
  let openedWindow = false;
  let focused = false;
  const self = {
    location: { origin: 'https://ledger.example' },
    addEventListener: (type: string, cb: Function) => { listeners[type] = cb; },
    registration: { pushManager: null },
    clients: {
      matchAll: async () => [{
        url: 'https://ledger.example/',
        postMessage: (msg: unknown) => posted.push(msg),
        focus: async () => { focused = true; return undefined; },
      }],
      openWindow: async () => { openedWindow = true; },
    },
  };
  runInNewContext(readFileSync('public/chat-push.js', 'utf8'), { self, URL });
  await new Promise<void>((resolve, reject) => {
    listeners.notificationclick({ notification: { tag: 'ledger-chat', close() {} }, waitUntil: (p: Promise<void>) => p.then(resolve, reject) });
  });
  assert.equal(JSON.stringify(posted), JSON.stringify([]));
  assert.equal(focused, true);
  assert.equal(openedWindow, false);
});

test('chatPushJob preserves the saved public origin on internal cloud function requests', async t => {
  const internalReq = new Request('https://internal-cf-deploy.edgeone.invalid/api/internal/pet-reply', {
    method: 'POST',
  });
  const captured: Array<{ url: string; body: { ticket: string; origin: string } }> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    captured.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(null, { status: 204 });
  });
  const job = chatPushJob({ request: internalReq }, 'ledger:chat:a:b', 'https://ledger.example/some/path');
  assert.equal(job.origin, 'https://ledger.example');
  await job.dispatch();
  assert.equal(captured.length, 1);
  assert.equal(captured[0].body.ticket, job.ticket);
  assert.equal(captured[0].body.origin, 'https://ledger.example');

  const fallback = chatPushJob({ request: internalReq }, 'ledger:chat:a:b', 'not-a-valid-origin');
  assert.equal(fallback.origin, 'https://internal-cf-deploy.edgeone.invalid');
});

test('notifyChat fans out to all subscribed device origins with per-origin VAPID keys, skips quiet bookings and latches until read/ack', async t => {
  const env = { UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'local' };
  const cfg = getUpstashConfig(env)!;
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  const prodOrigin = 'https://prod.example';
  const testOrigin = 'https://test.example';
  const mkVapid = async (subject: string) => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]).toString('base64url');
    return JSON.stringify({ publicKey, privateKey: jwk.d!, subject });
  };
  const mkSub = async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const p256dh = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
    return { endpoint: 'https://web.push.apple.com/' + crypto.randomUUID(), keys: { auth: randomBytes(16).toString('base64url'), p256dh } };
  };
  const vapidMap = new Map<string, string>([
    ['ledger:push:vapid:' + prodOrigin, await mkVapid(prodOrigin)],
    ['ledger:push:vapid:' + testOrigin, await mkVapid(testOrigin)],
  ]);
  const prodSub = await mkSub();
  const testSub = await mkSub();
  const notified = new Map<string, string>();
  const sent: string[] = [];
  const t1 = '2026-12-19T01:00:01.000Z';
  const t2 = '2026-12-19T01:00:02.000Z';
  let seenB = '0';
  let messages: [string, string, number][] = [[a, t1, 1], [a, t2, 0]];

  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === cfg.url) {
      const cmd = JSON.parse(String(init.body));
      if (cmd[0] === 'HSET' && String(cmd[1]).endsWith(':push-notified')) {
        notified.set(cmd[2], cmd[3]);
        return Response.json({ result: 1 });
      }
      if (cmd[0] === 'MGET') {
        return Response.json({ result: cmd.slice(1).map((k: string) => vapidMap.get(k) ?? null) });
      }
      if (cmd[0] === 'EVAL') {
        const devices: [string, string, string][] = [
          ['prod-dev', JSON.stringify({ origin: prodOrigin, userId: b, session: 's1', subscription: prodSub }), notified.get('prod-dev') ?? ''],
          ['test-dev', JSON.stringify({ origin: testOrigin, userId: b, session: 's2', subscription: testSub }), notified.get('test-dev') ?? ''],
        ];
        return Response.json({ result: [devices, '0', seenB, messages] });
      }
      throw Error('Unexpected redis command: ' + cmd[0]);
    }
    if (url.startsWith('https://web.push.apple.com/')) {
      sent.push(url);
      return new Response(null, { status: 201 });
    }
    throw Error('Unexpected outbound fetch: ' + url);
  });

  // First push notifies both origins even though a quiet booking message arrived after t1.
  const baseNow = Date.parse('2026-12-19T01:00:05.000Z');
  t.mock.timers.enable({ apis: ['Date'], now: baseNow });
  await notifyChat(cfg, '', { a, b, sender: a, timestamp: t1 });
  assert.deepEqual(sent.sort(), [prodSub.endpoint, testSub.endpoint].sort());
  assert.equal(notified.get('prod-dev'), `0:${baseNow}`);
  assert.equal(notified.get('test-dev'), `0:${baseNow}`);

  // Second notifiable message within 5 minutes while unread cursor is unchanged must NOT push again.
  t.mock.timers.tick(4 * 60 * 1000);
  const t3 = '2026-12-19T01:04:05.000Z';
  messages = [...messages, [a, t3, 1]];
  await notifyChat(cfg, '', { a, b, sender: a, timestamp: t3 });
  assert.equal(sent.length, 2);

  // Clicking notification on test origin clears only test-dev's latch.
  notified.delete('test-dev');
  await notifyChat(cfg, '', { a, b, sender: a, timestamp: t3 });
  assert.equal(sent.length, 3);
  assert.equal(sent[2], testSub.endpoint);

  // After 5 minutes from prod-dev's previous notification, a new message notifies prod-dev again (and skips recently-notified test-dev).
  t.mock.timers.tick(60 * 1000);
  const t4 = '2026-12-19T01:05:05.000Z';
  messages = [...messages, [a, t4, 1]];
  await notifyChat(cfg, '', { a, b, sender: a, timestamp: t4 });
  assert.equal(sent.length, 4);
  assert.equal(sent[3], prodSub.endpoint);

  // Advancing read cursor resets both devices immediately for subsequent messages.
  seenB = String(Date.parse(t4));
  const t5 = '2026-12-19T01:05:10.000Z';
  messages = [...messages, [a, t5, 1]];
  await notifyChat(cfg, '', { a, b, sender: a, timestamp: t5 });
  assert.equal(sent.length, 6);
});

const socket = process.env.TEST_REDIS_SOCKET;
test('foreground silence is scoped to one session and partial read receipts are monotonic', { skip: !socket }, async t => {
  const db = (...args: (string | number)[]) => JSON.parse(execFileSync('redis-cli',
    ['-2', '--json', '-s', socket!, ...args.map(String)], { encoding: 'utf8' }));
  const env = { UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'local' };
  const cfg = getUpstashConfig(env)!;
  const origin = 'https://ledger.invalid';
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  const room = chatRoomKey(a, b);
  for (const [id, partnerId] of [[a, b], [b, a]]) {
    db('SET', userKeyById(id), JSON.stringify({ id, username: id, partnerId }));
  }
  const devices = await Promise.all([a, b, b].map(async id => {
    const token = randomBytes(32).toString('base64url');
    const session = sessionKey(await sha256Hex(token));
    db('SET', session, JSON.stringify({ userId: id }));
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const p256dh = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
    const subscription = { endpoint: 'https://web.push.apple.com/' + crypto.randomUUID(),
      keys: { auth: randomBytes(16).toString('base64url'), p256dh } };
    const req = (path: string, body: unknown, tab = 'one') => new Request(origin + '/api/chat/' + path, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'x-client-id': tab, 'x-requested-with': 'fetch', cookie: 'daxi_session=' + id + '.' + token },
    });
    return { req, session, subscription };
  }));
  const [sender, phone, tablet] = devices;
  const deliveries: string[] = [];
  const tickets: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === cfg.url) return Response.json({ result: db(...JSON.parse(String(init.body))) });
    if (url === cfg.url + '/pipeline') return Response.json(JSON.parse(String(init.body)).map((cmd: string[]) => ({ result: db(...cmd) })));
    if (url === origin + '/api/internal/chat-push') {
      tickets.push(String(init.body));
      return new Response(null, { status: 204 });
    }
    if (url.startsWith('https://web.push.apple.com/')) {
      assert.equal(init.redirect, 'error');
      assert.equal((init.headers as Record<string, string>)['content-encoding'], 'aes128gcm');
      assert.ok(init.body instanceof Uint8Array && init.body.length > 100);
      deliveries.push(url);
      return new Response(null, { status: 201 });
    }
    throw Error('Unexpected outbound request');
  });
  for (const { req, subscription } of devices) {
    const key = await register({ env, request: req('push', { action: 'key' }) });
    assert.deepEqual(Object.keys(await key.json()), ['publicKey']);
    assert.equal((await register({ env, request: req('push', { action: 'enable', subscription }) })).status, 200);
  }
  const report = async (visible: boolean, seq: number, tab?: string) => {
    const res = await presence({ env, request: phone.req('presence', { visible, seq }, tab) });
    assert.equal(res.status, 200);
  };
  await report(true, 1);
  await report(true, 1, 'two');
  await report(false, 2, 'two');
  const jobs: Promise<unknown>[] = [];
  const res = await send({ env, request: sender.req('', { partnerId: b, text: '测试消息' }), waitUntil: p => jobs.push(p) });
  assert.equal(res.status, 201);
  await Promise.all(jobs);
  assert.equal(tickets.length, 1);
  assert.doesNotMatch(tickets[0], /测试消息/);
  const trigger = () => deliver({ env, request: new Request(origin + '/api/internal/chat-push', { method: 'POST', body: tickets[0] }) });
  assert.equal((await trigger()).status, 204);
  assert.equal((await trigger()).status, 403);
  assert.deepEqual(deliveries, [tablet.subscription.endpoint]);
  const first = Date.parse((await res.json()).message.createdAt);
  const second = new Date(first + 1).toISOString();
  db('RPUSH', room, JSON.stringify({ id: 'second', senderId: a, createdAt: second }));
  assert.equal(await markUpstashChatRead(cfg, b, a, first), first);
  assert.equal(await markUpstashChatRead(cfg, b, a, first - 1), first);
  await report(false, 3);
  await report(true, 2); // delayed heartbeat must not overwrite pagehide
  db('DEL', tablet.session);
  const job = { a, b, sender: a, timestamp: second };
  await notifyChat(cfg, origin, job);
  assert.deepEqual(deliveries, [tablet.subscription.endpoint, phone.subscription.endpoint]);
  assert.equal(await markUpstashChatRead(cfg, b, a, first + 1), first + 1);
  await notifyChat(cfg, origin, job);
  assert.equal(deliveries.length, 2);
  assert.equal(db('HLEN', room + ':push'), 2);
});
