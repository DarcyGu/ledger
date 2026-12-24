import { savePetAsset, listPetAssets, deletePetAsset } from '../../../edge-functions/_lib/petAssets.ts';
import {
  createConfigStore,
  requireAdminResponse,
  verifyAdminSession,
} from '../../../edge-functions/_lib/runtimeConfigStore.ts';
import {
  jsonResponse,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../../edge-functions/_lib/upstashLedger.ts';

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
  const saved = await savePetAsset(context.env, dataUrl, store, context.petBlob).catch(() => null);
  if (!saved) return jsonResponse({ error: '上传失败，请检查共享 Blob 存储配置' }, 503);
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

export async function onRequestGet(context: EdgeRequestContext) {
  const store = createConfigStore(context.env);
  if (!await verifyAdminSession(context, store)) return requireAdminResponse();
  return jsonResponse({ assets: await listPetAssets(store) });
}

export async function onRequestDelete(context: EdgeRequestContext) {
  if (!verifyMutationOrigin(context.request)) return jsonResponse({ error: '非法请求来源' }, 403);
  const store = createConfigStore(context.env);
  if (!await verifyAdminSession(context, store)) return requireAdminResponse();
  const id = new URL(context.request.url).searchParams.get('id');
  const error = await deletePetAsset(store, context.env, id, context.petBlob).catch(() => '请检查共享 Blob 存储配置');
  return error ? jsonResponse({ error }, 409) : jsonResponse({ ok: true });
}
