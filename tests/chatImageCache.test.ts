import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_IMAGE_CACHE_NAME,
  PET_IMAGE_CACHE_NAME,
  clearAllImageCaches,
  clearChatImageCache,
  formatCacheSize,
  getChatImageCacheStats,
  getImageCacheStats,
  getMemoryCachedImageUrl,
  loadCachedImageBlob,
  loadCachedImageUrl,
  pruneStalePetImageCache,
  releaseImageUrl,
  retainImageUrl,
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

test('chat and pet image caches persist, auto-prune updated pet images, report combined size, and clear selectively', async t => {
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

  const chatPayload = new Uint8Array(2048).fill(7);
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
    return new Response(chatPayload, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
  });

  t.after(async () => {
    await clearAllImageCaches();
    (globalThis as { window?: unknown }).window = prevWindow;
  });

  const chatUrl = '/api/chat/media?id=00000000-0000-0000-0000-000000000001&thumb=1';
  const petOldUrl = '/assets/pet/acc_bow.webp?v=old';
  const petNewUrl = '/assets/pet/acc_bow.webp?v=new';

  assert.deepEqual(await getImageCacheStats(), { bytes: 0, count: 0 });

  // Concurrent chat requests share one network call.
  const [b1, b2] = await Promise.all([loadCachedImageBlob(chatUrl), loadCachedImageBlob(chatUrl)]);
  assert.equal(fetchCalls, 1);
  assert.equal(b1.size, 2048);
  assert.equal(b2.size, 2048);

  const chatObjUrl = await loadCachedImageUrl(chatUrl + '&retry=2');
  assert.equal(fetchCalls, 1);
  assert.equal(getMemoryCachedImageUrl(chatUrl), chatObjUrl);

  // Reject HTML SPA fallback instead of caching garbage.
  await assert.rejects(loadCachedImageBlob('/api/chat/media?id=html-fallback'), /图片加载失败/);

  // Load old pet image version, then load new version -> old version must be pruned.
  const oldPetObjUrl = await loadCachedImageUrl(petOldUrl, { cache: 'pet' });
  assert.equal(await fakeCaches.has(CHAT_IMAGE_CACHE_NAME), true);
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

  // Re-cache new pet image and confirm clearChatImageCache leaves pet cache intact.
  await loadCachedImageUrl(petNewUrl, { cache: 'pet' });
  retainImageUrl(chatObjUrl);
  await clearChatImageCache();
  assert.deepEqual(await getChatImageCacheStats(), { bytes: 0, count: 0 });
  assert.deepEqual(await getImageCacheStats(), { bytes: 3072, count: 1 });
  assert.equal(revoked.includes(chatObjUrl), false);

  releaseImageUrl(chatObjUrl);
  assert.equal(revoked.includes(chatObjUrl), true);

  // clearAllImageCaches clears both chat and pet caches.
  await clearAllImageCaches();
  assert.deepEqual(await getImageCacheStats(), { bytes: 0, count: 0 });
});
