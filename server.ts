import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  createSession,
  hashPassword,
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

dotenv.config();

interface AuthenticatedRequest extends Request {
  authUser?: {
    id: string;
    username: string;
    tokenHash: string;
  };
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = createLedgerDatabase();

function parseExpensePayload(
  body: unknown,
): { ok: true; date: string; title: string; amount: number } | { ok: false; error: string } {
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
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: '请先登录' });
    return;
  }
  const token = header.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: '请先登录' });
    return;
  }

  try {
    const verified = await verifySessionToken(db, token);
    if (!verified) {
      res.status(401).json({ error: '登录状态已过期，请重新登录' });
      return;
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

async function startServer() {
  await db.init();

  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '128kb' }));

  // Health endpoint (non-sensitive mode indicator only)
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, dbMode: db.mode });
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

  // Register new account
  app.post('/api/auth/register', async (req, res) => {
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

      res.status(201).json({
        token,
        user: { id: userId, username: check.username },
      });
    } catch (err) {
      console.error('[Register] Error:', err);
      res.status(500).json({ error: '注册失败，请检查数据库连接或稍后重试' });
    }
  });

  // Login with username and password
  app.post('/api/auth/login', async (req, res) => {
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

      const valid = await verifyPassword(check.password, user.passwordHash);
      if (!valid) {
        res.status(401).json({ error: '账号或密码错误' });
        return;
      }

      const token = await createSession(db, { id: user.id, username: user.username });
      res.json({
        token,
        user: { id: user.id, username: user.username },
      });
    } catch (err) {
      console.error('[Login] Error:', err);
      res.status(500).json({ error: '登录失败，请稍后重试' });
    }
  });

  // Current user check
  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      user: {
        id: req.authUser!.id,
        username: req.authUser!.username,
      },
    });
  });

  // Logout (revoke token in database)
  app.post('/api/auth/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await revokeSession(db, req.authUser!.tokenHash);
      res.json({ ok: true });
    } catch (err) {
      console.error('[Logout] Error:', err);
      res.status(500).json({ error: '退出登录失败' });
    }
  });

  // Get all expenses for signed-in user
  app.get('/api/expenses', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const expenses = await db.listExpensesByUser(req.authUser!.id);
      res.json({ expenses });
    } catch (err) {
      console.error('[Expenses GET] Error:', err);
      res.status(500).json({ error: '读取账单失败' });
    }
  });

  // Create expense row
  app.post('/api/expenses', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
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
      });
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

        const updated = await db.updateExpense({
          id: expenseId,
          userId: req.authUser!.id,
          date: nextDate,
          title: nextTitle,
          amount: nextAmount,
        });
        if (!updated) {
          res.status(404).json({ error: '记录不存在' });
          return;
        }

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
      try {
        const expenseId = parseParamId(req.params.id);
        if (!expenseId) {
          res.status(400).json({ error: '无效的记录 ID' });
          return;
        }

        const deleted = await db.deleteExpense(expenseId, req.authUser!.id);
        if (!deleted) {
          res.status(404).json({ error: '记录不存在' });
          return;
        }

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
