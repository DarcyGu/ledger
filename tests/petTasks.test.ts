import { expenseMutation } from '../edge-functions/_lib/ledgerMonths.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_PET_RULES, MAX_ACTION_HISTORY, sanitizePetCoinLedgerEntry, sanitizeSharedPetState, shiftUtcDateKey,
  type PetFoodId, type SharedPetState,
} from '../edge-functions/_lib/petConfig.ts';
import { applyFeedPet, applyPetTasks, assertPetCoinChange } from '../edge-functions/_lib/petLogic.ts';
import { expensesHashKey, petCoinLedgerKey, petRoomKey, sessionKey, sha256Hex, userKeyById } from '../edge-functions/_lib/upstashLedger.ts';
import { petRequest } from './petRequestFixture.ts';
import { handlePetRequest } from '../edge-functions/_lib/petRequest.ts';
import { petTasksApi } from '../src/api/client.ts';
import { petActivity, todaysServings } from '../src/utils/petActivity.ts';
import { formatDateKey } from '../src/utils/date.ts';
import { PetBowl } from '../src/components/PetFeeding.tsx';

const a = { id: 'a', username: '阿青' };
const b = { id: 'b', username: '小满' };
const today = () => new Date().toISOString().slice(0, 10);
const clock = () => ({ todayKey: today(), timezoneOffset: 0 });
const room = () => sanitizeSharedPetState({ name: '麻薯', coins: 500, budgetsByUser: { a: 100 } })!;
const claim = (...rewards: string[]) => ({ op: 'claim', rewards, ...clock() });

test('daily tasks are independent, verified, claimed once and survive history eviction', () => {
  assert.equal(MAX_ACTION_HISTORY, 20);
  const task = (pet: SharedPetState, op: string) => applyPetTasks(pet, a, [], { op, ...clock() });
  const touch = task(room(), 'touch');
  assert.ok(touch.ok);
  assert.equal(touch.pet.coins, 500);
  assert.equal(task(touch.pet, 'touch').ok, false);
  assert.equal(task(touch.pet, 'record').ok, false);
  for (const rewards of [['touch', 'touch'], ['touch', 'feed'], ['fake'], ['record'], ['yesterday']]) {
    assert.equal(applyPetTasks(touch.pet, a, [], claim(...rewards)).ok, false);
  }
  assert.equal(applyPetTasks(touch.pet, b, [], claim('touch')).ok, false);
  const bill = { date: today(), title: '午餐', amount: 23 };
  const record = applyPetTasks(touch.pet, a, [bill], { op: 'record', ...clock() });
  assert.ok(record.ok);
  assert.equal(record.pet.lastAction?.summary, '完成了今日记账');
  let pet = record.pet;
  for (let i = 0; i < 22; i++) {
    const fed = applyFeedPet(pet, i % 2 ? a : b);
    assert.ok(fed.ok);
    pet = sanitizeSharedPetState(JSON.parse(JSON.stringify(fed.pet)))!;
  }
  assert.equal(pet.actionHistory.length, 20);
  assert.ok(pet.actionHistory.every(e => e.feedCount === 1));
  const paid = applyPetTasks(pet, a, [], claim('touch', 'feed', 'record'));
  assert.ok(paid.ok);
  assert.equal(paid.earnedCoins, 50);
  assert.equal(paid.pet.actionHistory.length, 20);
  assert.equal(paid.pet.coins, 330);
  assertPetCoinChange(pet.coins, paid.pet.coins, paid.coinEntries);
  assert.throws(() => assertPetCoinChange(pet.coins, paid.pet.coins, paid.coinEntries.slice(1)));
  assert.equal(applyPetTasks(sanitizeSharedPetState(paid.pet), a, [], claim('touch')).ok, false);
  assert.ok(applyPetTasks(paid.pet, b, [], claim('feed')).ok);
});

