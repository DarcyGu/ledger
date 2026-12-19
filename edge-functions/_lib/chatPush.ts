import type { EdgeRequestContext } from './upstashLedger.ts';

// Only a successful chat transaction can mint a short-lived, one-use ticket.
// No push provider calls or additional Redis round trips on the send path.
export const queueChatPush = `
  local function queuePush(timestamp, sender)
    if redis.call('EXISTS', KEYS[#KEYS-1]) == 0 then return 0 end
    redis.call('SET', KEYS[#KEYS], cjson.encode({
      a=ARGV[1], b=ARGV[2], timestamp=timestamp, sender=sender
    }), 'EX', 90)
    return 1
  end
`;

export const ticketKey = (origin: string, ticket: string) => 'ledger:push:ticket:' + origin + ':' + ticket;

export function chatPushJob(ctx: EdgeRequestContext, room: string) {
  const url = new URL('/api/internal/chat-push', ctx.request.url);
  const ticket = crypto.randomUUID();
  return {
    keys: [room + ':push', ticketKey(url.origin, ticket)],
    async dispatch() {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const result = await fetch(url.href, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticket }), redirect: 'error', signal: controller.signal,
        });
        if (!result.ok) console.warn('[chat-push] dispatch', result.status);
      } catch {
        console.warn('[chat-push] dispatch unavailable');
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
