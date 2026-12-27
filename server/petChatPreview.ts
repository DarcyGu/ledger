// Local-only, synthetic accounts. No production Redis, login or Supabase credentials.
// Run npm run dev:pet with Redis 7 (server + cli) on PATH and a server-side Gemini key in .env.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import express, { type Response as Client } from 'express';
import dotenv from 'dotenv';
import {
  chatRoomKey, expensesHashKey, petRoomKey, sessionKey, sha256Hex, userKeyById, type EdgeRequestContext,
} from '../edge-functions/_lib/upstashLedger.ts';
import { petModelKey } from '../edge-functions/_lib/petDaily.ts';
import type { MediaStore } from '../edge-functions/_lib/chatMedia.ts';
import { localDay } from '../edge-functions/_lib/petChatIntent.ts';
import { FEED_COST_COINS, MAX_ACTION_HISTORY, TASK_REWARDS, shiftUtcDateKey } from '../edge-functions/_lib/petConfig.ts';

// Admin previews never read deployment credentials, talk to Gemini or write to the live store.
const adminPreview = process.argv.includes('--admin');
const taskPreview = process.argv.includes('--tasks');
const offline = adminPreview || taskPreview;
const firstPort = taskPreview ? Number(process.env.PORT) || 3034 : 3012;
const key = offline ? '' : petModelKey(existsSync('.env') ? dotenv.parse(readFileSync('.env')) : {});
if (!offline && !key) throw Error('请先在 .env 配置 PET_GEMINI_API_KEY');
const env = {
  ...(adminPreview ? { ADMIN_USERNAME: 'demo', ADMIN_PASSWORD: 'localdemo' } : {}),
  PET_GEMINI_API_KEY: key,
  UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'demo',
  SUPABASE_URL: 'https://realtime.invalid', SUPABASE_ANON_KEY: 'demo', SUPABASE_SERVICE_ROLE_KEY: 'demo',
};
const dir = mkdtempSync(join(tmpdir(), 'pet-chat-'));
const socket = join(dir, 'redis.sock');
const redis = spawn('redis-server', ['--port', '0', '--unixsocket', socket, '--dir', dir, '--save', ''], { stdio: 'ignore' });
redis.on('error', () => { throw Error('请把 Redis 7 的 redis-server 和 redis-cli 加入 PATH'); });
process.on('exit', () => redis.kill());
for (let i = 0; i < 100 && !existsSync(socket); i++) await delay(25);
const db = (...cmd: (number | string)[]) => JSON.parse(execFileSync('redis-cli',
  ['-2', '--json', '-s', socket, ...cmd.map(String)], { encoding: 'utf8' }));

// Adapt Upstash REST to the private Unix socket and broadcast only refresh signals.
// The only outbound API is the exact Gemini endpoint.
const clients = new Set<Client>();
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(String(init?.body));
  if (url === env.UPSTASH_REDIS_REST_URL) return Response.json({ result: db(...body) });
  if (url === env.UPSTASH_REDIS_REST_URL + '/pipeline') {
    return Response.json(body.map((cmd: string[]) => ({ result: db(...cmd) })));
  }
  if (url === env.SUPABASE_URL + '/realtime/v1/api/broadcast') {
    if (body.messages[0].event !== 'chat:read') for (const client of clients) client.write('data: refresh\n\n');
    return Response.json({});
  }
  if (offline) throw Error('本地预览禁止外部网络请求');
  if (!/^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.[15]-flash-lite:generateContent$/.test(String(url))) {
    throw Error('本地演示禁止访问其他 API');
  }
  const start = Date.now();
  const result = await realFetch(url, { ...init, redirect: 'error' });
  console.log('Gemini', result.status, Date.now() - start, 'ms');
  return result;
};

