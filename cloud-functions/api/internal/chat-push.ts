import { getUpstashConfig, redisCmd, type EdgeRequestContext } from '../../../edge-functions/_lib/upstashLedger.ts';
import { ticketKey } from '../../../edge-functions/_lib/chatPush.ts';
import { notifyChat } from '../../_lib/chatPush.ts';

export async function onRequestPost({ request, env }: EdgeRequestContext) {
  const cfg = getUpstashConfig(env);
  if (!cfg) return new Response(null, { status: 503 });
  const body = await request.json().catch(() => null);
  const origin = typeof body?.origin === 'string' ? body.origin : new URL(request.url).origin;
  const ticket = body?.ticket;
  if (typeof ticket !== 'string' || !/^[a-f0-9-]{36}$/.test(ticket)) return new Response(null, { status: 403 });
  const raw = await redisCmd<string | null>(cfg, 'GETDEL', ticketKey(ticket));
  if (!raw) return new Response(null, { status: 403 });
  // Allow live read receipts to arrive and coalesce a burst into one notification.
  await new Promise(resolve => setTimeout(resolve, 1200));
  await notifyChat(cfg, origin, JSON.parse(raw));
  return new Response(null, { status: 204 });
}
