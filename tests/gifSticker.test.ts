import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GifWriter } from 'omggif';
import { MAX_MEDIA_BYTES } from '../src/types/chatMedia.ts';
import { openGif } from '../src/utils/gifInfo.ts';
import { makeGifSticker } from '../src/utils/gifSticker.ts';
import { previewGif, previewUrl } from '../src/utils/chatMedia.ts';

function fixture() {
  const bytes = new Uint8Array(1024);
  const gif = new GifWriter(bytes, 4, 2, { palette: [0xff0000, 0x00ff00], loop: 2 });
  gif.addFrame(0, 0, 4, 2, [0, 0, 0, 0, 0, 0, 0, 0], { delay: 5 });
  gif.addFrame(0, 0, 1, 1, [1], { delay: 7 });
  gif.addFrame(2, 0, 2, 1, [0, 1], { delay: 10, disposal: 3, transparent: 1, palette: [0x0000ff, 0] });
  gif.addFrame(3, 1, 1, 1, [1], { delay: 15, disposal: 2 });
  gif.addFrame(2, 1, 1, 1, [1], { delay: 3, disposal: 1 });
  return bytes.slice(0, gif.end());
}

test('detect GIFs from bytes, preserve an unedited animation and reject malformed or unsafe frames', async () => {
  const bytes = fixture();
  const original = await previewGif(new File([bytes], 'image'), 'sticker');
  assert.equal(original?.file?.type, 'image/gif');
  assert.equal(original?.media.width, 4);
  assert.deepEqual(makeGifSticker(bytes).bytes, bytes);
  assert.equal(await previewGif(new File(['normal'], 'test.png'), 'photo'), null);
  await assert.rejects(previewGif(new File(['normal'], 'test.gif'), 'sticker'), /GIF/);
  assert.throws(() => openGif(bytes.slice(0, -2)), /GIF/);
  const oversized = bytes.slice();
  oversized[7] = 255;
  assert.throws(() => openGif(oversized), /尺寸/);
  const invalid = bytes.slice();
  invalid[6] = 1;
  assert.throws(() => openGif(invalid), /损坏/);
});

test('album and sticker imports strip messenger metadata at the real GIF trailer', async () => {
  const bytes = fixture();
  const suffix = new Uint8Array(380).fill(48);
  suffix[77] = 0x3b;
  const withSuffix = new Uint8Array([...bytes, ...suffix]);
  for (const kind of ['photo', 'sticker'] as const) {
    const input = await previewGif(new File([withSuffix], 'animated.gif', { type: 'image/gif' }), kind);
    assert.ok(input?.file);
    assert.equal(input.media.kind, kind);
    assert.deepEqual(new Uint8Array(await input.file.arrayBuffer()), bytes);
    assert.ok(!previewUrl(input.media).includes('thumb=1'));
    assert.equal(previewUrl({ ...input.media, mime: 'image/jpeg' }).includes('thumb=1'), kind === 'photo');
  }
  assert.deepEqual(makeGifSticker(withSuffix).bytes, bytes);
  // Comment data may contain a semicolon, but it cannot replace a missing trailer.
  const withComment = new Uint8Array([...bytes.slice(0, -1), 0x21, 0xfe, 2, 0x3b, 49, 0, 0x3b]);
  assert.equal(openGif(withComment).byteLength, withComment.length);
  assert.throws(() => openGif(withComment.slice(0, -1)), /损坏/);
  assert.throws(() => openGif(new Uint8Array([...bytes.slice(0, -1), ...suffix])), /损坏/);
});

test('free crop preserves timing, partial frames, transparency, disposal and ordered pet previews', () => {
  const { bytes, width, height, preview } = makeGifSticker(fixture(), { left: 0.5, top: 0, right: 1, bottom: 1 });
  const gif = openGif(bytes);
  assert.deepEqual([width, height, gif.numFrames(), gif.loopCount()], [2, 2, 5, 2]);
  assert.deepEqual(Array.from({ length: 5 }, (_, i) => gif.frameInfo(i).delay), [5, 7, 10, 15, 3]);
  assert.equal(gif.frameInfo(2).disposal, 3);
  assert.equal(gif.frameInfo(3).disposal, 2);
  assert.deepEqual([preview.width, preview.height], [6, 2]);
  const pixel = (x: number, y: number) => [...preview.data.slice(4 * (x + 6*y), 4 * (x + 6*y + 1))];
  const red = [255, 0, 0, 255];
  assert.deepEqual(pixel(0, 0), red);
  assert.deepEqual(pixel(2, 0), [0, 0, 255, 255]);
  assert.deepEqual(pixel(3, 0), red);
  assert.deepEqual(pixel(4, 0), red);
  assert.deepEqual(pixel(4, 1), [0, 255, 0, 255]);
  assert.deepEqual(pixel(5, 1), [255, 255, 255, 255]);
});

test('oversized animations shrink to the existing upload limit without losing frames', () => {
  const buf = new Uint8Array(4 * 1024 * 1024);
  const gif = new GifWriter(buf, 512, 512, { loop: 0, palette: Array.from({ length: 256 }, (_, i) => i * 65793) });
  let rand = 123;
  for (let n = 0; n < 7; n++) {
    const pixels = Array.from({ length: 512 * 512 }, () => (rand = (Math.imul(rand, 1664525) + 1013904223) >>> 0) >>> 24);
    gif.addFrame(0, 0, 512, 512, pixels, { delay: 8 });
  }
  const src = buf.slice(0, gif.end());
  assert.ok(src.length > MAX_MEDIA_BYTES);
  const result = makeGifSticker(src);
  assert.ok(result.bytes.length <= MAX_MEDIA_BYTES);
  assert.ok(result.width < 512);
  assert.equal(openGif(result.bytes).numFrames(), 7);
});
