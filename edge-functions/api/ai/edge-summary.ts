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

const preferredThinkingConfigByModel = new Map<string, number>();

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
  let streamFinished = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr) return;
    if (dataStr === '[DONE]') {
      streamFinished = true;
      return;
    }
    try {
      const parsed = JSON.parse(dataStr) as {
        error?: { message?: string };
        choices?: Array<{
          delta?: { content?: string };
          message?: { content?: string };
          finish_reason?: string | null;
        }>;
      };
      if (parsed.error?.message) {
        throw new Error(parsed.error.message);
      }
      const choice = parsed.choices?.[0];
      const delta = choice?.delta?.content ?? choice?.message?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        content += delta;
      }
      if (choice?.finish_reason === 'stop' || choice?.finish_reason === 'length') {
        streamFinished = true;
      }
    } catch (err) {
      if (err instanceof Error && !err.message.includes('JSON')) {
        throw err;
      }
    }
  };

  try {
    while (!streamFinished) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      rawFallback += text;
      buffer += text;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
        if (streamFinished) break;
      }
      onProgress?.();
    }

    const tail = decoder.decode();
    if (tail && !streamFinished) {
      rawFallback += tail;
      buffer += tail;
    }
    if (buffer.trim() && !streamFinished) {
      processLine(buffer);
    }
  } finally {
    await reader.cancel().catch(() => {});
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

  const groupedItems = new Map<string, string[]>();
  for (const item of sortedExpenses) {
    const list = groupedItems.get(item.date);
    const label = `${item.title}¥${item.amount}`;
    if (list) {
      list.push(label);
    } else {
      groupedItems.set(item.date, [label]);
    }
  }

  const dailyGroupedLines = Array.from(dayTotals.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, daySum]) => `${date}(¥${daySum}): ${(groupedItems.get(date) ?? []).join('、')}`)
    .join('\n');

  const prevCompareText =
    input.previousMonthTotal !== undefined && input.previousMonthTotal > 0
      ? `上月总支出：¥${input.previousMonthTotal}（环比变化：${round2(
          ((total - input.previousMonthTotal) / input.previousMonthTotal) * 100,
        )}%）`
      : '上月无对比数据';

  const systemPrompt = [
    '你是极简中文个人财务分析助手，严格基于提供的数据输出纯 JSON，不要输出 markdown 代码块。',
    '要求：3-5个清晰类别（金额之和尽量等于本月总支出，percentage 保留一位小数，items 每类最多3个）；headline 15字以内；overview 1-2句；highlights 3条具体观察（含真实日期、品名、金额）；suggestions 2条简短可执行建议。',
    'JSON结构：{"headline":"","overview":"","categories":[{"name":"","total":0,"percentage":0.0,"items":[""]}],"highlights":[""],"suggestions":[""]}',
  ].join('\n');

  const userPrompt = [
    `分析「${input.monthLabel}」个人消费并输出JSON：`,
    `总支出¥${total}，${dayTotals.size}天${sortedExpenses.length}笔；最高日${peakDay.date}(¥${peakDay.total})；单笔最高${topSingle.title}(${topSingle.date},¥${topSingle.amount})；${prevCompareText}`,
    '明细：',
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
          { thinking: { type: 'disabled' }, reasoning_effort: 'none' },
          { thinking: { type: 'disabled' }, reasoning_effort: 'minimal' },
          { thinking: { type: 'disabled' } },
          { reasoning_effort: 'none' },
          { reasoning_effort: 'minimal' },
        ];

        const preferredStartIdx = preferredThinkingConfigByModel.get(model) ?? 0;
        const candidateIndices = [
          preferredStartIdx,
          ...thinkingOffConfigs.map((_, idx) => idx).filter((idx) => idx !== preferredStartIdx),
        ];

        const fetchArkOnce = async (
          thinkingConfig: Record<string, unknown>,
          headerTimeoutMs: number,
          totalTimeoutMs: number,
        ): Promise<{ resp: Response; cancelTotalTimer: () => void }> => {
          const abortCtrl = new AbortController();
          let timedOutReason: 'header' | 'total' | null = null;
          const totalTimer = setTimeout(() => {
            timedOutReason = 'total';
            abortCtrl.abort();
          }, totalTimeoutMs);
          const headerTimer = setTimeout(() => {
            timedOutReason = 'header';
            abortCtrl.abort();
          }, headerTimeoutMs);

          try {
            const resp = await fetch(endpoint, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
              },
              signal: abortCtrl.signal,
              body: JSON.stringify({
                model,
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: userPrompt },
                ],
                temperature: 0.3,
                max_tokens: 750,
                stream: true,
                response_format: { type: 'json_object' },
                ...thinkingConfig,
              }),
            });
            clearTimeout(headerTimer);
            return {
              resp,
              cancelTotalTimer: () => clearTimeout(totalTimer),
            };
          } catch (err) {
            clearTimeout(headerTimer);
            clearTimeout(totalTimer);
            if (timedOutReason === 'header') {
              throw new Error('STALL_HEADER_TIMEOUT');
            }
            if (timedOutReason === 'total') {
              throw new Error('UPSTREAM_TOTAL_TIMEOUT');
            }
            throw err;
          }
        };

        const callArkWithRetry = async (thinkingConfig: Record<string, unknown>) => {
          try {
            return await fetchArkOnce(thinkingConfig, 9_000, 22_000);
          } catch (err) {
            if (err instanceof Error && err.message === 'STALL_HEADER_TIMEOUT') {
              // Stale keep-alive socket stalled; retry once fresh
              return await fetchArkOnce(thinkingConfig, 11_000, 22_000);
            }
            throw err;
          }
        };

        let activeIdx = candidateIndices[0];
        let attempt = await callArkWithRetry(thinkingOffConfigs[activeIdx]);
        let resp = attempt.resp;

        for (let step = 1; step < candidateIndices.length && resp.status === 400; step++) {
          const errText = await resp.text().catch(() => '');
          attempt.cancelTotalTimer();
          const lower = errText.toLowerCase();
          if (
            lower.includes('thinking') ||
            lower.includes('reasoning_effort') ||
            lower.includes('minimal') ||
            lower.includes('none') ||
            lower.includes('invalid combination')
          ) {
            activeIdx = candidateIndices[step];
            attempt = await callArkWithRetry(thinkingOffConfigs[activeIdx]);
            resp = attempt.resp;
          } else {
            finishJson({ error: sanitizeUpstreamError(resp.status, errText, resp.statusText) });
            return;
          }
        }

        if (!resp.ok) {
          const errBody = await resp.text().catch(() => '');
          attempt.cancelTotalTimer();
          finishJson({ error: sanitizeUpstreamError(resp.status, errBody, resp.statusText) });
          return;
        }

        preferredThinkingConfigByModel.set(model, activeIdx);

        let rawText = '';
        try {
          rawText = await readSseContent(resp, () => {
            try {
              controller.enqueue(encoder.encode(' '));
            } catch {
              // Ignore closed stream
            }
          });
        } finally {
          attempt.cancelTotalTimer();
        }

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
        const rawMsg = err instanceof Error ? err.message : '';
        const msg =
          rawMsg === 'STALL_HEADER_TIMEOUT' || rawMsg === 'UPSTREAM_TOTAL_TIMEOUT'
            ? 'AI 模型响应超时，请点击重试。'
            : rawMsg || 'AI 分析失败，请稍后重试';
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
