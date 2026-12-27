import {
  expensesHashKey, petRoomKey, readEnv, redisCmd, userKeyById,
  type UpstashConfig, type UpstashEnv,
} from './upstashLedger.ts';
import { petSenderId, sanitizeSharedPetState, shiftUtcDateKey } from './petConfig.ts';
import { fetchLiveFxRate } from '../api/fx/aud-cny.ts';
import { DEFAULT_AUD_CNY_RATE } from '../../src/utils/currency.ts';
import { catComment, summarize } from './petComment.ts';
import { getRuntimeConfig } from './runtimeConfigStore.ts';

export type DigestEnv = UpstashEnv & {
  PET_DAILY_CRON_ENABLED?: string;
  PET_DAILY_MANUAL_SECRET?: string;
};

export function beijingDay(now: Date) {
  const local = new Date(now.getTime() + 8 * 3600000).toISOString();
  return { yesterday: shiftUtcDateKey(local.slice(0, 10), -1), time: local.slice(11, 16) };
}

export async function dailyRate() {
  return (await fetchLiveFxRate())?.rate ?? DEFAULT_AUD_CNY_RATE;
}

// Both users must still be paired at snapshot time AND at insertion time.
// The done marker is separate from chat history and from read cursors.
export const checkRoom = `
  local room = redis.call('GET', KEYS[1])
  local a = redis.call('GET', KEYS[2])
  local b = redis.call('GET', KEYS[3])
  if not room or not a or not b then return nil end
  a = cjson.decode(a)
  b = cjson.decode(b)
  if a.id ~= ARGV[1] or b.id ~= ARGV[2] or a.partnerId ~= b.id or b.partnerId ~= a.id then return nil end
`;

// Scheduled daily digest sends only when both partners are active and opted in.
// Omitted dailyDigestEnabled defaults to true for backward compatibility.
export const checkDailyOptIn = `
  if a.disabled == true or b.disabled == true then return nil end
  if a.dailyDigestEnabled == false or b.dailyDigestEnabled == false then return nil end
`;

// Filter by date inside Redis. Never pull either person's whole history
// or their password hash / avatar into the scheduled function.
// A scheduled snapshot has a sixth key (sent marker). A private preview has no marker.
const readDay = checkRoom + `
  if KEYS[6] then
    if redis.call('EXISTS', KEYS[6]) == 1 then return nil end
    ` + checkDailyOptIn + `
  end
  local function entries(key)
    local items = {}
    for _, raw in ipairs(redis.call('HVALS', key)) do
      if string.find(raw, ARGV[3], 1, true) then
        local ok, entry = pcall(cjson.decode, raw)
        if ok and entry.date == ARGV[3] then table.insert(items, raw) end
      end
    end
    return items
  end
  return {room, a.username, b.username, entries(KEYS[4]), entries(KEYS[5]), a.nickname or '', b.nickname or ''}
`;

export function dailyKeys(a: string, b: string, day: string) {
  const room = [petRoomKey(a, b), userKeyById(a), userKeyById(b)];
  return { room, sent: 'ledger:digest:sent:' + day + ':' + a + ':' + b };
}

type Mode = { kind: 'scheduled'; getRate: () => Promise<number> }
  | { kind: 'preview'; expectedNames: [string, string] };

export function petModelKey(env: UpstashEnv) {
  // Older deployments sometimes use GEMINI_API_KEY for an Ark token.
  const shared = readEnv(env, 'GEMINI_API_KEY');
  return readEnv(env, 'PET_GEMINI_API_KEY') ||
    (shared && (/^(AIza|AQ\.)/.test(shared) || shared.startsWith('__AISTUDIO')) ? shared : undefined);
}

export async function buildDaily(cfg: UpstashConfig, env: DigestEnv, day: string, a: string, b: string, mode: Mode) {
  const { room: roomKeys, sent } = dailyKeys(a, b, day);
  const keys = [...roomKeys, expensesHashKey(a), expensesHashKey(b)];
  if (mode.kind === 'scheduled') keys.push(sent);
  const result = await redisCmd<[string, string, string, string[], string[], string?, string?] | null>(cfg,
    'EVAL', readDay, keys.length, ...keys, a, b, day);
  if (!result) return;
  const [room, nameA, nameB, rawA, rawB, nickA, nickB] = result;
  if (mode.kind === 'preview' && (nameA !== mode.expectedNames[0] || nameB !== mode.expectedNames[1])) return;
  const getRate = mode.kind === 'scheduled' ? mode.getRate : dailyRate;
  const pet = sanitizeSharedPetState(JSON.parse(room));
  if (!pet) return;
  const bills = [rawA, rawB].map(rows => rows.map(row => JSON.parse(row)));
  const rate = bills.some(rows => rows.some(item => item.currency === 'AUD')) ? await getRate() : 1;
  const runtimeConfig = await getRuntimeConfig(env);
  if (!runtimeConfig.ai.dailyDigestEnabled && mode.kind === 'scheduled') return;
  const senderId = petSenderId(a, b);
  const key = petModelKey(env);
  const days: [ReturnType<typeof summarize>, ReturnType<typeof summarize>] = [
    summarize(day, bills[0], pet.budgetsByUser[a], rate),
    summarize(day, bills[1], pet.budgetsByUser[b], rate),
  ];
  const { text, source } = await catComment(key, day, senderId, [nickA || nameA, nickB || nameB], days, {
    model: runtimeConfig.ai.dailyModel,
    thinking: runtimeConfig.ai.dailyThinking,
  });
  const message = {
    id: senderId + ':daily:' + day, senderId, senderName: pet.name, text, createdAt: new Date().toISOString(),
  };
  return { message, source };
}
