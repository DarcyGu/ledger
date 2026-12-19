export const PET_CATEGORIES = {
  background: '背景',
  bed: '猫窝',
  accessory: '饰品',
  toy: '玩具',
  decor: '家具',
} as const;
export type PetCatalogCategory = keyof typeof PET_CATEGORIES;
export type PetDecorSlot = 'background' | 'bed' | 'toy' | 'left' | 'right' | 'window';
export type PetCatalogSlot = 'neck' | 'head' | 'eyes' | PetDecorSlot;

export interface PetCatalogItem {
  id: string;
  name: string;
  category: PetCatalogCategory;
  slot: PetCatalogSlot;
  price: number;
}

export interface PetLastAction {
  actorId: string;
  actorName: string;
  summary: string;
  createdAt: string;
}

export interface PetClaimReceipt {
  date: string;
  coins: number;
  budget: number;
  spent: number;
  claimedAt: string;
}

export type PetCoinLedgerType = 'claim' | 'feed' | 'shop';

export interface PetCoinLedgerEntry {
  id: string;
  type: PetCoinLedgerType;
  actorId: string;
  actorName: string;
  delta: number;
  balanceBefore: number;
  balanceAfter: number;
  itemId?: string;
  feedCount?: number;
  summary: string;
  dateKey?: string;
  createdAt: string;
}

// Reserved sender identity for pet-authored chat, stable across renames.
export function petSenderId(a: string, b: string) {
  return 'pet:' + [a, b].sort().join(':');
}

export interface SharedPetState {
  revision?: number;
  name: string;
  species: 'siamese';
  exp: number;
  level: number;
  coins: number;
  totalFeeds: number;
  createdAt: string;
  budgetsByUser: Record<string, number>;
  claimedDaysByUser: Record<string, string[]>;
  lastClaimByUser: Record<string, PetClaimReceipt>;
  unlockedItems: string[];
  equippedAccessories: string[];
  equippedDecorations: string[];
  lastAction: PetLastAction | null;
  actionHistory: PetLastAction[];
}

export const PET_SPECIES = 'siamese' as const;
export const MIN_DAILY_BUDGET_CNY = 1;
export const MAX_DAILY_BUDGET_CNY = 99999;
export const FEED_COST_COINS = 10;
export const FEED_GAIN_EXP = 10;
export const EXP_PER_LEVEL = 100;
export const EXP_INCREMENT_PER_LEVEL = 50;
export const MAX_PET_NAME_LENGTH = 16;
export const MAX_ACTION_HISTORY = 10;
export const DEFAULT_COIN_LEDGER_PAGE_SIZE = 200;
export const MAX_COIN_LEDGER_PAGE_SIZE = 500;

export const PET_CATALOG: PetCatalogItem[] = [
  { id: 'bg_mint', name: '林间小屋', category: 'background', slot: 'background', price: 0 },
  { id: 'bg_sunset', name: '落日海湾', category: 'background', slot: 'background', price: 1800 },
  { id: 'bg_snow', name: '雪夜极光', category: 'background', slot: 'background', price: 2400 },
  { id: 'bed_wicker', name: '藤编小篮', category: 'bed', slot: 'bed', price: 0 },
  { id: 'bed_cream', name: '奶油软垫', category: 'bed', slot: 'bed', price: 600 },
  { id: 'acc_santa_hat', name: '圣诞帽', category: 'accessory', slot: 'head', price: 300 },
  { id: 'acc_bow', name: '蝴蝶结', category: 'accessory', slot: 'neck', price: 300 },
  { id: 'acc_scarf', name: '小围巾', category: 'accessory', slot: 'neck', price: 450 },
  { id: 'acc_glasses', name: '圆眼镜', category: 'accessory', slot: 'eyes', price: 600 },
  { id: 'acc_beret', name: '贝雷帽', category: 'accessory', slot: 'head', price: 800 },
  { id: 'acc_crown', name: '小皇冠', category: 'accessory', slot: 'head', price: 1500 },
  { id: 'toy_yarn', name: '毛线球', category: 'toy', slot: 'toy', price: 250 },
  { id: 'toy_mouse', name: '绒绒鼠', category: 'toy', slot: 'toy', price: 350 },
  { id: 'toy_kuromi', name: '库洛米玩偶', category: 'toy', slot: 'toy', price: 520 },
  { id: 'decor_christmas_tree', name: '圣诞树', category: 'decor', slot: 'right', price: 300 },
  { id: 'decor_plant_monstera', name: '龟背竹', category: 'decor', slot: 'right', price: 550 },
  { id: 'decor_lamp_warm', name: '落地灯', category: 'decor', slot: 'right', price: 750 },
  { id: 'decor_window_moon', name: '月夜窗', category: 'decor', slot: 'window', price: 950 },
  { id: 'decor_bed_cozy', name: '猫爬架', category: 'decor', slot: 'left', price: 1300 },
];

