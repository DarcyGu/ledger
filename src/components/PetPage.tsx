import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { useEdgeSwipeBack } from '../hooks/useEdgeSwipeBack';
import {
  ChevronDown, ChevronLeft, ChevronRight, Fish, Gift, Pencil, ShoppingBag,
} from 'lucide-react';
import type { Expense, PartnerInfo } from '../types/expense';
import {
  MAX_ACTION_HISTORY,
  DAILY_TASKS,
  TASK_REWARDS,
  normalizePetName,
  equippedPetItems,
  ownsPetItem,
  placePetItem,
  computePetLevel,
  parsePetBudget,
  type PetCatalogItem,
  type PetFeedResponse,
  type PetReward,
  type PetTaskInput,
  type SharedPetState,
} from '../types/pet';
import { getExpenseCnyAmount } from '../utils/currency';
import { petActivity } from '../utils/petActivity';
import { addDaysToKey, formatChineseShortDate, formatCurrency, formatDateKey } from '../utils/date';
import { isNoSpendExpense } from '../utils/streak';
import { STORED_PET_RULES, templateOf } from '../../edge-functions/_lib/petConfig';
import type { RuntimeConfig } from '../../edge-functions/_lib/runtimeConfig';
import { usePetConfig, refreshPetConfig } from '../hooks/usePetPlacements';
import { useToast } from './BottomToast';
import { PetShop, Coin } from './PetShop';
import { SiameseCatScene } from './SiameseCatScene';
import { PetSheet } from './PetSheet';

interface PetPageProps {
  studio?: { config: RuntimeConfig['pet']; items: PetCatalogItem[]; shop: boolean; selected: PetCatalogItem };
  onBack: () => void;
  myUserId: string;
  partner: PartnerInfo;
  pet: SharedPetState | null;
  isLoading: boolean;
  onRetry?: () => void;
  expenses: Expense[];
  todayKey: string;
  audToCnyRate: number;
  onAdopt: (name: string, partnerDailyBudget: number) => Promise<void>;
  onClaimYesterday: (yesterdayKey: string) => Promise<number>;
  onFeed: (expectedCost: number) => Promise<PetFeedResponse>;
  onTask: (input: PetTaskInput) => Promise<number>;
  todayExpenseId?: string;
  syncingTask?: boolean;
  ledgerPending?: boolean;
  onSetPartnerBudget: (dailyBudget: number) => Promise<void>;
  onUpdatePet: (payload: { name?: string; itemId?: string; equip?: boolean; expectedPrice?: number }) => Promise<void>;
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
  tasks: '每日任务',
  wallet: '金币与预算',
  budget: '修改每日预算',
  history: '最近动态',
  purchase: '确认购买',
};
type Sheet = keyof typeof sheetTitles;

function CoinChange({ amount, bonus }: { amount?: number; bonus?: number }) {
  if (!amount) return null;
  return <span className="pet-coin-change">
    {amount > 0 ? '+' : ''}{amount} 金币
    {bonus && <span className="pet-task-bonus"><span className="pet-coin-divider"> · </span>任务 +{bonus}</span>}
  </span>;
}

function historyGroup(iso: string, today: string, yesterday: string) {
  const day = formatDateKey(new Date(iso));
  return day === today ? '今天' : day === yesterday ? '昨天' : '更早';
}

