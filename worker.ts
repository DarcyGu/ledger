import {
  generateMonthlyConsumptionSummary,
  validateMonthlySummaryRequest,
} from './server/aiSummary.ts';

interface WorkerEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  GEMINI_API_KEY?: string;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return Response.json({ ok: true, runtime: 'cloudflare-worker' });
    }

    if (url.pathname === '/api/ai/monthly-summary' && request.method === 'POST') {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: '请求体 JSON 格式无效' }, { status: 400 });
      }

      const parsed = validateMonthlySummaryRequest(body);
      if (!parsed.ok) {
        return Response.json({ error: parsed.error }, { status: 400 });
      }

      try {
        const summary = await generateMonthlyConsumptionSummary(
          parsed.data,
          env.GEMINI_API_KEY,
        );
        return Response.json({ summary });
      } catch (err) {
        console.error('[Worker AI Summary] Error:', err);
        const errObj = err as { status?: number; statusCode?: number; message?: string };
        const msg = errObj?.message || 'AI 分析失败，请稍后重试';
        const upstreamStatus = errObj?.statusCode || errObj?.status;

        if (
          upstreamStatus === 403 ||
          msg.includes('PERMISSION_DENIED') ||
          msg.includes('API_KEY_INVALID')
        ) {
          return Response.json(
            { error: 'Gemini API 密钥无效或无权限，请检查 Cloudflare 变量 GEMINI_API_KEY。' },
            { status: 403 },
          );
        }
        if (upstreamStatus === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
          return Response.json({ error: 'AI 请求配额已达上限，请稍后再试。' }, { status: 429 });
        }
        if (upstreamStatus === 503 || msg.includes('UNAVAILABLE')) {
          return Response.json(
            { error: 'AI 模型当前请求较多，请稍后点击重试。' },
            { status: 503 },
          );
        }

        const status =
          upstreamStatus && upstreamStatus >= 400 && upstreamStatus < 600
            ? upstreamStatus
            : 500;
        return Response.json({ error: msg }, { status });
      }
    }

    return env.ASSETS.fetch(request);
  },
};
