import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore if unsupported by runtime
}

try {
  if (typeof net.setDefaultAutoSelectFamily === 'function') {
    net.setDefaultAutoSelectFamily(false);
  }
} catch {
  // Ignore if unsupported by runtime
}

interface SummaryExpenseInput {
  date: string;
  title: string;
  amount: number;
}

interface MonthlySummaryCategory {
  name: string;
  total: number;
  percentage: number;
  items: string[];
}

interface MonthlyAiSummary {
  headline: string;
  overview: string;
  categories: MonthlySummaryCategory[];
  highlights: string[];
  suggestions: string[];
}

interface MonthlySummaryRequest {
  monthKey: string;
  monthLabel: string;
  expenses: SummaryExpenseInput[];
  previousMonthTotal?: number;
}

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

const MONTH_KEY_RE = /^\d{4}-\d{2}$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

function sanitizeUpstreamError(status: number, bodyText: string, statusText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) {
    return `火山方舟 API 请求失败 (${status}): ${statusText || '未知错误'}`;
  }
  if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
    if (status === 504) {
      return 'AI 分析请求超时（504），请点击重试。';
    }
    return `AI 服务网关异常（${status}），请稍后重试。`;
  }
  return `火山方舟 API 请求失败 (${status}): ${trimmed.slice(0, 300)}`;
}

function validateMonthlySummaryRequest(
  body: unknown,
): { ok: true; data: MonthlySummaryRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: '请求格式无效' };
  }

  const obj = body as Record<string, unknown>;
  const monthKey = typeof obj.monthKey === 'string' ? obj.monthKey.trim() : '';
  const monthLabel = typeof obj.monthLabel === 'string' ? obj.monthLabel.trim() : '';

  if (!MONTH_KEY_RE.test(monthKey) || !monthLabel || monthLabel.length > 32) {
    return { ok: false, error: '月份参数无效' };
  }

  if (!Array.isArray(obj.expenses) || obj.expenses.length === 0) {
    return { ok: false, error: '本月暂无消费记录可供分析' };
  }

  if (obj.expenses.length > 500) {
    return { ok: false, error: '单月记录数超出分析上限' };
  }

  const cleanExpenses: SummaryExpenseInput[] = [];
  for (const rawItem of obj.expenses) {
    if (!rawItem || typeof rawItem !== 'object') {
      return { ok: false, error: '消费明细格式无效' };
    }
    const item = rawItem as Record<string, unknown>;
    const date = typeof item.date === 'string' ? item.date.trim() : '';
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const amount = typeof item.amount === 'number' ? item.amount : Number(item.amount);

    if (!DATE_KEY_RE.test(date) || !date.startsWith(monthKey)) {
      return { ok: false, error: '明细日期格式无效' };
    }
    if (!title || title.length > 60) {
      return { ok: false, error: '明细名称无效' };
    }
    if (!Number.isFinite(amount) || amount < 0 || amount > 100_000_000) {
      return { ok: false, error: '明细金额无效' };
    }

    cleanExpenses.push({
      date,
      title,
      amount: round2(amount),
    });
  }

  const prevTotalRaw =
    typeof obj.previousMonthTotal === 'number' ? obj.previousMonthTotal : undefined;
  const previousMonthTotal =
    prevTotalRaw !== undefined && Number.isFinite(prevTotalRaw) && prevTotalRaw >= 0
      ? round2(prevTotalRaw)
      : undefined;

  return {
    ok: true,
    data: {
      monthKey,
      monthLabel,
      expenses: cleanExpenses,
      previousMonthTotal,
    },
  };
}

