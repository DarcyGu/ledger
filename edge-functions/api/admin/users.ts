import {
  getUpstashConfig,
  jsonResponse,
  readJsonBody,
  validateCredentials,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import {
  createConfigStore,
  requireAdminResponse,
  verifyAdminSession,
} from '../../_lib/runtimeConfigStore.ts';
import { createAdminUser, listAdminUsers } from '../../_lib/adminUsers.ts';

export async function onRequestGet(context: EdgeRequestContext): Promise<Response> {
  const store = createConfigStore(context.env);
  const session = await verifyAdminSession(context, store);
  if (!session) return requireAdminResponse();

  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse(
      { error: '云端存储（Upstash Redis）尚未配置，暂无法读取用户列表' },
      503,
    );
  }

  try {
    const result = await listAdminUsers(cfg);
    return jsonResponse(result);
  } catch (err) {
    console.error('[Admin Users List] Error:', err);
    return jsonResponse({ error: '读取用户列表失败，请稍后重试' }, 500);
  }
}

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }
  const store = createConfigStore(context.env);
  const session = await verifyAdminSession(context, store);
  if (!session) return requireAdminResponse();

  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse(
      { error: '云端存储（Upstash Redis）尚未配置，暂无法创建用户' },
      503,
    );
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = (await readJsonBody(context.request)) as Record<string, unknown> | null;
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }

  const check = validateCredentials(body?.username, body?.password);
  if (!check.ok) {
    return jsonResponse({ error: check.error }, 400);
  }

  try {
    const created = await createAdminUser(cfg, check.username, check.password);
    if (!created.ok) {
      return jsonResponse({ error: created.error }, 409);
    }
    return jsonResponse({ ok: true, user: created.user }, 201);
  } catch (err) {
    console.error('[Admin Users Create] Error:', err);
    return jsonResponse({ error: '创建用户失败，请稍后重试' }, 500);
  }
}