const sessions: Record<string, string> = {};
const now = new Date();
const today = localDay(now.getTime(), now.getTimezoneOffset())!;
const date = taskPreview ? shiftUtcDateKey(today, -1) : today;
for (const [id, username, partnerId, title, amount, currency] of [
  ['alpha', '阿青', 'beta', '饭团', 8, 'CNY'], ['beta', '小满', 'alpha', '拿铁', 5, 'AUD'],
] as const) {
  const token = randomBytes(32).toString('base64url');
  db('SET', userKeyById(id), JSON.stringify({ id, username, partnerId, createdAt: now }));
  db('SET', sessionKey(await sha256Hex(token)), JSON.stringify({ userId: id }), 'EX', 86400);
  sessions[id] = 'daxi_session=' + id + '.' + token;
  db('HSET', expensesHashKey(id), id, JSON.stringify({ id, title, date, amount, currency, createdAt: now }));
}
db('SET', petRoomKey('alpha', 'beta'), JSON.stringify({
  name: offline ? '麻薯' : '小瑶', exp: 800, coins: adminPreview ? 8000 : 520, totalFeeds: 80, budgetsByUser: { alpha: 140, beta: 110 }, createdAt: now,
  actionHistory: taskPreview ? Array.from({ length: MAX_ACTION_HISTORY }, (_, i) => ({
    actorId: i % 2 ? 'alpha' : 'beta', actorName: i % 2 ? '阿青' : '小满',
    summary: ['摸了摸麻薯', '完成了今日记账', '喂了麻薯小鱼干', '摸了摸麻薯', '完成了无消费打卡', '喂了麻薯小鱼干'][i % 6],
    ...(i % 3 === 2 ? { feedCount: 1, spentCoins: FEED_COST_COINS, reward: TASK_REWARDS.feed } : {}),
    createdAt: new Date(now.getTime() - (24 + i * 4) * 3600000),
  })) : [{ actorId: 'beta', actorName: '小满', summary: '喂了 3 条小鱼干', createdAt: now }],
}));
db('RPUSH', chatRoomKey('alpha', 'beta'), JSON.stringify({
  id: 'first', senderId: 'beta', text: taskPreview ? '周末我们去海边散步吧？' : '刚喂完小瑶，周末我们去海边散步吧？', createdAt: now,
}));

