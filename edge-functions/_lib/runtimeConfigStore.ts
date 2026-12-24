import {
  createDefaultRuntimeConfig, catalogError,
  sanitizeRuntimeConfig,
  type RuntimeConfig,
  type RuntimeConfigSection,
} from './runtimeConfig.ts';
import {
  getUpstashConfig,
  hashPasswordPbkdf2,
  jsonResponse,
  readEnv,
  redisCmd,
  sha256Hex,
  verifyPasswordPbkdf2,
  type EdgeRequestContext,
  type UpstashEnv, type UpstashConfig,
} from './upstashLedger.ts';

export const PET_USED_KEY = 'daxi:admin:pet-used';
export const PET_ASSET_KEY_PREFIX = 'daxi:admin:pet-asset:';
export const ADMIN_CONFIG_KEY = 'daxi:admin:config';
export const ADMIN_CRED_KEY = 'daxi:admin:cred';
export const ADMIN_SESSION_PREFIX = 'daxi:admin:session:';
export const ADMIN_SESSION_LIST_KEY = 'daxi:admin:sessions';
export const ADMIN_SESSION_TTL_SECONDS = 24 * 3600;
const CONFIG_CACHE_TTL_MS = 30_000;
const DEFAULT_ADMIN_USERNAME = 'darcy';
const MAX_LOGIN_FAILURES = 8;
const LOGIN_LOCK_MS = 5 * 60 * 1000;

export interface ConfigStoreAdapter {
  readonly mode: 'upstash-redis' | 'memory';
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  setNx(key: string, value: string): Promise<boolean>;
  del(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
  // Atomically guard config edits against other admins, purchases and asset removal.
  commit(raw: string | null, next: string, removed: string[], assets: string[], deleteKey?: string): Promise<number>;
}

interface StoredAdminCredential {
  username: string;
  passwordHash: string;
  updatedAt: string;
}

interface StoredAdminSession {
  username: string;
  createdAt: string;
  expiresAt: number;
}

const memoryEntries = new Map<string, { value: string; expiresAt: number | null }>();
const loginFailures = new Map<string, { count: number; lockUntil: number }>();

const usedItems = new Set<string>();
export function markLocalPetItemUsed(id: string) { usedItems.add(id); }

const memoryAdapter: ConfigStoreAdapter = {
  mode: 'memory',
  async keys(prefix) { return [...memoryEntries.keys()].filter(k => k.startsWith(prefix)); },
  async commit(raw, next, removed, assets, deleteKey) {
    if ((memoryEntries.get(ADMIN_CONFIG_KEY)?.value ?? null) !== raw) return 0;
    if (removed.some(id => usedItems.has(id))) return -1;
    if (assets.some(key => !memoryEntries.has(key))) return -2;
    if (deleteKey) memoryEntries.delete(deleteKey);
    else memoryEntries.set(ADMIN_CONFIG_KEY, { value: next, expiresAt: null });
    return 1;
  },
  async get(key) {
    const entry = memoryEntries.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      memoryEntries.delete(key);
      return null;
    }
    return entry.value;
  },
  async set(key, value, ttlSeconds) {
    memoryEntries.set(key, {
      value,
      expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
    });
  },
  async setNx(key, value) {
    const existing = await this.get(key);
    if (existing !== null) return false;
    memoryEntries.set(key, { value, expiresAt: null });
    return true;
  },
  async del(key) {
    memoryEntries.delete(key);
  },
};

