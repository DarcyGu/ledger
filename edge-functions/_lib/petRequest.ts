import {
  authorizeRoom as authorize, authenticateUpstashRequest, expensesHashKey, getUpstashConfig, jsonResponse,
  parseHashListResult, petCoinLedgerKey, petRoomKey, petSnapshot, readJsonBody,
  redisCmd, sessionKey, sessionLookup, sha256Hex, userKeyById, verifyMutationOrigin,
  type EdgeRequestContext, type UpstashConfig,
} from './upstashLedger.ts';
import {
  applyAdoptPet, applyClaimYesterdayCoins, applyFeedPet, applySetPartnerBudget,
  applyUpdatePet, assertPetCoinChange, type PetActorInfo,
} from './petLogic.ts';
import {
  PET_CATALOG,
  sanitizeSharedPetState,
  type PetCatalogItem,
  type PetCoinLedgerEntry,
  type SharedPetState,
} from './petConfig.ts';
import { sanitizeRuntimeConfig } from './runtimeConfig.ts';
import { ADMIN_CONFIG_KEY } from './runtimeConfigStore.ts';
import { broadcastSupabaseEventsInBackground, extractClientId } from './supabaseRealtime.ts';

type Action = 'read' | 'feed' | 'update' | 'adopt' | 'budget' | 'claim';
type Fields = Record<string, unknown>;

const readRoom = authorize + `
  local mode = ARGV[3]
  local op = mode ~= 'read' and KEYS[5] and redis.call('GET', KEYS[5]) or ''
  local bills = mode == 'claim' and KEYS[6] and redis.call('HGETALL', KEYS[6]) or {}
  local cfg = ''
  if mode == 'read' and KEYS[5] then
    cfg = redis.call('GET', KEYS[5]) or ''
  elseif mode == 'update' and KEYS[6] then
    cfg = redis.call('GET', KEYS[6]) or ''
  end
  return {'ok', me.username, partner.username, room, op, bills, cfg}
`;

// Compare the exact raw room, including legacy fields. Only the small retry
// receipt expires. The accounting list is append-only and never expires.
const commitRoom = authorize + `
  local done = redis.call('GET', KEYS[5])
  if done then return {'replay', room, done} end
  if room ~= ARGV[3] then return {'changed', room} end
  if ARGV[5] ~= '' then redis.call('LPUSH', KEYS[6], ARGV[5]) end
  redis.call('SET', KEYS[4], ARGV[4])
  redis.call('SET', KEYS[5], ARGV[6], 'EX', 172800)
  return {'ok'}
`;

function parseCatalogFromRawConfig(cfgRaw: unknown): readonly PetCatalogItem[] {
  if (typeof cfgRaw !== 'string' || !cfgRaw) return PET_CATALOG;
  try {
    return sanitizeRuntimeConfig(JSON.parse(cfgRaw)).pet.catalog;
  } catch {
    return PET_CATALOG;
  }
}

function mutate(
  action: Exclude<Action, 'read'>,
  pet: SharedPetState | null,
  me: PetActorInfo,
  partner: PetActorInfo,
  body: Fields,
  bills: unknown,
  catalog: readonly PetCatalogItem[],
) {
  switch (action) {
    case 'adopt': return applyAdoptPet(pet, me, partner, body.name, body.partnerDailyBudget);
    case 'feed':
      if (body.mode === 'all' && typeof body.expectedCoins === 'number' && pet?.coins !== body.expectedCoins) {
        return { ok: false, status: 409, error: '金币余额已变化，请重新确认' } as const;
      }
      return applyFeedPet(pet, me, { mode: body.mode });
    case 'budget': return applySetPartnerBudget(pet, me, partner, {
      targetUserId: body.targetUserId, dailyBudget: body.dailyBudget,
    });
    case 'claim': return applyClaimYesterdayCoins(pet, me, parseHashListResult(bills, me, true), {
      yesterdayKey: typeof body.yesterdayKey === 'string' ? body.yesterdayKey.trim() : '',
      todayKey: typeof body.todayKey === 'string' ? body.todayKey.trim() : undefined,
      audToCnyRate: body.audToCnyRate === undefined ? undefined : Number(body.audToCnyRate),
    });
    case 'update': return applyUpdatePet(pet, me, body, catalog);
  }
}

function denied(code: string) {
  if (code === 'unauthorized') return jsonResponse({ error: '请先登录' }, 401);
  if (code === 'unpaired') return jsonResponse({ error: '共享关系已变化，请重新打开小窝' }, 409);
  if (code !== 'ok') throw new Error('无效的小窝响应');
}

function replay(raw: string, saved: string, digest: string, partner: PetActorInfo, catalog: readonly PetCatalogItem[]) {
  const receipt = JSON.parse(saved);
  if (receipt.digest !== digest) return jsonResponse({ error: '操作编号重复' }, 409);
  // Use the current balance, even if the other person has acted since.
  const pet = raw ? sanitizeSharedPetState(JSON.parse(raw), undefined, undefined, catalog) : null;
  return jsonResponse({ ...receipt.details, pet, partner });
}