function readEnvValue(contextEnv: EdgeOneEnv, key: keyof EdgeOneEnv): string {
  const fromContext = contextEnv[key];
  if (typeof fromContext === 'string' && fromContext.trim()) {
    return fromContext.trim();
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromProcess = proc?.env?.[key];
  return typeof fromProcess === 'string' ? fromProcess.trim() : '';
}

function parseSseText(rawBody: string): string {
  let content = '';
  for (const rawLine of rawBody.split('\n')) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) continue;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') continue;
    try {
      const parsed = JSON.parse(dataStr) as {
        error?: { message?: string };
        choices?: Array<{
          delta?: { content?: string };
          message?: { content?: string };
        }>;
      };
      if (parsed.error?.message) {
        throw new Error(parsed.error.message);
      }
      const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        content += delta;
      }
    } catch (err) {
      if (err instanceof Error && !err.message.includes('JSON')) {
        throw err;
      }
    }
  }

  if (content.trim()) {
    return content.trim();
  }

  try {
    const direct = JSON.parse(rawBody) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return direct.choices?.[0]?.message?.content?.trim() ?? '';
  } catch {
    return '';
  }
}

function postJsonIpv4(
  urlString: string,
  headers: Record<string, string>,
  bodyStr: string,
  connectTimeoutMs = 4_000,
  readTimeoutMs = 22_000,
): Promise<{ status: number; statusText: string; text: string }> {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(urlString);
    const isHttps = parsedUrl.protocol === 'https:';
    const transport = isHttps ? https : http;

    const req = transport.request(
      {
        protocol: parsedUrl.protocol,
        hostname: parsedUrl.hostname,
        port: parsedUrl.port ? Number(parsedUrl.port) : isHttps ? 443 : 80,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: 'POST',
        family: 4,
        headers: {
          ...headers,
          'Content-Length': String(Buffer.byteLength(bodyStr, 'utf8')),
        },
        timeout: readTimeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 500,
            statusText: res.statusMessage ?? '',
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );

    let connected = false;
    const connectTimer = setTimeout(() => {
      if (!connected) {
        const timeoutErr = new Error(`连接火山方舟网络超时 (${connectTimeoutMs}ms)`) as Error & {
          code?: string;
          statusCode?: number;
        };
        timeoutErr.code = 'ETIMEDOUT';
        timeoutErr.statusCode = 504;
        req.destroy(timeoutErr);
      }
    }, connectTimeoutMs);

    req.on('socket', (socket) => {
      if (!socket.connecting) {
        connected = true;
        clearTimeout(connectTimer);
        return;
      }
      socket.once('connect', () => {
        connected = true;
        clearTimeout(connectTimer);
      });
    });

    req.on('timeout', () => {
      clearTimeout(connectTimer);
      const timeoutErr = new Error(`请求火山方舟响应超时 (${readTimeoutMs}ms)`) as Error & {
        code?: string;
        statusCode?: number;
      };
      timeoutErr.code = 'ETIMEDOUT';
      timeoutErr.statusCode = 504;
      req.destroy(timeoutErr);
    });

    req.on('error', (err) => {
      clearTimeout(connectTimer);
      reject(err);
    });

    req.write(bodyStr, 'utf8');
    req.end();
  });
}

function formatErrorDetails(err: unknown): { message: string; statusCode?: number } {
  const errObj = err as {
    status?: number;
    statusCode?: number;
    code?: string;
    message?: string;
    cause?: { code?: string; message?: string };
  };
  const code = errObj?.code || errObj?.cause?.code;
  const baseMessage = errObj?.message || 'AI 分析失败，请稍后重试';
  const message =
    code && !baseMessage.includes(code) ? `${baseMessage} (${code})` : baseMessage;
  const statusCode =
    errObj?.statusCode || errObj?.status || (code === 'ETIMEDOUT' ? 504 : undefined);
  return { message, statusCode };
}

