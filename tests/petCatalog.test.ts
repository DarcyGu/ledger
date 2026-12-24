import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSharedPetState, equippedPetItems, sanitizeSharedPetState, shiftUtcDateKey } from '../edge-functions/_lib/petConfig.ts';
import { applyAdoptPet, applyFeedPet, applyUpdatePet } from '../edge-functions/_lib/petLogic.ts';
import { currentOutfit } from '../edge-functions/_lib/petChatAI.ts';
import { createDefaultRuntimeConfig, getPublicRuntimeConfig, type AdminPetCatalogItem } from '../edge-functions/_lib/runtimeConfig.ts';
import {
  ADMIN_CONFIG_KEY, createConfigStore, resetAdminMemoryStoreForTests, resetRuntimeConfig, saveRuntimeConfig,
} from '../edge-functions/_lib/runtimeConfigStore.ts';
import { petRoomKey, sessionKey, sha256Hex, userKeyById } from '../edge-functions/_lib/upstashLedger.ts';
import { clearPetAssetCacheForTests, deletePetAsset, listPetAssets, loadPetAsset, savePetAsset } from '../edge-functions/_lib/petAssets.ts';
import { petRequest } from './petRequestFixture.ts';

const me = { id: 'a', username: '甲' };
const partner = { id: 'b', username: '乙' };
const room = () => ({ ...createInitialSharedPetState({
  name: '麻薯', actorId: 'a', actorName: '甲', partnerId: 'b', partnerDailyBudget: 80,
}), coins: 800 });
const hat: AdminPetCatalogItem = {
  id: 'hat_test', name: '驯鹿帽', enabled: true, status: 'listed', category: 'accessory', slot: 'head',
  art: { template: 'acc_santa_hat', mask: 'hat' }, imageUrl: '/assets/pet/acc_santa_hat.webp', price: 100,
};

test('free is not default, archived items remain wearable and known to the cat', () => {
  const { pet } = createDefaultRuntimeConfig();
  pet.catalog.push({ ...hat, price: 0 });
  const state = room();
  assert.equal(equippedPetItems(state, pet.catalog).length, 2);
  const worn = applyUpdatePet(state, me, { itemId: hat.id, equip: true }, pet.catalog);
  assert.ok(worn.ok);
  assert.deepEqual(worn.pet.unlockedItems, [hat.id]);
  assert.equal(worn.pet.coins, state.coins);
  pet.catalog.pop();
  pet.catalog.push({ ...hat, status: 'archived', enabled: false });
  assert.match(currentOutfit(worn.pet, pet.catalog), /驯鹿帽/);
  const off = applyUpdatePet(worn.pet, partner, { itemId: hat.id, equip: false }, pet.catalog);
  assert.ok(off.ok);
  assert.deepEqual(off.pet.equippedAccessories, []);
  assert.ok(applyUpdatePet(off.pet, me, { itemId: hat.id }, pet.catalog).ok);
  assert.ok(!applyUpdatePet(state, me, { itemId: hat.id }, pet.catalog).ok);
});

test('catalog and placement overrides beyond 100 survive, drafts stay private, invalid edits fail atomically', async () => {
  resetAdminMemoryStoreForTests();
  const store = createConfigStore({});
  const config = createDefaultRuntimeConfig();
  for (let n = 0; n < 112; n++) {
    const id = 'custom_' + n;
    config.pet.catalog.push({ ...hat, id, status: n ? 'listed' : 'draft', enabled: !!n });
    config.pet.placements[id] = { kind: 'accessory', x: n, y: 0, height: 60, width: 80, rotate: 15, pivotX: 40, pivotY: 30 };
  }
  const saved = await saveRuntimeConfig(store, config);
  const pub = getPublicRuntimeConfig(saved);
  assert.equal(pub.pet.catalog.length, 130);
  assert.deepEqual(pub.pet.catalog.at(-1)?.art, hat.art);
  assert.equal(pub.pet.placements.custom_0, undefined);
  assert.equal(pub.pet.unlistedCatalog.length, 0);
  assert.deepEqual(pub.pet.placements.custom_111, config.pet.placements.custom_111);
  await assert.rejects(saveRuntimeConfig(store, config), /重新加载/);
  for (const bad of [{ ...hat, slot: 'left' }, { ...hat, imageUrl: undefined }, { ...hat, price: -5 },
    { ...hat, id: 'bg_mint' }, { ...hat, id: '__proto__' }, { ...hat, imageUrl: '/api/pet/asset?id=pa_1234567890abcdef' }]) {
    await assert.rejects(saveRuntimeConfig(store, { pet: { catalog: [...saved.pet.catalog, bad] } }));
  }
  assert.equal(JSON.parse((await store.get(ADMIN_CONFIG_KEY))!).version, 1);
  await resetRuntimeConfig(store, 'pet');
});

