import { CHAT_PAGE_SIZE, CHAT_BATCH_SIZE, type ChatCursor, type ChatQuery } from '../../src/types/chatHistory.ts';
import { canPreviewDaily } from './digestPreview.ts';
import {
  authorizePair, chatReadKey, chatRoomKey, decodeChatMessages, jsonResponse, redisCmd,
  sessionKey, sessionLookup, userKeyById, type UpstashConfig,
} from './upstashLedger.ts';

// Pair checks, read receipt and the range all belong to the same Redis snapshot.
// Use append positions, since a batch can contain equal or out-of-order timestamps.
const readPage = authorizePair + `
  local total = redis.call('LLEN', KEYS[4])
  local seen = tonumber(redis.call('GET', KEYS[5])) or 0
  local size = tonumber(ARGV[3])
  local cap = ${CHAT_BATCH_SIZE}
  local finish = total
  if ARGV[4] ~= '' then finish = math.max(0, math.min(total, tonumber(ARGV[4]))) end
  local start = math.max(0, finish - size)
  if ARGV[5] ~= '' then
    start = math.min(total, math.max(0, tonumber(ARGV[5])))
    finish = math.min(total, start + cap)
  end

  local function timestamp(raw)
    if not raw then return '' end
    local ok, m = pcall(cjson.decode, raw)
    if ok and type(m) == 'table' and type(m.createdAt) == 'string' then return m.createdAt end
    return ''
  end
  local previous = ''
  if ARGV[6] ~= '' and start > 0 then
    previous = timestamp(redis.call('LINDEX', KEYS[4], start - 1))
    -- Legacy receipts have only milliseconds. The device can supply the ISO
    -- equivalent for comparison with the message timestamps in that case.
    local cutoff = tonumber(ARGV[6]) >= seen and ARGV[7] or redis.call('GET', KEYS[5] .. ':iso')
    if cutoff and previous > cutoff then
      local lo = math.max(0, finish - cap)
      local older = redis.call('LRANGE', KEYS[4], lo, start - 1)
      for i = #older, 1, -1 do
        if timestamp(older[i]) <= cutoff then break end
        start = start - 1
      end
      previous = start > 0 and timestamp(redis.call('LINDEX', KEYS[4], start - 1)) or ''
    end
  end
  local rows = {}
  if start < finish then rows = redis.call('LRANGE', KEYS[4], start, finish - 1) end
  -- An exit after the already downloaded tail does not advance the cursor.
  local first = ARGV[5] ~= '' and start - 1 or start
  local exits = redis.call('ZRANGEBYSCORE', KEYS[4] .. ':pet-exits', first, finish - 1)
  return {'ok', me.username, partner.username, seen, start, finish, total, previous, rows, me.nickname or '', partner.nickname or '', exits}
`;

function integer(value: string | null) {
  if (value === null) return undefined;
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
}

export function parseChatQuery(query: URLSearchParams): ChatQuery | null {
  const before = integer(query.get('before'));
  const after = integer(query.get('after'));
  const readAt = integer(query.get('readAt'));
  if ([before, after, readAt].some(Number.isNaN) || (readAt ?? 0) > 8640000000000000 ||
      (after !== undefined && (before !== undefined || readAt !== undefined))) {
    return null;
  }
  return { before, after, readAt };
}

export async function readChatPage(cfg: UpstashConfig, request: Request, query: URLSearchParams) {
  const lookup = await sessionLookup(request);
  const expected = request.headers.get('x-ledger-user');
  const uid = lookup?.hint || expected;
  if (!lookup || !uid || (expected && expected !== uid)) return jsonResponse({ error: '请先登录' }, 401);
  const pid = query.get('partnerId');
  const params = parseChatQuery(query);
  if (!params || !pid || !/^[\w-]{1,64}$/.test(pid) || !/^[\w-]{1,64}$/.test(uid)) {
    return jsonResponse({ error: '聊天记录参数无效' }, 400);
  }
  const { before, after, readAt } = params;
  const room = chatRoomKey(uid, pid);
  const [status, username, partnerName, lastReadAt, start, end, total, previous, rows, nickname, partnerNickname, petExitIds] =
    await redisCmd<[string, string, string, number, number, number, number, string, string[], string, string, string[]]>(
      cfg, 'EVAL', readPage, 5, sessionKey(lookup.tokenHash), userKeyById(uid), userKeyById(pid),
      room, chatReadKey(uid, pid), uid, pid, CHAT_PAGE_SIZE,
      before ?? '', after ?? '', readAt ?? '', readAt === undefined ? '' : new Date(readAt).toISOString(),
    );
  if (status === 'unauthorized') return jsonResponse({ error: '请先登录' }, 401);
  if (status !== 'ok') return jsonResponse({ error: '请先绑定双人共享账号' }, 400);
  const partner = { id: pid, username: partnerName, ...(partnerNickname ? { nickname: partnerNickname } : {}) };
  const page: ChatCursor = {
    before: start > 0 ? start : null,
    after: end,
    moreAfter: after !== undefined && end < total,
    moreUnread: readAt !== undefined && start > 0 && Date.parse(previous) > Math.max(lastReadAt, readAt),
  };
  return jsonResponse({
    messages: decodeChatMessages(rows, { id: uid, username, nickname }, partner, start),
    partner, page, lastReadAt, petExitIds, canPreviewDigest: canPreviewDaily(request, username, partnerName),
  }, 200);
}
