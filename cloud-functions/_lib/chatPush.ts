import { generateKeyPairSync } from 'node:crypto';
import { buildPushPayload, type PushSubscription, type VapidKeys } from '@block65/webcrypto-web-push';
import {
  chatReadKey, chatRoomKey, redisCmd, userKeyById, type UpstashConfig,
} from '../../edge-functions/_lib/upstashLedger.ts';
import { petSenderId } from '../../edge-functions/_lib/petConfig.ts';
import { ledgerSenderId } from '../../edge-functions/_lib/petChatIntent.ts';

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
interface Device { userId: string; subscription: PushSubscription }

// Resolve active sessions and read cursors together. The push worker only needs
// sender IDs and dates, never message bodies, attachments or account names.
const snapshot = `
  local function paired(key, pid)
    local user = redis.call('GET', key)
    return user and cjson.decode(user).partnerId == pid
  end
  if not paired(KEYS[1], ARGV[2]) or not paired(KEYS[2], ARGV[1]) then return nil end
  local devices = {}
  local entries = redis.call('HGETALL', KEYS[3])
  for i = 1, #entries, 2 do
    local d = cjson.decode(entries[i+1])
    local session = redis.call('GET', d.session)
    if not session or cjson.decode(session).userId ~= d.userId then
      redis.call('HDEL', KEYS[3], entries[i])
    elseif d.origin == ARGV[3] and d.userId ~= ARGV[4]
        and redis.call('ZCOUNT', d.session .. ':active', ARGV[5], '+inf') == 0 then
      table.insert(devices, {entries[i], entries[i+1]})
    end
  end
  if #devices == 0 then return nil end
  local messages = {}
  for _, raw in ipairs(redis.call('LRANGE', KEYS[7], 0, -1)) do
    local ok, m = pcall(cjson.decode, raw)
    if ok and type(m) == 'table' and m.senderId and m.createdAt then
      table.insert(messages, {m.senderId, m.createdAt})
    end
  end
  return {devices, redis.call('GET', KEYS[4]), redis.call('GET', KEYS[5]) or '0',
    redis.call('GET', KEYS[6]) or '0', messages}
`;

export async function notifyChat(cfg: UpstashConfig, origin: string, job: PushJob) {
  const { a, b, sender, timestamp } = job;
  const room = chatRoomKey(a, b);
  const deviceKey = room + ':push';
  const data = await redisCmd<[[string, string][], string, string, string, [string, string][]] | null>(
    cfg, 'EVAL', snapshot, 7, userKeyById(a), userKeyById(b), deviceKey, vapidKey(origin),
    chatReadKey(a, b), chatReadKey(b, a), room, a, b, origin, sender ?? '', Date.now(),
  );
  if (!data?.[1]) return;
  const [devices, keys, seenA, seenB, messages] = data;
  const vapid: VapidKeys = JSON.parse(keys);
  const senders = new Set([a, b, petSenderId(a, b), ledgerSenderId(a, b)]);
  await Promise.all(devices.map(async ([field, raw]) => {
    const { userId, subscription } = JSON.parse(raw) as Device;
    if ((userId !== a && userId !== b) || !validSubscription(subscription)) return;
    const seen = Number(userId === a ? seenA : seenB);
    const unread = messages.filter(([id, date]) => id !== userId && senders.has(id) && Date.parse(date) > seen);
    // An open chat may already have acknowledged this delivery. A later batch
    // has its own ticket and includes all earlier unread messages in its count.
    if (!unread.length || unread.at(-1)?.[1] !== timestamp) return;
    try {
      const payload = await buildPushPayload({
        data: { count: unread.length, at: Date.parse(timestamp) },
        options: { ttl: 3600, topic: 'ledger-chat', urgency: 'high' },
      }, subscription, vapid);
      const response = await fetch(subscription.endpoint, {
        ...payload, redirect: 'error', signal: AbortSignal.timeout(6000),
      });
      if (response.status === 404 || response.status === 410) {
        await redisCmd(cfg, 'EVAL', `
          if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then redis.call('HDEL', KEYS[1], ARGV[1]) end
          return 1
        `, 1, deviceKey, field, raw);
      } else if (!response.ok) console.warn('[chat-push] provider', response.status);
    } catch {
      console.warn('[chat-push] device delivery failed');
    }
  }));
}
