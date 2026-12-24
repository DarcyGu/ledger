import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PET_IMAGE_CACHE_NAME,
  clearAllImageCaches,
  clearChatImageCache,
  clearImageCachesForAccount,
  formatCacheSize,
  getChatImageCacheName,
  getChatImageCacheStats,
  getImageCacheStats,
  getMemoryCachedImageUrl,
  loadCachedImageBlob,
  loadCachedImageUrl,
  pruneStalePetImageCache,
  releaseImageUrl,
  retainImageUrl,
  setChatImageCacheAccount,
} from '../src/utils/chatImageCache.ts';

function createFakeCacheStorage() {
  const stores = new Map<string, Map<string, Response>>();
  const keyOf = (req: RequestInfo | URL) =>
    typeof req === 'string'
      ? req
      : req instanceof URL
        ? req.pathname + req.search
        : new URL(req.url).pathname + new URL(req.url).search;
  return {
    async has(name: string) {
      return stores.has(name);
    },
    async delete(name: string) {
      return stores.delete(name);
    },
    async open(name: string) {
      let store = stores.get(name);
      if (!store) {
        store = new Map();
        stores.set(name, store);
      }
      return {
        async match(req: RequestInfo | URL) {
          return store!.get(keyOf(req))?.clone();
        },
        async put(req: RequestInfo | URL, res: Response) {
          store!.set(keyOf(req), res.clone());
        },
        async delete(req: RequestInfo | URL) {
          return store!.delete(keyOf(req));
        },
        async keys() {
          return Array.from(store!.keys(), k => new Request('http://localhost' + k));
        },
      };
    },
  };
}

test('formatCacheSize renders KB/MB with 0KB minimum', () => {
  assert.equal(formatCacheSize(0), '0KB');
  assert.equal(formatCacheSize(-5), '0KB');
  assert.equal(formatCacheSize(512), '1KB');
  assert.equal(formatCacheSize(1536), '1.5KB');
  assert.equal(formatCacheSize(12 * 1024), '12KB');
  assert.equal(formatCacheSize(2.5 * 1024 * 1024), '2.5MB');
  assert.equal(formatCacheSize(128.4 * 1024 * 1024), '128MB');
});

