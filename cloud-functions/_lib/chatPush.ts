import { generateKeyPairSync } from 'node:crypto';
import { buildPushPayload, type PushSubscription, type VapidKeys } from '@block65/webcrypto-web-push';
import {
  chatReadKey, chatRoomKey, checkSessionLua, redisCmd, userKeyById, type UpstashConfig,
} from '../../edge-functions/_lib/upstashLedger.ts';
import { petSenderId } from '../../edge-functions/_lib/petConfig.ts';
import { ledgerSenderId } from '../../edge-functions/_lib/petChatIntent.ts';
import { ticketKey } from '../../edge-functions/_lib/chatPush.ts';

const vapidKey = (origin: string) => 'ledger:push:vapid:' + origin;

// Keep one signing identity per deployment across cold starts and concurrent installs.
export async function applicationKey(cfg: UpstashConfig, origin: string): Promise<string> {
  const key = vapidKey(origin);
  let stored = await redisCmd<string | null>(cfg, 'GET', key);
  if (!stored) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const { x, y, d } = privateKey.export({ format: 'jwk' });
    const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(x!, 'base64url'), Buffer.from(y!, 'base64url')]).toString('base64url');
    const value = JSON.stringify({ publicKey, privateKey: d, subject: origin });
    if (await redisCmd(cfg, 'SET', key, value, 'NX')) return publicKey;
    stored = await redisCmd<string>(cfg, 'GET', key);
  }
  return JSON.parse(stored).publicKey;
}

// The server must never fetch arbitrary URLs supplied by a subscription client.
export function validSubscription(value: unknown): value is PushSubscription {
  const sub = value as PushSubscription | null;
  if (!sub || typeof sub.endpoint !== 'string' || sub.endpoint.length > 2048 ||
      !/^[\w-]{87}$/.test(sub.keys?.p256dh) || !/^[\w-]{22}$/.test(sub.keys?.auth)) return false;
  try {
    const u = new URL(sub.endpoint);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash || u.pathname === '/') return false;
    return u.hostname === 'fcm.googleapis.com' || u.hostname === 'web.push.apple.com' ||
      u.hostname === 'updates.push.services.mozilla.com' || u.hostname.endsWith('.notify.windows.com');
  } catch {
    return false;
  }
}

export interface PushJob { a: string; b: string; timestamp: string; sender?: string }
interface Device { origin: string; userId: string; subscription: PushSubscription }

const RENOTIFY_COOLDOWN_MS = 5 * 60 * 1000;

function shouldSuppressRepeatNotification(rawState: string, seen: number, nowMs: number): boolean {
  if (!rawState) return false;
  const [seenPart, sentAtPart] = rawState.split(':');
  if (seenPart !== String(seen)) return false;
  const sentAt = Number(sentAtPart);
  return !(Number.isFinite(sentAt) && sentAt > 0 && nowMs - sentAt >= RENOTIFY_COOLDOWN_MS);
}

// Resolve active sessions, per-origin VAPID keys, and read cursors together.
// Only sender IDs, dates and quiet flags are read; never message contents.
const snapshot = checkSessionLua + `
  local function paired(key, pid)
    local raw = redis.call('GET', key)
    local user = raw and cjson.decode(raw)
    return user and user.partnerId == pid and user
  end
  local function validOrigin(o)
    return type(o) == 'string' and (string.sub(o, 1, 8) == 'https://' or string.sub(o, 1, 7) == 'http://')
  end
  local a, b = paired(KEYS[1], ARGV[2]), paired(KEYS[2], ARGV[1])
  if not a or not b then return nil end
  local devices = {}
  local cutoff = nil
  local entries = redis.call('HGETALL', KEYS[3])
  for i = 1, #entries, 2 do
    local d = cjson.decode(entries[i+1])
    local session = redis.call('GET', d.session)
    local owner = d.userId == a.id and a or b
    if owner.id ~= d.userId or not validSession(session, owner) then
      redis.call('HDEL', KEYS[3], entries[i])
      redis.call('HDEL', KEYS[7], entries[i])
    elseif (ARGV[3] == '' or d.origin == ARGV[3]) and validOrigin(d.origin) and d.userId ~= ARGV[4]
        and redis.call('ZCOUNT', d.session .. ':active', ARGV[5], '+inf') == 0 then
      table.insert(devices, {entries[i], entries[i+1], redis.call('HGET', KEYS[7], entries[i]) or ''})
      local key = d.userId == ARGV[1] and KEYS[4] or KEYS[5]
      local seen = redis.call('GET', key .. ':iso') or ''
      if not cutoff or seen < cutoff then cutoff = seen end
    end
  end
  if #devices == 0 then return nil end
  -- Read backward only as far as the oldest active recipient's receipt.
  -- Keep chronological order for the most recent notifiable message check.
  local pages = {}
  local finish = redis.call('LLEN', KEYS[6])
  while finish > 0 do
    local start = math.max(0, finish - 100)
    local page = {}
    for _, raw in ipairs(redis.call('LRANGE', KEYS[6], start, finish - 1)) do
      local ok, m = pcall(cjson.decode, raw)
      if ok and type(m) == 'table' and type(m.senderId) == 'string' and type(m.createdAt) == 'string'
          and m.createdAt > cutoff then
        local isLegacyReceipt = string.sub(m.senderId, 1, 4) == 'pet:'
          and ((m.petBatch ~= nil and m.petBatch ~= cjson.null)
            or (m.replyTo ~= nil and m.replyTo ~= cjson.null and m.share ~= nil and m.share ~= cjson.null))
        local notify = not m.quiet and string.sub(m.senderId, 1, 7) ~= 'ledger:' and not isLegacyReceipt
        table.insert(page, {m.senderId, m.createdAt, notify and 1 or 0})
      end
    end
    if #page == 0 then break end
    table.insert(pages, page)
    finish = start
  end
  local messages = {}
  for i = #pages, 1, -1 do
    for _, row in ipairs(pages[i]) do table.insert(messages, row) end
  end
  return {devices, redis.call('GET', KEYS[4]) or '0',
    redis.call('GET', KEYS[5]) or '0', messages}
`;

