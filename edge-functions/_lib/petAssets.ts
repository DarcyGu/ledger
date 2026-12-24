import { getStore } from '@edgeone/pages-blob';
import { sanitizeRuntimeConfig } from './runtimeConfig.ts';
import { ADMIN_CONFIG_KEY, PET_ASSET_KEY_PREFIX, createConfigStore, type ConfigStoreAdapter } from './runtimeConfigStore.ts';
import { sha256Hex, type UpstashEnv } from './upstashLedger.ts';
import { mediaBridge } from './mediaBridge.ts';

// Two deployments sharing Redis must use the same project for catalog objects.
export interface PetAssetBlob {
  set(key: string, data: ArrayBuffer): Promise<void>;
  get(key: string, options: { type: 'arrayBuffer'; consistency: 'strong' }): Promise<ArrayBuffer | null>;
  delete(key: string): Promise<void>;
}
function petStore(env?: UpstashEnv, storage?: PetAssetBlob): PetAssetBlob {
  const bridge = mediaBridge(env);
  if (!bridge) return storage ?? getStore('pet-catalog');
  return {
    async set(key, data) {
      const res = await bridge({ op: 'asset-save', key, base64: bytesToBase64(new Uint8Array(data)) });
      if (res.status !== 204) throw Error('Pet upload failed');
    },
    async get(key) {
      const res = await bridge({ op: 'asset-read', key });
      return res.ok ? res.arrayBuffer() : null;
    },
    async delete(key) {
      const res = await bridge({ op: 'asset-delete', key });
      if (res.status !== 204) throw Error('Pet cleanup failed');
    },
  };
}
export const MAX_PET_ASSET_BYTES = 600 * 1024;

export type AllowedPetAssetMime = 'image/webp' | 'image/png' | 'image/jpeg';

const ASSET_ID_RE = /^pa_[a-f0-9]{16,32}$/;

interface StoredPetAsset {
  mime: AllowedPetAssetMime;
  data?: string;
  path?: string;
  bytes: number;
  createdAt: string;
}

const memoryAssetCache = new Map<string, { mime: AllowedPetAssetMime; bytes: Uint8Array }>();

export function isValidPetAssetId(id: unknown): id is string {
  return typeof id === 'string' && ASSET_ID_RE.test(id);
}

function detectImageMime(bytes: Uint8Array): AllowedPetAssetMime | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4e
    && bytes[3] === 0x47
    && bytes[4] === 0x0d
    && bytes[5] === 0x0a
    && bytes[6] === 0x1a
    && bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52
    && bytes[1] === 0x49
    && bytes[2] === 0x46
    && bytes[3] === 0x46
    && bytes[8] === 0x57
    && bytes[9] === 0x45
    && bytes[10] === 0x42
    && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

