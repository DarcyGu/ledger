interface FxPayload {
  rate: number;
  base: 'AUD';
  quote: 'CNY';
  updatedAt: number;
  source: string;
  isFallback: boolean;
}

const FALLBACK_AUD_CNY_RATE = 4.7;
const UPSTREAM_TIMEOUT_MS = 3500;

let cachedFx: { data: FxPayload; expiresAt: number } | null = null;

function isValidRate(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val > 1 && val < 20;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<T> {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        controller?.abort();
      } catch {
        // Ignore abort errors in restricted edge runtimes
      }
      reject(new Error('FX request timeout'));
    }, timeoutMs);
  });

  const fetchPromise = fetch(url, {
    ...(controller ? { signal: controller.signal } : {}),
    headers: { Accept: 'application/json' },
  }).then(async (resp) => {
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return (await resp.json()) as T;
  });

  try {
    return await Promise.race([fetchPromise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

async function fetchFromJsDelivr(): Promise<FxPayload> {
  const data = await fetchJsonWithTimeout<{ aud?: Record<string, unknown> }>(
    'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/aud.json',
  );
  const cny = data?.aud?.cny;
  if (!isValidRate(cny)) {
    throw new Error('Invalid jsDelivr FX payload');
  }
  return {
    rate: Math.round(cny * 10000) / 10000,
    base: 'AUD',
    quote: 'CNY',
    updatedAt: Date.now(),
    source: 'jsdelivr-currency-api',
    isFallback: false,
  };
}

async function fetchFromErApi(): Promise<FxPayload> {
  const data = await fetchJsonWithTimeout<{
    time_last_update_unix?: number;
    rates?: Record<string, unknown>;
  }>('https://open.er-api.com/v6/latest/AUD');
  const cny = data?.rates?.CNY;
  if (!isValidRate(cny)) {
    throw new Error('Invalid er-api FX payload');
  }
  return {
    rate: Math.round(cny * 10000) / 10000,
    base: 'AUD',
    quote: 'CNY',
    updatedAt:
      typeof data.time_last_update_unix === 'number'
        ? data.time_last_update_unix * 1000
        : Date.now(),
    source: 'open.er-api.com',
    isFallback: false,
  };
}

async function fetchFromFrankfurter(): Promise<FxPayload> {
  const data = await fetchJsonWithTimeout<{
    rates?: Record<string, unknown>;
  }>('https://api.frankfurter.app/latest?from=AUD&to=CNY');
  const cny = data?.rates?.CNY;
  if (!isValidRate(cny)) {
    throw new Error('Invalid frankfurter FX payload');
  }
  return {
    rate: Math.round(cny * 10000) / 10000,
    base: 'AUD',
    quote: 'CNY',
    updatedAt: Date.now(),
    source: 'frankfurter.app',
    isFallback: false,
  };
}

export async function fetchLiveFxRate(): Promise<FxPayload | null> {
  try {
    return await Promise.any([
      fetchFromJsDelivr(),
      fetchFromErApi(),
      fetchFromFrankfurter(),
    ]);
  } catch {
    return null;
  }
}

export async function onRequestGet(): Promise<Response> {
  const now = Date.now();
  if (cachedFx && cachedFx.expiresAt > now) {
    return new Response(JSON.stringify(cachedFx.data), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    });
  }

  const live = await fetchLiveFxRate();
  if (live) {
    cachedFx = { data: live, expiresAt: now + 1000 * 60 * 10 };
    return new Response(JSON.stringify(live), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    });
  }

  const fallback: FxPayload = cachedFx?.data ?? {
    rate: FALLBACK_AUD_CNY_RATE,
    base: 'AUD',
    quote: 'CNY',
    updatedAt: now,
    source: 'fallback',
    isFallback: true,
  };

  return new Response(JSON.stringify(fallback), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
