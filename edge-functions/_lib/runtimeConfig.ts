import {
  EXP_INCREMENT_PER_LEVEL,
  EXP_PER_LEVEL,
  FEED_COST_COINS,
  FEED_GAIN_EXP,
  MAX_COIN_LEDGER_PAGE_SIZE,
  MAX_DAILY_BUDGET_CNY,
  MAX_PET_NAME_LENGTH,
  MIN_DAILY_BUDGET_CNY,
  PET_CATALOG,
  sanitizePetImageUrl, PET_CATALOG_MAP, PET_SLOTS, defaultItem, listedItem, type PetArt, type Listing,
  type PetCatalogCategory,
  type PetCatalogItem,
  type PetCatalogSlot,
} from './petConfig.ts';
import { DEFAULT_AUD_CNY_RATE } from '../../src/utils/currency.ts';
import { MAX_MEDIA_BYTES, MAX_VOICE_SECONDS } from '../../src/types/chatMedia.ts';
import {
  clonePetPlacementsMap,
  sanitizePetPlacementsMap,
  type PetPlacementsMap,
} from './petPlacements.ts';

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface AdminPetCatalogItem extends PetCatalogItem {
  enabled: boolean;
}

export interface GuidanceCopy {
  help: string;
  ledger: string;
  outfit: string;
  care: string;
  booking: string;
  unsupported: string;
}

export interface RuntimeConfig {
  version: number;
  updatedAt: string | null;
  ai: {
    chatModels: string[];
    dailyModel: string;
    dailyThinking: ThinkingLevel;
    chatReplyEnabled: boolean;
    dailyDigestEnabled: boolean;
    petPersonaExtra: string;
  };
  pet: {
    minDailyBudgetCny: number;
    maxDailyBudgetCny: number;
    feedCostCoins: number;
    feedGainExp: number;
    expPerLevel: number;
    expIncrementPerLevel: number;
    maxPetNameLength: number;
    catalog: AdminPetCatalogItem[];
    placements: PetPlacementsMap;
  };
  limits: {
    defaultAudCnyRate: number;
    maxMediaBytes: number;
    maxVoiceSeconds: number;
    maxCoinLedgerPageSize: number;
  };
  copy: {
    guidance: GuidanceCopy;
    announcement: string;
  };
}

export type RuntimeConfigSection = 'ai' | 'pet' | 'limits' | 'copy';

export interface RuntimeConfigBundle {
  schema: 'daxi-runtime-config/v1';
  exportedAt: string;
  config: Omit<RuntimeConfig, 'version' | 'updatedAt'>;
}

export const DEFAULT_GUIDANCE_COPY: GuidanceCopy = {
  help: '我能陪你们聊天，记住喜好，查账单、算开销，也知道小窝里的近况。想记单笔或多笔消费，点「记账」就行，不用 @我。',
  ledger: '我可以查账，但不能删账或改账。去日历选中那天，点自己的账单能编辑，左滑可以删除。',
  outfit: '我还不能自己换装或买东西。去小窝的「商店」点「已拥有」，选一件给我穿上吧。',
  care: '我在聊天里不能操作小窝，喂鱼、领金币、改名和调预算都得你们去小窝里点哦。',
  booking: '这次没记账。请用应用的「记账」按钮，或直接发「记账 鸡排11 奶茶8」，不用 @我。',
  unsupported: '这件事我还办不到。我可以陪你聊天、查账单、算开销。',
};

const VALID_CATEGORIES = new Set<PetCatalogCategory>(['background', 'bed', 'accessory', 'toy', 'decor']);
const VALID_SLOTS = new Set<PetCatalogSlot>(['neck', 'head', 'eyes', 'background', 'bed', 'toy', 'left', 'right', 'window']);
const VALID_THINKING = new Set<ThinkingLevel>(['minimal', 'low', 'medium', 'high']);
const MODEL_NAME_RE = /^[a-zA-Z0-9._-]{3,80}$/;
const ITEM_ID_RE = /^[a-z0-9_]{2,48}$/;