// Only a destructive catalog edit needs this one-time backfill. Never scan on
// room reads or purchases. New acquisitions update the set in commitRoom.
async function indexExistingItems(store: ConfigStoreAdapter, cfg: UpstashConfig) {
  const marker = PET_USED_KEY + ':indexed';
  if (await store.get(marker)) return;
  const ids = new Set<string>();
  const add = (id: unknown) => { if (typeof id === 'string' && id) ids.add(id); };
  const keys = await store.keys('ledger:pet:');
  const rooms = keys.filter(key => /^ledger:pet:[^:]+:[^:]+$/.test(key));
  for (let i = 0; i < rooms.length; i += 50) {
    const rows = await redisCmd<(string | null)[]>(cfg, 'MGET', ...rooms.slice(i, i + 50));
    for (const row of rows) {
      if (!row) continue;
      const pet = JSON.parse(row);
      add(pet.equippedAccessory);
      for (const field of [pet.unlockedItems, pet.equippedAccessories, pet.equippedDecorations]) {
        if (field) Object.values(field).forEach(add);
      }
    }
  }
  for (const key of keys.filter(key => /^ledger:pet:coins:[^:]+:[^:]+$/.test(key))) {
    for (let offset = 0; ; offset += 250) {
      const entries = await redisCmd<string[]>(cfg, 'LRANGE', key, offset, offset + 249);
      for (const entry of entries) add(JSON.parse(entry).itemId);
      if (entries.length < 250) break;
    }
  }
  if (ids.size) await redisCmd(cfg, 'SADD', PET_USED_KEY, ...ids);
  await store.set(marker, '1');
}

export function createConfigStore(env?: UpstashEnv): ConfigStoreAdapter {
  const upstash = getUpstashConfig(env);
  if (!upstash) return memoryAdapter;
  return {
    mode: 'upstash-redis',
    async keys(prefix) {
      const keys = new Set<string>();
      let cursor = '0';
      do {
        const result = await redisCmd<[string, string[]]>(upstash, 'SCAN', cursor, 'MATCH', prefix + '*', 'COUNT', 250);
        result[1].forEach(k => keys.add(k));
        cursor = String(result[0]);
      } while (cursor !== '0');
      return [...keys];
    },
    async commit(raw, next, removed, assets, deleteKey) {
      if (removed.length) await indexExistingItems(this, upstash);
      return redisCmd<number>(upstash, 'EVAL', `
        if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
        for i=4,#ARGV do
          if redis.call('SISMEMBER', KEYS[2], ARGV[i]) == 1 then return -1 end
        end
        for i=4,#KEYS do
          if redis.call('EXISTS', KEYS[i]) == 0 then return -2 end
        end
        if ARGV[3] == 'delete' then redis.call('DEL', KEYS[3])
        else redis.call('SET', KEYS[1], ARGV[2]) end
        return 1
      `, 3 + assets.length, ADMIN_CONFIG_KEY, PET_USED_KEY, deleteKey ?? ADMIN_CONFIG_KEY,
        ...assets, raw ?? '', next, deleteKey ? 'delete' : 'save', ...removed);
    },
    async get(key) {
      return redisCmd<string | null>(upstash, 'GET', key);
    },
    async set(key, value, ttlSeconds) {
      if (ttlSeconds && ttlSeconds > 0) {
        await redisCmd(upstash, 'SET', key, value, 'EX', Math.ceil(ttlSeconds));
      } else {
        await redisCmd(upstash, 'SET', key, value);
      }
    },
    async setNx(key, value) {
      const res = await redisCmd<string | null>(upstash, 'SET', key, value, 'NX');
      return res === 'OK';
    },
    async del(key) {
      await redisCmd(upstash, 'DEL', key);
    },
  };
}

let cachedConfig: { value: RuntimeConfig; expiresAt: number; mode: string } | null = null;

export function invalidateRuntimeConfigCache(): void {
  cachedConfig = null;
}

export async function getRuntimeConfig(
  env?: UpstashEnv,
  options?: { forceRefresh?: boolean; store?: ConfigStoreAdapter },
): Promise<RuntimeConfig> {
  const store = options?.store ?? createConfigStore(env);
  const now = Date.now();
  if (!options?.forceRefresh && cachedConfig && cachedConfig.mode === store.mode && cachedConfig.expiresAt > now) {
    return cachedConfig.value;
  }
  try {
    const raw = await store.get(ADMIN_CONFIG_KEY);
    const value = raw ? sanitizeRuntimeConfig(JSON.parse(raw)) : createDefaultRuntimeConfig();
    cachedConfig = { value, expiresAt: now + CONFIG_CACHE_TTL_MS, mode: store.mode };
    return value;
  } catch (error) {
    if (options?.forceRefresh) throw error;
    return cachedConfig?.mode === store.mode ? cachedConfig.value : createDefaultRuntimeConfig();
  }
}

