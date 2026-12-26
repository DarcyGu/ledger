import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_ACTION_HISTORY, MAX_COIN_LEDGER_PAGE_SIZE, sanitizePetCoinLedgerEntry, shiftUtcDateKey,
} from '../edge-functions/_lib/petConfig.ts';
import { assertPetCoinChange } from '../edge-functions/_lib/petLogic.ts';
import { listUpstashPetCoinLedger } from '../edge-functions/_lib/upstashLedger.ts';
import { petRequest } from './petRequestFixture.ts';
import { MemoryLedgerDatabase } from '../server/db.ts';

const owner = { id: 'a', username: '阿青' };
const partner = { id: 'b', username: '小满' };

test('every balance change survives the activity limit and ledger pagination', async () => {
  const db = new MemoryLedgerDatabase();
  for (const user of [owner, partner]) {
    await db.createUser({ ...user, normalizedUsername: user.username, passwordHash: '' });
  }
  const { code } = await db.createPairCode(owner);
  assert.ok((await db.joinPairCode(partner.id, code)).ok);
  assert.ok((await db.adoptPet(owner, '麻薯', 6007)).ok);
  const todayKey = new Date().toISOString().slice(0, 10);
  const yesterdayKey = shiftUtcDateKey(todayKey, -1);
  await db.createExpense({ id: 'day', userId: partner.id, date: yesterdayKey, title: '无消费', amount: 0 });
  const claim = () => db.claimYesterdayPetCoins(partner, { yesterdayKey, todayKey });
  const claims = await Promise.all([claim(), claim()]);
  assert.equal(claims.filter(result => result.ok).length, 1);

  const itemId = 'toy_yarn';
  for (const equip of [true, true, false, true]) {
    assert.ok((await db.updatePet(owner, { itemId, equip })).ok);
  }
  for (let i = 0; i < 574; i++) {
    assert.ok((await db.feedPet(i % 2 === 0 ? partner : owner)).ok);
  }
  assert.equal((await db.feedPet(partner, { mode: 'all' })).ok, false);
  const last = await db.feedPet(partner);
  assert.ok(last.ok);
  assert.equal(last.pet.coins, 7);
  assert.equal(last.pet.actionHistory.length, MAX_ACTION_HISTORY);
  assert.equal((await db.feedPet(owner)).ok, false);
  assert.equal((await db.updatePet(owner, { itemId: 'acc_bow' })).ok, false);

  const first = await db.listPetCoinLedger(owner, { limit: MAX_COIN_LEDGER_PAGE_SIZE });
  const rest = await db.listPetCoinLedger(partner, { offset: first.entries.length });
  assert.equal(first.total, 577);
  assert.ok(first.hasMore && !rest.hasMore);
  const entries = [...first.entries, ...rest.entries].reverse();
  assert.equal(new Set(entries.map(entry => entry.id)).size, 577);
  assert.equal(entries[0].dateKey, yesterdayKey);
  assert.equal(entries[0].actorId, partner.id);
  assert.equal(entries[0].delta, 6007);
  assert.equal(entries[1].itemId, itemId);
  assert.equal(entries[1].actorId, owner.id);
  assert.equal(entries[1].delta, -250);
  assert.equal(entries[2].feedCount, 1);
  assert.equal(entries[2].delta, -10);
  assert.equal(entries.at(-1)?.feedCount, 1);
  assert.equal(entries.at(-1)?.delta, -10);
  let balance = 0;
  for (const entry of entries) {
    assert.deepEqual(sanitizePetCoinLedgerEntry(JSON.parse(JSON.stringify(entry))), entry);
    assert.equal(entry.balanceBefore, balance);
    balance += entry.delta;
    assert.equal(entry.balanceAfter, balance);
  }
  assert.equal(balance, last.pet.coins);
});

