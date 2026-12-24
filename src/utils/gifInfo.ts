import { GifReader } from 'omggif';

// Validate the canvas and each partial frame before allocating any decoded pixels.
// Both the sticker editor and the upload endpoint enforce the same animation budget.
export function openGif(bytes: Uint8Array) {
  const invalid = () => Error('GIF 文件损坏或格式不支持，请换一张');
  if (bytes.length < 20 || bytes.at(-1) !== 0x3b) throw invalid();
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
  return gif;
}
