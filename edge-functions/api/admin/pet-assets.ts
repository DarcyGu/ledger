import { savePetAsset } from '../../_lib/petAssets.ts';
import {
  createConfigStore,
  requireAdminResponse,
  verifyAdminSession,
} from '../../_lib/runtimeConfigStore.ts';
import {
  jsonResponse,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }
  const store = createConfigStore(context.env);
  const admin = await verifyAdminSession(context, store);
  if (!admin) return requireAdminResponse();

  let body: unknown;
  try {
    body = await readJsonBody(context.request);
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }

  const dataUrl = body && typeof body === 'object' ? (body as Record<string, unknown>).dataUrl : undefined;
  const saved = await savePetAsset(context.env, dataUrl, store);
  if (!saved.ok) {
    return jsonResponse({ error: saved.error }, 400);
  }

  return jsonResponse({
    ok: true,
    id: saved.id,
    url: saved.url,
    mime: saved.mime,
    bytes: saved.bytes,
  }, 201);
}
