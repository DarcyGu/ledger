import {
  getUpstashConfig,
  jsonResponse,
  readJsonBody,
  type EdgeRequestContext,
} from '../../../edge-functions/_lib/upstashLedger.ts';
import {
  validatePreviewJobPayload,
  verifyPreviewJob,
} from '../../../edge-functions/_lib/digestPreview.ts';
import { buildDaily } from '../../../edge-functions/_lib/petDaily.ts';

// Internal Cloud Function executed in a fixed supported region (matching pet-daily cron)
// so preview Gemini requests never egress from restricted edge POPs.
// Authenticated strictly via HMAC (does not rely on proxy Host/URL headers).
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

  const job = validatePreviewJobPayload(body);
  if (!job) {
    return jsonResponse({ error: '无效的预览参数' }, 400);
  }

  const valid = await verifyPreviewJob(context.env, context.request.headers, job);
  if (!valid) {
    return jsonResponse({ error: '未授权的内部调用' }, 403);
  }

  try {
    const digest = await buildDaily(cfg, context.env ?? {}, job.day, job.a, job.b, {
      kind: 'preview',
      expectedNames: job.expectedNames,
    });
    if (!digest) {
      return jsonResponse({ status: 'not_found' }, 409);
    }
    const message = { ...digest.message, id: 'preview:' + digest.message.id, isMine: false };
    return jsonResponse({ day: job.day, message, source: digest.source }, 200);
  } catch {
    console.error('[pet-daily] Preview generation failed');
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }
}
