import {
  authenticateUpstashRequest, chatRoomKey, getUpstashConfig, jsonResponse, redisCmd,
  sessionKey, sha256Hex, verifyMutationOrigin, type EdgeRequestContext,
} from '../../../edge-functions/_lib/upstashLedger.ts';
import { applicationKey, validSubscription } from '../../_lib/chatPush.ts';
import { publicOrigin } from '../../../edge-functions/_lib/chatPush.ts';

export async function onRequestPost({ request, env }: EdgeRequestContext) {
  if (!verifyMutationOrigin(request)) return jsonResponse({ error: '非法请求来源' }, 403);
  const cfg = getUpstashConfig(env);
  if (!cfg) return jsonResponse({ error: '未配置云端存储' }, 503);
  try {
    const auth = await authenticateUpstashRequest(cfg, request);
    if (!auth) return jsonResponse({ error: '请先登录' }, 401);
    const { id, partnerId } = auth.user;
    if (!partnerId) return jsonResponse({ error: '请先绑定双人账号' }, 400);
    const origin = publicOrigin(request);
    const body = await request.json().catch(() => null);
    if (body?.action === 'key') return jsonResponse({ publicKey: await applicationKey(cfg, origin) }, 200);
    const sub = body?.subscription;
    if (!validSubscription(sub)) return jsonResponse({ error: '不支持此推送服务' }, 400);
    const deviceKey = chatRoomKey(id, partnerId) + ':push';
    const notifiedKey = deviceKey + '-notified';
    const field = await sha256Hex(sub.endpoint);
    const session = sessionKey(auth.tokenHash);
    if (body.action === 'disable') {
      await redisCmd(cfg, 'EVAL', `
        local raw = redis.call('HGET', KEYS[1], ARGV[1])
        if raw and cjson.decode(raw).session == ARGV[2] then
          redis.call('HDEL', KEYS[1], ARGV[1])
          redis.call('HDEL', KEYS[2], ARGV[1])
        end
        return 1
      `, 2, deviceKey, notifiedKey, field, session);
    } else if (body.action === 'ack') {
      await redisCmd(cfg, 'EVAL', `
        local raw = redis.call('HGET', KEYS[1], ARGV[1])
        if raw and cjson.decode(raw).session == ARGV[2] then
          redis.call('HDEL', KEYS[2], ARGV[1])
        end
        return 1
      `, 2, deviceKey, notifiedKey, field, session);
    } else if (body.action === 'enable') {
      const subscription = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
      const saved = await redisCmd(cfg, 'EVAL', `
        if redis.call('HLEN', KEYS[1]) >= 20 and redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 then return 0 end
        redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
        redis.call('HDEL', KEYS[2], ARGV[1])
        return 1
      `, 2, deviceKey, notifiedKey, field, JSON.stringify({ origin, userId: id, session, subscription }));
      if (!saved) return jsonResponse({ error: '已达到通知设备上限' }, 409);
    } else return jsonResponse({ error: '无效操作' }, 400);
    return jsonResponse({ ok: true }, 200);
  } catch {
    return jsonResponse({ error: '暂时无法更新消息通知，请稍后重试' }, 503);
  }
}
