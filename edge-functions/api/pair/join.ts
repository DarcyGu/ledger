import {
  authenticateUpstashRequest,
  getUpstashConfig,
  joinPairCodeForUser,
  jsonResponse,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  broadcastSupabaseEvents,
  extractClientId,
  getTopicsForUserAndPartner,
} from '../../_lib/supabaseRealtime.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  let body: unknown;
  try {
    body = await readJsonBody(context.request);
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }

  try {
    const auth = await authenticateUpstashRequest(cfg, context.request);
    if (!auth) {
      return jsonResponse({ error: '请先登录' }, 401);
    }

    const obj = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const joined = await joinPairCodeForUser(cfg, auth.user, obj.code);
    if (!joined.ok) {
      return jsonResponse({ error: joined.error }, joined.status);
    }

    const topics = await getTopicsForUserAndPartner(
      auth.user.id,
      joined.partner.id,
      context.env,
    );
    await broadcastSupabaseEvents(context.env, {
      topics,
      event: 'pair:changed',
      actorId: auth.user.id,
      clientId: extractClientId(context.request),
      reason: 'pair:join',
    });

    return jsonResponse({ partner: joined.partner }, 200);
  } catch (err) {
    console.error('[Edge Pair Join] Error:', err);
    return jsonResponse({ error: '配对失败，请稍后重试' }, 500);
  }
}
