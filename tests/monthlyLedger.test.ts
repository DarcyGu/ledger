import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequestGet as bootstrap } from '../edge-functions/api/bootstrap.ts';
import { onRequestGet as expenses } from '../edge-functions/api/expenses.ts';
import { backfillMonths, expenseMutation, indexKeys, requestedMonths } from '../edge-functions/_lib/ledgerMonths.ts';
import { expensesHashKey, sessionKey, sha256Hex, userKeyById } from '../edge-functions/_lib/upstashLedger.ts';
import type { LedgerWindow, LedgerRequest, OwnerCalendar } from '../src/types/ledgerWindow.ts';
import type { BootstrapResponse } from '../src/api/client.ts';
import {
  adjacentMonths, ledgerRequest, mergeWindow, needsMonth, petMonths, reportMonths, searchMonths, streakDay,
} from '../src/utils/monthlyLedger.ts';
import { computePartnerStreak } from '../src/utils/streak.ts';

const calendar = (days: Record<string, number> = {}): OwnerCalendar =>
  ({ days, epoch: 'version', revisions: {}, patches: {} });

test('month planning includes yesterday at year rollover, adjacent pages and both report ranges', () => {
  assert.deepEqual(petMonths('2027-01-01'), ['2027-01', '2026-12']);
  assert.deepEqual(petMonths('2027-01-02'), ['2027-01']);
  assert.deepEqual(adjacentMonths('2027-01'), ['2026-12', '2027-02', '2026-11', '2027-03']);
  const page = { months: ['2027-01'], owners: {
    a: calendar({ '2027-01': 1, '2026-11': 1 }), b: calendar({ '2026-01': 1, '2026-12': 1, '2025-05': 1 }),
  } };
  assert.deepEqual(reportMonths(page, { mode: 'year' }, '2027-01-19').sort(), ['2026-01', '2027-01']);
  // The axis extends to Sunday in January, but only December data is needed on Wednesday.
  assert.deepEqual(reportMonths(page, { mode: 'week' }, '2026-12-30'), ['2026-12']);
  assert.deepEqual(searchMonths(page, 'a'), ['2027-01', '2026-11']);
  assert.deepEqual(searchMonths(page, 'b'), ['2026-12', '2026-01', '2025-05']);
  assert.deepEqual(searchMonths(page, 'missing'), []);
  assert.deepEqual(reportMonths(page, { mode: 'custom', start: '2026-12-01', end: '2026-12-31' }, '2027-01-19').sort(),
    ['2026-11', '2026-12']);
  assert.equal(needsMonth(page, '2026-01'), true);
  assert.equal(needsMonth(page, '2026-05'), false);
  assert.equal(needsMonth(page, '2027-01'), false);
  assert.equal(requestedMonths(new Request('https://test.invalid', { headers: {
    'x-ledger-window': JSON.stringify({ months: ['2026-13'] }),
  } })), undefined);
});

test('streak bridges unloaded months, but a loaded deletion takes precedence over the day mask', () => {
  const days = { '2026-11': 2 ** 29, '2026-12': 2 ** 31 - 1, '2027-01': 1 };
  const page = { months: ['2027-01'], owners: { a: calendar(days), b: calendar(days) } };
  const rows = [true, false].map(isMine => ({ id: 'e', date: '2027-01-01', title: '无消费', amount: 0, isMine }));
  const fromCache = (date: string) => streakDay(page, date);
  assert.deepEqual(computePartnerStreak(rows, '2027-01-01', fromCache), { status: 'active', days: 33 });
  assert.deepEqual(computePartnerStreak(rows.slice(1), '2027-01-01', fromCache), { status: 'pending', days: 32 });
});

test('patches are owner scoped, preserve pending local values and evict only stale historical months', () => {
  const page: LedgerWindow = { months: ['2026-10', '2026-11', '2026-12'],
    owners: { a: calendar(), b: calendar() } };
  const rows = ['a', 'b'].flatMap(userId => page.months.map(month =>
    ({ userId, id: month, date: month + '-09', title: '菜', amount: 2 })));
  const old = { scope: 'a:b', rows, page };
  const request = ledgerRequest(['2026-12'], page);
  const incoming = structuredClone(page);
  incoming.months = request.months;
  incoming.owners.a.patches['2026-12'] = [];
  incoming.owners.b.patches['2026-12'] = ['2026-12'];
  incoming.owners.b.revisions = { '2026-12': 1, '2026-11': 2 };
  incoming.owners.b.days['2026-11'] = 1;
  const next = mergeWindow(old, 'a:b', incoming, [], request)!;
  assert.equal(needsMonth(next.book.page, '2026-11'), true);
  assert.deepEqual(next.book.rows.map(x => x.userId + x.id), ['a2026-10', 'a2026-12', 'b2026-10']);
  assert.equal(next.merge(rows.map(x => ({ ...x, amount: 8 })))[1].amount, 8);
  assert.equal(mergeWindow(old, 'c:b', incoming, [], request), null);
  assert.equal(mergeWindow(old, 'a:b', incoming, [], { months: request.months }), null);
});

const socket = process.env.TEST_REDIS_SOCKET;
const db = (...cmd: (string | number)[]) => JSON.parse(execFileSync('redis-cli',
  ['-2', '--json', '-s', socket!, ...cmd.map(String)], { encoding: 'utf8' }));

