import { loadPetAsset } from '../../../edge-functions/_lib/petAssets.ts';
import { createConfigStore } from '../../../edge-functions/_lib/runtimeConfigStore.ts';
import { jsonResponse, type EdgeRequestContext } from '../../../edge-functions/_lib/upstashLedger.ts';

export async function onRequestGet(context: EdgeRequestContext): Promise<Response> {
  const id = new URL(context.request.url).searchParams.get('id')?.trim() ?? '';
  const store = createConfigStore(context.env);
  const asset = await loadPetAsset(context.env, id, store, context.petBlob).catch(() => undefined);
  if (asset === undefined) return jsonResponse({ error: '素材服务暂不可用' }, 503);
  if (!asset) {
    return jsonResponse({ error: '素材不存在' }, 404);
  }

  const body = new Uint8Array(asset.bytes);
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': asset.mime,
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
