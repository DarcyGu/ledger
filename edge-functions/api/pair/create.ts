import {
  authenticateUpstashRequest,
  generatePairCodeForUser,
  getUpstashConfig,
  jsonResponse,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';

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

    if (auth.user.partnerId) {
      return jsonResponse({ error: '你已绑定共享账号，如需重新配对请先解除绑定' }, 409);
    }

    const result = await generatePairCodeForUser(cfg, auth.user);
    return jsonResponse(result, 200);
  } catch (err) {
    console.error('[Edge Pair Create] Error:', err);
    return jsonResponse({ error: '生成配对码失败，请稍后重试' }, 500);
  }
}
