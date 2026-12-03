import {
  authenticateUpstashRequest,
  createUpstashExpense,
  getUpstashConfig,
  jsonResponse,
  listExpensesWithPartner,
  readJsonBody,
  validateExpensePayload,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../_lib/upstashLedger.ts';
import {
  broadcastSupabaseEvents,
  extractClientId,
  getTopicsForUserAndPartner,
} from '../_lib/supabaseRealtime.ts';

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

    const { expenses, partner } = await listExpensesWithPartner(cfg, auth.user);
    return jsonResponse({ expenses, partner }, 200);
  } catch (err) {
    console.error('[Edge Expenses GET] Error:', err);
    return jsonResponse({ error: '读取账单失败，请稍后重试' }, 500);
  }
}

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

    const parsed = validateExpensePayload(body);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error }, 400);
    }

    const expense = await createUpstashExpense(cfg, auth.user, {
      date: parsed.date,
      title: parsed.title,
      amount: parsed.amount,
      currency: parsed.currency,
    });
    const topics = await getTopicsForUserAndPartner(
      auth.user.id,
      auth.user.partnerId,
      context.env,
    );
    await broadcastSupabaseEvents(context.env, {
      topics,
      event: 'ledger:changed',
      actorId: auth.user.id,
      clientId: extractClientId(context.request),
      reason: 'expense:create',
    });
    return jsonResponse({ expense }, 201);
  } catch (err) {
    console.error('[Edge Expenses POST] Error:', err);
    return jsonResponse({ error: '保存记录失败，请稍后重试' }, 500);
  }
}
