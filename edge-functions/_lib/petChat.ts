import {
  authenticateUpstashRequest, authorizeRoom, chatReadKey, chatRoomKey, expensesHashKey,
  jsonResponse, petRoomKey, redisCmd, sessionKey, sessionLookup, sha256Hex, userKeyById,
  validateChatMessagePayload, validateExpensePayload, type ChatMessageRecord, type EdgeRequestContext, type UpstashConfig,
} from './upstashLedger.ts';
import { broadcastSupabaseEvents, extractClientId, getTopicsForUserAndPartner, getUserRealtimeTopic, runInBackground } from './supabaseRealtime.ts';
import { petSenderId, sanitizeSharedPetState } from './petConfig.ts';
import { addressPet, localDay, parsePetBooking, PET_IDLE_MS, type PetEntry } from './petChatIntent.ts';
import { askPet } from './petChatAI.ts';
import { actionGuidance } from './petChatPolicy.ts';
import { petModelKey } from './petDaily.ts';

const readPair = authorizeRoom + `
  return {'ok', me.username, partner.username, room}
`;

// Lost realtime notifications should cost one round trip and at most one
// message, even for a full room with two large profile photos.
const checkReply = authorizeRoom + `
  local current = redis.call('GET', KEYS[6])
  if current == ARGV[3] then return {'pending'} end
  if current == 'failed:' .. ARGV[3] then return {'failed'} end
  for _, raw in ipairs(redis.call('LRANGE', KEYS[5], -100, -1)) do
    if string.find(raw, ARGV[3], 1, true) then
      local ok, row = pcall(cjson.decode, raw)
      if ok and row.replyTo == ARGV[3] and row.senderId == ARGV[4] then return {'done', raw} end
    end
  end
  return {'stale'}
`;

export async function getPetReply(cfg: UpstashConfig, request: Request, query: URLSearchParams) {
  const lookup = await sessionLookup(request);
  if (!lookup) return denied('unauthorized');
  const uid = lookup.hint || request.headers.get('x-ledger-user');
  const pid = query.get('partnerId');
  const id = query.get('replyTo');
  if (!uid || !pid || !id || !/^[\w-]{1,64}$/.test(uid) || !/^[\w-]{1,64}$/.test(pid) ||
      !/^msg-[\da-f-]{36}$/.test(id)) return jsonResponse({ error: '无效的消息' }, 400);
  const room = chatRoomKey(uid, pid);
  const [state, raw] = await redisCmd<string[]>(cfg, 'EVAL', checkReply, 6, sessionKey(lookup.tokenHash),
    userKeyById(uid), userKeyById(pid), petRoomKey(uid, pid), room, room + ':pending',
    uid, pid, id, petSenderId(uid, pid));
  if (state === 'unauthorized' || state === 'unpaired') return denied(state);
  return jsonResponse({ state, reply: raw ? { ...JSON.parse(raw), isMine: false } : null }, 200);
}

// The room session is extended by human messages only. The same Redis
// transaction stores the message, optional expense, receipt and retry token.
const send = authorizeRoom + `
  local prior = redis.call('GET', KEYS[8])
  if prior then return {'replay', prior} end
  if room ~= '' and cjson.decode(room).name ~= ARGV[3] then return {'changed'} end
  if room == '' and ARGV[3] ~= '' then return {'changed'} end
  local data = cjson.decode(ARGV[4])
  local active = room ~= '' and (data.mentioned or tonumber(redis.call('GET', KEYS[6]) or '0') > data.now)
  local talk = active and data.talk
  local item = data.message
  if active and data.stop then
    redis.call('DEL', KEYS[6], KEYS[7])
    item.petUntil = 0
  elseif active then
    item.petUntil = data.untilMs
    redis.call('SET', KEYS[6], data.untilMs, 'PX', data.idle)
    if talk and not data.receipt then
      item.petPending = true
      redis.call('SET', KEYS[7], item.id, 'EX', 45)
    end
  end
  local res = {message=item, digest=data.digest}
  if talk and data.receipt then
    if data.expenses then
      local date = data.expenses[1].date
      local fields = {}
      for _, expense in ipairs(data.expenses) do
        table.insert(fields, expense.id)
        table.insert(fields, cjson.encode(expense))
      end
      for _, raw in ipairs(redis.call('HVALS', KEYS[9])) do
        if string.find(raw, date, 1, true) then
          local ok, entry = pcall(cjson.decode, raw)
          if ok and entry.date == date and entry.title == '无消费' and entry.amount == 0 then
            redis.call('HDEL', KEYS[9], entry.id)
          end
        end
      end
      redis.call('HSET', KEYS[9], unpack(fields))
      res.expenses = data.expenses
    elseif data.clear then
      redis.call('DEL', KEYS[10], KEYS[7])
      redis.call('HSET', KEYS[10], '_cutoff', data.now)
    end
    res.reply = data.receipt
  end
  redis.call('RPUSH', KEYS[5], cjson.encode(item))
  if res.reply then redis.call('RPUSH', KEYS[5], cjson.encode(res.reply)) end
  redis.call('LTRIM', KEYS[5], -200, -1)
  redis.call('SET', KEYS[11], data.now)
  local saved = cjson.encode(res)
  redis.call('SET', KEYS[8], saved, 'EX', 86400)
  return {'ok', saved}
`;

