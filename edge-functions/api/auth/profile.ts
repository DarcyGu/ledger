import { publicProfile, validateProfileChange } from '../../../src/types/profile.ts';
import {
  authenticateUpstashRequest, getUpstashConfig, jsonResponse, normalizeUsername, readJsonBody,
  redisCmd, sessionKey, userIdKeyByName, userKeyById, verifyMutationOrigin, verifyPasswordPbkdf2,
  type EdgeRequestContext, type StoredUserRecord,
} from '../../_lib/upstashLedger.ts';
import { broadcastSupabaseEventsInBackground, extractClientId } from '../../_lib/supabaseRealtime.ts';

// Never separate the uniqueness check from the two index writes. Password
// verification may race a password reset, logout or another profile edit.
const saveProfile = `
  local session = redis.call('GET', KEYS[1])
  local raw = redis.call('GET', KEYS[2])
  if not raw or not session or cjson.decode(session).userId ~= ARGV[1] then return {'expired'} end
  local user = cjson.decode(raw)
  if user.disabled or user.id ~= ARGV[1] then return {'expired'} end
  if ARGV[2] == 'username' then
    if user.passwordHash ~= ARGV[4] or user.username ~= ARGV[5] or redis.call('GET', KEYS[3]) ~= user.id then
      return {'changed'}
    end
    if KEYS[3] ~= KEYS[4] and redis.call('EXISTS', KEYS[4]) == 1 then return {'taken'} end
    user.nickname = user.nickname or user.username
    user.username = ARGV[3]
    user.normalizedUsername = ARGV[6]
  else
    user.nickname = ARGV[3]
  end
  local updated = cjson.encode(user)
  if ARGV[2] == 'username' and KEYS[3] ~= KEYS[4] then
    redis.call('SET', KEYS[4], user.id)
    redis.call('DEL', KEYS[3])
  end
  redis.call('SET', KEYS[2], updated)
  return {'ok', updated}
`;

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  const { request } = context;
  if (!verifyMutationOrigin(request)) return jsonResponse({ error: '非法请求来源' }, 403);
  const cfg = getUpstashConfig(context.env);
  if (!cfg) return jsonResponse({ error: '云端存储尚未配置' }, 503);
  try {
    const auth = await authenticateUpstashRequest(cfg, request);
    if (!auth) return jsonResponse({ error: '请先登录' }, 401);
    const change = validateProfileChange(await readJsonBody(request).catch(() => null));
    if ('error' in change) return jsonResponse(change, 400);
    const { user, tokenHash } = auth;
    const keys = [sessionKey(tokenHash), userKeyById(user.id)];
    let args: string[];
    if ('username' in change) {
      if (!await verifyPasswordPbkdf2(change.password, user.passwordHash)) {
        return jsonResponse({ error: '当前密码不正确' }, 403);
      }
      const normalized = normalizeUsername(change.username);
      keys.push(userIdKeyByName(normalizeUsername(user.username)), userIdKeyByName(normalized));
      args = [user.id, 'username', change.username, user.passwordHash, user.username, normalized];
    } else {
      args = [user.id, 'nickname', change.nickname];
    }
    const [status, raw] = await redisCmd<[string, string]>(cfg, 'EVAL', saveProfile, keys.length, ...keys, ...args);
    if (status === 'expired') return jsonResponse({ error: '请重新登录' }, 401);
    if (status === 'taken') return jsonResponse({ error: '这个用户名已被使用' }, 409);
    if (status !== 'ok') return jsonResponse({ error: '账号信息已变更，请刷新后重试' }, 409);
    const updated: StoredUserRecord = JSON.parse(raw);
    broadcastSupabaseEventsInBackground(context, {
      userId: user.id, partnerId: updated.partnerId, event: 'profile:changed',
      clientId: extractClientId(request), reason: 'profile:update',
    });
    return jsonResponse({ user: publicProfile(updated) });
  } catch {
    return jsonResponse({ error: '保存个人资料失败，请稍后重试' }, 500);
  }
}
