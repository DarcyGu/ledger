import { getRuntimeConfig } from '../../_lib/runtimeConfigStore.ts';
import {
  authenticateUpstashRequest,
  getUpstashConfig,
  jsonResponse,
  listUpstashPetCoinLedger,
  type EdgeRequestContext,
} from '../../_lib/upstashLedger.ts';

export async function onRequestGet(context: EdgeRequestContext): Promise<Response> {
  const cfg = getUpstashConfig(context.env);
  if (!cfg) {
    return jsonResponse({ error: '云端存储尚未配置' }, 503);
  }

  try {
    const [auth, { limits }] = await Promise.all([authenticateUpstashRequest(cfg, context.request), getRuntimeConfig(context.env)]);
    if (!auth) {
      return jsonResponse({ error: '请先登录' }, 401);
    }

    const url = new URL(context.request.url);
    const rawLimit = Number(url.searchParams.get('limit') || '200');
    const rawOffset = Number(url.searchParams.get('offset') || '0');
    const limit = Number.isFinite(rawLimit) ? rawLimit : 200;
    const offset = Number.isFinite(rawOffset) ? rawOffset : 0;

    const { entries, total, hasMore, partner } = await listUpstashPetCoinLedger(cfg, auth.user, {
      limit, offset, maxPageSize: limits.maxCoinLedgerPageSize,
    });
    if (!partner) {
      return jsonResponse({ error: '请先绑定双人共享账号' }, 400);
    }

    return jsonResponse({ entries, total, hasMore, partner }, 200);
  } catch (err) {
    console.error('[Edge Pet Coins GET] Error:', err);
    return jsonResponse({ error: '读取金币流水失败，请稍后重试' }, 500);
  }
}