test('the shared bowl combines identical portions and separates different foods', () => {
  const bowl = (...servings: PetFoodId[]) =>
    renderToStaticMarkup(createElement(PetBowl, { servings }));
  assert.doesNotMatch(bowl(), /<img/);
  assert.equal(bowl('salmon', 'salmon'), bowl('salmon'));
  const mixed = bowl('kibble', 'chicken');
  assert.match(mixed, /data-double="true"/);
  assert.match(mixed, /<img[^>]*kibble\.webp.*<img[^>]*chicken\.webp/);
});

test('the bowl keeps only the last serving from each person, even after history eviction', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 31, 23, 59, 59).getTime() });
  const localToday = () => formatDateKey(new Date());
  const bowl = (pet: SharedPetState) => todaysServings(pet, a.id, b.id, localToday());
  const feed = (pet: SharedPetState, actor: typeof a, foodId: string, expectedCost: number) => {
    const result = applyFeedPet(pet, actor, { ...clock(), foodId, expectedCost });
    assert.ok(result.ok);
    assert.equal(result.gainedExp, expectedCost);
    assert.equal(result.spentCoins, expectedCost);
    assert.equal(sanitizePetCoinLedgerEntry(result.coinEntry)?.foodId, foodId);
    return sanitizeSharedPetState(JSON.parse(JSON.stringify(result.pet)))!;
  };
  assert.deepEqual(bowl(room()), []);
  const first = feed(room(), a, 'kibble', 10);
  const paid = applyPetTasks(first, a, [], claim('feed'));
  assert.ok(paid.ok);
  const changed = feed(paid.pet, a, 'chicken', 15);
  assert.deepEqual(bowl(changed), [{ uid: 'a', foodId: 'chicken' }]);
  assert.deepEqual(changed.actionHistory.map(e => [e.foodId, e.reward]), [['chicken', undefined], ['kibble', 20]]);
  assert.equal(changed.coins, 495);
  assert.equal(changed.dailyTasksByUser?.a[today()].feed, 'claimed');
  assert.equal(changed.dailyTasksByUser?.b?.[today()]?.feed, undefined);
  let pet = changed;
  for (let i = 0; i <= MAX_ACTION_HISTORY; i++) {
    pet = i % 2 ? feed(pet, b, 'kibble', 10) : feed(pet, b, 'salmon', 20);
  }
  assert.ok(pet.actionHistory.every(entry => entry.actorId === b.id));
  assert.equal(pet.dailyTasksByUser?.b[today()].feed, 'done');
  assert.deepEqual(bowl(pet), [{ uid: 'a', foodId: 'chicken' }, { uid: 'b', foodId: 'salmon' }]);
  t.mock.timers.tick(1000);
  assert.deepEqual(bowl(pet), []);
  assert.deepEqual(bowl(feed(pet, b, 'kibble', 10)), [{ uid: 'b', foodId: 'kibble' }]);
});

test('feeding checks the selected price, balance and food before charging', () => {
  for (const params of [
    { foodId: 'unknown', expectedCost: 10 }, { foodId: null }, { foodId: 'salmon' },
    { foodId: 'salmon', expectedCost: 10 }, { foodId: 'kibble', expectedCost: 20 },
  ]) assert.equal(applyFeedPet(room(), a, { ...clock(), ...params }).ok, false);
  const params = { ...clock(), foodId: 'salmon', expectedCost: 20 };
  assert.equal(applyFeedPet({ ...room(), coins: 19 }, a, params).ok, false);
  const rules = { ...DEFAULT_PET_RULES, feedCostCoins: 15, feedGainExp: 12 };
  assert.equal(applyFeedPet(room(), a, params, rules).ok, false);
  const result = applyFeedPet(room(), a, { ...params, expectedCost: 30 }, rules);
  assert.ok(result.ok);
  assert.equal(result.gainedExp, 24);
  assert.equal(result.pet.coins, 470);
});

