export {
  EXP_PER_LEVEL,
  FEED_COST_COINS,
  FEED_GAIN_EXP,
  MAX_ACTION_HISTORY,
  MAX_DAILY_BUDGET_CNY,
  MAX_PET_NAME_LENGTH,
  MIN_DAILY_BUDGET_CNY,
  PET_CATALOG,
  PET_CATALOG_MAP,
  PET_SPECIES,
  computePetLevel,
  normalizePetName,
  parsePetBudget,
  type PetCatalogCategory,
  type PetCatalogItem,
  type PetCatalogSlot,
  type PetClaimReceipt,
  type PetDecorSlot,
  type PetLastAction,
  type SharedPetState,
} from '../../edge-functions/_lib/petConfig';

import type { PartnerInfo } from './expense';
import type { SharedPetState } from '../../edge-functions/_lib/petConfig';

export interface PetStateResponse {
  pet: SharedPetState | null;
  partner: PartnerInfo;
}

export interface PetClaimResponse extends PetStateResponse {
  earnedCoins: number;
  budgetCny: number;
  spentCny: number;
  yesterdayKey: string;
}
