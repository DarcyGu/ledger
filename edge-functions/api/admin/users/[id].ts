import {
  getUpstashConfig,
  jsonResponse,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../../_lib/upstashLedger.ts';
import {
  createConfigStore,
  requireAdminResponse,
  verifyAdminSession,
} from '../../../_lib/runtimeConfigStore.ts';
import {
  deleteAdminUser,
  isValidUserId,
  pairAdminUsers,
  resetAdminUserPassword,
  revokeAllUserSessions,
  setAdminPairDailyDigest,
  setAdminUserDailyDigest,
  setAdminUserDisabled,
  unpairAdminUser,
} from '../../../_lib/adminUsers.ts';

function resolveUserId(context: EdgeRequestContext): string | null {
  const fromParams = context.params?.id;
  if (isValidUserId(fromParams)) return fromParams;
  try {
    const pathname = new URL(context.request.url).pathname;
    const match = /\/api\/admin\/users\/([^/]+)\/?$/.exec(pathname);
    const decoded = match ? decodeURIComponent(match[1]) : '';
    return isValidUserId(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

export async function onRequestPatch(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }
  const store = createConfigStore(context.env);
  const session = await verifyAdminSession(context, store);
  if (!session) return requireAdminResponse();

  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  const userId = resolveUserId(context);
  if (!userId) {
    return jsonResponse({ error: '用户 ID 格式无效' }, 400);
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = (await readJsonBody(context.request)) as Record<string, unknown> | null;
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }

  const action = typeof body?.action === 'string' ? body.action : '';

  try {
    if (action === 'reset_password') {
      const password = typeof body?.password === 'string' ? body.password : '';
      const revokeSessions = body?.revokeSessions !== false;
      const result = await resetAdminUserPassword(cfg, userId, password, revokeSessions);
      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse({ ok: true, revokedSessions: result.revokedSessions });
    }

    if (action === 'set_disabled') {
      const disabled = body?.disabled === true;
      const result = await setAdminUserDisabled(cfg, userId, disabled);
      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse({ ok: true, disabled: result.disabled, revokedSessions: result.revokedSessions });
    }

    if (action === 'set_daily_digest') {
      if (typeof body?.enabled !== 'boolean') {
        return jsonResponse({ error: 'enabled 参数必须为布尔值' }, 400);
      }
      const result = await setAdminUserDailyDigest(cfg, userId, body.enabled);
      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse({ ok: true, dailyDigestEnabled: result.dailyDigestEnabled });
    }

    if (action === 'set_pair_daily_digest') {
      if (typeof body?.enabled !== 'boolean') {
        return jsonResponse({ error: 'enabled 参数必须为布尔值' }, 400);
      }
      const result = await setAdminPairDailyDigest(cfg, userId, body.enabled);
      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse({ ok: true, dailyDigestEnabled: result.dailyDigestEnabled, updatedCount: result.updatedCount });
    }

    if (action === 'revoke_sessions') {
      const revokedSessions = await revokeAllUserSessions(cfg, userId);
      return jsonResponse({ ok: true, revokedSessions });
    }

    if (action === 'unpair') {
      const result = await unpairAdminUser(cfg, userId);
      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse({ ok: true });
    }

    if (action === 'pair') {
      const partnerId = typeof body?.partnerId === 'string' ? body.partnerId.trim() : '';
      const result = await pairAdminUsers(cfg, userId, partnerId);
      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse({ ok: true, partnerUsername: result.partnerUsername });
    }

    return jsonResponse({ error: '不支持的操作类型' }, 400);
  } catch (err) {
    console.error('[Admin Users Patch] Error:', err);
    return jsonResponse({ error: '操作失败，请稍后重试' }, 500);
  }
}

export async function onRequestDelete(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }
  const store = createConfigStore(context.env);
  const session = await verifyAdminSession(context, store);
  if (!session) return requireAdminResponse();

  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  const userId = resolveUserId(context);
  if (!userId) {
    return jsonResponse({ error: '用户 ID 格式无效' }, 400);
  }

  let deleteExpenses = false;
  try {
    const url = new URL(context.request.url);
    if (url.searchParams.get('deleteExpenses') === '1' || url.searchParams.get('deleteExpenses') === 'true') {
      deleteExpenses = true;
    }
  } catch {
    // ignore
  }

  try {
    const result = await deleteAdminUser(cfg, userId, deleteExpenses);
    if (!result.ok) return jsonResponse({ error: result.error }, result.status);
    return jsonResponse({ ok: true, revokedSessions: result.revokedSessions });
  } catch (err) {
    console.error('[Admin Users Delete] Error:', err);
    return jsonResponse({ error: '删除用户失败，请稍后重试' }, 500);
  }
}
