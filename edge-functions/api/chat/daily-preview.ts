import {
  authenticateUpstashRequest, getUpstashConfig, jsonResponse, redisCmd, verifyMutationOrigin,
} from '../../_lib/upstashLedger.ts';
import {
  isPreviewSite,
  PREVIEW_JOB_SIG_HEADER,
  PREVIEW_JOB_TS_HEADER,
  signPreviewJob,
  testPair,
  type PreviewJobPayload,
} from '../../_lib/digestPreview.ts';
import { beijingDay, type DigestEnv } from '../../_lib/petDaily.ts';

const PREVIEW_DISPATCH_TIMEOUT_MS = 85_000;

// Public edge gate sees the exact public request.url/origin/cookie without proxy header rewriting,
// then delegates ONLY the Gemini generation step to the fixed-region internal Cloud Function.
// No schedule lease, scan, sent marker, chat write, or realtime broadcast.
export async function onRequestPost({ request, env = {} }: { request: Request; env?: DigestEnv }) {
  const denied = () => jsonResponse({ error: '当前账号不支持日报预览' }, 403);
  const origin = request.headers.get('origin');
  if (request.method !== 'POST' || !isPreviewSite(request) || !verifyMutationOrigin(request) ||
      (origin && origin !== new URL(request.url).origin)) return denied();
  const cfg = getUpstashConfig(env);
  if (!cfg) return jsonResponse({ error: '云端存储尚未配置' }, 503);
  try {
    const auth = await authenticateUpstashRequest(cfg, request);
    if (!auth) return jsonResponse({ error: '请重新登录测试账号' }, 401);
    const { user } = auth;
    if (user.username !== testPair[0] || !user.partnerId) return denied();
    const [a, b] = [user.id, user.partnerId].sort();
    const { yesterday } = beijingDay(new Date());
    const allowed = await redisCmd(cfg, 'SET', 'ledger:preview:daily:' + user.id, '1', 'NX', 'EX', 10);
    if (!allowed) return jsonResponse({ error: '预览间隔为 10 秒，请稍后再试' }, 429);

    const job: PreviewJobPayload = {
      a,
      b,
      day: yesterday,
      expectedNames: a === user.id ? [...testPair] : [testPair[1], testPair[0]],
    };
    const signed = await signPreviewJob(env, job);
    if (!signed) {
      console.error('[pet-daily] Preview signing secret missing');
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    }

    const cloudUrl = new URL('/api/internal/pet-daily-preview', request.url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PREVIEW_DISPATCH_TIMEOUT_MS);
    let resp: Response;
    try {
      resp = await fetch(cloudUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-requested-with': 'fetch',
          [PREVIEW_JOB_TS_HEADER]: signed.ts,
          [PREVIEW_JOB_SIG_HEADER]: signed.sig,
        },
        body: JSON.stringify(job),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (resp.status === 409) {
      return jsonResponse({ error: '请检查测试账号的配对和领养状态' }, 409);
    }
    if (resp.status === 204) {
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!resp.ok) {
      console.error('[pet-daily] Preview cloud dispatch failed', resp.status);
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    }
    const payload = await resp.json();
    return jsonResponse(payload, 200);
  } catch {
    console.error('[pet-daily] Preview generation failed');
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }
}
