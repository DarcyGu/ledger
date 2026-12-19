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

export const ticketKey = (ticket: string) => 'ledger:push:ticket:' + ticket;

// EdgeOne Cloud Functions see an internal origin that changes per deployment,
// so the public origin must come from the browser's Origin header.
export function publicOrigin(request: Request): string {
  const origin = request.headers.get('origin');
  if (origin) {
    try { return new URL(origin).origin; } catch { /* fall through */ }
  }
  return new URL(request.url).origin;
}

export function chatPushJob(ctx: EdgeRequestContext, room: string) {
  const url = new URL('/api/internal/chat-push', ctx.request.url);
  const origin = publicOrigin(ctx.request);
  const ticket = crypto.randomUUID();
  return {
    keys: [room + ':push', ticketKey(ticket)],
    async dispatch() {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const result = await fetch(url.href, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticket, origin }), redirect: 'error', signal: controller.signal,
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
