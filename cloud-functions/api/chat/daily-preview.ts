import {
  authenticateUpstashRequest, getUpstashConfig, jsonResponse, redisCmd, verifyMutationOrigin,
} from '../../../edge-functions/_lib/upstashLedger.ts';
import { isPreviewSite, testOrigin, testPair } from '../../../edge-functions/_lib/digestPreview.ts';
import { beijingDay, buildDaily, type DigestEnv } from '../../../edge-functions/_lib/petDaily.ts';

// Executed in EdgeOne Cloud Functions (fixed supported region, matching pet-daily cron)
// so preview Gemini requests never egress from restricted edge POPs.
// No schedule lease, scan, sent marker, chat write, or realtime broadcast.
export async function onRequestPost({ request, env = {} }: { request: Request; env?: DigestEnv }) {
  const denied = () => jsonResponse({ error: '当前账号不支持日报预览' }, 403);
  const origin = request.headers.get('origin');
  const isSiteAllowed = isPreviewSite(request);
  const isMutationOk = verifyMutationOrigin(request);
  const isOriginAllowed = !origin || origin === testOrigin;
  if (request.method !== 'POST' || !isSiteAllowed || !isMutationOk || !isOriginAllowed) {
    console.warn('[pet-daily] preview denied', {
      reason: 'site_or_origin',
      method: request.method,
      urlOrigin: new URL(request.url).origin,
      host: request.headers.get('host'),
      forwardedHost: request.headers.get('x-forwarded-host'),
      forwardedProto: request.headers.get('x-forwarded-proto'),
      origin,
      isSiteAllowed,
      isMutationOk,
      isOriginAllowed,
    });
    return denied();
  }
  const cfg = getUpstashConfig(env);
  if (!cfg) return jsonResponse({ error: '云端存储尚未配置' }, 503);
  try {
    const auth = await authenticateUpstashRequest(cfg, request);
    if (!auth) return jsonResponse({ error: '请重新登录测试账号' }, 401);
    const { user } = auth;
    if (user.username !== testPair[0] || !user.partnerId) {
      console.warn('[pet-daily] preview denied', { reason: 'account_mismatch' });
      return denied();
    }
    const [a, b] = [user.id, user.partnerId].sort();
    const { yesterday } = beijingDay(new Date());
    const allowed = await redisCmd(cfg, 'SET', 'ledger:preview:daily:' + user.id, '1', 'NX', 'EX', 10);
    if (!allowed) return jsonResponse({ error: '预览间隔为 10 秒，请稍后再试' }, 429);
    const digest = await buildDaily(cfg, env, yesterday, a, b, {
      kind: 'preview', expectedNames: a === user.id ? [...testPair] : [testPair[1], testPair[0]],
    });
    if (!digest) return jsonResponse({ error: '请检查测试账号的配对和领养状态' }, 409);
    const message = { ...digest.message, id: 'preview:' + digest.message.id, isMine: false };
    return jsonResponse({ day: yesterday, message, source: digest.source });
  } catch {
    console.error('[pet-daily] Preview generation failed');
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }
}
