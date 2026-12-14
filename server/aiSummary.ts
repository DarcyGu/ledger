export interface SummaryExpenseInput {
  date: string;
  title: string;
  amount: number;
}

export interface MonthlySummaryCategory {
  name: string;
  total: number;
  percentage: number;
  items: string[];
}

export interface MonthlyAiSummary {
  headline: string;
  overview: string;
  categories: MonthlySummaryCategory[];
  highlights: string[];
  suggestions: string[];
}

export interface MonthlySummaryRequest {
  monthKey: string;
  monthLabel: string;
  expenses: SummaryExpenseInput[];
  previousMonthTotal?: number;
}

const MONTH_KEY_RE = /^\d{4}-\d{2}$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function validateMonthlySummaryRequest(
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

export interface AiSummaryRuntimeOptions {
  apiKey?: string;
  baseURL?: string;
  model?: string;
}

export async function generateMonthlyConsumptionSummary(
  input: MonthlySummaryRequest,
  options?: string | AiSummaryRuntimeOptions,
): Promise<MonthlyAiSummary> {
  const opts: AiSummaryRuntimeOptions =
    typeof options === 'string' ? { apiKey: options } : (options ?? {});

  const envKey =
    typeof process !== 'undefined'
      ? process.env?.ARK_API_KEY || process.env?.GEMINI_API_KEY
      : undefined;
  const apiKey = (opts.apiKey ?? envKey)?.trim();
  if (!apiKey) {
    const err = new Error('未检测到 ARK_API_KEY (火山方舟)，请在环境变量或密钥中配置后重试。');
    (err as Error & { statusCode?: number }).statusCode = 500;
    throw err;
  }

  const envBaseURL = typeof process !== 'undefined' ? process.env?.ARK_BASE_URL : undefined;
  const baseURL =
    (opts.baseURL ?? envBaseURL)?.trim() || 'https://ark.cn-beijing.volces.com/api/v3';

  // 豆包/火山方舟默认使用 deepseek-v4-flash-ga-260731 或用户配置的接入点名称 (ARK_MODEL / MODEL)
  const envModel =
    typeof process !== 'undefined'
      ? process.env?.ARK_MODEL || process.env?.MODEL
      : undefined;
  const model = (opts.model ?? envModel)?.trim() || 'deepseek-v4-flash-ga-260731';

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

  const thinkingOffConfigs: Array<Record<string, unknown>> = [
    { thinking: { type: 'disabled' } },
    { reasoning_effort: 'minimal' },
    { reasoning_effort: 'none' },
  ];

  let rawText = '';
  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const callArk = (thinkingConfig: Record<string, unknown>) =>
        fetch(`${baseURL.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(22_000) : undefined,
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.3,
            max_tokens: 1200,
            response_format: { type: 'json_object' },
            ...thinkingConfig,
          }),
        });

      let resp = await callArk(thinkingOffConfigs[0]);
      for (let i = 1; i < thinkingOffConfigs.length && resp.status === 400; i++) {
        const errBody = await resp.text().catch(() => '');
        const lower = errBody.toLowerCase();
        if (
          lower.includes('thinking') ||
          lower.includes('reasoning_effort') ||
          lower.includes('minimal') ||
          lower.includes('invalid combination')
        ) {
          resp = await callArk(thinkingOffConfigs[i]);
        } else {
          const err = new Error(`火山方舟 API 请求失败 (${resp.status}): ${errBody || resp.statusText}`);
          (err as Error & { statusCode?: number }).statusCode = resp.status;
          throw err;
        }
      }

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        const trimmed = errBody.trim();
        const message =
          trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')
            ? resp.status === 504
              ? 'AI 分析请求超时（504），请点击重试。'
              : `AI 服务网关异常（${resp.status}），请稍后重试。`
            : `火山方舟 API 请求失败 (${resp.status}): ${trimmed || resp.statusText}`;
        const err = new Error(message);
        (err as Error & { statusCode?: number }).statusCode = resp.status;
        throw err;
      }

      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawText = data.choices?.[0]?.message?.content?.trim() ?? '';
      if (rawText) break;
    } catch (err) {
      const errObj = err as { statusCode?: number; cause?: { code?: string }; message?: string };
      const status = errObj?.statusCode;
      if ((status && status >= 400 && status < 500 && status !== 429) || attempt === maxAttempts) {
        const causeCode = errObj?.cause?.code;
        if (causeCode && errObj?.message && !errObj.message.includes(causeCode)) {
          const wrapped = new Error(`${errObj.message} (${causeCode})`) as Error & { statusCode?: number };
          wrapped.statusCode = status ?? (causeCode === 'ETIMEDOUT' ? 504 : 500);
          throw wrapped;
        }
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 800));
    }
  }

  if (!rawText) {
    throw new Error('火山方舟 AI 未返回有效响应，请稍后重试。');
  }

  // Strip potential markdown code fences if model included them despite instruction
  const cleanJsonText = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/, '').trim();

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
