import { GifWriter, type GifReader } from 'omggif';
import { MAX_MEDIA_BYTES } from '../types/chatMedia.ts';
import type { CropRect } from './chatMedia.ts';
import { openGif } from './gifInfo.ts';

const full = { left: 0, top: 0, right: 1, bottom: 1 };

// GIF frames often contain only a changed rectangle. Clip that rectangle, not a
// flattened screenshot, so transparency, delays and restore/dispose still work.
function encode(gif: GifReader, crop: CropRect, edge: number) {
  const x0 = Math.round(crop.left * gif.width), y0 = Math.round(crop.top * gif.height);
  const w = Math.max(1, Math.round(crop.right * gif.width) - x0);
  const h = Math.max(1, Math.round(crop.bottom * gif.height) - y0);
  const scale = Math.min(1, edge / Math.max(w, h));
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
  const dest = new Uint8Array(MAX_MEDIA_BYTES + 1);
  const writer = new GifWriter(dest, width, height, { loop: gif.loopCount() ?? undefined });
  const rgba = new Uint8Array(gif.width * gif.height * 4);
  // Map every patch onto the same nearest-neighbour sampling grid.
  const boundary = (p: number, size: number, out: number) => Math.max(0, Math.min(out, Math.ceil(p * out / size - 0.5)));
  for (let i = 0; i < gif.numFrames(); i++) {
    const f = gif.frameInfo(i);
    const left = boundary(f.x - x0, w, width), top = boundary(f.y - y0, h, height);
    const right = boundary(f.x + f.width - x0, w, width), bottom = boundary(f.y + f.height - y0, h, height);
    if (right === left || top === bottom) {
      // Even an off-screen frame consumes time in the animation.
      writer.addFrame(0, 0, 1, 1, [0], { palette: [0, 0], transparent: 0, delay: f.delay, disposal: 1 });
      continue;
    }
    rgba.fill(0);
    gif.decodeAndBlitFrameRGBA(i, rgba);
    const palette: number[] = [];
    const colors = new Map<number, number>();
    const pixels = new Array<number>((right - left) * (bottom - top));
    let n = 0;
    for (let y = top; y < bottom; y++) {
      const row = (y0 + Math.floor((y + 0.5) * h / height)) * gif.width;
      for (let x = left; x < right; x++) {
        const k = (row + x0 + Math.floor((x + 0.5) * w / width)) * 4;
        const color = rgba[k + 3] ? (rgba[k] << 16) | (rgba[k + 1] << 8) | rgba[k + 2] : -1;
        let index = colors.get(color);
        if (index === undefined) {
          index = palette.length;
          colors.set(color, index);
          palette.push(color === -1 ? 0 : color);
        }
        pixels[n++] = index;
      }
    }
    while (palette.length < 2 || (palette.length & (palette.length - 1))) palette.push(0);
    const position = writer.addFrame(left, top, right - left, bottom - top, pixels, {
      palette, transparent: colors.get(-1), delay: f.delay, disposal: f.disposal || 1,
    });
    if (position > MAX_MEDIA_BYTES) return null;
  }
  const length = writer.end();
  return length <= MAX_MEDIA_BYTES ? dest.slice(0, length) : null;
}

// A small contact sheet for the pet. Keep only the current composited frame
// and, for disposal mode 3, the previous one.
function sampleFrames(gif: GifReader) {
  const { width, height } = gif;
  const last = gif.numFrames() - 1;
  const sample = new Set([0, Math.round(last / 2), last]);
  const scale = Math.min(1, 192 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const sheetWidth = w * sample.size;
  const data = new Uint8ClampedArray(sheetWidth * h * 4);
  let frame = new Uint8Array(width * height * 4);
  let offset = 0;
  for (let i = 0; i <= last; i++) {
    const f = gif.frameInfo(i);
    const previous = f.disposal === 3 ? frame.slice() : null;
    gif.decodeAndBlitFrameRGBA(i, frame);
    if (sample.has(i)) {
      for (let y = 0; y < h; y++) {
        const row = Math.floor((y + 0.5) * height / h) * width;
        for (let x = 0; x < w; x++) {
          const src = (row + Math.floor((x + 0.5) * width / w)) * 4;
          const dst = (y * sheetWidth + offset + x) * 4;
          if (frame[src + 3]) data.set(frame.subarray(src, src + 4), dst);
          else data.fill(255, dst, dst + 4);
        }
      }
      offset += w;
    }
    if (previous) frame = previous;
    else if (f.disposal === 2) {
      for (let y = f.y; y < f.y + f.height; y++) {
        const start = (y * width + f.x) * 4;
        frame.fill(0, start, start + f.width * 4);
      }
    }
  }
  return { width: sheetWidth, height: h, data };
}

export function makeGifSticker(bytes: Uint8Array<ArrayBuffer>, crop?: CropRect) {
  const gif = openGif(bytes);
  let result = gif.byteLength === bytes.length ? bytes : bytes.slice(0, gif.byteLength);
  let output: GifReader = gif;
  if (crop || result.length > MAX_MEDIA_BYTES) {
    let resized: Uint8Array<ArrayBuffer> | null = null;
    // Start near the upload budget rather than repeatedly encoding a small
    // but long animation at the same resolution. Keep every frame and delay.
    const box = crop ?? full;
    const w = gif.width * (box.right - box.left), h = gif.height * (box.bottom - box.top);
    const estimate = result.length * (w * h) / (gif.width * gif.height);
    const scale = estimate > MAX_MEDIA_BYTES ? 0.85 * Math.sqrt(MAX_MEDIA_BYTES / estimate) : 1;
    const initial = Math.min(512, Math.max(128, Math.round(Math.max(w, h) * scale)));
    for (let edge = initial; ; edge = Math.max(128, Math.floor(edge * 0.8))) {
      resized = encode(gif, box, edge);
      if (resized || edge === 128) break;
    }
    if (!resized) throw Error('GIF 压缩后仍超过 2 MB，请裁小一点或换一张');
    result = resized;
    output = openGif(result);
  }
  return { bytes: result, width: output.width, height: output.height, preview: sampleFrames(output) };
}
