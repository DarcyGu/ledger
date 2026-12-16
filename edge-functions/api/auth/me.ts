import {
  authenticateUpstashRequest,
  getPartnerInfo,
  getUpstashConfig,
  jsonResponse,
  recordVerifiedVisit,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';

export async function onRequestGet(context: EdgeRequestContext): Promise<Response> {
  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  try {
    const auth = await authenticateUpstashRequest(cfg, context.request);
    if (!auth) {
      return jsonResponse({ error: '未登录' }, 401);
    }

    const partner = await getPartnerInfo(cfg, auth.user);
    recordVerifiedVisit(context, cfg, auth.user.id);
    return jsonResponse({
      user: {
        id: auth.user.id,
        username: auth.user.username,
        avatar: auth.user.avatar ?? null,
      },
      partner,
    });
  } catch (err) {
    console.error('[Edge Auth Me] Error:', err);
    return jsonResponse({ error: '身份校验失败' }, 500);
  }
}
