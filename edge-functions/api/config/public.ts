import { jsonResponse, type EdgeRequestContext } from '../../_lib/upstashLedger.ts';
import { getPublicRuntimeConfig } from '../../_lib/runtimeConfig.ts';
import { getRuntimeConfig } from '../../_lib/runtimeConfigStore.ts';

export async function onRequestGet(context: EdgeRequestContext): Promise<Response> {
  try {
    const config = await getRuntimeConfig(context.env, { forceRefresh: true });
    return jsonResponse(getPublicRuntimeConfig(config));
  } catch {
    return jsonResponse({ error: '读取配置失败，请稍后重试' }, 503);
  }
}
