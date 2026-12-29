import { indexKeys } from './ledgerMonths.ts';
import {
  expensesHashKey,
  getUserById,
  hashPasswordPbkdf2,
  normalizeUsername,
  redisCmd,
  redisPipeline,
  registerUpstashUser,
  unpairUser,
  userPatchCommand,
  userKeyById,
  type StoredUserRecord,
  type UpstashConfig,
} from './upstashLedger.ts';

export interface AdminUserSummary {
  id: string;
  username: string;
  avatar: string | null;
  partnerId: string | null;
  partnerUsername: string | null;
  createdAt: string;
  lastVerifiedAt: string | null;
  expenseCount: number;
  disabled: boolean;
  dailyDigestEnabled: boolean;
  pairDailyDigestActive: boolean;
  activeSessions: number;
}

export interface AdminUsersListResult {
  users: AdminUserSummary[];
  stats: {
    totalUsers: number;
    pairedUsers: number;
    disabledUsers: number;
    digestActiveUsers: number;
    totalActiveSessions: number;
  };
}

const USER_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const MAX_SCAN_ITERATIONS = 50;

export function isValidUserId(id: unknown): id is string {
  return typeof id === 'string' && USER_ID_RE.test(id);
}

function userNameKey(normalizedUsername: string): string {
  return `ledger:user:name:${normalizedUsername}`;
}

function lastVerifiedKey(userId: string): string {
  return `ledger:user:lastVerifiedAt:${userId}`;
}

async function scanAllKeys(cfg: UpstashConfig, pattern: string): Promise<string[]> {
  const keys = new Set<string>();
  let cursor = '0';
  for (let i = 0; i < MAX_SCAN_ITERATIONS; i++) {
    const res = await redisCmd<[string | number, string[]]>(
      cfg,
      'SCAN',
      cursor,
      'MATCH',
      pattern,
      'COUNT',
      200,
    );
    if (!Array.isArray(res) || res.length < 2) break;
    const nextCursor = String(res[0]);
    const batch = Array.isArray(res[1]) ? res[1] : [];
    for (const k of batch) {
      if (typeof k === 'string') keys.add(k);
    }
    if (nextCursor === '0') break;
    cursor = nextCursor;
  }
  return Array.from(keys);
}

async function findSessionKeysByUser(cfg: UpstashConfig) {
  const sessionKeys = await scanAllKeys(cfg, 'ledger:session:*');
  const map = new Map<string, { key: string; version?: string }[]>();
  if (sessionKeys.length === 0) return map;

  const replies = await redisPipeline(
    cfg,
    sessionKeys.map((k) => ['GET', k]),
  );
  for (let i = 0; i < sessionKeys.length; i++) {
    const raw = replies[i]?.result;
    if (typeof raw !== 'string') continue;
    try {
      const parsed = JSON.parse(raw) as { userId?: unknown; sessionVersion?: string };
      if (typeof parsed?.userId !== 'string' || !parsed.userId) continue;
      const session = { key: sessionKeys[i], version: parsed.sessionVersion };
      const list = map.get(parsed.userId);
      if (list) list.push(session);
      else map.set(parsed.userId, [session]);
    } catch {
      // ignore malformed session record
    }
  }
  return map;
}

