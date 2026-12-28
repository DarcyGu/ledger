import type { ExpenseWrite } from '../../src/types/expenseWrite.ts';
import { writeBills } from './ledgerMonths.ts';
import { expensesHashKey, redisCmd, type StoredUserRecord, type UpstashConfig } from './upstashLedger.ts';

// A timed-out request can still commit after a retry. Check its receipt, write
// the row and advance the monthly index in a single Redis round trip. On a
// replay return the current row, never revive an older version of that row.
const commit = writeBills + `
  local base, receipt = unpack(KEYS)
  local kind, id, date, raw, replacements, nonce = unpack(ARGV)
  local old = redis.call('HGET', base, id)
  if redis.call('EXISTS', receipt) == 1 or (kind == 'create' and old) then
    return {'replay', old or ''}
  end
  if old and cjson.decode(old).date ~= date then return {'conflict'} end
  if kind == 'update' and not old then return {'conflict'} end
  local fields, remove = {}, {}
  if kind == 'delete' then
    if old then table.insert(remove, id) end
  else
    local item = cjson.decode(raw)
    if old then
      item.createdAt = cjson.decode(old).createdAt or item.createdAt
      raw = cjson.encode(item)
    end
    fields = {id, raw}
    local noSpend = item.title == '无消费' and item.amount == 0
    for _,key in ipairs(cjson.decode(replacements)) do
      local prior = redis.call('HGET',base,key)
      if prior then
        local row = cjson.decode(prior)
        if row.date ~= date or (not noSpend and (row.title ~= '无消费' or row.amount ~= 0)) then
          return {'conflict'}
        end
        table.insert(remove,key)
      end
    end
  end
  writeBills(base, fields, remove, nonce)
  redis.call('SET',receipt,'1','EX',2592000)
  return {'ok',raw}
`;

export async function commitExpenseWrite(cfg: UpstashConfig, user: StoredUserRecord, op: ExpenseWrite) {
  const base = expensesHashKey(user.id);
  const raw = op.kind === 'delete' ? '' : JSON.stringify({
    id: op.id, date: op.date, title: op.item.title.trim(),
    amount: Math.round(op.item.amount * 100) / 100, currency: op.item.currency,
    createdAt: new Date().toISOString(),
  });
  const [status, result] = await redisCmd<string[]>(cfg, 'EVAL', commit, 2,
    base, base + ':write:' + op.operationId, op.kind, op.id, op.date, raw,
    JSON.stringify(op.kind === 'create' ? op.replaceIds : []), crypto.randomUUID());
  if (status === 'conflict') return null;
  if ((status !== 'ok' && status !== 'replay') || typeof result !== 'string') throw Error('Invalid receipt');
  const expense = result ? {
    ...JSON.parse(result), userId: user.id, ownerName: user.nickname || user.username, isMine: true,
  } : null;
  return { changed: status === 'ok', receipt: { operationId: op.operationId, expense } };
}