test('chat image cache is isolated per account, preserved on logout, and cleared only for the current account', async t => {
  const fakeCaches = createFakeCacheStorage();
  const prevWindow = (globalThis as { window?: unknown }).window;
  const revoked: string[] = [];
  let blobCounter = 0;

  (globalThis as { window: unknown }).window = {
    caches: fakeCaches,
    location: { origin: 'http://localhost' },
  };
  t.mock.method(URL, 'createObjectURL', () => `blob:test-${++blobCounter}`);
  t.mock.method(URL, 'revokeObjectURL', (url: string) => {
    revoked.push(url);
  });

  const chatPayloadA = new Uint8Array(2048).fill(7);
  const chatPayloadB = new Uint8Array(4096).fill(9);
  const petOldPayload = new Uint8Array(1024).fill(1);
  const petNewPayload = new Uint8Array(3072).fill(2);
  let fetchCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    fetchCalls += 1;
    const raw = String(url);
    if (raw.includes('html-fallback')) {
      return new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    }
    if (raw.includes('v=new')) {
      return new Response(petNewPayload, { status: 200, headers: { 'Content-Type': 'image/webp' } });
    }
    if (raw.includes('/assets/pet/')) {
      return new Response(petOldPayload, { status: 200, headers: { 'Content-Type': 'image/webp' } });
    }
    if (raw.includes('00000000-0000-0000-0000-000000000002')) {
      return new Response(chatPayloadB, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    return new Response(chatPayloadA, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
  });

  t.after(async () => {
    setChatImageCacheAccount(null);
    await clearAllImageCaches();
    (globalThis as { window?: unknown }).window = prevWindow;
  });

  const chatUrlA = '/api/chat/media?id=00000000-0000-0000-0000-000000000001&thumb=1';
  const chatUrlB = '/api/chat/media?id=00000000-0000-0000-0000-000000000002&thumb=1';
  const petOldUrl = '/assets/pet/acc_bow.webp?v=old';
  const petNewUrl = '/assets/pet/acc_bow.webp?v=new';

  assert.deepEqual(await getChatImageCacheStats(null), { bytes: 0, count: 0 });
  assert.deepEqual(await getImageCacheStats(), { bytes: 0, count: 0 });

  // Account A caches a chat image.
  setChatImageCacheAccount('user-a');
  const [b1, b2] = await Promise.all([loadCachedImageBlob(chatUrlA), loadCachedImageBlob(chatUrlA)]);
  assert.equal(fetchCalls, 1);
  assert.equal(b1.size, 2048);
  assert.equal(b2.size, 2048);

  const chatObjUrlA = await loadCachedImageUrl(chatUrlA + '&retry=2');
  assert.equal(fetchCalls, 1);
  assert.equal(getMemoryCachedImageUrl(chatUrlA), chatObjUrlA);
  assert.equal(await fakeCaches.has(getChatImageCacheName('user-a')), true);

  // Reject HTML SPA fallback instead of caching garbage.
  await assert.rejects(loadCachedImageBlob('/api/chat/media?id=html-fallback'), /图片加载失败/);

  // Load old pet image version, then load new version -> old version must be pruned.
  const oldPetObjUrl = await loadCachedImageUrl(petOldUrl, { cache: 'pet' });
  assert.equal(await fakeCaches.has(PET_IMAGE_CACHE_NAME), true);
  assert.deepEqual(await getImageCacheStats(), { bytes: 2048 + 1024, count: 2 });

  await loadCachedImageUrl(petNewUrl, { cache: 'pet' });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(getMemoryCachedImageUrl(petOldUrl, 'pet'), null);
  assert.ok(getMemoryCachedImageUrl(petNewUrl, 'pet'));
  assert.deepEqual(await getImageCacheStats(), { bytes: 2048 + 3072, count: 2 });
  assert.ok(revoked.includes(oldPetObjUrl));

  // pruneStalePetImageCache removes outdated versions when app versions advance.
  await pruneStalePetImageCache({ acc_bow: 'next' });
  assert.deepEqual(await getImageCacheStats(), { bytes: 2048, count: 1 });

  // Re-cache new pet image.
  await loadCachedImageUrl(petNewUrl, { cache: 'pet' });

  // Logout retires memory URLs but preserves persistent cache on disk.
  setChatImageCacheAccount(null);
  assert.equal(getMemoryCachedImageUrl(chatUrlA), null);
  assert.equal(await fakeCaches.has(getChatImageCacheName('user-a')), true);
  assert.deepEqual(await getChatImageCacheStats('user-a'), { bytes: 2048, count: 1 });

  // Switch to Account B and cache a different chat image.
  setChatImageCacheAccount('user-b');
  assert.equal(getMemoryCachedImageUrl(chatUrlA), null);
  await loadCachedImageUrl(chatUrlB);
  assert.equal(await fakeCaches.has(getChatImageCacheName('user-b')), true);
  assert.deepEqual(await getChatImageCacheStats('user-b'), { bytes: 4096, count: 1 });
  assert.deepEqual(await getChatImageCacheStats('user-a'), { bytes: 2048, count: 1 });

  // Clearing Account B via manual cache clear removes Account B's chat images AND pet cache,
  // while leaving Account A's chat images intact.
  assert.deepEqual(await getImageCacheStats('user-b'), { bytes: 4096 + 3072, count: 2 });
  assert.deepEqual(await getImageCacheStats(null), { bytes: 3072, count: 1 });
  await clearImageCachesForAccount('user-b');
  assert.deepEqual(await getChatImageCacheStats('user-b'), { bytes: 0, count: 0 });
  assert.deepEqual(await getImageCacheStats(null), { bytes: 0, count: 0 });
  assert.deepEqual(await getChatImageCacheStats('user-a'), { bytes: 2048, count: 1 });

  // Re-cache pet image and confirm logged-out manual clear only removes pet cache.
  await loadCachedImageUrl(petNewUrl, { cache: 'pet' });
  assert.deepEqual(await getImageCacheStats(null), { bytes: 3072, count: 1 });
  await clearImageCachesForAccount(null);
  assert.deepEqual(await getImageCacheStats(null), { bytes: 0, count: 0 });
  assert.deepEqual(await getChatImageCacheStats('user-a'), { bytes: 2048, count: 1 });

  // Re-cache pet image so clearChatImageCache('user-a') below confirms pet stays intact.
  await loadCachedImageUrl(petNewUrl, { cache: 'pet' });

  // Logging back into Account A hits persistent cache without a new network fetch.
  const callsBeforeRelogin = fetchCalls;
  setChatImageCacheAccount('user-a');
  const restoredObjUrlA = await loadCachedImageUrl(chatUrlA);
  assert.equal(fetchCalls, callsBeforeRelogin);

  retainImageUrl(restoredObjUrlA);
  await clearChatImageCache('user-a');
  assert.deepEqual(await getChatImageCacheStats('user-a'), { bytes: 0, count: 0 });
  assert.deepEqual(await getImageCacheStats(), { bytes: 3072, count: 1 });
  assert.equal(revoked.includes(restoredObjUrlA), false);

  releaseImageUrl(restoredObjUrlA);
  assert.equal(revoked.includes(restoredObjUrlA), true);

  // Distinct immutable IDs on one endpoint are separate images, not cache versions.
  const first = '/api/pet/asset?id=pa_1234567890abcdef';
  const second = '/api/pet/asset?id=pa_abcdef1234567890';
  const image = await loadCachedImageUrl(first, { cache: 'pet' });
  await loadCachedImageUrl(second, { cache: 'pet' });
  await pruneStalePetImageCache({ acc_bow: 'new' });
  assert.equal(getMemoryCachedImageUrl(first, 'pet'), image);
  assert.ok(getMemoryCachedImageUrl(second, 'pet'));
  assert.notEqual(image, getMemoryCachedImageUrl(second, 'pet'));
  // clearAllImageCaches clears all chat buckets and pet cache.
  await clearAllImageCaches();
  assert.deepEqual(await getImageCacheStats(), { bytes: 0, count: 0 });
});
