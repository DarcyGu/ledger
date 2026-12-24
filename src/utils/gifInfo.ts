import { GifReader } from 'omggif';

// Validate the canvas and each partial frame before allocating any decoded pixels.
// Both the sticker editor and the upload endpoint enforce the same animation budget.
export function openGif(bytes: Uint8Array) {
  const invalid = () => Error('GIF 文件损坏或格式不支持，请换一张');
  if (bytes.length < 20) throw invalid();
  let gif: GifReader;
  try { gif = new GifReader(bytes); } catch { throw invalid(); }
  const { width, height } = gif;
  const count = gif.numFrames();
  if (!width || !height || !count) throw invalid();
  if (width > 2048 || height > 2048 || count > 500 || width * height * count > 128_000_000) {
    throw Error('GIF 尺寸过大或帧数太多，请缩小或截短后重试');
  }
  for (let i = 0; i < count; i++) {
    const f = gif.frameInfo(i);
    const codeSize = bytes[f.data_offset];
    if (!f.width || !f.height || f.x + f.width > width || f.y + f.height > height ||
        !f.palette_size || f.disposal > 3 || f.data_length < 4 || codeSize < 2 || codeSize > 8) throw invalid();
  }
  // Some messengers append metadata after the GIF trailer. Locate it at a
  // block boundary, since compressed pixels and comments can also contain 0x3b.
  const last = gif.frameInfo(count - 1);
  let end = last.data_offset + last.data_length;
  while (bytes[end] === 0x21) {
    end += 2; // extension introducer and label
    while (bytes[end]) end += 1 + bytes[end];
    end++; // zero-length block
  }
  if (bytes[end] !== 0x3b) throw invalid();
  return Object.assign(gif, { byteLength: end + 1 });
}
