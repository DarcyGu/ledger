import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  CalendarPlus,
  Check,
  Coins,
  Fish,
  Pencil,
  Sparkles,
  X,
} from 'lucide-react';
import type { Expense, PartnerInfo } from '../types/expense';
import {
  FEED_COST_COINS,
  FEED_GAIN_EXP,
  MAX_ACTION_HISTORY,
  MAX_DAILY_BUDGET_CNY,
  MAX_PET_NAME_LENGTH,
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
import { PetItemPreviewIcon, SiameseCatScene } from './SiameseCatScene';

interface PetPageProps {
  myUserId: string;
  myName: string;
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
  const stageRef = useRef<HTMLDivElement | null>(null);
  const historyListRef = useRef<HTMLUListElement | null>(null);
  const firstHistoryItemRef = useRef<HTMLLIElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const [adoptName, setAdoptName] = useState('');
  const [adoptPartnerBudgetInput, setAdoptPartnerBudgetInput] = useState('');
  const [firstPartnerBudgetInput, setFirstPartnerBudgetInput] = useState('');

  const [isRenaming, setIsRenaming] = useState(false);
  const [renameInput, setRenameInput] = useState('');
  const [shopTab, setShopTab] = useState<PetCatalogCategory>('accessory');
  const [previewItemId, setPreviewItemId] = useState<string | null>(null);
  const [partnerBudgetInput, setPartnerBudgetInput] = useState<string>('');
  const [isEditingPartnerBudget, setIsEditingPartnerBudget] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [historyBounds, setHistoryBounds] = useState<{ first: number; full: number }>({
    first: 0,
    full: 0,
  });
  const [canAnimateHistory, setCanAnimateHistory] = useState(false);
  const [, setTimeTick] = useState(0);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineFeedback, setInlineFeedback] = useState<string | null>(null);
  const [happyPulseKey, setHappyPulseKey] = useState(0);

  const partnerBudget = useMemo(
    () => parsePetBudget(pet?.budgetsByUser?.[partner.id]),
    [partner.id, pet?.budgetsByUser],
  );

  const myBudget = useMemo(
    () => parsePetBudget(pet?.budgetsByUser?.[myUserId]),
    [myUserId, pet?.budgetsByUser],
  );

  useEffect(() => {
    setPartnerBudgetInput(partnerBudget !== null ? String(partnerBudget) : '');
  }, [partnerBudget]);

  useEffect(() => {
    if (!inlineFeedback) return;
    const timer = window.setTimeout(() => setInlineFeedback(null), 2800);
    return () => window.clearTimeout(timer);
  }, [inlineFeedback]);

  useEffect(() => {
    if (!inlineError) return;
    const timer = window.setTimeout(() => setInlineError(null), 4000);
    return () => window.clearTimeout(timer);
  }, [inlineError]);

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

  useLayoutEffect(() => {
    const listEl = historyListRef.current;
    const firstEl = firstHistoryItemRef.current;
    if (!listEl || !firstEl) {
      setHistoryBounds({ first: 0, full: 0 });
      return;
    }

    const measure = () => {
      const nextFirst = Math.ceil(firstEl.getBoundingClientRect().height);
      const nextFull = Math.ceil(listEl.scrollHeight);
      setHistoryBounds((prev) =>
        prev.first === nextFirst && prev.full === nextFull
          ? prev
          : { first: nextFirst, full: nextFull },
      );
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(listEl);
    observer.observe(firstEl);
    return () => observer.disconnect();
  }, [actionHistory]);

  useEffect(() => {
    if (actionHistory.length <= 1) {
      setCanAnimateHistory(false);
      setIsHistoryOpen(false);
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      setCanAnimateHistory(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [actionHistory.length]);

  useEffect(() => {
    if (actionHistory.length === 0) return;
    const timer = window.setInterval(() => {
      setTimeTick((t) => t + 1);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [actionHistory.length]);

  const canExpandHistory = actionHistory.length > 1;
  const hasMeasuredHistory = historyBounds.first > 0 && historyBounds.full > 0;
  const targetHistoryHeight: number | 'auto' = !canExpandHistory
    ? 'auto'
    : isHistoryOpen
      ? hasMeasuredHistory
        ? historyBounds.full
        : 'auto'
      : hasMeasuredHistory
        ? historyBounds.first
        : 20;

  const runAction = async (key: string, fn: () => Promise<void>) => {
    if (busyAction) return;
    setInlineError(null);
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdoptSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = adoptName.trim();
    if (!trimmedName) {
      setInlineError('请先给暹罗猫起一个昵称');
      return;
    }
    const parsedBudget = parsePetBudget(adoptPartnerBudgetInput);
    if (parsedBudget === null) {
      setInlineError(
        `请先为 ${partner.username} 设定 ${MIN_DAILY_BUDGET_CNY} 到 ${MAX_DAILY_BUDGET_CNY} 元的每日预算`,
      );
      return;
    }
    void runAction('adopt', async () => {
      await onAdopt(trimmedName, parsedBudget);
      setHappyPulseKey((k) => k + 1);
    });
  };

  const handleFirstPartnerBudgetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parsePetBudget(firstPartnerBudgetInput);
    if (parsed === null) {
      setInlineError(
        `请输入 ${MIN_DAILY_BUDGET_CNY} 到 ${MAX_DAILY_BUDGET_CNY} 元的每日预算`,
      );
      return;
    }
    void runAction('first-budget', async () => {
      await onSetPartnerBudget(parsed);
      setHappyPulseKey((k) => k + 1);
      setInlineFeedback(`已为 ${partner.username} 设定每日预算 ¥${parsed}`);
    });
  };

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = renameInput.trim();
    if (!trimmed) {
      setInlineError('昵称不能为空');
      return;
    }
    void runAction('rename', async () => {
      await onUpdatePet({ name: trimmed });
      setIsRenaming(false);
      setInlineFeedback(`已改名为「${trimmed}」`);
    });
  };

  const handleClaim = () => {
    void runAction('claim', async () => {
      const earned = await onClaimYesterday(yesterdayKey);
      setHappyPulseKey((k) => k + 1);
      setInlineFeedback(`已领取昨日结算 +${earned} 金币`);
    });
  };

  const handleFeed = (mode: 'once' | 'all') => {
    void runAction(`feed-${mode}`, async () => {
      const res = await onFeed(mode);
      setHappyPulseKey((k) => k + 1);
      if (res.feedCount > 1) {
        setInlineFeedback(
          res.leveledUp && res.pet
            ? `一键投喂 ${res.feedCount} 次，成长值 +${res.gainedExp}，升至 Lv.${res.pet.level}`
            : `一键投喂 ${res.feedCount} 次，成长值 +${res.gainedExp}`,
        );
      } else {
        setInlineFeedback(
          res.leveledUp && res.pet
            ? `投喂成功，成长值 +${res.gainedExp}，升至 Lv.${res.pet.level}`
            : `投喂成功，成长值 +${res.gainedExp}`,
        );
      }
    });
  };

  const handleSavePartnerBudget = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parsePetBudget(partnerBudgetInput);
    if (parsed === null) {
      setInlineError(
        `每日预算需在 ${MIN_DAILY_BUDGET_CNY} 到 ${MAX_DAILY_BUDGET_CNY} 元之间`,
      );
      return;
    }
    void runAction('budget', async () => {
      await onSetPartnerBudget(parsed);
      setIsEditingPartnerBudget(false);
      setInlineFeedback(`已将 ${partner.username} 的每日预算设为 ¥${parsed}`);
    });
  };

  const handleItemAction = (itemId: string) => {
    void runAction(`item:${itemId}`, async () => {
      await onUpdatePet({ itemId });
      setPreviewItemId(null);
      setHappyPulseKey((k) => k + 1);
    });
  };

  const handleTogglePreview = (itemId: string) => {
    setPreviewItemId((prev) => {
      const next = prev === itemId ? null : itemId;
      if (next && stageRef.current) {
        stageRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      return next;
    });
  };

  if (isLoading && !pet) {
    return (
      <section
        aria-label="双人暹罗猫小窝"
        className="max-w-5xl mx-auto w-full px-3.5 sm:px-6 pt-2 pb-6 space-y-3"
      >
        <div className="h-64 rounded-3xl bg-[#24242f] animate-pulse" />
        <div className="h-40 rounded-3xl bg-[#fbfbfa]/10 animate-pulse" />
      </section>
    );
  }

  // Case 1: Unadopted Onboarding State (must name cat AND set partner's daily budget)
  if (!pet) {
    return (
      <section
        aria-label="领养双人暹罗猫"
        className="max-w-5xl mx-auto w-full px-3.5 sm:px-6 pt-1 pb-6 space-y-3 sm:space-y-4"
      >
        <div className="flex items-center justify-between px-0.5">
          <div className="text-xs sm:text-sm text-slate-400">
            双人暹罗猫小窝 · 与 {partner.username} 共同养育
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-start">
          <div className="lg:col-span-7 bg-[#24242f] rounded-3xl border border-white/6 shadow-[0_8px_28px_rgba(0,0,0,0.24)] overflow-hidden p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>海豹重点色暹罗猫 · 待领养</span>
              <span>Lv.1 奶猫阶段</span>
            </div>
            <SiameseCatScene
              level={1}
              interactive={true}
              externalHappyKey={happyPulseKey}
              petName={adoptName.trim() || '暹罗猫'}
            />
          </div>

          <div className="lg:col-span-5 bg-[#fbfbfa] text-slate-900 rounded-3xl shadow-[0_8px_28px_rgba(0,0,0,0.24)] p-5 space-y-4">
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold tracking-tight text-slate-900">
                领养你们的专属暹罗猫
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                首次进入需为对方设定每日预算。每天仅可按「每日预算 − 昨日消费」的整数领取昨日结算金币，一起喂养它。
              </p>
            </div>

            <form onSubmit={handleAdoptSubmit} className="space-y-3.5">
              <div>
                <label
                  htmlFor="adopt-pet-name"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  给暹罗猫起个共同昵称
                </label>
                <input
                  id="adopt-pet-name"
                  type="text"
                  maxLength={MAX_PET_NAME_LENGTH}
                  value={adoptName}
                  onChange={(e) => setAdoptName(e.target.value)}
                  placeholder="例如：米糕、麻薯、布丁"
                  className="w-full min-h-[44px] px-3.5 rounded-2xl bg-slate-100 border border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label
                  htmlFor="adopt-partner-budget"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  为 {partner.username} 设定每日预算（必填，无默认）
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-num text-slate-500">
                    ¥
                  </span>
                  <input
                    id="adopt-partner-budget"
                    type="number"
                    inputMode="numeric"
                    min={MIN_DAILY_BUDGET_CNY}
                    max={MAX_DAILY_BUDGET_CNY}
                    step={1}
                    value={adoptPartnerBudgetInput}
                    onChange={(e) => setAdoptPartnerBudgetInput(e.target.value)}
                    placeholder="输入每日人民币上限"
                    className="w-full min-h-[44px] pl-8 pr-3.5 rounded-2xl bg-slate-100 border border-slate-200 text-slate-900 font-num text-sm focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {inlineError && (
                <p role="alert" className="text-xs text-rose-600 font-medium">
                  {inlineError}
                </p>
              )}

              <button
                type="submit"
                disabled={busyAction !== null}
                className="w-full min-h-[44px] rounded-2xl bg-emerald-500 text-white text-sm font-semibold active:bg-emerald-600 disabled:opacity-60 transition-colors"
              >
                {busyAction === 'adopt' ? '正在接它回家...' : '领养并保存预算'}
              </button>
            </form>
          </div>
        </div>
      </section>
    );
  }

  // Case 2: Partner already adopted, but current user has NOT set partner's budget yet -> mandatory setup
  if (partnerBudget === null) {
    return (
      <section
        aria-label="首次进入设定伴侣预算"
        className="max-w-5xl mx-auto w-full px-3.5 sm:px-6 pt-1 pb-6 space-y-3 sm:space-y-4"
      >
        <div className="flex items-center justify-between px-0.5">
          <div className="text-xs sm:text-sm text-slate-400">
            与 {partner.username} 共同养育 · {pet.name}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-start">
          <div className="lg:col-span-7 bg-[#24242f] rounded-3xl border border-white/6 shadow-[0_8px_28px_rgba(0,0,0,0.24)] overflow-hidden p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>{pet.name} · 正在等你一起约定每日预算</span>
              <span className="font-num text-emerald-400">Lv.{levelInfo.level}</span>
            </div>
            <SiameseCatScene
              level={levelInfo.level}
              equippedAccessories={ENABLE_PET_SHOP ? pet.equippedAccessories : []}
              equippedDecorations={ENABLE_PET_SHOP ? pet.equippedDecorations : []}
              interactive={true}
              externalHappyKey={happyPulseKey}
              petName={pet.name}
            />
          </div>

          <div className="lg:col-span-5 bg-[#fbfbfa] text-slate-900 rounded-3xl shadow-[0_8px_28px_rgba(0,0,0,0.24)] p-5 space-y-4">
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold tracking-tight text-slate-900">
                请先为 {partner.username} 设定每日预算
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {partner.username} 已经接回了暹罗猫「{pet.name}」。系统不设默认每日预算，第一次进入必须由你先为对方约定每日人民币消费上限。
              </p>
            </div>

            <form onSubmit={handleFirstPartnerBudgetSubmit} className="space-y-3.5">
              <div>
                <label
                  htmlFor="first-partner-budget"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  {partner.username} 的每日预算（元）
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-num text-slate-500">
                    ¥
                  </span>
                  <input
                    id="first-partner-budget"
                    type="number"
                    inputMode="numeric"
                    min={MIN_DAILY_BUDGET_CNY}
                    max={MAX_DAILY_BUDGET_CNY}
                    step={1}
                    autoFocus
                    value={firstPartnerBudgetInput}
                    onChange={(e) => setFirstPartnerBudgetInput(e.target.value)}
                    placeholder="输入每日预算金额"
                    className="w-full min-h-[44px] pl-8 pr-3.5 rounded-2xl bg-slate-100 border border-slate-200 text-slate-900 font-num text-sm focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {inlineError && (
                <p role="alert" className="text-xs text-rose-600 font-medium">
                  {inlineError}
                </p>
              )}

              <button
                type="submit"
                disabled={busyAction !== null}
                className="w-full min-h-[44px] rounded-2xl bg-emerald-500 text-white text-sm font-semibold active:bg-emerald-600 disabled:opacity-60 transition-colors"
              >
                {busyAction === 'first-budget' ? '正在保存...' : '保存预算并进入小窝'}
              </button>
            </form>
          </div>
        </div>
      </section>
    );
  }

  const expPct = Math.min(
    100,
    Math.round((levelInfo.expInLevel / levelInfo.expForNextLevel) * 100),
  );
  const maxFeedCount = Math.floor(pet.coins / FEED_COST_COINS);
  const canFeed = maxFeedCount >= 1;
  const feedAllCost = maxFeedCount * FEED_COST_COINS;

  return (
    <section
      aria-label="双人暹罗猫小窝"
      className="max-w-5xl mx-auto w-full px-3.5 sm:px-6 pt-0.5 pb-6 space-y-2.5 sm:space-y-3.5"
    >
      {/* Top Summary Strip */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="text-xs sm:text-sm text-slate-400 truncate">
          与 {partner.username} 共同养育 · {levelInfo.stageLabel}
        </div>
        <div className="flex items-center gap-1.5 font-num text-base sm:text-lg font-bold text-amber-400 shrink-0">
          <Coins className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{pet.coins}</span>
          <span className="text-xs font-medium text-amber-400/80">金币</span>
        </div>
      </div>

      {/* Inline Feedback / Error Banner */}
      {(inlineError || inlineFeedback) && (
        <div
          role={inlineError ? 'alert' : 'status'}
          aria-live={inlineError ? 'assertive' : 'polite'}
          className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-medium ${
            inlineError
              ? 'bg-rose-500/15 text-rose-200 border border-rose-500/30'
              : 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
          }`}
        >
          {inlineError || inlineFeedback}
        </div>
      )}

      {/* Main Responsive Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-start">
        {/* Left Column: Siamese Cat Cozy Room Stage + Feed Card */}
        <div className="lg:col-span-7 space-y-3 sm:space-y-4">
          <div
            ref={stageRef}
            className="bg-[#24242f] rounded-3xl border border-white/6 shadow-[0_8px_28px_rgba(0,0,0,0.24)] overflow-hidden"
          >
            {/* Stage Top Info Bar */}
            <div className="px-4 sm:px-5 h-14 flex items-center justify-between gap-2">
              {isRenaming ? (
                <form
                  onSubmit={handleRenameSubmit}
                  className="flex items-center gap-1.5 flex-1 min-w-0 h-9"
                >
                  <input
                    type="text"
                    maxLength={MAX_PET_NAME_LENGTH}
                    value={renameInput}
                    onChange={(e) => setRenameInput(e.target.value)}
                    autoFocus
                    aria-label="修改暹罗猫昵称"
                    className="flex-1 min-w-0 h-9 py-0 px-2.5 rounded-xl bg-[#1a1a22] border border-white/15 text-sm text-[#fbfbfa] focus:outline-none focus:border-emerald-400"
                  />
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    aria-label="确认修改"
                    className="h-9 w-9 flex items-center justify-center rounded-xl bg-emerald-500 text-white active:bg-emerald-600 shrink-0"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRenaming(false)}
                    aria-label="取消修改"
                    className="h-9 w-9 flex items-center justify-center rounded-xl bg-white/10 text-slate-300 active:bg-white/20 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-1.5 min-w-0 h-9">
                  <h1 className="text-base sm:text-lg font-bold text-[#fbfbfa] truncate">
                    {pet.name}
                  </h1>
                  <button
                    type="button"
                    onClick={() => {
                      setRenameInput(pet.name);
                      setIsRenaming(true);
                    }}
                    aria-label="修改宠物昵称"
                    className="h-9 w-9 flex items-center justify-center text-slate-400 active:text-[#fbfbfa] shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div className="font-num text-xs sm:text-sm font-semibold text-emerald-400 shrink-0">
                Lv.{levelInfo.level}
              </div>
            </div>

            {/* Live Preview Banner when previewing unequipped shop item */}
            {ENABLE_PET_SHOP && previewItem && (
              <div className="mx-4 sm:mx-5 mb-2 px-3 py-2 rounded-2xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-between gap-2 text-xs text-amber-200">
                <span className="truncate">
                  正在预览：{previewItem.name}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewItemId(null)}
                  className="text-amber-300 font-semibold shrink-0 active:opacity-70"
                >
                  退出预览
                </button>
              </div>
            )}

            <SiameseCatScene
              level={levelInfo.level}
              equippedAccessories={ENABLE_PET_SHOP ? effectiveAccessories : []}
              equippedDecorations={ENABLE_PET_SHOP ? effectiveDecorations : []}
              externalHappyKey={happyPulseKey}
              petName={pet.name}
            />

            {/* Stage Bottom Progress Bar */}
            <div className="px-4 sm:px-5 py-3 bg-[#1f1f29] border-t border-white/6 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-num">
                  成长值 {levelInfo.expInLevel} / {levelInfo.expForNextLevel}
                </span>
                <span className="text-slate-400 font-num">
                  累计投喂 {pet.totalFeeds} 次
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="升级进度"
                aria-valuemin={0}
                aria-valuemax={levelInfo.expForNextLevel}
                aria-valuenow={levelInfo.expInLevel}
                aria-valuetext={`${levelInfo.expInLevel} / ${levelInfo.expForNextLevel}`}
                className="h-1.5 w-full rounded-full bg-[#14141b] overflow-hidden"
              >
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                  style={{ width: `${expPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Feed & Co-Play Card */}
          <div className="bg-[#fbfbfa] text-slate-900 rounded-3xl shadow-[0_8px_28px_rgba(0,0,0,0.24)] p-4 sm:p-5 space-y-3">
            <div className="space-y-3">
              <div>
                <div className="text-sm font-bold text-slate-900">喂食互动</div>
                <div id="feed-help" className="text-xs text-slate-500 font-num mt-0.5">
                  单次消耗 {FEED_COST_COINS} 金币 · 成长值 +{FEED_GAIN_EXP}；全部投喂会用完当前金币
                </div>
              </div>
              <div className={maxFeedCount > 1 ? 'grid grid-cols-2 gap-2' : ''}>
                <motion.button
                  type="button"
                  disabled={!canFeed || busyAction !== null}
                  onClick={() => handleFeed('once')}
                  aria-describedby="feed-help"
                  whileTap={canFeed && !prefersReducedMotion ? { scale: 0.98 } : undefined}
                  transition={{ duration: 0.12 }}
                  className="min-h-[48px] w-full px-3 rounded-2xl bg-emerald-500 text-white text-sm font-semibold inline-flex flex-col items-center justify-center gap-0.5 active:bg-emerald-600 disabled:bg-slate-200 disabled:text-slate-400 transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Fish className="w-4 h-4 shrink-0" />
                    {busyAction === 'feed-once'
                      ? '投喂中...'
                      : canFeed
                        ? '投喂一次'
                        : '金币不足'}
                  </span>
                  <span>
                    {canFeed ? `−${FEED_COST_COINS} 金币 · +${FEED_GAIN_EXP} 成长` : '领取金币后就能继续喂它'}
                  </span>
                </motion.button>
                {maxFeedCount > 1 && (
                  <motion.button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleFeed('all')}
                    aria-describedby="feed-help"
                    aria-label={`全部投喂 ${maxFeedCount} 次，消耗全部 ${feedAllCost} 金币`}
                    whileTap={!prefersReducedMotion ? { scale: 0.98 } : undefined}
                    transition={{ duration: 0.12 }}
                    className="min-h-[48px] w-full px-3 rounded-2xl bg-slate-900 text-white text-sm font-semibold inline-flex flex-col items-center justify-center gap-0.5 active:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 transition-colors"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 shrink-0" />
                      {busyAction === 'feed-all' ? '投喂中...' : `全部投喂 · ${maxFeedCount} 次`}
                    </span>
                    <span>消耗全部 {feedAllCost} 金币</span>
                  </motion.button>
                )}
              </div>
              {!canFeed && (
                <p className="text-xs leading-relaxed text-slate-500">
                  金币用完啦。领取昨日结算金币后，就可以继续陪 {pet.name} 玩了。
                </p>
              )}
            </div>

            {actionHistory.length > 0 && (
              <div className="pt-2.5 border-t border-slate-200/80">
                <motion.div
                  initial={false}
                  animate={{
                    height: targetHistoryHeight,
                  }}
                  transition={
                    !canAnimateHistory || prefersReducedMotion
                      ? { duration: 0 }
                      : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }
                  }
                  className="overflow-hidden"
                >
                  <ul ref={historyListRef} className="space-y-2">
                    {actionHistory.map((entry, idx) => (
                      <li
                        key={`${entry.createdAt}-${entry.actorId}-${idx}`}
                        ref={idx === 0 ? firstHistoryItemRef : undefined}
                        className="flex items-start justify-between gap-3 text-xs text-slate-600 leading-5"
                      >
                        <span className="min-w-0 break-words">
                          {entry.actorName} {entry.summary}
                        </span>
                        <span className="shrink-0 font-num text-slate-400">
                          {formatRelativeActionTime(entry.createdAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </motion.div>

                {canExpandHistory && (
                  <button
                    type="button"
                    onClick={() => setIsHistoryOpen((open) => !open)}
                    aria-expanded={isHistoryOpen}
                    className="mt-2 inline-flex items-center text-xs font-medium text-emerald-600 active:opacity-70 transition-opacity"
                  >
                    {isHistoryOpen ? '收起' : '显示更多'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Unified Coin Settlement + Mutual Budgets & Shop Grid */}
        <div className="lg:col-span-5 space-y-3 sm:space-y-4">
          {/* Unified Settlement & Mutual Daily Budget Card */}
          <div className="bg-[#fbfbfa] text-slate-900 rounded-3xl shadow-[0_8px_28px_rgba(0,0,0,0.24)] p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">金币结算与每日预算</h2>
              <span className="text-xs text-slate-500 font-num">
                昨日 {formatChineseShortDate(yesterdayKey)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 py-2 px-3 rounded-2xl bg-slate-100/90 text-center">
              <div>
                <div className="text-[11px] text-slate-500">每日预算</div>
                <div className="font-num text-sm font-bold text-slate-900 mt-0.5">
                  {myBudget !== null ? `¥${myBudget}` : '未设定'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">昨日消费</div>
                <div className="font-num text-sm font-bold text-slate-900 mt-0.5">
                  {hasYesterdayRecord ? formatCurrency(yesterdaySpentCny) : '--'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">昨日金币</div>
                <div className="font-num text-sm font-bold text-amber-600 mt-0.5">
                  {myBudget === null
                    ? '--'
                    : claimedYesterday
                      ? `+${lastClaimForYesterday?.coins ?? potentialClaimCoins}`
                      : hasYesterdayRecord
                        ? potentialClaimCoins
                        : 0}
                </div>
              </div>
            </div>

            {myBudget === null ? (
              <div className="min-h-[42px] px-3.5 py-2 rounded-2xl bg-slate-100 text-slate-600 text-xs font-medium flex items-center">
                等待 {partner.username} 进入宠物页为你设定每日预算后即可结算
              </div>
            ) : claimedYesterday ? (
              <div className="min-h-[42px] px-3.5 py-2 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>
                  今日已领昨日 +{lastClaimForYesterday?.coins ?? potentialClaimCoins} 金币
                </span>
              </div>
            ) : !hasYesterdayRecord ? (
              <button
                type="button"
                onClick={() => onGoToDate(yesterdayKey)}
                className="w-full min-h-[42px] rounded-2xl bg-slate-900 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 active:bg-slate-800 transition-colors"
              >
                <CalendarPlus className="w-4 h-4" />
                <span>昨日无记录，去补记后领金币</span>
              </button>
            ) : potentialClaimCoins <= 0 ? (
              <div className="min-h-[42px] px-3.5 py-2 rounded-2xl bg-slate-100 text-slate-600 text-xs font-medium flex items-center">
                昨日消费已达或超过每日预算，今日暂无结算金币
              </div>
            ) : (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleClaim}
                className="w-full min-h-[44px] rounded-2xl bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 active:bg-emerald-600 disabled:opacity-60 transition-colors"
              >
                <Coins className="w-4 h-4" />
                <span className="font-num">
                  {busyAction === 'claim'
                    ? '领取中...'
                    : `领取昨日 ${potentialClaimCoins} 金币`}
                </span>
              </button>
            )}

            {/* Mutual Daily Budget Setting inside same concise card */}
            <div className="pt-3 border-t border-slate-200/80 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span className="truncate">
                  {partner.username} 为我设每日预算：
                  <span className="font-num font-semibold text-slate-900 ml-1">
                    {myBudget !== null ? `¥${myBudget}` : '待设定'}
                  </span>
                </span>
                <span className="font-num text-slate-500 shrink-0">
                  今日已花 {formatCurrency(todaySpentCny)}
                </span>
              </div>

              {!isEditingPartnerBudget ? (
                <div className="flex items-center justify-between gap-2 min-h-[42px]">
                  <span className="text-xs text-slate-600 truncate">
                    为 {partner.username} 设每日预算：
                    <span className="font-num font-semibold text-slate-900 ml-1">
                      ¥{partnerBudget}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPartnerBudgetInput(partnerBudget !== null ? String(partnerBudget) : '');
                      setIsEditingPartnerBudget(true);
                    }}
                    className="min-h-[38px] px-3.5 rounded-xl bg-slate-900 text-white text-xs font-semibold active:bg-slate-800 transition-colors shrink-0"
                  >
                    修改
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSavePartnerBudget} className="space-y-1.5">
                  <label
                    htmlFor="partner-budget-input"
                    className="block text-xs font-medium text-slate-700"
                  >
                    为 {partner.username} 设每日预算
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-num text-slate-500">
                        ¥
                      </span>
                      <input
                        id="partner-budget-input"
                        type="number"
                        inputMode="numeric"
                        min={MIN_DAILY_BUDGET_CNY}
                        max={MAX_DAILY_BUDGET_CNY}
                        step={1}
                        autoFocus
                        value={partnerBudgetInput}
                        onChange={(e) => setPartnerBudgetInput(e.target.value)}
                        className="w-full min-h-[42px] pl-7 pr-2.5 rounded-2xl bg-slate-100 border border-slate-200 text-slate-900 font-num text-sm focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="min-h-[42px] px-3.5 rounded-2xl bg-emerald-500 text-white text-xs font-semibold active:bg-emerald-600 disabled:opacity-60 transition-colors shrink-0"
                    >
                      {busyAction === 'budget' ? '保存中' : '保存'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditingPartnerBudget(false);
                        setPartnerBudgetInput(partnerBudget !== null ? String(partnerBudget) : '');
                      }}
                      className="min-h-[42px] px-3 rounded-2xl bg-slate-200 text-slate-700 text-xs font-semibold active:bg-slate-300 transition-colors shrink-0"
                    >
                      取消
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          {/* Closet & Room Decor Shop Card (Temporarily hidden, code retained) */}
          {ENABLE_PET_SHOP && (
          <div className="bg-[#fbfbfa] text-slate-900 rounded-3xl shadow-[0_8px_28px_rgba(0,0,0,0.24)] p-4 sm:p-5 space-y-3">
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
                        if (!isEquipped) handleTogglePreview(item.id);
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
                            : 'bg-slate-900 text-white active:bg-slate-800'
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
                        className="w-full min-h-[38px] rounded-xl font-num text-xs font-semibold bg-amber-500 text-white active:bg-amber-600 disabled:bg-slate-200 disabled:text-slate-400 transition-colors"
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
        </div>
      </div>
    </section>
  );
};
