import {
  jsonResponse,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  createAdminSession,
  createConfigStore,
  setupInitialAdminPassword,
} from '../../_lib/runtimeConfigStore.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }
  let body: Record<string, unknown> | null = null;
  try {
    body = (await readJsonBody(context.request)) as Record<string, unknown> | null;
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }
  const password = typeof body?.password === 'string' ? body.password : '';
  const store = createConfigStore(context.env);
  const result = await setupInitialAdminPassword(context.env, password, store);
  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status);
  }
  const token = await createAdminSession(store, result.username);
  return jsonResponse({ ok: true, username: result.username, token }, 201);
}
