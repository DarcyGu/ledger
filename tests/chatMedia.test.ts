import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GifWriter } from 'omggif';
import { ChatModal } from '../src/components/ChatModal.tsx';
import { onRequestGet, onRequestPost } from '../edge-functions/api/chat.ts';
import { onRequestPost as mediaApi } from '../cloud-functions/api/chat/media.ts';
import { onRequestPost as primaryMedia } from '../cloud-functions/api/internal/media.ts';
import { blobPath, parseMedia, readBlob, type MediaStore } from '../edge-functions/_lib/chatMedia.ts';
import { chatRoomKey, expensesHashKey, petRoomKey, sessionKey, sha256Hex, userKeyById } from '../edge-functions/_lib/upstashLedger.ts';
import { MAX_MEDIA_BYTES, type ChatMedia } from '../src/types/chatMedia.ts';

const files = new Map<string, Blob>();
const mediaStore: MediaStore = {
  async createUploadUrl(key) { return { key, expiresAt: Date.now() + 180000, url: 'https://blob.invalid/' + key }; },
  async get(key) { return files.get(key)?.stream() ?? null; },
};
const jpg = new Blob([new Uint8Array([255, 216, 255]), 'image payload']);
const mp4 = new Blob(['0000ftypM4A audio samples']);

test('reject mismatched media types, oversized uploads and substituted content', async () => {
  const id = crypto.randomUUID();
  const photo = parseMedia({ id, kind: 'photo', mime: 'image/jpeg', width: 20, height: 10 })!;
  assert.equal(parseMedia({ ...photo, id: '../unsafe' }), null);
  assert.equal(parseMedia({ ...photo, kind: 'voice', seconds: 30 }), null);
  assert.equal(parseMedia({ id, kind: 'voice', mime: 'audio/mp4', seconds: 61 }), null);
  const path = blobPath('test', id);
  files.set(path, mp4);
  await assert.rejects(readBlob(mediaStore, 'test', photo), /media_format/);
  files.set(path, new Blob([jpg, new Uint8Array(MAX_MEDIA_BYTES)]));
  await assert.rejects(readBlob(mediaStore, 'test', photo), /media_size/);
  files.set(path, jpg);
  const { digest } = await readBlob(mediaStore, 'test', photo);
  files.set(path, new Blob([jpg, 'more']));
  await assert.rejects(readBlob(mediaStore, 'test', photo, false, digest), /media_changed/);
});

test('composer sends text via keyboard and exposes recording, sticker and photo controls', () => {
  const html = renderToStaticMarkup(createElement(ChatModal, {
    isOpen: true, onClose() {}, messages: [], isLoading: false, myAvatar: null,
    partner: { id: 'p', username: '小满', avatar: null }, onSendMessage() {},
  }));
  assert.match(html, /enterKeyHint="send"/i);
  assert.doesNotMatch(html, /aria-label="发送消息"|>发送<\/button>/);
  for (const label of ['切换语音', '收藏表情', '更多功能']) assert.ok(html.includes('aria-label="' + label + '"'));
});

