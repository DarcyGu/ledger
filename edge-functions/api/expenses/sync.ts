import {
  authenticateUpstashRequest,
  getUpstashConfig,
  jsonResponse,
  listExpensesWithPartner,
  readJsonBody,
  syncUpstashLocalExpenses,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  broadcastSupabaseEvents,
  extractClientId,
  getTopicsForUserAndPartner,
} from '../../_lib/supabaseRealtime.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  let body: unknown;
  try {
    body = await readJsonBody(context.request);
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }

  try {
    const auth = await authenticateUpstashRequest(cfg, context.request);
    if (!auth) {
      return jsonResponse({ error: '请先登录' }, 401);
    }

    const obj = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    if (!Array.isArray(obj.expenses)) {
      return jsonResponse({ error: '同步账单格式无效' }, 400);
    }

    const { syncedCount } = await syncUpstashLocalExpenses(cfg, auth.user, obj.expenses);
    const { expenses, partner } = await listExpensesWithPartner(cfg, auth.user);
    if (syncedCount > 0) {
      const topics = await getTopicsForUserAndPartner(
        auth.user.id,
        partner?.id ?? auth.user.partnerId,
        context.env,
      );
      await broadcastSupabaseEvents(context.env, {
        topics,
        event: 'ledger:changed',
        actorId: auth.user.id,
        clientId: extractClientId(context.request),
        reason: 'expense:sync',
      });
    }
    return jsonResponse({ syncedCount, expenses, partner }, 200);
  } catch (err) {
    console.error('[Edge Expenses Sync] Error:', err);
    const msg = err instanceof Error ? err.message : '同步本地账单失败，请稍后重试';
    return jsonResponse({ error: msg }, 400);
  }
}