export const PET_CATALOG_MAP = new Map<string, PetCatalogItem>(
  PET_CATALOG.map((item) => [item.id, item]),
);

export function ownsPetItem(pet: SharedPetState, item: PetCatalogItem): boolean {
  return item.price === 0 || pet.unlockedItems.includes(item.id);
}

// Default items are implicit so older rooms and new rooms render identically.
export function equippedPetItems(pet: SharedPetState): PetCatalogItem[] {
  const slots = new Map<PetCatalogSlot, PetCatalogItem>();
  for (const item of PET_CATALOG) {
    if (item.price === 0) slots.set(item.slot, item);
  }
  for (const id of [...pet.equippedDecorations, ...pet.equippedAccessories]) {
    const item = PET_CATALOG_MAP.get(id);
    if (item && ownsPetItem(pet, item)) slots.set(item.slot, item);
  }
  return [...slots.values()];
}

// Preview and persistence share the same placement rules.
export function placePetItem(items: PetCatalogItem[], item: PetCatalogItem, equip: boolean) {
  if (!equip) return items.filter(current => current.id !== item.id);
  return [...items.filter(current => current.slot !== item.slot), item];
}

export function getExpRequiredForLevel(level: number): number {
  const safeLevel = Number.isFinite(level) && level >= 1 ? Math.floor(level) : 1;
  return EXP_PER_LEVEL + (safeLevel - 1) * EXP_INCREMENT_PER_LEVEL;
}

export function computePetLevel(exp: number): {
  level: number;
  expInLevel: number;
  expForNextLevel: number;
  stageLabel: string;
} {
  const safeExp = Number.isFinite(exp) && exp > 0 ? Math.floor(exp) : 0;
  let level = 1;
  let remaining = safeExp;
  let required = getExpRequiredForLevel(level);
  while (remaining >= required && level < 999) {
    remaining -= required;
    level += 1;
    required = getExpRequiredForLevel(level);
  }
  let stageLabel = '奶猫阶段';
  if (level >= 6) {
    stageLabel = '优雅暹罗';
  } else if (level >= 3) {
    stageLabel = '成长阶段';
  }
  return {
    level,
    expInLevel: remaining,
    expForNextLevel: required,
    stageLabel,
  };
}

export function parsePetBudget(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (
    !Number.isFinite(num) ||
    num < MIN_DAILY_BUDGET_CNY ||
    num > MAX_DAILY_BUDGET_CNY
  ) {
    return null;
  }
  return Math.round(num);
}

export function normalizePetName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed || trimmed.length > MAX_PET_NAME_LENGTH) {
    return null;
  }
  return trimmed;
}

export function isValidDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function shiftUtcDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function isAllowedYesterdayKey(
  yesterdayKey: string,
  todayKey?: string,
  nowMs: number = Date.now(),
): { ok: true } | { ok: false; error: string } {
  if (!isValidDateKey(yesterdayKey)) {
    return { ok: false, error: '昨日日期格式无效' };
  }
  if (todayKey !== undefined) {
    if (!isValidDateKey(todayKey)) {
      return { ok: false, error: '当前日期格式无效' };
    }
    if (shiftUtcDateKey(todayKey, -1) !== yesterdayKey) {
      return { ok: false, error: '仅支持领取昨日结算金币' };
    }
  }

  // Allow worldwide timezones (UTC-12 to UTC+14): local yesterday lies within [-2, 0] days of UTC date
  const nowUtc = new Date(nowMs);
  const utcTodayKey = `${nowUtc.getUTCFullYear()}-${String(nowUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(nowUtc.getUTCDate()).padStart(2, '0')}`;
  const minAllowed = shiftUtcDateKey(utcTodayKey, -2);
  const maxAllowed = utcTodayKey;
  if (yesterdayKey < minAllowed || yesterdayKey > maxAllowed) {
    return { ok: false, error: '仅可领取昨日（前一天）的结算金币' };
  }
  return { ok: true };
}

