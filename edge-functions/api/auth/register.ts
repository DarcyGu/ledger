import {
  buildSetSessionCookie,
  createUpstashSession,
  getUpstashConfig,
  jsonResponse,
  recordVerifiedVisit,
  readJsonBody,
  registerUpstashUser,
  validateCredentials,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse(
      { error: '云端存储尚未配置，请先在环境变量中设置 UPSTASH_REDIS_REST_URL 与 UPSTASH_REDIS_REST_TOKEN' },
      503,
    );
  }

  let body: unknown;
  try {
    body = await readJsonBody(context.request);
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }

  const obj = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const check = validateCredentials(obj.username, obj.password);
  if (!check.ok) {
    return jsonResponse({ error: check.error }, 400);
  }

  try {
    const created = await registerUpstashUser(cfg, check.username, check.password);
    if (!created.ok) {
      return jsonResponse({ error: created.error }, 409);
    }

    const token = await createUpstashSession(cfg, created.user);
    recordVerifiedVisit(context, cfg, created.user.id);
    return jsonResponse(
      {
        user: {
          id: created.user.id,
          username: created.user.username,
          avatar: created.user.avatar ?? null,
        },
        partner: null,
      },
      201,
      { 'Set-Cookie': buildSetSessionCookie(context.request, token, false, created.user.id) },
    );
  } catch (err) {
    console.error('[Edge Auth Register] Error:', err);
    return jsonResponse({ error: '注册失败，请检查 Upstash 配置或稍后重试' }, 500);
  }
}
