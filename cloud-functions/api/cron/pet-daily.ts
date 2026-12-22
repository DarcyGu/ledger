import { notifyChat } from '../../_lib/chatPush.ts';
import { chatRoomKey, getUpstashConfig, redisCmd, type UpstashConfig } from '../../../edge-functions/_lib/upstashLedger.ts';
import { broadcastSupabaseEvents, getTopicsForUserAndPartner } from '../../../edge-functions/_lib/supabaseRealtime.ts';
import { isPreviewSite } from '../../../edge-functions/_lib/digestPreview.ts';
import { beijingDay, buildDaily, checkDailyOptIn, checkRoom, dailyKeys, dailyRate, type DigestEnv } from '../../../edge-functions/_lib/petDaily.ts';

type Context = { request: Request; env?: DigestEnv };

const postOnce = checkRoom + checkDailyOptIn + `
  if redis.call('EXISTS', KEYS[4]) == 1 then return nil end
  local position = redis.call('RPUSH', KEYS[5], ARGV[3]) - 1
  redis.call('SET', KEYS[4], 'sent', 'EX', 259200)
  return {position, redis.call('EXISTS', KEYS[5] .. ':push')}
`;

async function postRoom(cfg: UpstashConfig, env: DigestEnv, origin: string, day: string, a: string, b: string, getRate: () => Promise<number>) {
  const digest = await buildDaily(cfg, env, day, a, b, { kind: 'scheduled', getRate });
  if (!digest) return;
  const { message } = digest;
  const { room, sent: marker } = dailyKeys(a, b, day);
  const sent = await redisCmd<[number, number] | null>(cfg, 'EVAL', postOnce, 5,
    ...room, marker, chatRoomKey(a, b), a, b, JSON.stringify(message));
  if (!sent) return;
  const [position, hasSubscribers] = sent;
  await Promise.all([
    broadcastSupabaseEvents(env, {
      topics: await getTopicsForUserAndPartner(a, b, env),
      event: 'chat:message', actorId: message.senderId, reason: 'pet:daily', extraPayload: { message: { ...message, position } },
    }),
    hasSubscribers === 1 && notifyChat(cfg, origin, { a, b, timestamp: message.createdAt })
      .catch(() => console.warn('[chat-push] daily delivery failed')),
  ]);
}

function safeEqual(a: string, b: string) {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

// The HTTP request cannot choose a time, pair, message or prompt. Only the
// server clock and the single shared Redis lease can authorize a due run.
export async function onRequestPost({ request, env = {} }: Context) {
  const { yesterday: day, time } = beijingDay(new Date());
  const empty = (status = 204) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  // Test deployments can share a database with production. Posting is opt-in.
  const enabled = (env.PET_DAILY_CRON_ENABLED ?? process.env.PET_DAILY_CRON_ENABLED)?.trim();
  const manualSecret = (env.PET_DAILY_MANUAL_SECRET ?? process.env.PET_DAILY_MANUAL_SECRET)?.trim();
  const authHeader = request.headers.get('authorization')?.trim() ?? '';
  const bearerToken = /^Bearer\s+(.+)$/i.test(authHeader)
    ? authHeader.replace(/^Bearer\s+/i, '').trim()
    : '';
  const providedSecret = request.headers.get('x-cron-secret')?.trim() || bearerToken;
  const isManualTrigger = Boolean(
    manualSecret && !manualSecret.startsWith('MY_') && providedSecret && safeEqual(providedSecret, manualSecret),
  );
  if (
    enabled !== '1' ||
    isPreviewSite(request) ||
    request.method !== 'POST' ||
    (!/^00:0[0156]$/.test(time) && !isManualTrigger)
  ) {
    return empty(404);
  }
  const cfg = getUpstashConfig(env);
  if (!cfg) return empty(503);
  const lease = 'ledger:digest:run:' + day;
  try {
    // Longer than maxDuration, shorter than the recovery interval.
    if (!await redisCmd(cfg, 'SET', lease, 'busy', 'NX', 'EX', 150)) return empty();
    let rate: Promise<number> | undefined;
    const getRate = () => rate ??= dailyRate();
    let cursor = '0';
    let failures = 0;
    do {
      const [next, keys] = await redisCmd<[string, string[]]>(cfg, 'SCAN', cursor, 'MATCH', 'ledger:pet:*:*', 'COUNT', 500);
      cursor = String(next);
      const rooms = keys.filter(k => /^ledger:pet:[\w-]+:[\w-]+$/.test(k));
      for (let i = 0; i < rooms.length; i += 4) {
        const results = await Promise.allSettled(rooms.slice(i, i + 4).map(room => {
          const [, , a, b] = room.split(':');
          if (a < b) return postRoom(cfg, env, '', day, a, b, getRate);
        }));
        failures += results.filter(result => result.status === 'rejected').length;
      }
    } while (cursor !== '0');
    if (failures) throw new Error('Incomplete digest');
    await redisCmd(cfg, 'SET', lease, 'complete', 'EX', 259200);
    return empty();
  } catch {
    console.error('[pet-daily] Digest incomplete for', day);
    return empty(503);
  }
}