// Pull only the recent part of each ledger across the network, off the POST path.
const readContext = authorizeRoom + `
  if room == '' or redis.call('GET', KEYS[6]) ~= ARGV[3] then return {'stale'} end
  local function recent(key)
    local rows = {}
    for _, raw in ipairs(redis.call('HVALS',key)) do
      local ok, b = pcall(cjson.decode,raw)
      if ok and type(b.date)=='string' and b.date <= ARGV[4] then
        local rank = b.date .. (b.createdAt or '')
        local i = #rows
        while i > 0 and rows[i].rank < rank do i = i - 1 end
        if i < 8 then
          table.insert(rows, i+1, { rank=rank, raw=raw })
          rows[9] = nil
        end
      end
    end
    for i, r in ipairs(rows) do rows[i] = r.raw end
    return rows
  end
  return {'ok', room, redis.call('LRANGE',KEYS[5],-19,-1), recent(KEYS[7]), recent(KEYS[8]),
    redis.call('HVALS',KEYS[9]), redis.call('HVALS',KEYS[10]),
    redis.call('HGET',KEYS[9],'_cutoff') or '0', redis.call('HGET',KEYS[10],'_cutoff') or '0'}
`;

// If two people send at once, only the latest generation may publish. It
// has both messages in context. Never post after unpairing or stopping.
const commitReply = authorizeRoom + `
  if room == '' or redis.call('GET',KEYS[6]) ~= ARGV[3] then return {'stale'} end
  if cjson.decode(room).name ~= ARGV[4] then return {'stale'} end
  for _, fact in ipairs(cjson.decode(ARGV[6])) do
    redis.call('HSET',KEYS[7],fact.topic,cjson.encode(fact))
  end
  redis.call('DEL',KEYS[6])
  redis.call('RPUSH',KEYS[5],ARGV[5])
  redis.call('LTRIM',KEYS[5],-200,-1)
  return {'ok'}
`;

type Person = { id: string; username: string };
type Saved = {
  digest: string;
  message: ChatMessageRecord;
  reply?: ChatMessageRecord;
  expenses?: (PetEntry & { id: string; date: string; createdAt: string })[];
};

function denied(status: string) {
  return status === 'unauthorized' ? jsonResponse({ error: '请重新登录' }, 401)
    : jsonResponse({ error: '配对或宠物信息已变化，请刷新后重试' }, 409);
}