export class ConfigError extends Error {}
export function configFailure(error: unknown) {
  return error instanceof ConfigError ? jsonResponse({ error: error.message }, 409)
    : jsonResponse({ error: '配置存储暂时不可用，请重试' }, 503);
}
const conflict = '配置已更新，请重新加载后台后再操作';

export async function saveRuntimeConfig(
  store: ConfigStoreAdapter,
  nextInput: unknown,
  options?: { replaceAll?: boolean; expectedVersion?: number },
): Promise<RuntimeConfig> {
  const currentRaw = await store.get(ADMIN_CONFIG_KEY);
  const current = currentRaw ? sanitizeRuntimeConfig(JSON.parse(currentRaw)) : createDefaultRuntimeConfig();
  const base = options?.replaceAll ? createDefaultRuntimeConfig() : current;
  const sanitized = sanitizeRuntimeConfig(nextInput, base);
  const input = nextInput as Partial<RuntimeConfig>;
  const version = options?.replaceAll ? options.expectedVersion : input?.version;
  if (version !== undefined && version !== current.version) throw new ConfigError(conflict);
  const invalid = catalogError(input?.pet, sanitized.pet);
  if (invalid) throw new ConfigError(invalid);
  const next = new Map(sanitized.pet.catalog.map(i => [i.id, i]));
  const removed: string[] = [];
  for (const old of current.pet.catalog) {
    const item = next.get(old.id);
    if (!item) {
      removed.push(old.id);
      delete sanitized.pet.placements[old.id];
    } else if (old.status !== 'draft' && (old.slot !== item.slot || old.category !== item.category || item.status === 'draft')) {
      throw new ConfigError(old.name + ' 已发布，不能更换位置类型或退回草稿，请复制为新商品');
    }
  }
  const assets = [...new Set(sanitized.pet.catalog.flatMap(i => i.imageUrl?.startsWith('/api/pet/asset?id=')
    ? [PET_ASSET_KEY_PREFIX + i.imageUrl.split('=')[1]] : []))];
  const saved: RuntimeConfig = {
    ...sanitized,
    version: current.version + 1,
    updatedAt: new Date().toISOString(),
  };
  const result = await store.commit(currentRaw, JSON.stringify(saved), removed, assets);
  if (result === -1) throw new ConfigError('已有人拥有该商品，不能删除。请保留商品并下架或归档');
  if (result === -2) throw new ConfigError('引用的素材不存在，请重新上传图片');
  if (result !== 1) throw new ConfigError(conflict);
  cachedConfig = { value: saved, expiresAt: Date.now() + CONFIG_CACHE_TTL_MS, mode: store.mode };
  return saved;
}

export async function resetRuntimeConfig(
  store: ConfigStoreAdapter,
  section?: RuntimeConfigSection | 'all',
  expectedVersion?: number,
): Promise<RuntimeConfig> {
  const defaults = createDefaultRuntimeConfig();
  if (!section || section === 'all') {
    return saveRuntimeConfig(store, defaults, { replaceAll: true, expectedVersion });
  }
  const currentRaw = await store.get(ADMIN_CONFIG_KEY);
  const current = currentRaw ? sanitizeRuntimeConfig(JSON.parse(currentRaw)) : createDefaultRuntimeConfig();
  const merged = {
    ...current,
    [section]: defaults[section],
  };
  return saveRuntimeConfig(store, merged, { replaceAll: true, expectedVersion: expectedVersion ?? current.version });
}

