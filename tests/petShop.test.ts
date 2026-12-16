import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FEED_COST_COINS, MAX_ACTION_HISTORY, PET_CATALOG, createInitialSharedPetState,
  equippedPetItems, ownsPetItem, placePetItem, sanitizeSharedPetState, type SharedPetState,
} from '../edge-functions/_lib/petConfig.ts';
import { applyUpdatePet } from '../edge-functions/_lib/petLogic.ts';
import { updateUpstashPet } from '../edge-functions/_lib/upstashLedger.ts';

const owner = { id: 'a', username: '阿青' };
const partner = { id: 'b', username: '小满' };

test('all shop prices use the new scale while the two defaults and daily feeding stay unchanged', () => {
  assert.equal(FEED_COST_COINS, 10);
  assert.deepEqual(Object.fromEntries(PET_CATALOG.map(item => [item.id, item.price])), {
    bg_mint: 0, bg_sunset: 1800, bg_snow: 2400,
    bed_wicker: 0, bed_cream: 600,
    acc_bow: 300, acc_scarf: 450, acc_glasses: 600, acc_beret: 800, acc_crown: 1500,
    toy_yarn: 250, toy_mouse: 350, toy_fish: 500,
    decor_plant_monstera: 550, decor_lamp_warm: 750,
    decor_window_moon: 950, decor_bed_cozy: 1300,
  });
});

function room(coins = 10000) {
  return {
    ...createInitialSharedPetState({
      name: '麻薯', actorId: owner.id, actorName: owner.username,
      partnerId: partner.id, partnerDailyBudget: 60,
    }),
    coins,
  };
}

function update(pet: SharedPetState, itemId: string, equip = true, actor = owner) {
  const result = applyUpdatePet(pet, actor, { itemId, equip });
  assert.ok(result.ok);
  return result;
}

function active(pet: SharedPetState) {
  return equippedPetItems(pet).map(item => item.id).sort();
}

test('every catalog item previews without spending and survives a room reload', () => {
  const initial = room();
  assert.deepEqual(active(initial), ['bed_wicker', 'bg_mint']);
  for (const item of PET_CATALOG) {
    const preview = placePetItem(equippedPetItems(initial), item, true);
    const { pet, coinEntry } = update(initial, item.id);
    const saved = sanitizeSharedPetState(JSON.parse(JSON.stringify(pet)));
    assert.ok(saved && ownsPetItem(saved, item));
    assert.deepEqual(active(saved), preview.map(entry => entry.id).sort());
    assert.equal(saved.coins, initial.coins - item.price);
    if (item.price) {
      assert.equal(coinEntry?.type, 'shop');
      assert.equal(coinEntry?.itemId, item.id);
      assert.equal(coinEntry?.balanceBefore, initial.coins);
      assert.equal(coinEntry?.delta, -item.price);
      assert.equal(coinEntry?.balanceAfter, saved.coins);
      assert.equal(coinEntry?.actorId, owner.id);
    } else {
      assert.equal(coinEntry, undefined);
    }
  }
  assert.equal(initial.coins, 10000);
  assert.deepEqual(initial.unlockedItems, []);
  assert.deepEqual(active(initial), ['bed_wicker', 'bg_mint']);
});

test('two partners can share a purchase, retry and switch back to defaults for free', () => {
  const { pet } = update(room(1800), 'bg_sunset');
  assert.equal(pet.coins, 0);
  assert.equal(pet.lastAction?.summary, '花费 1800 金币购买了「落日海湾」');
  const retry = update(pet, 'bg_sunset', true, partner);
  assert.deepEqual(retry.pet, pet);
  assert.equal(retry.coinEntry, undefined);
  const reset = update(pet, 'bg_mint', true, partner);
  assert.deepEqual(active(reset.pet), ['bed_wicker', 'bg_mint']);
  assert.equal(reset.pet.lastAction?.actorId, partner.id);
  assert.equal(reset.pet.lastAction?.summary, '换上了「薄荷晨光」');
  assert.equal(reset.coinEntry, undefined);
  const reused = update(reset.pet, 'bg_sunset', true, partner);
  assert.equal(reused.coinEntry, undefined);
  assert.equal(reused.pet.coins, 0);
  assert.equal(reused.pet.lastAction?.summary, '换上了「落日海湾」');
  assert.deepEqual(reused.pet.unlockedItems, ['bg_sunset']);
  assert.deepEqual(active(reused.pet), active(pet));
  assert.deepEqual(active(update(reused.pet, 'bg_sunset', false).pet), active(room()));
});