async function run(cfg: UpstashConfig, context: EdgeRequestContext, action: Action, body: Fields) {
  const { request } = context;
  const lookup = await sessionLookup(request);
  if (!lookup) return jsonResponse({ error: '请先登录' }, 401);
  let uid = request.headers.get('x-ledger-user') || lookup.hint;
  let pid = request.headers.get('x-pet-partner');
  if (!uid || !pid) {
    // Already installed PWAs can still be running the previous JS bundle.
    const auth = await authenticateUpstashRequest(cfg, request);
    if (!auth) return jsonResponse({ error: '请先登录' }, 401);
    uid = auth.user.id;
    pid = auth.user.partnerId ?? null;
  }
  if (!pid || !/^[\w-]{1,64}$/.test(uid) || !/^[\w-]{1,64}$/.test(pid) || uid === pid) {
    return jsonResponse({ error: '请先绑定双人共享账号' }, 400);
  }
  const keys = [sessionKey(lookup.tokenHash), userKeyById(uid), userKeyById(pid), petRoomKey(uid, pid)];
  if (action !== 'read') {
    const id = request.headers.get('x-pet-operation') ?? crypto.randomUUID();
    if (!/^[\w-]{12,96}$/.test(id)) return jsonResponse({ error: '无效操作编号' }, 400);
    keys.push('ledger:pet:op:' + uid + ':' + pid + ':' + id);
  }
  const readKeys = action === 'claim'
    ? [...keys, expensesHashKey(uid)]
    : action === 'read' || action === 'update'
      ? [...keys, ADMIN_CONFIG_KEY]
      : keys;
  const [code, actorName, partnerName, raw, done, bills, cfgRaw] = await redisCmd<[string,string,string,string,string,unknown,string?]>(
    cfg, action === 'read' ? 'EVAL_RO' : 'EVAL', readRoom, readKeys.length, ...readKeys, uid, pid, action,
  );
  const error = denied(code);
  if (error) return error;
  const me = { id: uid, username: actorName };
  const partner = { id: pid, username: partnerName };
  const catalog = parseCatalogFromRawConfig(cfgRaw);
  const previous = raw
    ? { raw, pet: sanitizeSharedPetState(JSON.parse(raw), undefined, undefined, catalog) }
    : petSnapshot(null);
  if (action === 'read') return jsonResponse({ pet: previous.pet, partner });

  const digest = await sha256Hex(JSON.stringify([action, body]));
  if (done) return replay(raw, done, digest, partner, catalog);
  if (body.expectedRevision !== undefined && body.expectedRevision !== (previous.pet?.revision ?? 0)) {
    return jsonResponse({ error: '小窝刚刚有更新，请重新确认', pet: previous.pet }, 409);
  }
  const result = mutate(action, previous.pet, me, partner, body, bills, catalog);
  if (!result.ok) return jsonResponse({ error: result.error, pet: previous.pet }, result.status);
  const { pet, coinEntry, ok, ...details } = result as typeof result & { coinEntry?: PetCoinLedgerEntry };
  assertPetCoinChange(previous.pet?.coins ?? 0, pet.coins, coinEntry);
  pet.revision = (previous.pet?.revision ?? 0) + 1;
  const [status, latest, receipt] = await redisCmd<string[]>(
    cfg, 'EVAL', commitRoom, 6, ...keys, petCoinLedgerKey(uid, pid), uid, pid, raw,
    JSON.stringify(pet), coinEntry ? JSON.stringify(coinEntry) : '', JSON.stringify({ digest, details }),
  );
  if (status === 'replay') return replay(latest, receipt, digest, partner, catalog);
  if (status === 'changed') {
    const latestPet = latest
      ? sanitizeSharedPetState(JSON.parse(latest), undefined, undefined, catalog)
      : null;
    return jsonResponse({ error: '小窝刚刚有更新，请重新确认', pet: latestPet }, 409);
  }
  const failure = denied(status);
  if (failure) return failure;
  broadcastSupabaseEventsInBackground(context, {
    userId: uid, partnerId: pid, event: 'pet:changed', clientId: extractClientId(request), reason: 'pet:' + action,
  });
  return jsonResponse({ pet, partner, ...details }, action === 'adopt' ? 201 : 200);
}

export async function handlePetRequest(context: EdgeRequestContext, action: Action) {
  if (!verifyMutationOrigin(context.request)) return jsonResponse({ error: '非法请求来源' }, 403);
  const cfg = getUpstashConfig(context.env);
  if (!cfg) return jsonResponse({ error: '云端存储尚未配置' }, 503);
  let body: Fields = {};
  if (action !== 'read') {
    try {
      const input = await readJsonBody(context.request);
      if (input && typeof input === 'object') body = input as Fields;
    } catch { return jsonResponse({ error: '请求体 JSON 格式无效' }, 400); }
  }
  try {
    return await run(cfg, context, action, body);
  } catch (error) {
    console.error('[Pet]', action, error);
    return jsonResponse({ error: '小窝连接暂时中断，请重试' }, 503);
  }
}
