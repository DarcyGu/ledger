import { getStore } from '@edgeone/pages-blob';
import { mediaTypes, type MediaMime } from '../../../src/types/chatMedia.ts';
import { validMediaId, type MediaStore } from '../../../edge-functions/_lib/chatMedia.ts';
import { verifyMediaOperation } from '../../../edge-functions/_lib/mediaBridge.ts';
import { isValidPetAssetId, parsePetAssetBase64, type PetAssetBlob } from '../../../edge-functions/_lib/petAssets.ts';
import { sha256Hex, type EdgeRequestContext } from '../../../edge-functions/_lib/upstashLedger.ts';

const headers = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Ledger-Media': '1',
};

function file(data: ArrayBuffer | ReadableStream<Uint8Array> | null) {
  return new Response(data, { headers, status: data ? 200 : 404 });
}

// No session, URL, namespace or arbitrary path supplied by a browser is accepted here.
export async function onRequestPost(ctx: EdgeRequestContext) {
  const action = await verifyMediaOperation(ctx.request, ctx.env).catch(() => null);
  if (!action) return new Response(null, { status: 403 });
  const invalid = () => new Response(null, { status: 400 });
  if (typeof action.key !== 'string') return invalid();
  const { key } = action;
  const parts = key.split('/');
  if (parts.length !== 2) return invalid();
  const [prefix, name] = parts;
  try {
    if (action.op === 'chat-read' || action.op === 'chat-sign') {
      const thumb = name.endsWith('-thumb');
      if (!/^[\w-]{1,64}$/.test(prefix) || !validMediaId(thumb ? name.slice(0, -6) : name)) return invalid();
      const store: MediaStore = ctx.mediaStore ?? getStore('chat-media');
      if (action.op === 'chat-read') return file(await store.get(key, { type: 'stream', consistency: 'strong' }));
      if (!mediaTypes.includes(action.mime as MediaMime) || (thumb && action.mime !== 'image/jpeg')) return invalid();
      const signed = await store.createUploadUrl(key, { contentType: action.mime, expireSeconds: 180 });
      return Response.json(signed, { headers });
    }

    if (!isValidPetAssetId(prefix) || !validMediaId(name)) return invalid();
    const store: PetAssetBlob = ctx.petBlob ?? getStore('pet-catalog');
    if (action.op === 'asset-read') return file(await store.get(key, { type: 'arrayBuffer', consistency: 'strong' }));
    if (action.op === 'asset-delete') {
      await store.delete(key);
    } else if (action.op === 'asset-save') {
      const parsed = parsePetAssetBase64(action.base64);
      if (!parsed.ok || prefix !== 'pa_' + (await sha256Hex(parsed.base64)).slice(0, 20)) return invalid();
      await store.set(key, new Uint8Array(parsed.bytes).buffer);
    } else return invalid();
    return new Response(null, { status: 204, headers });
  } catch {
    return new Response(null, { status: 503 });
  }
}
