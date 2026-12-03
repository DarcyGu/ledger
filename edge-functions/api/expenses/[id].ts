import {
  authenticateUpstashRequest,
  deleteUpstashExpense,
  getUpstashConfig,
  jsonResponse,
  readJsonBody,
  updateUpstashExpense,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  broadcastSupabaseEvents,
  extractClientId,
  getTopicsForUserAndPartner,
} from '../../_lib/supabaseRealtime.ts';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function extractExpenseId(context: EdgeRequestContext): string | null {
  const raw = context.params?.id;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64 || /[/\\]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export async function onRequestPatch(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  const expenseId = extractExpenseId(context);
  if (!expenseId) {
    return jsonResponse({ error: '无效的记录 ID' }, 400);
  }

  let body: unknown;
  try {
    body = await readJsonBody(context.request);
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }

  if (!body || typeof body !== 'object') {
    return jsonResponse({ error: '请求体格式无效' }, 400);
  }
  const obj = body as Record<string, unknown>;

  let nextTitle: string | undefined;
  if (obj.title !== undefined) {
    if (typeof obj.title !== 'string') {
      return jsonResponse({ error: '名称格式无效' }, 400);
    }
    nextTitle = obj.title.trim();
    if (nextTitle.length > 60) {
      return jsonResponse({ error: '名称长度不能超过 60 字' }, 400);
    }
  }

  let nextDate: string | undefined;
  if (obj.date !== undefined) {
    if (typeof obj.date !== 'string') {
      return jsonResponse({ error: '日期格式无效' }, 400);
    }
    nextDate = obj.date.trim();
    if (!DATE_PATTERN.test(nextDate)) {
      return jsonResponse({ error: '日期格式无效' }, 400);
    }
  }

  let nextAmount: number | undefined;
  if (obj.amount !== undefined) {
    const amountRaw = typeof obj.amount === 'number' ? obj.amount : Number(obj.amount);
    if (!Number.isFinite(amountRaw) || amountRaw < 0 || amountRaw > 100_000_000) {
      return jsonResponse({ error: '金额无效' }, 400);
    }
    nextAmount = Math.round(amountRaw * 100) / 100;
  }

  let nextCurrency: 'CNY' | 'AUD' | undefined;
  if (obj.currency !== undefined) {
    if (obj.currency !== 'CNY' && obj.currency !== 'AUD') {
      return jsonResponse({ error: '币种格式无效' }, 400);
    }
    nextCurrency = obj.currency;
  }

  try {
    const auth = await authenticateUpstashRequest(cfg, context.request);
    if (!auth) {
      return jsonResponse({ error: '请先登录' }, 401);
    }

    const updated = await updateUpstashExpense(cfg, auth.user, expenseId, {
      date: nextDate,
      title: nextTitle,
      amount: nextAmount,
      currency: nextCurrency,
    });
    if (!updated) {
      return jsonResponse({ error: '记录不存在或无权操作' }, 404);
    }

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
      reason: 'expense:update',
    });

    return jsonResponse({ expense: updated }, 200);
  } catch (err) {
    console.error('[Edge Expenses PATCH] Error:', err);
    return jsonResponse({ error: '更新记录失败，请稍后重试' }, 500);
  }
}

export async function onRequestDelete(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  const expenseId = extractExpenseId(context);
  if (!expenseId) {
    return jsonResponse({ error: '无效的记录 ID' }, 400);
  }

  try {
    const auth = await authenticateUpstashRequest(cfg, context.request);
    if (!auth) {
      return jsonResponse({ error: '请先登录' }, 401);
    }

    const deleted = await deleteUpstashExpense(cfg, auth.user, expenseId);
    if (!deleted) {
      return jsonResponse({ error: '记录不存在或无权操作' }, 404);
    }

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
      reason: 'expense:delete',
    });

    return jsonResponse({ deleted }, 200);
  } catch (err) {
    console.error('[Edge Expenses DELETE] Error:', err);
    return jsonResponse({ error: '删除记录失败，请稍后重试' }, 500);
  }
}