export const PetPage: React.FC<PetPageProps> = ({
  myUserId,
  onBack,
  partner,
  pet,
  isLoading,
  onRetry, studio,
  expenses,
  todayKey,
  audToCnyRate,
  onAdopt,
  onClaimYesterday,
  onFeed,
  onTask,
  todayExpenseId,
  syncingTask,
  ledgerPending = false,
  onSetPartnerBudget,
  onUpdatePet,
  onGoToDate,
}) => {
  const partnerName = partner.nickname || partner.username;
  const petName = pet?.name ?? '暹罗';
  const rules = usePetConfig(studio?.config);
  const { catalog, feedGainExp: FEED_GAIN_EXP, feedCostCoins: FEED_COST_COINS,
    maxPetNameLength: MAX_PET_NAME_LENGTH, minDailyBudgetCny: MIN_DAILY_BUDGET_CNY,
    maxDailyBudgetCny: MAX_DAILY_BUDGET_CNY } = rules;
  const yesterdayKey = useMemo(() => addDaysToKey(todayKey, -1), [todayKey]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [name, setName] = useState('');
  const [budget, setBudget] = useState('');
  const [formError, setFormError] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [shopping, setShopping] = useState(false);
  const [preview, setPreview] = useState<PetCatalogItem | null>(null);
  const shopButton = useRef<HTMLButtonElement>(null);
  const [happyPulseKey, setHappyPulseKey] = useState(0);
  const { toast, showSuccess, showError, clearToast } = useToast(2800);
  const [, setTimeTick] = useState(0);

  const partnerBudget = useMemo(
    () => parsePetBudget(pet?.budgetsByUser?.[partner.id], STORED_PET_RULES),
    [partner.id, pet?.budgetsByUser],
  );

  const myBudget = useMemo(
    () => parsePetBudget(pet?.budgetsByUser?.[myUserId], STORED_PET_RULES),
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
    () => computePetLevel(pet?.exp ?? 0, rules),
    [pet?.exp, rules],
  );

  useEffect(() => {
    if (preview && !catalog.some(i => i === preview)) {
      setPreview(null);
      setSheet(null);
    }
  }, [catalog, preview]);
  const equipped = useMemo(() => (pet ? equippedPetItems(pet, catalog) : []), [pet, catalog]);
  const ready = !!pet && partnerBudget !== null;
  const shopOpen = (studio?.shop ?? shopping) && ready;
  const sceneItems = studio?.items ?? (shopOpen && preview ? placePetItem(equipped, preview, true) : equipped);
  const bg = sceneItems.find(item => item.slot === 'background');
  const background = !bg || bg.art?.theme === 'light' ? 'bg_mint' : bg.art?.theme === 'dark' ? 'bg_snow' : templateOf(bg);

  useEffect(() => {
    if (studio) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = {
      overflow: html.style.overflow,
      height: html.style.height,
      overscrollBehavior: html.style.overscrollBehavior,
    };
    const prevBody = {
      position: body.style.position,
      inset: body.style.inset,
      width: body.style.width,
      height: body.style.height,
      overflow: body.style.overflow,
      overscrollBehavior: body.style.overscrollBehavior,
    };

    html.style.overflow = 'hidden';
    html.style.height = '100%';
    html.style.overscrollBehavior = 'none';
    body.style.position = 'fixed';
    body.style.inset = '0';
    body.style.width = '100%';
    body.style.height = '100%';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';

    return () => {
      html.style.overflow = prevHtml.overflow;
      html.style.height = prevHtml.height;
      html.style.overscrollBehavior = prevHtml.overscrollBehavior;
      body.style.position = prevBody.position;
      body.style.inset = prevBody.inset;
      body.style.width = prevBody.width;
      body.style.height = prevBody.height;
      body.style.overflow = prevBody.overflow;
      body.style.overscrollBehavior = prevBody.overscrollBehavior;
    };
  }, []);

  const actionHistory = useMemo(() => {
    if (!pet) return [];
    const entries = pet.actionHistory?.length ? pet.actionHistory : pet.lastAction ? [pet.lastAction] : [];
    return entries.slice(0, MAX_ACTION_HISTORY).map(petActivity);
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
    if (next === 'adopt' || next === 'rename') setName(petName);
    if (next === 'budget' || next === 'firstBudget' || next === 'adopt') {
      setBudget(partnerBudget?.toString() ?? '');
    }
    setSheet(next);
  }

  function closeSheet() {
    setSheet(null);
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
      void refreshPetConfig();
      const message = err instanceof Error ? err.message : '操作失败，请稍后重试';
      if (key === 'budget' || key === 'rename') setFormError(message);
      else showError(message);
    } finally {
      setBusyAction(null);
    }
  };

  function saveForm(e: React.FormEvent) {
    e.preventDefault();
    const nickname = normalizePetName(name, rules);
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
    const amount = /^\d+$/.test(budget.trim()) ? parsePetBudget(budget, rules) : null;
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
        showSuccess(`已为 ${partnerName} 设定每日预算 ¥${amount}`);
      }
      if (sheet !== 'budget') setHappyPulseKey(k => k + 1);
      closeSheet();
    });
  }

  const loading = !pet && isLoading;
  const canClaim = !ledgerPending && myBudget !== null && !claimedYesterday && hasYesterdayRecord && potentialClaimCoins > 0;
  const needsRecord = !ledgerPending && myBudget !== null && !claimedYesterday && !hasYesterdayRecord;
  const busy = busyAction !== null;
  const { level, stageLabel, expInLevel, expForNextLevel } = levelInfo;
  const remainingFeeds = Math.ceil((expForNextLevel - expInLevel) / FEED_GAIN_EXP);
  const canFeed = (pet?.coins ?? 0) >= FEED_COST_COINS;
  const tasks = pet?.dailyTasksByUser?.[myUserId]?.[todayKey] ?? {};
  const available: PetReward[] = DAILY_TASKS.filter(id => tasks[id] === 'done');
  if (canClaim) available.push('yesterday');
  const availableCoins = available.reduce((sum, id) =>
    sum + (id === 'yesterday' ? potentialClaimCoins : TASK_REWARDS[id]), 0);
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

  function handleFeed() {
    if (!canFeed) {
      openSheet('tasks');
      return;
    }
    void runAction('feed', async () => {
      const res = await onFeed(FEED_COST_COINS);
      if (sheet) closeSheet();
      setHappyPulseKey(k => k + 1);
      const levelUp = res.leveledUp && res.pet ? `，升至 Lv.${res.pet.level}` : '';
      showSuccess(`喂了小鱼干，-${res.spentCoins} 金币，成长值 +${res.gainedExp}${levelUp}`);
    });
  }

  function handleTouch() {
    if (studio || !ready || tasks.touch || busy) return;
    void runAction('touch', async () => {
      await onTask({ op: 'touch' });
    });
  }

  function claim(rewards: PetReward[]) {
    if (!rewards.length) return;
    void runAction('claim', async () => {
      const earned = await onTask({ op: 'claim', rewards });
      if (rewards.length === available.length) closeSheet();
      setHappyPulseKey(k => k + 1);
      showSuccess(`已领取 ${earned} 金币`);
    });
  }

  function performTask(id: PetReward) {
    if (available.includes(id)) return claim([id]);
    if (id === 'yesterday') return handleSettlement();
    if (id === 'touch' || id === 'feed') return closeSheet();
    if (!todayExpenseId) return onGoToDate(todayKey);
    void runAction('record', async () => {
      await onTask({ op: 'record', expenseId: todayExpenseId });
    });
  }

  function leaveScene() {
    if (shopOpen) {
      setPreview(null);
      setShopping(false);
      clearToast();
      requestAnimationFrame(() => shopButton.current?.focus({ preventScroll: true }));
    } else {
      onBack();
    }
  }

  useEffect(() => {
    if (studio || sheet) return;
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) leaveScene();
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [sheet, shopOpen, onBack]);

  function applyItem(item: PetCatalogItem, equip: boolean) {
    void runAction('shop', async () => {
      await onUpdatePet({ itemId: item.id, equip, expectedPrice: item.price });
      const purchased = sheet === 'purchase';
      if (purchased) closeSheet();
      setPreview(null);
      showSuccess(`${purchased ? '已购买并使用' : equip ? '已使用' : '已收起'}「${item.name}」`);
    });
  }

  const claimLabel = availableCoins ? `领 ${availableCoins}` : '每日任务';
  const setupLabel = pet ? '设置每日预算' : '领养暹罗猫';
  const sheetParent = sheet === 'rename' ? 'profile' : sheet === 'budget' ? 'wallet' : null;

  const sectionRef = useRef<HTMLElement | null>(null);
  const prefersReducedMotion = useReducedMotion();
  useEdgeSwipeBack(sectionRef, {
    enabled: !studio && !sheet,
    onBack: leaveScene,
    reducedMotion: Boolean(prefersReducedMotion),
  });

  return (
    <section ref={sectionRef} aria-label="双人暹罗猫小窝" className="pet-home">
      <div className={shopOpen ? 'pet-content is-shopping' : 'pet-content'} inert={!!sheet}>
        <div className="pet-scene" data-background={background}>
          <div className="pet-nav">
            <button type="button" className="pet-glass pet-back"
              aria-label={shopOpen ? '返回小窝' : '返回账本'} onClick={leaveScene}>
              <ChevronLeft size={24} />
            </button>
            {shopOpen && <h1>小窝商店</h1>}
            {ready && (
              <button type="button" className="pet-glass pet-balance" onClick={() => openSheet('wallet')}
                disabled={busy} aria-label={`双人金币池 ${pet.coins} 金币，查看金币与预算`}>
                <Coin /><span className="font-num truncate">{pet.coins}</span><ChevronDown size={14} />
              </button>
            )}
            {ready && !shopOpen && (
              <button type="button" className="pet-glass pet-shop-entry" ref={shopButton}
                disabled={busy} onClick={() => { clearToast(); setShopping(true); }}>
                <ShoppingBag size={18} />商店
              </button>
            )}
          </div>
          {!shopOpen && (ready ? (
            <button type="button" className="pet-title" onClick={() => openSheet('profile')}
              aria-label={`${pet.name}，Lv.${level}，成长档案与改名`}>
              <span className="pet-name"><span className="truncate">{pet.name}</span><ChevronDown size={16} /></span>
              <span className="pet-level">Lv.{level}{progress}</span>
            </button>
          ) : (
            <div className="pet-title">
              <h1 className="pet-name truncate">{loading ? '正在回家…' : petName}</h1>
              {!loading && <span className="w-full truncate text-sm">与{partnerName}共同养育</span>}
            </div>
          ))}
          <SiameseCatScene petName={petName} items={sceneItems}
            placements={rules.placements} interactive={!loading} externalHappyKey={happyPulseKey} onPet={handleTouch} />
          {!shopOpen && (ready ? (
            <div className="pet-controls">
              <button type="button" className={toast ? 'pet-recent invisible' : 'pet-recent'}
                onClick={() => openSheet('history')} aria-label={sheetTitles.history}>
                <span className="truncate">
                  {latest
                    ? `${latest.actorId === myUserId ? '我' : latest.actorId === partner.id ? partnerName : latest.actorName}${shortAction(latest.summary)}`
                    : `与${partnerName}共同养育`}
                </span>
                <CoinChange amount={latest?.coinDelta} bonus={latest?.taskBonus} />
                {latest && <span className="pet-when">{formatRelativeActionTime(latest.createdAt)}</span>}
                <ChevronRight size={15} />
              </button>
              <div className="pet-actions">
                <button type="button" className={availableCoins ? 'pet-glass pet-reward available' : 'pet-glass pet-reward'}
                  onClick={() => openSheet('tasks')} disabled={busy}
                  aria-label={availableCoins ? `每日任务，可领 ${availableCoins} 金币` : '每日任务'}>
                  <Gift size={19} />{busyAction === 'claim' ? '领取中…' : claimLabel}
                </button>
                <button type="button" className="pet-feed bg-emerald-500" onClick={handleFeed} disabled={busy}>
                  <Fish size={20} />
                  {busyAction === 'feed' ? '投喂中…' : canFeed
                    ? <>喂小鱼干<span className="pet-price"><Coin />{FEED_COST_COINS}</span></>
                    : <>喂小鱼干<span className="pet-insufficient">金币不足</span></>}
                </button>
              </div>
            </div>
          ) : onRetry ? (
            <div className="pet-controls">
              <button type="button" className="pet-primary" onClick={onRetry}>小窝暂时连不上，点此重试</button>
            </div>
          ) : !loading && (
            <div className="pet-controls">
              <p className="mb-3 text-center text-sm text-slate-600">{pet ? '设好对方的每日预算，就能一起照顾它了' : '给小猫取个名字，接它回家吧'}</p>
              <button type="button" className="pet-primary" onClick={() => openSheet(pet ? 'firstBudget' : 'adopt')}>
                {setupLabel}
              </button>
            </div>
          ))}
        </div>
        {shopOpen && pet && (
          <PetShop key={studio?.selected.category} pet={pet} catalog={catalog} equipped={equipped}
            preview={studio?.selected ?? preview} busy={busy}
            onPreview={item => { clearToast(); setPreview(item); }}
            onPurchase={() => openSheet('purchase')} onEquip={applyItem} />
        )}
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
                    为 {partnerName} 设定每日预算（元）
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
            </>
          )}
          {sheet === 'history' && (
            <>
              <p className="pet-caption">与{partnerName}共同养育 · 最近 {actionHistory.length} 条动态</p>
              {['今天', '昨天', '更早'].map(label => {
                const entries = actionHistory.filter(a => historyGroup(a.createdAt, todayKey, yesterdayKey) === label);
                return entries.length > 0 && <section key={label} className="pet-history">
                  <h3>{label}</h3>
                  <ol>{entries.map((entry, index) => (
                    <li key={entry.createdAt + index}>
                      <p>{entry.actorId === myUserId ? '我' : entry.actorId === partner.id ? partnerName : entry.actorName}{entry.summary.replace(/^将 (.+) 的每日预算设为/, '将$1的每日预算设为')}</p>
                      <CoinChange amount={entry.coinDelta} bonus={entry.taskBonus} />
                      <time className="pet-caption" dateTime={entry.createdAt}>{formatRelativeActionTime(entry.createdAt)}</time>
                    </li>
                  ))}</ol>
                </section>;
              })}
            </>
          )}
          {pet && sheet === 'tasks' && (
            <>
              <div className="pet-tasks">
                <div className="pet-row text-sm">
                  <strong>今日任务</strong>
                  <span className="pet-caption">已完成 {DAILY_TASKS.filter(id => tasks[id]).length} / {DAILY_TASKS.length}</span>
                </div>
                <div>
                  {DAILY_TASKS.map(id => {
                    const label = { touch: '摸摸' + pet.name, feed: '喂一次小鱼干', record: '记账或无消费打卡' }[id];
                    const cta = { touch: '去摸摸', feed: '去投喂', record: syncingTask || ledgerPending ? '同步中' : todayExpenseId ? '重试' : '去记账' }[id];
                    const claimed = tasks[id] === 'claimed';
                    const done = tasks[id] === 'done';
                    return <div key={id} className="pet-row pet-task">
                      <span className="flex-1 truncate">{label}</span>
                      <CoinChange amount={TASK_REWARDS[id]} />
                      <button type="button" className="pet-task-action" data-ready={done}
                        disabled={busy || claimed || (id === 'record' && !done && (syncingTask || ledgerPending))} onClick={() => performTask(id)}>
                        {claimed ? '已领取' : done ? '领取' : cta}
                      </button>
                    </div>;
                  })}
                </div>
                <div className="pet-row pet-task-settlement">
                  <span className="flex-1">昨日结算</span>
                  <CoinChange amount={canClaim ? potentialClaimCoins : lastClaimForYesterday?.coins} />
                  <button type="button" className="pet-task-action" data-ready={canClaim}
                    disabled={busy || claimedYesterday || ledgerPending} onClick={() => performTask('yesterday')}>
                    {claimedYesterday ? '已领取' : ledgerPending ? '同步中' : needsRecord ? '去补记' : canClaim ? '领取' : '看预算'}
                  </button>
                </div>
                <p className="pet-caption">当地时间零点刷新，奖励各自领取，金币共享。</p>
              </div>
              <button type="button" className="pet-primary pet-claim-all" disabled={busy || !availableCoins} onClick={() => claim(available)}>
                {busy ? '处理中…' : availableCoins ? `一键领取 ${availableCoins} 金币` : '暂无可领取奖励'}
              </button>
            </>
          )}
          {pet && sheet === 'wallet' && (
            <>
              <div className="pet-row"><strong>双人金币池</strong><span className="flex items-center gap-2 text-2xl font-bold"><Coin />{pet.coins}</span></div>
              <div className="pet-group">
                <div className="pet-row"><span>昨日预算 · {formatChineseShortDate(yesterdayKey)}</span>
                  <span>{myBudget === null && !lastClaimForYesterday ? '待设定' : `¥${lastClaimForYesterday?.budget ?? myBudget}`}</span></div>
                <div className="pet-row"><span>昨日消费</span><span>{ledgerPending && !lastClaimForYesterday ? '—' : lastClaimForYesterday || hasYesterdayRecord ? formatCurrency(lastClaimForYesterday?.spent ?? yesterdaySpentCny) : '暂无记录'}</span></div>
                <div className="pet-row"><span>{claimedYesterday ? '昨日已结算' : '可领取'}</span>
                  <strong>{ledgerPending && !lastClaimForYesterday ? '—' : lastClaimForYesterday?.coins ?? (canClaim ? potentialClaimCoins : 0)} 金币</strong></div>
              </div>
              <div className="pet-group">
                <div className="pet-row"><span>{partnerName} 为我设的每日预算</span><span>{myBudget === null ? '待设定' : `¥${myBudget}`}</span></div>
                <div className="pet-row"><span>我今日已花</span><span>{ledgerPending ? '—' : formatCurrency(todaySpentCny)}</span></div>
                <button type="button" className="pet-row w-full" onClick={() => openSheet('budget')}>
                  <span>我给 {partnerName} 的每日预算</span>
                  <span className="pet-link">¥{partnerBudget} <Pencil size={15} /></span>
                </button>
              </div>
              {canClaim || needsRecord ? (
                <button type="button" className="pet-primary" disabled={busy} onClick={handleSettlement}>
                  {busy ? '处理中…' : needsRecord ? '昨日无记录，去补记' : `领取昨日 ${potentialClaimCoins} 金币`}
                </button>
              ) : (
                <p className="pet-caption text-center">{claimedYesterday ? '今天已领取昨日结余' : ledgerPending ? '账单同步中…' : myBudget === null
                  ? `等待 ${partnerName} 为你设定每日预算` : '昨日结余不足 1 元，暂无可领取的金币'}</p>
              )}
            </>
          )}
          {pet && sheet === 'purchase' && preview && (
            <>
              <div className="pet-row">
                <strong>{preview.name}</strong>
                <span className="flex items-center gap-1.5"><Coin />{preview.price}</span>
              </div>
              <div className="pet-group">
                <div className="pet-row"><span>双人金币池</span><span>{pet.coins} 金币</span></div>
                <div className="pet-row"><span>购买后剩余</span><strong>{Math.max(0, pet.coins - preview.price)} 金币</strong></div>
              </div>
              <p className="pet-caption">购买后两人共享，可随时免费更换。</p>
              <button type="button" className="pet-primary" onClick={() => applyItem(preview, true)}
                disabled={busy || ownsPetItem(pet, preview) || pet.coins < preview.price}>
                {busy ? '购买中…' : ownsPetItem(pet, preview) ? '已拥有' : pet.coins < preview.price
                  ? '金币不足' : `确认花费 ${preview.price} 金币`}
              </button>
            </>
          )}
        </PetSheet>
      )}
      {toast}
    </section>
  );
};
