import {
  buildSetSessionCookie,
  getUpstashConfig,
  jsonResponse,
  logoutUpstashDevice,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const cfg = getUpstashConfig(context.env);
  if (!cfg) return jsonResponse({ error: '云端存储尚未配置' }, 503);
  try {
    await logoutUpstashDevice(cfg, context.request);
  } catch (err) {
    console.error('[Edge Auth Logout] Error:', err);
    return jsonResponse({ error: '暂时无法退出登录，请重试' }, 503);
  }

  return jsonResponse(
    { ok: true },
    200,
    { 'Set-Cookie': buildSetSessionCookie(context.request, '', true) },
  );
}
