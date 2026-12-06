import {
  authenticateUpstashRequest,
  getUpstashConfig,
  jsonResponse,
  readJsonBody,
  updateUpstashPet,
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
    const result = await updateUpstashPet(cfg, auth.user, {
      name: obj.name,
      itemId: obj.itemId,
      equip: obj.equip,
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
      reason: 'pet:update',
    });

    return jsonResponse({ pet: result.pet, partner: result.partner }, 200);
  } catch (err) {
    console.error('[Edge Pet Update] Error:', err);
    return jsonResponse({ error: '更新宠物状态失败，请稍后重试' }, 500);
  }
}
