import {
  authenticateUpstashRequest,
  claimUpstashYesterdayCoins,
  getUpstashConfig,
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

    const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const yesterdayKey = typeof obj.yesterdayKey === 'string' ? obj.yesterdayKey.trim() : '';
    const todayKey = typeof obj.todayKey === 'string' ? obj.todayKey.trim() : undefined;
    const audToCnyRate =
      typeof obj.audToCnyRate === 'number'
        ? obj.audToCnyRate
        : obj.audToCnyRate !== undefined
          ? Number(obj.audToCnyRate)
          : undefined;

    const result = await claimUpstashYesterdayCoins(cfg, auth.user, {
      yesterdayKey,
      todayKey,
      audToCnyRate,
    });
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
      reason: 'pet:claim',
    });

    return jsonResponse(
      {
        pet: result.pet,
        partner: result.partner,
        earnedCoins: result.earnedCoins,
        budgetCny: result.budgetCny,
        spentCny: result.spentCny,
        yesterdayKey: result.yesterdayKey,
      },
      200,
    );
  } catch (err) {
    console.error('[Edge Pet Claim] Error:', err);
    return jsonResponse({ error: '领取昨日金币失败，请稍后重试' }, 500);
  }
}
