import {
  bootstrapUpstash, getUpstashConfig, jsonResponse, type EdgeRequestContext,
} from '../_lib/upstashLedger.ts';

export async function onRequestGet(context: EdgeRequestContext) {
  const cfg = getUpstashConfig(context.env);
  if (!cfg) return jsonResponse({ error: '云端存储尚未配置' }, 503);
  try {
    return await bootstrapUpstash(cfg, context);
  } catch {
    return jsonResponse({ error: '暂时无法同步账本' }, 503);
  }
}
