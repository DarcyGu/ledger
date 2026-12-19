import {
  getUpstashConfig,
  jsonResponse,
  readJsonBody,
  type EdgeRequestContext,
} from '../../../edge-functions/_lib/upstashLedger.ts';
import {
  runPetReplyJob,
  validatePetReplyJobPayload,
  verifyPetReplyRequest,
} from '../../../edge-functions/_lib/petChat.ts';
import { deliverChatPushTicket } from '../../_lib/chatPush.ts';

// Internal Cloud Function executed in a fixed supported region (matching pet-daily cron)
// so pet chat Gemini requests do not egress from restricted EdgeOne POPs (e.g. Hong Kong).
export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (context.request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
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

  const job = validatePetReplyJobPayload(body);
  if (!job) {
    return jsonResponse({ error: '无效的内部任务参数' }, 400);
  }

  const valid = await verifyPetReplyRequest(context.env, context.request.headers, job);
  if (!valid) {
    return jsonResponse({ error: '未授权的内部调用' }, 403);
  }

  // Cloud Functions can suspend on return. Drain push jobs only after the
  // reply queue is finished, so delivery never blocks the next pet turn.
  const pending: Promise<unknown>[] = [];
  const result = await runPetReplyJob(
    cfg,
    { ...context, waitUntil: p => pending.push(p) },
    job,
    { deliverPush: (_origin, ticket) => deliverChatPushTicket(cfg, '', ticket) },
  );
  await Promise.allSettled(pending);
  return jsonResponse(result, 200);
}
