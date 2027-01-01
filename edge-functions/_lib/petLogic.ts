import {
  DEFAULT_PET_RULES, STORED_PET_RULES, defaultItem, listedItem,
  MAX_ACTION_HISTORY,
  setTaskProgress,
  petMenu,
  shiftUtcDateKey,
  isDailyTask,
  TASK_REWARDS,
  PET_CATALOG,
  PET_CATALOG_MAP,
  PET_CATEGORIES,
  buildPetCatalogLookup,
  equippedPetItems,
  ownsPetItem,
  placePetItem,
  computePetLevel,
  createInitialSharedPetState,
  isAllowedYesterdayKey,
  normalizePetName,
  parsePetBudget,
  type PetCatalogItem,
  type PetCoinLedgerEntry,
  type PetLastAction,
  type SharedPetState,
} from './petConfig.ts';
import { localDay } from './petChatIntent.ts';

function buildCoinEntryId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `coin-${globalThis.crypto.randomUUID()}`;
  }
  return `coin-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// The short activity feed is independent of the permanent coin ledger.
// Refuse to persist a new balance without its matching receipt.
export function assertPetCoinChange(before: number, after: number, entries?: PetCoinLedgerEntry | PetCoinLedgerEntry[]) {
  let balance = before;
  for (const entry of Array.isArray(entries) ? entries : entries ? [entries] : []) {
    if (!Number.isSafeInteger(entry.balanceAfter) || entry.balanceAfter < 0 || !entry.delta ||
        entry.balanceBefore !== balance || entry.balanceAfter - balance !== entry.delta) {
      throw new Error('金币变动与流水不一致，未保存小窝');
    }
    balance = entry.balanceAfter;
  }
  if (balance !== after) {
    throw new Error('金币变动与流水不一致，未保存小窝');
  }
}

function buildActionHistory(
  existingPet: SharedPetState,
  action: PetLastAction,
): { lastAction: PetLastAction; actionHistory: PetLastAction[] } {
  const prevHistory =
    Array.isArray(existingPet.actionHistory) && existingPet.actionHistory.length > 0
      ? existingPet.actionHistory
      : existingPet.lastAction
        ? [existingPet.lastAction]
        : [];
  return {
    lastAction: action,
    actionHistory: [action, ...prevHistory].slice(0, MAX_ACTION_HISTORY),
  };
}

export interface PetActorInfo {
  id: string;
  username: string;
}

export interface PetExpenseInput {
  date: string;
  title: string;
  amount: number;
  currency?: 'CNY' | 'AUD';
}

export type PetMutationResult<T extends object = object> =
  | ({ ok: true; pet: SharedPetState } & T)
  | { ok: false; status: number; error: string };

export function applyAdoptPet(
  existingPet: SharedPetState | null,
  actor: PetActorInfo,
  partner: PetActorInfo,
  rawName: unknown,
  rawPartnerDailyBudget: unknown,
  rules = DEFAULT_PET_RULES,
): PetMutationResult {
  if (existingPet) {
    return { ok: false, status: 409, error: '你们已经领养过暹罗猫了' };
  }
  const name = normalizePetName(rawName, rules);
  if (!name) {
    return { ok: false, status: 400, error: `请填写 1 到 ${rules.maxPetNameLength} 字的暹罗猫昵称` };
  }
  const partnerDailyBudget = parsePetBudget(rawPartnerDailyBudget, rules);
  if (partnerDailyBudget === null) {
    return {
      ok: false,
      status: 400,
      error: `请为 ${partner.username} 设定 ${rules.minDailyBudgetCny} 到 ${rules.maxDailyBudgetCny} 元的每日预算`,
    };
  }
  const pet = createInitialSharedPetState({
    name,
    actorId: actor.id,
    actorName: actor.username,
    partnerId: partner.id,
    partnerDailyBudget,
  });
  return { ok: true, pet };
}

export function applyClaimYesterdayCoins(
  existingPet: SharedPetState | null,
  actor: PetActorInfo,
  userExpenses: PetExpenseInput[],
  params: {
    yesterdayKey: string;
    todayKey?: string;
    audToCnyRate?: number;
  },
): PetMutationResult<{
  earnedCoins: number;
  budgetCny: number;
  spentCny: number;
  yesterdayKey: string;
  coinEntry: PetCoinLedgerEntry;
}> {
  if (!existingPet) {
    return { ok: false, status: 404, error: '请先领养一只暹罗猫' };
  }

  const dateCheck = isAllowedYesterdayKey(params.yesterdayKey, params.todayKey);
  if (!dateCheck.ok) {
    return { ok: false, status: 400, error: dateCheck.error };
  }

  const claimedList = existingPet.claimedDaysByUser[actor.id] ?? [];
  if (claimedList.includes(params.yesterdayKey)) {
    return { ok: false, status: 409, error: '今日已领取过昨日结算金币' };
  }

  const yesterdayItems = userExpenses.filter(
    (item) => item.date === params.yesterdayKey,
  );
  if (yesterdayItems.length === 0) {
    return {
      ok: false,
      status: 400,
      error: '昨日无记账或「无消费」打卡，暂不可结算金币',
    };
  }

  const safeRate =
    typeof params.audToCnyRate === 'number' &&
    Number.isFinite(params.audToCnyRate) &&
    params.audToCnyRate > 1 &&
    params.audToCnyRate < 20
      ? params.audToCnyRate
      : 4.7;

  let spentSum = 0;
  for (const item of yesterdayItems) {
    const isNoSpend =
      item.title.trim() === '无消费' && Math.round(item.amount * 100) === 0;
    if (isNoSpend) continue;
    const cnyVal =
      item.currency === 'AUD'
        ? Math.round(item.amount * safeRate * 100) / 100
        : Math.round(item.amount * 100) / 100;
    spentSum += cnyVal;
  }
  const spentCny = Math.round(spentSum * 100) / 100;
  const budgetCny = parsePetBudget(existingPet.budgetsByUser[actor.id], STORED_PET_RULES);
  if (budgetCny === null) {
    return {
      ok: false,
      status: 400,
      error: '对方尚未为你设定每日预算，暂无法结算昨日金币',
    };
  }
  const earnedCoins = Math.max(0, Math.floor(budgetCny - spentCny));

  if (earnedCoins <= 0) {
    return {
      ok: false,
      status: 400,
      error: '昨日消费已达到或超过预算，今日暂无结算金币',
    };
  }

  const nowIso = new Date().toISOString();
  const nextClaimed = Array.from(new Set([...claimedList, params.yesterdayKey]))
    .sort()
    .slice(-90);
  const nextBalance = existingPet.coins + earnedCoins;

  const nextPet: SharedPetState = {
    ...existingPet,
    coins: nextBalance,
    claimedDaysByUser: {
      ...existingPet.claimedDaysByUser,
      [actor.id]: nextClaimed,
    },
    lastClaimByUser: {
      ...existingPet.lastClaimByUser,
      [actor.id]: {
        date: params.yesterdayKey,
        coins: earnedCoins,
        budget: budgetCny,
        spent: spentCny,
        claimedAt: nowIso,
      },
    },
    ...buildActionHistory(existingPet, {
      actorId: actor.id,
      actorName: actor.username,
      summary: '领取了昨日结算',
      reward: earnedCoins,
      createdAt: nowIso,
    }),
  };

  const coinEntry: PetCoinLedgerEntry = {
    id: buildCoinEntryId(),
    type: 'claim',
    actorId: actor.id,
    actorName: actor.username,
    delta: earnedCoins,
    balanceBefore: existingPet.coins,
    balanceAfter: nextBalance,
    summary: `领取 ${params.yesterdayKey} 结算金币`,
    dateKey: params.yesterdayKey,
    createdAt: nowIso,
  };

  return {
    ok: true,
    pet: nextPet,
    earnedCoins,
    budgetCny,
    spentCny,
    yesterdayKey: params.yesterdayKey,
    coinEntry,
  };
}

export interface FeedParams {
  foodId?: unknown;
  mode?: unknown;
  expectedCost?: unknown;
  timezoneOffset?: unknown;
  todayKey?: unknown;
}

export function applyFeedPet(
  existingPet: SharedPetState | null,
  actor: PetActorInfo,
  params?: FeedParams,
  rules = DEFAULT_PET_RULES,
): PetMutationResult<{
  feedCount: number;
  spentCoins: number;
  gainedExp: number;
  leveledUp: boolean;
  coinEntry: PetCoinLedgerEntry;
}> {
  if (!existingPet) {
    return { ok: false, status: 404, error: '请先领养一只暹罗猫' };
  }
  // Clients predating the menu send only the base price.
  const foodId = params?.foodId === undefined ? 'kibble' : params.foodId;
  const food = petMenu(rules).find(item => item.id === foodId);
  if (!food) return { ok: false, status: 400, error: '请选择可用的食物' };
  if ((params?.foodId !== undefined || params?.expectedCost !== undefined) && params?.expectedCost !== food.cost) {
    return { ok: false, status: 409, error: '喂食价格已变化，请重新确认' };
  }
  if (params?.mode !== undefined && params.mode !== 'once') {
    return { ok: false, status: 400, error: '每次只能喂一份食物' };
  }
  const now = Date.now();
  const day = localDay(now, params?.timezoneOffset ?? 0);
  if (!day || (params?.todayKey !== undefined && day !== params.todayKey)) {
    return { ok: false, status: 409, error: '日期已变化，请刷新后重试' };
  }
  if (existingPet.coins < food.cost) {
    return {
      ok: false,
      status: 400,
      error: `金币不足，投喂需要 ${food.cost} 金币`,
    };
  }

  const feedCount = 1;
  const spentCoins = food.cost;
  const gainedExp = food.exp;

  const nextExp = existingPet.exp + gainedExp;
  const levelInfo = computePetLevel(nextExp, rules);
  const leveledUp = levelInfo.level > existingPet.level;
  const nowIso = new Date(now).toISOString();
  const nextBalance = existingPet.coins - spentCoins;

  const first = !existingPet.dailyTasksByUser?.[actor.id]?.[day]?.feed;
  const previous = existingPet.actionHistory[0];
  const elapsed = previous ? now - Date.parse(previous.createdAt) : Infinity;
  // Older activities have no price snapshot. Never charge them at today's rate.
  const merge = previous?.actorId === actor.id && previous.dateKey === day &&
    previous.foodId === food.id && previous.feedCount && previous.spentCoins && elapsed >= 0 && elapsed < 60_000;
  const count = merge ? (previous.feedCount ?? 0) + 1 : 1;
  const action: PetLastAction = {
    ...(merge ? previous : {}),
    actorId: actor.id, actorName: actor.username, createdAt: nowIso,
    dateKey: day, feedCount: count, foodId: food.id,
    spentCoins: spentCoins + (merge ? previous.spentCoins ?? 0 : 0),
    ...(first ? { taskId: 'feed' } : {}),
    summary: `给${existingPet.name}喂了${count > 1 ? count + '份' : ''}${food.name}`,
  };

  const nextPet: SharedPetState = {
    ...(first ? setTaskProgress(existingPet, actor.id, day, { feed: 'done' }) : existingPet),
    coins: nextBalance,
    exp: nextExp,
    level: levelInfo.level,
    totalFeeds: existingPet.totalFeeds + feedCount,
    lastFeedByUser: {
      ...existingPet.lastFeedByUser,
      [actor.id]: { foodId: food.id, createdAt: nowIso },
    },
    ...(merge
      ? { lastAction: action, actionHistory: [action, ...existingPet.actionHistory.slice(1)] }
      : buildActionHistory(existingPet, action)),
  };

  const coinEntry: PetCoinLedgerEntry = {
    id: buildCoinEntryId(),
    type: 'feed',
    actorId: actor.id,
    actorName: actor.username,
    feedCount,
    delta: -spentCoins,
    balanceBefore: existingPet.coins,
    balanceAfter: nextBalance,
    foodId: food.id,
    summary: `投喂 1 份${food.name}`,
    dateKey: day,
    createdAt: nowIso,
  };

  return {
    ok: true,
    pet: nextPet,
    feedCount,
    spentCoins,
    gainedExp,
    leveledUp,
    coinEntry,
  };
}

// Only the authenticated actor's own records are supplied. The client chooses
// which rewards to collect, never the amount, account or completion status.
export function applyPetTasks(
  existing: SharedPetState | null,
  actor: PetActorInfo,
  expenses: PetExpenseInput[],
  input: Record<string, unknown>,
  defaultRate = 4.7,
): PetMutationResult<{ earnedCoins: number; coinEntries: PetCoinLedgerEntry[] }> {
  if (!existing) return { ok: false, status: 404, error: '请先领养一只暹罗猫' };
  const now = Date.now();
  const day = localDay(now, input.timezoneOffset);
  if (!day || day !== input.todayKey) return { ok: false, status: 409, error: '日期已变化，请刷新后重试' };
  const { op, rewards } = input;
  const progress = existing.dailyTasksByUser?.[actor.id]?.[day] ?? {};
  const createdAt = new Date(now).toISOString();
  if (op === 'touch' || op === 'record') {
    if (progress[op]) return { ok: false, status: 409, error: '今天已完成这项任务' };
    const bill = expenses.find(e => e.date === day);
    if (op === 'record' && !bill) return { ok: false, status: 400, error: '今天还没有记账' };
    const summary = op === 'touch' ? `摸了摸${existing.name}`
      : bill?.title.trim() === '无消费' && bill.amount === 0 ? '完成了无消费打卡' : '完成了今日记账';
    const pet = {
      ...setTaskProgress(existing, actor.id, day, { [op]: 'done' }),
      ...buildActionHistory(existing, {
        actorId: actor.id, actorName: actor.username, summary, createdAt, taskId: op, dateKey: day,
      }),
    };
    return { ok: true, pet, coinEntries: [], earnedCoins: 0 };
  }
  if (op !== 'claim' || !Array.isArray(rewards) || !rewards.length || rewards.length > 4 ||
      new Set(rewards).size !== rewards.length) {
    return { ok: false, status: 400, error: '请重新选择要领取的奖励' };
  }
  let pet = existing;
  const coinEntries: PetCoinLedgerEntry[] = [];
  for (const id of rewards) {
    if (id === 'yesterday') {
      const result = applyClaimYesterdayCoins(pet, actor, expenses, {
        yesterdayKey: shiftUtcDateKey(day, -1), todayKey: day,
        audToCnyRate: Number(input.audToCnyRate ?? defaultRate),
      });
      if (!result.ok) return result;
      pet = result.pet;
      coinEntries.push(result.coinEntry);
      continue;
    }
    if (!isDailyTask(id) || progress[id] !== 'done') {
      return { ok: false, status: 409, error: '任务尚未完成或奖励已领取' };
    }
    const delta = TASK_REWARDS[id];
    const balanceAfter = pet.coins + delta;
    coinEntries.push({
      id: buildCoinEntryId(), type: 'task', taskId: id, actorId: actor.id, actorName: actor.username,
      dateKey: day, createdAt, delta, balanceBefore: pet.coins, balanceAfter,
      summary: '每日任务 · ' + ({ touch: '摸猫', feed: '喂一次猫', record: '记账或无消费打卡' })[id],
    });
    // An old action may have fallen off the feed. Never resurrect it or
    // require it to exist in order to collect a completed task.
    const actionHistory = pet.actionHistory.map(a =>
      a.actorId === actor.id && a.dateKey === day && a.taskId === id ? { ...a, reward: delta } : a);
    pet = {
      ...setTaskProgress(pet, actor.id, day, { [id]: 'claimed' }),
      coins: balanceAfter, actionHistory, lastAction: actionHistory[0] ?? null,
    };
  }
  return { ok: true, pet, earnedCoins: pet.coins - existing.coins, coinEntries };
}

export function applySetPartnerBudget(
  existingPet: SharedPetState | null,
  actor: PetActorInfo,
  partner: PetActorInfo,
  params: { targetUserId: unknown; dailyBudget: unknown },
  rules = DEFAULT_PET_RULES,
): PetMutationResult {
  if (!existingPet) {
    return { ok: false, status: 404, error: '请先领养一只暹罗猫' };
  }
  const targetUserId =
    typeof params.targetUserId === 'string' ? params.targetUserId.trim() : '';
  if (!targetUserId) {
    return { ok: false, status: 400, error: '请指定要设置预算的对象' };
  }
  if (targetUserId === actor.id) {
    return {
      ok: false,
      status: 403,
      error: '只能为对方设定每日预算，不能修改自己的预算',
    };
  }
  if (targetUserId !== partner.id) {
    return { ok: false, status: 400, error: '只能为当前配对伴侣设置预算' };
  }

  const rawNum =
    typeof params.dailyBudget === 'number'
      ? params.dailyBudget
      : Number(params.dailyBudget);
  if (
    !Number.isFinite(rawNum) ||
    rawNum < rules.minDailyBudgetCny ||
    rawNum > rules.maxDailyBudgetCny
  ) {
    return {
      ok: false,
      status: 400,
      error: `每日预算需在 ${rules.minDailyBudgetCny} 到 ${rules.maxDailyBudgetCny} 元之间`,
    };
  }

  const roundedBudget = Math.round(rawNum);
  const nowIso = new Date().toISOString();

  const nextPet: SharedPetState = {
    ...existingPet,
    budgetsByUser: {
      ...existingPet.budgetsByUser,
      [partner.id]: roundedBudget,
    },
    ...buildActionHistory(existingPet, {
      actorId: actor.id,
      actorName: actor.username,
      summary: `将 ${partner.username} 的每日预算设为 ¥${roundedBudget}`,
      createdAt: nowIso,
    }),
  };

  return { ok: true, pet: nextPet };
}

export function applyUpdatePet(
  existingPet: SharedPetState | null,
  actor: PetActorInfo,
  params: { name?: unknown; itemId?: unknown; equip?: unknown; expectedPrice?: unknown },
  catalog?: readonly PetCatalogItem[],
  rules = DEFAULT_PET_RULES,
): PetMutationResult<{ coinEntry?: PetCoinLedgerEntry }> {
  if (!existingPet) {
    return { ok: false, status: 404, error: '请先领养一只暹罗猫' };
  }

  const nowIso = new Date().toISOString();

  if (params.name !== undefined) {
    const nextName = normalizePetName(params.name, rules);
    if (!nextName) {
      return { ok: false, status: 400, error: `宠物昵称需在 1 到 ${rules.maxPetNameLength} 字之间` };
    }
    const nextPet: SharedPetState = {
      ...existingPet,
      name: nextName,
      ...buildActionHistory(existingPet, {
        actorId: actor.id,
        actorName: actor.username,
        summary: `把小猫名字改为了「${nextName}」`,
        createdAt: nowIso,
      }),
    };
    return { ok: true, pet: nextPet };
  }

  if (typeof params.itemId === 'string') {
    const itemId = params.itemId.trim();
    const activeCatalog = catalog && catalog.length > 0 ? catalog : PET_CATALOG;
    const activeMap = buildPetCatalogLookup(activeCatalog, false);
    const catalogItem = activeMap.get(itemId);
    const legacyFallback = !catalogItem && existingPet.unlockedItems.includes(itemId)
      ? PET_CATALOG_MAP.get(itemId)
      : undefined;
    const item = catalogItem ?? legacyFallback;
    if (!item) {
      return { ok: false, status: 400, error: '未找到对应的装扮或家具' };
    }

    const current = equippedPetItems(existingPet, activeCatalog);
    const active = current.some(entry => entry.id === item.id);
    const buying = !ownsPetItem(existingPet, item);
    if (buying && !listedItem(item)) {
      return { ok: false, status: 400, error: '该商品已下架' };
    }
    if (buying && params.expectedPrice !== undefined && params.expectedPrice !== item.price) {
      return { ok: false, status: 409, error: '商品价格已变化，请重新确认' };
    }
    const equip = typeof params.equip === 'boolean' ? params.equip : !active;
    if (!equip && buying) return { ok: false, status: 400, error: '尚未拥有这件商品' };
    if (active === equip || (!equip && defaultItem(item))) {
      return { ok: true, pet: existingPet };
    }
    if (buying && existingPet.coins < item.price) {
      return { ok: false, status: 400, error: `金币不足，购买「${item.name}」需要 ${item.price} 金币` };
    }

    const applied = placePetItem(current, item, equip).filter(entry => !defaultItem(entry));
    const balance = existingPet.coins - (buying ? item.price : 0);
    const verb = !equip ? '收起了' : item.category === 'decor' || item.category === 'toy' ? '摆上了' : '换上了';
    const nextPet: SharedPetState = {
      ...existingPet,
      coins: balance,
      unlockedItems: equip && !defaultItem(item) && !existingPet.unlockedItems.includes(item.id) ? [...existingPet.unlockedItems, item.id] : existingPet.unlockedItems,
      equippedAccessories: applied.filter(entry => entry.category === 'accessory').map(entry => entry.id),
      equippedDecorations: applied.filter(entry => entry.category !== 'accessory').map(entry => entry.id),
      ...buildActionHistory(existingPet, {
        actorId: actor.id,
        actorName: actor.username,
        summary: buying ? `花费 ${item.price} 金币购买了「${item.name}」` : `${verb}「${item.name}」`,
        createdAt: nowIso,
      }),
    };
    if (!buying) return { ok: true, pet: nextPet };

    const coinEntry: PetCoinLedgerEntry = {
      id: buildCoinEntryId(),
      type: 'shop',
      actorId: actor.id,
      actorName: actor.username,
      itemId: item.id,
      delta: -item.price,
      balanceBefore: existingPet.coins,
      balanceAfter: balance,
      summary: `解锁${PET_CATEGORIES[item.category]}「${item.name}」`,
      createdAt: nowIso,
    };
    return { ok: true, pet: nextPet, coinEntry };
  }

  return { ok: false, status: 400, error: '请提供要更新的昵称或装扮编号' };
}