export function createInitialSharedPetState(params: {
  name: string;
  actorId: string;
  actorName: string;
  partnerId: string;
  partnerDailyBudget: number;
}): SharedPetState {
  const nowIso = new Date().toISOString();
  const initialAction: PetLastAction = {
    actorId: params.actorId,
    actorName: params.actorName,
    summary: `领养了暹罗猫「${params.name}」并设定了每日预算 ¥${params.partnerDailyBudget}`,
    createdAt: nowIso,
  };
  return {
    name: params.name,
    species: PET_SPECIES,
    exp: 0,
    level: 1,
    coins: 0,
    totalFeeds: 0,
    createdAt: nowIso,
    budgetsByUser: {
      [params.partnerId]: params.partnerDailyBudget,
    },
    claimedDaysByUser: {},
    lastClaimByUser: {},
    unlockedItems: [],
    equippedAccessories: [],
    equippedDecorations: [],
    lastAction: initialAction,
    actionHistory: [initialAction],
  };
}

export function sanitizeSharedPetState(
  raw: unknown,
  _userIdA?: string,
  _userIdB?: string,
): SharedPetState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = normalizePetName(obj.name);
  if (!name) return null;

  const exp =
    typeof obj.exp === 'number' && Number.isFinite(obj.exp) && obj.exp >= 0
      ? Math.floor(obj.exp)
      : 0;
  const levelInfo = computePetLevel(exp);
  const coins =
    typeof obj.coins === 'number' && Number.isFinite(obj.coins) && obj.coins >= 0
      ? Math.floor(obj.coins)
      : 0;
  const totalFeeds =
    typeof obj.totalFeeds === 'number' && Number.isFinite(obj.totalFeeds) && obj.totalFeeds >= 0
      ? Math.floor(obj.totalFeeds)
      : 0;

  const budgetsByUser: Record<string, number> = {};
  if (obj.budgetsByUser && typeof obj.budgetsByUser === 'object') {
    for (const [uid, val] of Object.entries(obj.budgetsByUser as Record<string, unknown>)) {
      if (!uid) continue;
      const parsedBudget = parsePetBudget(val);
      if (parsedBudget !== null) {
        budgetsByUser[uid] = parsedBudget;
      }
    }
  }

  const claimedDaysByUser: Record<string, string[]> = {};
  if (obj.claimedDaysByUser && typeof obj.claimedDaysByUser === 'object') {
    for (const [uid, list] of Object.entries(obj.claimedDaysByUser as Record<string, unknown>)) {
      if (!uid || !Array.isArray(list)) continue;
      const valid = list.filter((d): d is string => typeof d === 'string' && isValidDateKey(d));
      claimedDaysByUser[uid] = Array.from(new Set(valid)).sort().slice(-90);
    }
  }

  const lastClaimByUser: Record<string, PetClaimReceipt> = {};
  if (obj.lastClaimByUser && typeof obj.lastClaimByUser === 'object') {
    for (const [uid, receipt] of Object.entries(obj.lastClaimByUser as Record<string, unknown>)) {
      if (!uid || !receipt || typeof receipt !== 'object') continue;
      const r = receipt as Record<string, unknown>;
      const receiptBudget = parsePetBudget(r.budget);
      if (typeof r.date === 'string' && isValidDateKey(r.date) && receiptBudget !== null) {
        lastClaimByUser[uid] = {
          date: r.date,
          coins: typeof r.coins === 'number' && Number.isFinite(r.coins) ? Math.max(0, Math.floor(r.coins)) : 0,
          budget: receiptBudget,
          spent: typeof r.spent === 'number' && Number.isFinite(r.spent) ? Math.max(0, Math.round(r.spent * 100) / 100) : 0,
          claimedAt: typeof r.claimedAt === 'string' ? r.claimedAt : new Date().toISOString(),
        };
      }
    }
  }

  const unlockedSet = new Set<string>();
  if (Array.isArray(obj.unlockedItems)) {
    for (const id of obj.unlockedItems) {
      if (typeof id === 'string' && PET_CATALOG_MAP.has(id)) {
        unlockedSet.add(id);
      }
    }
  }

  const equippedAccessorySet = new Set<string>();
  if (Array.isArray(obj.equippedAccessories)) {
    for (const itemId of obj.equippedAccessories) {
      if (
        typeof itemId === 'string' &&
        unlockedSet.has(itemId) &&
        PET_CATALOG_MAP.get(itemId)?.category === 'accessory'
      ) {
        equippedAccessorySet.add(itemId);
      }
    }
  } else if (
    typeof obj.equippedAccessory === 'string' &&
    unlockedSet.has(obj.equippedAccessory) &&
    PET_CATALOG_MAP.get(obj.equippedAccessory)?.category === 'accessory'
  ) {
    equippedAccessorySet.add(obj.equippedAccessory);
  }

  const equippedDecorSet = new Set<string>();
  if (Array.isArray(obj.equippedDecorations)) {
    for (const itemId of obj.equippedDecorations) {
      if (
        typeof itemId === 'string' &&
        unlockedSet.has(itemId) &&
        PET_CATALOG_MAP.get(itemId)?.category !== 'accessory'
      ) {
        equippedDecorSet.add(itemId);
      }
    }
  } else if (obj.equippedDecorations && typeof obj.equippedDecorations === 'object') {
    for (const itemId of Object.values(obj.equippedDecorations as Record<string, unknown>)) {
      if (
        typeof itemId === 'string' &&
        unlockedSet.has(itemId) &&
        PET_CATALOG_MAP.get(itemId)?.category !== 'accessory'
      ) {
        equippedDecorSet.add(itemId);
      }
    }
  }

  const parseActionItem = (rawAction: unknown): PetLastAction | null => {
    if (!rawAction || typeof rawAction !== 'object') return null;
    const la = rawAction as Record<string, unknown>;
    if (
      typeof la.actorId === 'string' &&
      typeof la.actorName === 'string' &&
      typeof la.summary === 'string'
    ) {
      return {
        actorId: la.actorId,
        actorName: la.actorName,
        summary: la.summary,
        createdAt: typeof la.createdAt === 'string' ? la.createdAt : new Date().toISOString(),
      };
    }
    return null;
  };

  let lastAction = parseActionItem(obj.lastAction);
  let actionHistory: PetLastAction[] = [];
  if (Array.isArray(obj.actionHistory)) {
    for (const rawEntry of obj.actionHistory) {
      const parsed = parseActionItem(rawEntry);
      if (parsed) {
        actionHistory.push(parsed);
        if (actionHistory.length >= MAX_ACTION_HISTORY) break;
      }
    }
  }
  if (actionHistory.length === 0 && lastAction) {
    actionHistory = [lastAction];
  } else if (!lastAction && actionHistory.length > 0) {
    lastAction = actionHistory[0];
  }

  return {
    revision: typeof obj.revision === 'number' && Number.isSafeInteger(obj.revision) && obj.revision > 0 ? obj.revision : 0,
    name,
    species: PET_SPECIES,
    exp,
    level: levelInfo.level,
    coins,
    totalFeeds,
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
    budgetsByUser,
    claimedDaysByUser,
    lastClaimByUser,
    unlockedItems: Array.from(unlockedSet),
    equippedAccessories: Array.from(equippedAccessorySet),
    equippedDecorations: Array.from(equippedDecorSet),
    lastAction,
    actionHistory,
  };
}

