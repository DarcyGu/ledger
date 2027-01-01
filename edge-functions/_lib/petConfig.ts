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

export const PET_SLOTS: Record<PetCatalogCategory, PetCatalogSlot[]> = {
  background: ['background'], bed: ['bed'], accessory: ['head','eyes','neck'],
  toy: ['toy'], decor: ['left','right','window'],
};
export type Listing = 'draft' | 'listed' | 'unlisted' | 'archived';
export interface PetArt {
  template?: string;
  mask?: 'none' | 'hat' | 'scarf' | 'bow';
  theme?: 'light' | 'dark';
  shadow?: 'normal' | 'glow' | 'none';
  layer?: 'back' | 'front';
  hanging?: boolean;
}
export interface PetCatalogItem {
  id: string;
  name: string;
  category: PetCatalogCategory;
  slot: PetCatalogSlot;
  price: number;
  enabled?: boolean;
  status?: Listing;
  isDefault?: boolean;
  art?: PetArt;
  imageUrl?: string;
}

export const CUSTOM_ITEM_ID_RE = /^[a-z0-9_]{2,48}$/;
const INTERNAL_ASSET_URL_RE = /^\/api\/pet\/asset\?id=[a-zA-Z0-9_-]{8,80}$/;

export function sanitizePetImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  if (INTERNAL_ASSET_URL_RE.test(trimmed)) return trimmed;
  const builtIn = /^\/assets\/pet\/([a-z0-9_]+)\.webp$/.exec(trimmed);
  if (builtIn && PET_CATALOG_MAP.has(builtIn[1])) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return undefined;
}

export const DAILY_TASKS = ['touch', 'feed', 'record'] as const;
export type DailyTask = typeof DAILY_TASKS[number];
export const TASK_REWARDS = { touch: 10, feed: 20, record: 20 } as const;
export type PetReward = DailyTask | 'yesterday';
export type TaskProgress = Partial<Record<DailyTask, 'done' | 'claimed'>>;
type TaskCalendar = Record<string, TaskProgress>;

export function isDailyTask(value: unknown): value is DailyTask {
  return DAILY_TASKS.some(id => value === id);
}

const PET_FOODS = [
  { id: 'kibble', name: '猫粮', multiplier: 1 },
  { id: 'chicken', name: '鸡肉冻干', multiplier: 1.5 },
  { id: 'salmon', name: '三文鱼', multiplier: 2 },
] as const;

export type PetFoodId = typeof PET_FOODS[number]['id'];

function isPetFoodId(value: unknown): value is PetFoodId {
  return PET_FOODS.some(food => food.id === value);
}

export function petMenu(rules: { feedCostCoins: number; feedGainExp: number }) {
  return PET_FOODS.map(({ id, name, multiplier }) => ({
    id, name,
    cost: Math.round(rules.feedCostCoins * multiplier),
    exp: Math.round(rules.feedGainExp * multiplier),
  }));
}

export interface PetLastAction {
  actorId: string;
  actorName: string;
  summary: string;
  createdAt: string;
  taskId?: DailyTask;
  dateKey?: string;
  reward?: number;
  foodId?: PetFoodId;
  feedCount?: number;
  spentCoins?: number;
}

export interface PetClaimReceipt {
  date: string;
  coins: number;
  budget: number;
  spent: number;
  claimedAt: string;
}

export type PetCoinLedgerType = 'claim' | 'feed' | 'shop' | 'task';