test('historical charges retain their original cost, missing or inconsistent receipts fail closed', () => {
  const old = sanitizePetCoinLedgerEntry({
    id: 'old', type: 'shop', actorId: owner.id, actorName: owner.username,
    summary: '解锁玩具「毛线球」', createdAt: '2026-12-01T00:00:00Z', delta: -25, balanceAfter: 75,
  });
  assert.ok(old);
  assert.equal(old.balanceBefore, 100);
  assert.equal(old.delta, -25);
  assert.doesNotThrow(() => assertPetCoinChange(100, 75, old));
  assert.doesNotThrow(() => assertPetCoinChange(100, 100));
  assert.throws(() => assertPetCoinChange(100, 75));
  assert.throws(() => assertPetCoinChange(100, 75, { ...old, delta: -250 }));
  assert.throws(() => assertPetCoinChange(99, 74, old));
});

test('Upstash requests append all coin changes to the pair ledger alongside the room state', async t => {
  const cfg = { url: 'https://example.invalid', token: 'test' };
  const actor = { ...owner, partnerId: partner.id, passwordHash: '', normalizedUsername: '', createdAt: '' };
  const todayKey = new Date().toISOString().slice(0, 10);
  const yesterdayKey = shiftUtcDateKey(todayKey, -1);
  const expense = JSON.stringify({ id: 'lunch', date: yesterdayKey, title: '午餐', amount: 20 });
  const roomKey = 'ledger:pet:a:b';
  const ledgerKey = 'ledger:pet:coins:a:b';
  let room = JSON.stringify({ name: '麻薯', budgetsByUser: { a: 625 }, coins: 0 });
  const receipts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const cmd = JSON.parse(String(init.body));
    if (cmd[0] === 'GET') {
      return Response.json({ result: cmd[1] === roomKey ? room : JSON.stringify({ ...partner, partnerId: owner.id }) });
    }
    if (url === cfg.url + '/pipeline') {
      assert.deepEqual(cmd, [['LRANGE', ledgerKey, 0, 9], ['LLEN', ledgerKey]]);
      return Response.json([{ result: receipts }, { result: receipts.length }]);
    }
    assert.equal(cmd[0], 'EVAL');
    if (cmd[1].includes('HGETALL')) {
      assert.equal(cmd[2 + cmd[2]], 'daxi:admin:config');
      if (cmd[2] === 7) assert.equal(cmd[8], 'ledger:expenses:a');
      return Response.json({ result: ['ok', owner.username, partner.username, room, '', ['lunch', expense]] });
    }
    assert.equal(cmd[6], roomKey);
    assert.equal(cmd[8], ledgerKey);
    assert.equal(cmd[13], room);
    assert.match(cmd[1], /'LPUSH', KEYS\[6\], ARGV\[5\]/);
    assert.doesNotMatch(cmd[1], /LTRIM|EXPIRE|LPOP|RPOP/i);
    room = cmd[14];
    if (cmd[15]) receipts.unshift(cmd[15]);
    return Response.json({ result: ['ok'] });
  });

  assert.ok((await petRequest('claim', { yesterdayKey, todayKey })).ok);
  assert.ok((await petRequest('feed', { mode: 'once' })).ok);
  for (const equip of [true, false, true]) {
    assert.ok((await petRequest('update', { itemId: 'toy_yarn', equip })).ok);
  }
  assert.equal((await petRequest('feed', { mode: 'all' })).status, 400);
  assert.ok((await petRequest('feed', { mode: 'once' })).ok);
  const { entries, total } = await listUpstashPetCoinLedger(cfg, actor, { limit: 10 });
  assert.equal(total, 4);
  assert.deepEqual(entries.map(e => [e.type, e.balanceBefore, e.delta, e.balanceAfter]), [
    ['feed', 345, -10, 335], ['shop', 595, -250, 345],
    ['feed', 605, -10, 595], ['claim', 0, 605, 605],
  ]);
  assert.equal(JSON.parse(room).coins, 335);
});
