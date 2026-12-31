import { writeBills } from './ledgerMonths.ts';
import { makeChatQuote } from '../../src/utils/chatQuote.ts';
import type { ChatQuote } from '../../src/types/expense.ts';
import { assetKey, chatStore, modelMedia, stickersKey, validMediaId, type StoredAsset } from './chatMedia.ts';
import { mediaLabel, type MediaKind } from '../../src/types/chatMedia.ts';
import {
  authenticateUpstashRequest, authorizeRoom, chatReadKey, chatRoomKey, decodeChatMessages, expensesHashKey,
  jsonResponse, petQueueKeys, petRoomKey, readEnv, redisCmd, sessionKey, sessionLookup, sha256Hex, userKeyById,
  validateChatMessagePayload, validateExpensePayload, type ChatMessageRecord, type EdgeRequestContext, type UpstashConfig, type UpstashEnv,
} from './upstashLedger.ts';
import { broadcastSupabaseEvents, extractClientId, getTopicsForUserAndPartner, getUserRealtimeTopic, runInBackground } from './supabaseRealtime.ts';
import { DEFAULT_AUD_CNY_RATE } from '../../src/utils/currency.ts';
import { fetchLiveFxRate } from '../api/fx/aud-cny.ts';
import { computePetLevel, petSenderId, sanitizeSharedPetState } from './petConfig.ts';
import { addressPet, isExplicitBookingCommand, ledgerSenderId, localDay, parsePetBooking, PET_IDLE_MS, type PetEntry } from './petChatIntent.ts';
import {
  askPetTurns, emptyPeriodSummaries, formatPeriodStat, getPeriodBounds, maskSensitiveText,
  type PetAnswer, type LedgerQueryInput, type PeriodStat, type PeriodSummaries, type RecentBill,
} from './petChatAI.ts';
import { chatPushJob, queueChatPush } from './chatPush.ts';
import { actionGuidance } from './petChatPolicy.ts';
import { petModelKey } from './petDaily.ts';
import { getRuntimeConfig } from './runtimeConfigStore.ts';

const readPair = authorizeRoom + `
  if ARGV[3] == '' then return {'ok', me.username, partner.username, room} end
  -- Resolve the source in the authorized room. The client never supplies its contents.
  local function matches(raw)
    if not raw or not string.find(raw, ARGV[3], 1, true) then return false end
    local ok, m = pcall(cjson.decode, raw)
    return ok and type(m) == 'table' and m.id == ARGV[3]
  end
  if ARGV[4] ~= '' then
    local raw = redis.call('LINDEX', KEYS[5], tonumber(ARGV[4]))
    if matches(raw) then return {'ok', me.username, partner.username, room, raw} end
  end
  -- Older realtime clients and rolling deployments can lack a position.
  for _, raw in ipairs(redis.call('LRANGE', KEYS[5], -200, -1)) do
    if matches(raw) then return {'ok', me.username, partner.username, room, raw} end
  end
  return {'missing_quote'}
`;

// IDs stay in the queue until their answers and memory changes commit together.
// A short-lived lease serializes workers, even across different edge nodes.
const checkReply = authorizeRoom + `
  if redis.call('HEXISTS', KEYS[7], ARGV[3]) == 1 then
    if redis.call('EXISTS', KEYS[6]) == 0 then
      return {'wake', me.username, partner.username}
    end
    return {'pending'}
  end
  local failure = redis.call('HGET', KEYS[8], ARGV[3])
  if failure then return {'failed', failure} end
  local matching = {}
  for _, raw in ipairs(redis.call('LRANGE', KEYS[5], -100, -1)) do
    if string.find(raw, ARGV[3], 1, true) then
      local ok, row = pcall(cjson.decode, raw)
      if ok and row.replyTo == ARGV[3] and (row.senderId == ARGV[4] or row.senderId == ARGV[5]) then
        table.insert(matching, row)
      end
    end
  end
  if #matching > 0 then
    return {'done', cjson.encode(matching)}
  end
  return {'stale'}
`;

export async function getPetReply(cfg: UpstashConfig, request: Request, query: URLSearchParams, ctx?: EdgeRequestContext) {
  const lookup = await sessionLookup(request);
  if (!lookup) return denied('unauthorized');
  const uid = lookup.hint || request.headers.get('x-ledger-user');
  const pid = query.get('partnerId');
  const id = query.get('replyTo');
  if (!uid || !pid || !id || !/^[\w-]{1,64}$/.test(uid) || !/^[\w-]{1,64}$/.test(pid) ||
      !/^msg-[\da-f-]{36}$/.test(id)) return jsonResponse({ error: '无效的消息' }, 400);
  const room = chatRoomKey(uid, pid);
  const [state, raw, partnerName] = await redisCmd<string[]>(cfg, 'EVAL', checkReply, 8, sessionKey(lookup.tokenHash),
    userKeyById(uid), userKeyById(pid), petRoomKey(uid, pid), room, room + ':pending', ...petQueueKeys(room).slice(1),
    uid, pid, id, petSenderId(uid, pid), ledgerSenderId(uid, pid));
  if (state === 'wake') {
    // Recover an interrupted dispatch or expired worker. The signed wakeup
    // cannot add a turn or supply its text. Only Redis supplies queued inputs.
    if (ctx) runInBackground(ctx, () => dispatchPetReply(cfg, ctx, {
      tokenHash: lookup.tokenHash, me: { id: uid, username: raw }, partner: { id: pid, username: partnerName },
      input: { id, senderId: uid, senderName: raw, isMine: true, createdAt: new Date().toISOString() },
      question: '', day: new Date().toISOString().slice(0, 10),
    }));
    return jsonResponse({ state: 'pending', reply: null, replies: [] }, 200);
  }
  if (state === 'unauthorized' || state === 'unpaired') return denied(state);
  if (state === 'failed') {
    return jsonResponse({ state, ...(raw ? { reason: raw } : {}), reply: null, replies: [] }, 200);
  }
  let parsed: unknown = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
  const list = Array.isArray(parsed)
    ? parsed.map((item: Record<string, unknown>) => ({ ...item, isMine: false }))
    : parsed ? [{ ...(parsed as Record<string, unknown>), isMine: false }] : [];
  return jsonResponse({
    state,
    reply: list[0] ?? null,
    replies: list,
  }, 200);
}

// Anchor the divider to the last committed row. Don't append a chat message,
// change a read cursor or enqueue a push for a room control.
const exitPetChat = authorizeRoom + `
  if room == '' then return {'changed'} end
  local tail = redis.call('LINDEX', KEYS[5], -1)
  if not tail then return {'changed'} end
  local id = cjson.decode(tail).id
  local exits = KEYS[5] .. ':pet-exits'
  if redis.call('ZSCORE', exits, id) then return {'already', id} end
  if redis.call('GET', KEYS[6]) ~= ARGV[3] then return {'stale'} end
  redis.call('ZADD', exits, redis.call('LLEN', KEYS[5]) - 1, id)
  redis.call('DEL', KEYS[6], KEYS[7], KEYS[8], KEYS[9])
  return {'ok', id}
`;

