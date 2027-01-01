import {
  authorizeRoom as authorize, authenticateUpstashRequest, expensesHashKey, getUpstashConfig, jsonResponse,
  parseHashListResult, petCoinLedgerKey, petRoomKey, petSnapshot, readJsonBody,
  redisCmd, sessionKey, sessionLookup, sha256Hex, userKeyById, verifyMutationOrigin,
  type EdgeRequestContext, type UpstashConfig,
} from './upstashLedger.ts';
import {
  applyAdoptPet, applyClaimYesterdayCoins, applyFeedPet, applyPetTasks, applySetPartnerBudget,
  applyUpdatePet, assertPetCoinChange, type PetActorInfo,
} from './petLogic.ts';
import {
  PET_CATALOG_MAP, DEFAULT_PET_RULES,
  sanitizeSharedPetState,
  type PetCoinLedgerEntry,
  type SharedPetState,
} from './petConfig.ts';
import { sanitizeRuntimeConfig, type RuntimeConfig } from './runtimeConfig.ts';
import { ADMIN_CONFIG_KEY, PET_USED_KEY } from './runtimeConfigStore.ts';
import { broadcastSupabaseEventsInBackground, extractClientId } from './supabaseRealtime.ts';

type Action = 'read' | 'feed' | 'update' | 'adopt' | 'budget' | 'claim' | 'tasks';
type Fields = Record<string, unknown>;

const readRoom = authorize + `
  local mode = ARGV[3]
  local op = mode ~= 'read' and KEYS[5] and redis.call('GET', KEYS[5]) or ''
  local bills = {}
  if mode == 'claim' or (mode == 'tasks' and ARGV[4] == 'yesterday') then
    bills = redis.call('HGETALL', KEYS[6])
  elseif mode == 'tasks' and ARGV[4] == 'record' then
    bills = {ARGV[5], redis.call('HGET', KEYS[6], ARGV[5]) or ''}
  end
  local cfg = redis.call('GET', KEYS[#KEYS]) or ''
  return {'ok', me.username, partner.username, room, op, bills, cfg}
`;

// Compare the exact raw room, including legacy fields. Only the small retry
// receipt expires. The accounting list is append-only and never expires.
const commitRoom = authorize + `
  local done = redis.call('GET', KEYS[5])
  if done then return {'replay', room, done} end
  if room ~= ARGV[3] or (redis.call('GET', KEYS[7]) or '') ~= ARGV[7] then return {'changed', room} end
  if ARGV[8] ~= '' then redis.call('SADD', KEYS[8], ARGV[8]) end
  if ARGV[5] ~= '' then redis.call('LPUSH', KEYS[6], ARGV[5], unpack(ARGV, 9)) end
  redis.call('SET', KEYS[4], ARGV[4])
  redis.call('SET', KEYS[5], ARGV[6], 'EX', 172800)
  return {'ok'}
`;

function mutate(
  action: Exclude<Action, 'read'>,
  pet: SharedPetState | null,
  me: PetActorInfo,
  partner: PetActorInfo,
  body: Fields,
  bills: unknown,
  config: RuntimeConfig,
) {
  const rules = config.pet;
  switch (action) {
    case 'adopt': return applyAdoptPet(pet, me, partner, body.name, body.partnerDailyBudget, rules);
    case 'feed': return applyFeedPet(pet, me, {
      mode: body.mode, foodId: body.foodId,
      expectedCost: body.foodId === undefined ? body.expectedCost ?? DEFAULT_PET_RULES.feedCostCoins : body.expectedCost,
      timezoneOffset: body.timezoneOffset, todayKey: body.todayKey,
    }, rules);
    case 'tasks': return applyPetTasks(pet, me, parseHashListResult(bills, me, true), body, config.limits.defaultAudCnyRate);
    case 'budget': return applySetPartnerBudget(pet, me, partner, {
      targetUserId: body.targetUserId, dailyBudget: body.dailyBudget,
    }, rules);
    case 'claim': return applyClaimYesterdayCoins(pet, me, parseHashListResult(bills, me, true), {
      yesterdayKey: typeof body.yesterdayKey === 'string' ? body.yesterdayKey.trim() : '',
      todayKey: typeof body.todayKey === 'string' ? body.todayKey.trim() : undefined,
      audToCnyRate: body.audToCnyRate === undefined ? config.limits.defaultAudCnyRate : Number(body.audToCnyRate),
    });
    case 'update': return applyUpdatePet(pet, me, {
      ...body,
      expectedPrice: body.expectedPrice ?? PET_CATALOG_MAP.get(String(body.itemId))?.price ?? -1,
    }, rules.catalog, rules);
  }
}