async function generateSummary(
  input: MonthlySummaryRequest,
  contextEnv: EdgeOneEnv,
): Promise<MonthlyAiSummary> {
  const apiKey = readEnvValue(contextEnv, 'ARK_API_KEY') || readEnvValue(contextEnv, 'GEMINI_API_KEY');
  if (!apiKey) {
    const err = new Error('未检测到 ARK_API_KEY (火山方舟)，请在 EdgeOne 环境变量中配置后重新部署。');
    (err as Error & { statusCode?: number }).statusCode = 500;
    throw err;
  }

  const baseURL =
    readEnvValue(contextEnv, 'ARK_BASE_URL') || 'https://ark.cn-beijing.volces.com/api/v3';
  const model =
    readEnvValue(contextEnv, 'ARK_MODEL') ||
    readEnvValue(contextEnv, 'MODEL') ||
    'deepseek-v4-flash-ga-260731';

  const sortedExpenses = [...input.expenses].sort((a, b) => a.date.localeCompare(b.date));
  const total = round2(sortedExpenses.reduce((sum, item) => sum + item.amount, 0));

  const dayTotals = new Map<string, number>();
  for (const item of sortedExpenses) {
    dayTotals.set(item.date, round2((dayTotals.get(item.date) ?? 0) + item.amount));
  }

  let peakDay = { date: sortedExpenses[0].date, total: 0 };
  for (const [date, daySum] of dayTotals.entries()) {
    if (daySum > peakDay.total) {
      peakDay = { date, total: daySum };
    }
  }

  let topSingle = sortedExpenses[0];
  for (const item of sortedExpenses) {
    if (item.amount > topSingle.amount) {
      topSingle = item;
    }
  }

  const dailyGroupedLines = Array.from(dayTotals.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, daySum]) => {
      const itemsText = sortedExpenses
        .filter((e) => e.date === date)
        .map((e) => `${e.title} ¥${e.amount}`)
        .join('、');
      return `${date}（日合计 ¥${daySum}）：${itemsText}`;
    })
    .join('\n');

  const prevCompareText =
    input.previousMonthTotal !== undefined && input.previousMonthTotal > 0
      ? `上月总支出：¥${input.previousMonthTotal}（环比变化：${round2(
          ((total - input.previousMonthTotal) / input.previousMonthTotal) * 100,
        )}%）`
      : '上月无对比数据';

  const systemPrompt = [
    '你是一位理性、克制、擅长洞察日常消费习惯的中文个人财务分析助手。',
    '请严格基于提供的记账明细进行客观归类与总结，不要编造不存在的金额或消费项目。',
    '分类原则：合并为 3 到 6 个清晰的消费类别（例如：餐饮饮食、零食饮品、日用个护、服饰穿搭、休闲娱乐、交通出行、其他支出），各类别金额之和应尽量等于本月总支出，percentage 为占总支出的百分比（0-100 保留一位小数）。',
    '语言风格：简洁、自然、实用、无废话；highlights 写 3 到 4 条具体观察（引用真实日期、品名与金额）；suggestions 写 2 到 3 条贴合本账单习惯的可执行建议。',
    '【极度重要】你必须只输出标准的 JSON 格式对象，不要包含任何 markdown 代码块符号（如 ```json 或 ```），直接输出纯 JSON 字符串，结构如下：',
    '{',
    '  "headline": "...",',
    '  "overview": "...",',
    '  "categories": [{"name": "...", "total": 0, "percentage": 0.0, "items": ["..."]}],',
    '  "highlights": ["..."],',
    '  "suggestions": ["..."]',
    '}',
  ].join('\n');

  const userPrompt = [
    `请分析「${input.monthLabel}」的个人记账消费数据并输出结构化月度消费总结：`,
    `本月总支出：¥${total}`,
    `记账天数：${dayTotals.size} 天，共 ${sortedExpenses.length} 笔`,
    `最高消费日：${peakDay.date}（¥${peakDay.total}）`,
    `单笔最高：${topSingle.title}（${topSingle.date}，¥${topSingle.amount}）`,
    prevCompareText,
    '',
    '每日明细：',
    dailyGroupedLines,
  ].join('\n');

  const endpoint = `${baseURL.replace(/\/+$/, '')}/chat/completions`;
  const thinkingOffConfigs: Array<Record<string, unknown>> = [
    { thinking: { type: 'disabled' } },
    { reasoning_effort: 'minimal' },
    { reasoning_effort: 'none' },
  ];
  const buildBody = (thinkingConfig: Record<string, unknown>) =>
    JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
      max_tokens: 1200,
      stream: true,
      response_format: { type: 'json_object' },
      ...thinkingConfig,
    });

  let resp = await postJsonIpv4(
    endpoint,
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    buildBody(thinkingOffConfigs[0]),
    2_500,
    22_000,
  );

  for (let i = 1; i < thinkingOffConfigs.length && resp.status === 400; i++) {
    const lower = resp.text.toLowerCase();
    if (
      lower.includes('thinking') ||
      lower.includes('reasoning_effort') ||
      lower.includes('minimal') ||
      lower.includes('invalid combination')
    ) {
      resp = await postJsonIpv4(
        endpoint,
        {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        buildBody(thinkingOffConfigs[i]),
        2_500,
        22_000,
      );
    } else {
      break;
    }
  }

  if (resp.status < 200 || resp.status >= 300) {
    const err = new Error(sanitizeUpstreamError(resp.status, resp.text, resp.statusText));
    (err as Error & { statusCode?: number }).statusCode = resp.status;
    throw err;
  }

  const rawText = parseSseText(resp.text);
  if (!rawText) {
    throw new Error('火山方舟 AI 未返回有效响应，请稍后重试。');
  }

  const cleanJsonText = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  let parsed: Partial<MonthlyAiSummary>;
  try {
    parsed = JSON.parse(cleanJsonText) as Partial<MonthlyAiSummary>;
  } catch {
    throw new Error('AI 返回的 JSON 格式解析失败，请点击重试。');
  }

  const categories: MonthlySummaryCategory[] = Array.isArray(parsed.categories)
    ? parsed.categories
        .filter((c) => c && typeof c.name === 'string' && Number.isFinite(Number(c.total)))
        .map((c) => {
          const catTotal = round2(Math.max(0, Number(c.total)));
          const computedPct = total > 0 ? Math.round((catTotal / total) * 1000) / 10 : 0;
          const rawPct = Number(c.percentage);
          return {
            name: c.name.trim(),
            total: catTotal,
            percentage:
              Number.isFinite(rawPct) && rawPct >= 0 && rawPct <= 100
                ? Math.round(rawPct * 10) / 10
                : computedPct,
            items: Array.isArray(c.items)
              ? c.items.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 4)
              : [],
          };
        })
        .sort((a, b) => b.total - a.total)
    : [];

  return {
    headline:
      typeof parsed.headline === 'string' && parsed.headline.trim()
        ? parsed.headline.trim()
        : `${input.monthLabel}消费分析完成`,
    overview:
      typeof parsed.overview === 'string' && parsed.overview.trim()
        ? parsed.overview.trim()
        : `本月共记录 ${sortedExpenses.length} 笔支出，累计 ¥${total.toFixed(2)}。`,
    categories,
    highlights: Array.isArray(parsed.highlights)
      ? parsed.highlights.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    suggestions: Array.isArray(parsed.suggestions)
      ? parsed.suggestions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
  };
}

export async function onRequestPost(context: EdgeOneContext): Promise<Response> {
  try {
    let body: unknown;
    try {
      const rawBody = await context.request.text();
      body = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
    }

    const parsed = validateMonthlySummaryRequest(body);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error }, 400);
    }

    const summary = await generateSummary(parsed.data, context?.env ?? {});
    return jsonResponse({ summary }, 200);
  } catch (err) {
    console.error('[EdgeOne AI Summary] Error:', err);
    const { message: msg, statusCode: upstreamStatus } = formatErrorDetails(err);

    if (upstreamStatus === 401 || upstreamStatus === 403 || msg.includes('UNAUTHORIZED')) {
      return jsonResponse(
        { error: '火山方舟 API Key 无效或无权限，请在 EdgeOne 环境变量中检查 ARK_API_KEY。' },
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