const socket = process.env.TEST_REDIS_SOCKET;
for (const mode of ['standalone', 'shared']) test(mode + ': private media, room sharing, personal stickers, playback, pet context and transcription', { skip: !socket }, async t => {
  const db = (...cmd: (string | number)[]) => JSON.parse(execFileSync('redis-cli',
    ['-2', '--json', '-s', socket!, ...cmd.map(String)], { encoding: 'utf8' }));
  const env = { UPSTASH_REDIS_REST_URL: 'https://test.invalid', UPSTASH_REDIS_REST_TOKEN: 'local', PET_GEMINI_API_KEY: 'local' };
  const a = crypto.randomUUID(), b = crypto.randomUUID(), c = crypto.randomUUID();
  const primary = { env: { ...env, MEDIA_BRIDGE_SECRET: 'ab'.repeat(32) }, mediaStore };
  const preview = {
    env: { ...primary.env, MEDIA_PRIMARY_ORIGIN: 'https://primary.invalid' },
    mediaStore: { async get() { return null; }, async createUploadUrl() { throw Error('wrong store'); } },
  };
  const site = (user: string) => mode === 'standalone' ? { env, mediaStore } : user === b ? primary : preview;
  let remoteCalls = 0;
  const cookies = new Map<string, string>();
  for (const [id, username, partnerId] of [[a, '阿青', b], [b, '小满', a], [c, '另一组', crypto.randomUUID()]]) {
    const token = crypto.randomUUID().replaceAll('-', '') + 'x'.repeat(11);
    cookies.set(id, 'daxi_session=' + id + '.' + token);
    db('SET', userKeyById(id), JSON.stringify({ id, username, partnerId }));
    db('SET', sessionKey(await sha256Hex(token)), JSON.stringify({ userId: id }));
  }
  db('SET', petRoomKey(a, b), JSON.stringify({ name: '麻薯' }));
  const calls: { text?: string; inlineData?: { mimeType: string; data: string } }[][] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === 'https://primary.invalid/api/internal/media') {
      remoteCalls++;
      return primaryMedia({ ...primary, request: new Request(url, init) });
    }
    const body = JSON.parse(String(init.body));
    if (url === env.UPSTASH_REDIS_REST_URL) return Response.json({ result: db(...body) });
    if (url === env.UPSTASH_REDIS_REST_URL + '/pipeline') return Response.json(body.map((cmd: string[]) => ({ result: db(...cmd) })));
    if (!url.startsWith('https://generativelanguage.googleapis.com/')) throw Error('Unexpected fetch');
    const parts = body.contents[0].parts;
    calls.push(parts);
    const voice = parts.at(-1)?.inlineData?.mimeType === 'audio/m4a';
    const text = !body.generationConfig.responseJsonSchema ? '单独转文字' : JSON.stringify({
      kind: 'chat', description: voice ? '你想吃草莓吗' : '红色小球', replies: ['好可爱呀'], memories: [],
    });
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
  });
  const request = (user: string, path: string, body?: object, range?: string) =>
    new Request('https://test.invalid/api/chat' + path, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'x-requested-with': 'fetch', cookie: cookies.get(user) || '', ...(range && { range }) },
    });
  async function action(user: string, action: string, data: object = {}, status = 200) {
    const response = await mediaApi({ ...site(user), request: request(user, '/media', { action, ...data }) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const download = (user: string, id: string, range?: string) => mediaApi({
    ...site(user), request: request(user, '/media?id=' + id, undefined, range),
  });
  async function upload(voice = false): Promise<ChatMedia> {
    const mime = voice ? 'audio/mp4' : 'image/jpeg';
    const { id, url } = await action(a, 'prepare', { mime, thumb: !voice });
    assert.equal(url, 'https://blob.invalid/' + blobPath(a, id));
    files.set(blobPath(a, id), voice ? mp4 : jpg);
    if (!voice) files.set(blobPath(a, id, true), jpg);
    const media = voice ? { id, mime, kind: 'voice', seconds: 4 } : { id, mime, kind: 'photo', width: 15, height: 10 };
    return (await action(a, 'finish', { media })).media;
  }
  async function send(user: string, media: ChatMedia | null, text = '', letPetSee = false, status = 201, operationId = crypto.randomUUID(), quoteId?: string) {
    const jobs: Promise<unknown>[] = [];
    const response = await onRequestPost({ ...site(user), waitUntil: p => jobs.push(p),
      request: request(user, '', { media: media ? { ...media, letPetSee } : undefined, text, operationId, quoteId, timezoneOffset: -480 }) });
    await Promise.all(jobs);
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result.message;
  }
  const photo = await upload(), { id } = photo;
  assert.equal((await download('', id)).status, 401);
  assert.equal((await download(b, id)).status, 404);
  await send(b, photo, '', false, 400);
  const op = crypto.randomUUID();
  const first = await send(a, photo, '记账 鸡排11', false, 201, op);
  assert.equal((await send(a, photo, '记账 鸡排11', false, 201, op)).id, first.id);
  assert.equal(db('HLEN', expensesHashKey(a)), 0);
  assert.equal((await download(b, id)).status, 200);
  const thumb = await mediaApi({ ...site(a), request: request(a, '/media?id=' + id + '&thumb=1') });
  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get('content-type'), 'image/jpeg');
  const beforeDenied = remoteCalls;
  assert.equal((await download(c, id)).status, 404);
  assert.equal(remoteCalls, beforeDenied);
  await action(c, 'favorite', { id }, 404);
  const history = await (await onRequestGet({ env, request: request(b, '') })).json();
  assert.deepEqual(history.messages.map((m: { media: ChatMedia }) => m.media), [photo]);
  const sticker = (await action(b, 'favorite', { id })).media;
  assert.equal(sticker.kind, 'sticker');
  assert.deepEqual((await action(a, 'state')).stickers, []);
  const second = await upload();
  const secondMessage = await send(a, second);
  await action(b, 'favorite', { id: second.id });
  await action(b, 'move', { id, before: second.id });
  assert.equal((await action(b, 'state')).stickers[0].id, id);
  await action(b, 'remove', { id: second.id });
  assert.deepEqual((await action(b, 'state')).stickers, [sticker]);
  assert.equal(calls.length, 0);
  await send(b, sticker, '@麻薯 这是什么');
  assert.equal(calls[0].at(-1)?.inlineData?.mimeType, 'image/jpeg');
  await send(b, sticker, '', true);
  assert.equal(calls[1].length, 1);
  assert.match(calls[1][0].text!, /红色小球/);
  const voice = await upload(true);
  const range = await download(a, voice.id, 'bytes=0-1');
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 2);
  await send(a, voice, '', true);
  assert.equal(calls[2].at(-1)?.inlineData?.mimeType, 'audio/m4a');
  assert.equal((await action(b, 'transcribe', { id: voice.id })).text, '你想吃草莓吗');
  assert.equal(calls.length, 3);
  await action(b, 'played', { id: voice.id });
  assert.deepEqual((await action(b, 'state')).played, [voice.id]);
  assert.deepEqual((await action(a, 'state')).played, []);
  const otherVoice = await upload(true);
  await send(a, otherVoice);
  assert.equal(calls.length, 3);
  for (const user of [b, b, a]) assert.equal((await action(user, 'transcribe', { id: otherVoice.id })).text, '单独转文字');
  assert.equal(calls.length, 5);

  // Queue messages while the pet is busy. A missing image must not swallow
  // the partner's sticker or block the next ordinary text turn.
  const room = chatRoomKey(a, b);
  db('SET', room + ':pending', 'busy');
  const missing = await upload();
  files.delete(blobPath(a, missing.id));
  const bad = await send(a, missing, '', true);
  const good = await send(b, sticker, '', true);
  db('DEL', room + ':pending');
  const followup = await send(a, null, '这是什么？');
  const recent = await (await onRequestGet({ env, request: request(a, '') })).json();
  const answers = recent.messages.slice(-3);
  assert.deepEqual(answers.map((m: { replyTo: string }) => m.replyTo), [bad.id, good.id, followup.id]);
  assert.match(answers[0].text, /没能打开/);
  assert.equal(calls.length, 7);
  assert.match(calls[5][0].text!, /红色小球/);
  assert.match(calls[6][0].text!, /这是什么/);
  const quoted = await send(b, null, '这张图是什么？', false, 201, undefined, secondMessage.id);
  assert.equal(quoted.quote.media.id, second.id);
  assert.match(calls[7][1].text!, /所引用的原消息/);
  assert.equal(calls[7].at(-1)?.inlineData?.mimeType, 'image/jpeg');
  await send(b, null, '和第一张比呢？', false, 201, undefined, first.id);
  assert.equal(calls[8].length, 1);
  assert.match(JSON.parse(calls[8][0].text!).引用.原文, /红色小球/);

  const ticket = await action(a, 'prepare', { mime: 'image/gif', thumb: true });
  assert.ok(ticket.thumbUrl);
  const gif = { id: ticket.id, kind: 'sticker', mime: 'image/gif', width: 2, height: 1, thumbnail: true } as const;
  const bytes = new Uint8Array(512);
  const writer = new GifWriter(bytes, 2, 1, { loop: 0, palette: [0xff0000, 0x00ff00] });
  writer.addFrame(0, 0, 2, 1, [0, 1], { delay: 10 });
  writer.addFrame(0, 0, 2, 1, [1, 0], { delay: 15 });
  const animation = bytes.slice(0, writer.end());
  files.set(blobPath(a, gif.id), new Blob([animation]));
  await action(a, 'finish', { media: gif }, 422);
  files.set(blobPath(a, gif.id, true), jpg);
  await action(a, 'finish', { media: { ...gif, width: 3 } }, 422);
  const album: ChatMedia = { ...gif, kind: 'photo', id: (await action(a, 'prepare', { mime: gif.mime, thumb: true })).id };
  files.set(blobPath(a, album.id), new Blob([animation, 'untrimmed suffix']));
  files.set(blobPath(a, album.id, true), jpg);
  await action(a, 'finish', { media: album }, 422);
  files.set(blobPath(a, album.id), new Blob([animation]));
  assert.deepEqual((await action(a, 'finish', { media: album })).media, album);
  const sentGif = await send(a, album);
  assert.equal(sentGif.media.mime, 'image/gif');
  const oldClient = await mediaApi({ ...site(b), request: request(b, '/media?id=' + album.id + '&thumb=1') });
  assert.equal(oldClient.headers.get('content-type'), 'image/gif');
  assert.deepEqual(new Uint8Array(await oldClient.arrayBuffer()), animation);
  const saved = await action(b, 'favorite', { id: album.id });
  assert.deepEqual(saved.media, { ...album, kind: 'sticker' });
  await send(b, saved.media);
  assert.deepEqual((await action(a, 'finish', { media: gif })).media, gif);
  await action(a, 'favorite', { id: gif.id });
  assert.deepEqual((await action(a, 'state')).stickers[0], gif);
  assert.equal((await download(b, gif.id)).status, 404);
  await send(a, gif, '', true);
  assert.match(calls.at(-1)?.at(-2)?.text ?? '', /GIF 表情.*从左到右/);
  assert.deepEqual(calls.at(-1)?.at(-1)?.inlineData, { mimeType: 'image/jpeg', data: Buffer.from(await jpg.arrayBuffer()).toString('base64') });
  const served = await download(b, gif.id);
  assert.equal(served.headers.get('content-type'), 'image/gif');
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), animation);
  assert.equal((await download(c, gif.id)).status, 404);
  await action(b, 'favorite', { id: gif.id });
  assert.deepEqual((await action(b, 'state')).stickers[0], gif);
  await send(b, gif);
  db('SET', userKeyById(a), JSON.stringify({ id: a, username: '阿青' }));
  assert.equal((await download(b, voice.id)).status, 404);
  assert.equal(remoteCalls > 0, mode === 'shared');
});
