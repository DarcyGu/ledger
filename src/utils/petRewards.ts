import { STORED_PET_RULES } from '../../edge-functions/_lib/petConfig';
import type { Expense } from '../types/expense';
import { DAILY_TASKS, TASK_REWARDS, parsePetBudget, type PetReward, type SharedPetState } from '../types/pet';
import { getExpenseCnyAmount } from './currency';
import { addDaysToKey } from './date';
import { isNoSpendExpense } from './streak';

interface PetRewardInput {
  pet: SharedPetState | null;
  myUserId: string;
  partnerId: string;
  expenses: readonly Expense[];
  todayKey: string;
  audToCnyRate: number;
  ledgerPending: boolean;
}

// The navigation badge and the pet's claim buttons must use the same local day and account.
export function getPetRewards({
  pet, myUserId, partnerId, expenses, todayKey, audToCnyRate, ledgerPending,
}: PetRewardInput) {
  const partnerBudget = parsePetBudget(pet?.budgetsByUser?.[partnerId], STORED_PET_RULES);
  const myBudget = parsePetBudget(pet?.budgetsByUser?.[myUserId], STORED_PET_RULES);
  const yesterdayKey = addDaysToKey(todayKey, -1);
  let hasYesterdayRecord = false;
  let yesterdaySpent = 0;
  let todaySpent = 0;
  for (const item of expenses) {
    if (item.isMine === false) continue;
    if (item.date === yesterdayKey) {
      hasYesterdayRecord = true;
      if (!isNoSpendExpense(item)) yesterdaySpent += getExpenseCnyAmount(item, audToCnyRate);
    } else if (item.date === todayKey && !isNoSpendExpense(item)) {
      todaySpent += getExpenseCnyAmount(item, audToCnyRate);
    }
  }
  const yesterdaySpentCny = Math.round(yesterdaySpent * 100) / 100;
  const todaySpentCny = Math.round(todaySpent * 100) / 100;
  const receipt = pet?.lastClaimByUser?.[myUserId];
  const lastClaimForYesterday = receipt?.date === yesterdayKey ? receipt : null;
  const claimedYesterday = Boolean(pet?.claimedDaysByUser?.[myUserId]?.includes(yesterdayKey));
  const potentialClaimCoins = myBudget === null ? 0 : Math.max(0, Math.floor(myBudget - yesterdaySpentCny));
  const settlementOpen = !ledgerPending && myBudget !== null && !claimedYesterday;
  const canClaim = settlementOpen && hasYesterdayRecord && potentialClaimCoins > 0;
  const needsRecord = settlementOpen && !hasYesterdayRecord;

  const tasks = pet?.dailyTasksByUser?.[myUserId]?.[todayKey] ?? {};
  const available: PetReward[] = DAILY_TASKS.filter(id => tasks[id] === 'done');
  if (canClaim) available.push('yesterday');
  const availableCoins = available.reduce((sum, id) =>
    sum + (id === 'yesterday' ? potentialClaimCoins : TASK_REWARDS[id]), 0);

  return {
    partnerBudget, myBudget, yesterdayKey, hasYesterdayRecord, yesterdaySpentCny, todaySpentCny,
    lastClaimForYesterday, claimedYesterday, potentialClaimCoins, canClaim, needsRecord,
    tasks, available, availableCoins, hasReward: partnerBudget !== null && availableCoins > 0,
  };
}
