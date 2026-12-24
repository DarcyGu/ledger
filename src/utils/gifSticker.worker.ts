import { makeGifSticker } from './gifSticker.ts';
import type { CropRect } from './chatMedia.ts';

self.onmessage = async ({ data }: MessageEvent<{ file: Blob; crop?: CropRect }>) => {
  try {
    const result = makeGifSticker(new Uint8Array(await data.file.arrayBuffer()), data.crop);
    self.postMessage(result, { transfer: [result.bytes.buffer, result.preview.data.buffer] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error && error.message.startsWith('GIF')
      ? error.message : 'GIF 处理失败，请换一张试试' });
  }
};
