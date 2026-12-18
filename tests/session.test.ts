import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequestGet as bootstrap } from '../edge-functions/api/bootstrap.ts';
import { onRequestGet as me } from '../edge-functions/api/auth/me.ts';
import { onRequestPost as login } from '../edge-functions/api/auth/login.ts';
import { onRequestPost as logout } from '../edge-functions/api/auth/logout.ts';
import {
  buildSetSessionCookie, hashPasswordPbkdf2, sha256Hex, type EdgeRequestContext,
} from '../edge-functions/_lib/upstashLedger.ts';
import { RENEW_BELOW_SECONDS, SESSION_TTL_SECONDS } from '../edge-functions/_lib/sessionPolicy.ts';

const env = { UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'test' };
const token = 't'.repeat(43);
const actor = { id: 'a', username: 'alice', partnerId: 'b', passwordHash: 'private' };
const other = { id: 'b', username: 'bob', partnerId: 'a' };
const visit = 'ledger:user:lastVerifiedAt:a';
const response = (result: unknown) => Response.json({ result });

function context(cookie = 'a.' + token, headers: Record<string, string> = {}) {
  const jobs: Promise<unknown>[] = [];
  const request = new Request('https://example.invalid/api/bootstrap', {
    headers: { cookie: 'daxi_session=' + cookie, ...headers },
  });
  return { request, env, jobs, waitUntil(job: Promise<unknown>) { jobs.push(job); } };
}

function batch(...values: unknown[]) {
  return Response.json(values.map(result => ({ result })));
}

test('a paired bootstrap needs two round trips even with a blocked visit write', { timeout: 3000 }, async t => {
  const seen: string[][] = [];
  const gate = Promise.withResolvers<Response>();
  const jobs: unknown[][] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const cmd = JSON.parse(String(init.body));
    if (url.endsWith('/pipeline')) {
      seen.push(cmd.map((item: string[]) => item[0]));
      if (seen.length === 1) return batch(JSON.stringify({ userId: 'a' }), JSON.stringify(actor), SESSION_TTL_SECONDS);
      return batch([], JSON.stringify(other), [], JSON.stringify({ name: '麻薯', coins: 200 }));
    }
    jobs.push(cmd);
    return gate.promise;
  });
  const ctx = context();
  const res = await bootstrap(ctx);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-ledger-user'), 'a');
  assert.equal(res.headers.get('x-ledger-partner'), 'b');
  const data = await res.json();
  assert.equal(data.pet.coins, 200);
  assert.equal(data.user.passwordHash, undefined);
  assert.deepEqual(seen, [['GET', 'GET', 'TTL'], ['HGETALL', 'GET', 'HGETALL', 'GET']]);
  assert.equal(ctx.jobs.length, 1);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0][0], 'EVAL');
  assert.equal(jobs[0][3], visit);
  assert.match(String(jobs[0][4]), /^\d{4}-\d{2}-\d{2}T.*Z$/);
  gate.reject(new Error('visit write unavailable'));
  await Promise.all(ctx.jobs);
});

test('renewal extends the existing key inside the second batch and never resurrects a revoked device', async t => {
  const key = 'ledger:session:' + await sha256Hex(token);
  let active = 1;
  const commands: unknown[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const cmd = JSON.parse(String(init.body));
    commands.push(cmd);
    return cmd[0][0] === 'GET'
      ? batch(JSON.stringify({ userId: 'a' }), JSON.stringify({ ...actor, partnerId: null }), RENEW_BELOW_SECONDS)
      : batch([], active);
  });
  const silent = () => context('a.' + token, { 'x-ledger-sync': 'background' });
  const ctx = silent();
  const res = await bootstrap(ctx);
  assert.equal(ctx.jobs.length, 0);
  assert.equal(res.headers.get('set-cookie'), buildSetSessionCookie(ctx.request, token, false, 'a'));
  assert.match(res.headers.get('set-cookie')!, /HttpOnly; Max-Age=31536000; Secure/);
  assert.deepEqual(commands[1], [['HGETALL', 'ledger:expenses:a'], ['EXPIRE', key, SESSION_TTL_SECONDS]]);
  active = 0;
  const revoked = await bootstrap(silent());
  assert.equal(revoked.status, 401);
  assert.equal(revoked.headers.get('set-cookie'), null);
});

