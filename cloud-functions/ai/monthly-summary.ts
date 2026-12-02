import {
  generateMonthlyConsumptionSummary,
  validateMonthlySummaryRequest,
} from '../../server/aiSummary.ts';

interface EdgeOneEnv {
  ARK_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ARK_BASE_URL?: string;
  ARK_MODEL?: string;
  MODEL?: string;
}

interface EdgeOneContext {
  request: Request;
  env?: EdgeOneEnv;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

export async function onRequestPost(context: EdgeOneContext): Promise<Response> {
  let body: unknown;
  try {
    body = await context.request.json();
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }

  const parsed = validateMonthlySummaryRequest(body);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400);
  }

  const env = context.env ?? {};
  try {
    const summary = await generateMonthlyConsumptionSummary(parsed.data, {
      apiKey: env.ARK_API_KEY || env.GEMINI_API_KEY,
      baseURL: env.ARK_BASE_URL,
      model: env.ARK_MODEL || env.MODEL,
    });
    return jsonResponse({ summary }, 200);
  } catch (err) {
    console.error('[EdgeOne AI Summary] Error:', err);
    const errObj = err as { status?: number; statusCode?: number; message?: string };
    const msg = errObj?.message || 'AI 分析失败，请稍后重试';
    const upstreamStatus = errObj?.statusCode || errObj?.status;

    if (
      upstreamStatus === 401 ||
      upstreamStatus === 403 ||
      msg.includes('UNAUTHORIZED')
    ) {
      return jsonResponse(
        { error: '火山方舟 API Key 无效或无权限，请在环境变量中检查 ARK_API_KEY。' },
        upstreamStatus === 401 ? 401 : 403,
      );
    }
    if (upstreamStatus === 429 || msg.includes('429') || msg.includes('QUOTA')) {
      return jsonResponse({ error: '火山方舟请求配额已达上限，请稍后再试。' }, 429);
    }

    const status =
      upstreamStatus && upstreamStatus >= 400 && upstreamStatus < 600
        ? upstreamStatus
        : 500;
    return jsonResponse({ error: msg }, status);
  }
}
