import {
  jsonResponse,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  checkAdminLoginRateLimit,
  createAdminSession,
  createConfigStore,
  getAdminAuthStatus,
  getAdminUsername,
  recordAdminLoginResult,
  verifyAdminPassword,
} from '../../_lib/runtimeConfigStore.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }
  const limit = checkAdminLoginRateLimit(context.request);
  if (!limit.ok) {
    return jsonResponse(
      { error: `尝试次数过多，请 ${limit.retryAfterSeconds} 秒后再试` },
      429,
    );
  }
  let body: Record<string, unknown> | null = null;
  try {
    body = (await readJsonBody(context.request)) as Record<string, unknown> | null;
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const store = createConfigStore(context.env);
  const status = await getAdminAuthStatus(context.env, store);
  if (!status.initialized) {
    return jsonResponse({ error: '尚未设置管理员密码，请先完成首次初始化' }, 409);
  }
  const expectedUser = getAdminUsername(context.env);
  const userMatches = username.toLowerCase() === expectedUser.toLowerCase();
  const passMatches = userMatches && (await verifyAdminPassword(context.env, password, store));
  if (!passMatches) {
    recordAdminLoginResult(context.request, false);
    return jsonResponse({ error: '账号或密码错误' }, 401);
  }
  recordAdminLoginResult(context.request, true);
  const token = await createAdminSession(store, expectedUser);
  return jsonResponse({
    ok: true,
    username: expectedUser,
    token,
    envManaged: status.envManaged,
    storageMode: status.storageMode,
  });
}
