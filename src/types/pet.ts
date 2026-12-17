export {
  EXP_INCREMENT_PER_LEVEL,
  EXP_PER_LEVEL,
  FEED_COST_COINS,
  FEED_GAIN_EXP,
  MAX_ACTION_HISTORY,
  MAX_DAILY_BUDGET_CNY,
  MAX_PET_NAME_LENGTH,
  MIN_DAILY_BUDGET_CNY,
  PET_CATEGORIES,
  equippedPetItems,
  ownsPetItem,
  placePetItem,
  PET_CATALOG,
  PET_CATALOG_MAP,
  PET_SPECIES,
  petSenderId,
  computePetLevel,
  getExpRequiredForLevel,
  normalizePetName,
  parsePetBudget,
  type PetCatalogCategory,
  type PetCatalogItem,
  type PetCatalogSlot,
  type PetClaimReceipt,
  type PetCoinLedgerEntry,
  type PetCoinLedgerType,
  type PetDecorSlot,
  type PetLastAction,
  type SharedPetState,
} from '../../edge-functions/_lib/petConfig';

import type { PartnerInfo } from './expense';
import type { PetCoinLedgerEntry, SharedPetState } from '../../edge-functions/_lib/petConfig';

export interface PetStateResponse {
  pet: SharedPetState | null;
  partner: PartnerInfo;
}

export interface PetCoinLedgerResponse {
  entries: PetCoinLedgerEntry[];
  total?: number;
  hasMore?: boolean;
  partner: PartnerInfo;
}

export interface PetClaimResponse extends PetStateResponse {
  earnedCoins: number;
  budgetCny: number;
  spentCny: number;
  yesterdayKey: string;
}

export interface PetFeedResponse extends PetStateResponse {
  feedCount: number;
  spentCoins: number;
  gainedExp: number;
  leveledUp: boolean;
}
