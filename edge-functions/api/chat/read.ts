import {
  authenticateUpstashRequest,
  getPartnerInfo,
  getUpstashConfig,
  jsonResponse,
  markUpstashChatRead,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  broadcastSupabaseEvents,
  extractClientId,
  getUserRealtimeTopic,
} from '../../_lib/supabaseRealtime.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  let body: unknown = null;
  try {
    body = await readJsonBody(context.request);
  } catch {
    body = null;
  }

  try {
    const auth = await authenticateUpstashRequest(cfg, context.request);
    if (!auth) {
      return jsonResponse({ error: '请先登录' }, 401);
    }

    const partner = await getPartnerInfo(cfg, auth.user);
    if (!partner) {
      return jsonResponse({ error: '请先绑定双人共享账号' }, 400);
    }

    const rawReadAt =
      body && typeof body === 'object'
        ? (body as Record<string, unknown>).readAt
        : undefined;
    const requestedReadAt =
      typeof rawReadAt === 'number' && Number.isFinite(rawReadAt)
        ? rawReadAt
        : undefined;

    const lastReadAt = await markUpstashChatRead(
      cfg,
      auth.user.id,
      partner.id,
      requestedReadAt,
    );

    const userTopic = await getUserRealtimeTopic(auth.user.id, context.env);
    await broadcastSupabaseEvents(context.env, {
      topics: [userTopic],
      event: 'chat:read',
      actorId: auth.user.id,
      clientId: extractClientId(context.request),
      reason: 'chat:read',
      extraPayload: {
        partnerId: partner.id,
        lastReadAt,
      },
    });

    return jsonResponse({ lastReadAt }, 200);
  } catch (err) {
    console.error('[Edge Chat Read POST] Error:', err);
    return jsonResponse({ error: '同步已读状态失败' }, 500);
  }
}
