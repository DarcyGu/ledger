import { canPreviewDaily } from '../_lib/digestPreview.ts';
import { readChatPage } from '../_lib/chatHistory.ts';
import {
  authenticateUpstashRequest,
  getUpstashConfig,
  jsonResponse,
  listUpstashChatMessages,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../_lib/upstashLedger.ts';
import { getPetReply, sendRoomMessage } from '../_lib/petChat.ts';

export async function onRequestGet(context: EdgeRequestContext): Promise<Response> {
  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  try {
    const query = new URL(context.request.url).searchParams;
    if (query.has('replyTo')) return await getPetReply(cfg, context.request, query, context);
    if (query.has('partnerId')) return await readChatPage(cfg, context.request, query);
    // Previously installed PWAs have no way to request an older page.
    const auth = await authenticateUpstashRequest(cfg, context.request);
    if (!auth) {
      return jsonResponse({ error: '请先登录' }, 401);
    }

    const { messages, partner, lastReadAt } = await listUpstashChatMessages(cfg, auth.user);
    if (!partner) {
      return jsonResponse({ error: '请先绑定双人共享账号' }, 400);
    }

    const canPreviewDigest = canPreviewDaily(context.request, auth.user.username, partner.username);
    return jsonResponse({ messages, partner, lastReadAt, canPreviewDigest }, 200);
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

  if (!body || typeof body !== 'object') return jsonResponse({ error: '消息格式无效' }, 400);
  const payload = body as Record<string, unknown>;
  try {
    return await sendRoomMessage(cfg, context, payload);
  } catch {
    console.error('[Edge Chat POST] Request failed');
    const error = payload.action === 'exitPetChat' ? '退出自动回复失败，请稍后重试' : '发送消息失败，请稍后重试';
    return jsonResponse({ error }, 500);
  }
}