// The room session is extended by human messages only. The same Redis
// transaction stores the message, optional expense, receipt and retry token.
const send = authorizeRoom + queueChatPush + writeBills + `
  local prior = redis.call('GET', KEYS[8])
  if prior then return {'replay', prior} end
  if room ~= '' and cjson.decode(room).name ~= ARGV[3] then return {'changed'} end
  if room == '' and ARGV[3] ~= '' then return {'changed'} end
  local data = cjson.decode(ARGV[4])
  local active = room ~= '' and (data.mentioned or tonumber(redis.call('GET', KEYS[6]) or '0') > data.now)
  local talk = active and data.talk
  local receipt = data.bookingReceipt or (talk and data.talkReceipt) or nil
  local item = data.message
  local asset
  if data.mediaId then
    local rawAsset = redis.call('HGET', KEYS[14], data.mediaId)
    if not rawAsset then return {'missing_media'} end
    asset = cjson.decode(rawAsset)
    item.media = asset.media
    if data.mediaKind == 'sticker' then
      if item.media.kind == 'voice' or not redis.call('LPOS', KEYS[15], data.mediaId) then return {'missing_media'} end
      item.media.kind = 'sticker'
    elseif item.media.kind ~= data.mediaKind or asset.owner ~= ARGV[1] then
      return {'missing_media'}
    end
    redis.call('HSET', KEYS[5] .. ':media', data.mediaId, rawAsset)
  end
  if active and data.stop then
    redis.call('DEL', KEYS[6], KEYS[7], KEYS[12], KEYS[13])
    item.petUntil = 0
  elseif active then
    item.petUntil = data.untilMs
    redis.call('SET', KEYS[6], data.untilMs, 'PX', data.idle)
    if talk and not receipt then
      item.petPending = true
      local quotedAsset = nil
      local quotedDescription = nil
      if item.quote and item.quote.media then
        local id = item.quote.media.id
        quotedDescription = redis.call('HGET', KEYS[5] .. ':descriptions', id) or nil
        if not asset and not quotedDescription then
          local stored = redis.call('HGET', KEYS[5] .. ':media', id)
          if stored then quotedAsset = cjson.decode(stored) end
        end
      end
      redis.call('RPUSH', KEYS[12], item.id)
      redis.call('HSET', KEYS[13], item.id, cjson.encode({
        id=item.id, senderId=item.senderId, createdAt=item.createdAt, question=data.question, asset=asset or quotedAsset,
        quote=item.quote, quotedDescription=quotedDescription, isQuotedAsset=quotedAsset ~= nil,
        day=data.day, sessionKey=KEYS[1], petName=ARGV[3], origin=data.origin
      }))
      redis.call('PEXPIRE', KEYS[12], data.idle)
      redis.call('PEXPIRE', KEYS[13], data.idle)
    end
  end
  local res = {message=item, digest=data.digest}
  if item.petPending and redis.call('EXISTS', KEYS[7]) == 1 then res.busy = true end
  if data.bookingReceipt then
    if data.expenses then
      local date = data.expenses[1].date
      local fields, deletes = {}, {}
      for _, expense in ipairs(data.expenses) do
        table.insert(fields, expense.id)
        table.insert(fields, cjson.encode(expense))
      end
      for _, raw in ipairs(redis.call('HVALS', KEYS[9])) do
        if string.find(raw, date, 1, true) then
          local ok, entry = pcall(cjson.decode, raw)
          if ok and entry.date == date and entry.title == '无消费' and entry.amount == 0 then
            table.insert(deletes, entry.id)
          end
        end
      end
      writeBills(KEYS[9], fields, deletes, item.id)
      res.expenses = data.expenses
    end
    res.reply = data.bookingReceipt
  elseif talk and data.talkReceipt then
    if data.clear then
      redis.call('DEL', KEYS[10], KEYS[7], KEYS[12], KEYS[13])
      redis.call('HSET', KEYS[10], '_cutoff', data.now)
    end
    res.reply = data.talkReceipt
  end
  if data.bookingReceipt then item.quiet = true end
  item.position = redis.call('LLEN', KEYS[5])
  redis.call('RPUSH', KEYS[5], cjson.encode(item))
  item.quiet = nil
  if res.reply then
    res.reply.position = item.position + 1
    redis.call('RPUSH', KEYS[5], cjson.encode(res.reply))
  end
  if data.now > (tonumber(redis.call('GET', KEYS[11])) or 0) then
    redis.call('SET', KEYS[11], data.now)
    redis.call('SET', KEYS[11] .. ':iso', item.createdAt)
  end
  local saved = cjson.encode(res)
  redis.call('SET', KEYS[8], saved, 'EX', 86400)
  if data.bookingReceipt then return {'ok', saved, 0} end
  return {'ok', saved, queuePush((res.reply or item).createdAt, ARGV[1])}
`;

