import {
  authenticateUpstashRequest,
  getUpstashConfig,
  getUpstashPetState,
  jsonResponse,
  type EdgeRequestContext,
} from '../_lib/upstashLedger.ts';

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

    const { pet, partner } = await getUpstashPetState(cfg, auth.user);
    if (!partner) {
      return jsonResponse({ error: '请先绑定双人共享账号' }, 400);
    }

    return jsonResponse({ pet, partner }, 200);
  } catch (err) {
    console.error('[Edge Pet GET] Error:', err);
    return jsonResponse({ error: '读取宠物档案失败，请稍后重试' }, 500);
  }
}