export interface PetCoinLedgerEntry {
  id: string;
  type: PetCoinLedgerType;
  actorId: string;
  actorName: string;
  delta: number;
  balanceBefore: number;
  balanceAfter: number;
  itemId?: string;
  foodId?: PetFoodId;
  taskId?: DailyTask;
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
  dailyTasksByUser?: Record<string, TaskCalendar>;
  // Keep one serving per person independent of the capped activity history.
  lastFeedByUser?: Record<string, { foodId: PetFoodId; createdAt: string }>;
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
export const MAX_ACTION_HISTORY = 20;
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

export const defaultItem = (item: PetCatalogItem) => item.isDefault ?? ['bg_mint', 'bed_wicker'].includes(item.id);
export const listedItem = (item: PetCatalogItem) => item.enabled !== false && (!item.status || item.status === 'listed');
export const templateOf = (item: PetCatalogItem) => item.art?.template ?? item.id;
export function maskOf(item: PetCatalogItem) {
  const id = templateOf(item);
  return item.art?.mask ?? (id === 'acc_santa_hat' ? 'hat' : id === 'acc_bow' ? 'bow' : id === 'acc_scarf' ? 'scarf' : 'none');
}
export const DEFAULT_PET_RULES = {
  minDailyBudgetCny: MIN_DAILY_BUDGET_CNY, maxDailyBudgetCny: MAX_DAILY_BUDGET_CNY,
  feedCostCoins: FEED_COST_COINS, feedGainExp: FEED_GAIN_EXP, expPerLevel: EXP_PER_LEVEL,
  expIncrementPerLevel: EXP_INCREMENT_PER_LEVEL, maxPetNameLength: MAX_PET_NAME_LENGTH,
};
export type PetRules = typeof DEFAULT_PET_RULES;
// A tighter input limit must never invalidate already adopted pets or historical budgets.
export const STORED_PET_RULES = { ...DEFAULT_PET_RULES, maxPetNameLength: 32, maxDailyBudgetCny: 1_000_000 };

export function ownsPetItem(pet: SharedPetState, item: PetCatalogItem): boolean {
  return (item.price === 0 && listedItem(item)) || pet.unlockedItems.includes(item.id);
}

export function buildPetCatalogLookup(
  catalog?: readonly PetCatalogItem[],
  includeBuiltInFallback = true,
): Map<string, PetCatalogItem> {
  const map = new Map<string, PetCatalogItem>();
  if (includeBuiltInFallback) {
    for (const item of PET_CATALOG) {
      map.set(item.id, item);
    }
  }
  if (catalog && catalog.length > 0) {
    for (const item of catalog) {
      map.set(item.id, item);
    }
  }
  return map;
}

// Default items are implicit so older rooms and new rooms render identically.
export function equippedPetItems(
  pet: SharedPetState,
  catalog: readonly PetCatalogItem[] = PET_CATALOG,
): PetCatalogItem[] {
  const lookup = buildPetCatalogLookup(catalog, true);
  const slots = new Map<PetCatalogSlot, PetCatalogItem>();
  const sourceList = catalog.length > 0 ? catalog : PET_CATALOG;
  for (const item of sourceList) {
    if (defaultItem(item) && listedItem(item)) {
      slots.set(item.slot, item);
    }
  }
  if (!slots.has('background')) {
    const fallbackBg = lookup.get('bg_mint');
    if (fallbackBg) slots.set('background', fallbackBg);
  }
  if (!slots.has('bed')) {
    const fallbackBed = lookup.get('bed_wicker');
    if (fallbackBed) slots.set('bed', fallbackBed);
  }
  for (const id of [...pet.equippedDecorations, ...pet.equippedAccessories]) {
    const item = lookup.get(id);
    if (item && ownsPetItem(pet, item)) slots.set(item.slot, item);
  }
  return [...slots.values()];
}

// Preview and persistence share the same placement rules.
export function placePetItem(items: PetCatalogItem[], item: PetCatalogItem, equip: boolean) {
  if (!equip) return items.filter(current => current.id !== item.id);
  return [...items.filter(current => current.slot !== item.slot), item];
}

export function getExpRequiredForLevel(level: number, rules = DEFAULT_PET_RULES): number {
  const safeLevel = Number.isFinite(level) && level >= 1 ? Math.floor(level) : 1;
  return rules.expPerLevel + (safeLevel - 1) * rules.expIncrementPerLevel;
}

export function computePetLevel(exp: number, rules = DEFAULT_PET_RULES): {
  level: number;
  expInLevel: number;
  expForNextLevel: number;
  stageLabel: string;
} {
  const safeExp = Number.isFinite(exp) && exp > 0 ? Math.floor(exp) : 0;
  let level = 1;
  let remaining = safeExp;
  let required = getExpRequiredForLevel(level, rules);
  while (remaining >= required && level < 999) {
    remaining -= required;
    level += 1;
    required = getExpRequiredForLevel(level, rules);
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

export function parsePetBudget(raw: unknown, rules = DEFAULT_PET_RULES): number | null {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (
    !Number.isFinite(num) ||
    num < rules.minDailyBudgetCny ||
    num > rules.maxDailyBudgetCny
  ) {
    return null;
  }
  return Math.round(num);
}

export function normalizePetName(raw: unknown, rules = DEFAULT_PET_RULES): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed || trimmed.length > rules.maxPetNameLength) {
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

// The possible local dates across UTC-12 … UTC+14 span at most three days.
// Keep them independent of the short, shared activity history.
function recentTasks(raw: unknown): TaskCalendar {
  if (!raw || typeof raw !== 'object') return {};
  const calendar: TaskCalendar = {};
  for (const day of Object.keys(raw).filter(isValidDateKey).sort().slice(-3)) {
    const progress = (raw as TaskCalendar)[day];
    const valid: TaskProgress = {};
    for (const id of DAILY_TASKS) {
      const state = progress?.[id];
      if (state === 'done' || state === 'claimed') valid[id] = state;
    }
    calendar[day] = valid;
  }
  return calendar;
}

export function setTaskProgress(pet: SharedPetState, uid: string, day: string, updates: TaskProgress) {
  const calendar = pet.dailyTasksByUser?.[uid] ?? {};
  return {
    ...pet,
    dailyTasksByUser: {
      ...pet.dailyTasksByUser,
      [uid]: recentTasks({ ...calendar, [day]: { ...calendar[day], ...updates } }),
    },
  };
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
    dailyTasksByUser: {},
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
  catalog?: readonly PetCatalogItem[],
  rules = DEFAULT_PET_RULES,
): SharedPetState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = normalizePetName(obj.name, STORED_PET_RULES);
  if (!name) return null;

  const exp =
    typeof obj.exp === 'number' && Number.isFinite(obj.exp) && obj.exp >= 0
      ? Math.floor(obj.exp)
      : 0;
  const levelInfo = computePetLevel(exp, rules);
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
      const parsedBudget = parsePetBudget(val, STORED_PET_RULES);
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
      const receiptBudget = parsePetBudget(r.budget, STORED_PET_RULES);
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

  const catalogLookup = catalog ? buildPetCatalogLookup(catalog, true) : null;
  const isKnownOrCustomItem = (id: unknown): id is string => {
    if (typeof id !== 'string') return false;
    if (catalogLookup?.has(id)) return true;
    return PET_CATALOG_MAP.has(id) || CUSTOM_ITEM_ID_RE.test(id);
  };
  const lookupItem = (id: string): PetCatalogItem | undefined =>
    (catalogLookup ? catalogLookup.get(id) : PET_CATALOG_MAP.get(id));

  const unlockedSet = new Set<string>();
  if (Array.isArray(obj.unlockedItems)) {
    for (const id of obj.unlockedItems) {
      if (isKnownOrCustomItem(id)) {
        unlockedSet.add(id);
      }
    }
  }

  const equippedAccessorySet = new Set<string>();
  if (Array.isArray(obj.equippedAccessories)) {
    for (const itemId of obj.equippedAccessories) {
      if (typeof itemId === 'string' && unlockedSet.has(itemId)) {
        const meta = lookupItem(itemId);
        if (!meta || meta.category === 'accessory') {
          equippedAccessorySet.add(itemId);
        }
      }
    }
  } else if (
    typeof obj.equippedAccessory === 'string' &&
    unlockedSet.has(obj.equippedAccessory)
  ) {
    const meta = lookupItem(obj.equippedAccessory);
    if (!meta || meta.category === 'accessory') {
      equippedAccessorySet.add(obj.equippedAccessory);
    }
  }

  const equippedDecorSet = new Set<string>();
  if (Array.isArray(obj.equippedDecorations)) {
    for (const itemId of obj.equippedDecorations) {
      if (typeof itemId === 'string' && unlockedSet.has(itemId)) {
        const meta = lookupItem(itemId);
        if (!meta || meta.category !== 'accessory') {
          equippedDecorSet.add(itemId);
        }
      }
    }
  } else if (obj.equippedDecorations && typeof obj.equippedDecorations === 'object') {
    for (const itemId of Object.values(obj.equippedDecorations as Record<string, unknown>)) {
      if (typeof itemId === 'string' && unlockedSet.has(itemId)) {
        const meta = lookupItem(itemId);
        if (!meta || meta.category !== 'accessory') {
          equippedDecorSet.add(itemId);
        }
      }
    }
  }

  const dailyTasksByUser = Object.fromEntries(
    Object.entries(obj.dailyTasksByUser && typeof obj.dailyTasksByUser === 'object' ? obj.dailyTasksByUser : {})
      .map(([uid, days]) => [uid, recentTasks(days)]),
  );
  const lastFeedByUser = Object.fromEntries(
    Object.entries(obj.lastFeedByUser && typeof obj.lastFeedByUser === 'object' ? obj.lastFeedByUser : {})
      .flatMap(([uid, entry]) => {
        if (!entry || typeof entry !== 'object') return [];
        const { foodId, createdAt } = entry as Record<string, unknown>;
        return isPetFoodId(foodId) && typeof createdAt === 'string' && Number.isFinite(Date.parse(createdAt))
          ? [[uid, { foodId, createdAt }] as const] : [];
      }),
  );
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
        ...(isDailyTask(la.taskId) ? { taskId: la.taskId } : {}),
        ...(isPetFoodId(la.foodId) ? { foodId: la.foodId } : {}),
        ...(typeof la.dateKey === 'string' && isValidDateKey(la.dateKey) ? { dateKey: la.dateKey } : {}),
        ...(typeof la.reward === 'number' && Number.isSafeInteger(la.reward) && la.reward > 0 ? { reward: la.reward } : {}),
        ...(typeof la.feedCount === 'number' && Number.isSafeInteger(la.feedCount) && la.feedCount > 0 ? { feedCount: la.feedCount } : {}),
        ...(typeof la.spentCoins === 'number' && Number.isSafeInteger(la.spentCoins) && la.spentCoins > 0 ? { spentCoins: la.spentCoins } : {}),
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
    dailyTasksByUser,
    ...(Object.keys(lastFeedByUser).length ? { lastFeedByUser } : {}),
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
  if (type !== 'claim' && type !== 'feed' && type !== 'shop' && type !== 'task') return null;
  if (type === 'task' && !isDailyTask(obj.taskId)) return null;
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
    ...(type === 'feed' && isPetFoodId(obj.foodId) ? { foodId: obj.foodId } : {}),
    ...(type === 'task' && isDailyTask(obj.taskId) ? { taskId: obj.taskId } : {}),
    ...(type === 'feed' && typeof obj.feedCount === 'number' && Number.isSafeInteger(obj.feedCount)
      ? { feedCount: obj.feedCount } : {}),
    summary: obj.summary,
    ...(typeof obj.dateKey === 'string' && isValidDateKey(obj.dateKey) ? { dateKey: obj.dateKey } : {}),
    createdAt: obj.createdAt,
  };
}
