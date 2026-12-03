import {
  authenticateUpstashRequest,
  getUpstashConfig,
  jsonResponse,
  readJsonBody,
  updateUpstashUserAvatar,
  validateAvatarDataUrl,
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

    let body: unknown;
    try {
      body = await readJsonBody(context.request);
    } catch {
      return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
    }

    const obj = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const checked = validateAvatarDataUrl(obj.avatar);
    if (!checked.ok) {
      return jsonResponse({ error: checked.error }, 400);
    }

    const updated = await updateUpstashUserAvatar(cfg, auth.user, checked.avatar);
    const topics = await getTopicsForUserAndPartner(
      auth.user.id,
      updated.partnerId,
      context.env,
    );
    await broadcastSupabaseEvents(context.env, {
      topics,
      event: 'profile:changed',
      actorId: auth.user.id,
      clientId: extractClientId(context.request),
      reason: 'avatar:update',
    });
    return jsonResponse({
      user: {
        id: updated.id,
        username: updated.username,
        avatar: updated.avatar ?? null,
      },
    });
  } catch (err) {
    console.error('[Edge Auth Avatar] Error:', err);
    return jsonResponse({ error: '保存头像失败，请稍后重试' }, 500);
  }
}
