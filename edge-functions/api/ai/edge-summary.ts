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

interface EdgeEnv {
  ARK_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ARK_BASE_URL?: string;
  ARK_MODEL?: string;
  MODEL?: string;
}

interface EdgeContext {
  request: Request;
  env?: EdgeEnv;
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

function validateRequest(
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

function readEdgeEnv(contextEnv: EdgeEnv | undefined, key: keyof EdgeEnv): string {
  const fromContext = contextEnv?.[key];
  if (typeof fromContext === 'string' && fromContext.trim()) {
    return fromContext.trim();
  }
  const fromGlobal = (globalThis as Record<string, unknown>)[key];
  if (typeof fromGlobal === 'string' && fromGlobal.trim()) {
    return fromGlobal.trim();
  }
  return '';
}

async function readSseContent(
  resp: Response,
  onProgress?: () => void,
): Promise<string> {
  if (!resp.body) {
    const json = (await resp.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string } }>;
    } | null;
    return json?.choices?.[0]?.message?.content?.trim() ?? '';
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let rawFallback = '';

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;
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
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const text = decoder.decode(value, { stream: true });
    rawFallback += text;
    buffer += text;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      processLine(line);
    }
    onProgress?.();
  }

  const tail = decoder.decode();
  if (tail) {
    rawFallback += tail;
    buffer += tail;
  }
  if (buffer.trim()) {
    processLine(buffer);
  }

  if (content.trim()) {
    return content.trim();
  }

  // Fallback if upstream ignored stream: true and returned standard JSON
  try {
    const direct = JSON.parse(rawFallback) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return direct.choices?.[0]?.message?.content?.trim() ?? '';
  } catch {
    return '';
  }
}

export async function onRequestPost(context: EdgeContext): Promise<Response> {
  let body: unknown;
  try {
    const raw = await context.request.text();
    body = raw ? JSON.parse(raw) : null;
  } catch {
    return jsonResponse({ error: '请求体 JSON 格式无效' }, 400);
  }

  const parsed = validateRequest(body);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400);
  }

  const apiKey =
    readEdgeEnv(context.env, 'ARK_API_KEY') || readEdgeEnv(context.env, 'GEMINI_API_KEY');
  if (!apiKey) {
    return jsonResponse(
      { error: '未检测到 ARK_API_KEY (火山方舟)，请在 EdgeOne 环境变量中配置后重新部署。' },
      500,
    );
  }

  const baseURL =
    readEdgeEnv(context.env, 'ARK_BASE_URL') || 'https://ark.cn-beijing.volces.com/api/v3';
  const model =
    readEdgeEnv(context.env, 'ARK_MODEL') ||
    readEdgeEnv(context.env, 'MODEL') ||
    'deepseek-v4-flash-ga-260731';

  const input = parsed.data;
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

  const encoder = new TextEncoder();
  const endpoint = `${baseURL.replace(/\/+$/, '')}/chat/completions`;

  const stream = new ReadableStream({
    async start(controller) {
      // Immediate newline keeps EdgeOne gateway TTFB at 0ms while upstream streams
      controller.enqueue(encoder.encode('\n'));
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode('\n'));
        } catch {
          clearInterval(heartbeat);
        }
      }, 2000);

      const finishJson = (payload: unknown) => {
        clearInterval(heartbeat);
        try {
          controller.enqueue(encoder.encode(JSON.stringify(payload)));
          controller.close();
        } catch {
          // Stream already closed
        }
      };

      try {
        const thinkingOffConfigs: Array<Record<string, unknown>> = [
          { thinking: { type: 'disabled' } },
          { reasoning_effort: 'minimal' },
          { reasoning_effort: 'none' },
        ];

        const callArk = (thinkingConfig: Record<string, unknown>) =>
          fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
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
            }),
          });

        let resp = await callArk(thinkingOffConfigs[0]);
        for (let i = 1; i < thinkingOffConfigs.length && resp.status === 400; i++) {
          const errText = await resp.text().catch(() => '');
          const lower = errText.toLowerCase();
          if (
            lower.includes('thinking') ||
            lower.includes('reasoning_effort') ||
            lower.includes('minimal') ||
            lower.includes('invalid combination')
          ) {
            resp = await callArk(thinkingOffConfigs[i]);
          } else {
            finishJson({ error: sanitizeUpstreamError(resp.status, errText, resp.statusText) });
            return;
          }
        }

        if (!resp.ok) {
          const errBody = await resp.text().catch(() => '');
          finishJson({ error: sanitizeUpstreamError(resp.status, errBody, resp.statusText) });
          return;
        }

        const rawText = await readSseContent(resp, () => {
          try {
            controller.enqueue(encoder.encode(' '));
          } catch {
            // Ignore closed stream
          }
        });

        if (!rawText) {
          finishJson({ error: '火山方舟 AI 未返回有效响应，请稍后重试。' });
          return;
        }

        const cleanJsonText = rawText
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/\s*```$/, '')
          .trim();

        let summaryJson: Partial<MonthlyAiSummary>;
        try {
          summaryJson = JSON.parse(cleanJsonText) as Partial<MonthlyAiSummary>;
        } catch {
          finishJson({ error: 'AI 返回的 JSON 格式解析失败，请点击重试。' });
          return;
        }

        const categories: MonthlySummaryCategory[] = Array.isArray(summaryJson.categories)
          ? summaryJson.categories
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

        const summary: MonthlyAiSummary = {
          headline:
            typeof summaryJson.headline === 'string' && summaryJson.headline.trim()
              ? summaryJson.headline.trim()
              : `${input.monthLabel}消费分析完成`,
          overview:
            typeof summaryJson.overview === 'string' && summaryJson.overview.trim()
              ? summaryJson.overview.trim()
              : `本月共记录 ${sortedExpenses.length} 笔支出，累计 ¥${total.toFixed(2)}。`,
          categories,
          highlights: Array.isArray(summaryJson.highlights)
            ? summaryJson.highlights.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            : [],
          suggestions: Array.isArray(summaryJson.suggestions)
            ? summaryJson.suggestions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            : [],
        };

        finishJson({ summary });
      } catch (err) {
        console.error('[EdgeOne Edge AI Summary] Error:', err);
        const msg = err instanceof Error ? err.message : 'AI 分析失败，请稍后重试';
        finishJson({ error: msg });
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
}
