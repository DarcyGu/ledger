import {
  authenticateUpstashRequest,
  createUpstashChatMessage,
  getPartnerInfo,
  getUpstashConfig,
  jsonResponse,
  listUpstashChatMessages,
  readJsonBody,
  validateChatMessagePayload,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../_lib/upstashLedger.ts';
import {
  broadcastSupabaseEvents,
  extractClientId,
  getTopicsForUserAndPartner,
} from '../_lib/supabaseRealtime.ts';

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

    const { messages, partner } = await listUpstashChatMessages(cfg, auth.user);
    if (!partner) {
      return jsonResponse({ error: '请先绑定双人共享账号' }, 400);
    }

    return jsonResponse({ messages, partner }, 200);
  } catch (err) {
    console.error('[Edge Chat GET] Error:', err);
    return jsonResponse({ error: '读取聊天记录失败，请稍后重试' }, 500);
  }
}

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

    const partner = await getPartnerInfo(cfg, auth.user);
    if (!partner) {
      return jsonResponse({ error: '请先绑定双人共享账号' }, 400);
    }

    const parsed = validateChatMessagePayload(
      body,
      new Set([auth.user.id, partner.id]),
    );
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error }, 400);
    }

    const message = await createUpstashChatMessage(cfg, auth.user, partner, {
      text: parsed.text,
      share: parsed.share,
    });

    const topics = await getTopicsForUserAndPartner(
      auth.user.id,
      partner.id,
      context.env,
    );
    await broadcastSupabaseEvents(context.env, {
      topics,
      event: 'chat:message',
      actorId: auth.user.id,
      clientId: extractClientId(context.request),
      reason: 'chat:send',
      extraPayload: {
        message: {
          id: message.id,
          senderId: message.senderId,
          senderName: message.senderName,
          text: message.text,
          share: message.share ?? null,
          createdAt: message.createdAt,
        },
      },
    });

    return jsonResponse({ message }, 201);
  } catch (err) {
    console.error('[Edge Chat POST] Error:', err);
    return jsonResponse({ error: '发送消息失败，请稍后重试' }, 500);
  }
}
