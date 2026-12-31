import type { UpstashEnv } from './upstashLedger.ts';

export type RealtimeBroadcastEvent =
  | 'ledger:changed'
  | 'profile:changed'
  | 'pair:changed'
  | 'chat:message'
  | 'chat:pet-exit'
  | 'chat:read'
  | 'pet:changed';

export interface SupabaseRealtimeConfig {
  url: string;
  anonKey: string;
  broadcastKey: string;
}

const BROADCAST_TIMEOUT_MS = 2500;

function readEnvValue(
  contextEnv: UpstashEnv | undefined,
  key: keyof UpstashEnv,
): string {
  const fromContext = contextEnv?.[key];
  if (typeof fromContext === 'string' && fromContext.trim()) {
    return fromContext.trim();
  }
  const fromGlobal = (globalThis as Record<string, unknown>)[key];
  if (typeof fromGlobal === 'string' && fromGlobal.trim()) {
    return fromGlobal.trim();
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process;
  const fromProc = proc?.env?.[key];
  return typeof fromProc === 'string' ? fromProc.trim() : '';
}

export function getSupabaseRealtimeConfig(
  contextEnv?: UpstashEnv,
): SupabaseRealtimeConfig | null {
  const rawUrl =
    readEnvValue(contextEnv, 'SUPABASE_URL') ||
    readEnvValue(contextEnv, 'VITE_SUPABASE_URL');
  const anonKey =
    readEnvValue(contextEnv, 'SUPABASE_ANON_KEY') ||
    readEnvValue(contextEnv, 'VITE_SUPABASE_ANON_KEY');
  const serviceRoleKey = readEnvValue(contextEnv, 'SUPABASE_SERVICE_ROLE_KEY');

  const url = rawUrl.replace(/\/+$/, '');
  if (!url || !anonKey) {
    return null;
  }
  if (!url.startsWith('https://') && !url.startsWith('http://')) {
    return null;
  }

  return {
    url,
    anonKey,
    broadcastKey: serviceRoleKey || anonKey,
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function getUserRealtimeTopic(
  userId: string,
  contextEnv?: UpstashEnv,
): Promise<string> {
  const secret =
    readEnvValue(contextEnv, 'SESSION_SECRET') ||
    readEnvValue(contextEnv, 'UPSTASH_REDIS_REST_TOKEN') ||
    'daxi-ledger-rt-v1';
  const input = new TextEncoder().encode(`${secret}:ledger-topic:${userId}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  const hex = bytesToHex(new Uint8Array(digest));
  return `ledger-room-${hex.slice(0, 24)}`;
}

export async function getTopicsForUserAndPartner(
  userId: string,
  partnerId?: string | null,
  contextEnv?: UpstashEnv,
): Promise<string[]> {
  const ids = partnerId && partnerId !== userId ? [userId, partnerId] : [userId];
  const topics = await Promise.all(
    ids.map((id) => getUserRealtimeTopic(id, contextEnv)),
  );
  return Array.from(new Set(topics));
}

export function extractClientId(request: Request): string | null {
  const raw = request.headers.get('x-client-id');
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 64) : null;
}

export async function broadcastSupabaseEvents(
  contextEnv: UpstashEnv | undefined,
  params: {
    topics: string[];
    event: RealtimeBroadcastEvent;
    actorId: string;
    clientId?: string | null;
    reason?: string;
    extraPayload?: Record<string, unknown>;
  },
): Promise<void> {
  const cfg = getSupabaseRealtimeConfig(contextEnv);
  if (!cfg || params.topics.length === 0) {
    return;
  }

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const messages = params.topics.map((topic) => ({
    topic,
    event: params.event,
    private: false,
    payload: {
      actorId: params.actorId,
      clientId: params.clientId ?? null,
      reason: params.reason ?? params.event,
      ts: Date.now(),
      ...(params.extraPayload ?? {}),
    },
  }));

  try {
    const fetchPromise = fetch(`${cfg.url}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        apikey: cfg.broadcastKey,
        Authorization: `Bearer ${cfg.broadcastKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messages }),
      ...(controller ? { signal: controller.signal } : {}),
    });

    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        if (controller) {
          controller.abort();
        }
        resolve(null);
      }, BROADCAST_TIMEOUT_MS);
    });

    await Promise.race([fetchPromise, timeoutPromise]);
  } catch {
    // Non-blocking best-effort realtime notification; never fail user mutations
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function runInBackground(
  context: { waitUntil?: (promise: Promise<unknown>) => void } | undefined,
  task: () => Promise<unknown>,
): void {
  const promise = Promise.resolve()
    .then(task)
    .catch(() => {
      // Non-blocking best-effort background task; never reject unhandled
    });

  if (context && typeof context.waitUntil === 'function') {
    try {
      context.waitUntil(promise);
    } catch {
      // Ignore runtimes where waitUntil throws or is unavailable
    }
  }
}

export function broadcastSupabaseEventsInBackground(
  context:
    | {
        env?: UpstashEnv;
        waitUntil?: (promise: Promise<unknown>) => void;
      }
    | undefined,
  params: {
    userId: string;
    partnerId?: string | null;
    topics?: string[];
    event: RealtimeBroadcastEvent;
    actorId?: string;
    clientId?: string | null;
    reason?: string;
    extraPayload?: Record<string, unknown>;
  },
): void {
  if (!getSupabaseRealtimeConfig(context?.env)) {
    return;
  }

  runInBackground(context, async () => {
    const topics =
      params.topics ??
      (await getTopicsForUserAndPartner(
        params.userId,
        params.partnerId,
        context?.env,
      ));
    if (topics.length === 0) return;

    await broadcastSupabaseEvents(context?.env, {
      topics,
      event: params.event,
      actorId: params.actorId ?? params.userId,
      clientId: params.clientId,
      reason: params.reason,
      extraPayload: params.extraPayload,
    });
  });
}
