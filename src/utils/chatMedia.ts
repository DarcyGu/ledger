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

// Fractions of the original, orientation-corrected image. Preview size can change on rotation.
export type CropRect = { left: number; top: number; right: number; bottom: number };

// Some photo pickers omit the MIME type. Identify GIFs before canvas can flatten them.
export async function previewGif(file: File, kind: 'photo' | 'sticker'): Promise<OutgoingMedia | null> {
  const header = await file.slice(0, 6).text();
  if (!/^GIF8[79]a$/.test(header)) {
    if (file.type === 'image/gif' || /\.gif$/i.test(file.name)) throw Error('无法读取 GIF，请选择原始动图');
    return null;
  }
  if (file.size > 32 * 1024 * 1024) throw Error('请选择 32 MB 以内的 GIF');
  const { openGif } = await import('./gifInfo');
  const { width, height, byteLength } = openGif(new Uint8Array(await file.arrayBuffer()));
  return {
    media: { id: attachmentId(), kind, mime: 'image/gif', width, height, thumbnail: true },
    file: file.slice(0, byteLength, 'image/gif'),
  };
}

export async function prepareGif(item: OutgoingMedia, crop?: CropRect): Promise<OutgoingMedia> {
  type Result = ReturnType<typeof import('./gifSticker').makeGifSticker>;
  const worker = new Worker(new URL('./gifSticker.worker.ts', import.meta.url), { type: 'module' });
  const result = await new Promise<Result>((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('GIF 处理时间太长，请换一张小一点的动图')), 30_000);
    worker.onmessage = ({ data }) => {
      clearTimeout(timeout);
      if (data.error) reject(Error(data.error));
      else resolve(data);
    };
    worker.onerror = () => { clearTimeout(timeout); reject(Error('GIF 处理失败，请重试')); };
    worker.postMessage({ file: item.file, crop });
  }).finally(() => worker.terminate());
  const { preview, bytes, width, height } = result;
  const canvas = document.createElement('canvas');
  canvas.width = preview.width;
  canvas.height = preview.height;
  canvas.getContext('2d')!.putImageData(new ImageData(preview.data, preview.width, preview.height), 0, 0);
  const thumb = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
    b => b ? resolve(b) : reject(Error('GIF 预览生成失败')), 'image/jpeg', 0.82));
  return { media: { ...item.media, width, height }, file: new Blob([bytes], { type: 'image/gif' }), thumb };
}

export async function compressPhoto(source: HTMLImageElement | ImageBitmap, sticker: boolean, crop?: CropRect): Promise<OutgoingMedia> {
  const sw = source.width, sh = source.height;
  const x = Math.round((crop?.left ?? 0) * sw), y = Math.round((crop?.top ?? 0) * sh);
  const w = Math.max(1, Math.round((crop?.right ?? 1) * sw) - x);
  const h = Math.max(1, Math.round((crop?.bottom ?? 1) * sh) - y);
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
    ctx.drawImage(source, x, y, w, h, 0, 0, canvas.width, canvas.height);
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

// A GIF's JPEG thumbnail contains sampled frames for the pet, not a playback source.
export const previewUrl = (media: ChatMedia) => attachmentUrl(media.id, media.kind === 'photo' && media.mime !== 'image/gif');

