import {
  jsonResponse,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  createConfigStore,
  revokeAdminSession,
  verifyAdminSession,
} from '../../_lib/runtimeConfigStore.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }
  const store = createConfigStore(context.env);
  const session = await verifyAdminSession(context, store);
  if (session) {
    await revokeAdminSession(store, session.tokenHash);
  }
  return jsonResponse({ ok: true });
}