export function createDefaultRuntimeConfig(): RuntimeConfig {
  return {
    version: 0,
    updatedAt: null,
    ai: {
      chatModels: ['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
      dailyModel: 'gemini-3.5-flash-lite',
      dailyThinking: 'low',
      chatReplyEnabled: true,
      dailyDigestEnabled: true,
      petPersonaExtra: '',
    },
    pet: {
      minDailyBudgetCny: MIN_DAILY_BUDGET_CNY,
      maxDailyBudgetCny: MAX_DAILY_BUDGET_CNY,
      feedCostCoins: FEED_COST_COINS,
      feedGainExp: FEED_GAIN_EXP,
      expPerLevel: EXP_PER_LEVEL,
      expIncrementPerLevel: EXP_INCREMENT_PER_LEVEL,
      maxPetNameLength: MAX_PET_NAME_LENGTH,
      catalog: PET_CATALOG.map((item) => ({ ...item, enabled: true })),
      placements: {},
    },
    limits: {
      defaultAudCnyRate: DEFAULT_AUD_CNY_RATE,
      maxMediaBytes: MAX_MEDIA_BYTES,
      maxVoiceSeconds: MAX_VOICE_SECONDS,
      maxCoinLedgerPageSize: MAX_COIN_LEDGER_PAGE_SIZE,
    },
    copy: {
      guidance: { ...DEFAULT_GUIDANCE_COPY },
      announcement: '',
    },
  };
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function clampFloat(value: unknown, fallback: number, min: number, max: number, digits = 4): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(min, Math.min(max, num));
  const factor = 10 ** digits;
  return Math.round(clamped * factor) / factor;
}

function safeString(value: unknown, fallback: string, maxLen: number, allowEmpty = false): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed && !allowEmpty) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeModels(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const valid = raw
    .map((m) => (typeof m === 'string' ? m.trim() : ''))
    .filter((m) => MODEL_NAME_RE.test(m))
    .slice(0, 6);
  return valid.length > 0 ? valid : [...fallback];
}

function sanitizeArt(value: unknown, slot: PetCatalogSlot): PetArt | undefined {
  if (!value || typeof value !== 'object') return;
  const { template, mask, theme, layer, shadow, hanging } = value as PetArt;
  const art: PetArt = {};
  if (template && PET_CATALOG_MAP.get(template)?.slot === slot) art.template = template;
  if (mask && ['none','hat','bow','scarf'].includes(mask)) art.mask = mask;
  if (theme === 'dark' || theme === 'light') art.theme = theme;
  if (layer === 'front' || layer === 'back') art.layer = layer;
  if (shadow && ['normal','none','glow'].includes(shadow)) art.shadow = shadow;
  if (typeof hanging === 'boolean') art.hanging = hanging;
  return Object.keys(art).length ? art : undefined;
}

export function sanitizeCatalog(raw: unknown, fallback: AdminPetCatalogItem[]): AdminPetCatalogItem[] {
  if (!Array.isArray(raw)) return fallback.map((i) => ({ ...i }));
  const seen = new Set<string>();
  const out: AdminPetCatalogItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : '';
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 24) : '';
    const category = obj.category as PetCatalogCategory;
    const slot = obj.slot as PetCatalogSlot;
    if (!ITEM_ID_RE.test(id) || id in Object.prototype || seen.has(id) || !name) continue;
    if (!VALID_CATEGORIES.has(category) || !VALID_SLOTS.has(slot) || !PET_SLOTS[category].includes(slot)) continue;
    const imageUrl = sanitizePetImageUrl(obj.imageUrl);
    const status = obj.status as Listing;
    const art = sanitizeArt(obj.art, slot);
    seen.add(id);
    out.push({
      id,
      name,
      category,
      slot,
      price: clampInt(obj.price, 0, 0, 999999),
      enabled: status ? status === 'listed' : obj.enabled !== false,
      ...(['draft','listed','unlisted','archived'].includes(status) ? { status } : {}),
      ...(typeof obj.isDefault === 'boolean' ? { isDefault: obj.isDefault } : {}),
      ...(art ? { art } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    });
  }
  return out.length > 0 ? out : fallback.map((i) => ({ ...i }));
}

