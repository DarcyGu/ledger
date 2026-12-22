import {
  jsonResponse,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  changeAdminPassword,
  createConfigStore,
  requireAdminResponse,
  verifyAdminSession,
} from '../../_lib/runtimeConfigStore.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }
  const store = createConfigStore(context.env);
  const session = await verifyAdminSession(context, store);
  if (!session) return requireAdminResponse();

  let body: Record<string, unknown> | null = null;
  try {
    body = (await readJsonBody(context.request)) as Record<string, unknown> | null;
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }
  const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
  const result = await changeAdminPassword(
    context.env,
    currentPassword,
    newPassword,
    session.tokenHash,
    store,
  );
  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse({ ok: true });
}