function denied(code: string) {
  if (code === 'unauthorized') return jsonResponse({ error: '请先登录' }, 401);
  if (code === 'unpaired') return jsonResponse({ error: '共享关系已变化，请重新打开小窝' }, 409);
  if (code !== 'ok') throw new Error('无效的小窝响应');
}

function replay(raw: string, saved: string, digest: string, partner: PetActorInfo, rules: RuntimeConfig['pet']) {
  const receipt = JSON.parse(saved);
  if (receipt.digest !== digest) return jsonResponse({ error: '操作编号重复' }, 409);
  // Use the current balance, even if the other person has acted since.
  const pet = raw ? sanitizeSharedPetState(JSON.parse(raw), undefined, undefined, rules.catalog, rules) : null;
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
  const billScope = action === 'claim' ? 'yesterday' : action !== 'tasks' ? ''
    : body.op === 'record' ? 'record'
    : body.op === 'claim' && Array.isArray(body.rewards) && body.rewards.includes('yesterday') ? 'yesterday' : '';
  const readKeys = [...keys, ...(billScope ? [expensesHashKey(uid)] : []), ADMIN_CONFIG_KEY];
  const [code, actorName, partnerName, raw, done, bills, cfgRaw] = await redisCmd<[string,string,string,string,string,unknown,string?]>(
    cfg, action === 'read' ? 'EVAL_RO' : 'EVAL', readRoom, readKeys.length, ...readKeys, uid, pid, action,
    billScope, typeof body.expenseId === 'string' ? body.expenseId : '',
  );
  const error = denied(code);
  if (error) return error;
  const me = { id: uid, username: actorName };
  const partner = { id: pid, username: partnerName };
  const config = sanitizeRuntimeConfig(JSON.parse(cfgRaw || '{}'));
  const rules = config.pet;
  const previous = raw
    ? { raw, pet: sanitizeSharedPetState(JSON.parse(raw), undefined, undefined, rules.catalog, rules) }
    : petSnapshot(null);
  if (action === 'read') return jsonResponse({ pet: previous.pet, partner });

  const digest = await sha256Hex(JSON.stringify([action, body]));
  if (done) return replay(raw, done, digest, partner, rules);
  if (body.expectedRevision !== undefined && body.expectedRevision !== (previous.pet?.revision ?? 0)) {
    return jsonResponse({ error: '小窝刚刚有更新，请重新确认', pet: previous.pet }, 409);
  }
  const result = mutate(action, previous.pet, me, partner, body, bills, config);
  if (!result.ok) return jsonResponse({ error: result.error, pet: previous.pet }, result.status);
  const { pet, coinEntry, coinEntries, ok, ...details } = result as typeof result & {
    coinEntry?: PetCoinLedgerEntry; coinEntries?: PetCoinLedgerEntry[];
  };
  const entries = coinEntries ?? (coinEntry ? [coinEntry] : []);
  assertPetCoinChange(previous.pet?.coins ?? 0, pet.coins, entries);
  const [first = '', ...otherEntries] = entries.map(entry => JSON.stringify(entry));
  pet.revision = (previous.pet?.revision ?? 0) + 1;
  const [status, latest, receipt] = await redisCmd<string[]>(
    cfg, 'EVAL', commitRoom, 8, ...keys, petCoinLedgerKey(uid, pid), ADMIN_CONFIG_KEY, PET_USED_KEY, uid, pid, raw,
    JSON.stringify(pet), first, JSON.stringify({ digest, details }),
    cfgRaw || '', action === 'update' && typeof body.itemId === 'string' && pet.unlockedItems.includes(body.itemId.trim()) ? body.itemId.trim() : '',
    ...otherEntries,
  );
  if (status === 'replay') return replay(latest, receipt, digest, partner, rules);
  if (status === 'changed') {
    const latestPet = latest
      ? sanitizeSharedPetState(JSON.parse(latest), undefined, undefined, rules.catalog, rules)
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
