import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getStore } from '@edgeone/pages-blob';
import express, {
  type NextFunction,
  type Request as ExpressRequest,
  type Response as ExpressResponse,
} from 'express';
import {
  createSession,
  hashPassword,
  newSessionToken,
  normalizeUsername,
  revokeSession,
  validateCredentials,
  verifyPassword,
  verifySessionToken,
} from './server/auth.ts';
import {
  generateMonthlyConsumptionSummary,
  validateMonthlySummaryRequest,
} from './server/aiSummary.ts';
import { createLedgerDatabase, generateExpenseId } from './server/db.ts';
import {
  getUpstashConfig,
  validateAvatarDataUrl,
  validateChatMessagePayload,
  type EdgeRequestContext,
} from './edge-functions/_lib/upstashLedger.ts';
import { parseChatQuery } from './edge-functions/_lib/chatHistory.ts';
import { onRequestPost as edgeAuthRegister } from './edge-functions/api/auth/register.ts';
import { onRequestPost as edgeAuthLogin } from './edge-functions/api/auth/login.ts';
import { onRequestGet as edgeBootstrap } from './edge-functions/api/bootstrap.ts';
import { SESSION_TTL_SECONDS, RENEW_BELOW_SECONDS } from './edge-functions/_lib/sessionPolicy.ts';
import { onRequestGet as edgeAuthMe } from './edge-functions/api/auth/me.ts';
import { onRequestPost as edgeAuthLogout } from './edge-functions/api/auth/logout.ts';
import { publicProfile, validatePasswordChange, validateProfileChange } from './src/types/profile.ts';
import { isExpenseWrite } from './src/types/expenseWrite.ts';
import { onRequestPost as edgeAuthProfile } from './edge-functions/api/auth/profile.ts';
import { onRequestPost as edgeAuthPassword } from './edge-functions/api/auth/password.ts';
import { onRequestPost as edgeAuthAvatar } from './edge-functions/api/auth/avatar.ts';
import { onRequestPost as edgePairCreate } from './edge-functions/api/pair/create.ts';
import { onRequestPost as edgePairJoin } from './edge-functions/api/pair/join.ts';
import { onRequestPost as edgePairUnpair } from './edge-functions/api/pair/unpair.ts';
import {
  onRequestGet as edgeExpensesGet,
  onRequestPost as edgeExpensesPost,
} from './edge-functions/api/expenses.ts';
import { onRequestPost as edgeExpensesSync } from './edge-functions/api/expenses/sync.ts';
import {
  onRequestDelete as edgeExpensesDelete,
  onRequestPatch as edgeExpensesPatch,
} from './edge-functions/api/expenses/[id].ts';
import { onRequestGet as edgeFxAudCny } from './edge-functions/api/fx/aud-cny.ts';
import { onRequestPost as edgeAiSummary } from './edge-functions/api/ai/edge-summary.ts';
import { onRequestGet as edgeRealtimeConfig } from './edge-functions/api/realtime/config.ts';
import {
  onRequestGet as edgeChatGet,
  onRequestPost as edgeChatPost,
} from './edge-functions/api/chat.ts';
import { onRequestPost as chatMediaPost, onRequestGet as chatMediaGet } from './cloud-functions/api/chat/media.ts';
import { onRequestPost as chatPresencePost } from './edge-functions/api/chat/presence.ts';
import { onRequestPost as chatPushPost } from './cloud-functions/api/chat/push.ts';
import { onRequestPost as deliverChatPush } from './cloud-functions/api/internal/chat-push.ts';
import { onRequestPost as edgeChatReadPost } from './edge-functions/api/chat/read.ts';
import { onRequestGet as edgePetGet } from './edge-functions/api/pet.ts';
import { onRequestPost as edgePetAdopt } from './edge-functions/api/pet/adopt.ts';
import { onRequestPost as edgePetClaim } from './edge-functions/api/pet/claim.ts';
import { onRequestPost as edgePetFeed } from './edge-functions/api/pet/feed.ts';
import { onRequestPost as edgePetTasks } from './edge-functions/api/pet/tasks.ts';
import { onRequestPost as edgePetBudget } from './edge-functions/api/pet/budget.ts';
import { onRequestPost as edgePetUpdate } from './edge-functions/api/pet/update.ts';
import { onRequestGet as edgePetCoinsGet } from './edge-functions/api/pet/coins.ts';
import { onRequestPost as internalPetReply } from './cloud-functions/api/internal/pet-reply.ts';
import { onRequestGet as adminStatusGet } from './edge-functions/api/admin/status.ts';
import { onRequestPost as adminSetupPost } from './edge-functions/api/admin/setup.ts';
import { onRequestPost as adminLoginPost } from './edge-functions/api/admin/login.ts';
import { onRequestPost as adminLogoutPost } from './edge-functions/api/admin/logout.ts';
import { onRequestPost as adminPasswordPost } from './edge-functions/api/admin/password.ts';
import {
  onRequestGet as adminConfigGet,
  onRequestPut as adminConfigPut,
} from './edge-functions/api/admin/config.ts';
import { onRequestPost as adminConfigResetPost } from './edge-functions/api/admin/config/reset.ts';
import { onRequestPost as adminConfigImportPost } from './edge-functions/api/admin/config/import.ts';
import {
  onRequestGet as adminUsersGet,
  onRequestPost as adminUsersPost,
} from './edge-functions/api/admin/users.ts';
import {
  onRequestDelete as adminUserDelete,
  onRequestPatch as adminUserPatch,
} from './edge-functions/api/admin/users/[id].ts';
import { onRequestGet as publicConfigGet } from './edge-functions/api/config/public.ts';
import { onRequestPost as adminPetAssetsPost, onRequestGet as adminPetAssetsGet, onRequestDelete as adminPetAssetsDelete } from './cloud-functions/api/admin/pet-assets.ts';
import { onRequestGet as petAssetGet } from './cloud-functions/api/pet/asset.ts';
import {
  broadcastSupabaseEvents,
  getSupabaseRealtimeConfig,
  getTopicsForUserAndPartner,
  getUserRealtimeTopic,
  type RealtimeBroadcastEvent,
} from './edge-functions/_lib/supabaseRealtime.ts';

dotenv.config();

