import { chatMediaApi } from '../api/client';
import { MAX_MEDIA_BYTES, type ChatMedia, type MediaMime, type OutgoingMedia } from '../types/chatMedia';

export const attachmentId = () => crypto.randomUUID();

export async function decodePhoto(file: File) {
  if (file.size > 32 * 1024 * 1024 || /svg/i.test(file.type)) throw Error('请选择 32 MB 以内的照片');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } catch {
    if (/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
      const { heicTo } = await import('heic-to/csp');
      return heicTo({ blob: file, type: 'bitmap' });
    }
    throw Error('无法读取这张照片，请换一张试试');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function compressPhoto(source: HTMLImageElement | ImageBitmap, sticker: boolean, crop?: number): Promise<OutgoingMedia> {
  const sw = source.width, sh = source.height;
  const w = crop === undefined ? sw : Math.min(sw, sh);
  const h = crop === undefined ? sh : w;
  const canvas = document.createElement('canvas');
  const draw = (edge: number, type: string, quality: number) => {
    const factor = Math.min(1, edge / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * factor));
    canvas.height = Math.max(1, Math.round(h * factor));
    const ctx = canvas.getContext('2d')!;
    if (!sticker) {
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const offset = crop ?? 0;
    ctx.drawImage(source, (sw - w) * offset, (sh - h) * offset, w, h, 0, 0, canvas.width, canvas.height);
    return new Promise<Blob>((resolve, reject) => canvas.toBlob(
      b => b ? resolve(b) : reject(Error('图片处理失败')), type, quality));
  };
  let file = await draw(sticker ? 512 : 1920, sticker ? 'image/webp' : 'image/jpeg', 0.84);
  if (file.size > MAX_MEDIA_BYTES) file = await draw(1440, 'image/jpeg', 0.72);
  if (file.size > MAX_MEDIA_BYTES) throw Error('图片过大，请裁剪后重试');
  const media: ChatMedia = {
    id: attachmentId(), kind: sticker ? 'sticker' : 'photo', mime: file.type as MediaMime,
    width: canvas.width, height: canvas.height, thumbnail: !sticker,
  };
  const thumb = sticker ? undefined : await draw(420, 'image/jpeg', 0.77);
  canvas.width = canvas.height = 0;
  return { media, file, thumb };
}

function put(url: string, file: Blob, onProgress?: (progress: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.timeout = 90000;
    xhr.setRequestHeader('Content-Type', file.type);
    const fail = () => reject(Error('上传失败，请重试'));
    xhr.upload.onprogress = e => onProgress?.(Math.min(94, Math.round(e.loaded * 94 / file.size)));
    xhr.onerror = xhr.ontimeout = xhr.onabort = fail;
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : fail();
    xhr.send(file);
  });
}

// Limit direct transfers on mobile. Uploads can overlap, message commits stay ordered.
let uploads = 0;
const waiting: Array<() => void> = [];
export async function uploadAttachment(input: OutgoingMedia, partnerId: string, token?: string | null,
  progress?: (n: number) => void): Promise<ChatMedia> {
  const { media, file, thumb } = input;
  if (!file) return media;
  if (uploads >= 3) await new Promise<void>(resolve => waiting.push(resolve));
  else uploads++;
  try {
    const ticket = await chatMediaApi<{ id: string; url: string; thumbUrl?: string }>({
      action: 'prepare', mime: media.mime, thumb: !!thumb, partnerId,
    }, token);
    await Promise.all([put(ticket.url, file, progress), thumb && put(ticket.thumbUrl!, thumb)]);
    progress?.(96);
    const res = await chatMediaApi<{ media: ChatMedia }>({
      action: 'finish', media: { ...media, id: ticket.id }, partnerId,
    }, token);
    return res.media;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else uploads--;
  }
}

export const attachmentUrl = (id: string, thumb = false) => '/api/chat/media?id=' + encodeURIComponent(id) + (thumb ? '&thumb=1' : '');

