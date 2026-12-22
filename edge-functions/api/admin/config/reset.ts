import {
  jsonResponse,
  readJsonBody,
  verifyMutationOrigin,
  type EdgeRequestContext,
} from '../../../_lib/upstashLedger.ts';
import {
  exportRuntimeConfigBundle,
  type RuntimeConfigSection,
} from '../../../_lib/runtimeConfig.ts';
import {
  createConfigStore,
  requireAdminResponse,
  resetRuntimeConfig,
  verifyAdminSession,
} from '../../../_lib/runtimeConfigStore.ts';

const VALID_SECTIONS = new Set<string>(['ai', 'pet', 'limits', 'copy', 'all']);

export async function onRequestPost(context: EdgeRequestContext): Promise<Response> {
  if (!verifyMutationOrigin(context.request)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }
  const store = createConfigStore(context.env);
  const session = await verifyAdminSession(context, store);
  if (!session) return requireAdminResponse();

  let body: Record<string, unknown> | null = null;
  try {
    body = (await readJsonBody(context.request)) as Record<string, unknown> | null;
  } catch {
    body = null;
  }
  const rawSection = typeof body?.section === 'string' ? body.section : 'all';
  const section = (VALID_SECTIONS.has(rawSection) ? rawSection : 'all') as RuntimeConfigSection | 'all';
  const saved = await resetRuntimeConfig(store, section);
  return jsonResponse({
    ok: true,
    config: saved,
    bundle: exportRuntimeConfigBundle(saved),
  });
}
