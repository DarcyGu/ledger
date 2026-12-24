export const CHAT_IMAGE_CACHE_NAME = 'daxi-chat-images-v1';
export const PET_IMAGE_CACHE_NAME = 'daxi-pet-images-v1';
const SIZE_HEADER = 'X-Image-Cache-Bytes';

export type ImageCacheKind = 'chat' | 'pet';

export interface ChatImageCacheStats {
  bytes: number;
  count: number;
}

interface CacheBucket {
  name: string;
  memoryUrls: Map<string, string>;
  memorySizes: Map<string, number>;
  inflightBlobs: Map<string, Promise<Blob>>;
  clearVersion: number;
}

function createBucket(name: string): CacheBucket {
  return {
    name,
    memoryUrls: new Map(),
    memorySizes: new Map(),
    inflightBlobs: new Map(),
    clearVersion: 0,
  };
}

const petBucket: CacheBucket = createBucket(PET_IMAGE_CACHE_NAME);
const chatBuckets = new Map<string, CacheBucket>();
let activeChatAccountId: string | null = null;

export function getChatImageCacheName(accountId: string): string {
  return `${CHAT_IMAGE_CACHE_NAME}:${encodeURIComponent(accountId)}`;
}

function getChatBucket(accountId?: string | null): CacheBucket | null {
  const id = accountId === undefined ? activeChatAccountId : accountId;
  if (!id) return null;
  const name = getChatImageCacheName(id);
  let bucket = chatBuckets.get(name);
  if (!bucket) {
    bucket = createBucket(name);
    chatBuckets.set(name, bucket);
  }
  return bucket;
}

function getBucket(kind: ImageCacheKind, accountId?: string | null): CacheBucket | null {
  return kind === 'pet' ? petBucket : getChatBucket(accountId);
}

const refCounts = new Map<string, number>();
const staleUrls = new Set<string>();

function hasCacheApi(): boolean {
  return typeof window !== 'undefined' && 'caches' in window && typeof window.caches?.open === 'function';
}

function normalizeCacheKey(url: string): string {
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const parsed = new URL(url, base);
    if (parsed.origin !== base) return parsed.href;
    parsed.searchParams.delete('retry');
    return parsed.pathname + parsed.search;
  } catch {
    return url;
  }
}

function pathnameOf(key: string): string {
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    return new URL(key, base).pathname;
  } catch {
    return key.split('?')[0];
  }
}

export function formatCacheSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0KB';
  if (bytes < 1024) return '1KB';
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return kb < 10 ? `${kb.toFixed(1).replace(/\.0$/, '')}KB` : `${Math.round(kb)}KB`;
  }
  const mb = bytes / (1024 * 1024);
  return mb >= 100 ? `${Math.round(mb)}MB` : `${mb.toFixed(1)}MB`;
}

export function getMemoryCachedImageUrl(
  url: string | null | undefined,
  kind: ImageCacheKind = 'chat',
): string | null {
  if (!url || typeof window === 'undefined') return null;
  const bucket = getBucket(kind);
  return bucket?.memoryUrls.get(normalizeCacheKey(url)) ?? null;
}

export function retainImageUrl(objectUrl: string): void {
  if (!objectUrl.startsWith('blob:')) return;
  refCounts.set(objectUrl, (refCounts.get(objectUrl) ?? 0) + 1);
}

export function releaseImageUrl(objectUrl: string): void {
  if (!objectUrl.startsWith('blob:')) return;
  const next = (refCounts.get(objectUrl) ?? 1) - 1;
  if (next <= 0) {
    refCounts.delete(objectUrl);
    if (staleUrls.delete(objectUrl)) {
      URL.revokeObjectURL(objectUrl);
    }
  } else {
    refCounts.set(objectUrl, next);
  }
}

function retireObjectUrl(objectUrl: string): void {
  if ((refCounts.get(objectUrl) ?? 0) <= 0) {
    URL.revokeObjectURL(objectUrl);
  } else {
    staleUrls.add(objectUrl);
  }
}

function rememberObjectUrl(bucket: CacheBucket, key: string, blob: Blob, version: number): string {
  if (version !== bucket.clearVersion) {
    return URL.createObjectURL(blob);
  }
  const existing = bucket.memoryUrls.get(key);
  if (existing) return existing;
  const objectUrl = URL.createObjectURL(blob);
  bucket.memoryUrls.set(key, objectUrl);
  bucket.memorySizes.set(key, blob.size);
  return objectUrl;
}

