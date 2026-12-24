import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from '../cloud-functions/api/internal/media.ts';
import { onRequestPost as uploadAsset } from '../cloud-functions/api/admin/pet-assets.ts';
import { blobPath, chatStore, readBlob, type MediaStore } from '../edge-functions/_lib/chatMedia.ts';
import { mediaBridge, type MediaOperation } from '../edge-functions/_lib/mediaBridge.ts';
import { clearPetAssetCacheForTests, deletePetAsset, loadPetAsset, savePetAsset, type PetAssetBlob } from '../edge-functions/_lib/petAssets.ts';
import { createConfigStore, resetAdminMemoryStoreForTests } from '../edge-functions/_lib/runtimeConfigStore.ts';
import { migrateChatMedia } from '../server/migrateChatMedia.ts';

const primary = { MEDIA_BRIDGE_SECRET: 'ca'.repeat(32) };
const preview = { ...primary, MEDIA_PRIMARY_ORIGIN: 'https://primary.invalid' };
const sample = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
const id = crypto.randomUUID();
const path = blobPath('owner', id);
const photo = { id, width: 10, height: 10, kind: 'photo', mime: 'image/jpeg' } as const;
const original = new Blob([new Uint8Array([255, 216, 255]), 'image payload']);

function stores() {
  const assets = new Map<string, ArrayBuffer>();
  const chats = new Map<string, Blob>();
  const petBlob: PetAssetBlob = {
    async set(key, data) { assets.set(key, data); },
    async get(key) { return assets.get(key) ?? null; },
    async delete(key) { assets.delete(key); },
  };
  const mediaStore: MediaStore = {
    async get(key) { return chats.get(key)?.stream() ?? null; },
    async createUploadUrl(key, options) {
      assert.equal(options?.expireSeconds, 180);
      return { key, expiresAt: Date.now() + 180_000, url: 'https://put.invalid/' + key };
    },
  };
  return { assets, chats, mediaStore, petBlob };
}

test('cross-site catalog upload, deduplication, public read and deletion use the primary store', async t => {
  const a = stores(), b = stores();
  const seen: string[] = [];
  resetAdminMemoryStoreForTests();
  const metadata = { ...createConfigStore({}), mode: 'upstash-redis' as const };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    assert.equal(url, 'https://primary.invalid/api/internal/media');
    assert.equal(request.headers.get('authorization'), null);
    assert.equal(request.headers.get('cookie'), null);
    assert.equal(JSON.stringify(init).includes(primary.MEDIA_BRIDGE_SECRET), false);
    assert.equal(init.redirect, 'error');
    seen.push(JSON.parse(String(init.body)).op);
    return onRequestPost({ ...a, env: primary, request });
  });
  const unauthorized = await uploadAsset({ env: preview, request: new Request('https://preview.invalid/api/admin/pet-assets', {
    method: 'POST', headers: { 'x-requested-with': 'fetch' }, body: JSON.stringify({ dataUrl: sample }),
  }) });
  assert.equal(unauthorized.status, 401);
  assert.equal(seen.length, 0);
  const saved = await savePetAsset(preview, sample, metadata, b.petBlob);
  assert.ok(saved.ok);
  assert.equal(a.assets.size, 1);
  assert.equal(b.assets.size, 0);
  clearPetAssetCacheForTests();
  const live = await loadPetAsset(primary, saved.id, metadata, a.petBlob);
  assert.equal(live?.mime, 'image/png');
  clearPetAssetCacheForTests();
  assert.deepEqual(await loadPetAsset(preview, saved.id, metadata, b.petBlob), live);
  assert.ok((await savePetAsset(preview, sample, metadata, b.petBlob)).ok);
  assert.equal(a.assets.size, 1);
  assert.equal(await deletePetAsset(metadata, preview, saved.id, b.petBlob), undefined);
  assert.equal(a.assets.size, 0);
  assert.deepEqual(seen, ['asset-save', 'asset-read', 'asset-save', 'asset-delete', 'asset-delete']);
});

test('only a verified old attachment may fall back to the preview project', async t => {
  const a = stores(), b = stores();
  b.chats.set(path, original);
  const { digest } = await readBlob(b.mediaStore, 'owner', photo);
  const remote = chatStore({ env: preview, mediaStore: b.mediaStore });
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) =>
    onRequestPost({ ...a, env: primary, request: new Request(url, init) }));
  await assert.rejects(readBlob(remote, 'owner', photo), /media_missing/);
  assert.equal((await readBlob(remote, 'owner', photo, false, digest)).digest, digest);
  b.chats.set(path, new Blob([original, 'changed']));
  await assert.rejects(readBlob(remote, 'owner', photo, false, digest), /media_changed/);
  a.chats.set(path, original);
  assert.equal((await readBlob(remote, 'owner', photo, false, digest)).digest, digest);
  mock.mock.mockImplementation(async () => new Response('<html>wrong site</html>'));
  await assert.rejects(readBlob(remote, 'owner', photo, false, digest), /unavailable/);
  await assert.rejects(remote.createUploadUrl(path, { contentType: photo.mime }), /unavailable/);
});

