interface FxPayload {
  rate: number;
  base: 'AUD';
  quote: 'CNY';
  updatedAt: number;
  source: string;
  isFallback: boolean;
}

const FALLBACK_AUD_CNY_RATE = 4.7;

let cachedFx: { data: FxPayload; expiresAt: number } | null = null;

function isValidRate(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val > 1 && val < 20;
}

async function fetchFromErApi(): Promise<FxPayload | null> {
  try {
    const resp = await fetch('https://open.er-api.com/v6/latest/AUD', {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      result?: string;
      time_last_update_unix?: number;
      rates?: Record<string, unknown>;
    };
    const cny = data?.rates?.CNY;
    if (!isValidRate(cny)) return null;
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
  } catch {
    return null;
  }
}

async function fetchFromFrankfurter(): Promise<FxPayload | null> {
  try {
    const resp = await fetch('https://api.frankfurter.app/latest?from=AUD&to=CNY', {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      rates?: Record<string, unknown>;
    };
    const cny = data?.rates?.CNY;
    if (!isValidRate(cny)) return null;
    return {
      rate: Math.round(cny * 10000) / 10000,
      base: 'AUD',
      quote: 'CNY',
      updatedAt: Date.now(),
      source: 'frankfurter.app',
      isFallback: false,
    };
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

  const live = (await fetchFromErApi()) ?? (await fetchFromFrankfurter());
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
