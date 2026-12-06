import {
  authenticateUpstashRequest,
  feedUpstashPet,
  getUpstashConfig,
  jsonResponse,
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

    let mode: unknown;
    try {
      const body = (await context.request.json()) as Record<string, unknown>;
      mode = body?.mode;
    } catch {
      mode = undefined;
    }

    const result = await feedUpstashPet(cfg, auth.user, { mode });
    if (!result.ok) {
      return jsonResponse({ error: result.error }, result.status);
    }

    const topics = await getTopicsForUserAndPartner(
      auth.user.id,
      result.partner.id,
      context.env,
    );
    await broadcastSupabaseEvents(context.env, {
      topics,
      event: 'pet:changed',
      actorId: auth.user.id,
      clientId: extractClientId(context.request),
      reason: 'pet:feed',
    });

    return jsonResponse(
      {
        pet: result.pet,
        partner: result.partner,
        feedCount: result.feedCount,
        spentCoins: result.spentCoins,
        gainedExp: result.gainedExp,
        leveledUp: result.leveledUp,
      },
      200,
    );
  } catch (err) {
    console.error('[Edge Pet Feed] Error:', err);
    return jsonResponse({ error: '投喂失败，请稍后重试' }, 500);
  }
}
