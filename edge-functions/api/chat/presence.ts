import {
  checkSessionLua, getUpstashConfig, jsonResponse, redisCmd, sessionKey, sessionLookup, userKeyById,
  verifyMutationOrigin, type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import { extractClientId } from '../../_lib/supabaseRealtime.ts';

// Foreground leases belong to a login on one device. Hiding a tab must not
// silence another device, or re-enable notifications while a sibling tab is open.
export async function onRequestPost({ request, env }: EdgeRequestContext) {
  if (!verifyMutationOrigin(request)) return jsonResponse({ error: '非法请求来源' }, 403);
  const cfg = getUpstashConfig(env);
  if (!cfg) return jsonResponse({ error: '未配置云端存储' }, 503);
  const lookup = await sessionLookup(request);
  if (!lookup) return jsonResponse({ error: '请先登录' }, 401);
  const tab = extractClientId(request);
  const body = await request.json().catch(() => null);
  if (!tab || !/^[\w-]+$/.test(tab) || typeof body?.visible !== 'boolean' || !Number.isSafeInteger(body.seq)) {
    return jsonResponse({ error: '状态无效' }, 400);
  }
  const key = sessionKey(lookup.tokenHash);
  const active = key + ':active';
  try {
    const valid = await redisCmd(cfg, 'EVAL', checkSessionLua + `
      local session = redis.call('GET', KEYS[1])
      if not session then return 0 end
      local raw = redis.call('GET', ARGV[5] .. cjson.decode(session).userId)
      if not validSession(session, raw and cjson.decode(raw)) then return 0 end
      if tonumber(redis.call('GET', KEYS[3]) or '0') >= tonumber(ARGV[2]) then return 1 end
      redis.call('SET', KEYS[3], ARGV[2], 'EX', 90)
      redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[3])
      if ARGV[4] == '1' then
        redis.call('ZADD', KEYS[2], tonumber(ARGV[3]) + 45000, ARGV[1])
        redis.call('EXPIRE', KEYS[2], 45)
      else
        redis.call('ZREM', KEYS[2], ARGV[1])
      end
      return 1
    `, 3, key, active, active + ':' + tab, tab, body.seq, Date.now(), body.visible ? 1 : 0, userKeyById(''));
    return jsonResponse({ ok: !!valid }, valid ? 200 : 401);
  } catch {
    return jsonResponse({ error: '暂时无法同步前台状态' }, 503);
  }
}
