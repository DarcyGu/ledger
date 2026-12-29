import { validatePasswordChange } from '../../../src/types/profile.ts';
import { SESSION_TTL_SECONDS } from '../../_lib/sessionPolicy.ts';
import {
  authenticateUpstashRequest, buildSetSessionCookie, checkSessionLua, getUpstashConfig, hashPasswordPbkdf2,
  jsonResponse, newUpstashSessionToken, readJsonBody, redisCmd, sessionKey, userKeyById, verifyMutationOrigin,
  verifyPasswordPbkdf2, type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';

// Recheck both records after hashing. Replace even the current cookie so
// copies of it stop working, without scanning other users' sessions.
const savePassword = checkSessionLua + `
  local raw = redis.call('GET', KEYS[2])
  local user = raw and cjson.decode(raw)
  local session = validSession(redis.call('GET', KEYS[1]), user)
  if not session or user.id ~= ARGV[1] then return 'expired' end
  if user.passwordHash ~= ARGV[2] then return 'changed' end
  user.passwordHash = ARGV[3]
  user.sessionVersion = ARGV[4]
  local fresh = {userId = user.id, username = user.username, sessionVersion = user.sessionVersion}
  redis.call('SET', KEYS[3], cjson.encode(fresh), 'EX', ARGV[5])
  redis.call('SET', KEYS[2], cjson.encode(user))
  redis.call('DEL', KEYS[1])
  return 'ok'
`;

export async function onRequestPost({ request, env }: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(request)) return jsonResponse({ error: '非法请求来源' }, 403);
  const cfg = getUpstashConfig(env);
  if (!cfg) return jsonResponse({ error: '云端存储尚未配置' }, 503);
  try {
    const auth = await authenticateUpstashRequest(cfg, request);
    if (!auth) return jsonResponse({ error: '请重新登录' }, 401);
    const change = validatePasswordChange(await readJsonBody(request).catch(() => null));
    if ('error' in change) return jsonResponse(change, 400);
    const { user, tokenHash } = auth;
    if (!await verifyPasswordPbkdf2(change.currentPassword, user.passwordHash)) {
      return jsonResponse({ error: '当前密码不正确' }, 403);
    }
    const [hash, fresh] = await Promise.all([hashPasswordPbkdf2(change.newPassword), newUpstashSessionToken()]);
    const status = await redisCmd<string>(cfg, 'EVAL', savePassword, 3,
      sessionKey(tokenHash), userKeyById(user.id), sessionKey(fresh.tokenHash),
      user.id, user.passwordHash, hash, crypto.randomUUID(), SESSION_TTL_SECONDS);
    if (status === 'expired') return jsonResponse({ error: '请重新登录' }, 401);
    if (status !== 'ok') return jsonResponse({ error: '密码已变更，请重新输入' }, 409);
    return jsonResponse({ ok: true }, 200, {
      'Set-Cookie': buildSetSessionCookie(request, fresh.token, false, user.id),
    });
  } catch {
    return jsonResponse({ error: '修改密码失败，请稍后重试' }, 500);
  }
}