export function getAdminUsername(env?: UpstashEnv): string {
  const fromEnv = readEnv(env, 'ADMIN_USERNAME');
  return (fromEnv || DEFAULT_ADMIN_USERNAME).trim();
}

export function getEnvAdminPassword(env?: UpstashEnv): string {
  return readEnv(env, 'ADMIN_PASSWORD');
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const ab = new TextEncoder().encode(a);
  const bb = new TextEncoder().encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

export async function readAdminCredential(store: ConfigStoreAdapter): Promise<StoredAdminCredential | null> {
  const raw = await store.get(ADMIN_CRED_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredAdminCredential;
    if (parsed && typeof parsed.passwordHash === 'string' && typeof parsed.username === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getAdminAuthStatus(env?: UpstashEnv, store?: ConfigStoreAdapter) {
  const activeStore = store ?? createConfigStore(env);
  const envPassword = getEnvAdminPassword(env);
  const envManaged = Boolean(envPassword);
  const stored = envManaged ? null : await readAdminCredential(activeStore);
  const username = getAdminUsername(env);
  return {
    initialized: envManaged || Boolean(stored),
    envManaged,
    username,
    storageMode: activeStore.mode,
    updatedAt: stored?.updatedAt ?? null,
  };
}

export async function setupInitialAdminPassword(
  env: UpstashEnv | undefined,
  password: string,
  store?: ConfigStoreAdapter,
): Promise<{ ok: true; username: string } | { ok: false; status: number; error: string }> {
  const activeStore = store ?? createConfigStore(env);
  if (getEnvAdminPassword(env)) {
    return { ok: false, status: 409, error: '当前环境已通过 ADMIN_PASSWORD 配置密码，请直接登录' };
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    return { ok: false, status: 400, error: '密码长度需在 6 到 128 位之间' };
  }
  const username = getAdminUsername(env);
  const passwordHash = await hashPasswordPbkdf2(password);
  const record: StoredAdminCredential = {
    username,
    passwordHash,
    updatedAt: new Date().toISOString(),
  };
  const claimed = await activeStore.setNx(ADMIN_CRED_KEY, JSON.stringify(record));
  if (!claimed) {
    return { ok: false, status: 409, error: '管理员密码已初始化，请直接登录' };
  }
  return { ok: true, username };
}

export async function verifyAdminPassword(
  env: UpstashEnv | undefined,
  password: string,
  store?: ConfigStoreAdapter,
): Promise<boolean> {
  if (typeof password !== 'string' || !password) return false;
  const envPassword = getEnvAdminPassword(env);
  if (envPassword) {
    return constantTimeStringEqual(password, envPassword);
  }
  const activeStore = store ?? createConfigStore(env);
  const stored = await readAdminCredential(activeStore);
  if (!stored) return false;
  return verifyPasswordPbkdf2(password, stored.passwordHash);
}

function getClientKey(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = request.headers.get('x-real-ip')?.trim();
  return fwd || realIp || 'global';
}

export function checkAdminLoginRateLimit(request: Request): { ok: true } | { ok: false; retryAfterSeconds: number } {
  const key = getClientKey(request);
  const entry = loginFailures.get(key);
  if (!entry) return { ok: true };
  if (entry.lockUntil > Date.now()) {
    return { ok: false, retryAfterSeconds: Math.ceil((entry.lockUntil - Date.now()) / 1000) };
  }
  if (entry.lockUntil !== 0 && entry.lockUntil <= Date.now()) {
    loginFailures.delete(key);
  }
  return { ok: true };
}

export function recordAdminLoginResult(request: Request, success: boolean): void {
  const key = getClientKey(request);
  if (success) {
    loginFailures.delete(key);
    return;
  }
  const prev = loginFailures.get(key) ?? { count: 0, lockUntil: 0 };
  const count = prev.count + 1;
  loginFailures.set(key, {
    count,
    lockUntil: count >= MAX_LOGIN_FAILURES ? Date.now() + LOGIN_LOCK_MS : 0,
  });
}

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function readSessionHashes(store: ConfigStoreAdapter): Promise<string[]> {
  const raw = await store.get(ADMIN_SESSION_LIST_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function createAdminSession(store: ConfigStoreAdapter, username: string): Promise<string> {
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const session: StoredAdminSession = {
    username,
    createdAt: new Date().toISOString(),
    expiresAt: Date.now() + ADMIN_SESSION_TTL_SECONDS * 1000,
  };
  await store.set(ADMIN_SESSION_PREFIX + tokenHash, JSON.stringify(session), ADMIN_SESSION_TTL_SECONDS);
  const hashes = await readSessionHashes(store);
  const next = [...hashes.filter((h) => h !== tokenHash).slice(-19), tokenHash];
  await store.set(ADMIN_SESSION_LIST_KEY, JSON.stringify(next), ADMIN_SESSION_TTL_SECONDS);
  return token;
}

export function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get('authorization');
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

export async function verifyAdminSession(
  ctx: EdgeRequestContext,
  store?: ConfigStoreAdapter,
): Promise<{ username: string; tokenHash: string } | null> {
  const token = extractBearerToken(ctx.request);
  if (!token) return null;
  const activeStore = store ?? createConfigStore(ctx.env);
  const tokenHash = await sha256Hex(token);
  const raw = await activeStore.get(ADMIN_SESSION_PREFIX + tokenHash);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as StoredAdminSession;
    if (!session || session.expiresAt <= Date.now()) {
      await activeStore.del(ADMIN_SESSION_PREFIX + tokenHash);
      return null;
    }
    return { username: session.username, tokenHash };
  } catch {
    return null;
  }
}

export async function revokeAdminSession(store: ConfigStoreAdapter, tokenHash: string): Promise<void> {
  await store.del(ADMIN_SESSION_PREFIX + tokenHash);
  const hashes = await readSessionHashes(store);
  const next = hashes.filter((h) => h !== tokenHash);
  await store.set(ADMIN_SESSION_LIST_KEY, JSON.stringify(next), ADMIN_SESSION_TTL_SECONDS);
}

export async function revokeOtherAdminSessions(store: ConfigStoreAdapter, keepTokenHash: string): Promise<void> {
  const hashes = await readSessionHashes(store);
  await Promise.all(
    hashes.filter((h) => h !== keepTokenHash).map((h) => store.del(ADMIN_SESSION_PREFIX + h)),
  );
  await store.set(ADMIN_SESSION_LIST_KEY, JSON.stringify([keepTokenHash]), ADMIN_SESSION_TTL_SECONDS);
}

export async function changeAdminPassword(
  env: UpstashEnv | undefined,
  currentPassword: string,
  newPassword: string,
  keepTokenHash: string,
  store?: ConfigStoreAdapter,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  if (getEnvAdminPassword(env)) {
    return { ok: false, status: 409, error: '当前由环境变量 ADMIN_PASSWORD 管理，请在部署设置中修改 Secrets' };
  }
  if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 128) {
    return { ok: false, status: 400, error: '新密码长度需在 6 到 128 位之间' };
  }
  const activeStore = store ?? createConfigStore(env);
  const valid = await verifyAdminPassword(env, currentPassword, activeStore);
  if (!valid) {
    return { ok: false, status: 401, error: '原密码不正确' };
  }
  const username = getAdminUsername(env);
  const passwordHash = await hashPasswordPbkdf2(newPassword);
  const record: StoredAdminCredential = {
    username,
    passwordHash,
    updatedAt: new Date().toISOString(),
  };
  await activeStore.set(ADMIN_CRED_KEY, JSON.stringify(record));
  await revokeOtherAdminSessions(activeStore, keepTokenHash);
  return { ok: true };
}

export function requireAdminResponse(): Response {
  return jsonResponse({ error: '请先登录管理后台' }, 401);
}

export function resetAdminMemoryStoreForTests(): void {
  usedItems.clear();
  memoryEntries.clear();
  loginFailures.clear();
  cachedConfig = null;
}