test('rule changes affect new input and feeding without invalidating old names or budgets', () => {
  const rules = { ...createDefaultRuntimeConfig().pet, maxPetNameLength: 32, maxDailyBudgetCny: 200000,
    feedCostCoins: 15, feedGainExp: 21, expPerLevel: 20, expIncrementPerLevel: 10 };
  const adopted = applyAdoptPet(null, me, partner, '喵'.repeat(20), 120000, rules);
  assert.ok(adopted.ok);
  const state = sanitizeSharedPetState({ ...adopted.pet, coins: 60 })!;
  assert.equal(state.budgetsByUser.b, 120000);
  assert.equal(state.name.length, 20);
  assert.ok(!applyFeedPet(state, me, { expectedCost: 10 }, rules).ok);
  const fed = applyFeedPet(state, me, { expectedCost: 15 }, rules);
  assert.ok(fed.ok);
  assert.deepEqual([fed.pet.coins, fed.pet.exp, fed.pet.level], [45, 21, 2]);
});

test('unused uploaded images can be cleaned, including legacy data, but references in drafts count', async () => {
  resetAdminMemoryStoreForTests();
  const store = createConfigStore({});
  const asset = await savePetAsset({}, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', store);
  assert.ok(asset.ok);
  clearPetAssetCacheForTests();
  assert.ok(await loadPetAsset({}, asset.id, store));
  const config = createDefaultRuntimeConfig();
  config.pet.catalog.push({ ...hat, imageUrl: asset.url, status: 'draft', enabled: false });
  await saveRuntimeConfig(store, config);
  assert.deepEqual((await listPetAssets(store))[0].references, [hat.name]);
  assert.ok(await deletePetAsset(store, {}, asset.id));
  await resetRuntimeConfig(store, 'pet');
  assert.equal(await deletePetAsset(store, {}, asset.id), undefined);
  assert.equal(await loadPetAsset({}, asset.id, store), null);
});

const socket = process.env.TEST_REDIS_SOCKET;
test('Redis purchase, claim, feed, budget, stale price, usage and reset guards use one catalog', { skip: !socket }, async t => {
  const db = (...args: (number | string)[]) => JSON.parse(execFileSync('redis-cli',
    ['-2','-n','11','--json','-s',socket!,...args.map(String)], { encoding: 'utf8' }));
  const env = { UPSTASH_REDIS_REST_URL: 'https://example.invalid', UPSTASH_REDIS_REST_TOKEN: 'test' };
  const store = createConfigStore(env);
  const key = petRoomKey('a', 'b');
  const todayKey = new Date().toISOString().slice(0,10);
  const yesterdayKey = shiftUtcDateKey(todayKey, -1);
  db('SET', sessionKey(await sha256Hex('x'.repeat(43))), JSON.stringify({ userId: 'a' }));
  db('SET', userKeyById('a'), JSON.stringify({ ...me, partnerId: 'b' }));
  db('SET', userKeyById('b'), JSON.stringify({ ...partner, partnerId: 'a' }));
  db('HSET','ledger:expenses:a','id', JSON.stringify({ id: 'id', date: yesterdayKey, title: '水果', amount: 5 }));
  db('SET', key, JSON.stringify({ ...room(), budgetsByUser: { a: 80, b: 80 } }));
  let interrupt = false;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const command = JSON.parse(String(init.body));
    if (interrupt && command[0] === 'EVAL' && command[1].includes('LPUSH')) {
      interrupt = false;
      const config = JSON.parse(db('GET', ADMIN_CONFIG_KEY));
      config.pet.catalog.at(-1).price = 110;
      db('SET', ADMIN_CONFIG_KEY, JSON.stringify(config));
    }
    return Response.json({ result: db(...command) });
  });
  db('LPUSH','ledger:pet:coins:old:users',JSON.stringify({ type: 'shop', itemId: 'toy_yarn' }));
  const config = createDefaultRuntimeConfig();
  config.pet.catalog.push(hat);
  config.pet.feedCostCoins = 15;
  await saveRuntimeConfig(store, config);
  const purchase = { itemId: hat.id, equip: true, expectedPrice: 100 };
  interrupt = true;
  assert.equal((await petRequest('update', purchase)).status, 409);
  assert.equal((await petRequest('update', purchase)).status, 409);
  assert.equal(JSON.parse(db('GET',key)).coins, 800);
  assert.ok((await petRequest('update', { ...purchase, expectedPrice: 110 })).ok);
  assert.equal(JSON.parse(db('GET',key)).coins, 690);
  assert.ok((await petRequest('feed', { expectedCost: 15 })).ok);
  assert.ok((await petRequest('budget', { targetUserId: 'b', dailyBudget: 120 })).ok);
  assert.ok((await petRequest('claim', { yesterdayKey, todayKey })).ok);
  const state = JSON.parse(db('GET',key));
  assert.deepEqual(state.unlockedItems, [hat.id]);
  assert.deepEqual(state.equippedAccessories, [hat.id]);
  assert.equal(state.coins, 750);
  const current = JSON.parse(db('GET', ADMIN_CONFIG_KEY));
  const omit = (id: string) => saveRuntimeConfig(store, { pet: {
    catalog: current.pet.catalog.filter((i: AdminPetCatalogItem) => i.id !== id),
  } });
  await assert.rejects(omit('toy_yarn'), /已有人拥有/);
  await assert.rejects(omit(hat.id), /已有人拥有/);
  assert.ok(await omit('toy_mouse'));
  await assert.rejects(resetRuntimeConfig(store, 'all'), /已有人拥有/);
  await assert.rejects(saveRuntimeConfig(store, createDefaultRuntimeConfig(), { replaceAll: true }), /已有人拥有/);
});