export async function notifyChat(cfg: UpstashConfig, origin: string, job: PushJob) {
  const { a, b, sender, timestamp } = job;
  const nowMs = Date.now();
  const room = chatRoomKey(a, b);
  const deviceKey = room + ':push';
  const notifiedKey = deviceKey + '-notified';
  const data = await redisCmd<[[string, string, string][], string, string, [string, string, number | boolean | null][]] | null>(
    cfg, 'EVAL', snapshot, 7, userKeyById(a), userKeyById(b), deviceKey,
    chatReadKey(a, b), chatReadKey(b, a), room, notifiedKey, a, b, origin, sender ?? '', nowMs,
  );
  if (!data?.[0]?.length) return;
  const [devices, seenA, seenB, messages] = data;
  const parsedDevices: Array<{ field: string; raw: string; lastNotifiedState: string; device: Device }> = [];
  for (const [field, raw, lastNotifiedState] of devices) {
    let device: Device;
    try { device = JSON.parse(raw) as Device; } catch { continue; }
    if ((device.userId !== a && device.userId !== b) || !validSubscription(device.subscription)) continue;
    let normalizedOrigin = '';
    try { normalizedOrigin = new URL(device.origin).origin; } catch { continue; }
    if (normalizedOrigin !== device.origin) continue;
    parsedDevices.push({ field, raw, lastNotifiedState, device });
  }
  if (!parsedDevices.length) return;
  const uniqueOrigins = Array.from(new Set(parsedDevices.map(item => item.device.origin)));
  const vapidValues = await redisCmd<(string | null)[]>(cfg, 'MGET', ...uniqueOrigins.map(vapidKey));
  const vapids = new Map<string, string>();
  uniqueOrigins.forEach((o, i) => {
    if (typeof vapidValues?.[i] === 'string') vapids.set(o, vapidValues[i]!);
  });
  const senders = new Set([a, b, petSenderId(a, b), ledgerSenderId(a, b)]);
  await Promise.all(parsedDevices.map(async ({ field, raw, lastNotifiedState, device }) => {
    const rawVapid = vapids.get(device.origin);
    if (!rawVapid) return;
    const { userId, subscription } = device;
    const seen = Number(userId === a ? seenA : seenB);
    // Notify once while unread stays at the same read cursor; allow another
    // push if a new message arrives >= 5 minutes later, or after read / click.
    if (shouldSuppressRepeatNotification(lastNotifiedState, seen, nowMs)) return;
    const unread = messages.filter(([id, date]) => id !== userId && senders.has(id) && Date.parse(date) > seen);
    const notifiable = unread.filter(([, , notify]) => notify === 1 || notify === true);
    // An open chat may already have acknowledged this delivery. A later batch
    // has its own ticket and includes all earlier unread messages in its count.
    // Quiet quick-booking messages never supersede an earlier notifiable message.
    if (!notifiable.length || notifiable.at(-1)?.[1] !== timestamp) return;
    const vapid: VapidKeys = JSON.parse(rawVapid);
    try {
      const payload = await buildPushPayload({
        data: { count: unread.length, at: Date.parse(timestamp) },
        options: { ttl: 3600, topic: 'ledger-chat', urgency: 'high' },
      }, subscription, vapid);
      const response = await fetch(subscription.endpoint, {
        ...payload, redirect: 'error', signal: AbortSignal.timeout(6000),
      });
      if (response.ok) {
        await redisCmd(cfg, 'HSET', notifiedKey, field, `${seen}:${nowMs}`);
      } else if (response.status === 404 || response.status === 410) {
        await redisCmd(cfg, 'EVAL', `
          if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then
            redis.call('HDEL', KEYS[1], ARGV[1])
            redis.call('HDEL', KEYS[2], ARGV[1])
          end
          return 1
        `, 2, deviceKey, notifiedKey, field, raw);
      } else console.warn('[chat-push] provider', response.status);
    } catch {
      console.warn('[chat-push] device delivery failed');
    }
  }));
}

export async function deliverChatPushTicket(
  cfg: UpstashConfig,
  origin: string,
  ticket: unknown,
  delayMs = 1200,
): Promise<boolean> {
  if (typeof ticket !== 'string' || !/^[a-f0-9-]{36}$/.test(ticket)) return false;
  const raw = await redisCmd<string | null>(cfg, 'GETDEL', ticketKey(ticket));
  if (!raw) return false;
  // Allow live read receipts to arrive and coalesce a burst into one notification.
  if (delayMs > 0) await new Promise(resolve => setTimeout(resolve, delayMs));
  await notifyChat(cfg, origin, JSON.parse(raw));
  return true;
}