test('a grouped feed shows the actual debits alongside just one collected reward', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-28T08:00:00Z') });
  const fed = applyFeedPet(room(), a, clock());
  assert.ok(fed.ok);
  const initial = petActivity(fed.pet.actionHistory[0]);
  assert.equal(initial.coinDelta, -10);
  assert.equal(initial.taskBonus, undefined);
  const second = applyFeedPet(sanitizeSharedPetState(fed.pet), a, clock(), { ...DEFAULT_PET_RULES, feedCostCoins: 15 });
  assert.ok(second.ok);
  const paid = applyPetTasks(sanitizeSharedPetState(second.pet), a, [], claim('feed'));
  assert.ok(paid.ok);
  const saved = sanitizeSharedPetState(JSON.parse(JSON.stringify(paid.pet)))!;
  assert.equal(saved.actionHistory.length, 1);
  const merged = petActivity(saved.actionHistory[0]);
  assert.equal(merged.coinDelta, -25);
  assert.equal(merged.taskBonus, 20);
  assert.equal(saved.coins, 495);
  assertPetCoinChange(500, saved.coins, [fed.coinEntry, second.coinEntry, ...paid.coinEntries]);
  t.mock.timers.tick(60_001);
  const later = applyFeedPet(saved, a, clock());
  assert.ok(later.ok);
  assert.deepEqual(later.pet.actionHistory.map(petActivity).map(e => [e.coinDelta, e.taskBonus]),
    [[-10, undefined], [-25, 20]]);
});

test('local midnight in Sydney and China, feed merging and stale dates', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:59:50Z') });
  const syd = { timezoneOffset: -660, todayKey: '2026-12-31' };
  const china = { timezoneOffset: -480, todayKey: '2026-12-31' };
  const fed = applyFeedPet(room(), a, syd);
  assert.ok(fed.ok);
  const paid = applyPetTasks(fed.pet, a, [], { ...claim('feed'), ...syd });
  assert.ok(paid.ok);
  const next = applyFeedPet(paid.pet, a, syd);
  assert.ok(next.ok);
  assert.equal(next.pet.actionHistory.length, 1);
  assert.equal(next.pet.lastAction?.feedCount, 2);
  assert.equal(next.pet.lastAction?.spentCoins, 20);
  assert.equal(next.pet.lastAction?.reward, 20);
  assert.equal(next.pet.coins, 500);
  t.mock.timers.tick(11_000);
  assert.equal(applyFeedPet(next.pet, a, syd).ok, false);
  const fresh = applyFeedPet(next.pet, a, { ...syd, todayKey: '2027-01-01' });
  assert.ok(fresh.ok);
  assert.equal(fresh.pet.actionHistory.length, 2);
  assert.equal(fresh.pet.lastAction?.reward, undefined);
  assert.equal(fresh.pet.lastAction?.spentCoins, 10);
  const partner = applyFeedPet(fresh.pet, b, china);
  assert.ok(partner.ok);
  assert.equal(partner.pet.dailyTasksByUser?.b['2026-12-31'].feed, 'done');
  assert.equal(partner.pet.dailyTasksByUser?.a['2027-01-01'].feed, 'done');
  assert.equal(applyPetTasks(partner.pet, a, [], { ...claim('feed'), ...china }).ok, false);
  t.mock.timers.tick(60_001);
  const separate = applyFeedPet(partner.pet, b, china);
  assert.ok(separate.ok);
  assert.equal(separate.pet.actionHistory.length, 4);
});

const socket = process.env.TEST_REDIS_SOCKET;
const db = (...args: (string | number)[]) => JSON.parse(execFileSync('redis-cli',
  ['-2', '-n', '12', '--json', '-s', socket!, ...args.map(String)], { encoding: 'utf8' }));