// Pull the recent 15 entries and exact period totals in one Lua pass, off the POST path.
const readContext = authorizeRoom + `
  if room == '' or redis.call('GET', KEYS[6]) ~= ARGV[3] then return {'stale'} end
  local function scan(key)
    local rows = {}
    local sums = { {0,0,0}, {0,0,0}, {0,0,0}, {0,0,0}, {0,0,0}, {0,0,0} }
    local function add(idx, isAud, cents)
      sums[idx][1] = sums[idx][1] + 1
      if isAud then sums[idx][3] = sums[idx][3] + cents
      else sums[idx][2] = sums[idx][2] + cents end
    end
    for _, raw in ipairs(redis.call('HVALS', key)) do
      local ok, b = pcall(cjson.decode, raw)
      if ok and type(b) == 'table' and type(b.date) == 'string' and b.date <= ARGV[4] then
        local amt = tonumber(b.amount)
        local title = type(b.title) == 'string' and b.title or ''
        if title == '无消费' and amt == 0 then
          if b.date == ARGV[5] then sums[1][4] = 1 end
          if b.date == ARGV[6] then sums[2][4] = 1 end
        elseif amt and amt > 0 then
          local cents = math.floor(amt * 100 + 0.5)
          local isAud = b.currency == 'AUD'
          if b.date == ARGV[5] then add(1, isAud, cents) end
          if b.date == ARGV[6] then add(2, isAud, cents) end
          if b.date >= ARGV[7] and b.date <= ARGV[8] then add(3, isAud, cents) end
          if string.sub(b.date, 1, 7) == ARGV[9] then add(4, isAud, cents) end
          if string.sub(b.date, 1, 7) == ARGV[10] then add(5, isAud, cents) end
          if string.sub(b.date, 1, 4) == ARGV[11] then add(6, isAud, cents) end
        end
        local created = type(b.createdAt) == 'string' and b.createdAt or ''
        local rank = b.date .. created
        local i = #rows
        while i > 0 and rows[i].rank < rank do i = i - 1 end
        if i < 15 then
          table.insert(rows, i + 1, { rank = rank, raw = raw })
          rows[16] = nil
        end
      end
    end
    for i, r in ipairs(rows) do rows[i] = r.raw end
    return { rows, sums }
  end
  local aData = scan(KEYS[7])
  local bData = scan(KEYS[8])
  local recent = redis.call('LRANGE',KEYS[5],-80,-1)
  local descriptions = {}
  for _, raw in ipairs(recent) do
    if string.find(raw, '"media":', 1, true) then
      local ok, msg = pcall(cjson.decode, raw)
      if ok and type(msg.media) == 'table' and msg.media.id then
        descriptions[msg.media.id] = redis.call('HGET', KEYS[5] .. ':descriptions', msg.media.id) or nil
      end
    end
  end
  return {'ok', room, recent, aData[1], bData[1],
    redis.call('HVALS',KEYS[9]), redis.call('HVALS',KEYS[10]),
    redis.call('HGET',KEYS[9],'_cutoff') or '0', redis.call('HGET',KEYS[10],'_cutoff') or '0',
    aData[2], bData[2], redis.call('HVALS',KEYS[11]), redis.call('HKEYS',KEYS[12]), cjson.encode(descriptions)}
`;

const queryLedgerLua = authorizeRoom + `
  if room == '' or redis.call('GET', KEYS[5]) ~= ARGV[3] then return {'stale'} end
  local function aggregate(key)
    local count, cnyCents, audCents = 0, 0, 0
    local items = {}
    local maxItem = ''
    local maxCents = -1
    local kw = string.lower(ARGV[7])
    for _, raw in ipairs(redis.call('HVALS', key)) do
      local ok, b = pcall(cjson.decode, raw)
      if ok and type(b) == 'table' and type(b.date) == 'string' and b.date >= ARGV[5] and b.date <= ARGV[6] then
        local amt = tonumber(b.amount)
        local title = type(b.title) == 'string' and b.title or ''
        if amt and amt > 0 and not (title == '无消费' and amt == 0) then
          if kw == '' or string.find(string.lower(title), kw, 1, true) then
            local cents = math.floor(amt * 100 + 0.5)
            local isAud = b.currency == 'AUD'
            count = count + 1
            if isAud then audCents = audCents + cents else cnyCents = cnyCents + cents end
            if cents > maxCents then
              maxCents = cents
              maxItem = raw
            end
            local created = type(b.createdAt) == 'string' and b.createdAt or ''
            local rank = b.date .. created
            local i = #items
            while i > 0 and items[i].rank < rank do i = i - 1 end
            if i < 12 then
              table.insert(items, i + 1, { rank = rank, raw = raw })
              items[13] = nil
            end
          end
        end
      end
    end
    for i, r in ipairs(items) do items[i] = r.raw end
    return { count, cnyCents, audCents, items, maxItem }
  end
  local aRes = (ARGV[4] == 'me' or ARGV[4] == 'both') and aggregate(KEYS[6]) or {0, 0, 0, {}, ''}
  local bRes = (ARGV[4] == 'partner' or ARGV[4] == 'both') and aggregate(KEYS[7]) or {0, 0, 0, {}, ''}
  return {'ok', aRes, bRes}
`;

type QueuedTurn = {
  quote?: ChatQuote;
  isQuotedAsset?: boolean;
  quotedDescription?: string;
  asset?: StoredAsset;
  id: string;
  senderId: string;
  createdAt: string;
  question: string;
  day: string;
  sessionKey: string;
  petName: string;
  origin?: string;
};

// Group only matching local dates so that "today" is correct on either side
// of midnight. The batch size bounds one Gemini call, never the number of bubbles.
const claimTurns = authorizeRoom + `
  if room == '' or redis.call('EXISTS', KEYS[5]) == 1 then return {'idle'} end
  local turns = {}
  local day = nil
  while #turns < 6 do
    local id = redis.call('LINDEX', KEYS[6], #turns)
    if not id then break end
    local raw = redis.call('HGET', KEYS[7], id)
    local turn = raw and cjson.decode(raw)
    local auth = turn and redis.call('GET', turn.sessionKey)
    local sender = turn and (turn.senderId == me.id and me or partner)
    if not validSession(auth, sender) or sender.id ~= turn.senderId or turn.petName ~= cjson.decode(room).name then
      if #turns > 0 then break end
      redis.call('LPOP', KEYS[6])
      redis.call('HDEL', KEYS[7], id)
    else
      if day and day ~= turn.day then break end
      -- Keep text tools available and bound the audio transcription/output budget.
      if #turns > 0 then
        local prior = turns[1].asset
        if (turn.asset ~= nil) ~= (prior ~= nil) then break end
        if prior and (prior.media.kind == 'voice' or turn.asset.media.kind == 'voice' or #turns >= 4) then break end
      end
      day = turn.day
      table.insert(turns, turn)
    end
  end
  if #turns == 0 then return {'idle'} end
  redis.call('SET', KEYS[5], ARGV[3], 'EX', 40)
  return {'ok', cjson.encode(turns), me.username, partner.username}
`;

// Commit only the claimed FIFO prefix. Later arrivals remain queued. A stopped
// chat, lost lease or duplicate Cloud Function cannot publish an old result.
const commitReply = authorizeRoom + queueChatPush + `
  if room == '' or redis.call('GET',KEYS[6]) ~= ARGV[3] then return {'stale'} end
  if cjson.decode(room).name ~= ARGV[4] then return {'stale'} end
  local answers = cjson.decode(ARGV[5])
  for i, answer in ipairs(answers) do
    if redis.call('LINDEX', KEYS[10], i-1) ~= answer.id then return {'stale'} end
    local turn = cjson.decode(redis.call('HGET', KEYS[11], answer.id))
    local auth = redis.call('GET', turn.sessionKey)
    local sender = turn.senderId == me.id and me or partner
    if sender.id ~= turn.senderId or not validSession(auth, sender) then return {'stale'} end
  end
  local function archive(target)
    if target == 'partner' then return KEYS[8] end
    if target == 'shared' then return KEYS[9] end
    return KEYS[7]
  end
  local latest
  local start = redis.call('LLEN', KEYS[5])
  local position = start
  for _, answer in ipairs(answers) do
    if answer.mediaId and answer.description then
      redis.call('HSETNX', KEYS[5] .. ':descriptions', answer.mediaId, answer.description)
    end
    for _, rem in ipairs(answer.forgetTopics) do
      redis.call('HDEL', archive(rem.target), rem.topic)
    end
    for _, fact in ipairs(answer.facts) do
      local row = cjson.encode({topic=fact.topic, quote=fact.quote, at=fact.at, sourceId=answer.senderId})
      redis.call('HSET', archive(fact.target), fact.topic, row)
    end
    for _, msg in ipairs(answer.messages) do
      msg.position = position
      position = redis.call('RPUSH', KEYS[5], cjson.encode(msg))
      latest = msg.createdAt
    end
    if answer.failure then
      redis.call('HSET', KEYS[12], answer.id, answer.failure)
      redis.call('EXPIRE', KEYS[12], 120)
    end
    redis.call('LPOP', KEYS[10])
    redis.call('HDEL', KEYS[11], answer.id)
  end
  redis.call('DEL',KEYS[6])
  return {'ok', redis.call('LLEN', KEYS[10]), latest and queuePush(latest) or 0, start}
`;

