import { getStore, type Store } from '@edgeone/pages-blob';
import { mediaBridge } from './mediaBridge.ts';
import type { EdgeRequestContext } from './upstashLedger.ts';
import { MAX_MEDIA_BYTES, MAX_VOICE_SECONDS, mediaTypes, type ChatMedia, type MediaMime } from '../../src/types/chatMedia.ts';
import { openGif } from '../../src/utils/gifInfo.ts';

export interface MediaStore extends Pick<Store, 'createUploadUrl'> {
  get(key: string, options: { type: 'stream'; consistency: 'strong' }): Promise<ReadableStream<Uint8Array> | null>;
  getLegacy?(key: string): Promise<ReadableStream<Uint8Array> | null>;
}
export function chatStore({ env, mediaStore }: Pick<EdgeRequestContext, 'env' | 'mediaStore'>): MediaStore {
  const bridge = mediaBridge(env);
  const local = (): MediaStore => mediaStore ?? getStore('chat-media');
  if (!bridge) return local();
  return {
    async createUploadUrl(key, options) {
      const res = await bridge({ op: 'chat-sign', key, mime: options?.contentType ?? '' });
      if (!res.ok) throw Error('Media signing failed');
      return res.json();
    },
    async get(key) {
      const res = await bridge({ op: 'chat-read', key });
      if (res.status === 404) return null;
      if (res.status !== 200 || !res.body) throw Error('Invalid media response');
      return res.body;
    },
    getLegacy: key => local().get(key, { type: 'stream', consistency: 'strong' }),
  };
}
export const assetKey = (uid: string) => 'ledger:media:owned:' + uid;
export const stickersKey = (uid: string) => 'ledger:media:stickers:' + uid;
export const blobPath = (uid: string, id: string, thumb = false) => uid + '/' + id + (thumb ? '-thumb' : '');
export const validMediaId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);

export interface StoredAsset {
  owner: string;
  media: ChatMedia;
  digest: string;
  thumbDigest?: string;
}

export function parseMedia(input: unknown): ChatMedia | null {
  const m = input as ChatMedia;
  if (!validMediaId(m?.id) || !mediaTypes.includes(m.mime)) return null;
  const { id, kind, mime } = m;
  if (kind === 'voice' && mime.startsWith('audio/') && m.seconds && Number.isInteger(m.seconds)
      && m.seconds >= 1 && m.seconds <= MAX_VOICE_SECONDS) return { id, kind, mime, seconds: m.seconds };
  if ((kind !== 'photo' && kind !== 'sticker') || !mime.startsWith('image/')) return null;
  if (![m.width, m.height].every(n => n && Number.isInteger(n) && n > 0 && n <= 4096)) return null;
  return { id, kind, mime, width: m.width, height: m.height, thumbnail: kind === 'photo' || mime === 'image/gif' };
}

function matches(bytes: Uint8Array, mime: MediaMime) {
  const tag = (offset: number, s: string) => [...s].every((c, i) => bytes[i + offset] === c.charCodeAt(0));
  switch (mime) {
    case 'image/jpeg': return tag(0, '\xff\xd8\xff');
    case 'image/webp': return tag(0, 'RIFF') && tag(8, 'WEBP');
    case 'image/png': return tag(0, '\x89PNG\r\n\x1a\n');
    case 'image/gif': return tag(0, 'GIF87a') || tag(0, 'GIF89a');
    case 'audio/mp4': return tag(4, 'ftyp');
    case 'audio/webm': return tag(0, '\x1a\x45\xdf\xa3');
    case 'audio/ogg': return tag(0, 'OggS');
  }
}

// Upload URLs are short-lived but can be used more than once. Pin the bytes
// checked at publication, including the thumbnail, before serving them or using AI.
export async function readBlob(store: MediaStore, owner: string, media: ChatMedia, thumb = false, expected?: string) {
  const key = blobPath(owner, media.id, thumb);
  let stream = await store.get(key, { type: 'stream', consistency: 'strong' });
  // Only previously published, digest-pinned files can come from the old test store.
  // Upload finalization must always verify the bytes on the primary.
  if (!stream && expected && store.getLegacy) stream = await store.getLegacy(key);
  if (!stream) throw Error('media_missing');
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > (thumb ? 256 * 1024 : MAX_MEDIA_BYTES)) {
      await reader.cancel();
      throw Error('media_size');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  const mime = thumb ? 'image/jpeg' : media.mime;
  if (length < 16 || !matches(bytes, mime)) throw Error('media_format');
  if (mime === 'image/gif' && !expected) {
    let gif;
    try { gif = openGif(bytes); } catch { throw Error('media_format'); }
    if (gif.byteLength !== bytes.length) throw Error('media_format');
    if (gif.width !== media.width || gif.height !== media.height) throw Error('media_dimensions');
  }
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  if (expected && digest !== expected) throw Error('media_changed');
  return { bytes, digest, mime };
}

export async function modelMedia(store: MediaStore, asset: StoredAsset) {
  // The chat displays the original GIF. The model sees a JPEG of sampled frames in order.
  const useFrames = asset.media.mime === 'image/gif';
  if (useFrames && !asset.thumbDigest) throw Error('media_missing');
  const { bytes, mime } = await readBlob(store, asset.owner, asset.media, useFrames, useFrames ? asset.thumbDigest : asset.digest);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x4000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  return { mimeType: mime === 'audio/mp4' ? 'audio/m4a' : mime, data: btoa(binary) };
}
