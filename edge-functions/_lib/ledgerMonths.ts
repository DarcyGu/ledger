import { MAX_MONTHS, type LedgerRequest, type OwnerCalendar } from '../../src/types/ledgerWindow.ts';

export function requestedMonths(request: Request, scope?: string): LedgerRequest | undefined {
  const raw = request.headers.get('x-ledger-window');
  if (!raw) return;
  try {
    const input = JSON.parse(raw);
    if (!Array.isArray(input.months) || !input.months.length || input.months.length > MAX_MONTHS ||
        !input.months.every((m: unknown) => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m))) return;
    return { months: [...new Set<string>(input.months)], known: input.scope === scope ? input.known : undefined };
  } catch { return; }
}

export function indexKeys(base: string) {
  return [base + ':dates', base + ':calendar', base + ':changes'];
}

// Canonical hash values are never copied into the index. A date score points
// to a hash field. The calendar stores just two integers per historical month.
const indexing = `
  local function indexDate(dates, cal, id, date, changes)
    local old = redis.call('ZSCORE', dates, id)
    if old then old = string.format('%08d',tonumber(old)) end
    local new = date and string.gsub(date, '-', '')
    if new then redis.call('ZADD', dates, new, id)
    else redis.call('ZREM', dates, id) end
    local function mark(score, present)
      local m = string.sub(score,1,4)..'-'..string.sub(score,5,6)
      local day = tonumber(string.sub(score,7,8))
      if day >= 1 and day <= 31 then
        local flag = 2 ^ (day - 1)
        local mask = tonumber(redis.call('HGET',cal,m) or '0')
        local recorded = math.floor(mask / flag) % 2 == 1
        if recorded ~= present then
          redis.call('HSET',cal,m,mask + (present and flag or -flag))
        end
      end
      if changes then
        if not changes[m] then changes[m] = {} end
        changes[m][id] = true
      end
    end
    if old and old ~= new then
      mark(old, redis.call('ZCOUNT',dates,old,old) > 0)
    end
    if new then mark(new, true) end
  end
`;

// Called from the same Redis transaction as every write, including chat.
// Track one operation per month. A client further behind gets a full month.
export const writeBills = indexing + `
  local function writeBills(base, fields, deletes, nonce)
    local dates, cal, journal = base..':dates', base..':calendar', base..':changes'
    if redis.call('HLEN',base) == 0 and redis.call('HEXISTS',cal,'epoch') == 0 then
      redis.call('HSET',cal,'epoch',nonce)
    end
    local changes = {}
    local building = redis.call('HEXISTS',cal,'cursor') == 1
    local function beforeWrite(id)
      -- An old entry may not have been visited by HSCAN yet. Track its
      -- original date so a move/delete invalidates the source month too.
      if not building or redis.call('ZSCORE',dates,id) then return end
      local raw = redis.call('HGET',base,id)
      if not raw then return end
      local ok, row = pcall(cjson.decode,raw)
      if ok and type(row)=='table' and type(row.date)=='string' and
         string.match(row.date,'^%d%d%d%d%-%d%d%-%d%d$') then
        indexDate(dates,cal,id,row.date)
      end
    end
    for _,id in ipairs(deletes) do
      beforeWrite(id)
      redis.call('HDEL',base,id)
      indexDate(dates,cal,id,nil,changes)
    end
    for i=1,#fields,2 do
      local id, raw = fields[i], fields[i+1]
      local date = cjson.decode(raw).date
      beforeWrite(id)
      redis.call('HSET',base,id,raw)
      indexDate(dates,cal,id,date,changes)
    end
    for m,changed in pairs(changes) do
      local ids = {}
      for id in pairs(changed) do table.insert(ids,id) end
      redis.call('HINCRBY',cal,'v'..m,1)
      if #ids <= 64 then redis.call('HSET',journal,m,cjson.encode(ids))
      else redis.call('HDEL',journal,m) end
    end
  end
`;

export function expenseMutation(base: string, fields: string[], remove?: string): [string, ...string[]] {
  return ['EVAL', writeBills + `
    local nonce, remove = ARGV[1], ARGV[2]
    table.remove(ARGV,1)
    table.remove(ARGV,1)
    writeBills(KEYS[1], ARGV, remove ~= '' and {remove} or {}, nonce)
    return 1
  `, '1', base, crypto.randomUUID(), remove ?? '', ...fields];
}