test('invalid sessions and upstream errors never count as verified visits', async t => {
  const ctx = context();
  let reply = batch(null, JSON.stringify(actor), -2);
  t.mock.method(globalThis, 'fetch', async () => reply);
  assert.equal((await bootstrap(ctx)).status, 401);
  reply = batch(JSON.stringify({ userId: 'wrong' }), JSON.stringify(actor), 3600);
  assert.equal((await bootstrap(ctx)).status, 401);
  reply = Response.json([{ error: 'unavailable' }, { result: null }, { result: -2 }]);
  assert.equal((await bootstrap(ctx)).status, 503);
  assert.equal(ctx.jobs.length, 0);
});

test('a stale tab cannot use a different account or regain access to unpaired expenses', async t => {
  const stale = context('a.' + token, { 'x-ledger-user': 'b' });
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const cmd = JSON.parse(String(init.body));
    return cmd[0][0] === 'GET'
      ? batch(JSON.stringify({ userId: 'a' }), JSON.stringify(actor), SESSION_TTL_SECONDS)
      : batch([], JSON.stringify({ ...other, partnerId: 'c' }),
        ['id', JSON.stringify({ id: 'id', date: '2026-07-01', amount: 20 })], JSON.stringify({ name: '麻薯', coins: 100 }));
  });
  assert.equal((await bootstrap(stale)).status, 401);
  const ctx = context('a.' + token, { 'x-ledger-sync': 'background' });
  const res = await bootstrap(ctx);
  const data = await res.json();
  assert.equal(data.partner, null);
  assert.deepEqual(data.expenses, []);
  assert.equal(data.pet, null);
  assert.equal(ctx.jobs.length, 0);
});

test('legacy cookie upgrades on bootstrap and explicit verification also records a visit', async t => {
  const events: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const cmd = JSON.parse(String(init.body));
    if (cmd[0] === 'GET') return response(JSON.stringify({ ...actor, partnerId: null }));
    if (cmd[0] === 'EVAL') { events.push(cmd[3]); return response(1); }
    if (cmd[0][0] === 'HGETALL') return batch([], 1);
    if (cmd.length === 1) return batch(JSON.stringify({ userId: 'a' }));
    return batch(JSON.stringify({ userId: 'a' }), 2000);
  });
  const ctx = context(token);
  const res = await bootstrap(ctx);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie')!, /daxi_session=a\./);
  assert.equal((await me(ctx)).status, 200);
  await Promise.all(ctx.jobs);
  assert.deepEqual(events, [visit, visit]);
});

test('login keeps the secret in the HttpOnly cookie, logout revokes only that key', async t => {
  const hash = await hashPasswordPbkdf2('test-secret');
  const seen: unknown[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const cmd = JSON.parse(String(init.body));
    seen.push(cmd);
    if (cmd[0] !== 'GET') return response(1);
    return response(cmd[1].includes(':name:') ? 'a' : JSON.stringify({ ...actor, partnerId: null, passwordHash: hash }));
  });
  const ctx: EdgeRequestContext = {
    ...context(),
    request: new Request('https://example.invalid/api/auth/login', {
      method: 'POST', headers: { 'x-requested-with': 'fetch' },
      body: JSON.stringify({ username: actor.username, password: 'test-secret' }),
    }),
  };
  const res = await login(ctx);
  assert.equal(res.status, 200);
  assert.equal('token' in await res.json(), false);
  const setCookie = res.headers.get('set-cookie')!;
  const cookie = setCookie.split(';')[0];
  assert.match(cookie, /^daxi_session=a\.[\w-]{43}$/);
  assert.match(setCookie, /HttpOnly; Max-Age=31536000; Secure; SameSite=None; Partitioned/);
  const proxiedCookie = buildSetSessionCookie(
    new Request('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-proto': 'https, http', origin: 'https://ais-dev.example.invalid' },
    }),
    token,
    false,
    'a',
  );
  assert.match(proxiedCookie, /Secure; SameSite=None; Partitioned/);
  assert.equal(seen[2][4], SESSION_TTL_SECONDS);
  assert.equal(seen[3][3], visit);
  const out = await logout({
    env, request: new Request('https://example.invalid/api/auth/logout', {
      method: 'POST', headers: { cookie, 'x-requested-with': 'fetch' },
    }),
  });
  assert.match(out.headers.get('set-cookie')!, /Max-Age=0; Secure; SameSite=None; Partitioned/);
  assert.deepEqual(seen.at(-1), ['DEL', seen[2][1]]);
});
