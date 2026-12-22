import {
  jsonResponse,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../../_lib/upstashLedger.ts';
import {
  exportRuntimeConfigBundle,
  parseImportConfigBundle,
} from '../../../_lib/runtimeConfig.ts';
import {
  createConfigStore,
  requireAdminResponse,
  saveRuntimeConfig,
  verifyAdminSession,
} from '../../../_lib/runtimeConfigStore.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }
  const store = createConfigStore(context.env);
  const session = await verifyAdminSession(context, store);
  if (!session) return requireAdminResponse();

  let body: unknown = null;
  try {
    body = await readJsonBody(context.request);
  } catch {
    return jsonResponse({ error: 'JSON 解析失败，请检查文件格式' }, 400);
  }
  const parsed = parseImportConfigBundle(body);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400);
  }
  const saved = await saveRuntimeConfig(store, parsed.config, { replaceAll: true });
  return jsonResponse({
    ok: true,
    config: saved,
    bundle: exportRuntimeConfigBundle(saved),
  });
}
