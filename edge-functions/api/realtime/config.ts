import {
  authenticateUpstashRequest,
  getUpstashConfig,
  jsonResponse,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  getSupabaseRealtimeConfig,
  getTopicsForUserAndPartner,
} from '../../_lib/supabaseRealtime.ts';

export async function onRequestGet(context: EdgeRequestContext): Promise<Response> {
  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  try {
    const auth = await authenticateUpstashRequest(cfg, context.request);
    if (!auth) {
      return jsonResponse({ error: '请先登录' }, 401);
    }

    const rt = getSupabaseRealtimeConfig(context.env);
    if (!rt) {
      return jsonResponse({ enabled: false }, 200);
    }

    const topics = await getTopicsForUserAndPartner(
      auth.user.id,
      auth.user.partnerId,
      context.env,
    );

    return jsonResponse(
      {
        enabled: true,
        url: rt.url,
        anonKey: rt.anonKey,
        topics,
        userId: auth.user.id,
        partnerId: auth.user.partnerId ?? null,
      },
      200,
    );
  } catch (err) {
    console.error('[Edge Realtime Config] Error:', err);
    return jsonResponse({ enabled: false }, 200);
  }
}