type Person = { id: string; username: string };
type Saved = {
  digest: string;
  busy?: boolean;
  message: ChatMessageRecord;
  reply?: ChatMessageRecord;
  expenses?: (PetEntry & { id: string; date: string; createdAt: string })[];
};
type LuaSums = number[][];
type LuaAggregate = [number, number, number, string[], string];

let cachedChatRate: { value: number; expiresAt: number } | null = null;

async function resolveChatRate(needLive: boolean): Promise<number> {
  if (!needLive) return DEFAULT_AUD_CNY_RATE;
  const now = Date.now();
  if (cachedChatRate && cachedChatRate.expiresAt > now) {
    return cachedChatRate.value;
  }
  const fxPromise = fetchLiveFxRate().then(live => {
    if (live?.rate) {
      cachedChatRate = { value: live.rate, expiresAt: Date.now() + 10 * 60 * 1000 };
      return live.rate;
    }
    return null;
  }).catch(() => null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const quick = await Promise.race([
      fxPromise,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 900); }),
    ]);
    if (quick) return quick;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  return cachedChatRate?.value ?? DEFAULT_AUD_CNY_RATE;
}

function decodePeriodSummaries(raw?: LuaSums): PeriodSummaries {
  if (!Array.isArray(raw) || raw.length < 6) return emptyPeriodSummaries();
  const toStat = (tuple?: number[]): PeriodStat => ({
    count: Number(tuple?.[0]) || 0,
    cnyCents: Number(tuple?.[1]) || 0,
    audCents: Number(tuple?.[2]) || 0,
    ...(tuple?.[3] && !tuple[0] ? { noSpend: true } : {}),
  });
  return {
    today: toStat(raw[0]),
    yesterday: toStat(raw[1]),
    week: toStat(raw[2]),
    month: toStat(raw[3]),
    prevMonth: toStat(raw[4]),
    year: toStat(raw[5]),
  };
}

function formatQueryAggregate(agg: LuaAggregate, rate: number) {
  const count = Number(agg?.[0]) || 0;
  const cnyCents = Number(agg?.[1]) || 0;
  const audCents = Number(agg?.[2]) || 0;
  const stat = formatPeriodStat({ count, cnyCents, audCents }, rate);
  const decodeItem = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as RecentBill;
      if (!parsed || typeof parsed.title !== 'string') return null;
      return [parsed.date, maskSensitiveText(parsed.title), parsed.amount, parsed.currency || 'CNY'];
    } catch {
      return null;
    }
  };
  const items = Array.isArray(agg?.[3])
    ? agg[3].map(decodeItem).filter((row): row is [string, string, number, string] => row !== null)
    : [];
  const maxItem = typeof agg?.[4] === 'string' && agg[4] ? decodeItem(agg[4]) : null;
  return {
    ...stat,
    ...(maxItem ? { 最大单笔: maxItem } : {}),
    ...(items.length ? { 近期匹配明细: items } : {}),
  };
}

function denied(status: string) {
  return status === 'unauthorized' ? jsonResponse({ error: '请重新登录' }, 401)
    : jsonResponse({ error: '配对或宠物信息已变化，请刷新后重试' }, 409);
}

export type PetReplyPushDelivery = (origin: string, ticket: string) => Promise<unknown>;

