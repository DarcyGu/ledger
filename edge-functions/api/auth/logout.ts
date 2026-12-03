import {
  authenticateUpstashRequest,
  buildSetSessionCookie,
  getUpstashConfig,
  jsonResponse,
  revokeUpstashSession,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const cfg = getUpstashConfig(context.env);
  if (cfg) {
    try {
      const auth = await authenticateUpstashRequest(cfg, context.request);
      if (auth) {
        await revokeUpstashSession(cfg, auth.tokenHash);
      }
    } catch (err) {
      console.error('[Edge Auth Logout] Error:', err);
    }
  }

  return jsonResponse(
    { ok: true },
    200,
    { 'Set-Cookie': buildSetSessionCookie(context.request, '', true) },
  );
}