test('manual retry after a gateway timeout replays the record reward receipt without paying twice', { skip: !socket }, async t => {
  const ctx = { userId: 'one', partnerId: 'two', revision: 7 };
  const token = 'r'.repeat(43);
  const day = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const progress = { touch: 'claimed', feed: 'claimed', record: 'done' };
  const key = petRoomKey(ctx.userId, ctx.partnerId);
  const ledger = petCoinLedgerKey(ctx.userId, ctx.partnerId);
  db('SET', sessionKey(await sha256Hex(token)), JSON.stringify({ userId: ctx.userId }));
  for (const [id, partnerId] of [['one', 'two'], ['two', 'one']]) {
    db('SET', userKeyById(id), JSON.stringify({ id, username: id, partnerId }));
  }
  db('SET', key, JSON.stringify({ ...room(), revision: 7, coins: 614, dailyTasksByUser: { one: { [day]: progress } } }));
  const before = db('LLEN', ledger);
  const env = { UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'local' };
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === env.UPSTASH_REDIS_REST_URL) return Response.json({ result: db(...JSON.parse(String(init.body))) });
    assert.equal(url, '/api/pet/tasks');
    const headers = new Headers(init.headers);
    headers.set('cookie', 'daxi_session=one.' + token);
    const request = new Request('https://example.invalid' + url, { ...init, headers });
    const response = await handlePetRequest({ request, env }, 'tasks');
    assert.equal(response.status, 200);
    if (++attempts === 1) return new Response('Gateway Timeout', { status: 504 });
    return response;
  });
  const claim = () => petTasksApi({ op: 'claim', rewards: ['record'], todayKey: day }, ctx);
  await assert.rejects(claim, { status: 504, message: '请求超时，请稍后重试' });
  assert.equal(attempts, 1);
  const result = await claim();
  assert.equal(attempts, 2);
  assert.equal(result.earnedCoins, 20);
  assert.equal(result.pet?.dailyTasksByUser?.one[day].record, 'claimed');
  assert.equal(result.pet?.coins, 634);
  assert.equal(JSON.parse(db('GET', key)).revision, 8);
  assert.equal(db('LLEN', ledger), before + 1);
  assert.equal(JSON.parse(db('LINDEX', ledger, 0)).taskId, 'record');
});

test('Redis verifies own expense and atomically appends one receipt per reward on concurrent collection', { skip: !socket }, async t => {
  const key = petRoomKey(a.id, b.id);
  const coins = petCoinLedgerKey(a.id, b.id);
  db('SET', sessionKey(await sha256Hex('x'.repeat(43))), JSON.stringify({ userId: a.id }));
  db('SET', userKeyById(a.id), JSON.stringify({ ...a, partnerId: b.id }));
  db('SET', userKeyById(b.id), JSON.stringify({ ...b, partnerId: a.id }));
  db('SET', key, JSON.stringify(room()));
  const yesterday = shiftUtcDateKey(today(), -1);
  const bill = JSON.stringify({ id: 'day', date: today(), title: '无消费', amount: 0 });
  db('HSET', expensesHashKey(b.id), 'day', bill);
  db('HSET', expensesHashKey(a.id), 'old', JSON.stringify({ id: 'old', date: yesterday, title: '面', amount: 10 }));
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) =>
    Response.json({ result: db(...JSON.parse(String(init.body))) }));
  const record = { ...clock(), op: 'record', expenseId: 'day' };
  assert.equal((await petRequest('tasks', record)).status, 400);
  assert.equal((await petRequest('tasks', { ...record, expenseId: 'old' })).status, 400);
  db(...expenseMutation(expensesHashKey(a.id), ['day', bill]));
  assert.ok((await petRequest('tasks', record)).ok);
  assert.ok((await petRequest('tasks', { op: 'touch', ...clock() })).ok);
  assert.ok((await petRequest('feed', clock())).ok);
  const request = () => petRequest('tasks', claim('touch', 'feed', 'record', 'yesterday'));
  const results = await Promise.all([request(), request()]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal((await request()).status, 409);
  const pet = sanitizeSharedPetState(JSON.parse(db('GET', key)))!;
  assert.equal(pet.coins, 630);
  assert.equal(pet.actionHistory.length, 4);
  assert.equal(pet.actionHistory[3].summary, '完成了无消费打卡');
  assert.deepEqual(pet.actionHistory.map(a => a.reward), [90, 20, 10, 20]);
  const rows: string[] = db('LRANGE', coins, 0, -1);
  const entries = rows.reverse().map(raw => {
    const entry = sanitizePetCoinLedgerEntry(JSON.parse(raw));
    assert.ok(entry);
    return entry;
  });
  assert.deepEqual(entries.map(e => e.taskId ?? e.type), ['feed', 'touch', 'feed', 'record', 'claim']);
  assertPetCoinChange(500, 630, entries);
  assert.equal(db('TTL', coins), -1);
});