// Reads tolerate legacy records. Writes must never silently drop or clamp an item.
export function catalogError(raw: unknown, pet: RuntimeConfig['pet']): string | undefined {
  const input = raw as Partial<RuntimeConfig['pet']> | undefined;
  if (!input) return;
  for (const key of ['minDailyBudgetCny','maxDailyBudgetCny','feedCostCoins','feedGainExp',
    'expPerLevel','expIncrementPerLevel','maxPetNameLength'] as const) {
    if (input[key] !== undefined && input[key] !== pet[key]) return '宠物数值超出范围，请检查预算、喂食、经验和昵称限制';
  }
  if (input.catalog !== undefined) {
    if (!Array.isArray(input.catalog) || input.catalog.length !== pet.catalog.length) return '商品编号重复，或商品名称、分类、位置不合法';
    const defaults = new Set<string>();
    for (const [i, item] of pet.catalog.entries()) {
      const original = input.catalog[i];
      const builtIn = PET_CATALOG_MAP.get(item.id);
      if (builtIn && (item.slot !== builtIn.slot || item.status === 'draft')) return '内置商品不能修改位置类型或设为草稿';
      if (original?.art?.template && !item.art?.template) return '位置模板与商品位置不匹配';
      if (original?.id !== item.id || original.name.trim() !== item.name || item.price !== original.price ||
          (original.imageUrl && !item.imageUrl) || (original.status && !item.status)) return '请检查商品编号、名称、价格、图片或状态';
      if (!PET_CATALOG_MAP.has(item.id) && !item.imageUrl && item.status !== 'draft') return item.name + ' 需要添加图片';
      if (defaultItem(item)) {
        if (defaults.has(item.slot) || item.price !== 0 || !listedItem(item)) return '每个位置最多一件默认商品，且必须免费上架';
        defaults.add(item.slot);
      }
    }
    if (!defaults.has('background') || !defaults.has('bed')) return '必须保留默认背景和猫窝';
  }
  if (input.placements !== undefined) {
    const byId = new Map(pet.catalog.map(i => [i.id, i]));
    for (const id of Object.keys(input.placements ?? {})) {
      const category = byId.get(id)?.category;
      const kind = category === 'toy' || category === 'decor' ? 'prop' : category;
      if (!kind || pet.placements[id]?.kind !== kind) return '位置参数与商品类型不符，检查 ' + id;
    }
  }
}

export function sanitizeRuntimeConfig(
  raw: unknown,
  base: RuntimeConfig = createDefaultRuntimeConfig(),
): RuntimeConfig {
  const defaults = createDefaultRuntimeConfig();
  if (!raw || typeof raw !== 'object') {
    return {
      ...base,
      ai: { ...base.ai, chatModels: [...base.ai.chatModels] },
      pet: {
        ...base.pet,
        catalog: base.pet.catalog.map((i) => ({ ...i })),
        placements: clonePetPlacementsMap(base.pet.placements),
      },
      limits: { ...base.limits },
      copy: { ...base.copy, guidance: { ...base.copy.guidance } },
    };
  }
  const obj = raw as Record<string, unknown>;
  const aiRaw = (obj.ai && typeof obj.ai === 'object' ? obj.ai : {}) as Record<string, unknown>;
  const petRaw = (obj.pet && typeof obj.pet === 'object' ? obj.pet : {}) as Record<string, unknown>;
  const limitsRaw = (obj.limits && typeof obj.limits === 'object' ? obj.limits : {}) as Record<string, unknown>;
  const copyRaw = (obj.copy && typeof obj.copy === 'object' ? obj.copy : {}) as Record<string, unknown>;
  const guidanceRaw = (copyRaw.guidance && typeof copyRaw.guidance === 'object' ? copyRaw.guidance : {}) as Record<string, unknown>;

  const minBudget = clampInt(petRaw.minDailyBudgetCny, base.pet.minDailyBudgetCny, 1, 10000);
  const maxBudget = clampInt(petRaw.maxDailyBudgetCny, base.pet.maxDailyBudgetCny, minBudget, 1000000);

  const dailyModelCandidate = typeof aiRaw.dailyModel === 'string' ? aiRaw.dailyModel.trim() : '';
  const thinkingCandidate = aiRaw.dailyThinking as ThinkingLevel;

  return {
    version: clampInt(obj.version, base.version, 0, Number.MAX_SAFE_INTEGER),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : base.updatedAt,
    ai: {
      chatModels: sanitizeModels(aiRaw.chatModels, base.ai.chatModels),
      dailyModel: MODEL_NAME_RE.test(dailyModelCandidate) ? dailyModelCandidate : base.ai.dailyModel,
      dailyThinking: VALID_THINKING.has(thinkingCandidate) ? thinkingCandidate : base.ai.dailyThinking,
      chatReplyEnabled: typeof aiRaw.chatReplyEnabled === 'boolean' ? aiRaw.chatReplyEnabled : base.ai.chatReplyEnabled,
      dailyDigestEnabled: typeof aiRaw.dailyDigestEnabled === 'boolean' ? aiRaw.dailyDigestEnabled : base.ai.dailyDigestEnabled,
      petPersonaExtra: safeString(aiRaw.petPersonaExtra, base.ai.petPersonaExtra, 1200, true),
    },
    pet: {
      minDailyBudgetCny: minBudget,
      maxDailyBudgetCny: maxBudget,
      feedCostCoins: clampInt(petRaw.feedCostCoins, base.pet.feedCostCoins, 1, 10000),
      feedGainExp: clampInt(petRaw.feedGainExp, base.pet.feedGainExp, 1, 10000),
      expPerLevel: clampInt(petRaw.expPerLevel, base.pet.expPerLevel, 10, 100000),
      expIncrementPerLevel: clampInt(petRaw.expIncrementPerLevel, base.pet.expIncrementPerLevel, 0, 100000),
      maxPetNameLength: clampInt(petRaw.maxPetNameLength, base.pet.maxPetNameLength, 2, 32),
      catalog: sanitizeCatalog(petRaw.catalog, base.pet.catalog),
      placements: petRaw.placements !== undefined
        ? sanitizePetPlacementsMap(petRaw.placements)
        : clonePetPlacementsMap(base.pet.placements),
    },
    limits: {
      defaultAudCnyRate: clampFloat(limitsRaw.defaultAudCnyRate, base.limits.defaultAudCnyRate, 0.5, 20, 4),
      maxMediaBytes: clampInt(limitsRaw.maxMediaBytes, base.limits.maxMediaBytes, 128 * 1024, 10 * 1024 * 1024),
      maxVoiceSeconds: clampInt(limitsRaw.maxVoiceSeconds, base.limits.maxVoiceSeconds, 5, 300),
      maxCoinLedgerPageSize: clampInt(limitsRaw.maxCoinLedgerPageSize, base.limits.maxCoinLedgerPageSize, 20, 1000),
    },
    copy: {
      guidance: {
        help: safeString(guidanceRaw.help, base.copy.guidance.help || defaults.copy.guidance.help, 300),
        ledger: safeString(guidanceRaw.ledger, base.copy.guidance.ledger || defaults.copy.guidance.ledger, 300),
        outfit: safeString(guidanceRaw.outfit, base.copy.guidance.outfit || defaults.copy.guidance.outfit, 300),
        care: safeString(guidanceRaw.care, base.copy.guidance.care || defaults.copy.guidance.care, 300),
        booking: safeString(guidanceRaw.booking, base.copy.guidance.booking || defaults.copy.guidance.booking, 300),
        unsupported: safeString(guidanceRaw.unsupported, base.copy.guidance.unsupported || defaults.copy.guidance.unsupported, 300),
      },
      announcement: safeString(copyRaw.announcement, base.copy.announcement, 240, true),
    },
  };
}

