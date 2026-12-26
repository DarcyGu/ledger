import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FEED_COST_COINS, MAX_ACTION_HISTORY, PET_CATALOG, createInitialSharedPetState,
  equippedPetItems, ownsPetItem, placePetItem, sanitizeSharedPetState, type SharedPetState,
} from '../edge-functions/_lib/petConfig.ts';
import { applyUpdatePet } from '../edge-functions/_lib/petLogic.ts';
import { petActivity } from '../src/utils/petActivity.ts';
import { petRequest } from './petRequestFixture.ts';

const owner = { id: 'a', username: '阿青' };
const partner = { id: 'b', username: '小满' };

test('all shop prices use the new scale while the two defaults and daily feeding stay unchanged', () => {
  assert.equal(FEED_COST_COINS, 10);
  assert.deepEqual(Object.fromEntries(PET_CATALOG.map(item => [item.id, item.price])), {
    bg_mint: 0, bg_sunset: 1800, bg_snow: 2400,
    bed_wicker: 0, bed_cream: 600,
    acc_santa_hat: 300,
    acc_bow: 300, acc_scarf: 450, acc_glasses: 600, acc_beret: 800, acc_crown: 1500,
    toy_yarn: 250, toy_mouse: 350, toy_kuromi: 520,
    decor_christmas_tree: 300, decor_plant_monstera: 550, decor_lamp_warm: 750,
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
      const purchase = petActivity(saved.actionHistory[0]);
      assert.equal(purchase.summary, `购买了「${item.name}」`);
      assert.equal(purchase.coinDelta, coinEntry?.delta);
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
  assert.equal(reset.pet.lastAction?.summary, '换上了「林间小屋」');
  assert.equal(reset.coinEntry, undefined);
  const reused = update(reset.pet, 'bg_sunset', true, partner);
  assert.equal(reused.coinEntry, undefined);
  assert.equal(reused.pet.coins, 0);
  assert.equal(reused.pet.lastAction?.summary, '换上了「落日海湾」');
  assert.deepEqual(reused.pet.actionHistory.slice(0, 3).map(a => petActivity(a).coinDelta),
    [undefined, undefined, -1800]);
  assert.deepEqual(reused.pet.unlockedItems, ['bg_sunset']);
  assert.deepEqual(active(reused.pet), active(pet));
  assert.deepEqual(active(update(reused.pet, 'bg_sunset', false).pet), active(room()));
});

test('Kuromi replaces the current toy and charges 520 coins only once', () => {
  const withMouse = update(room(870), 'toy_mouse').pet;
  const bought = update(withMouse, 'toy_kuromi');
  assert.equal(bought.pet.coins, 0);
  assert.equal(bought.coinEntry?.delta, -520);
  assert.deepEqual(active(bought.pet), ['bed_wicker', 'bg_mint', 'toy_kuromi']);
  assert.deepEqual(bought.pet.unlockedItems, ['toy_mouse', 'toy_kuromi']);
  const stored = update(bought.pet, 'toy_kuromi', false);
  const reused = update(stored.pet, 'toy_kuromi', true, partner);
  assert.equal(reused.coinEntry, undefined);
  assert.deepEqual(active(reused.pet), active(bought.pet));
});

test('items sharing a position replace one another without disturbing other placements', () => {
  let pet = room();
  const ids = ['acc_bow', 'acc_glasses', 'acc_scarf', 'acc_crown', 'bed_wicker', 'toy_yarn',
    'decor_plant_monstera', 'decor_bed_cozy', 'decor_lamp_warm', 'toy_kuromi', 'bed_cream'];
  for (const id of ids) pet = update(pet, id).pet;
  assert.deepEqual(active(pet), ['acc_crown', 'acc_glasses', 'acc_scarf', 'bed_cream',
    'bg_mint', 'decor_bed_cozy', 'decor_lamp_warm', 'toy_kuromi']);
  assert.deepEqual(pet.unlockedItems, ids.filter(id => id !== 'bed_wicker'));
  // The already-equipped wicker bed is a no-op. Keep switching neckwear
  // until the activity window is full without charging a second time.
  assert.equal(pet.actionHistory.length, pet.unlockedItems.length + 1);
  const balance = pet.coins;
  for (let i = 0; i < 6; i++) {
    pet = update(update(pet, 'acc_bow').pet, 'acc_scarf').pet;
  }
  assert.equal(pet.coins, balance);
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
  const commands: unknown[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const command = JSON.parse(String(init.body));
    commands.push(command);
    if (command[1].includes('HGETALL')) {
      return Response.json({ result: ['ok', partner.username, owner.username, raw, '', []] });
    }
    return Response.json({ result: ['changed', JSON.stringify({ name: '麻薯', coins: 240, revision: 1 })] });
  });
  const result = await petRequest('update', { itemId: 'toy_yarn', equip: true }, partner.id, owner.id);
  assert.equal(result.status, 409);
  assert.equal((await result.json()).pet.coins, 240);
  assert.deepEqual(commands.map(command => command[0]), ['EVAL', 'EVAL']);
  const write = commands[1];
  assert.equal(write[6], 'ledger:pet:a:b');
  assert.equal(write[8], 'ledger:pet:coins:a:b');
  assert.equal(write[13], raw);
  assert.equal(JSON.parse(String(write[14])).coins, 0);
  assert.equal(JSON.parse(String(write[15])).delta, -250);
});

test('dynamic catalog items and enabled/disabled listing work without rebuilds', () => {
  const dynamicCatalog = [
    ...PET_CATALOG.map(item => ({ ...item, enabled: true })),
    {
      id: 'acc_wizard_hat',
      name: '巫师帽',
      category: 'accessory' as const,
      slot: 'head' as const,
      price: 420,
      enabled: true,
      imageUrl: '/api/pet/asset?id=pa_0123456789abcdef0123',
    },
    {
      id: 'toy_retired',
      name: '绝版小铃铛',
      category: 'toy' as const,
      slot: 'toy' as const,
      price: 300,
      enabled: false,
    },
  ];

  const initial = room(1000);
  // Buying a newly added custom item succeeds
  const bought = applyUpdatePet(initial, owner, { itemId: 'acc_wizard_hat', equip: true }, dynamicCatalog);
  assert.equal(bought.ok, true);
  if (!bought.ok) return;
  assert.equal(bought.pet.coins, 580);
  assert.ok(bought.pet.unlockedItems.includes('acc_wizard_hat'));
  assert.equal(bought.coinEntry?.delta, -420);

  // Fast-path sanitizeSharedPetState without explicit catalog (e.g., bootstrap) preserves custom IDs
  const reloadedFast = sanitizeSharedPetState(JSON.parse(JSON.stringify(bought.pet)));
  assert.ok(reloadedFast);
  assert.ok(reloadedFast.unlockedItems.includes('acc_wizard_hat'));
  assert.ok(reloadedFast.equippedAccessories.includes('acc_wizard_hat'));

  // Active equippedPetItems resolves custom imageUrl
  const worn = equippedPetItems(reloadedFast, dynamicCatalog);
  const wizardWorn = worn.find(i => i.id === 'acc_wizard_hat');
  assert.equal(wizardWorn?.imageUrl, '/api/pet/asset?id=pa_0123456789abcdef0123');

  // Cannot buy unlisted (enabled: false) item when not owned
  const blockedBuy = applyUpdatePet(bought.pet, partner, { itemId: 'toy_retired', equip: true }, dynamicCatalog);
  assert.equal(blockedBuy.ok, false);
  if (!blockedBuy.ok) {
    assert.equal(blockedBuy.status, 400);
  }

  // Unlisting an already-owned item still lets owners unequip/re-equip it
  const catalogAfterUnlist = dynamicCatalog.map(it =>
    it.id === 'acc_wizard_hat' ? { ...it, enabled: false } : it,
  );
  const unequipOwned = applyUpdatePet(bought.pet, partner, { itemId: 'acc_wizard_hat', equip: false }, catalogAfterUnlist);
  assert.equal(unequipOwned.ok, true);
  if (unequipOwned.ok) {
    assert.equal(unequipOwned.pet.equippedAccessories.includes('acc_wizard_hat'), false);
    const reequipOwned = applyUpdatePet(unequipOwned.pet, owner, { itemId: 'acc_wizard_hat', equip: true }, catalogAfterUnlist);
    assert.equal(reequipOwned.ok, true);
  }
});
