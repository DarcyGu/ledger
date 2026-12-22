import {
  buildSetSessionCookie,
  createUpstashSession,
  getPartnerInfo,
  getUpstashConfig,
  getUserByUsername,
  jsonResponse,
  recordVerifiedVisit,
  readJsonBody,
  validateCredentials,
  verifyMutationOrigin,
  verifyPasswordPbkdf2,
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
    return jsonResponse({ error: '账号或密码错误' }, 400);
  }

  try {
    const user = await getUserByUsername(cfg, check.username);
    if (!user) {
      return jsonResponse({ error: '账号或密码错误' }, 401);
    }

    const valid = await verifyPasswordPbkdf2(check.password, user.passwordHash);
    if (!valid) {
      return jsonResponse({ error: '账号或密码错误' }, 401);
    }

    if (user.disabled === true) {
      return jsonResponse({ error: '该账号已被停用，请联系管理员' }, 403);
    }

    const [token, partner] = await Promise.all([
      createUpstashSession(cfg, user),
      getPartnerInfo(cfg, user),
    ]);

    recordVerifiedVisit(context, cfg, user.id);
    return jsonResponse(
      {
        user: {
          id: user.id,
          username: user.username,
          avatar: user.avatar ?? null,
        },
        partner,
      },
      200,
      { 'Set-Cookie': buildSetSessionCookie(context.request, token, false, user.id) },
    );
  } catch (err) {
    console.error('[Edge Auth Login] Error:', err);
    return jsonResponse({ error: '登录失败，请稍后重试' }, 500);
  }
}