export function exportRuntimeConfigBundle(config: RuntimeConfig): RuntimeConfigBundle {
  return {
    schema: 'daxi-runtime-config/v1',
    exportedAt: new Date().toISOString(),
    config: {
      ai: { ...config.ai, chatModels: [...config.ai.chatModels] },
      pet: {
        ...config.pet,
        catalog: config.pet.catalog.map((i) => ({ ...i })),
        placements: clonePetPlacementsMap(config.pet.placements),
      },
      limits: { ...config.limits },
      copy: { ...config.copy, guidance: { ...config.copy.guidance } },
    },
  };
}

export function parseImportConfigBundle(
  raw: unknown,
): { ok: true; config: RuntimeConfig } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: '配置 JSON 格式无效' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schema !== undefined && obj.schema !== 'daxi-runtime-config/v1') {
    return { ok: false, error: '不支持的配置版本标识' };
  }
  const payload = obj.config && typeof obj.config === 'object' ? obj.config : obj;
  const parsed = payload as Record<string, unknown>;
  if (!parsed.ai && !parsed.pet && !parsed.limits && !parsed.copy) {
    return { ok: false, error: 'JSON 中未找到 ai / pet / limits / copy 配置段' };
  }
  const sanitized = sanitizeRuntimeConfig(parsed, createDefaultRuntimeConfig());
  return { ok: true, config: sanitized };
}

export function getPublicRuntimeConfig(config: RuntimeConfig) {
  return {
    version: config.version,
    updatedAt: config.updatedAt,
    defaultAudCnyRate: config.limits.defaultAudCnyRate,
    maxMediaBytes: config.limits.maxMediaBytes,
    maxVoiceSeconds: config.limits.maxVoiceSeconds,
    announcement: config.copy.announcement,
    pet: {
      minDailyBudgetCny: config.pet.minDailyBudgetCny,
      maxDailyBudgetCny: config.pet.maxDailyBudgetCny,
      feedCostCoins: config.pet.feedCostCoins,
      feedGainExp: config.pet.feedGainExp,
      expPerLevel: config.pet.expPerLevel,
      expIncrementPerLevel: config.pet.expIncrementPerLevel,
      maxPetNameLength: config.pet.maxPetNameLength,
      catalog: config.pet.catalog.filter(listedItem),
      unlistedCatalog: config.pet.catalog.filter((item) => !listedItem(item) && item.status !== 'draft'),
      placements: Object.fromEntries(config.pet.catalog.filter(i => i.status !== 'draft' && config.pet.placements[i.id])
        .map(i => [i.id, config.pet.placements[i.id]])),
    },
  };
}
