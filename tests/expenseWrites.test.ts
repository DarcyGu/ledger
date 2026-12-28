import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequestPost } from '../edge-functions/api/expenses.ts';
import { indexKeys } from '../edge-functions/_lib/ledgerMonths.ts';
import { expensesHashKey, sessionKey, sha256Hex, userKeyById } from '../edge-functions/_lib/upstashLedger.ts';
import { ApiError, setRequestAccount, writeExpenseApi } from '../src/api/client.ts';
import type { Expense } from '../src/types/expense.ts';
import { isExpenseWrite, type ExpenseWrite } from '../src/types/expenseWrite.ts';
import { applyExpenseWrite, ExpenseOutbox, newExpense, operationId } from '../src/utils/expenseOutbox.ts';

function store() {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}
const item = { date: '2026-12-28', amount: 11, title: '鸡排', currency: 'CNY' } as const;
const edit = (id: string): ExpenseWrite => ({
  kind: 'update', date: item.date, id, operationId: operationId(),
  item: { ...item, amount: 12.5, title: '鸡排饭', currency: 'AUD' },
});
const remove = (id: string): ExpenseWrite => ({ kind: 'delete', date: item.date, id, operationId: operationId() });

test('edits made during create survive a stale refresh, lost acknowledgement, reload and account switch', () => {
  const storage = store();
  const queue = new ExpenseOutbox('a', storage);
  const create = newExpense(item, ['marker']);
  queue.enqueue(create);
  const update = edit(create.id);
  queue.enqueue(update);
  const partner: Expense = { id: 'marker', ...item, isMine: false };
  const base = [{ id: 'marker', ...item, title: '无消费', amount: 0 }, partner];
  assert.deepEqual(queue.project(base).map(x => x.title), ['鸡排', '鸡排饭']);
  assert.deepEqual(queue.project(base)[0], partner);
  assert.equal(new ExpenseOutbox('b', storage).pending.length, 0);
  const restored = new ExpenseOutbox('a', storage);
  assert.deepEqual(restored.pending.map(x => x.write), [create, update]);
  const snapshot = applyExpenseWrite(base, create, { ...item, id: create.id });
  assert.equal(restored.project(snapshot).length, 2);
  restored.finish(restored.pending[0].write);
  assert.equal(restored.project(snapshot)[1].amount, 12.5);
  assert.equal(restored.project(snapshot)[1].currency, 'AUD');
  assert.equal(restored.project(snapshot)[1].pendingSync, true);
  const again = new ExpenseOutbox('a', storage);
  assert.deepEqual(again.pending.map(x => x.write), [update]);
  assert.equal(again.project([])[0].title, '鸡排饭');
  again.enqueue(remove(create.id));
  assert.deepEqual(again.project(snapshot), [partner]);
  for (const entry of again.pending) again.finish(entry.write);
  assert.equal(storage.length, 0);
});

test('unavailable storage keeps unacknowledged input visible and marks it volatile', () => {
  const queue = new ExpenseOutbox('a', { ...store(), setItem() { throw Error('full'); } });
  queue.enqueue(newExpense(item, []));
  assert.equal(queue.pending[0].volatile, true);
  assert.equal(queue.project([])[0].amount, 11);
});

test('a conflict holds dependent changes but does not block another day', () => {
  const queue = new ExpenseOutbox('a', store());
  const change = edit('old');
  const followUp = remove('old');
  const other = newExpense({ ...item, date: '2026-12-27' }, []);
  for (const op of [change, followUp, other]) queue.enqueue(op);
  queue.setConflict(change, '原记录已变更或删除');
  assert.equal(queue.next, other);
  queue.finish(other);
  assert.equal(queue.next, undefined);
  queue.setConflict(change);
  assert.equal(queue.next, change);
  queue.finish(change);
  assert.equal(queue.next, followUp);
});

