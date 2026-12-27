import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { validateProfileChange } from '../src/types/profile.ts';
import { onRequestPost as profile } from '../edge-functions/api/auth/profile.ts';
import { onRequestPost as login } from '../edge-functions/api/auth/login.ts';
import { onRequestGet as bootstrap } from '../edge-functions/api/bootstrap.ts';
import {
  createUpstashSession, expensesHashKey, generatePairCodeForUser, getUserById, getUserByUsername,
  joinPairCodeForUser, registerUpstashUser, updateUpstashUserAvatar, userIdKeyByName,
} from '../edge-functions/_lib/upstashLedger.ts';

test('login handle and display name are independent edits', () => {
  for (const input of [{ nickname: ' ' }, { nickname: 'a\nb' }, { nickname: '@小猫' },
    { username: 'new' }, { username: 'a a', password: 'pw' }, { username: 'x', password: 'pw' },
    { nickname: '小猫', username: 'account' }]) {
    assert.ok('error' in validateProfileChange(input));
  }
  assert.deepEqual(validateProfileChange({ nickname: ' 小猫🐱 ' }), { nickname: '小猫🐱' });
  assert.deepEqual(validateProfileChange({ username: ' 小猫-99 ', password: ' pwd ' }),
    { username: '小猫-99', password: ' pwd ' });
});

const socket = process.env.TEST_REDIS_SOCKET;
test('profile writes require the owner, preserve pairing and cannot race the login index', { skip: !socket }, async t => {
  const cfg = { url: 'https://redis.invalid', token: 'local' };
  const env = { UPSTASH_REDIS_REST_URL: cfg.url, UPSTASH_REDIS_REST_TOKEN: cfg.token };
  const db = (...args: (string | number)[]) => JSON.parse(execFileSync('redis-cli',
    ['-2', '--json', '-s', socket!, ...args.map(String)], { encoding: 'utf8' }));
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url === cfg.url + '/pipeline') return Response.json(body.map((cmd: string[]) => ({ result: db(...cmd) })));
    assert.equal(url, cfg.url);
    return Response.json({ result: db(...body) });
  });
  const suffix = crypto.randomUUID().slice(0, 8);
  const password = 'test-credentials';
  async function setup(prefix: string) {
    const result = await registerUpstashUser(cfg, prefix + suffix, password);
    assert.ok(result.ok);
    const { user } = result;
    const token = await createUpstashSession(cfg, user);
    const cookie = 'daxi_session=' + user.id + '.' + token;
    function change(data: object, uid = user.id) {
      return profile({ env, request: new Request('https://app.invalid/api/auth/profile', {
        method: 'POST', body: JSON.stringify(data), headers: { cookie, 'x-requested-with': 'fetch', 'x-ledger-user': uid },
      }) });
    }
    return { user, cookie, change };
  }
  const a = await setup('alice'), b = await setup('bob');
  const code = await generatePairCodeForUser(cfg, b.user);
  assert.ok((await joinPairCodeForUser(cfg, a.user, code.code)).ok);
  db('HSET', expensesHashKey(a.user.id), 'e1', JSON.stringify({ id: 'e1', date: '2026-12-01', amount: 7, title: '奶茶' }));
  const username = 'new_' + suffix;
  assert.equal((await a.change({ nickname: '小满' }, b.user.id)).status, 401);
  assert.equal((await a.change({ username, password: 'incorrect' })).status, 403);
  assert.equal((await a.change({ username: b.user.username.toUpperCase(), password })).status, 409);
  assert.equal((await a.change({ username, password })).status, 200);
  const updated = await getUserById(cfg, a.user.id);
  assert.equal(updated?.nickname, a.user.username);
  assert.equal(await getUserByUsername(cfg, a.user.username), null);
  assert.equal((await getUserByUsername(cfg, username.toUpperCase()))?.id, a.user.id);
  const change = await a.change({ nickname: '小满' });
  assert.deepEqual(await change.json(), { user: { id: a.user.id, username, nickname: '小满', avatar: null } });
  const after = await updateUpstashUserAvatar(cfg, a.user, 'data:image/png;base64,AAAA');
  assert.equal(after.username, username);
  assert.equal(after.nickname, '小满');
  assert.equal(after.partnerId, b.user.id);
  const ledger = await bootstrap({ env, request: new Request('https://app.invalid/api/bootstrap', {
    headers: { cookie: b.cookie, 'x-ledger-sync': 'background' },
  }) });
  const data = await ledger.json();
  assert.equal(data.partner.nickname, '小满');
  assert.equal(data.expenses[0].ownerName, '小满');
  assert.equal(data.expenses[0].id, 'e1');
  const signIn = (username: string) => login({ env, request: new Request('https://app.invalid/api/auth/login', {
    method: 'POST', headers: { 'x-requested-with': 'fetch' }, body: JSON.stringify({ username, password }),
  }) });
  assert.equal((await signIn(a.user.username)).status, 401);
  assert.equal((await (await signIn(username)).json()).user.nickname, '小满');
  const target = 'shared' + suffix;
  const attempts = await Promise.all([a.change({ username: target, password }), b.change({ username: target, password })]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  for (const u of [a.user, b.user]) {
    const fresh = await getUserById(cfg, u.id);
    assert.equal(db('GET', userIdKeyByName(fresh!.normalizedUsername)), u.id);
  }
});