function base64ToBytes(base64: string): Uint8Array | null {
  try {
    const clean = base64.replace(/\s+/g, '');
    if (!clean || clean.length % 4 === 1) return null;
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(clean, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x4000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  }
  return btoa(bin);
}

export function parsePetAssetDataUrl(dataUrl: unknown): {
  ok: true;
  mime: AllowedPetAssetMime;
  bytes: Uint8Array;
  base64: string;
} | { ok: false; error: string } {
  if (typeof dataUrl !== 'string') {
    return { ok: false, error: '请上传 PNG、WebP 或 JPEG 格式图片' };
  }
  const match = /^data:image\/(webp|png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) {
    return { ok: false, error: '仅支持 PNG、WebP 或 JPEG 格式图片' };
  }
  return parsePetAssetBase64(match[2]);
}

export function parsePetAssetBase64(base64: string) {
  const bytes = base64ToBytes(base64);
  if (!bytes || bytes.length === 0) {
    return { ok: false, error: '图片内容解析失败' } as const;
  }
  if (bytes.length > MAX_PET_ASSET_BYTES) {
    return { ok: false, error: `图片压缩后仍超过 ${Math.round(MAX_PET_ASSET_BYTES / 1024)}KB 上限` } as const;
  }
  const detectedMime = detectImageMime(bytes);
  if (!detectedMime) {
    return { ok: false, error: '图片文件头校验失败，请换一张有效图片' } as const;
  }
  return {
    ok: true as const,
    mime: detectedMime,
    bytes,
    base64: bytesToBase64(bytes),
  };
}

export async function savePetAsset(
  env: UpstashEnv | undefined,
  dataUrl: unknown,
  store?: ConfigStoreAdapter,
  storage?: PetAssetBlob,
): Promise<{
  ok: true;
  id: string;
  url: string;
  mime: AllowedPetAssetMime;
  bytes: number;
} | { ok: false; error: string }> {
  const parsed = parsePetAssetDataUrl(dataUrl);
  if (!parsed.ok) return parsed;

  const activeStore = store ?? createConfigStore(env);
  const digest = await sha256Hex(parsed.base64);
  const id = `pa_${digest.slice(0, 20)}`;
  const record: StoredPetAsset = {
    mime: parsed.mime,
    ...(activeStore.mode === 'memory' ? { data: parsed.base64 } : { path: id + '/' + crypto.randomUUID() }),
    bytes: parsed.bytes.length,
    createdAt: new Date().toISOString(),
  };
  if (record.path) {
    const blob = petStore(env, storage);
    await blob.set(record.path, new Uint8Array(parsed.bytes).buffer);
    // Concurrent uploads of identical bytes share one immutable asset ID.
    if (!await activeStore.setNx(PET_ASSET_KEY_PREFIX + id, JSON.stringify(record))) await blob.delete(record.path);
  } else {
    await activeStore.set(PET_ASSET_KEY_PREFIX + id, JSON.stringify(record));
  }
  rememberAsset(id, parsed.mime, parsed.bytes);
  return {
    ok: true,
    id,
    url: `/api/pet/asset?id=${id}`,
    mime: parsed.mime,
    bytes: parsed.bytes.length,
  };
}

function rememberAsset(id: string, mime: AllowedPetAssetMime, bytes: Uint8Array) {
  if (memoryAssetCache.size >= 60 && !memoryAssetCache.has(id)) {
    const oldest = memoryAssetCache.keys().next().value;
    if (oldest) memoryAssetCache.delete(oldest);
  }
  memoryAssetCache.set(id, { mime, bytes });
}

export async function loadPetAsset(
  env: UpstashEnv | undefined,
  rawId: unknown,
  store?: ConfigStoreAdapter,
  storage?: PetAssetBlob,
): Promise<{ mime: AllowedPetAssetMime; bytes: Uint8Array } | null> {
  if (!isValidPetAssetId(rawId)) return null;
  const cached = memoryAssetCache.get(rawId);
  if (cached) return cached;

  const activeStore = store ?? createConfigStore(env);
  const raw = await activeStore.get(PET_ASSET_KEY_PREFIX + rawId);
  if (!raw) return null;
  const parsed = JSON.parse(raw) as StoredPetAsset;
  const buffer = parsed.path ? await petStore(env, storage).get(parsed.path, { type: 'arrayBuffer', consistency: 'strong' }) : null;
  const bytes = buffer ? new Uint8Array(buffer) : parsed.data ? base64ToBytes(parsed.data) : null;
  if (!bytes) return null;
  const mime = detectImageMime(bytes);
  if (!mime) return null;
  if (parsed.path && (bytes.length !== parsed.bytes || rawId !== 'pa_' + (await sha256Hex(bytesToBase64(bytes))).slice(0, 20))) {
    throw Error('Pet asset content mismatch');
  }
  rememberAsset(rawId, mime, bytes);
  return { mime, bytes };
}

export function clearPetAssetCacheForTests(): void {
  memoryAssetCache.clear();
}

export async function listPetAssets(store: ConfigStoreAdapter) {
  const [keys, raw] = await Promise.all([store.keys(PET_ASSET_KEY_PREFIX), store.get(ADMIN_CONFIG_KEY)]);
  const items = sanitizeRuntimeConfig(JSON.parse(raw || '{}')).pet.catalog;
  const result = [];
  for (let i = 0; i < keys.length; i += 20) {
    const batch = await Promise.all(keys.slice(i, i + 20).map(async key => {
      const value = await store.get(key);
      if (!value) return;
      const id = key.slice(PET_ASSET_KEY_PREFIX.length);
      const { bytes, createdAt, mime } = JSON.parse(value) as StoredPetAsset;
      const url = '/api/pet/asset?id=' + id;
      return { id, url, bytes, mime, createdAt, references: items.filter(item => item.imageUrl === url).map(item => item.name) };
    }));
    for (const item of batch) if (item) result.push(item);
  }
  return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deletePetAsset(store: ConfigStoreAdapter, env: UpstashEnv | undefined, id: unknown, storage?: PetAssetBlob) {
  if (!isValidPetAssetId(id)) return '素材编号无效';
  const key = PET_ASSET_KEY_PREFIX + id;
  const [raw, metadata] = await Promise.all([store.get(ADMIN_CONFIG_KEY), store.get(key)]);
  if (!metadata) return '素材已删除';
  if (sanitizeRuntimeConfig(JSON.parse(raw || '{}')).pet.catalog.some(i => i.imageUrl === '/api/pet/asset?id=' + id)) {
    return '请先移除所有商品对这张图片的引用并保存';
  }
  const { path } = JSON.parse(metadata) as StoredPetAsset;
  const blob = path ? petStore(env, storage) : undefined;
  if (await store.commit(raw, '', [], [], key) !== 1) return '配置已更新，请重新加载';
  memoryAssetCache.delete(id);
  if (path && blob) {
    try { await blob.delete(path); }
    catch {
      await store.setNx(key, metadata);
      return '清理图片失败，请稍后重试';
    }
  }
}