async function generate(cfg: UpstashConfig, ctx: EdgeRequestContext, keys: string[], me: Person, partner: Person,
  turns: QueuedTurn[], lease: string, deliverPush?: PetReplyPushDelivery) {
  const { day } = turns[0];
  const input = turns[turns.length - 1];
  const prefix = keys[4];
  const facts = [prefix + ':memory:' + me.id, prefix + ':memory:' + partner.id, prefix + ':shared-memory'];
  const bounds = getPeriodBounds(day);
  const [status, raw, rawMessages, mine, theirs, own, other, cutoffA, cutoffB, rawSumA, rawSumB, shared, queuedIds, rawDescriptions] = await redisCmd<
    [string, string, string[], string[], string[], string[], string[], string, string, LuaSums, LuaSums, string[], string[], string]>(cfg,
    'EVAL', readContext, 12, ...keys, expensesHashKey(me.id), expensesHashKey(partner.id), ...facts, petQueueKeys(prefix)[1],
    // A Sydney partner can already be on the next calendar day in Beijing.
    me.id, partner.id, lease, localDay(Date.parse(input.createdAt), -840)!,
    bounds.day, bounds.yesterday, bounds.weekStart, bounds.weekEnd, bounds.thisMonth, bounds.prevMonth, bounds.thisYear);
  if (status !== 'ok') return;
  const pet = sanitizeSharedPetState(JSON.parse(raw));
  if (!pet) return;
  const decode = (rows: string[]) => rows
    .map(r => {
      try {
        return JSON.parse(r);
      } catch {
        return null;
      }
    })
    .filter(r => r && typeof r === 'object');
  const pending = new Set(queuedIds);
  const chat = decode(rawMessages).filter(m => !pending.has(m.id) && Date.parse(m.createdAt) > Math.max(+cutoffA, +cutoffB));
  const descriptions: Record<string, string> = JSON.parse(rawDescriptions || '{}');
  for (const msg of chat) {
    if (msg.media) {
      const label = mediaLabel[msg.media.kind as MediaKind];
      const description = descriptions[msg.media.id];
      msg.text = [msg.text, '[' + label + (description ? ' · ' + description : '') + ']'].filter(Boolean).join(' ');
    }
  }
  const mineBills = decode(mine);
  const theirBills = decode(theirs);
  const summaries: [PeriodSummaries, PeriodSummaries] = [
    decodePeriodSummaries(rawSumA),
    decodePeriodSummaries(rawSumB),
  ];
  const hasAud = [...mineBills, ...theirBills].some(b => b.currency === 'AUD') ||
    summaries.some(s => s.year.audCents > 0 || s.prevMonth.audCents > 0);
  let rate = await resolveChatRate(hasAud);

  const queryKeys = [...keys.slice(0, 4), keys[5], expensesHashKey(me.id), expensesHashKey(partner.id)];
  const queryLedger = async (query: LedgerQueryInput): Promise<Record<string, unknown>> => {
    const [qStatus, aAgg, bAgg] = await redisCmd<[string, LuaAggregate, LuaAggregate]>(
      cfg,
      'EVAL',
      queryLedgerLua,
      7,
      ...queryKeys,
      me.id,
      partner.id,
      lease,
      query.owner,
      query.startDate,
      query.endDate,
      query.keyword ?? '',
    );
    if (qStatus !== 'ok') {
      return { error: '聊天状态已更新，本次查询无效' };
    }
    if ((aAgg?.[2] > 0 || bAgg?.[2] > 0) && !hasAud) {
      rate = await resolveChatRate(true);
    }
    const baseMeta = {
      日期范围: `${query.startDate} ~ ${query.endDate}`,
      关键词: query.keyword || null,
      参考汇率: rate,
    };
    if (query.owner === 'me') {
      return { 查询对象: '甲方', ...baseMeta, ...formatQueryAggregate(aAgg, rate) };
    }
    if (query.owner === 'partner') {
      return { 查询对象: '乙方', ...baseMeta, ...formatQueryAggregate(bAgg, rate) };
    }
    const combinedStat = formatPeriodStat({
      count: (Number(aAgg?.[0]) || 0) + (Number(bAgg?.[0]) || 0),
      cnyCents: (Number(aAgg?.[1]) || 0) + (Number(bAgg?.[1]) || 0),
      audCents: (Number(aAgg?.[2]) || 0) + (Number(bAgg?.[2]) || 0),
    }, rate);
    return {
      查询对象: '双方',
      ...baseMeta,
      甲方: formatQueryAggregate(aAgg, rate),
      乙方: formatQueryAggregate(bAgg, rate),
      两人合并: combinedStat,
    };
  };

  let results: (PetAnswer | null)[];
  let failure = '';
  try {
    const inputs = await Promise.all(turns.map(async t => {
      const quote = t.quote && t.quotedDescription
        ? { ...t.quote, text: t.quote.text + ' · ' + t.quotedDescription } : t.quote;
      const turn = { id: t.id, senderId: t.senderId, question: t.question, at: Date.parse(t.createdAt), quote };
      if (!t.asset) return turn;
      const cached = descriptions[t.asset.media.id];
      const kind = t.quote?.media?.kind ?? t.asset.media.kind;
      const label = mediaLabel[kind];
      let inlineData;
      if (!cached) {
        try { inlineData = await modelMedia(chatStore(ctx), t.asset); }
        catch { return null; }
      }
      const attachment = { kind, inlineData, gif: t.asset.media.mime === 'image/gif' };
      if (t.isQuotedAsset) {
        if (cached) {
          return { ...turn, quote: t.quote && { ...t.quote, text: t.quote.text + ' · ' + cached } };
        }
        return { ...turn, attachment: { ...attachment, quoted: true } };
      }
      return { ...turn, question: [t.question, '[' + label + (cached ? ' · ' + cached : '') + ']'].filter(Boolean).join(' '),
        attachment };
    }));
    // Keep one missing blob from dropping other messages in the same burst.
    const available = inputs.filter(t => t !== null);
    const firstIsPartner = available[0]?.senderId === partner.id;
    const [first, second] = firstIsPartner ? [partner, me] : [me, partner];
    const runtimeConfig = await getRuntimeConfig(ctx.env);
    const replies = available.length ? await askPetTurns(petModelKey(ctx.env ?? {}), {
      pet: { ...pet, level: computePetLevel(pet.exp, runtimeConfig.pet).level }, catalog: runtimeConfig.pet.catalog,
      day, question: available[0].question, names: [first.username, second.username], ids: [first.id, second.id],
      chat, bills: firstIsPartner ? [theirBills, mineBills] : [mineBills, theirBills],
      memories: firstIsPartner ? [decode(other), decode(own)] : [decode(own), decode(other)], sharedMemories: decode(shared),
      queued: true, rate, now: Date.parse(input.createdAt), summaries: firstIsPartner ? [summaries[1], summaries[0]] : summaries, queryLedger,
      runtimeAi: {
        chatModels: runtimeConfig.ai.chatModels,
        petPersonaExtra: runtimeConfig.ai.petPersonaExtra,
      },
    }, available) : [];
    let n = 0;
    results = inputs.map(t => {
      if (t) return replies[n++];
      const text = '这条附件我没能打开，可以再发一次吗？';
      return { text, messages: [text], facts: [], forgetTopics: [] };
    });
  } catch (err) {
    failure = safeFailure(err);
    console.warn('[pet-chat]', failure);
    results = turns.map(() => null);
    // Only one quota notice per failed batch.
    if (failure === 'quota_exhausted' || failure === 'rate_limited') {
      const text = failure === 'quota_exhausted'
        ? '今天的 AI 对话额度已经用完啦，我先歇会儿，等额度恢复再找我聊吧～'
        : '这会儿 AI 限流或额度紧张，稍微等一会再喊我试试呀～';
      results[results.length - 1] = { text, messages: [text], facts: [], forgetTopics: [] };
    }
  }

  const senderId = petSenderId(me.id, partner.id);
  let timestamp = Math.max(Date.now(), ...chat.map(m => (Date.parse(m.createdAt) || 0) + 1));
  const answers = turns.map((turn, i) => {
    const result = results[i];
    return {
      id: turn.id, senderId: turn.senderId,
      mediaId: turn.asset?.media.id, description: result?.description,
      facts: result?.facts ?? [], forgetTopics: result?.forgetTopics ?? [],
      failure: result ? undefined : failure || 'invalid_output',
      messages: (result?.messages ?? []).map((text, idx) => ({
        id: 'reply:' + turn.id + (idx ? ':' + idx : ''),
        senderId, senderName: pet.name, text, replyTo: turn.id,
        createdAt: new Date(timestamp++).toISOString(),
      })),
    };
  });
  const pushOrigin = [...turns].reverse().find(turn => typeof turn.origin === 'string' && turn.origin)?.origin;
  const push = chatPushJob(ctx, prefix, pushOrigin);
  const [committed, remaining, queued, start] = await redisCmd<[string, number, number, number]>(cfg, 'EVAL', commitReply, 14,
    ...keys, ...facts, ...petQueueKeys(prefix), ...push.keys, me.id, partner.id, lease, pet.name, JSON.stringify(answers));
  if (committed !== 'ok') return;
  const messages = answers.flatMap(answer => answer.messages).map((m, i) => ({ ...m, position: start + i }));
  if (messages.length) {
    if (queued) runInBackground(ctx, () => deliverPush ? deliverPush(push.origin, push.ticket) : push.dispatch());
    await broadcastSupabaseEvents(ctx.env, {
      topics: await getTopicsForUserAndPartner(me.id, partner.id, ctx.env),
      event: 'chat:message', actorId: senderId, reason: 'pet:reply', extraPayload: { message: messages[0], messages },
    });
  }
  return { remaining, failure };
}

