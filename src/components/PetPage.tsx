import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown, ChevronRight, Fish, Gift, Pencil,
} from 'lucide-react';
import type { Expense, PartnerInfo } from '../types/expense';
import {
  FEED_COST_COINS,
  FEED_GAIN_EXP,
  MAX_ACTION_HISTORY,
  MAX_DAILY_BUDGET_CNY,
  MAX_PET_NAME_LENGTH,
  normalizePetName,
  MIN_DAILY_BUDGET_CNY,
  PET_CATALOG,
  PET_CATALOG_MAP,
  computePetLevel,
  parsePetBudget,
  type PetCatalogCategory,
  type PetFeedResponse,
  type SharedPetState,
} from '../types/pet';
import { getExpenseCnyAmount } from '../utils/currency';
import { addDaysToKey, formatChineseShortDate, formatCurrency } from '../utils/date';
import { isNoSpendExpense } from '../utils/streak';
import { useToast } from './BottomToast';
import { PetItemPreviewIcon, SiameseCatScene } from './SiameseCatScene';
import { PetSheet } from './PetSheet';
import './PetPage.css';

interface PetPageProps {
  myUserId: string;
  partner: PartnerInfo;
  pet: SharedPetState | null;
  isLoading: boolean;
  expenses: Expense[];
  todayKey: string;
  audToCnyRate: number;
  onAdopt: (name: string, partnerDailyBudget: number) => Promise<void>;
  onClaimYesterday: (yesterdayKey: string) => Promise<number>;
  onFeed: (mode?: 'once' | 'all') => Promise<PetFeedResponse>;
  onSetPartnerBudget: (dailyBudget: number) => Promise<void>;
  onUpdatePet: (payload: { name?: string; itemId?: string; equip?: boolean }) => Promise<void>;
  onGoToDate: (dateKey: string) => void;
}

function formatRelativeActionTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} 天前`;
}

const ENABLE_PET_SHOP = false;

// The full log also contains XP and level-up details. Keep the home line short.
function shortAction(summary: string) {
  const batch = summary.match(/^一键投喂了 (\d+) 次小鱼干/);
  if (batch) return `喂了 ${batch[1]} 条小鱼干`;
  if (summary.startsWith('投喂了小鱼干')) return '喂了小鱼干';
  return summary.replace(/^将 .+ 的每日预算设为 /, '设置了每日预算 ').replace('把小猫名字改为了', '改名为');
}

const sheetTitles = {
  adopt: '领养暹罗猫',
  firstBudget: '一起养猫',
  profile: '成长档案',
  rename: '修改昵称',
  feed: '一键投喂',
  wallet: '金币与预算',
  budget: '修改每日预算',
  history: '最近动态',
  shop: '小窝装扮',
};
type Sheet = keyof typeof sheetTitles;

function Coin() {
  return <span className="pet-coin" aria-hidden="true" />;
}

export const PetPage: React.FC<PetPageProps> = ({
  myUserId,
  partner,
  pet,
  isLoading,
  expenses,
  todayKey,
  audToCnyRate,
  onAdopt,
  onClaimYesterday,
  onFeed,
  onSetPartnerBudget,
  onUpdatePet,
  onGoToDate,
}) => {
  const yesterdayKey = useMemo(() => addDaysToKey(todayKey, -1), [todayKey]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [name, setName] = useState('');
  const [budget, setBudget] = useState('');
  const [formError, setFormError] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [shopTab, setShopTab] = useState<PetCatalogCategory>('accessory');
  const [previewItemId, setPreviewItemId] = useState<string | null>(null);
  const [happyPulseKey, setHappyPulseKey] = useState(0);
  const { toast, showSuccess, showError, clearToast } = useToast(2800);
  const [, setTimeTick] = useState(0);

  const partnerBudget = useMemo(
    () => parsePetBudget(pet?.budgetsByUser?.[partner.id]),
    [partner.id, pet?.budgetsByUser],
  );

  const myBudget = useMemo(
    () => parsePetBudget(pet?.budgetsByUser?.[myUserId]),
    [myUserId, pet?.budgetsByUser],
  );

  const { hasYesterdayRecord, yesterdaySpentCny, todaySpentCny } = useMemo(() => {
    let yHasRecord = false;
    let ySpent = 0;
    let tSpent = 0;
    for (const item of expenses) {
      if (item.isMine === false) continue;
      if (item.date === yesterdayKey) {
        yHasRecord = true;
        if (!isNoSpendExpense(item)) {
          ySpent += getExpenseCnyAmount(item, audToCnyRate);
        }
      } else if (item.date === todayKey) {
        if (!isNoSpendExpense(item)) {
          tSpent += getExpenseCnyAmount(item, audToCnyRate);
        }
      }
    }
    return {
      hasYesterdayRecord: yHasRecord,
      yesterdaySpentCny: Math.round(ySpent * 100) / 100,
      todaySpentCny: Math.round(tSpent * 100) / 100,
    };
  }, [audToCnyRate, expenses, todayKey, yesterdayKey]);

  const claimedYesterday = useMemo(
    () => Boolean(pet?.claimedDaysByUser?.[myUserId]?.includes(yesterdayKey)),
    [myUserId, pet?.claimedDaysByUser, yesterdayKey],
  );

  const lastClaimForYesterday = useMemo(() => {
    const receipt = pet?.lastClaimByUser?.[myUserId];
    return receipt && receipt.date === yesterdayKey ? receipt : null;
  }, [myUserId, pet?.lastClaimByUser, yesterdayKey]);

  const potentialClaimCoins =
    myBudget !== null ? Math.max(0, Math.floor(myBudget - yesterdaySpentCny)) : 0;

  const levelInfo = useMemo(
    () => computePetLevel(pet?.exp ?? 0),
    [pet?.exp],
  );

  const shopItems = useMemo(
    () => PET_CATALOG.filter((item) => item.category === shopTab),
    [shopTab],
  );

  const previewItem = useMemo(
    () => (previewItemId ? PET_CATALOG_MAP.get(previewItemId) ?? null : null),
    [previewItemId],
  );

  const effectiveAccessories = useMemo(() => {
    if (!pet) return [];
    if (previewItem && previewItem.category === 'accessory') {
      return Array.from(new Set([...pet.equippedAccessories, previewItem.id]));
    }
    return pet.equippedAccessories;
  }, [pet, previewItem]);

  const effectiveDecorations = useMemo(() => {
    if (!pet) return [];
    if (previewItem && previewItem.category === 'decor') {
      return Array.from(new Set([...pet.equippedDecorations, previewItem.id]));
    }
    return pet.equippedDecorations;
  }, [pet, previewItem]);

  const actionHistory = useMemo(() => {
    if (!pet) return [];
    if (Array.isArray(pet.actionHistory) && pet.actionHistory.length > 0) {
      return pet.actionHistory.slice(0, MAX_ACTION_HISTORY);
    }
    return pet.lastAction ? [pet.lastAction] : [];
  }, [pet]);

  useEffect(() => {
    if (actionHistory.length === 0) return;
    const timer = window.setInterval(() => {
      setTimeTick((t) => t + 1);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [actionHistory.length]);

  function openSheet(next: Sheet) {
    if (!sheet) opener.current = document.activeElement as HTMLElement | null;
    setFormError('');
    clearToast();
    if (next === 'adopt' || next === 'rename') setName(pet?.name ?? '');
    if (next === 'budget' || next === 'firstBudget' || next === 'adopt') {
      setBudget(partnerBudget?.toString() ?? '');
    }
    setSheet(next);
  }

  function closeSheet() {
    setSheet(null);
    setPreviewItemId(null);
    const trigger = opener.current;
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  }

  const runAction = async (key: string, fn: () => Promise<void>) => {
    if (busyAction) return;
    clearToast();
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      const message = err instanceof Error ? err.message : '操作失败，请稍后重试';
      if (key === 'budget' || key === 'rename') setFormError(message);
      else showError(message);
    } finally {
      setBusyAction(null);
    }
  };

  function saveForm(e: React.FormEvent) {
    e.preventDefault();
    const nickname = normalizePetName(name);
    if ((sheet === 'adopt' || sheet === 'rename') && !nickname) {
      setFormError(`请输入 1 到 ${MAX_PET_NAME_LENGTH} 字的小猫昵称`);
      return;
    }
    if (sheet === 'rename' && nickname) {
      void runAction('rename', async () => {
        await onUpdatePet({ name: nickname });
        closeSheet();
        showSuccess(`已改名为「${nickname}」`);
      });
      return;
    }
    const amount = /^\d+$/.test(budget.trim()) ? parsePetBudget(budget) : null;
    if (amount === null) {
      setFormError(`请输入 ${MIN_DAILY_BUDGET_CNY} 到 ${MAX_DAILY_BUDGET_CNY} 之间的整数金额`);
      return;
    }
    void runAction('budget', async () => {
      if (sheet === 'adopt' && nickname) {
        await onAdopt(nickname, amount);
        showSuccess(`欢迎「${nickname}」回家`);
      } else {
        await onSetPartnerBudget(amount);
        showSuccess(`已为 ${partner.username} 设定每日预算 ¥${amount}`);
      }
      if (sheet !== 'budget') setHappyPulseKey(k => k + 1);
      closeSheet();
    });
  }

  const ready = pet && partnerBudget !== null;
  const loading = !pet && isLoading;
  const canClaim = myBudget !== null && !claimedYesterday && hasYesterdayRecord && potentialClaimCoins > 0;
  const needsRecord = myBudget !== null && !claimedYesterday && !hasYesterdayRecord;
  const busy = busyAction !== null;
  const { level, stageLabel, expInLevel, expForNextLevel } = levelInfo;
  const remainingFeeds = Math.ceil((expForNextLevel - expInLevel) / FEED_GAIN_EXP);
  const maxFeeds = Math.floor((pet?.coins ?? 0) / FEED_COST_COINS);
  const feedCost = maxFeeds * FEED_COST_COINS;
  const latest = actionHistory[0];
  const progress = (
    <span className="pet-progress" role="progressbar" aria-label="成长值" aria-valuenow={expInLevel}
      aria-valuemin={0} aria-valuemax={expForNextLevel}>
      <span style={{ width: `${Math.min(100, expInLevel / expForNextLevel * 100)}%` }} />
    </span>
  );

  function handleSettlement() {
    if (needsRecord) {
      onGoToDate(yesterdayKey);
    } else if (canClaim) {
      void runAction('claim', async () => {
        const earned = await onClaimYesterday(yesterdayKey);
        if (sheet) closeSheet();
        setHappyPulseKey(k => k + 1);
        showSuccess(`已领取昨日结算 +${earned} 金币`);
      });
    } else {
      openSheet('wallet');
    }
  }

  function handleFeed(mode: 'once' | 'all') {
    if (!maxFeeds) {
      openSheet('wallet');
      return;
    }
    void runAction('feed', async () => {
      const res = await onFeed(mode);
      if (sheet) closeSheet();
      setHappyPulseKey(k => k + 1);
      const levelUp = res.leveledUp && res.pet ? `，升至 Lv.${res.pet.level}` : '';
      showSuccess(`投喂了 ${res.feedCount} 条小鱼干，成长值 +${res.gainedExp}${levelUp}`);
    });
  }

  const handleItemAction = (itemId: string) => {
    void runAction(`item:${itemId}`, async () => {
      await onUpdatePet({ itemId });
      setPreviewItemId(null);
      setHappyPulseKey((k) => k + 1);
    });
  };

  const claimLabel = canClaim ? `领 ${potentialClaimCoins}`
    : needsRecord ? '去补记' : claimedYesterday ? '已领取' : '结算';
  const setupLabel = pet ? '设置每日预算' : '领养暹罗猫';
  const sheetParent = sheet === 'rename' ? 'profile' : sheet === 'budget' ? 'wallet' : null;

  return (
    <section aria-label="双人暹罗猫小窝" className="pet-home mx-auto flex w-full max-w-5xl flex-1 flex-col px-3.5 sm:px-6">
      <div className="pet-content" inert={!!sheet}>
        <div className="pet-overview">
          {ready ? (
            <>
              <button type="button" className="pet-title" onClick={() => openSheet('profile')}
                aria-label={`${pet.name}，Lv.${level}，成长档案与改名`}>
                <span className="pet-name"><span className="truncate">{pet.name}</span><ChevronDown size={16} /></span>
                <span className="pet-level font-num">Lv.{level}{progress}</span>
              </button>
              <button type="button" className="pet-balance" onClick={() => openSheet('wallet')}
                aria-label={`双人金币池 ${pet.coins} 金币，查看金币与预算`}>
                <span className="text-[11px] text-slate-400">双人金币池</span>
                <span className="pet-amount font-num"><Coin /><span className="truncate">{pet.coins}</span><ChevronDown size={15} /></span>
              </button>
            </>
          ) : (
            <div className="pet-title">
              <h1 className="pet-name truncate">{loading ? '正在回家…' : pet?.name ?? '海豹重点色暹罗猫'}</h1>
              {!loading && <span className="w-full truncate text-xs text-slate-400">与{partner.username}共同养育</span>}
            </div>
          )}
        </div>

        <div className="pet-stage rounded-3xl bg-[#fbfbfa] text-slate-900 shadow-[0_8px_28px_rgba(0,0,0,0.24)]">
          <div className="pet-scene">
            <SiameseCatScene
              level={level}
              petName={pet?.name}
              interactive={!loading}
              equippedAccessories={ENABLE_PET_SHOP ? effectiveAccessories : []}
              equippedDecorations={ENABLE_PET_SHOP ? effectiveDecorations : []}
              externalHappyKey={happyPulseKey}
            />
          </div>
          {ready ? (
            <div className="pet-controls">
              <button type="button" className={toast ? 'pet-recent invisible' : 'pet-recent'}
                onClick={() => openSheet('history')} aria-label={sheetTitles.history}>
                <span className="truncate">
                  {latest
                    ? `${latest.actorId === myUserId ? '我' : latest.actorName}${shortAction(latest.summary)}`
                    : `与${partner.username}共同养育`}
                </span>
                {latest && <span className="pet-when">{formatRelativeActionTime(latest.createdAt)}</span>}
                <ChevronRight size={15} />
              </button>
              <div className="pet-actions">
                <button type="button" className={canClaim || needsRecord ? 'pet-reward bg-emerald-50 text-emerald-700' : 'pet-reward bg-slate-100 text-slate-600'} onClick={handleSettlement}
                  disabled={busy} aria-label={canClaim ? `领取昨日 ${potentialClaimCoins} 金币` : `${claimLabel}，昨日结算`}>
                  <Gift size={19} />{busyAction === 'claim' ? '领取中…' : claimLabel}
                </button>
                <div className="pet-feed bg-emerald-500">
                  <button type="button" onClick={() => handleFeed('once')} disabled={busy}>
                    <Fish size={20} />
                    {busyAction === 'feed' ? '投喂中…' : maxFeeds > 0
                      ? <>喂小鱼干<span className="pet-price"><Coin />{FEED_COST_COINS}</span></>
                      : <>喂小鱼干<span className="pet-insufficient">金币不足</span></>}
                  </button>
                  {maxFeeds > 0 && <button type="button" aria-label="一键投喂全部小鱼干" disabled={busy}
                    onClick={() => openSheet('feed')}><ChevronDown size={18} /></button>}
                </div>
              </div>
            </div>
          ) : !loading && (
            <div className="pet-controls">
              <p className="mb-3 text-center text-sm text-slate-600">{pet ? '设好对方的每日预算，就能一起照顾它了' : '给小猫取个名字，接它回家吧'}</p>
              <button type="button" className="pet-primary" onClick={() => openSheet(pet ? 'firstBudget' : 'adopt')}>
                {setupLabel}
              </button>
            </div>
          )}
        </div>
      </div>

      {sheet && (
        <PetSheet title={sheetTitles[sheet]} onClose={closeSheet} busy={busy}
          onBack={sheetParent ? () => openSheet(sheetParent) : undefined}>
          {(sheet === 'adopt' || sheet === 'firstBudget' || sheet === 'rename' || sheet === 'budget') && (
            <form className="grid gap-4" onSubmit={saveForm} onChange={() => setFormError('')} noValidate>
              {(sheet === 'adopt' || sheet === 'rename') && (
                <label className="pet-field">
                  小猫昵称
                  <input type="text" value={name} readOnly={busy} onChange={e => setName(e.target.value)}
                    placeholder="例如：麻薯" maxLength={MAX_PET_NAME_LENGTH} enterKeyHint={sheet === 'adopt' ? 'next' : 'done'} />
                </label>
              )}
              {sheet !== 'rename' && (
                <>
                  <label className="pet-field">
                    为 {partner.username} 设定每日预算（元）
                    <input type="text" inputMode="numeric" enterKeyHint="done" autoComplete="off" readOnly={busy}
                      placeholder={`输入 ${MIN_DAILY_BUDGET_CNY}–${MAX_DAILY_BUDGET_CNY} 之间的整数`}
                      value={budget} onChange={e => setBudget(e.target.value)} />
                  </label>
                  <p className="pet-caption">你们互相设定预算。每天记账后，次日可把各自的预算结余按整数领到双人金币池。</p>
                </>
              )}
              {formError && <p className="text-sm text-red-700" role="alert">{formError}</p>}
              <button type="submit" className="pet-primary" disabled={busy}>
                {busy ? '保存中…' : sheet === 'adopt' ? '领养并保存预算' : sheet === 'firstBudget' ? '保存并进入小窝' : '保存'}
              </button>
            </form>
          )}
          {pet && sheet === 'profile' && (
            <>
              <div className="pet-row">
                <div className="min-w-0">
                  <div className="truncate text-xl font-bold">{pet.name}</div>
                  <p className="pet-caption">Lv.{level} · {stageLabel}</p>
                </div>
                <button className="pet-link" type="button" onClick={() => openSheet('rename')}><Pencil size={16} />改名</button>
              </div>
              <div>
                <div className="pet-row mb-2 text-sm"><span>再喂 {remainingFeeds} 条小鱼干升级</span><span>{expInLevel} / {expForNextLevel}</span></div>
                {progress}
              </div>
              <div className="pet-group">
                <div className="pet-row"><span>累计投喂</span><strong>{pet.totalFeeds} 次</strong></div>
                <div className="pet-row"><span>每条小鱼干</span><span>{FEED_COST_COINS} 金币 · 成长值 +{FEED_GAIN_EXP}</span></div>
              </div>
              <button type="button" className="pet-primary" onClick={() => openSheet('history')}>{sheetTitles.history}</button>
              {ENABLE_PET_SHOP && <button type="button" onClick={() => openSheet('shop')}>小窝装扮</button>}
            </>
          )}
          {sheet === 'history' && (
            <>
              <p className="pet-caption">与{partner.username}共同养育 · 最近 {actionHistory.length} 条动态</p>
              <ol className="pet-history">
                {actionHistory.map((entry, index) => (
                  <li key={entry.createdAt + index}>
                    <p>{entry.actorId === myUserId ? '我' : entry.actorName}{entry.summary.replace(/^将 (.+) 的每日预算设为/, '将$1的每日预算设为')}</p>
                    <time className="pet-caption" dateTime={entry.createdAt}>{formatRelativeActionTime(entry.createdAt)}</time>
                  </li>
                ))}
              </ol>
            </>
          )}
          {pet && sheet === 'feed' && (
            <>
              <div className="pet-row"><strong className="text-xl">{maxFeeds} 条小鱼干</strong><span>成长值 +{maxFeeds * FEED_GAIN_EXP}</span></div>
              <div className="pet-group">
                <div className="pet-row"><span>双人金币池</span><span>{pet.coins} 金币</span></div>
                <div className="pet-row"><span>投喂后剩余</span><strong>{pet.coins - feedCost} 金币</strong></div>
              </div>
              <button type="button" className="pet-primary" disabled={busy || !maxFeeds} onClick={() => handleFeed('all')}>
                {busy ? '投喂中…' : maxFeeds ? `花 ${feedCost} 金币全部投喂` : '金币不足'}
              </button>
            </>
          )}
          {pet && sheet === 'wallet' && (
            <>
              <div className="pet-row"><strong>双人金币池</strong><span className="flex items-center gap-2 text-2xl font-bold"><Coin />{pet.coins}</span></div>
              <div className="pet-group">
                <div className="pet-row"><span>昨日预算 · {formatChineseShortDate(yesterdayKey)}</span>
                  <span>{myBudget === null && !lastClaimForYesterday ? '待设定' : `¥${lastClaimForYesterday?.budget ?? myBudget}`}</span></div>
                <div className="pet-row"><span>昨日消费</span><span>{lastClaimForYesterday || hasYesterdayRecord ? formatCurrency(lastClaimForYesterday?.spent ?? yesterdaySpentCny) : '暂无记录'}</span></div>
                <div className="pet-row"><span>{claimedYesterday ? '昨日已结算' : '可领取'}</span>
                  <strong>{lastClaimForYesterday?.coins ?? (canClaim ? potentialClaimCoins : 0)} 金币</strong></div>
              </div>
              <div className="pet-group">
                <div className="pet-row"><span>{partner.username} 为我设的每日预算</span><span>{myBudget === null ? '待设定' : `¥${myBudget}`}</span></div>
                <div className="pet-row"><span>我今日已花</span><span>{formatCurrency(todaySpentCny)}</span></div>
                <button type="button" className="pet-row w-full" onClick={() => openSheet('budget')}>
                  <span>我给 {partner.username} 的每日预算</span>
                  <span className="pet-link">¥{partnerBudget} <Pencil size={15} /></span>
                </button>
              </div>
              {canClaim || needsRecord ? (
                <button type="button" className="pet-primary" disabled={busy} onClick={handleSettlement}>
                  {busy ? '处理中…' : needsRecord ? '昨日无记录，去补记' : `领取昨日 ${potentialClaimCoins} 金币`}
                </button>
              ) : (
                <p className="pet-caption text-center">{claimedYesterday ? '今天已领取昨日结余' : myBudget === null
                  ? `等待 ${partner.username} 为你设定每日预算` : '昨日结余不足 1 元，暂无可领取的金币'}</p>
              )}
            </>
          )}
          {ENABLE_PET_SHOP && pet && sheet === 'shop' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <div role="tablist" aria-label="装扮分类" className="flex items-center gap-4">
                <button
                  type="button"
                  role="tab"
                  aria-selected={shopTab === 'accessory'}
                  onClick={() => setShopTab('accessory')}
                  className={`min-h-[36px] text-sm font-semibold pb-1 border-b-2 transition-colors ${
                    shopTab === 'accessory'
                      ? 'text-emerald-600 border-emerald-500'
                      : 'text-slate-500 border-transparent'
                  }`}
                >
                  小猫配饰
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={shopTab === 'decor'}
                  onClick={() => setShopTab('decor')}
                  className={`min-h-[36px] text-sm font-semibold pb-1 border-b-2 transition-colors ${
                    shopTab === 'decor'
                      ? 'text-emerald-600 border-emerald-500'
                      : 'text-slate-500 border-transparent'
                  }`}
                >
                  小窝家具
                </button>
              </div>
              <span className="font-num text-xs text-slate-500">
                已解锁 {pet.unlockedItems.length}/{PET_CATALOG.length}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {shopItems.map((item) => {
                const isUnlocked = pet.unlockedItems.includes(item.id);
                const isEquipped =
                  item.category === 'accessory'
                    ? pet.equippedAccessories.includes(item.id)
                    : pet.equippedDecorations.includes(item.id);
                const isPreviewing = previewItemId === item.id;
                const canAfford = pet.coins >= item.price;
                const isBusy = busyAction === `item:${item.id}`;

                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl p-2 flex flex-col items-center justify-between gap-2 transition-colors ${
                      isPreviewing
                        ? 'bg-amber-50 border border-amber-300'
                        : isEquipped
                          ? 'bg-emerald-50/70 border border-emerald-200'
                          : 'bg-slate-100/80 border border-transparent'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (!isEquipped) setPreviewItemId(isPreviewing ? null : item.id);
                      }}
                      aria-label={
                        isEquipped
                          ? `${item.name}已穿戴`
                          : isPreviewing
                            ? `取消预览${item.name}`
                            : `预览${item.name}`
                      }
                      className="flex flex-col items-center w-full pt-0.5 active:opacity-80"
                    >
                      <PetItemPreviewIcon
                        itemId={item.id}
                        className={`w-12 h-12 ${
                          isPreviewing ? 'ring-2 ring-amber-400' : ''
                        }`}
                      />
                      <span className="mt-1 text-[11px] font-medium text-slate-700 leading-tight text-center">
                        {item.name}
                      </span>
                    </button>

                    {isUnlocked ? (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => handleItemAction(item.id)}
                        className={`w-full min-h-[38px] rounded-xl text-xs font-semibold transition-colors ${
                          isEquipped
                            ? 'bg-white border border-emerald-500 text-emerald-700 active:bg-emerald-50'
                            : 'bg-emerald-500 text-white active:bg-emerald-600'
                        }`}
                      >
                        {isBusy
                          ? '切换中'
                          : isEquipped
                            ? '卸下'
                            : item.category === 'accessory'
                              ? '穿戴'
                              : '摆放'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!canAfford || busyAction !== null}
                        onClick={() => handleItemAction(item.id)}
                        className="w-full min-h-[38px] rounded-xl font-num text-xs font-semibold bg-emerald-500 text-white active:bg-emerald-600 disabled:bg-slate-200 disabled:text-slate-400 transition-colors"
                      >
                        {isBusy ? '购买中' : `${item.price} 币`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          )}
        </PetSheet>
      )}
      {toast}
    </section>
  );
};
