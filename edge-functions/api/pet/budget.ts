import {
  authenticateUpstashRequest,
  getUpstashConfig,
  jsonResponse,
  readJsonBody,
  setUpstashPartnerBudget,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  broadcastSupabaseEventsInBackground,
  extractClientId,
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
    const result = await setUpstashPartnerBudget(cfg, auth.user, {
      targetUserId: obj.targetUserId,
      dailyBudget: obj.dailyBudget,
    });
    if (!result.ok) {
      return jsonResponse({ error: result.error }, result.status);
    }

    broadcastSupabaseEventsInBackground(context, {
      userId: auth.user.id,
      partnerId: result.partner.id,
      event: 'pet:changed',
      clientId: extractClientId(context.request),
      reason: 'pet:budget',
    });

    return jsonResponse({ pet: result.pet, partner: result.partner }, 200);
  } catch (err) {
    console.error('[Edge Pet Budget] Error:', err);
    return jsonResponse({ error: '设置预算失败，请稍后重试' }, 500);
  }
}