export async function sendRoomMessage(cfg: UpstashConfig, ctx: EdgeRequestContext, body: Record<string, unknown>) {
  const lookup = await sessionLookup(ctx.request);
  if (!lookup) return denied('unauthorized');
  let uid = lookup.hint;
  let pid = typeof body.partnerId === 'string' && /^[\w-]{1,64}$/.test(body.partnerId) ? body.partnerId : '';
  if (!uid || !pid) {
    const auth = await authenticateUpstashRequest(cfg, ctx.request);
    if (!auth) return denied('unauthorized');
    uid = auth.user.id;
    pid = auth.user.partnerId ?? '';
  }
  const expected = ctx.request.headers.get('x-ledger-user');
  if (!pid || pid === uid || (expected && expected !== uid) ||
      (body.partnerId !== undefined && body.partnerId !== pid)) return denied('unpaired');
  const base = [sessionKey(lookup.tokenHash), userKeyById(uid), userKeyById(pid), petRoomKey(uid, pid)];
  const room = chatRoomKey(uid, pid);
  if (body.action === 'exitPetChat') {
    if (!Number.isSafeInteger(body.petUntil) || Number(body.petUntil) <= 0) {
      return jsonResponse({ error: '自动回复状态无效' }, 400);
    }
    const [state, afterId] = await redisCmd<string[]>(cfg, 'EVAL', exitPetChat, 9, ...base,
      room, room + ':active', room + ':pending', ...petQueueKeys(room).slice(0, 2), uid, pid, String(body.petUntil));
    if (state === 'stale') return jsonResponse({ error: '自动回复状态已更新，请重试' }, 409);
    if (state !== 'ok' && state !== 'already') return denied(state);
    if (state === 'ok') {
      const clientId = extractClientId(ctx.request);
      runInBackground(ctx, async () => broadcastSupabaseEvents(ctx.env, {
        topics: await getTopicsForUserAndPartner(uid, pid, ctx.env),
        event: 'chat:pet-exit', actorId: uid, clientId, extraPayload: { partnerId: pid, afterId },
      }));
    }
    return jsonResponse({ afterId }, 200);
  }
  const media = body.media as { id: string; kind: MediaKind; letPetSee?: boolean } | undefined;
  if (media !== undefined && (!validMediaId(media?.id) || !['photo', 'sticker', 'voice'].includes(media.kind) || body.share)) {
    return jsonResponse({ error: '附件无效' }, 400);
  }
  const parsed = validateChatMessagePayload(body, new Set([uid, pid]), !!media);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);
  const { quoteId, quotePosition } = body;
  if ((quoteId !== undefined && (typeof quoteId !== 'string' || !quoteId || quoteId.length > 256)) ||
      (quotePosition !== undefined && (typeof quotePosition !== 'number' || !Number.isSafeInteger(quotePosition) || quotePosition < 0))) {
    return jsonResponse({ error: '引用信息无效' }, 400);
  }
  const [status, name, partnerName, raw, source] = await redisCmd<string[]>(
    cfg, 'EVAL', readPair, 5, ...base, room, uid, pid, String(quoteId ?? ''), typeof quotePosition === 'number' ? quotePosition : '');
  if (status === 'missing_quote') return jsonResponse({ error: '找不到引用的消息' }, 400);
  if (status !== 'ok') return denied(status);
  const me = { id: uid, username: name }, partner = { id: pid, username: partnerName };
  const original = source && decodeChatMessages([source], me, partner)[0];
  if (quoteId && !original) return jsonResponse({ error: '引用的消息不可用' }, 400);
  const quote = original ? makeChatQuote(original) : undefined;
  const pet = raw ? sanitizeSharedPetState(JSON.parse(raw)) : null;
  const text = parsed.text ?? '';
  const address = addressPet(text, pet?.name ?? '', partnerName);
  const toPet = !address.other && (address.mentioned || quote?.kind === 'pet');
  const stop = !address.other && !media && !!pet && /^(退出自动回复|停止自动回复|先别回复了)$/.test(address.body);
  const clear = !address.other && !media && !!pet && address.body === '清空我的记忆';
  const runtimeConfig = await getRuntimeConfig(ctx.env);
  const talk = runtimeConfig.ai.chatReplyEnabled && !!pet && !address.other && (media ? media.letPetSee === true || toPet : !!text) && !stop && !parsed.share;
  const canBook = !quote && !media && !!text && !stop && !clear && !parsed.share && !address.other && !address.mentioned;
  const explicitBooking = canBook && isExplicitBookingCommand(address.body);
  const explicitParsed = explicitBooking
    ? parsePetBooking(address.body, false, body.audMode === true) : undefined;
  const guidance = explicitParsed?.items
    ? undefined
    : (talk || explicitBooking)
      ? actionGuidance(address.body, address.mentioned && isExplicitBookingCommand(address.body), runtimeConfig.copy.guidance)
      : undefined;
  const booking = explicitParsed?.items
    ? explicitParsed
    : canBook && !guidance
      ? (explicitParsed ?? parsePetBooking(address.body, false, body.audMode === true))
      : undefined;
  const now = Date.now();
  // Allow a request sent just before local midnight to arrive just after.
  const sentAt = typeof body.sentAt === 'number' && Math.abs(now - body.sentAt) <= 120000 ? body.sentAt : now;
  const day = localDay(sentAt, body.timezoneOffset);
  const id = 'msg-' + crypto.randomUUID();
  const createdAt = new Date(now).toISOString();
  const message = {
    id, senderId: uid, createdAt, text: parsed.text, share: parsed.share ?? undefined,
    quote, directedToPartner: address.other || undefined,
  };
  const op = typeof body.operationId === 'string' && /^[\w-]{12,80}$/.test(body.operationId)
    ? body.operationId : id;
  const digest = await sha256Hex(JSON.stringify([
    text, parsed.share, body.audMode, body.timezoneOffset,
    ...(media ? [media.id, media.kind, !!media.letPetSee] : []),
    ...(quote ? [quote.id] : []),
  ]));
  const items = booking?.items;
  const valid = items && day && items.every(item => validateExpensePayload({ ...item, date: day }).ok);
  const expenses = valid ? items.map((item, i) => ({
    id: 'exp-' + crypto.randomUUID(), ...item, date: day, createdAt: new Date(now + i).toISOString(),
  })) : undefined;
  const bookingError = booking?.error ?? (items && !valid ? '这次没记账，请确认设备时间和金额后再试。' : undefined);
  const bookingNotice = bookingError ?? (explicitBooking ? (guidance ?? '这次没记账。请在「记账」后面加上消费名称和金额，比如「记账 鸡排11 奶茶8」。') : undefined);
  const makeReceipt = (replyText: string, source: 'ledger' | 'pet') => ({
    id: 'reply:' + id, replyTo: id,
    senderId: source === 'ledger' ? ledgerSenderId(uid, pid) : petSenderId(uid, pid),
    senderName: source === 'ledger' ? '快捷记账' : pet?.name,
    createdAt: new Date(now + 1).toISOString(),
    text: replyText,
    share: source === 'ledger' && expenses?.length === 1 ? { kind: 'expense', ownerId: uid, ownerName: name, ...items![0], date: day } : undefined,
    petBatch: source === 'ledger' && expenses && expenses.length > 1 ? { ownerId: uid, ownerName: name, date: day, items } : undefined,
  });
  const bookingReceipt = expenses
    ? makeReceipt(name + ' · 已记 ' + expenses.length + ' 笔', 'ledger')
    : bookingNotice
      ? makeReceipt(bookingNotice, 'ledger')
      : undefined;
  const talkReceipt = !bookingReceipt && talk && (clear || guidance)
    ? makeReceipt(clear ? '已经清空了我对' + name + '的长期记忆。' : guidance!, 'pet')
    : undefined;
  const pending = room + ':pending';
  const push = chatPushJob(ctx, room);
  const [state, saved, queued] = await redisCmd<[string, string, number]>(cfg, 'EVAL', send, 17, ...base, room, room + ':active', pending,
    room + ':op:' + uid + ':' + op, expensesHashKey(uid), room + ':memory:' + uid, chatReadKey(uid, pid), ...petQueueKeys(room).slice(0, 2),
    assetKey(uid), stickersKey(uid), ...push.keys,
    uid, pid, pet?.name ?? '', JSON.stringify({
      message, mediaId: media?.id, mediaKind: media?.kind, digest, now, untilMs: now + PET_IDLE_MS, idle: PET_IDLE_MS, mentioned: toPet,
      stop, talk, expenses, clear, bookingReceipt, talkReceipt, question: address.body, day: day ?? createdAt.slice(0, 10),
      origin: push.origin,
    }));
  if (state === 'missing_media') return jsonResponse({ error: '附件不存在，请重新选择' }, 400);
  if (state !== 'ok' && state !== 'replay') return denied(state);
  const result: Saved = JSON.parse(saved);
  if (digest !== result.digest) return jsonResponse({ error: '请重新发送这条消息' }, 409);
  const sent = { ...result.message, senderName: name };
  if (state === 'ok') {
    if (queued) runInBackground(ctx, push.dispatch);
    const clientId = extractClientId(ctx.request);
    runInBackground(ctx, async () => {
      const topics = await getTopicsForUserAndPartner(me.id, partner.id, ctx.env);
      await Promise.all([
        ...[sent, result.reply].map(m => m && broadcastSupabaseEvents(ctx.env, {
          topics, event: 'chat:message', actorId: m.senderId, clientId, reason: 'chat:send', extraPayload: { message: m },
        })),
        result.expenses && broadcastSupabaseEvents(ctx.env, {
          topics, event: 'ledger:changed', actorId: me.id, clientId, reason: 'expense:create',
        }),
        broadcastSupabaseEvents(ctx.env, {
          topics: [await getUserRealtimeTopic(me.id, ctx.env)], event: 'chat:read', actorId: me.id,
          clientId, reason: 'chat:send', extraPayload: { partnerId: partner.id, lastReadAt: now },
        }),
      ]);
    });
    if (sent.petPending && !result.busy) runInBackground(ctx, async () => {
      const job: PetReplyJobPayload = {
        tokenHash: lookup.tokenHash,
        me,
        partner,
        input: sent,
        question: address.body,
        day: day ?? createdAt.slice(0, 10),
      };
      await dispatchPetReply(cfg, ctx, job);
    });
  }
  const recorded = result.expenses?.map(item => ({ ...item, ownerName: name, userId: uid, isMine: true }));
  return jsonResponse({
    message: { ...sent, isMine: true },
    reply: result.reply ? { ...result.reply, isMine: false } : undefined,
    expense: recorded?.length === 1 ? recorded[0] : undefined,
    expenses: recorded && recorded.length > 1 ? recorded : undefined,
  }, 201);
}

