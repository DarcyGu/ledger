import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialSharedPetState } from '../edge-functions/_lib/petConfig.ts';
import { getPetRewards } from '../src/utils/petRewards.ts';

const todayKey = '2027-01-01';
const yesterday = '2026-12-31';
const initial = createInitialSharedPetState({
  name: '暹罗', actorId: 'a', actorName: '我', partnerId: 'b', partnerDailyBudget: 200,
});
const pet = { ...initial, budgetsByUser: { a: 100, b: 200 } };
const input = { pet, myUserId: 'a', partnerId: 'b', todayKey, audToCnyRate: 4.7, ledgerPending: false, expenses: [] };
const noSpend = { id: 's', date: yesterday, title: '无消费', amount: 0 };

test('pet badge follows only my unclaimed daily tasks, even if the ledger is loading', () => {
  const other = { b: { [todayKey]: { feed: 'done' } } } as const;
  const progress = { ...other, a: { [yesterday]: { touch: 'done' }, [todayKey]: { feed: 'claimed' } } } as const;
  assert.equal(getPetRewards({ ...input, pet: { ...pet, dailyTasksByUser: progress } }).hasReward, false);
  for (const task of ['touch', 'feed', 'record'] as const) {
    const dailyTasksByUser = { ...other, a: { [todayKey]: { [task]: 'done' } } } as const;
    const result = getPetRewards({ ...input, pet: { ...initial, dailyTasksByUser }, ledgerPending: true });
    assert.equal(result.hasReward, true);
    assert.deepEqual(result.available, [task]);
    assert.equal(getPetRewards({ ...input, pet: { ...pet, budgetsByUser: { a: 100 }, dailyTasksByUser } }).hasReward, false);
  }
});

test('yesterday settlement counts no-spend and uses my own AUD expenses across month boundaries', () => {
  const result = getPetRewards({ ...input, expenses: [
    { ...noSpend, title: '早餐', amount: 4.5, currency: 'AUD' },
    { ...noSpend, title: '车票', amount: 150, isMine: false },
    { ...noSpend, date: todayKey, title: '午饭', amount: 88 },
  ] });
  assert.equal(result.hasReward, true);
  assert.deepEqual(result.available, ['yesterday']);
  assert.equal(result.availableCoins, 78);
  assert.equal(result.todaySpentCny, 88);
  assert.equal(getPetRewards({ ...input, expenses: [noSpend] }).availableCoins, 100);
});

test('no badge for missing, loading, ineligible or claimed settlement', () => {
  const recorded = { ...input, expenses: [noSpend] };
  assert.equal(getPetRewards(input).hasReward, false);
  assert.equal(getPetRewards({ ...recorded, pet: initial }).hasReward, false);
  assert.equal(getPetRewards({ ...recorded, ledgerPending: true }).hasReward, false);
  assert.equal(getPetRewards({ ...recorded, pet: { ...pet, claimedDaysByUser: { a: [yesterday] } } }).hasReward, false);
  assert.equal(getPetRewards({ ...input, expenses: [{ ...noSpend, isMine: false }] }).hasReward, false);
  assert.equal(getPetRewards({ ...input, expenses: [{ ...noSpend, title: '购物', amount: 99.5 }] }).hasReward, false);
});