const app = express();
app.use((req, res, next) => {
  const host = req.headers.host;
  if (host !== '127.0.0.1:' + req.socket.localPort || (req.headers.origin && req.headers.origin !== 'http://' + host)
      || req.headers['sec-fetch-site'] === 'cross-site') return res.sendStatus(403);
  res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': "connect-src 'self'; frame-ancestors 'none'" });
  next();
});
// The synthetic preview keeps media in process memory, never in the deployed Blob store.
const uploads = new Map<string, { key: string; mime?: string; until: number }>();
const blobs = new Map<string, Blob>();
const mediaStore: MediaStore = {
  async createUploadUrl(key, options) {
    const ticket = randomBytes(24).toString('hex');
    const expiresAt = Date.now() + 180000;
    uploads.set(ticket, { key, mime: options?.contentType, until: expiresAt });
    return { url: '/local-upload/' + ticket, key, expiresAt };
  },
  async get(key) { return blobs.get(key)?.stream() ?? null; },
};
app.put('/local-upload/:ticket', express.raw({ type: '*/*', limit: '2mb' }), (req, res) => {
  const ticket = uploads.get(req.params.ticket);
  if (!ticket || ticket.until < Date.now() || ticket.mime !== req.headers['content-type']) return res.sendStatus(403);
  uploads.delete(req.params.ticket);
  blobs.set(ticket.key, new Blob([req.body]));
  return res.sendStatus(200);
});
app.get('/events', (req, res) => {
  res.type('text/event-stream').flushHeaders();
  clients.add(res);
  req.on('close', () => clients.delete(res));
});
const assets = new Map<string, ArrayBuffer>();
const petBlob = {
  async set(id: string, bytes: ArrayBuffer) { assets.set(id, bytes); },
  async get(id: string) { return assets.get(id) ?? null; },
  async delete(id: string) { assets.delete(id); },
};
type Handler = (context: EdgeRequestContext & { petBlob: typeof petBlob }) => Promise<Response>;
const routes: Record<string, Record<string, Handler>> = {};
for (const path of ['bootstrap', 'chat', 'chat/read', 'pet', 'expenses', 'expenses/[id]', 'pet/feed', 'pet/tasks', 'pet/update', 'pet/claim', 'pet/budget', 'pet/coins']) {
  routes['/' + path] = await import('../edge-functions/api/' + path + '.ts');
}
routes['/chat/media'] = await import('../cloud-functions/api/chat/media.ts');
routes['/config/public'] = await import('../edge-functions/api/config/public.ts');
if (adminPreview) {
  for (const route of ['admin/status','admin/login','admin/logout','admin/config','admin/config/reset',
    'admin/config/import','admin/users','admin/users/[id]']) {
    routes['/' + route] = await import('../edge-functions/api/' + route + '.ts');
  }
  routes['/admin/pet-assets'] = await import('../cloud-functions/api/admin/pet-assets.ts');
  routes['/pet/asset'] = await import('../cloud-functions/api/pet/asset.ts');
}
app.use('/api', express.json({ limit: '2mb' }), async (req, res) => {
  try {
    if (req.path === '/realtime/config') return res.json({ enabled: false });
    if (req.path === '/fx/aud-cny') return res.json({ rate: 4.7, updatedAt: Date.now(), source: '演示', isFallback: true });
    const route = req.path.startsWith('/admin/users/') ? '/admin/users/[id]' : req.path.startsWith('/expenses/') ? '/expenses/[id]' : req.path;
    const fn = routes[route]?.['onRequest' + req.method[0] + req.method.slice(1).toLowerCase()];
    if (!fn) return res.sendStatus(403);
    const id = adminPreview || req.socket.localPort === firstPort ? 'alpha' : 'beta';
    const request = new Request('http://' + req.headers.host + req.originalUrl, {
      method: req.method, headers: { ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}), ...(req.headers.range ? { range: req.headers.range } : {}), cookie: sessions[id], 'x-requested-with': 'fetch', 'x-ledger-user': id },
      body: req.method === 'GET' ? undefined : JSON.stringify(req.body ?? {}),
    });
    if (req.headers['x-ledger-window']) request.headers.set('x-ledger-window', String(req.headers['x-ledger-window']));
    if (req.headers['x-pet-operation']) request.headers.set('x-pet-operation', String(req.headers['x-pet-operation']));
    const result = await fn({ request, env, mediaStore, petBlob, params: { id: req.path.split('/').at(-1)! },
      waitUntil: job => { void job.catch(() => console.warn('本地后台请求失败')); } });
    for (const name of ['content-type', 'accept-ranges', 'content-range', 'x-ledger-user', 'x-ledger-partner']) {
      const value = result.headers.get(name);
      if (value) res.set(name, value);
    }
    if (adminPreview && req.path === '/admin/status' && result.ok) {
      return res.json({ ...await result.json(), storageMode: 'memory' });
    }
    res.status(result.status).send(Buffer.from(await result.arrayBuffer()));
  } catch {
    res.status(503).json({ error: '本地请求失败' });
  }
});
app.get(adminPreview ? ['/', '/index.html', '/admin'] : ['/','/index.html'], (_, res) => res.type('html').send(readFileSync('dist/index.html', 'utf8')
  .replace(/<script>\s*!function\(m,n,e,t,l,o,g,y\)[\s\S]*?<\/script>/, '')
  .replace('<title>', '<title>本地测试 · ')
  .replace('</body>', '<script>new EventSource("/events").onmessage=()=>window.dispatchEvent(new Event("online"))</script></body>')));
app.get('/sw.js', (_, res) => res.type('js').send('self.skipWaiting()'));
app.use(express.static('dist'));
for (const port of adminPreview ? [Number(process.env.PORT) || 3016] : [firstPort, firstPort + 1]) {
  app.listen(port, '127.0.0.1', () => console.log(adminPreview ? '本地后台 /admin（demo / localdemo）' : port === firstPort ? '阿青' : '小满', 'http://127.0.0.1:' + port));
}
