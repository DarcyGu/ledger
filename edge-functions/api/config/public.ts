import { jsonResponse, type EdgeRequestContext } from '../../_lib/upstashLedger.ts';
import { getPublicRuntimeConfig } from '../../_lib/runtimeConfig.ts';
import { getRuntimeConfig } from '../../_lib/runtimeConfigStore.ts';

export async function onRequestGet(context: EdgeRequestContext): Promise<Response> {
  const config = await getRuntimeConfig(context.env);
  return jsonResponse(getPublicRuntimeConfig(config));
}