export async function listAdminUsers(cfg: UpstashConfig): Promise<AdminUsersListResult> {
  const [userKeys, sessionsByUser] = await Promise.all([
    scanAllKeys(cfg, 'ledger:user:id:*'),
    findSessionKeysByUser(cfg),
  ]);

  if (userKeys.length === 0) {
    return {
      users: [],
      stats: {
        totalUsers: 0,
        pairedUsers: 0,
        disabledUsers: 0,
        digestActiveUsers: 0,
        totalActiveSessions: 0,
      },
    };
  }

  const userReplies = await redisPipeline(
    cfg,
    userKeys.map((k) => ['GET', k]),
  );
  const records: StoredUserRecord[] = [];
  for (const r of userReplies) {
    if (typeof r?.result !== 'string') continue;
    try {
      const parsed = JSON.parse(r.result) as StoredUserRecord;
      if (parsed && typeof parsed.id === 'string' && typeof parsed.username === 'string') {
        records.push(parsed);
      }
    } catch {
      // ignore corrupted record
    }
  }

  const byId = new Map<string, StoredUserRecord>(records.map((u) => [u.id, u]));

  const metaCommands: Array<Array<string | number>> = [];
  for (const u of records) {
    metaCommands.push(['HLEN', expensesHashKey(u.id)]);
    metaCommands.push(['GET', lastVerifiedKey(u.id)]);
  }
  const metaReplies = metaCommands.length > 0 ? await redisPipeline(cfg, metaCommands) : [];

  const users: AdminUserSummary[] = records.map((u, idx) => {
    const expenseCountRaw = Number(metaReplies[idx * 2]?.result ?? 0);
    const expenseCount = Number.isFinite(expenseCountRaw) && expenseCountRaw >= 0 ? Math.floor(expenseCountRaw) : 0;
    const lastVerifiedRaw = metaReplies[idx * 2 + 1]?.result;
    const lastVerifiedAt = typeof lastVerifiedRaw === 'string' && lastVerifiedRaw ? lastVerifiedRaw : null;

    const partner = u.partnerId ? byId.get(u.partnerId) : undefined;
    const validMutualPartner = partner && partner.partnerId === u.id ? partner : null;
    const activeSessions = sessionsByUser.get(u.id)?.filter(s => s.version === u.sessionVersion).length ?? 0;
    const dailyDigestEnabled = u.dailyDigestEnabled !== false;
    const pairDailyDigestActive = Boolean(
      validMutualPartner
      && u.disabled !== true
      && validMutualPartner.disabled !== true
      && dailyDigestEnabled
      && validMutualPartner.dailyDigestEnabled !== false,
    );

    return {
      id: u.id,
      username: u.username,
      avatar: u.avatar ?? null,
      partnerId: validMutualPartner?.id ?? null,
      partnerUsername: validMutualPartner?.username ?? null,
      createdAt: u.createdAt,
      lastVerifiedAt,
      expenseCount,
      disabled: u.disabled === true,
      dailyDigestEnabled,
      pairDailyDigestActive,
      activeSessions,
    };
  });

  users.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  const stats = {
    totalUsers: users.length,
    pairedUsers: users.filter((u) => Boolean(u.partnerId)).length,
    disabledUsers: users.filter((u) => u.disabled).length,
    digestActiveUsers: users.filter((u) => u.pairDailyDigestActive).length,
    totalActiveSessions: users.reduce((sum, u) => sum + u.activeSessions, 0),
  };

  return { users, stats };
}

export async function createAdminUser(
  cfg: UpstashConfig,
  username: string,
  password: string,
): Promise<{ ok: true; user: AdminUserSummary } | { ok: false; error: string }> {
  const created = await registerUpstashUser(cfg, username, password);
  if (!created.ok) return created;
  return {
    ok: true,
    user: {
      id: created.user.id,
      username: created.user.username,
      avatar: created.user.avatar ?? null,
      partnerId: null,
      partnerUsername: null,
      createdAt: created.user.createdAt,
      lastVerifiedAt: null,
      expenseCount: 0,
      disabled: false,
      dailyDigestEnabled: true,
      pairDailyDigestActive: false,
      activeSessions: 0,
    },
  };
}

export async function revokeAllUserSessions(
  cfg: UpstashConfig,
  userId: string,
): Promise<number> {
  const sessionsByUser = await findSessionKeysByUser(cfg);
  const keys = sessionsByUser.get(userId) ?? [];
  if (keys.length === 0) return 0;
  await redisPipeline(
    cfg,
    keys.map(({ key }) => ['DEL', key]),
  );
  return keys.length;
}

export async function resetAdminUserPassword(
  cfg: UpstashConfig,
  userId: string,
  newPassword: string,
  revokeSessions: boolean,
): Promise<{ ok: true; revokedSessions: number } | { ok: false; status: number; error: string }> {
  if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 128) {
    return { ok: false, status: 400, error: '新密码长度需在 6 到 128 位之间' };
  }
  const user = await getUserById(cfg, userId);
  if (!user) return { ok: false, status: 404, error: '未找到该用户' };

  const passwordHash = await hashPasswordPbkdf2(newPassword);
  await redisCmd(cfg, ...userPatchCommand(user.id, { passwordHash }));
  const revokedSessions = revokeSessions ? await revokeAllUserSessions(cfg, user.id) : 0;
  return { ok: true, revokedSessions };
}

export async function setAdminUserDisabled(
  cfg: UpstashConfig,
  userId: string,
  disabled: boolean,
): Promise<{ ok: true; disabled: boolean; revokedSessions: number } | { ok: false; status: number; error: string }> {
  const user = await getUserById(cfg, userId);
  if (!user) return { ok: false, status: 404, error: '未找到该用户' };

  await redisCmd(cfg, ...userPatchCommand(user.id, { disabled }));
  const revokedSessions = disabled ? await revokeAllUserSessions(cfg, user.id) : 0;
  return { ok: true, disabled, revokedSessions };
}