// Pages provides credentials automatically. The standalone Express server
// can target a separate test project with explicit, server-only credentials.
const localStore = (name: string) => process.env.EDGEONE_BLOB_PROJECT_ID && process.env.EDGEONE_BLOB_TOKEN
  ? getStore({ name, projectId: process.env.EDGEONE_BLOB_PROJECT_ID, token: process.env.EDGEONE_BLOB_TOKEN })
  : undefined;
const mediaStore = localStore('chat-media');
const petBlob = localStore('pet-catalog');

interface AuthenticatedRequest extends ExpressRequest {
  authUser?: {
    id: string;
    username: string;
    tokenHash: string;
  };
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SESSION_COOKIE_NAME = 'daxi_session';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = createLedgerDatabase();

function extractCookieValue(req: ExpressRequest, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const val = part.slice(idx + 1).trim();
      return val ? decodeURIComponent(val) : null;
    }
  }
  return null;
}

function buildLocalSessionCookie(
  req: ExpressRequest,
  token: string,
  clear = false,
): string {
  const rawProto = Array.isArray(req.headers['x-forwarded-proto'])
    ? req.headers['x-forwarded-proto'][0]
    : req.headers['x-forwarded-proto'];
  const forwardedProto = rawProto?.split(',')[0]?.trim().toLowerCase() ?? '';
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const isHttps =
    req.protocol === 'https' ||
    forwardedProto === 'https' ||
    originHeader.startsWith('https://');
  const maxAge = clear ? 0 : SESSION_TTL_SECONDS;
  const val = clear ? '' : encodeURIComponent(token);
  const parts = [
    `${SESSION_COOKIE_NAME}=${val}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function verifyExpressMutationOrigin(req: ExpressRequest): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'fetch') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (typeof origin === 'string' && typeof host === 'string') {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return Boolean(
    typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer '),
  );
}

async function runEdgeHandler(
  req: ExpressRequest,
  res: ExpressResponse,
  handler: (context: EdgeRequestContext) => Promise<globalThis.Response>,
  params?: Record<string, string>,
): Promise<void> {
  const rawProto = Array.isArray(req.headers['x-forwarded-proto'])
    ? req.headers['x-forwarded-proto'][0]
    : req.headers['x-forwarded-proto'];
  const proto = rawProto?.split(',')[0]?.trim() || req.protocol || 'http';
  const rawHost = Array.isArray(req.headers['x-forwarded-host'])
    ? req.headers['x-forwarded-host'][0]
    : req.headers['x-forwarded-host'];
  const host = rawHost?.split(',')[0]?.trim() || req.headers.host || 'localhost:3000';
  const fullUrl = `${proto}://${host}${req.originalUrl}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') {
      headers.set(k, v);
    } else if (Array.isArray(v)) {
      headers.set(k, v.join(', '));
    }
  }

  const method = req.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const webRequest = new globalThis.Request(fullUrl, {
    method,
    headers,
    body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
  });

  const webResponse = await handler({
    request: webRequest,
    mediaStore,
    petBlob,
    env: {
      PET_GEMINI_API_KEY: process.env.PET_GEMINI_API_KEY,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
      SESSION_SECRET: process.env.SESSION_SECRET,
      SUPABASE_URL: process.env.SUPABASE_URL,
      VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
      VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      ADMIN_USERNAME: process.env.ADMIN_USERNAME,
      ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    },
    params,
    waitUntil: (promise: Promise<unknown>) => {
      void promise.catch(() => {});
    },
  });

  res.status(webResponse.status);
  webResponse.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  res.send(Buffer.from(await webResponse.arrayBuffer()));
}

function parseExpensePayload(
  body: unknown,
):
  | { ok: true; date: string; title: string; amount: number; currency: 'CNY' | 'AUD' }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: '请求体格式无效' };
  }
  const obj = body as Record<string, unknown>;
  const date = typeof obj.date === 'string' ? obj.date.trim() : '';
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  const amountRaw = typeof obj.amount === 'number' ? obj.amount : Number(obj.amount);

  if (!DATE_PATTERN.test(date)) {
    return { ok: false, error: '日期格式无效' };
  }
  if (title.length < 1 || title.length > 60) {
    return { ok: false, error: '名称长度需在 1 到 60 字之间' };
  }
  if (!Number.isFinite(amountRaw) || amountRaw < 0 || amountRaw > 100_000_000) {
    return { ok: false, error: '金额无效' };
  }

  return {
    ok: true,
    date,
    title,
    amount: Math.round(amountRaw * 100) / 100,
    currency: obj.currency === 'AUD' ? 'AUD' : 'CNY',
  };
}

function parseParamId(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || value.length > 64) {
    return null;
  }
  return value;
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: ExpressResponse,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  let token = header && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    token = extractCookieValue(req, SESSION_COOKIE_NAME) ?? '';
  }
  if (!token) {
    res.status(401).json({ error: '请先登录' });
    return;
  }

  try {
    const verified = await verifySessionToken(db, token);
    const expected = req.headers['x-ledger-user'];
    if (!verified || (expected && expected !== verified.session.userId)) {
      res.status(401).json({ error: '登录状态已过期，请重新登录' });
      return;
    }
    if (req.path === '/api/bootstrap' && verified.expiresAt.getTime() - Date.now() <= RENEW_BELOW_SECONDS * 1000) {
      await db.extendSession(verified.tokenHash, new Date(Date.now() + SESSION_TTL_SECONDS * 1000));
      res.setHeader('Set-Cookie', buildLocalSessionCookie(req, token));
    }
    req.authUser = {
      id: verified.session.userId,
      username: verified.session.username,
      tokenHash: verified.tokenHash,
    };
    next();
  } catch (err) {
    console.error('[Auth] Session verification failed:', err);
    res.status(500).json({ error: '身份验证失败，请稍后重试' });
  }
}

function getExpressClientId(req: ExpressRequest): string | null {
  const raw = req.headers['x-client-id'];
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, 64) : null;
}

function notifyLocalRealtime(
  req: ExpressRequest,
  userId: string,
  event: RealtimeBroadcastEvent,
  reason: string,
  partnerIdOverride?: string | null,
  extraPayload?: Record<string, unknown>,
): void {
  if (!getSupabaseRealtimeConfig()) return;
  const clientId = getExpressClientId(req);
  void (async () => {
    let partnerId = partnerIdOverride;
    if (partnerId === undefined) {
      const partner = await db.getPartnerInfo(userId).catch(() => null);
      partnerId = partner?.id ?? null;
    }
    const topics = await getTopicsForUserAndPartner(userId, partnerId);
    await broadcastSupabaseEvents(undefined, {
      topics,
      event,
      actorId: userId,
      clientId,
      reason,
      extraPayload,
    });
  })().catch(() => {});
}

