import {
  authenticateUpstashRequest,
  getUpstashConfig,
  jsonResponse,
  unpairUser,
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

  try {
    const auth = await authenticateUpstashRequest(cfg, context.request);
    if (!auth) {
      return jsonResponse({ error: '请先登录' }, 401);
    }

    const oldPartnerId = auth.user.partnerId;
    await unpairUser(cfg, auth.user);
    const topics = await getTopicsForUserAndPartner(
      auth.user.id,
      oldPartnerId,
      context.env,
    );
    await broadcastSupabaseEvents(context.env, {
      topics,
      event: 'pair:changed',
      actorId: auth.user.id,
      clientId: extractClientId(context.request),
      reason: 'pair:unpair',
    });
    return jsonResponse({ ok: true, partner: null }, 200);
  } catch (err) {
    console.error('[Edge Pair Unpair] Error:', err);
    return jsonResponse({ error: '解除绑定失败，请稍后重试' }, 500);
  }
}