export async function setAdminUserDailyDigest(
  cfg: UpstashConfig,
  userId: string,
  enabled: boolean,
): Promise<{ ok: true; dailyDigestEnabled: boolean } | { ok: false; status: number; error: string }> {
  const user = await getUserById(cfg, userId);
  if (!user) return { ok: false, status: 404, error: '未找到该用户' };

  await redisCmd(cfg, ...userPatchCommand(user.id, { dailyDigestEnabled: enabled }));
  return { ok: true, dailyDigestEnabled: enabled };
}

export async function setAdminPairDailyDigest(
  cfg: UpstashConfig,
  userId: string,
  enabled: boolean,
): Promise<{ ok: true; dailyDigestEnabled: boolean; updatedCount: number } | { ok: false; status: number; error: string }> {
  const user = await getUserById(cfg, userId);
  if (!user) return { ok: false, status: 404, error: '未找到该用户' };
  const partner = user.partnerId ? await getUserById(cfg, user.partnerId) : null;
  const isMutual = Boolean(partner && partner.partnerId === user.id);

  const commands: Array<Array<string | number>> = [
    userPatchCommand(user.id, { dailyDigestEnabled: enabled }),
  ];
  if (isMutual && partner) {
    commands.push(userPatchCommand(partner.id, { dailyDigestEnabled: enabled }));
  }
  await redisPipeline(cfg, commands);
  return { ok: true, dailyDigestEnabled: enabled, updatedCount: commands.length };
}

export async function unpairAdminUser(
  cfg: UpstashConfig,
  userId: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const user = await getUserById(cfg, userId);
  if (!user) return { ok: false, status: 404, error: '未找到该用户' };
  await unpairUser(cfg, user);
  return { ok: true };
}

export async function pairAdminUsers(
  cfg: UpstashConfig,
  userId: string,
  partnerId: string,
): Promise<{ ok: true; partnerUsername: string } | { ok: false; status: number; error: string }> {
  if (!isValidUserId(partnerId) || partnerId === userId) {
    return { ok: false, status: 400, error: '请选择有效的配对对象' };
  }
  const [user, partner] = await Promise.all([
    getUserById(cfg, userId),
    getUserById(cfg, partnerId),
  ]);
  if (!user || !partner) {
    return { ok: false, status: 404, error: '未找到指定用户' };
  }
  if (user.partnerId && user.partnerId !== partner.id) {
    return { ok: false, status: 409, error: '该用户当前已与其他账号配对，请先解除配对' };
  }
  if (partner.partnerId && partner.partnerId !== user.id) {
    return { ok: false, status: 409, error: '目标账号已与其他账号配对，请先解除对方配对' };
  }

  await redisPipeline(cfg, [
    userPatchCommand(user.id, { partnerId: partner.id }),
    userPatchCommand(partner.id, { partnerId: user.id }),
  ]);
  return { ok: true, partnerUsername: partner.username };
}

export async function deleteAdminUser(
  cfg: UpstashConfig,
  userId: string,
  deleteExpenses: boolean,
): Promise<{ ok: true; revokedSessions: number } | { ok: false; status: number; error: string }> {
  const user = await getUserById(cfg, userId);
  if (!user) return { ok: false, status: 404, error: '未找到该用户' };

  if (user.partnerId) {
    await unpairUser(cfg, user);
  }
  const revokedSessions = await revokeAllUserSessions(cfg, user.id);

  const norm = user.normalizedUsername || normalizeUsername(user.username);
  const commands: Array<Array<string | number>> = [
    ['EVAL', `
      local raw = redis.call('GET', KEYS[1])
      if not raw then return 0 end
      local u = cjson.decode(raw)
      local key = ARGV[1] .. (u.normalizedUsername or ARGV[2])
      if redis.call('GET', key) == u.id then redis.call('DEL', key) end
      return redis.call('DEL', KEYS[1])
    `, 1, userKeyById(user.id), userNameKey(''), norm],
    ['DEL', lastVerifiedKey(user.id)],
  ];
  if (deleteExpenses) {
    commands.push(['DEL', expensesHashKey(user.id), ...indexKeys(expensesHashKey(user.id))]);
  }
  await redisPipeline(cfg, commands);
  return { ok: true, revokedSessions };
}