test('indexed bootstrap preserves the original hash, two auth batches, deltas, pairing and legacy reads',
  { skip: !socket }, async t => {
    const env = { UPSTASH_REDIS_REST_URL: 'https://test.invalid', UPSTASH_REDIS_REST_TOKEN: 'local' };
    const uid = crypto.randomUUID(), pid = crypto.randomUUID(), token = 'm'.repeat(43);
    const base = expensesHashKey(uid), other = expensesHashKey(pid);
    const actor = { id: uid, username: '阿青', partnerId: pid };
    db('SET', userKeyById(uid), JSON.stringify(actor));
    db('SET', userKeyById(pid), JSON.stringify({ id: pid, username: '小满', partnerId: uid }));
    db('SET', sessionKey(await sha256Hex(token)), JSON.stringify({ userId: uid }), 'EX', 7200);
    const bill = (id: string, date: string, amount = 1) =>
      [id, JSON.stringify({ id, date, title: amount ? '饭' : '无消费', amount, currency: 'AUD' })];
    const old = Array.from({ length: 600 }, (_, n) => bill('old' + n, '2026-04-30')).flat();
    db('HSET', base, ...old, ...bill('x', '2026-12-31'), ...bill('y', '2027-01-01', 0));
    db('HSET', other, ...bill('z', '2026-12-31'));
    const before = db('HGETALL', base);
    const batches: string[][][] = [];
    const jobs: Promise<unknown>[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      const cmd = JSON.parse(String(init.body));
      if (url === env.UPSTASH_REDIS_REST_URL + '/pipeline') {
        batches.push(cmd);
        return Response.json(cmd.map((c: string[]) => ({ result: db(...c) })));
      }
      assert.equal(url, env.UPSTASH_REDIS_REST_URL);
      return Response.json({ result: db(...cmd) });
    });
    const read = async (query?: LedgerRequest, handler = bootstrap): Promise<BootstrapResponse> => {
      const request = new Request('https://test.invalid/api/bootstrap', { headers: {
        cookie: 'daxi_session=' + uid + '.' + token, 'x-ledger-sync': 'background',
        ...(query && { 'x-ledger-window': JSON.stringify(query) }),
      } });
      const result = await handler({ request, env, waitUntil: job => jobs.push(job) });
      assert.equal(result.status, 200);
      return result.json();
    };
    const months = petMonths('2027-01-01');
    const first = await read({ months });
    assert.ok(first.page!.owners[uid].epoch);
    assert.equal(first.expenses.length, 3);
    await Promise.all(jobs);
    assert.equal(db('ZCARD', indexKeys(base)[0]), 602);
    assert.deepEqual(db('HGETALL', base), before);
    batches.length = 0;
    const warm = await read({ months });
    assert.equal(batches.length, 2);
    assert.deepEqual(batches[1].slice(0, 4).map(c => c[0]), ['EVAL', 'GET', 'EVAL', 'GET']);
    assert.equal(warm.page!.owners[uid].days['2026-12'], 2 ** 30);
    assert.deepEqual(warm.expenses, first.expenses);
    assert.deepEqual(warm.page, first.page);
    const request = ledgerRequest(months, warm.page);
    assert.deepEqual((await read(request, expenses)).expenses, []);
    db(...expenseMutation(other, bill('z', '2026-12-31', 7)));
    const update = await read(request);
    assert.deepEqual(update.expenses.map(e => [e.id, e.amount, e.currency]), [['z', 7, 'AUD']]);
    assert.deepEqual(update.page!.owners[pid].patches['2026-12'], ['z']);
    db(...expenseMutation(base, bill('x', '2027-01-01', 5)));
    const moved = await read(ledgerRequest(months, update.page));
    assert.deepEqual(moved.page!.owners[uid].patches['2026-12'], ['x']);
    assert.deepEqual(moved.expenses.map(e => e.date), ['2027-01-01']);
    db(...expenseMutation(base, [], 'x'));
    const removed = await read(ledgerRequest(months, moved.page));
    assert.deepEqual(removed.expenses, []);
    assert.deepEqual(removed.page!.owners[uid].patches['2027-01'], ['x']);
    assert.equal(removed.page!.owners[uid].days['2027-01'], 1);
    db(...expenseMutation(base, [...bill('1', '2027-01-15'), ...bill('2', '2027-01-16')]));
    db(...expenseMutation(base, [], 'y'));
    const behind = await read(ledgerRequest(months, removed.page));
    assert.deepEqual(behind.expenses.map(e => e.id), ['1', '2']);
    assert.equal(behind.page!.owners[uid].patches['2027-01'], undefined);
    assert.equal((await read()).expenses.length, 603);
    db('SET', userKeyById(pid), JSON.stringify({ id: pid, username: '小满' }));
    const detached = await read({ months });
    assert.equal(detached.partner, null);
    assert.deepEqual(Object.keys(detached.page!.owners), [uid]);
    assert.equal(detached.expenses.length, 2);
  });

test('backfill resumes after concurrent edits, deletes and new records without resurrecting a row',
  { skip: !socket }, () => {
    const base = expensesHashKey(crypto.randomUUID());
    const bill = (id: string, date = '2025-02-01') => [id, JSON.stringify({ id, date })];
    db('HSET', base, ...Array.from({ length: 800 }, (_, i) => bill('bill' + i)).flat());
    const step = () => db('EVAL', backfillMonths, 4, base, ...indexKeys(base), 'test');
    assert.equal(step(), 1);
    db(...expenseMutation(base, [...bill('bill1', '2025-06-03'), ...bill('extra')], 'bill2'));
    while (step()) { /* remaining batches */ }
    const [dates, cal] = indexKeys(base);
    assert.equal(db('HLEN', base), 800);
    assert.equal(db('ZCARD', dates), 800);
    assert.equal(db('ZSCORE', dates, 'bill2'), null);
    assert.equal(db('ZSCORE', dates, 'bill1'), '20250603');
    assert.equal(db('HGET', cal, '2025-06'), '4');
    assert.equal(db('HGET', cal, 'v2025-02'), '1');
  });