test('reject wrong deployment, stale or forged signatures, namespace confusion and malformed upload keys', async t => {
  const send = mediaBridge(preview)!;
  const a = stores();
  const op: MediaOperation = { op: 'chat-sign', key: path, mime: photo.mime };
  let captured: Request;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    captured = request.clone();
    return onRequestPost({ ...a, env: primary, request });
  });
  assert.equal((await send(op)).status, 200);
  const check = async (request: Request, env: import('../edge-functions/_lib/upstashLedger.ts').UpstashEnv = primary) =>
    (await onRequestPost({ ...a, env, request })).status;
  const signed = captured!;
  assert.equal(await check(signed.clone(), {}), 403);
  assert.equal(await check(signed.clone(), preview), 403);
  assert.equal(await check(signed.clone(), { MEDIA_BRIDGE_SECRET: '01'.repeat(32) }), 403);
  assert.equal(await check(new Request(signed, { body: JSON.stringify({ ...op, mime: 'image/png' }) })), 403);
  const clock = t.mock.method(Date, 'now', () => Number(signed.headers.get('x-media-time')) + 61_000);
  assert.equal(await check(signed.clone()), 403);
  clock.mock.restore();
  await assert.rejects(send({ ...op, key: '../' + id }));
  await assert.rejects(send({ ...op, key: path + '-thumb', mime: 'audio/mp4' }));
  await assert.rejects(send({ op: 'asset-delete', key: path }));
  await assert.rejects(send({ op: 'asset-save', key: 'pa_' + '0'.repeat(20) + '/' + id, base64: sample.split(',')[1] }));
  assert.equal(a.assets.size, 0);
  assert.throws(() => mediaBridge({ ...preview, MEDIA_PRIMARY_ORIGIN: 'http://primary.invalid' }));
  assert.throws(() => mediaBridge({ ...preview, MEDIA_PRIMARY_ORIGIN: 'https://primary.invalid/api' }));
  await assert.rejects(mediaBridge({ MEDIA_PRIMARY_ORIGIN: preview.MEDIA_PRIMARY_ORIGIN })!(op), /secret/);
});

test('migration is dry-run by default, verifies originals and thumbnails, skips orphans and refuses overwrites', async () => {
  const a = stores(), b = stores();
  const thumb = new Blob([original, 'thumbnail']);
  const thumbnailPath = path + '-thumb';
  b.chats.set(path, original);
  b.chats.set(thumbnailPath, thumb);
  const digest = (await readBlob(b.mediaStore, 'owner', photo)).digest;
  const thumbDigest = (await readBlob(b.mediaStore, 'owner', photo, true)).digest;
  const orphan = 'owner/' + crypto.randomUUID();
  const source: Parameters<typeof migrateChatMedia>[0] = {
    ...b.mediaStore,
    async list(options) {
      const keys = options?.cursor ? [path, orphan] : [thumbnailPath];
      return { blobs: keys.map(key => ({ key, etag: '' })), directories: [], cursor: options?.cursor ? undefined : '2' };
    },
  };
  const target: Parameters<typeof migrateChatMedia>[1] = {
    ...a.mediaStore,
    async set(key, data) {
      assert.ok(data instanceof ArrayBuffer);
      assert.equal(a.chats.has(key), false);
      a.chats.set(key, new Blob([data]));
    },
  };
  const lookup = async (owner: string, key: string) => key === id ? { owner, media: photo, digest, thumbDigest } : null;
  assert.deepEqual(await migrateChatMedia(source, target, lookup),
    { pending: 2, copied: 0, existing: 0, untracked: 1, failed: 0 });
  assert.equal(a.chats.size, 0);
  assert.equal((await migrateChatMedia(source, target, lookup, true)).copied, 2);
  assert.equal(b.chats.size, 2);
  assert.equal((await migrateChatMedia(source, target, lookup, true)).existing, 2);
  a.chats.set(path, thumb);
  assert.equal((await migrateChatMedia(source, target, lookup, true)).failed, 1);
  assert.equal(a.chats.get(path), thumb);
  a.chats.clear();
  b.chats.set(path, thumb);
  const broken = await migrateChatMedia(source, target, lookup, true);
  assert.equal(broken.failed, 1);
  assert.equal(a.chats.has(path), false);
});