async function startServer() {
  await db.init();

  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '1536kb' }));

  // Health endpoint (non-sensitive mode indicator only)
  app.get('/api/health', (_req, res) => {
    const upstashConfigured = Boolean(getUpstashConfig());
    res.json({
      ok: true,
      dbMode: upstashConfigured ? 'upstash-redis' : db.mode,
    });
  });

  // Public runtime config and uploaded pet assets
  app.get('/api/config/public', (req, res) => {
    void runEdgeHandler(req, res, publicConfigGet);
  });
  app.get('/api/pet/asset', (req, res) => {
    void runEdgeHandler(req, res, petAssetGet);
  });

  // Admin Console APIs (always available in both Redis and local dev mode)
  app.get('/api/admin/status', (req, res) => {
    void runEdgeHandler(req, res, adminStatusGet);
  });
  app.post('/api/admin/setup', (req, res) => {
    void runEdgeHandler(req, res, adminSetupPost);
  });
  app.post('/api/admin/login', (req, res) => {
    void runEdgeHandler(req, res, adminLoginPost);
  });
  app.post('/api/admin/logout', (req, res) => {
    void runEdgeHandler(req, res, adminLogoutPost);
  });
  app.post('/api/admin/password', (req, res) => {
    void runEdgeHandler(req, res, adminPasswordPost);
  });
  app.get('/api/admin/config', (req, res) => {
    void runEdgeHandler(req, res, adminConfigGet);
  });
  app.put('/api/admin/config', (req, res) => {
    void runEdgeHandler(req, res, adminConfigPut);
  });
  app.post('/api/admin/config/reset', (req, res) => {
    void runEdgeHandler(req, res, adminConfigResetPost);
  });
  app.post('/api/admin/config/import', (req, res) => {
    void runEdgeHandler(req, res, adminConfigImportPost);
  });
  app.get('/api/admin/users', (req, res) => {
    void runEdgeHandler(req, res, adminUsersGet);
  });
  app.post('/api/admin/users', (req, res) => {
    void runEdgeHandler(req, res, adminUsersPost);
  });
  app.patch('/api/admin/users/:id', (req, res) => {
    void runEdgeHandler(req, res, adminUserPatch, { id: req.params.id });
  });
  app.delete('/api/admin/users/:id', (req, res) => {
    void runEdgeHandler(req, res, adminUserDelete, { id: req.params.id });
  });
  app.get('/api/admin/pet-assets', (req, res) => { void runEdgeHandler(req, res, adminPetAssetsGet); });
  app.delete('/api/admin/pet-assets', (req, res) => { void runEdgeHandler(req, res, adminPetAssetsDelete); });
  app.post('/api/admin/pet-assets', (req, res) => {
    void runEdgeHandler(req, res, adminPetAssetsPost);
  });

  // Real-time AUD -> CNY exchange rate proxy
  app.get('/api/fx/aud-cny', (req, res) => {
    void runEdgeHandler(req, res, () => edgeFxAudCny());
  });

  // Streaming edge-compatible AI monthly summary endpoint
  app.post('/api/ai/edge-summary', async (req, res) => {
    try {
      const protocol = req.headers['x-forwarded-proto']?.toString().split(',')[0] || req.protocol || 'http';
      const host = req.headers.host || 'localhost:3000';
      const webRequest = new globalThis.Request(`${protocol}://${host}${req.originalUrl}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req.body ?? {}),
      });
      const webResponse = await edgeAiSummary({
        request: webRequest,
        env: {
          ARK_API_KEY: process.env.ARK_API_KEY,
          GEMINI_API_KEY: process.env.GEMINI_API_KEY,
          ARK_BASE_URL: process.env.ARK_BASE_URL,
          ARK_MODEL: process.env.ARK_MODEL,
          MODEL: process.env.MODEL,
        },
      });
      res.status(webResponse.status);
      webResponse.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      if (!webResponse.body) {
        res.end(await webResponse.text());
        return;
      }
      res.flushHeaders?.();
      const reader = webResponse.body.getReader();
      const handleClose = () => {
        reader.cancel().catch(() => {});
      };
      res.on('close', handleClose);
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            res.write(Buffer.from(value));
          }
        }
      } finally {
        res.off('close', handleClose);
        reader.releaseLock();
        if (!res.writableEnded) {
          res.end();
        }
      }
    } catch (err) {
      console.error('[Express Edge AI Summary] Error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'AI 分析失败，请稍后重试' });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // AI monthly consumption analysis endpoint
  app.post('/api/ai/monthly-summary', async (req, res) => {
    const parsed = validateMonthlySummaryRequest(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    try {
      const summary = await generateMonthlyConsumptionSummary(parsed.data);
      res.json({ summary });
    } catch (err) {
      console.error('[AI Summary] Error:', err);
      const errObj = err as { status?: number; statusCode?: number; message?: string };
      const msg = errObj?.message || 'AI 分析失败，请稍后重试';
      const upstreamStatus = errObj?.statusCode || errObj?.status;

      if (
        upstreamStatus === 403 ||
        msg.includes('PERMISSION_DENIED') ||
        msg.includes('API_KEY_INVALID')
      ) {
        res.status(403).json({
          error: 'Gemini API 密钥无效或无权限，请在 Settings > Secrets 中检查 GEMINI_API_KEY。',
        });
        return;
      }
      if (upstreamStatus === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'AI 请求配额已达上限，请稍后再试。',
        });
        return;
      }
      if (upstreamStatus === 503 || msg.includes('UNAVAILABLE')) {
        res.status(503).json({
          error: 'AI 模型当前请求较多，请稍后点击重试。',
        });
        return;
      }

      res.status(upstreamStatus && upstreamStatus >= 400 && upstreamStatus < 600 ? upstreamStatus : 500).json({
        error: msg,
      });
    }
  });

  // Delegate auth/pair/expenses routes to EdgeOne Upstash implementation when configured
  app.use('/api', (req, res, next) => {
    if (!getUpstashConfig()) {
      next();
      return;
    }
    const p = req.path;
    const m = req.method.toUpperCase();
    if (p === '/bootstrap' && m === 'GET') {
      void runEdgeHandler(req, res, edgeBootstrap);
      return;
    }
    if (p === '/auth/register' && m === 'POST') {
      void runEdgeHandler(req, res, edgeAuthRegister);
      return;
    }
    if (p === '/auth/login' && m === 'POST') {
      void runEdgeHandler(req, res, edgeAuthLogin);
      return;
    }
    if (p === '/auth/me' && m === 'GET') {
      void runEdgeHandler(req, res, edgeAuthMe);
      return;
    }
    if (p === '/auth/logout' && m === 'POST') {
      void runEdgeHandler(req, res, edgeAuthLogout);
      return;
    }
    if (p === '/auth/profile' && m === 'POST') {
      void runEdgeHandler(req, res, edgeAuthProfile);
      return;
    }
    if (p === '/auth/password' && m === 'POST') {
      void runEdgeHandler(req, res, edgeAuthPassword);
      return;
    }
    if (p === '/auth/avatar' && m === 'POST') {
      void runEdgeHandler(req, res, edgeAuthAvatar);
      return;
    }
    if (p === '/pair/create' && m === 'POST') {
      void runEdgeHandler(req, res, edgePairCreate);
      return;
    }
    if (p === '/pair/join' && m === 'POST') {
      void runEdgeHandler(req, res, edgePairJoin);
      return;
    }
    if (p === '/pair/unpair' && m === 'POST') {
      void runEdgeHandler(req, res, edgePairUnpair);
      return;
    }
    if (p === '/expenses' && m === 'GET') {
      void runEdgeHandler(req, res, edgeExpensesGet);
      return;
    }
    if (p === '/expenses' && m === 'POST') {
      void runEdgeHandler(req, res, edgeExpensesPost);
      return;
    }
    if (p === '/expenses/sync' && m === 'POST') {
      void runEdgeHandler(req, res, edgeExpensesSync);
      return;
    }
    if (p === '/realtime/config' && m === 'GET') {
      void runEdgeHandler(req, res, edgeRealtimeConfig);
      return;
    }
    if (p === '/chat' && m === 'GET') {
      void runEdgeHandler(req, res, edgeChatGet);
      return;
    }
    if (p === '/chat' && m === 'POST') {
      void runEdgeHandler(req, res, edgeChatPost);
      return;
    }
    if (p === '/chat/media' && (m === 'GET' || m === 'POST')) {
      void runEdgeHandler(req, res, m === 'GET' ? chatMediaGet : chatMediaPost);
      return;
    }
    if (p === '/chat/presence' && m === 'POST') {
      void runEdgeHandler(req, res, chatPresencePost);
      return;
    }
    if (p === '/chat/push' && m === 'POST') {
      void runEdgeHandler(req, res, chatPushPost);
      return;
    }
    if (p === '/internal/chat-push' && m === 'POST') {
      void runEdgeHandler(req, res, deliverChatPush);
      return;
    }
    if (p === '/chat/read' && m === 'POST') {
      void runEdgeHandler(req, res, edgeChatReadPost);
      return;
    }
    if (p === '/pet' && m === 'GET') {
      void runEdgeHandler(req, res, edgePetGet);
      return;
    }
    if (p === '/pet/adopt' && m === 'POST') {
      void runEdgeHandler(req, res, edgePetAdopt);
      return;
    }
    if (p === '/pet/claim' && m === 'POST') {
      void runEdgeHandler(req, res, edgePetClaim);
      return;
    }
    if (p === '/pet/tasks' && m === 'POST') {
      void runEdgeHandler(req, res, edgePetTasks);
      return;
    }
    if (p === '/pet/feed' && m === 'POST') {
      void runEdgeHandler(req, res, edgePetFeed);
      return;
    }
    if (p === '/pet/budget' && m === 'POST') {
      void runEdgeHandler(req, res, edgePetBudget);
      return;
    }
    if (p === '/pet/update' && m === 'POST') {
      void runEdgeHandler(req, res, edgePetUpdate);
      return;
    }
    if (p === '/pet/coins' && m === 'GET') {
      void runEdgeHandler(req, res, edgePetCoinsGet);
      return;
    }
    if (p === '/internal/pet-reply' && m === 'POST') {
      void runEdgeHandler(req, res, internalPetReply);
      return;
    }
    if (p.startsWith('/expenses/')) {
      const id = decodeURIComponent(p.slice('/expenses/'.length));
      if (m === 'PATCH') {
        void runEdgeHandler(req, res, edgeExpensesPatch, { id });
        return;
      }
      if (m === 'DELETE') {
        void runEdgeHandler(req, res, edgeExpensesDelete, { id });
        return;
      }
    }
    next();
  });

  // Realtime config endpoint (local fallback mode)
  app.get('/api/realtime/config', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const rt = getSupabaseRealtimeConfig();
      if (!rt) {
        res.json({ enabled: false });
        return;
      }
      const partner = await db.getPartnerInfo(req.authUser!.id);
      const topics = await getTopicsForUserAndPartner(req.authUser!.id, partner?.id);
      res.json({
        enabled: true,
        url: rt.url,
        anonKey: rt.anonKey,
        topics,
        userId: req.authUser!.id,
        partnerId: partner?.id ?? null,
      });
    } catch (err) {
      console.error('[Realtime Config] Error:', err);
      res.json({ enabled: false });
    }
  });

  // Register new account (local fallback mode)
  app.post('/api/auth/register', async (req, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const check = validateCredentials(body?.username, body?.password);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }

      const normalized = normalizeUsername(check.username);
      const userId = crypto.randomUUID();
      const passwordHash = await hashPassword(check.password);

      const created = await db.createUser({
        id: userId,
        username: check.username,
        normalizedUsername: normalized,
        passwordHash,
      });
      if (!created) {
        res.status(409).json({ error: '该账号已存在，请直接登录' });
        return;
      }

      const token = await createSession(db, { id: userId, username: check.username });
      if (!token) return res.status(401).json({ error: '请重新登录' });
      res.setHeader('Set-Cookie', buildLocalSessionCookie(req, token));
      res.status(201).json({
        user: { id: userId, username: check.username, avatar: null },
        partner: null,
      });
    } catch (err) {
      console.error('[Register] Error:', err);
      res.status(500).json({ error: '注册失败，请检查数据库连接或稍后重试' });
    }
  });

  // Login with username and password (local fallback mode)
  app.post('/api/auth/login', async (req, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const check = validateCredentials(body?.username, body?.password);
      if (!check.ok) {
        res.status(400).json({ error: '账号或密码错误' });
        return;
      }

      const normalized = normalizeUsername(check.username);
      const user = await db.findUserByNormalizedUsername(normalized);
      if (!user) {
        res.status(401).json({ error: '账号或密码错误' });
        return;
      }

      const verifiedHash = user.passwordHash;
      if (!await verifyPassword(check.password, verifiedHash)) {
        res.status(401).json({ error: '账号或密码错误' });
        return;
      }

      const [token, partner] = await Promise.all([
        createSession(db, { id: user.id, username: user.nickname || user.username }, verifiedHash),
        db.getPartnerInfo(user.id),
      ]);
      if (!token) return res.status(401).json({ error: '账号或密码错误' });
      res.setHeader('Set-Cookie', buildLocalSessionCookie(req, token));
      res.json({
        user: publicProfile(user),
        partner,
      });
    } catch (err) {
      console.error('[Login] Error:', err);
      res.status(500).json({ error: '登录失败，请稍后重试' });
    }
  });

  app.get('/api/bootstrap', requireAuth, async (req: AuthenticatedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { id, username } = req.authUser!;
    try {
      const [record, ledger] = await Promise.all([
        db.findUserById(id),
        db.listExpensesWithPartner({ id, username }),
      ]);
      if (!record) return res.status(401).json({ error: '请先登录' });
      res.json({ user: publicProfile(record), ...ledger });
    } catch {
      res.status(503).json({ error: '暂时无法同步账本' });
    }
  });

  // Current user check
  app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const [userRecord, partner] = await Promise.all([
        db.findUserById(req.authUser!.id),
        db.getPartnerInfo(req.authUser!.id),
      ]);
      if (!userRecord) return res.status(401).json({ error: '请先登录' });
      res.json({ user: publicProfile(userRecord), partner });
    } catch (err) {
      console.error('[Me] Error:', err);
      res.status(500).json({ error: '获取账号信息失败' });
    }
  });

  app.post('/api/auth/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) return res.status(403).json({ error: '非法请求来源' });
    if (!db.updateUserProfile) return res.status(503).json({ error: '当前数据库模式暂不支持修改资料' });
    const change = validateProfileChange(req.body);
    if ('error' in change) return res.status(400).json(change);
    const user = await db.findUserById(req.authUser!.id);
    if (!user) return res.status(401).json({ error: '请先登录' });
    if ('username' in change && !await verifyPassword(change.password, user.passwordHash)) {
      return res.status(403).json({ error: '当前密码不正确' });
    }
    const updated = await db.updateUserProfile(user.id, change);
    if (!updated) return res.status(409).json({ error: '这个用户名已被使用' });
    notifyLocalRealtime(req, user.id, 'profile:changed', 'profile:update', updated.partnerId ?? null);
    res.json({ user: publicProfile(updated) });
  });

  app.post('/api/auth/password', requireAuth, async (req: AuthenticatedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!verifyExpressMutationOrigin(req)) return res.status(403).json({ error: '非法请求来源' });
    const change = validatePasswordChange(req.body);
    if ('error' in change) return res.status(400).json(change);
    try {
      const { id, tokenHash } = req.authUser!;
      const user = await db.findUserById(id);
      if (!user) return res.status(401).json({ error: '请重新登录' });
      const previousHash = user.passwordHash;
      if (!await verifyPassword(change.currentPassword, previousHash)) {
        return res.status(403).json({ error: '当前密码不正确' });
      }
      const nextHash = await hashPassword(change.newPassword);
      const fresh = newSessionToken();
      const saved = await db.changePassword({ id, tokenHash, previousHash, nextHash,
        newTokenHash: fresh.tokenHash, expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000) });
      if (!saved) return res.status(409).json({ error: '账号信息已变更，请重新登录' });
      res.setHeader('Set-Cookie', buildLocalSessionCookie(req, fresh.token));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: '修改密码失败，请稍后重试' });
    }
  });

  // Update or clear user avatar (local fallback mode)
  app.post('/api/auth/avatar', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const checked = validateAvatarDataUrl(body?.avatar);
      if (!checked.ok) {
        res.status(400).json({ error: checked.error });
        return;
      }

      const updated = await db.updateUserAvatar(req.authUser!.id, checked.avatar);
      if (!updated) {
        res.status(404).json({ error: '账号不存在' });
        return;
      }

      notifyLocalRealtime(
        req,
        req.authUser!.id,
        'profile:changed',
        'avatar:update',
        updated.partnerId ?? null,
      );

      res.json({
        user: publicProfile(updated),
      });
    } catch (err) {
      console.error('[Avatar] Error:', err);
      res.status(500).json({ error: '保存头像失败，请稍后重试' });
    }
  });

  // Logout (revoke token & clear cookie)
  app.post('/api/auth/logout', async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const header = req.headers.authorization;
      let token = header && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
      if (!token) {
        token = extractCookieValue(req, SESSION_COOKIE_NAME) ?? '';
      }
      if (token) {
        const verified = await verifySessionToken(db, token);
        if (verified) {
          await revokeSession(db, verified.tokenHash);
        }
      }
      res.setHeader('Set-Cookie', buildLocalSessionCookie(req, '', true));
      res.json({ ok: true });
    } catch (err) {
      console.error('[Logout] Error:', err);
      res.status(500).json({ error: '退出登录失败' });
    }
  });

  // Two-person pairing routes
  app.post('/api/pair/create', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const result = await db.createPairCode({
        id: req.authUser!.id,
        username: req.authUser!.username,
      });
      res.json(result);
    } catch (err) {
      console.error('[Pair Create] Error:', err);
      const msg = err instanceof Error ? err.message : '生成配对码失败';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/pair/join', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const code = typeof body?.code === 'string' ? body.code : '';
      const result = await db.joinPairCode(req.authUser!.id, code);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      notifyLocalRealtime(
        req,
        req.authUser!.id,
        'pair:changed',
        'pair:join',
        result.partner.id,
      );
      res.json({ partner: result.partner });
    } catch (err) {
      console.error('[Pair Join] Error:', err);
      res.status(500).json({ error: '配对失败，请稍后重试' });
    }
  });

  app.post('/api/pair/unpair', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const prevPartner = await db.getPartnerInfo(req.authUser!.id);
      await db.unpairUser(req.authUser!.id);
      notifyLocalRealtime(
        req,
        req.authUser!.id,
        'pair:changed',
        'pair:unpair',
        prevPartner?.id ?? null,
      );
      res.json({ ok: true, partner: null });
    } catch (err) {
      console.error('[Pair Unpair] Error:', err);
      res.status(500).json({ error: '解除绑定失败' });
    }
  });

  // Two-person chat routes (local fallback mode)
  app.get('/api/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const query = new URL(req.originalUrl, 'http://localhost').searchParams;
      const params = parseChatQuery(query);
      if (!params) {
        res.status(400).json({ error: '聊天记录参数无效' });
        return;
      }
      const { messages, partner, lastReadAt, page } = await db.listChatMessages({
        id: req.authUser!.id,
        username: req.authUser!.username,
      }, query.has('partnerId') ? params : undefined);
      if (!partner) {
        res.status(400).json({ error: '请先绑定双人共享账号' });
        return;
      }
      res.json({ messages, partner, lastReadAt: lastReadAt ?? 0, page });
    } catch (err) {
      console.error('[Chat GET] Error:', err);
      res.status(500).json({ error: '读取聊天记录失败' });
    }
  });

  app.post('/api/chat/read', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const partner = await db.getPartnerInfo(req.authUser!.id);
      if (!partner) {
        res.status(400).json({ error: '请先绑定双人共享账号' });
        return;
      }
      const body = req.body as Record<string, unknown> | undefined;
      const requestedReadAt =
        typeof body?.readAt === 'number' && Number.isFinite(body.readAt)
          ? body.readAt
          : undefined;
      const lastReadAt = await db.markChatRead(
        req.authUser!.id,
        partner.id,
        requestedReadAt,
      );
      if (getSupabaseRealtimeConfig()) {
        const clientId = getExpressClientId(req);
        const actorId = req.authUser!.id;
        void (async () => {
          const userTopic = await getUserRealtimeTopic(actorId);
          await broadcastSupabaseEvents(undefined, {
            topics: [userTopic],
            event: 'chat:read',
            actorId,
            clientId,
            reason: 'chat:read',
            extraPayload: {
              partnerId: partner.id,
              lastReadAt,
            },
          });
        })().catch(() => {});
      }
      res.json({ lastReadAt });
    } catch (err) {
      console.error('[Chat Read POST] Error:', err);
      res.status(500).json({ error: '同步已读状态失败' });
    }
  });

  app.post('/api/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const partner = await db.getPartnerInfo(req.authUser!.id);
      if (!partner) {
        res.status(400).json({ error: '请先绑定双人共享账号' });
        return;
      }
      const parsed = validateChatMessagePayload(
        req.body,
        new Set([req.authUser!.id, partner.id]),
      );
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }
      const message = await db.createChatMessage({
        id: `msg-${crypto.randomUUID()}`,
        senderId: req.authUser!.id,
        partnerId: partner.id,
        quoteId: req.body.quoteId,
        text: parsed.text,
        share: parsed.share,
      });
      notifyLocalRealtime(
        req,
        req.authUser!.id,
        'chat:message',
        'chat:send',
        partner.id,
        {
          message: {
            id: message.id,
            senderId: message.senderId,
            senderName: message.senderName,
            text: message.text,
            quote: message.quote,
            share: message.share ?? null,
            createdAt: message.createdAt,
          },
        },
      );
      if (getSupabaseRealtimeConfig()) {
        const clientId = getExpressClientId(req);
        const actorId = req.authUser!.id;
        const msgTs = Date.parse(message.createdAt);
        void (async () => {
          const senderTopic = await getUserRealtimeTopic(actorId);
          await broadcastSupabaseEvents(undefined, {
            topics: [senderTopic],
            event: 'chat:read',
            actorId,
            clientId,
            reason: 'chat:send',
            extraPayload: {
              partnerId: partner.id,
              lastReadAt: Number.isFinite(msgTs) ? msgTs : Date.now(),
            },
          });
        })().catch(() => {});
      }
      res.status(201).json({ message });
    } catch (err) {
      if (err instanceof Error && err.message === '找不到引用的消息') {
        res.status(400).json({ error: err.message });
        return;
      }
      console.error('[Chat POST] Error:', err);
      res.status(500).json({ error: '发送消息失败' });
    }
  });

  // Two-person Siamese pet routes (local fallback mode)
  app.get('/api/pet', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { pet, partner } = await db.getPetState({
        id: req.authUser!.id,
        username: req.authUser!.username,
      });
      if (!partner) {
        res.status(400).json({ error: '请先绑定双人共享账号' });
        return;
      }
      res.json({ pet, partner });
    } catch (err) {
      console.error('[Pet GET] Error:', err);
      res.status(500).json({ error: '读取宠物档案失败' });
    }
  });

  app.post('/api/pet/adopt', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const result = await db.adoptPet(
        { id: req.authUser!.id, username: req.authUser!.username },
        body?.name,
        body?.partnerDailyBudget,
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      notifyLocalRealtime(
        req,
        req.authUser!.id,
        'pet:changed',
        'pet:adopt',
        result.partner.id,
      );
      res.status(201).json({ pet: result.pet, partner: result.partner });
    } catch (err) {
      console.error('[Pet Adopt] Error:', err);
      res.status(500).json({ error: '领养失败，请稍后重试' });
    }
  });

  app.post('/api/pet/claim', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const yesterdayKey = typeof body?.yesterdayKey === 'string' ? body.yesterdayKey.trim() : '';
      const todayKey = typeof body?.todayKey === 'string' ? body.todayKey.trim() : undefined;
      const audToCnyRate =
        typeof body?.audToCnyRate === 'number'
          ? body.audToCnyRate
          : body?.audToCnyRate !== undefined
            ? Number(body.audToCnyRate)
            : undefined;
      const result = await db.claimYesterdayPetCoins(
        { id: req.authUser!.id, username: req.authUser!.username },
        { yesterdayKey, todayKey, audToCnyRate },
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      notifyLocalRealtime(
        req,
        req.authUser!.id,
        'pet:changed',
        'pet:claim',
        result.partner.id,
      );
      res.json({
        pet: result.pet,
        partner: result.partner,
        earnedCoins: result.earnedCoins,
        budgetCny: result.budgetCny,
        spentCny: result.spentCny,
        yesterdayKey: result.yesterdayKey,
      });
    } catch (err) {
      console.error('[Pet Claim] Error:', err);
      res.status(500).json({ error: '领取昨日金币失败' });
    }
  });

  app.post('/api/pet/tasks', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const result = await db.petTasks(req.authUser!, req.body ?? {});
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      notifyLocalRealtime(req, req.authUser!.id, 'pet:changed', 'pet:tasks', result.partner.id);
      res.json({ pet: result.pet, partner: result.partner, earnedCoins: result.earnedCoins });
    } catch (err) {
      console.error('[Pet Tasks] Error:', err);
      res.status(500).json({ error: '任务处理失败，请稍后重试' });
    }
  });

  app.post('/api/pet/feed', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const result = await db.feedPet(
        {
          id: req.authUser!.id,
          username: req.authUser!.username,
        },
        { mode: req.body?.mode, foodId: req.body?.foodId, expectedCost: req.body?.expectedCost,
          todayKey: req.body?.todayKey, timezoneOffset: req.body?.timezoneOffset },
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      notifyLocalRealtime(
        req,
        req.authUser!.id,
        'pet:changed',
        'pet:feed',
        result.partner.id,
      );
      res.json({
        pet: result.pet,
        partner: result.partner,
        feedCount: result.feedCount,
        spentCoins: result.spentCoins,
        gainedExp: result.gainedExp,
        leveledUp: result.leveledUp,
      });
    } catch (err) {
      console.error('[Pet Feed] Error:', err);
      res.status(500).json({ error: '投喂失败，请稍后重试' });
    }
  });

  app.post('/api/pet/budget', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const result = await db.setPartnerPetBudget(
        { id: req.authUser!.id, username: req.authUser!.username },
        { targetUserId: body?.targetUserId, dailyBudget: body?.dailyBudget },
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      notifyLocalRealtime(
        req,
        req.authUser!.id,
        'pet:changed',
        'pet:budget',
        result.partner.id,
      );
      res.json({ pet: result.pet, partner: result.partner });
    } catch (err) {
      console.error('[Pet Budget] Error:', err);
      res.status(500).json({ error: '设置预算失败，请稍后重试' });
    }
  });

  app.post('/api/pet/update', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const result = await db.updatePet(
        { id: req.authUser!.id, username: req.authUser!.username },
        { name: body?.name, itemId: body?.itemId, equip: body?.equip, expectedPrice: body?.expectedPrice },
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      notifyLocalRealtime(
        req,
        req.authUser!.id,
        'pet:changed',
        'pet:update',
        result.partner.id,
      );
      res.json({ pet: result.pet, partner: result.partner });
    } catch (err) {
      console.error('[Pet Update] Error:', err);
      res.status(500).json({ error: '更新宠物失败，请稍后重试' });
    }
  });

  app.get('/api/pet/coins', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const rawLimit = Number(req.query.limit || '200');
      const rawOffset = Number(req.query.offset || '0');
      const limit = Number.isFinite(rawLimit) ? rawLimit : 200;
      const offset = Number.isFinite(rawOffset) ? rawOffset : 0;
      const { entries, total, hasMore, partner } = await db.listPetCoinLedger(
        {
          id: req.authUser!.id,
          username: req.authUser!.username,
        },
        { limit, offset },
      );
      if (!partner) {
        res.status(400).json({ error: '请先绑定双人共享账号' });
        return;
      }
      res.json({ entries, total, hasMore, partner });
    } catch (err) {
      console.error('[Pet Coins GET] Error:', err);
      res.status(500).json({ error: '读取金币流水失败' });
    }
  });

  // Get all expenses for signed-in user (+ paired partner)
  app.get('/api/expenses', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await db.listExpensesWithPartner({
        id: req.authUser!.id,
        username: req.authUser!.username,
      });
      res.json(result);
    } catch (err) {
      console.error('[Expenses GET] Error:', err);
      res.status(500).json({ error: '读取账单失败' });
    }
  });

  // Batch sync localStorage expenses into cloud
  app.post('/api/expenses/sync', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const rawItems = body?.expenses;
      if (!Array.isArray(rawItems)) {
        res.status(400).json({ error: '同步账单格式无效' });
        return;
      }
      if (rawItems.length > 1000) {
        res.status(400).json({ error: '单次最多同步 1000 条本地账单' });
        return;
      }

      const validItems: Array<{
        id?: string;
        date: string;
        title: string;
        amount: number;
        currency?: 'CNY' | 'AUD';
      }> = [];
      for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') continue;
        const obj = raw as Record<string, unknown>;
        const parsed = parseExpensePayload(obj);
        if (!parsed.ok) continue;
        validItems.push({
          id: typeof obj.id === 'string' ? obj.id.trim() : undefined,
          date: parsed.date,
          title: parsed.title,
          amount: parsed.amount,
          currency: parsed.currency,
        });
      }

      const syncedCount = await db.syncExpenses(req.authUser!.id, validItems);
      const { expenses, partner } = await db.listExpensesWithPartner({
        id: req.authUser!.id,
        username: req.authUser!.username,
      });
      if (syncedCount > 0) {
        notifyLocalRealtime(
          req,
          req.authUser!.id,
          'ledger:changed',
          'expense:sync',
          partner?.id ?? null,
        );
      }
      res.json({ syncedCount, expenses, partner });
    } catch (err) {
      console.error('[Expenses Sync] Error:', err);
      res.status(500).json({ error: '同步本地账单失败' });
    }
  });

  // Create expense row
  app.post('/api/expenses', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!verifyExpressMutationOrigin(req)) {
      res.status(403).json({ error: '非法请求来源' });
      return;
    }
    try {
      // Standalone development databases do not run the EdgeOne Redis script.
      if (req.body?.write !== undefined) {
        const op = req.body.write;
        if (!isExpenseWrite(op)) return void res.status(400).json({ error: '账单内容无效' });
        const userId = req.authUser!.id;
        const rows = await db.listExpensesByUser(userId);
        const prior = rows.find(row => row.id === op.id);
        const replace = op.kind === 'create' ? rows.filter(row => op.replaceIds.includes(row.id)) : [];
        if ((prior && prior.date !== op.date) || (op.kind === 'update' && !prior) ||
            replace.some(row => row.date !== op.date || (op.kind === 'create' &&
              !(op.item.title === '无消费' && op.item.amount === 0) &&
              !(row.title === '无消费' && row.amount === 0)))) {
          return void res.status(409).json({ error: '原记录已变更或删除' });
        }
        let expense = null;
        if (op.kind === 'delete') {
          if (prior) await db.deleteExpense(op.id, userId);
        } else {
          const { title, amount, currency } = op.item;
          const entry = { id: op.id, userId, date: op.date, title: title.trim(), amount: Math.round(amount * 100) / 100, currency };
          expense = op.kind === 'create' ? prior ?? await db.createExpense(entry) : await db.updateExpense(entry);
          for (const row of replace) await db.deleteExpense(row.id, userId);
        }
        notifyLocalRealtime(req, userId, 'ledger:changed', 'expense:' + op.kind);
        return void res.json({ operationId: op.operationId, expense: expense && { ...expense, userId, isMine: true } });
      }
      const parsed = parseExpensePayload(req.body);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }

      const created = await db.createExpense({
        id: generateExpenseId(),
        userId: req.authUser!.id,
        date: parsed.date,
        title: parsed.title,
        amount: parsed.amount,
        currency: parsed.currency,
      });
      notifyLocalRealtime(req, req.authUser!.id, 'ledger:changed', 'expense:create');
      res.status(201).json({ expense: created });
    } catch (err) {
      console.error('[Expenses POST] Error:', err);
      res.status(500).json({ error: '保存记录失败' });
    }
  });

  // Update expense row
  app.patch(
    '/api/expenses/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      if (!verifyExpressMutationOrigin(req)) {
        res.status(403).json({ error: '非法请求来源' });
        return;
      }
      try {
        const expenseId = parseParamId(req.params.id);
        if (!expenseId) {
          res.status(400).json({ error: '无效的记录 ID' });
          return;
        }

        const body = req.body as Record<string, unknown> | undefined;
        if (!body || typeof body !== 'object') {
          res.status(400).json({ error: '请求体格式无效' });
          return;
        }

        let nextTitle: string | undefined;
        if (body.title !== undefined) {
          if (typeof body.title !== 'string') {
            res.status(400).json({ error: '名称格式无效' });
            return;
          }
          nextTitle = body.title.trim();
          if (nextTitle.length > 60) {
            res.status(400).json({ error: '名称过长' });
            return;
          }
        }

        let nextDate: string | undefined;
        if (body.date !== undefined) {
          if (typeof body.date !== 'string') {
            res.status(400).json({ error: '日期格式无效' });
            return;
          }
          nextDate = body.date.trim();
          if (!DATE_PATTERN.test(nextDate)) {
            res.status(400).json({ error: '日期格式无效' });
            return;
          }
        }

        let nextAmount: number | undefined;
        if (body.amount !== undefined) {
          const amountRaw =
            typeof body.amount === 'number' ? body.amount : Number(body.amount);
          if (
            !Number.isFinite(amountRaw) ||
            amountRaw < 0 ||
            amountRaw > 100_000_000
          ) {
            res.status(400).json({ error: '金额无效' });
            return;
          }
          nextAmount = Math.round(amountRaw * 100) / 100;
        }

        let nextCurrency: 'CNY' | 'AUD' | undefined;
        if (body.currency !== undefined) {
          if (body.currency !== 'CNY' && body.currency !== 'AUD') {
            res.status(400).json({ error: '币种格式无效' });
            return;
          }
          nextCurrency = body.currency;
        }

        const updated = await db.updateExpense({
          id: expenseId,
          userId: req.authUser!.id,
          date: nextDate,
          title: nextTitle,
          amount: nextAmount,
          currency: nextCurrency,
        });
        if (!updated) {
          res.status(404).json({ error: '记录不存在或无权操作' });
          return;
        }

        notifyLocalRealtime(req, req.authUser!.id, 'ledger:changed', 'expense:update');
        res.json({ expense: updated });
      } catch (err) {
        console.error('[Expenses PATCH] Error:', err);
        res.status(500).json({ error: '更新记录失败' });
      }
    },
  );

  // Delete expense row
  app.delete(
    '/api/expenses/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      if (!verifyExpressMutationOrigin(req)) {
        res.status(403).json({ error: '非法请求来源' });
        return;
      }
      try {
        const expenseId = parseParamId(req.params.id);
        if (!expenseId) {
          res.status(400).json({ error: '无效的记录 ID' });
          return;
        }

        const deleted = await db.deleteExpense(expenseId, req.authUser!.id);
        if (!deleted) {
          res.status(404).json({ error: '记录不存在或无权操作' });
          return;
        }

        notifyLocalRealtime(req, req.authUser!.id, 'ledger:changed', 'expense:delete');
        res.json({ deleted });
      } catch (err) {
        console.error('[Expenses DELETE] Error:', err);
        res.status(500).json({ error: '删除记录失败' });
      }
    },
  );

  // Vite middleware in dev; static dist serving in production
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get(/^(?!\/api\/)/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        ws: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    if (process.env.DISABLE_HMR === 'true') {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed) {
            next();
            return;
          }
          const code = transformed.code.replace(
            /transport\.connect\(createHMRHandler\(handleMessage\)\);?/,
            '/* HMR disabled via DISABLE_HMR */',
          );
          res.type('application/javascript; charset=utf-8').send(code);
        } catch (err) {
          next(err);
        }
      });
    }
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.type('application/javascript; charset=utf-8').send(
        `export default function registerDevSW() {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      for (const reg of regs) {
        const scriptUrl = reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
        if (scriptUrl.includes('dev-sw.js')) {
          reg.unregister().catch(() => {});
        }
      }
    }).catch(() => {});
  }
}
`,
      );
    });
    app.get('/dev-sw.js', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.type('application/javascript; charset=utf-8').send(
        `self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    await self.registration.unregister();
  })());
});
`,
      );
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port} (DB: ${db.mode})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