export function sanitizePetCoinLedgerEntry(raw: unknown): PetCoinLedgerEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type;
  if (type !== 'claim' && type !== 'feed' && type !== 'shop') return null;
  if (
    typeof obj.id !== 'string' ||
    !obj.id ||
    typeof obj.actorId !== 'string' ||
    !obj.actorId ||
    typeof obj.actorName !== 'string' ||
    typeof obj.summary !== 'string' ||
    typeof obj.createdAt !== 'string'
  ) {
    return null;
  }
  const delta = typeof obj.delta === 'number' && Number.isFinite(obj.delta) ? Math.trunc(obj.delta) : null;
  const balanceAfter =
    typeof obj.balanceAfter === 'number' && Number.isFinite(obj.balanceAfter) && obj.balanceAfter >= 0
      ? Math.floor(obj.balanceAfter)
      : null;
  if (delta === null || balanceAfter === null) return null;

  return {
    id: obj.id,
    type,
    actorId: obj.actorId,
    actorName: obj.actorName,
    delta,
    // Records created before the shop launch only stored the closing balance.
    balanceBefore: typeof obj.balanceBefore === 'number' && Number.isSafeInteger(obj.balanceBefore)
      ? obj.balanceBefore : balanceAfter - delta,
    balanceAfter,
    ...(type === 'shop' && typeof obj.itemId === 'string' ? { itemId: obj.itemId } : {}),
    ...(type === 'feed' && typeof obj.feedCount === 'number' && Number.isSafeInteger(obj.feedCount)
      ? { feedCount: obj.feedCount } : {}),
    summary: obj.summary,
    ...(typeof obj.dateKey === 'string' && isValidDateKey(obj.dateKey) ? { dateKey: obj.dateKey } : {}),
    createdAt: obj.createdAt,
  };
}
