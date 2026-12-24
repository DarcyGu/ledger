import {
  jsonResponse,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';
import { createDefaultRuntimeConfig, exportRuntimeConfigBundle } from '../../_lib/runtimeConfig.ts';
import {
  createConfigStore, configFailure,
  getAdminAuthStatus,
  getRuntimeConfig,
  requireAdminResponse,
  saveRuntimeConfig,
  verifyAdminSession,
} from '../../_lib/runtimeConfigStore.ts';

export async function onRequestGet(context: EdgeRequestContext): Promise<Response> {
  const store = createConfigStore(context.env);
  const session = await verifyAdminSession(context, store);
  if (!session) return requireAdminResponse();

  const [config, status] = await Promise.all([
    getRuntimeConfig(context.env, { forceRefresh: true, store }).catch(() => null),
    getAdminAuthStatus(context.env, store),
  ]);
  if (!config) return jsonResponse({ error: '读取配置失败，请稍后重试' }, 503);
  return jsonResponse({
    config,
    defaults: createDefaultRuntimeConfig(),
    bundle: exportRuntimeConfigBundle(config),
    storageMode: status.storageMode,
    envManaged: status.envManaged,
    username: status.username,
  });
}

export async function onRequestPut(context: EdgeRequestContext): Promise<Response> {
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
  const payload = body?.config && typeof body.config === 'object' ? body.config : body;
  if (!payload || typeof payload !== 'object') {
    return jsonResponse({ error: '配置内容无效' }, 400);
  }
  try {
    const saved = await saveRuntimeConfig(store, payload, { replaceAll: false });
    return jsonResponse({
      ok: true,
      config: saved,
      bundle: exportRuntimeConfigBundle(saved),
    });
  } catch (error) { return configFailure(error); }
}