export interface PetReplyJobPayload {
  tokenHash: string;
  me: Person;
  partner: Person;
  input: ChatMessageRecord;
  question: string;
  day: string;
}

const PET_REPLY_TS_HEADER = 'x-pet-reply-ts';
const PET_REPLY_SIG_HEADER = 'x-pet-reply-sig';
const PET_REPLY_MAX_SKEW_MS = 2 * 60 * 1000;
const PET_REPLY_DISPATCH_TIMEOUT_MS = 32_000;
const SAFE_ERROR_CODE_RE = /^(http_\d+|missing_key|location_unsupported|invalid_output|incomplete|timeout|network_error|quota_exhausted|rate_limited)$/;

function petReplySigningSecret(env?: UpstashEnv): string {
  return readEnv(env, 'SESSION_SECRET') || readEnv(env, 'UPSTASH_REDIS_REST_TOKEN');
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function safeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function canonicalPetReplyMessage(ts: string, job: Pick<PetReplyJobPayload, 'me' | 'partner' | 'input' | 'tokenHash'>): string {
  return `${ts}:${job.me.id}:${job.partner.id}:${job.input.id}:${job.tokenHash}`;
}

export async function signPetReplyRequest(
  env: UpstashEnv | undefined,
  job: Pick<PetReplyJobPayload, 'me' | 'partner' | 'input' | 'tokenHash'>,
  ts = String(Date.now()),
): Promise<{ ts: string; sig: string } | null> {
  const secret = petReplySigningSecret(env);
  if (!secret) return null;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(canonicalPetReplyMessage(ts, job)));
  return { ts, sig: bytesToHex(new Uint8Array(digest)) };
}

export async function verifyPetReplyRequest(
  env: UpstashEnv | undefined,
  headers: Headers,
  job: Pick<PetReplyJobPayload, 'me' | 'partner' | 'input' | 'tokenHash'>,
  nowMs = Date.now(),
): Promise<boolean> {
  const ts = headers.get(PET_REPLY_TS_HEADER)?.trim() ?? '';
  const sig = headers.get(PET_REPLY_SIG_HEADER)?.trim() ?? '';
  if (!/^\d{13}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(nowMs - tsNum) > PET_REPLY_MAX_SKEW_MS) return false;
  const expected = await signPetReplyRequest(env, job, ts);
  return Boolean(expected && safeEqualString(sig, expected.sig));
}