test('items sharing a position replace one another without disturbing other placements', () => {
  let pet = room();
  const ids = ['acc_bow', 'acc_glasses', 'acc_scarf', 'acc_crown', 'bed_wicker', 'toy_yarn',
    'decor_plant_monstera', 'decor_bed_cozy', 'decor_lamp_warm', 'toy_fish', 'bed_cream'];
  for (const id of ids) pet = update(pet, id).pet;
  assert.deepEqual(active(pet), ['acc_crown', 'acc_glasses', 'acc_scarf', 'bed_cream',
    'bg_mint', 'decor_bed_cozy', 'decor_lamp_warm', 'toy_fish']);
  assert.deepEqual(pet.unlockedItems, ids.filter(id => id !== 'bed_wicker'));
  assert.equal(pet.actionHistory.length, MAX_ACTION_HISTORY);
  assert.deepEqual(pet.actionHistory[0], pet.lastAction);
  assert.deepEqual(update(pet, 'acc_bow', false).pet, pet);
  assert.ok(active(update(pet, 'bed_cream', false).pet).includes('bed_wicker'));
});

test('unknown, unaffordable and unowned removal requests cannot spend or unlock', () => {
  const pet = room(249);
  for (const params of [{ itemId: 'unknown' }, { itemId: 'toy_yarn' }, { itemId: 'acc_bow', equip: false }]) {
    const result = applyUpdatePet(pet, owner, params);
    assert.equal(result.ok, false);
  }
  assert.equal(pet.coins, 249);
  assert.deepEqual(pet.unlockedItems, []);
});

test('legacy accessory and decoration fields are still recognized', () => {
  const old = sanitizeSharedPetState({
    name: '麻薯', unlockedItems: ['acc_bow', 'decor_bed_cozy'],
    equippedAccessory: 'acc_bow', equippedDecorations: { bed: 'decor_bed_cozy', lamp: 'decor_lamp_warm' },
  });
  assert.ok(old);
  assert.deepEqual(active(old), ['acc_bow', 'bed_wicker', 'bg_mint', 'decor_bed_cozy']);
  const toggle = applyUpdatePet(old, partner, { itemId: 'acc_bow' });
  assert.ok(toggle.ok);
  assert.equal(toggle.coinEntry, undefined);
  assert.deepEqual(active(toggle.pet), ['bed_wicker', 'bg_mint', 'decor_bed_cozy']);
});

test('cloud purchases submit the original room and receipt together and surface a stale write', async t => {
  // Return a deliberately non-canonical room. The version check needs the exact
  // bytes Redis returned, even when the stored room uses an older schema.
  const raw = JSON.stringify({ name: '麻薯', coins: 250 }, null, 2);
  const actor = { ...partner, partnerId: owner.id, normalizedUsername: '', passwordHash: '', createdAt: '' };
  const commands: unknown[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const command = JSON.parse(String(init.body));
    commands.push(command);
    if (command[0] === 'GET') {
      return Response.json({ result: command[1] === 'ledger:user:id:a' ? JSON.stringify(owner) : raw });
    }
    return Response.json({ result: 0 });
  });
  const result = await updateUpstashPet({ url: 'https://example.invalid', token: 'test' }, actor,
    { itemId: 'toy_yarn', equip: true });
  assert.ok(!result.ok);
  assert.equal(result.status, 409);
  assert.deepEqual(commands.map(command => command[0]), ['GET', 'GET', 'EVAL']);
  const write = commands[2];
  assert.deepEqual(write.slice(2, 6), [2, 'ledger:pet:a:b', 'ledger:pet:coins:a:b', raw]);
  assert.equal(JSON.parse(String(write[6])).coins, 0);
  assert.equal(JSON.parse(String(write[7])).delta, -250);
});