// Bounded, resumable backfill. Each batch reads the authoritative values and
// indexes them atomically. Concurrent writes maintain the same index. Neither
// the scan nor a restart ever changes the source hash.
export const backfillMonths = indexing + `
  local base, dates, cal, journal = unpack(KEYS)
  local cursor = redis.call('HGET',cal,'cursor')
  if not cursor then
    if redis.call('HEXISTS',cal,'epoch') == 1 and
       redis.call('ZCARD',dates) == redis.call('HLEN',base) then return 0 end
    redis.call('DEL',dates,cal,journal)
    redis.call('HSET',cal,'epoch',ARGV[1],'cursor','0')
    cursor = '0'
  end
  local page = redis.call('HSCAN',base,cursor,'COUNT',256)
  for i=1,#page[2],2 do
    local ok, row = pcall(cjson.decode, page[2][i+1])
    if ok and type(row)=='table' and type(row.date)=='string' and
       string.match(row.date,'^%d%d%d%d%-%d%d%-%d%d$') then
      indexDate(dates,cal,page[2][i],row.date)
    end
  end
  if page[1] == '0' then redis.call('HDEL',cal,'cursor') return 0 end
  redis.call('HSET',cal,'cursor',page[1])
  return 1
`;

const readMonths = `
  local base, dates, cal, journal = unpack(KEYS)
  local epoch = redis.call('HGET',cal,'epoch')
  local count = redis.call('HLEN',base)
  local function cold()
    -- The first response and the finished index share a generation. Concurrent
    -- writes advance the same revisions while HSCAN runs in the background.
    if redis.call('HEXISTS',cal,'cursor') == 0 then
      redis.call('DEL',dates,cal,journal)
      redis.call('HSET',cal,'epoch',ARGV[3],'cursor','0')
    end
    return {'cold',redis.call('HGETALL',base),redis.call('HGETALL',cal)}
  end
  if not epoch and count == 0 then return {'empty'} end
  if not epoch or redis.call('HEXISTS',cal,'cursor') == 1 or redis.call('ZCARD',dates) ~= count then
    return cold()
  end
  local known = cjson.decode(ARGV[2])
  local rows, patches = {}, {}
  for _,m in ipairs(cjson.decode(ARGV[1])) do
    local key = string.gsub(m,'-','')
    local rev = tonumber(redis.call('HGET',cal,'v'..m) or '0')
    local since = known.epoch == epoch and known.revisions[m]
    local ids
    if since == rev then
      patches[m] = {}
      ids = {}
    elseif since and since + 1 == rev then
      local last = redis.call('HGET',journal,m)
      if last then
        patches[m] = cjson.decode(last)
        ids = {}
        for _,id in ipairs(patches[m]) do
          local score = redis.call('ZSCORE',dates,id)
          if score and string.sub(score,1,6) == key then table.insert(ids,id) end
        end
      end
    end
    if not ids then ids = redis.call('ZRANGEBYSCORE',dates,key..'00',key..'99') end
    for i=1,#ids,256 do
      local batch = redis.call('HMGET',base,unpack(ids,i,math.min(i+255,#ids)))
      for j,raw in ipairs(batch) do
        if not raw then return cold() end
        table.insert(rows,ids[i+j-1])
        table.insert(rows,raw)
      end
    end
  end
  return {'ok',rows,redis.call('HGETALL',cal),cjson.encode(patches)}
`;

export function expenseRead(base: string, uid: string, window?: LedgerRequest) {
  if (!window) return ['HGETALL', base];
  const known = window.known?.[uid];
  const revisions: Record<string, number> = {};
  for (const m of window.months) {
    const n = known?.revisions?.[m];
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) revisions[m] = n;
  }
  return ['EVAL', readMonths, 4, base, ...indexKeys(base), JSON.stringify(window.months),
    JSON.stringify({ epoch: typeof known?.epoch === 'string' ? known.epoch : '', revisions }), crypto.randomUUID()];
}

export function unpackMonths<T extends { date: string }>(
  raw: unknown, window: LedgerRequest | undefined, parse: (values: unknown) => T[], migrate: () => void,
): { rows: T[]; calendar?: OwnerCalendar } {
  if (!window) return { rows: parse(raw) };
  if (!Array.isArray(raw)) throw Error('Invalid month response');
  const [status, values, meta, journal] = raw;
  const calendar: OwnerCalendar = { epoch: status, days: {}, revisions: {}, patches: {} };
  if (status === 'empty') return { calendar, rows: [] };
  if ((status !== 'ok' && status !== 'cold') || !Array.isArray(meta)) throw Error('Invalid month metadata');
  for (let i = 0; i < meta.length; i += 2) {
    const key = meta[i];
    if (key === 'epoch') calendar.epoch = meta[i + 1];
    else if (key.startsWith('v')) calendar.revisions[key.slice(1)] = Number(meta[i + 1]);
    else if (status === 'ok') calendar.days[key] = Number(meta[i + 1]);
  }
  if (status === 'cold') {
    migrate();
    const rows = parse(values);
    for (const row of rows) {
      const month = row.date.slice(0, 7);
      calendar.days[month] = (calendar.days[month] ?? 0) | (1 << (Number(row.date.slice(8)) - 1));
    }
    return { calendar, rows: rows.filter(row => window.months.includes(row.date.slice(0, 7))) };
  }
  for (const [m, ids] of Object.entries(JSON.parse(journal))) {
    calendar.patches[m] = Array.isArray(ids) ? ids : []; // Lua encodes empty tables as {}.
  }
  return { calendar, rows: parse(values) };
}
