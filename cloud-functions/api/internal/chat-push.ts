import { getUpstashConfig, type EdgeRequestContext } from '../../../edge-functions/_lib/upstashLedger.ts';
import { deliverChatPushTicket } from '../../_lib/chatPush.ts';

export async function onRequestPost({ request, env }: EdgeRequestContext) {
  const cfg = getUpstashConfig(env);
  if (!cfg) return new Response(null, { status: 503 });
  const body = await request.json().catch(() => null);
  const delivered = await deliverChatPushTicket(cfg, '', body?.ticket);
  return new Response(null, { status: delivered ? 204 : 403 });
}