export function validatePetReplyJobPayload(raw: unknown): PetReplyJobPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const tokenHash = typeof obj.tokenHash === 'string' && /^[0-9a-f]{64}$/.test(obj.tokenHash) ? obj.tokenHash : '';
  const me = obj.me as Record<string, unknown> | undefined;
  const partner = obj.partner as Record<string, unknown> | undefined;
  const input = obj.input as Record<string, unknown> | undefined;
  const question = typeof obj.question === 'string' ? obj.question.slice(0, 500) : null;
  const day = typeof obj.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.day) ? obj.day : '';
  if (!tokenHash || !day || question === null || !me || !partner || !input) return null;
  const meId = typeof me.id === 'string' && /^[\w-]{1,64}$/.test(me.id) ? me.id : '';
  const meName = typeof me.username === 'string' && me.username.trim() ? me.username.slice(0, 64) : '';
  const pId = typeof partner.id === 'string' && /^[\w-]{1,64}$/.test(partner.id) ? partner.id : '';
  const pName = typeof partner.username === 'string' && partner.username.trim() ? partner.username.slice(0, 64) : '';
  const msgId = typeof input.id === 'string' && /^msg-[\da-f-]{36}$/.test(input.id) ? input.id : '';
  const createdAt = typeof input.createdAt === 'string' && Number.isFinite(Date.parse(input.createdAt)) ? input.createdAt : '';
  if (!meId || !meName || !pId || !pName || meId === pId || !msgId || !createdAt) return null;
  return {
    tokenHash,
    me: { id: meId, username: meName },
    partner: { id: pId, username: pName },
    input: {
      id: msgId,
      senderId: meId,
      senderName: meName,
      isMine: false,
      text: typeof input.text === 'string' ? input.text.slice(0, 500) : undefined,
      createdAt,
    },
    question,
    day,
  };
}

function safeFailure(error: unknown) {
  const code = error instanceof Error ? error.message : '';
  return SAFE_ERROR_CODE_RE.test(code) ? code : 'request_failed';
}

export async function runPetReplyJob(
  cfg: UpstashConfig,
  ctx: EdgeRequestContext,
  job: PetReplyJobPayload,
  options?: { deliverPush?: PetReplyPushDelivery },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const room = chatRoomKey(job.me.id, job.partner.id);
  const pending = room + ':pending';
  const petKey = petRoomKey(job.me.id, job.partner.id);
  const [queue, entries] = petQueueKeys(room);
  const started = Date.now();
  let reason = '';
  try {
    // Each job is just a wakeup. Always take the oldest inputs from Redis,
    // even if the two Cloud Function requests arrived in reverse order.
    while (true) {
      const lease = crypto.randomUUID();
      const [state, raw, name, otherName] = await redisCmd<string[]>(cfg, 'EVAL', claimTurns, 7,
        sessionKey(job.tokenHash), userKeyById(job.me.id), userKeyById(job.partner.id), petKey,
        pending, queue, entries, job.me.id, job.partner.id, lease);
      if (state !== 'ok') break;
      const turns = JSON.parse(raw) as QueuedTurn[];
      const people = [{ id: job.me.id, username: name }, { id: job.partner.id, username: otherName }];
      if (people[0].id !== turns[0].senderId) people.reverse();
      const [me, partner] = people;
      const keys = [turns[0].sessionKey, userKeyById(me.id), userKeyById(partner.id), petKey, room, pending];
      const result = await generate(cfg, ctx, keys, me, partner, turns, lease, options?.deliverPush);
      if (!result) break;
      if (result.failure) reason = result.failure;
      if (!result.remaining) break;
      // Leave room for a complete Gemini call within the 120s Cloud Function.
      if (Date.now() - started > 80_000 && !shouldRunPetReplyLocally(new URL(ctx.request.url))) {
        await dispatchPetReply(cfg, ctx, job);
        break;
      }
    }
    return reason ? { ok: false, reason } : { ok: true };
  } catch (error) {
    const code = safeFailure(error);
    console.warn('[pet-chat]', code);
    // Leave uncommitted turns for lease recovery. A late transport error
    // must never overwrite a newer worker or an already published answer.
    return { ok: false, reason: code };
  }
}

function shouldRunPetReplyLocally(url: URL): boolean {
  return url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname.endsWith('.invalid');
}

async function dispatchPetReply(cfg: UpstashConfig, ctx: EdgeRequestContext, job: PetReplyJobPayload): Promise<void> {
  const cloudUrl = new URL('/api/internal/pet-reply', ctx.request.url);
  if (shouldRunPetReplyLocally(cloudUrl)) {
    await runPetReplyJob(cfg, ctx, job);
    return;
  }
  const signed = await signPetReplyRequest(ctx.env, job);
  if (!signed) {
    await runPetReplyJob(cfg, ctx, job);
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PET_REPLY_DISPATCH_TIMEOUT_MS);
  try {
    const resp = await fetch(cloudUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-requested-with': 'fetch',
        [PET_REPLY_TS_HEADER]: signed.ts,
        [PET_REPLY_SIG_HEADER]: signed.sig,
      },
      body: JSON.stringify(job),
      signal: controller.signal,
    });
    if (resp.status === 404 || resp.status === 405) {
      console.warn('[pet-chat] cloud function unavailable, falling back', resp.status);
      await runPetReplyJob(cfg, ctx, job);
      return;
    }
    if (!resp.ok) {
      const safeCode = `http_${resp.status}`;
      console.warn('[pet-chat] cloud dispatch failed', safeCode);
      await runPetReplyJob(cfg, ctx, job);
      return;
    }
    const contentType = resp.headers.get('content-type') ?? '';
    let payload: unknown = null;
    if (contentType.includes('application/json')) {
      payload = await resp.json().catch(() => null);
    }
    if (!payload || typeof payload !== 'object' || typeof (payload as { ok?: unknown }).ok !== 'boolean') {
      console.warn('[pet-chat] cloud function returned non-json payload, falling back', resp.status, contentType);
      await runPetReplyJob(cfg, ctx, job);
      return;
    }
  } catch (err) {
    const safeCode = controller.signal.aborted ? 'timeout' : 'network_error';
    console.warn('[pet-chat] cloud dispatch error', safeCode, err instanceof Error ? err.name : '');
    if (!controller.signal.aborted) await runPetReplyJob(cfg, ctx, job);
  } finally {
    clearTimeout(timer);
  }
}