test('recovers only valid writes and verifies receipts against the original account and ID', async t => {
  const op = newExpense(item, []);
  assert.ok(isExpenseWrite(op));
  assert.equal(isExpenseWrite({ ...op, id: 'other' }), false);
  assert.equal(isExpenseWrite({ ...op, item: { ...item, amount: -1 } }), false);
  assert.equal(isExpenseWrite({ ...op, replaceIds: [op.id] }), false);
  assert.equal(isExpenseWrite({ ...op, item: { ...item, date: '2026-10-01' } }), false);
  const ids: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('x-ledger-user'), 'a');
    ids.push(JSON.parse(String(init.body)).write.operationId);
    if (ids.length === 1) throw Error('offline');
    if (ids.length === 2) return Response.json({ error: 'busy' }, { status: 503 });
    if (ids.length === 3) return Response.json({ operationId: 'other', expense: null });
    const expense = { ...item, id: op.id, isMine: true, userId: ids.length === 4 ? 'b' : 'a' };
    return Response.json({ operationId: op.operationId, expense });
  });
  setRequestAccount('b');
  try {
    for (const status of [0, 503, 0, 0]) {
      await assert.rejects(writeExpenseApi(op, 'a'), (error: ApiError) => error.status === status);
    }
    assert.equal((await writeExpenseApi(op, 'a'))?.id, op.id);
    assert.deepEqual(ids, Array(5).fill(op.operationId));
  } finally { setRequestAccount(null); }
});

const socket = process.env.TEST_REDIS_SOCKET;
test('EdgeOne writes are atomic, idempotent and scoped to the authenticated ledger and date', { skip: !socket }, async t => {
  const env = { UPSTASH_REDIS_REST_URL: 'https://test.invalid', UPSTASH_REDIS_REST_TOKEN: 'local' };
  const db = (...cmd: (string | number)[]) => JSON.parse(execFileSync('redis-cli',
    ['-2', '--json', '-s', socket!, ...cmd.map(String)], { encoding: 'utf8' }));
  const uid = crypto.randomUUID(), token = 'w'.repeat(43), base = expensesHashKey(uid);
  const [dates, cal] = indexKeys(base);
  const revision = () => db('HGET', cal, 'v2026-12');
  db('SET', userKeyById(uid), JSON.stringify({ id: uid, username: '阿青' }));
  db('SET', sessionKey(await sha256Hex(token)), JSON.stringify({ userId: uid }), 'EX', 7200);
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const cmd = JSON.parse(String(init.body));
    if (url === env.UPSTASH_REDIS_REST_URL + '/pipeline') return Response.json(cmd.map((c: string[]) => ({ result: db(...c) })));
    assert.equal(url, env.UPSTASH_REDIS_REST_URL);
    return Response.json({ result: db(...cmd) });
  });
  const post = async (write: ExpenseWrite, status = 200, actor: string = uid) => {
    const request = new Request('https://test.invalid/api/expenses', {
      method: 'POST', body: JSON.stringify({ write }),
      headers: { cookie: 'daxi_session=' + uid + '.' + token, 'x-requested-with': 'fetch', 'x-ledger-user': actor },
    });
    const result = await onRequestPost({ request, env });
    const json = await result.json();
    assert.equal(result.status, status, JSON.stringify(json));
    if (status === 200) assert.equal(json.operationId, write.operationId);
    return json.expense;
  };
  const create = newExpense(item, []);
  await post(create, 401, 'another');
  await post({ ...create, operationId: 'invalid' }, 400);
  const first = await post(create);
  assert.equal(first.id, create.id);
  assert.equal(first.userId, uid);
  assert.deepEqual(await post(create), first);
  assert.equal(revision(), '1');
  const update = edit(create.id);
  const updated = await post(update);
  assert.equal(updated.createdAt, first.createdAt);
  assert.equal(updated.currency, 'AUD');
  assert.equal(updated.title, '鸡排饭');
  assert.deepEqual(await post(create), updated);
  assert.deepEqual(await post(update), updated);
  assert.equal(revision(), '2');
  const second = newExpense(item, []);
  await post(second);
  assert.equal(db('HLEN', base), 2);
  const zero = { ...item, title: '无消费', amount: 0 };
  await post(newExpense(item, [create.id]), 409);
  await post(newExpense({ ...zero, date: '2026-12-29' }, [create.id]), 409);
  assert.equal(revision(), '3');
  const marker = newExpense(zero, [create.id, second.id]);
  await post(marker);
  assert.equal(revision(), '4');
  assert.equal(db('HLEN', base), 1);
  assert.equal(db('ZCARD', dates), 1);
  assert.equal(await post(update), null);
  assert.equal(await post(create), null);
  await post(edit(create.id), 409);
  const final = newExpense(item, [marker.id]);
  await post(final);
  assert.equal(db('HGET', base, marker.id), null);
  assert.equal(db('HLEN', base), 1);
  const del = remove(final.id);
  await post(del);
  await post(del);
  assert.equal(await post(final), null);
  assert.equal(db('HLEN', base), 0);
  assert.equal(db('ZCARD', dates), 0);
  assert.equal(db('HGET', cal, '2026-12'), '0');
  assert.equal(revision(), '6');
});