async function generate(cfg: UpstashConfig, ctx: EdgeRequestContext, keys: string[], me: Person, partner: Person,
  input: ChatMessageRecord, question: string, day: string) {
  const prefix = keys[4];
  const facts = [prefix + ':memory:' + me.id, prefix + ':memory:' + partner.id];
  const [status, raw, messages, mine, theirs, own, other, cutoffA, cutoffB] = await redisCmd<
    [string, string, string[], string[], string[], string[], string[], string, string]>(cfg,
    'EVAL', readContext, 10, ...keys, expensesHashKey(me.id), expensesHashKey(partner.id), ...facts,
    // A Sydney partner can already be on the next calendar day in Beijing.
    me.id, partner.id, input.id, localDay(Date.parse(input.createdAt), -840)!);
  if (status !== 'ok') return;
  const pet = sanitizeSharedPetState(JSON.parse(raw));
  if (!pet) return;
  const decode = (rows: string[]) => rows.map(r => JSON.parse(r)).filter(r => r && typeof r === 'object');
  const chat = decode(messages).filter(m => m.id !== input.id && Date.parse(m.createdAt) > Math.max(+cutoffA, +cutoffB));
  const result = await askPet(petModelKey(ctx.env ?? {}), {
    pet, day, question, names: [me.username, partner.username], ids: [me.id, partner.id],
    chat, bills: [decode(mine), decode(theirs)], memories: [decode(own), decode(other)],
  }, Date.parse(input.createdAt));
  const senderId = petSenderId(me.id, partner.id);
  const message = { senderId, senderName: pet.name, text: result.text, replyTo: input.id,
    id: 'reply:' + input.id, createdAt: new Date().toISOString() };
  const [committed] = await redisCmd<string[]>(cfg, 'EVAL', commitReply, 7, ...keys, facts[0],
    me.id, partner.id, input.id, pet.name, JSON.stringify(message), JSON.stringify(result.facts));
  if (committed !== 'ok') return;
  await broadcastSupabaseEvents(ctx.env, {
    topics: await getTopicsForUserAndPartner(me.id, partner.id, ctx.env),
    event: 'chat:message', actorId: senderId, reason: 'pet:reply', extraPayload: { message },
  });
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
  const parsed = validateChatMessagePayload(body, new Set([uid, pid]));
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);
  const base = [sessionKey(lookup.tokenHash), userKeyById(uid), userKeyById(pid), petRoomKey(uid, pid)];
  const [status, name, partnerName, raw] = await redisCmd<string[]>(cfg, 'EVAL', readPair, 4, ...base, uid, pid);
  if (status !== 'ok') return denied(status);
  const me = { id: uid, username: name }, partner = { id: pid, username: partnerName };
  const pet = raw ? sanitizeSharedPetState(JSON.parse(raw)) : null;
  const text = parsed.text ?? '';
  const address = addressPet(text, pet?.name ?? '', partnerName);
  const stop = /^(退出自动回复|停止自动回复|先别回复了)$/.test(address.body);
  const talk = !!pet && !!text && !stop && !parsed.share && (!address.other || address.mentioned);
  const guidance = talk ? actionGuidance(address.body) : undefined;
  const booking = talk && !guidance && !address.other
    ? parsePetBooking(address.body, address.mentioned, body.audMode === true) : undefined;
  const now = Date.now();
  // Allow a request sent just before local midnight to arrive just after.
  const sentAt = typeof body.sentAt === 'number' && Math.abs(now - body.sentAt) <= 120000 ? body.sentAt : now;
  const day = localDay(sentAt, body.timezoneOffset);
  const id = 'msg-' + crypto.randomUUID();
  const createdAt = new Date(now).toISOString();
  const message = { id, senderId: uid, createdAt, text: parsed.text, share: parsed.share ?? undefined };
  const op = typeof body.operationId === 'string' && /^[\w-]{12,80}$/.test(body.operationId)
    ? body.operationId : id;
  const digest = await sha256Hex(JSON.stringify([text, parsed.share, body.audMode, body.timezoneOffset]));
  const clear = address.body === '清空我的记忆';
  const items = booking?.items;
  const valid = items && day && items.every(item => validateExpensePayload({ ...item, date: day }).ok);
  const expenses = valid ? items.map((item, i) => ({
    id: 'exp-' + crypto.randomUUID(), ...item, date: day, createdAt: new Date(now + i).toISOString(),
  })) : undefined;
  const notice = guidance ?? booking?.error ?? (items && !valid ? '这次没记账，请确认设备时间和金额后再试。' : undefined);
  const receipt = expenses || clear || notice ? {
    id: 'reply:' + id, senderId: petSenderId(uid, pid), senderName: pet?.name, replyTo: id,
    createdAt: new Date(now + 1).toISOString(),
    text: notice ?? (clear ? '已经清空了我对' + name + '的长期记忆。'
      : expenses && expenses.length > 1 ? '给' + name + '记好 ' + expenses.length + ' 笔啦。' : '记在' + name + '的账上啦。'),
    share: expenses?.length === 1 ? { kind: 'expense', ownerId: uid, ownerName: name, ...items![0], date: day } : undefined,
    petBatch: expenses && expenses.length > 1 ? { ownerId: uid, ownerName: name, date: day, items } : undefined,
  } : undefined;
  const room = chatRoomKey(uid, pid);
  const pending = room + ':pending';
  const [state, saved] = await redisCmd<string[]>(cfg, 'EVAL', send, 11, ...base, room, room + ':active', pending,
    room + ':op:' + uid + ':' + op, expensesHashKey(uid), room + ':memory:' + uid, chatReadKey(uid, pid),
    uid, pid, pet?.name ?? '', JSON.stringify({
      message, digest, now, untilMs: now + PET_IDLE_MS, idle: PET_IDLE_MS, mentioned: address.mentioned,
      stop, talk, expenses, clear, receipt,
    }));
  if (state !== 'ok' && state !== 'replay') return denied(state);
  const result: Saved = JSON.parse(saved);
  if (digest !== result.digest) return jsonResponse({ error: '请重新发送这条消息' }, 409);
  const sent = { ...result.message, senderName: name };
  if (state === 'ok') {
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
    if (sent.petPending) runInBackground(ctx, async () => {
      try {
        await generate(cfg, ctx, [...base, room, pending], me, partner, sent, address.body, day ?? createdAt.slice(0, 10));
      } catch (error) {
        const code = error instanceof Error ? error.message : '';
        console.warn('[pet-chat]', /^(http_\d+|missing_key|invalid_output|incomplete)$/.test(code) ? code : 'request_failed');
        await redisCmd(cfg, 'EVAL', `
          if redis.call('GET', KEYS[1]) == ARGV[1] then
            redis.call('SET', KEYS[1], 'failed:' .. ARGV[1], 'EX', 45)
          end
          return 1
        `, 1, pending, sent.id);
      }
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
