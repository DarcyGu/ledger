import type { PetLastAction, SharedPetState } from '../types/pet';
import { formatDateKey } from './date';

export function todaysServings(pet: SharedPetState | null, myId: string, partnerId: string, todayKey: string) {
  return [myId, partnerId].flatMap(uid => {
    const feed = pet?.lastFeedByUser?.[uid];
    return feed && formatDateKey(new Date(feed.createdAt)) === todayKey ? [{ uid, foodId: feed.foodId }] : [];
  });
}

// Display the price paid at the time, even if the item has since been repriced
// or removed. Leave the full stored description intact for the pet's memory.
export function petActivity(action: PetLastAction): PetLastAction & { coinDelta?: number; taskBonus?: number } {
  if (action.spentCoins) {
    return { ...action, coinDelta: -action.spentCoins, taskBonus: action.reward };
  }
  const purchase = action.summary.match(/^花费 (\d+) 金币(购买了「.+」)$/);
  if (purchase) return { ...action, summary: purchase[2], coinDelta: -Number(purchase[1]) };
  const settlement = action.summary.match(/^领取了昨日结算 \+(\d+) 金币$/);
  if (settlement) return { ...action, summary: '领取了昨日结算', coinDelta: Number(settlement[1]) };
  return { ...action, coinDelta: action.reward };
}
