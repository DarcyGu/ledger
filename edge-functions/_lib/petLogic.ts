import {
  FEED_COST_COINS,
  FEED_GAIN_EXP,
  MAX_ACTION_HISTORY,
  MAX_DAILY_BUDGET_CNY,
  MIN_DAILY_BUDGET_CNY,
  PET_CATALOG_MAP,
  computePetLevel,
  createInitialSharedPetState,
  isAllowedYesterdayKey,
  normalizePetName,
  parsePetBudget,
  type PetCoinLedgerEntry,
  type PetLastAction,
  type SharedPetState,
} from './petConfig.ts';

function buildCoinEntryId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `coin-${globalThis.crypto.randomUUID()}`;
  }
  return `coin-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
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
): PetMutationResult {
  if (existingPet) {
    return { ok: false, status: 409, error: '你们已经领养过暹罗猫了' };
  }
  const name = normalizePetName(rawName);
  if (!name) {
    return { ok: false, status: 400, error: '请填写 1 到 16 字的暹罗猫昵称' };
  }
  const partnerDailyBudget = parsePetBudget(rawPartnerDailyBudget);
  if (partnerDailyBudget === null) {
    return {
      ok: false,
      status: 400,
      error: `请为 ${partner.username} 设定 ${MIN_DAILY_BUDGET_CNY} 到 ${MAX_DAILY_BUDGET_CNY} 元的每日预算`,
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
  const budgetCny = parsePetBudget(existingPet.budgetsByUser[actor.id]);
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
      summary: `领取了昨日结算 +${earnedCoins} 金币`,
      createdAt: nowIso,
    }),
  };

  const coinEntry: PetCoinLedgerEntry = {
    id: buildCoinEntryId(),
    type: 'claim',
    actorId: actor.id,
    actorName: actor.username,
    delta: earnedCoins,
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

export function applyFeedPet(
  existingPet: SharedPetState | null,
  actor: PetActorInfo,
  params?: { mode?: unknown },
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
  const maxAffordableFeeds = Math.floor(existingPet.coins / FEED_COST_COINS);
  if (maxAffordableFeeds < 1) {
    return {
      ok: false,
      status: 400,
      error: `金币不足，投喂需要 ${FEED_COST_COINS} 金币`,
    };
  }

  const isFeedAll = params?.mode === 'all';
  const feedCount = isFeedAll ? maxAffordableFeeds : 1;
  const spentCoins = feedCount * FEED_COST_COINS;
  const gainedExp = feedCount * FEED_GAIN_EXP;

  const nextExp = existingPet.exp + gainedExp;
  const levelInfo = computePetLevel(nextExp);
  const leveledUp = levelInfo.level > existingPet.level;
  const nowIso = new Date().toISOString();
  const nextBalance = existingPet.coins - spentCoins;

  const summary =
    feedCount > 1
      ? leveledUp
        ? `一键投喂了 ${feedCount} 次小鱼干，「${existingPet.name}」升到了 Lv.${levelInfo.level}`
        : `一键投喂了 ${feedCount} 次小鱼干 (+${gainedExp} 成长值)`
      : leveledUp
        ? `投喂了小鱼干，「${existingPet.name}」升到了 Lv.${levelInfo.level}`
        : `投喂了小鱼干 (+${gainedExp} 成长值)`;

  const nextPet: SharedPetState = {
    ...existingPet,
    coins: nextBalance,
    exp: nextExp,
    level: levelInfo.level,
    totalFeeds: existingPet.totalFeeds + feedCount,
    ...buildActionHistory(existingPet, {
      actorId: actor.id,
      actorName: actor.username,
      summary,
      createdAt: nowIso,
    }),
  };

  const coinEntry: PetCoinLedgerEntry = {
    id: buildCoinEntryId(),
    type: 'feed',
    actorId: actor.id,
    actorName: actor.username,
    delta: -spentCoins,
    balanceAfter: nextBalance,
    summary: feedCount > 1 ? `一键投喂 ${feedCount} 次小鱼干` : '投喂 1 次小鱼干',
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

export function applySetPartnerBudget(
  existingPet: SharedPetState | null,
  actor: PetActorInfo,
  partner: PetActorInfo,
  params: { targetUserId: unknown; dailyBudget: unknown },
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
    rawNum < MIN_DAILY_BUDGET_CNY ||
    rawNum > MAX_DAILY_BUDGET_CNY
  ) {
    return {
      ok: false,
      status: 400,
      error: `每日预算需在 ${MIN_DAILY_BUDGET_CNY} 到 ${MAX_DAILY_BUDGET_CNY} 元之间`,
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
  params: { name?: unknown; itemId?: unknown; equip?: unknown },
): PetMutationResult<{ coinEntry?: PetCoinLedgerEntry }> {
  if (!existingPet) {
    return { ok: false, status: 404, error: '请先领养一只暹罗猫' };
  }

  const nowIso = new Date().toISOString();

  if (params.name !== undefined) {
    const nextName = normalizePetName(params.name);
    if (!nextName) {
      return { ok: false, status: 400, error: '宠物昵称需在 1 到 16 字之间' };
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
    const item = PET_CATALOG_MAP.get(params.itemId.trim());
    if (!item) {
      return { ok: false, status: 400, error: '未找到对应的装扮或家具' };
    }

    const unlockedSet = new Set(existingPet.unlockedItems);
    const isUnlocked = unlockedSet.has(item.id);

    if (!isUnlocked) {
      if (existingPet.coins < item.price) {
        return {
          ok: false,
          status: 400,
          error: `金币不足，购买「${item.name}」需要 ${item.price} 金币`,
        };
      }

      unlockedSet.add(item.id);
      const nextAccessories =
        item.category === 'accessory'
          ? Array.from(new Set([...existingPet.equippedAccessories, item.id]))
          : existingPet.equippedAccessories;
      const nextDecorations =
        item.category === 'decor'
          ? Array.from(new Set([...existingPet.equippedDecorations, item.id]))
          : existingPet.equippedDecorations;
      const nextBalance = existingPet.coins - item.price;

      const nextPet: SharedPetState = {
        ...existingPet,
        coins: nextBalance,
        unlockedItems: Array.from(unlockedSet),
        equippedAccessories: nextAccessories,
        equippedDecorations: nextDecorations,
        ...buildActionHistory(existingPet, {
          actorId: actor.id,
          actorName: actor.username,
          summary:
            item.category === 'accessory'
              ? `解锁并给「${existingPet.name}」戴上了${item.name}`
              : `解锁并在小窝摆放了${item.name}`,
          createdAt: nowIso,
        }),
      };

      const coinEntry: PetCoinLedgerEntry = {
        id: buildCoinEntryId(),
        type: 'shop',
        actorId: actor.id,
        actorName: actor.username,
        delta: -item.price,
        balanceAfter: nextBalance,
        summary: `解锁${item.category === 'accessory' ? '配饰' : '家具'}「${item.name}」`,
        createdAt: nowIso,
      };

      return { ok: true, pet: nextPet, coinEntry };
    }

    // Already unlocked -> toggle multi-equip for both accessories and decor
    if (item.category === 'accessory') {
      const isCurrentlyEquipped = existingPet.equippedAccessories.includes(item.id);
      const shouldEquip =
        typeof params.equip === 'boolean' ? params.equip : !isCurrentlyEquipped;
      const nextAccessories = shouldEquip
        ? Array.from(new Set([...existingPet.equippedAccessories, item.id]))
        : existingPet.equippedAccessories.filter((id) => id !== item.id);

      const nextPet: SharedPetState = {
        ...existingPet,
        equippedAccessories: nextAccessories,
        ...buildActionHistory(existingPet, {
          actorId: actor.id,
          actorName: actor.username,
          summary: shouldEquip
            ? `给「${existingPet.name}」戴上了${item.name}`
            : `替「${existingPet.name}」取下了${item.name}`,
          createdAt: nowIso,
        }),
      };
      return { ok: true, pet: nextPet };
    }

    const isCurrentlyEquipped = existingPet.equippedDecorations.includes(item.id);
    const shouldEquip =
      typeof params.equip === 'boolean' ? params.equip : !isCurrentlyEquipped;
    const nextDecorations = shouldEquip
      ? Array.from(new Set([...existingPet.equippedDecorations, item.id]))
      : existingPet.equippedDecorations.filter((id) => id !== item.id);

    const nextPet: SharedPetState = {
      ...existingPet,
      equippedDecorations: nextDecorations,
      ...buildActionHistory(existingPet, {
        actorId: actor.id,
        actorName: actor.username,
        summary: shouldEquip
          ? `在小窝摆放了${item.name}`
          : `收起了小窝里的${item.name}`,
        createdAt: nowIso,
      }),
    };
    return { ok: true, pet: nextPet };
  }

  return { ok: false, status: 400, error: '请提供要更新的昵称或装扮编号' };
}
