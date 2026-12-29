import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test, { type TestContext } from 'node:test';
import { validatePasswordChange, validateProfileChange } from '../src/types/profile.ts';
import { onRequestPost as profile } from '../edge-functions/api/auth/profile.ts';
import { onRequestPost as changePassword } from '../edge-functions/api/auth/password.ts';
import { onRequestGet as chat } from '../edge-functions/api/chat.ts';
import { onRequestGet as me } from '../edge-functions/api/auth/me.ts';
import { onRequestPost as presence } from '../edge-functions/api/chat/presence.ts';
import { MemoryLedgerDatabase } from '../server/db.ts';
import { createSession } from '../server/auth.ts';
import { onRequestPost as login } from '../edge-functions/api/auth/login.ts';
import { onRequestGet as bootstrap } from '../edge-functions/api/bootstrap.ts';
import {
  createUpstashSession, expensesHashKey, generatePairCodeForUser, getUserById, getUserByUsername,
  joinPairCodeForUser, registerUpstashUser, sessionKey, sha256Hex, updateUpstashUserAvatar, userIdKeyByName,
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
function redisFixture(t: TestContext) {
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
  return { cfg, env, db };
}

test('password edits preserve spaces, reject invalid changes and ignore other fields', () => {
  const currentPassword = 'original';
  for (const newPassword of ['', null, 123456, '      ', 'short', 'a'.repeat(129), currentPassword]) {
    assert.ok('error' in validatePasswordChange({ currentPassword, newPassword }));
  }
  assert.ok('error' in validatePasswordChange({ newPassword: 'new password' }));
  const pair = { currentPassword, newPassword: ' pass ' };
  assert.deepEqual(validatePasswordChange({ ...pair, id: 'other', confirm: 'no' }), pair);
});

test('local password changes require a live session and rotate only the owner’s logins', async () => {
  const db = new MemoryLedgerDatabase();
  await db.createUser({ id: 'a', username: 'alice', normalizedUsername: 'alice', passwordHash: 'old' });
  for (const [tokenHash, userId] of [['phone', 'a'], ['tablet', 'a'], ['partner', 'b']]) {
    await db.createSession({ tokenHash, userId, username: userId, ttlSeconds: 300 });
  }
  const update = { id: 'a', tokenHash: 'phone', previousHash: 'old', nextHash: 'new',
    newTokenHash: 'fresh', expiresAt: new Date(Date.now() + 300000) };
  assert.equal(await db.changePassword({ ...update, tokenHash: 'partner' }), false);
  assert.equal(await db.changePassword({ ...update, previousHash: 'wrong' }), false);
  assert.equal(await db.changePassword(update), true);
  assert.equal((await db.findUserByNormalizedUsername('alice'))?.passwordHash, 'new');
  assert.equal(await db.findValidSession('phone'), null);
  assert.equal(await db.findValidSession('tablet'), null);
  assert.equal((await db.findValidSession('fresh'))?.userId, 'a');
  assert.equal((await db.findValidSession('partner'))?.userId, 'b');
  assert.equal(await createSession(db, { id: 'a', username: 'alice' }, 'old'), null);
});

test('password change replaces this cookie, rejects stale devices and preserves account data', { skip: !socket }, async t => {
  const { cfg, env, db } = redisFixture(t);
  const username = 'owner_' + crypto.randomUUID().slice(0, 8);
  const currentPassword = 'before-change';
  const newPassword = ' after-change ';
  const owner = await registerUpstashUser(cfg, username, currentPassword);
  const partner = await registerUpstashUser(cfg, username + '_b', currentPassword);
  assert.ok(owner.ok && partner.ok);
  const { user } = owner;
  const { user: otherUser } = partner;
  const code = await generatePairCodeForUser(cfg, otherUser);
  assert.ok((await joinPairCodeForUser(cfg, user, code.code)).ok);
  const before = await updateUpstashUserAvatar(cfg, user, 'data:image/png;base64,AAAA');
  const token = await createUpstashSession(cfg, user);
  const cookie = 'daxi_session=' + user.id + '.' + token;
  const other = 'daxi_session=' + user.id + '.' + await createUpstashSession(cfg, user);
  const currentKey = sessionKey(await sha256Hex(token));
  db('EXPIRE', currentKey, 300);
  function post(body: object, session = cookie, uid = user.id, ajax = 'fetch') {
    return { env, request: new Request('https://app.invalid/api/auth/password', {
      method: 'POST', headers: { cookie: session, 'x-requested-with': ajax, 'x-ledger-user': uid },
      body: JSON.stringify(body),
    }) };
  }
  function get(session: string) {
    return { env, request: new Request('https://app.invalid/api/chat?partnerId=' + otherUser.id,
      { headers: { cookie: session } }) };
  }
  const change = { currentPassword, newPassword };
  assert.equal((await changePassword(post(change, ''))).status, 401);
  assert.equal((await changePassword(post(change, cookie, otherUser.id))).status, 401);
  assert.equal((await changePassword(post(change, cookie, user.id, ''))).status, 403);
  assert.equal((await changePassword(post({ ...change, newPassword: 'short' }))).status, 400);
  assert.equal((await changePassword(post({ ...change, currentPassword: 'incorrect' }))).status, 403);
  assert.deepEqual(await getUserById(cfg, user.id), before);
  assert.equal((await chat(get(other))).status, 200);

  const result = await changePassword(post({ ...change, id: otherUser.id }));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { ok: true });
  const rotated = result.headers.get('set-cookie')!.split(';')[0];
  assert.notEqual(rotated, cookie);
  assert.match(result.headers.get('set-cookie')!, /HttpOnly/);
  assert.equal(db('EXISTS', currentKey), 0);
  const after = await getUserById(cfg, user.id);
  assert.ok(after?.sessionVersion && after.passwordHash !== before.passwordHash);
  assert.deepEqual(after, { ...before, passwordHash: after.passwordHash, sessionVersion: after.sessionVersion });
  assert.equal((await getUserById(cfg, otherUser.id))?.passwordHash, otherUser.passwordHash);
  assert.equal((await me(get(cookie))).status, 401);
  assert.equal((await me(get(rotated))).status, 200);
  assert.equal((await chat(get(rotated))).status, 200);
  assert.equal((await me(get(other))).status, 401);
  assert.equal((await chat(get(other))).status, 401);
  assert.equal((await changePassword(post(change, other))).status, 401);
  for (const session of [rotated, other]) {
    const ctx = post({ seq: 1, visible: true }, session);
    ctx.request.headers.set('x-client-id', 'tab-1');
    assert.equal((await presence(ctx)).status, session === other ? 401 : 200);
  }
  const signIn = (password: string) => login(post({ username, password }, ''));
  assert.equal((await signIn(currentPassword)).status, 401);
  const fresh = await signIn(newPassword);
  assert.equal(fresh.status, 200);
  const newCookie = fresh.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await me(get(newCookie))).status, 200);

  const attempts = await Promise.all(['second-change', 'competing-change'].map(next =>
    changePassword(post({ currentPassword: newPassword, newPassword: next }, rotated))));
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 401]);
  assert.equal((await me(get(newCookie))).status, 401);
});

test('profile writes require the owner, preserve pairing and cannot race the login index', { skip: !socket }, async t => {
  const { cfg, env, db } = redisFixture(t);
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