async function readFromPersistentCache(bucket: CacheBucket, key: string): Promise<Blob | null> {
  if (!hasCacheApi()) return null;
  try {
    const cache = await window.caches.open(bucket.name);
    const match = await cache.match(key);
    if (!match) return null;
    const blob = await match.blob();
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

async function removeStaleSiblings(bucket: CacheBucket, key: string): Promise<void> {
  if (bucket === petBucket && !key.startsWith('/assets/pet/')) return;
  const targetPath = pathnameOf(key);
  for (const existingKey of Array.from(bucket.memoryUrls.keys())) {
    if (existingKey !== key && pathnameOf(existingKey) === targetPath) {
      const oldUrl = bucket.memoryUrls.get(existingKey);
      bucket.memoryUrls.delete(existingKey);
      bucket.memorySizes.delete(existingKey);
      if (oldUrl) retireObjectUrl(oldUrl);
    }
  }
  if (!hasCacheApi()) return;
  try {
    const cache = await window.caches.open(bucket.name);
    const requests = await cache.keys();
    for (const req of requests) {
      const reqKey = normalizeCacheKey(req.url);
      if (reqKey !== key && pathnameOf(reqKey) === targetPath) {
        await cache.delete(req);
      }
    }
  } catch {
    // Ignore cache pruning errors in restricted contexts.
  }
}

async function writeToPersistentCache(
  bucket: CacheBucket,
  kind: ImageCacheKind,
  key: string,
  blob: Blob,
  version: number,
): Promise<void> {
  if (version !== bucket.clearVersion || blob.size <= 0) return;
  if (kind === 'pet') {
    await removeStaleSiblings(bucket, key);
  }
  if (!hasCacheApi() || version !== bucket.clearVersion) return;
  try {
    const cache = await window.caches.open(bucket.name);
    const response = new Response(blob, {
      status: 200,
      headers: {
        'Content-Type': blob.type || (kind === 'pet' ? 'image/webp' : 'image/jpeg'),
        [SIZE_HEADER]: String(blob.size),
      },
    });
    if (version !== bucket.clearVersion) return;
    await cache.put(key, response);
  } catch {
    // Ignore storage quota or restricted context errors; memory cache still works.
  }
}

function isValidImageBlob(response: Response, blob: Blob): boolean {
  if (blob.size <= 0) return false;
  const headerType = (response.headers.get('content-type') || '').toLowerCase();
  const blobType = (blob.type || '').toLowerCase();
  if (headerType && !headerType.startsWith('image/')) return false;
  if (!headerType && blobType && !blobType.startsWith('image/')) return false;
  return true;
}

export async function loadCachedImageBlob(
  url: string,
  options?: { bypassCache?: boolean; cache?: ImageCacheKind; accountId?: string | null },
): Promise<Blob> {
  const kind = options?.cache ?? 'chat';
  const bucket = getBucket(kind, options?.accountId);
  const key = normalizeCacheKey(url);
  const bypass = Boolean(options?.bypassCache);
  const version = bucket?.clearVersion ?? 0;

  if (!bypass && bucket) {
    const pending = bucket.inflightBlobs.get(key);
    if (pending) return pending;
  }

  const task = (async () => {
    if (!bypass && bucket) {
      const cached = await readFromPersistentCache(bucket, key);
      if (cached) return cached;
    }
    const response = await fetch(key, {
      credentials: kind === 'chat' ? 'include' : 'same-origin',
      ...(kind === 'pet' && bypass ? { cache: 'reload' as const } : {}),
    });
    if (!response.ok) {
      throw new Error('图片加载失败');
    }
    const blob = await response.blob();
    if (!isValidImageBlob(response, blob)) {
      throw new Error('图片加载失败');
    }
    if (bucket) {
      void writeToPersistentCache(bucket, kind, key, blob, version);
    }
    return blob;
  })();

  if (!bypass && bucket) {
    bucket.inflightBlobs.set(key, task);
  }
  try {
    return await task;
  } finally {
    if (!bypass && bucket && bucket.inflightBlobs.get(key) === task) {
      bucket.inflightBlobs.delete(key);
    }
  }
}

export async function loadCachedImageUrl(
  url: string,
  options?: { bypassCache?: boolean; cache?: ImageCacheKind; accountId?: string | null },
): Promise<string> {
  const kind = options?.cache ?? 'chat';
  const bucket = getBucket(kind, options?.accountId);
  const key = normalizeCacheKey(url);
  const bypass = Boolean(options?.bypassCache);
  if (!bypass && bucket) {
    const hit = bucket.memoryUrls.get(key);
    if (hit) return hit;
  }
  const version = bucket?.clearVersion ?? 0;
  const blob = await loadCachedImageBlob(key, {
    bypassCache: bypass,
    cache: kind,
    accountId: options?.accountId,
  });
  if (!bucket) {
    const tempUrl = URL.createObjectURL(blob);
    staleUrls.add(tempUrl);
    return tempUrl;
  }
  return rememberObjectUrl(bucket, key, blob, version);
}

export async function readPersistentImageCacheUrl(
  url: string,
  kind: ImageCacheKind = 'chat',
  accountId?: string | null,
): Promise<string | null> {
  const bucket = getBucket(kind, accountId);
  if (!bucket) return null;
  const key = normalizeCacheKey(url);
  const hit = bucket.memoryUrls.get(key);
  if (hit) return hit;
  const version = bucket.clearVersion;
  const blob = await readFromPersistentCache(bucket, key);
  if (!blob) return null;
  return rememberObjectUrl(bucket, key, blob, version);
}

export async function pruneStalePetImageCache(versions: Record<string, string>): Promise<void> {
  const bucket = petBucket;
  const isCurrent = (key: string) => {
    const match = /^\/assets\/pet\/([^/?]+)\.webp(?:\?v=([^&]+))?$/.exec(key);
    if (!match) return key.startsWith('/api/pet/asset?id=');
    const expected = versions[match[1]];
    return expected ? match[2] === expected : !match[2];
  };
  for (const key of Array.from(bucket.memoryUrls.keys())) {
    if (!isCurrent(key)) {
      const oldUrl = bucket.memoryUrls.get(key);
      bucket.memoryUrls.delete(key);
      bucket.memorySizes.delete(key);
      if (oldUrl) retireObjectUrl(oldUrl);
    }
  }
  if (!hasCacheApi()) return;
  try {
    const exists = await window.caches.has(bucket.name);
    if (!exists) return;
    const cache = await window.caches.open(bucket.name);
    const keys = await cache.keys();
    for (const req of keys) {
      if (!isCurrent(normalizeCacheKey(req.url))) {
        await cache.delete(req);
      }
    }
  } catch {
    // Ignore pruning errors in restricted contexts.
  }
}

async function getBucketStats(bucket: CacheBucket): Promise<ChatImageCacheStats> {
  if (!hasCacheApi()) {
    let bytes = 0;
    for (const size of bucket.memorySizes.values()) bytes += size;
    return { bytes, count: bucket.memorySizes.size };
  }
  try {
    const exists = await window.caches.has(bucket.name);
    if (!exists) return { bytes: 0, count: 0 };
    const cache = await window.caches.open(bucket.name);
    const keys = await cache.keys();
    let bytes = 0;
    let count = 0;
    for (const request of keys) {
      const response = await cache.match(request);
      if (!response) continue;
      const declared = Number(response.headers.get(SIZE_HEADER));
      if (Number.isFinite(declared) && declared > 0) {
        bytes += declared;
      } else {
        bytes += (await response.blob()).size;
      }
      count += 1;
    }
    return { bytes, count };
  } catch {
    return { bytes: 0, count: 0 };
  }
}

function retireBucketMemory(bucket: CacheBucket): void {
  bucket.clearVersion += 1;
  bucket.inflightBlobs.clear();
  for (const objectUrl of bucket.memoryUrls.values()) {
    retireObjectUrl(objectUrl);
  }
  bucket.memoryUrls.clear();
  bucket.memorySizes.clear();
}

export function setChatImageCacheAccount(accountId: string | null): void {
  const next = accountId || null;
  if (activeChatAccountId === next) return;
  if (activeChatAccountId) {
    const prevBucket = chatBuckets.get(getChatImageCacheName(activeChatAccountId));
    if (prevBucket) retireBucketMemory(prevBucket);
  }
  activeChatAccountId = next;
}

export async function getImageCacheStats(accountId?: string | null): Promise<ChatImageCacheStats> {
  const [chatStats, petStats] = await Promise.all([
    getChatImageCacheStats(accountId),
    getBucketStats(petBucket),
  ]);
  return {
    bytes: chatStats.bytes + petStats.bytes,
    count: chatStats.count + petStats.count,
  };
}

export async function getChatImageCacheStats(accountId?: string | null): Promise<ChatImageCacheStats> {
  const bucket = getChatBucket(accountId);
  if (!bucket) return { bytes: 0, count: 0 };
  return getBucketStats(bucket);
}

async function clearBucket(bucket: CacheBucket): Promise<void> {
  retireBucketMemory(bucket);
  if (hasCacheApi()) {
    try {
      await window.caches.delete(bucket.name);
    } catch {
      // Ignore deletion errors in restricted contexts.
    }
  }
}

export async function clearChatImageCache(accountId?: string | null): Promise<void> {
  const bucket = getChatBucket(accountId);
  if (!bucket) return;
  await clearBucket(bucket);
}

export async function clearImageCachesForAccount(accountId?: string | null): Promise<void> {
  const tasks: Promise<void>[] = [clearBucket(petBucket)];
  const chatBucket = getChatBucket(accountId);
  if (chatBucket) tasks.push(clearBucket(chatBucket));
  await Promise.all(tasks);
}

export async function clearAllImageCaches(): Promise<void> {
  await Promise.all([
    ...Array.from(chatBuckets.values(), bucket => clearBucket(bucket)),
    clearBucket(petBucket),
  ]);
}
