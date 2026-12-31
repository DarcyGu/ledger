/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { MessageCircle } from 'lucide-react';
import {
  TAB_CLIENT_ID,
  adoptPetApi,
  claimYesterdayCoinsApi,
  createPairCodeApi,
  exitPetChatApi,
  feedPetApi,
  petTasksApi,
  fetchAudCnyRateApi,
  fetchChatMessagesApi,
  fetchPetReplyApi,
  fetchBootstrap,
  ApiError,
  type BootstrapResponse,
  fetchExpenses,
  fetchRealtimeConfigApi,
  joinPairCodeApi,
  loginAccount,
  logoutAccount,
  markChatReadApi,
  previewDailyApi,
  registerAccount,
  sendChatMessageApi,
  setPartnerBudgetApi,
  setRequestAccount,
  syncLocalExpensesApi,
  unpairPartnerApi,
  updateAvatarApi,
  changePasswordApi,
  updateProfileApi,
  updatePetApi,
  type AuthResponse,
  type AuthUser,
} from './api/client';
import { AppHeader, type AppActivePage } from './components/AppHeader';
import { BottomToast, ToastSlot, useToast } from './components/BottomToast';
import type { ChatDraft } from './types/chatMedia';
import { applyPetExits } from './types/chatHistory';
import { setChatImageCacheAccount } from './utils/chatImageCache';
import { uploadAttachment } from './utils/chatMedia';
import { ChatModal, computeUnreadChatState, petReplyStaggerMs } from './components/ChatModal';
import { useChatNotifications } from './hooks/useChatNotifications';
import { SettingsDrawer } from './components/SettingsDrawer';
import { DayDetailPanel } from './components/DayDetailPanel';
import { MonthCalendar } from './components/MonthCalendar';
import type { ListSearch } from './utils/expenseSearch';
import { StatisticsPage } from './components/StatisticsPage';
import type { Period, StatisticsOwner } from './utils/statistics';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PetPage } from './components/PetPage';
import { StreakModal } from './components/StreakModal';
import type {
  ChatMessage,
  ChatSharePayload,
  ExchangeRateInfo,
  Expense,
  ExpenseCurrency,
  OwnerFilter,
  PartnerInfo,
} from './types/expense';
import { ledgerSenderId, PET_REPLY_MS } from '../edge-functions/_lib/petChatIntent';
import { petSenderId, type PetTaskInput } from './types/pet';
import { usePetRoom } from './hooks/usePetRoom';
import { useExpenseWrites } from './hooks/useExpenseWrites';
import { newExpense, operationId } from './utils/expenseOutbox';
import { useMonthlyLedger } from './hooks/useMonthlyLedger';
import { needsMonth, streakDay } from './utils/monthlyLedger';
import { readLedgerCache, writeLedgerCache } from './utils/ledgerCache';
import { getPetRewards } from './utils/petRewards';
import { DEFAULT_AUD_CNY_RATE } from './utils/currency';
import { addMonthsToYm, formatDateKey, getMonthKey, parseDateKey } from './utils/date';
import { NO_SPEND_TITLE, computePartnerStreak, isNoSpendExpense } from './utils/streak';

const STORAGE_KEY = 'daxi_ledger_expenses_v1';
const AUD_MODE_STORAGE_KEY = 'daxi_ledger_aud_mode_v1';
const AUD_RATE_STORAGE_KEY = 'daxi_ledger_aud_cny_rate_v1';
const RATE_REFRESH_INTERVAL_MS = 1000 * 60 * 10;

function getChatReadStorageKey(userId: string, partnerId: string): string {
  return `daxi_chat_read_${userId}_${partnerId}`;
}

function loadChatReadAt(userId: string, partnerId: string): number {
  try {
    const raw = window.localStorage.getItem(getChatReadStorageKey(userId, partnerId));
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveChatReadAt(userId: string, partnerId: string, ts: number): void {
  try {
    window.localStorage.setItem(getChatReadStorageKey(userId, partnerId), String(ts));
  } catch {
    // Ignore storage errors
  }
}

function mergeChatMessages(prev: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const map = new Map<string, ChatMessage>();
  for (const item of prev) {
    map.set(item.id, item);
  }
  for (const item of incoming) {
    map.set(item.id, item);
  }
  return Array.from(map.values()).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
}

function loadInitialAudMode(): boolean {
  try {
    return window.localStorage.getItem(AUD_MODE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function loadInitialAudRate(): ExchangeRateInfo {
  try {
    const raw = window.localStorage.getItem(AUD_RATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ExchangeRateInfo>;
      if (typeof parsed.rate === 'number' && Number.isFinite(parsed.rate) && parsed.rate > 1) {
        return {
          rate: parsed.rate,
          updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
          source: typeof parsed.source === 'string' ? parsed.source : 'cached',
          isFallback: Boolean(parsed.isFallback),
        };
      }
    }
  } catch {
    // Ignore cache parse error
  }
  return {
    rate: DEFAULT_AUD_CNY_RATE,
    updatedAt: 0,
    source: 'default',
    isFallback: true,
  };
}

function loadInitialExpenses(): Expense[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .filter(
          (item) =>
            item &&
            typeof item.id === 'string' &&
            typeof item.date === 'string' &&
            typeof item.title === 'string' &&
            typeof item.amount === 'number',
        )
        .map((item) => ({
          id: item.id,
          date: item.date,
          title: item.title,
          amount: item.amount,
          currency: item.currency === 'AUD' ? ('AUD' as const) : ('CNY' as const),
        }));
    }
  } catch {
    // Leave the stored value untouched if it cannot be read.
  }
  return [];
}

export default function App() {
  const [todayKey, setTodayKey] = useState(() => formatDateKey(new Date()));
  const todayDate = parseDateKey(todayKey);

  useEffect(() => {
    const syncTodayKey = () => {
      if (document.visibilityState === 'hidden') return;
      const currentKey = formatDateKey(new Date());
      setTodayKey((prev) => (prev === currentKey ? prev : currentKey));
    };
    document.addEventListener('visibilitychange', syncTodayKey);
    window.addEventListener('focus', syncTodayKey);
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const timer = window.setTimeout(syncTodayKey, midnight.getTime() - Date.now() + 50);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', syncTodayKey);
      window.removeEventListener('focus', syncTodayKey);
    };
  }, [todayKey]);

  // Guest local storage state (default, non-blocking)
  const [localExpenses, setLocalExpenses] = useState<Expense[]>(loadInitialExpenses);
  const [audMode, setAudMode] = useState<boolean>(loadInitialAudMode);
  const [audRateInfo, setAudRateInfo] = useState<ExchangeRateInfo>(loadInitialAudRate);

  // Optional cloud auth & two-person sharing state (token held in React memory only)
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [partner, setPartner] = useState<PartnerInfo | null>(null);
  const myName = authUser?.nickname || authUser?.username;
  const partnerName = partner?.nickname || partner?.username;
  const [confirmedExpenses, setCloudExpenses] = useState<Expense[]>([]);
  const [verifying, setVerifying] = useState(true);
  const [syncStatus, setSyncStatus] = useState<'syncing' | 'idle' | 'retrying'>('syncing');
  const syncStatusRef = useRef(syncStatus);
  syncStatusRef.current = syncStatus;
  const [awaitingSnapshot, setAwaitingSnapshot] = useState(false);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [bootAttempt, setBootAttempt] = useState(0);
  const sessionEpoch = useRef(0);
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>('mine');

  const ledgerReturn = useRef<{ page: 'calendar' | 'list' | 'statistics'; scrollY: number }>({ page: 'calendar', scrollY: 0 });
  const [activePage, setActivePage] = useState<AppActivePage>('calendar');
  const [listSearch, setListSearch] = useState<ListSearch | null>(null);
  const [listDay, setListDay] = useState<{ date: string; highlightId?: string } | null>(null);
  useEffect(() => { setListDay(null); }, [activePage, authUser?.id, partner?.id, ownerFilter]);
  const search = activePage === 'list' ? listSearch : null;
  const searchHistory = Boolean(search?.allMonths && search.query.trim());
  const [activeYm, setActiveYm] = useState<{ year: number; monthIndex: number }>({
    year: todayDate.getFullYear(),
    monthIndex: todayDate.getMonth(),
  });
  const [monthDirection, setMonthDirection] = useState<number>(1);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(() => todayKey);
  const detailDate = activePage === 'list' ? listDay?.date : selectedDateKey;
  const [statsPeriod, setStatsPeriod] = useState<Period>({ mode: 'month' });
  const [statsOwner, setStatsOwner] = useState<StatisticsOwner>('mine');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isStreakOpen, setIsStreakOpen] = useState(false);
  const [receivedChatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [petExitIds, setPetExitIds] = useState<Set<string>>(() => new Set());
  const chatMessages = useMemo(() => applyPetExits(receivedChatMessages, petExitIds), [receivedChatMessages, petExitIds]);
  const addPetExits = useCallback((ids: string[]) => {
    setPetExitIds(prev => ids.every(id => prev.has(id)) ? prev : new Set([...prev, ...ids]));
  }, []);
  const [outgoingChatMessages, setOutgoingChatMessages] = useState<ChatMessage[]>([]);
  const [staggeringPetReply, setStaggeringPetReply] = useState(false);
  const [canPreviewDigest, setCanPreviewDigest] = useState(false);
  const [hasOlderChat, setHasOlderChat] = useState(false);
  const chatHistory = useRef<{ before?: number; after?: number; syncing?: boolean; again?: boolean }>({});
  const [loadedRoom, setLoadedRoom] = useState<string | null>(null);
  const chatRoom = authUser && partner ? authUser.id + ':' + partner.id : null;
  const isLoadingChat = !!chatRoom && chatRoom !== loadedRoom;
  const [lastReadChatAt, setLastReadChatAt] = useState<number>(0);
  const { petState, isLoadingPet, petLoadFailed, refreshPet, acceptPet, commitPet } =
    usePetRoom(authUser?.id, partner?.id, authToken, awaitingSnapshot);

  // Undo Delete Toast + Saved Toast + Cloud Error Toast
  const [deletedUndo, setDeletedUndo] = useState<Expense | null>(null);
  const [savedNotice, setSavedNotice] = useState<{ title: string } | null>(null);
  const { toast: cloudNotice, showError, showSuccess } = useToast();
  const showCloudNotice = useCallback((message: string) => {
    setSavedNotice(null);
    showError(message);
  }, [showError]);

  const supabaseClientRef = useRef<{ key: string; client: SupabaseClient } | null>(null);
  const lastVerifiedAtRef = useRef<number>(0);
  const inChatPage = activePage === 'chat' && !!authUser && !!partner;
  const isChatOpen = inChatPage;
  const isChatOpenRef = useRef(isChatOpen);
  isChatOpenRef.current = isChatOpen;
  const chatMessagesRef = useRef(chatMessages);
  chatMessagesRef.current = chatMessages;
  const uploadTail = useRef<Promise<void> | null>(null);
  const outgoingPayloadsRef = useRef<Map<string, ChatDraft & {
    partnerId: string;
    audMode: boolean;
    timezoneOffset: number;
    sentAt: number;
  }>>(new Map());
  const inFlightOpsRef = useRef<Set<string>>(new Set());
  const staggerHoldRef = useRef<Map<string, ChatMessage>>(new Map());
  const staggerTimersRef = useRef<number[]>([]);
  const staggerUntilRef = useRef(0);
  const authUserRef = useRef(authUser);
  authUserRef.current = authUser;
  const authTokenRef = useRef(authToken);
  authTokenRef.current = authToken;
  const partnerRef = useRef(partner);
  partnerRef.current = partner;
  const lastSyncedReadAtRef = useRef<number>(0);
  const identifiedUidRef = useRef<string | null>(null);

  const isCloudMode = Boolean(authUser);

  // Sync authenticated account identity with FullStory
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const fs = (window as Window & { FS?: (command: string, payload?: Record<string, unknown>) => void }).FS;
    if (authUser?.id) {
      identifiedUidRef.current = authUser.id;
      fs?.('setIdentity', {
        uid: authUser.id,
        properties: {
          displayName: authUser.username,
          isPaired: Boolean(partner?.id),
        },
      });
    } else if (identifiedUidRef.current) {
      identifiedUidRef.current = null;
      fs?.('setIdentity', { anonymous: true });
    }
  }, [authUser?.id, authUser?.username, partner?.id]);

  // Only write after a guest edit, never on initial load.
  const persistedLocalExpenses = useRef(localExpenses);
  useEffect(() => {
    if (localExpenses === persistedLocalExpenses.current) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(localExpenses));
      persistedLocalExpenses.current = localExpenses;
    } catch {
      // Ignore storage errors
    }
  }, [localExpenses]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUD_MODE_STORAGE_KEY, String(audMode));
    } catch {
      // Ignore storage errors
    }
  }, [audMode]);

  const audRateInfoRef = useRef(audRateInfo);
  audRateInfoRef.current = audRateInfo;
  const isRefreshingRateRef = useRef(false);
  const lastAutoRateAttemptRef = useRef(0);

  const refreshAudRate = useCallback(async () => {
    if (isRefreshingRateRef.current) return;
    isRefreshingRateRef.current = true;
    lastAutoRateAttemptRef.current = Date.now();
    try {
      const info = await fetchAudCnyRateApi();
      if (typeof info.rate === 'number' && Number.isFinite(info.rate) && info.rate > 1) {
        setAudRateInfo(info);
        try {
          window.localStorage.setItem(AUD_RATE_STORAGE_KEY, JSON.stringify(info));
        } catch {
          // Ignore cache error
        }
      }
    } catch {
      // Keep last cached or fallback rate
    } finally {
      isRefreshingRateRef.current = false;
    }
  }, []);

  const hasAudExpense = useMemo(
    () =>
      localExpenses.some((item) => item.currency === 'AUD') ||
      confirmedExpenses.some((item) => item.currency === 'AUD'),
    [confirmedExpenses, localExpenses],
  );

  const refreshAudRateIfStale = useCallback(() => {
    const now = Date.now();
    if (now - lastAutoRateAttemptRef.current < 60_000) return;
    const currentInfo = audRateInfoRef.current;
    const isStale =
      currentInfo.isFallback ||
      now - currentInfo.updatedAt > RATE_REFRESH_INTERVAL_MS;
    if (isStale) {
      void refreshAudRate();
    }
  }, [refreshAudRate]);

  useEffect(() => {
    if (!audMode && !hasAudExpense) return;
    refreshAudRateIfStale();
  }, [audMode, hasAudExpense, refreshAudRateIfStale]);

  useEffect(() => {
    if (isSettingsOpen && audMode) {
      refreshAudRateIfStale();
    }
  }, [audMode, isSettingsOpen, refreshAudRateIfStale]);

  useEffect(() => {
    if (!audMode && !hasAudExpense) return;
    const handleFxResume = () => {
      if (document.visibilityState === 'hidden') return;
      refreshAudRateIfStale();
    };
    document.addEventListener('visibilitychange', handleFxResume);
    window.addEventListener('online', handleFxResume);
    return () => {
      document.removeEventListener('visibilitychange', handleFxResume);
      window.removeEventListener('online', handleFxResume);
    };
  }, [audMode, hasAudExpense, refreshAudRateIfStale]);

  const handleToggleAudMode = useCallback(
    (enabled: boolean) => {
      setAudMode(enabled);
      if (enabled) {
        void refreshAudRate();
      }
    },
    [refreshAudRate],
  );

  const handleProfileUpdate = useCallback(async (change: Parameters<typeof updateProfileApi>[0]) => {
    const epoch = sessionEpoch.current;
    const { user } = await updateProfileApi(change, authToken);
    if (epoch === sessionEpoch.current && user.id === authUserRef.current?.id) setAuthUser(user);
  }, [authToken]);

  const handleUpdateAvatar = useCallback(
    async (avatar: string | null) => {
      if (!isCloudMode) return;
      const res = await updateAvatarApi(avatar, authToken);
      if (res.user.id === authUserRef.current?.id) setAuthUser(res.user);
    },
    [authToken, isCloudMode],
  );

  const restoreSession = useCallback(() => setBootAttempt(attempt => attempt + 1), []);
  const activeMonth = getMonthKey(activeYm.year, activeYm.monthIndex);
  const {
    begin: beginRead, accept: acceptLedger, reset: resetLedger, hydrate: hydrateLedger, commitWrite,
    page: ledgerPage, pending: monthPending, tasksPending, blocked, retry: retryLedger,
  } = useMonthlyLedger({
    user: authUser, partner, token: authToken, today: todayKey, active: activeMonth, screen: activePage,
    searchOwnerId: searchHistory ? (ownerFilter === 'partner' ? partner?.id : authUser?.id) : undefined,
    period: statsPeriod, ready: !verifying && !loadingLedger && !awaitingSnapshot,
    applyRows: setCloudExpenses, restoreSession,
  });

  const sessionPending = verifying || loadingLedger;
  const writes = useExpenseWrites({
    userId: authUser?.id, token: authToken, ready: !sessionPending && !awaitingSnapshot,
    confirmed: confirmedExpenses, commit: commitWrite, saved: setSavedNotice, restoreSession,
  });
  const cloudExpenses = writes.rows;
  const ledgerPending = sessionPending || monthPending;
  const activeExpenses = sessionPending ? [] : isCloudMode ? cloudExpenses : localExpenses;
  const byMonth = useMemo(() => {
    const months = new Map<string, Expense[]>();
    for (const item of activeExpenses) {
      const key = item.date.slice(0, 7);
      if (!months.has(key)) months.set(key, []);
      months.get(key)!.push(item);
    }
    return months;
  }, [activeExpenses]);
  const filteredExpenses = useMemo(() => {
    const rows = searchHistory ? activeExpenses : byMonth.get(activeMonth) ?? [];
    if (!isCloudMode || !partner) return rows;
    return rows.filter(item => ownerFilter === 'mine' ? item.isMine !== false : item.isMine === false);
  }, [searchHistory, activeExpenses, byMonth, activeMonth, isCloudMode, ownerFilter, partner]);

  const partnerStreak = useMemo(() => {
    if (!isCloudMode || !partner) return { days: 0, status: 'none' as const };
    return computePartnerStreak(cloudExpenses, todayKey, ledgerPage ? key => streakDay(ledgerPage, key) : undefined);
  }, [cloudExpenses, isCloudMode, partner, todayKey, ledgerPage]);

  const clearAccount = useCallback(() => {
    sessionEpoch.current++;
    setListSearch(null);
    resetLedger();
    setChatImageCacheAccount(null);
    setSavedNotice(null);
    if (supabaseClientRef.current) {
      void supabaseClientRef.current.client.removeAllChannels();
      supabaseClientRef.current = null;
    }
    setRequestAccount(null);
    setLoadingLedger(false);
    setAwaitingSnapshot(false);
    setAuthUser(null);
    setAuthToken(null);
    setPartner(null);
    setCloudExpenses([]);
    for (const timer of staggerTimersRef.current) {
      window.clearTimeout(timer);
    }
    staggerTimersRef.current = [];
    staggerUntilRef.current = 0;
    staggerHoldRef.current.clear();
    setStaggeringPetReply(false);
    setChatMessages([]);
    setOutgoingChatMessages([]);
    outgoingPayloadsRef.current.clear();
    uploadTail.current = null;
    inFlightOpsRef.current.clear();
    setActivePage(prev => prev === 'pet' || prev === 'chat' ? 'calendar' : prev);
    setOwnerFilter('mine');
    setStatsOwner('mine');
    setStatsPeriod({ mode: 'month' });
    setDeletedUndo(null);
    setVerifying(false);
    setSyncStatus('idle');
  }, [resetLedger]);

  const applyBootstrap = useCallback((snapshot: BootstrapResponse, ticket: ReturnType<typeof beginRead>) => {
    const { user, partner, pet } = snapshot;
    if (authUserRef.current && authUserRef.current.id !== user.id) {
      // Another tab switched accounts. Discard all outstanding work from the previous one.
      clearAccount();
      ticket = beginRead();
    }
    if (!acceptLedger(user, snapshot, ticket)) return;
    setRequestAccount(user.id);
    setChatImageCacheAccount(user.id);
    setAwaitingSnapshot(false);
    setLoadingLedger(false);
    setAuthUser(user);
    setPartner(partner);
    if (!partner) setOwnerFilter('mine');
    if (partner && pet !== undefined) acceptPet(user.id, partner.id, pet);
    setVerifying(false);
  }, [acceptPet, acceptLedger, beginRead, clearAccount]);

  // Never infer a logout from a transport failure. A second tab or a new
  // login invalidates old responses before they can touch the current account.
  useEffect(() => {
    const epoch = sessionEpoch.current;
    let stopped = false;
    let running = false;
    let failures = 0;
    let retry: number | undefined;
    const current = () => !stopped && sessionEpoch.current === epoch;
    const restore = async () => {
      if (!current() || running || document.visibilityState === 'hidden') return;
      running = true;
      window.clearTimeout(retry);
      let received = false;
      try {
        const ticket = beginRead();
        const snapshot = await fetchBootstrap((uid, pid) => {
          void readLedgerCache(uid, pid).then(cache => {
            if (!current() || received || !cache || authUserRef.current || !hydrateLedger(cache)) return;
            setRequestAccount(uid);
            setChatImageCacheAccount(uid);
            setAwaitingSnapshot(true);
            setAuthUser(cache.user);
            setPartner(cache.partner);
            setVerifying(false);
          });
        }, false, ticket.query);
        if (!current()) return;
        received = true;
        lastVerifiedAtRef.current = Date.now();
        applyBootstrap(snapshot, ticket);
        setSyncStatus('idle');
        stopped = true;
      } catch (error) {
        if (!current()) return;
        if (error instanceof ApiError && error.status === 401) {
          clearAccount();
          stopped = true;
          return;
        }
        setAwaitingSnapshot(false);
        setSyncStatus('retrying');
        retry = window.setTimeout(restore, Math.min(30000, 1500 * 2 ** failures++));
      } finally {
        received = true;
        running = false;
      }
    };
    window.addEventListener('online', restore);
    document.addEventListener('visibilitychange', restore);
    if (syncStatusRef.current === 'retrying') retry = window.setTimeout(restore, 1500);
    else void restore();
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      window.removeEventListener('online', restore);
      document.removeEventListener('visibilitychange', restore);
    };
  }, [applyBootstrap, beginRead, bootAttempt, clearAccount, hydrateLedger]);

  const refreshCloudExpenses = useCallback(
    async (tokenOverride?: string | null, incremental = false, affectedDate?: string) => {
      const epoch = sessionEpoch.current;
      const ticket = beginRead(incremental, affectedDate);
      const res = await fetchExpenses(tokenOverride ?? authToken, ticket.query);
      const user = authUserRef.current;
      if (!user || sessionEpoch.current !== epoch || !acceptLedger(user, res, ticket)) return;
      setPartner(res.partner);
      if (!res.partner) {
        setOwnerFilter('mine');
      }
    },
    [acceptLedger, authToken, beginRead],
  );

  const applyServerReadAt = useCallback((serverReadAt?: number) => {
    const userId = authUserRef.current?.id;
    const partnerId = partnerRef.current?.id;
    if (
      !userId ||
      !partnerId ||
      typeof serverReadAt !== 'number' ||
      !Number.isFinite(serverReadAt) ||
      serverReadAt <= 0
    ) {
      return;
    }
    if (serverReadAt > lastSyncedReadAtRef.current) {
      lastSyncedReadAtRef.current = serverReadAt;
    }
    setLastReadChatAt((prev) => {
      const next = Math.max(prev, serverReadAt);
      if (next > prev) {
        saveChatReadAt(userId, partnerId, next);
      }
      return next;
    });
  }, []);

  const markChatRead = useCallback((ts: number) => {
    const userId = authUserRef.current?.id;
    const partnerId = partnerRef.current?.id;
    if (!userId || !partnerId || ts <= lastSyncedReadAtRef.current) return;
    setLastReadChatAt(prev => Math.max(prev, ts));
    saveChatReadAt(userId, partnerId, ts);
  }, []);

  // Update the UI per bubble, but send one receipt after a scroll gesture.
  useEffect(() => {
    const ts = lastReadChatAt;
    const uid = authUser?.id, pid = partner?.id;
    if (!uid || !pid || isLoadingChat || ts <= lastSyncedReadAtRef.current) return;
    const flush = () => {
      if (ts <= lastSyncedReadAtRef.current || uid !== authUserRef.current?.id || pid !== partnerRef.current?.id) return;
      lastSyncedReadAtRef.current = ts;
      void markChatReadApi(ts, authTokenRef.current).then(res => {
        if (uid === authUserRef.current?.id && pid === partnerRef.current?.id) applyServerReadAt(res.lastReadAt);
      }).catch(() => {
        if (lastSyncedReadAtRef.current === ts) lastSyncedReadAtRef.current = 0;
      });
    };
    const timer = window.setTimeout(flush, isChatOpen ? 180 : 0);
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    window.addEventListener('online', flush);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('online', flush);
    };
  }, [lastReadChatAt, isChatOpen, isLoadingChat, authUser?.id, partner?.id, applyServerReadAt]);

  const clearStaggerQueue = useCallback(() => {
    for (const timer of staggerTimersRef.current) {
      window.clearTimeout(timer);
    }
    staggerTimersRef.current = [];
    staggerUntilRef.current = 0;
    staggerHoldRef.current.clear();
    setStaggeringPetReply(false);
  }, []);

  const flushStaggerQueue = useCallback(() => {
    if (staggerHoldRef.current.size === 0) return;
    const held = Array.from(staggerHoldRef.current.values());
    clearStaggerQueue();
    setChatMessages((prev) => mergeChatMessages(prev, held));
  }, [clearStaggerQueue]);

  const deliverPetBatch = useCallback(
    (incoming: ChatMessage[]) => {
      if (!incoming.length) return;
      const existingIds = new Set(chatMessagesRef.current.map((m) => m.id));
      const fresh = incoming.filter((m) => !existingIds.has(m.id) && !staggerHoldRef.current.has(m.id));
      if (!fresh.length) return;

      if (!isChatOpenRef.current || (fresh.length === 1 && !staggerHoldRef.current.size)) {
        setChatMessages((prev) => mergeChatMessages(prev, fresh));
        return;
      }

      // Append a later response (even a single bubble) behind typing already
      // in progress. Independent timers per batch used to interleave replies.
      const alreadyTyping = staggerHoldRef.current.size > 0;
      const rest = alreadyTyping ? fresh : fresh.slice(1);
      if (!alreadyTyping) setChatMessages((prev) => mergeChatMessages(prev, [fresh[0]]));
      for (const msg of rest) {
        staggerHoldRef.current.set(msg.id, msg);
      }
      setStaggeringPetReply(true);

      let cumulativeDelay = Math.max(0, staggerUntilRef.current - Date.now());
      for (const msg of rest) {
        cumulativeDelay += petReplyStaggerMs(msg.text);
        const timer = window.setTimeout(() => {
          staggerHoldRef.current.delete(msg.id);
          setChatMessages((prev) => mergeChatMessages(prev, [msg]));
          if (staggerHoldRef.current.size === 0) {
            staggerTimersRef.current = [];
            staggerUntilRef.current = 0;
            setStaggeringPetReply(false);
          }
        }, cumulativeDelay);
        staggerTimersRef.current.push(timer);
      }
      staggerUntilRef.current = Date.now() + cumulativeDelay;
    },
    [],
  );

  const fetchChat = useCallback(async (older: boolean) => {
    const epoch = sessionEpoch.current;
    const uid = authUserRef.current?.id, pid = partnerRef.current?.id;
    const cursor = chatHistory.current;
    if (!uid || !pid || (older && cursor.before == null)) return;
    const query = older ? { before: cursor.before } : cursor.after == null
      ? { readAt: loadChatReadAt(uid, pid) } : { after: cursor.after };
    const res = await fetchChatMessagesApi(uid, pid, authTokenRef.current, query);
    if (sessionEpoch.current !== epoch || authUserRef.current?.id !== uid ||
        partnerRef.current?.id !== pid || res.partner?.id !== pid || cursor !== chatHistory.current) return;

    if (older || cursor.after == null) {
      cursor.before = res.page?.before ?? undefined;
      setHasOlderChat(cursor.before != null);
    }
    if (!older) {
      // Only a contiguous HTTP response can advance this cursor. Realtime
      // messages can arrive out of order or skip a disconnected interval.
      cursor.after = res.page?.after;
      setLoadedRoom(uid + ':' + pid);
      setCanPreviewDigest(res.canPreviewDigest === true);
    }
    const incoming = res.messages.filter(m => !staggerHoldRef.current.has(m.id));
    if (incoming.length) setChatMessages(prev => mergeChatMessages(prev, incoming));
    if (res.petExitIds?.length) addPetExits(res.petExitIds);
    applyServerReadAt(res.lastReadAt);
  }, [addPetExits, applyServerReadAt]);

  const refreshChat = useCallback(async () => {
    const cursor = chatHistory.current;
    if (cursor.syncing) {
      cursor.again = true;
      return;
    }
    cursor.syncing = true;
    try {
      do {
        cursor.again = false;
        await fetchChat(false);
      } while (cursor.again && cursor === chatHistory.current);
    } finally {
      cursor.syncing = false;
    }
  }, [fetchChat]);

  const acceptPetExit = useCallback((afterId: string) => {
    const known = staggerHoldRef.current.has(afterId) || chatMessagesRef.current.some(m => m.id === afterId);
    flushStaggerQueue();
    addPetExits([afterId]);
    if (!known) void refreshChat().catch(() => {});
  }, [addPetExits, flushStaggerQueue, refreshChat]);

  const handleExitPetChat = useCallback(async (until: number) => {
    const pid = partnerRef.current?.id;
    if (!pid) return;
    const cursor = chatHistory.current;
    try {
      const { afterId } = await exitPetChatApi(pid, until, authTokenRef.current);
      if (cursor === chatHistory.current) acceptPetExit(afterId);
    } catch (err) {
      if (cursor !== chatHistory.current) return;
      if (err instanceof ApiError && err.status === 409) void refreshChat().catch(() => {});
      throw err;
    }
  }, [acceptPetExit, refreshChat]);

  useEffect(() => {
    chatHistory.current = {};
    setPetExitIds(new Set());
    setHasOlderChat(false);
    setChatMessages([]);
    lastSyncedReadAtRef.current = 0;
    setCanPreviewDigest(false);
    clearStaggerQueue();
    setSettledPetIds(new Set());
    setFailedPetId(undefined);
    setFailedPetReason(undefined);
    if (!isCloudMode || !authUser?.id || !partner?.id) {
      setLoadedRoom(null);
      setLastReadChatAt(0);

      setActivePage((prev) => (prev === 'pet' || prev === 'chat' ? 'calendar' : prev));
      return;
    }

    const storedReadAt = loadChatReadAt(authUser.id, partner.id);
    setLastReadChatAt(storedReadAt);

    setLoadedRoom(null);
    let cancelled = false;
    let timer: number | undefined;
    let attempts = 0;
    const load = () => void refreshChat().catch(() => {
      if (cancelled) return;
      timer = window.setTimeout(load, Math.min(30000, 2000 * 2 ** attempts++));
    });
    load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [refreshChat, authToken, authUser?.id, isCloudMode, partner?.id]);

  // Realtime normally delivers the reply. Recover after a dropped websocket,
  // including local development without Supabase, only while a reply is due.
  const [failedPetId, setFailedPetId] = useState<string>();
  const [failedPetReason, setFailedPetReason] = useState<string>();
  const [settledPetIds, setSettledPetIds] = useState<Set<string>>(new Set());
  const pendingPet = useMemo(() => {
    const answered = new Set(chatMessages.map(m => m.replyTo).filter(Boolean));
    let first: ChatMessage | null = null;
    let last: ChatMessage | null = null;
    const cutoff = Date.now() - PET_REPLY_MS;
    for (const m of chatMessages) {
      if (m.petUntil === 0) first = last = null;
      if (!m.petPending || Date.parse(m.createdAt) < cutoff) continue;
      last = m;
      if (!first && !answered.has(m.id) && !settledPetIds.has(m.id)) first = m;
    }
    return first ?? (last && last.id === failedPetId && !answered.has(last.id) ? last : null);
  }, [chatMessages, settledPetIds, failedPetId]);

  useEffect(() => {
    if (!pendingPet || pendingPet.id === failedPetId || !partner?.id || !authUser?.id) return;
    if ([...staggerHoldRef.current.values()].some(m => m.replyTo === pendingPet.id)) return;
    const start = Date.parse(pendingPet.createdAt);
    if (Date.now() - start > PET_REPLY_MS) return;
    let stopped = false;
    let timer: number;
    const delays = [1200, 2600, 5000, 8500, 13000, 18000, 23000, 28000, 33000, 38000, 42000, 47000, 54000, 62000, 72000, 84000, PET_REPLY_MS - 500];
    const schedule = () => {
      const next = delays.shift();
      if (next === undefined || stopped) return;
      timer = window.setTimeout(async () => {
        try {
          const { state, reason, reply, replies } = await fetchPetReplyApi(pendingPet.id, partner.id, authToken);
          if (stopped || partnerRef.current?.id !== partner.id) return;
          const batch = Array.isArray(replies) && replies.length > 0
            ? replies
            : reply ? [reply] : [];
          if (batch.length > 0) {
            deliverPetBatch(batch);
            return;
          }
          if (state === 'failed' || state === 'stale' || delays.length === 0) {
            setSettledPetIds(prev => new Set(prev).add(pendingPet.id));
          }
          if (state === 'failed') {
            setFailedPetId(pendingPet.id);
            setFailedPetReason(reason);
            return;
          }
          if (state === 'stale' || delays.length === 0) {
            await refreshChat();
            return;
          }
        } catch {
          if (!stopped && !delays.length) setSettledPetIds(prev => new Set(prev).add(pendingPet.id));
        }
        while (delays.length > 1 && delays[0] < Date.now() - start) delays.shift();
        schedule();
      }, Math.max(0, start + next - Date.now()));
    };
    schedule();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [pendingPet?.id, failedPetId, authUser?.id, partner?.id, authToken, deliverPetBatch, refreshChat]);

  const unreadChatCount = useMemo(() => {
    if (!isCloudMode || !partner?.id) return 0;
    return computeUnreadChatState(chatMessages, lastReadChatAt, true).unreadCount;
  }, [chatMessages, isCloudMode, lastReadChatAt, partner?.id]);

  const chatNotifications = useChatNotifications({
    room: verifying || awaitingSnapshot ? undefined : chatRoom,
    token: authToken,
    count: isLoadingChat ? null : unreadChatCount,
    seen: lastReadChatAt,
  });

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const receive = (e: MessageEvent) => {
      if (e.data?.type === 'chat-push') {
        void refreshChat().catch(() => {});
      }
    };
    navigator.serviceWorker.addEventListener('message', receive);
    return () => navigator.serviceWorker.removeEventListener('message', receive);
  }, [refreshChat]);

  const syncing = useRef(false);
  const syncCloudQuietly = useCallback(
    async (includeProfile: boolean, foreground = false) => {
      if (!isCloudMode) return;
      if (!includeProfile) {
        await refreshCloudExpenses(undefined, true).catch(() => {});
        return;
      }
      if (syncing.current) return;
      syncing.current = true;
      if (foreground) setSyncStatus('syncing');
      const epoch = sessionEpoch.current;
      const pid = partnerRef.current?.id;
      try {
        const ticket = beginRead(true);
        const snapshot = await fetchBootstrap(undefined, !foreground, ticket.query);
        if (sessionEpoch.current !== epoch) return;
        if (foreground) {
          lastVerifiedAtRef.current = Date.now();
          setSyncStatus('idle');
        }
        applyBootstrap(snapshot, ticket);
        if (pid && pid === snapshot.partner?.id && sessionEpoch.current === epoch) {
          if (snapshot.pet === undefined) void refreshPet();
          void refreshChat().catch(() => {});
        }
      } catch (error) {
        if (sessionEpoch.current !== epoch) return;
        if (error instanceof ApiError && error.status === 401) clearAccount();
        else if (foreground) {
          setSyncStatus('retrying');
          setBootAttempt(n => n + 1);
        }
      } finally {
        syncing.current = false;
      }
    },
    [applyBootstrap, beginRead, refreshChat, clearAccount, isCloudMode, refreshCloudExpenses, refreshPet],
  );

  useEffect(() => {
    if (!isCloudMode || !authUser?.id || loadingLedger || awaitingSnapshot) return;

    let cancelled = false;
    let activeClient: SupabaseClient | null = null;
    const channels: RealtimeChannel[] = [];
    let debounceTimer: number | null = null;
    let pendingIncludeProfile = false;
    const subscribed = new Set<string>();

    const scheduleSync = (includeProfile: boolean) => {
      pendingIncludeProfile = pendingIncludeProfile || includeProfile;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        const withProfile = pendingIncludeProfile;
        pendingIncludeProfile = false;
        void syncCloudQuietly(withProfile);
      }, 200);
    };

    (async () => {
      let rtCfg;
      try {
        rtCfg = await fetchRealtimeConfigApi(authToken);
      } catch {
        return;
      }
      if (
        cancelled ||
        !rtCfg.enabled ||
        !rtCfg.url ||
        !rtCfg.anonKey ||
        !rtCfg.topics ||
        rtCfg.topics.length === 0
      ) {
        return;
      }

      const clientKey = `${rtCfg.url}|${rtCfg.anonKey}`;
      if (supabaseClientRef.current?.key === clientKey) {
        activeClient = supabaseClientRef.current.client;
      } else {
        if (supabaseClientRef.current) {
          void supabaseClientRef.current.client.removeAllChannels();
        }
        activeClient = createClient(rtCfg.url, rtCfg.anonKey, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
        });
        supabaseClientRef.current = { key: clientKey, client: activeClient };
      }

      for (const topic of rtCfg.topics) {
        const channel = activeClient
          .channel(topic, {
            config: {
              broadcast: { self: false },
            },
          })
          .on('broadcast', { event: 'ledger:changed' }, (msg) => {
            const payload = msg?.payload as { clientId?: string | null } | undefined;
            if (payload?.clientId && payload.clientId === TAB_CLIENT_ID) return;
            scheduleSync(false);
          })
          .on('broadcast', { event: 'profile:changed' }, (msg) => {
            const payload = msg?.payload as { clientId?: string | null } | undefined;
            if (payload?.clientId && payload.clientId === TAB_CLIENT_ID) return;
            scheduleSync(true);
          })
          .on('broadcast', { event: 'pair:changed' }, (msg) => {
            const payload = msg?.payload as { clientId?: string | null } | undefined;
            if (payload?.clientId && payload.clientId === TAB_CLIENT_ID) return;
            scheduleSync(true);
          })
          .on('broadcast', { event: 'chat:message' }, (msg) => {
            const payload = msg?.payload as
              | { clientId?: string | null; message?: ChatMessage; messages?: ChatMessage[] }
              | undefined;
            if (payload?.clientId && payload.clientId === TAB_CLIENT_ID) return;
            const rawList = Array.isArray(payload?.messages) && payload.messages.length > 0
              ? payload.messages
              : payload?.message ? [payload.message] : [];
            const me = authUserRef.current;
            const currentPartner = partnerRef.current;
            if (!me?.id || !currentPartner?.id || rawList.length === 0) {
              return;
            }
            const expectedPetId = petSenderId(me.id, currentPartner.id);
            const expectedLedgerId = ledgerSenderId(me.id, currentPartner.id);
            const normalizedList: ChatMessage[] = [];
            for (const incoming of rawList) {
              if (
                !incoming ||
                typeof incoming.id !== 'string' ||
                typeof incoming.senderId !== 'string' ||
                typeof incoming.createdAt !== 'string'
              ) {
                continue;
              }
              const automated = incoming.senderId === expectedPetId || incoming.senderId === expectedLedgerId;
              if (!automated && incoming.senderId !== me.id && incoming.senderId !== currentPartner.id) {
                continue;
              }
              const isMine = incoming.senderId === me.id;
              normalizedList.push({
                ...incoming,
                isMine,
                senderAvatar: automated ? null : isMine ? (me.avatar ?? null) : (currentPartner.avatar ?? null),
              });
            }
            if (normalizedList.length === 0) {
              return;
            }
            const petReplies = Array.isArray(payload?.messages) &&
              normalizedList.every(item => item.senderId === expectedPetId);
            if (petReplies) {
              deliverPetBatch(normalizedList);
            } else {
              setChatMessages((prev) => {
                if (normalizedList.every((item) => prev.some((existing) => existing.id === item.id))) {
                  return prev;
                }
                return mergeChatMessages(prev, normalizedList);
              });
            }
          })
          .on('broadcast', { event: 'chat:pet-exit' }, (msg) => {
            const data = msg?.payload;
            const me = authUserRef.current?.id, partner = partnerRef.current?.id;
            if (!me || !partner || data?.clientId === TAB_CLIENT_ID || typeof data?.afterId !== 'string') return;
            if ((data.actorId === me && data.partnerId === partner) ||
                (data.actorId === partner && data.partnerId === me)) acceptPetExit(data.afterId);
          })
          .on('broadcast', { event: 'chat:read' }, (msg) => {
            const payload = msg?.payload as
              | {
                  actorId?: string | null;
                  clientId?: string | null;
                  partnerId?: string | null;
                  lastReadAt?: number;
                }
              | undefined;
            if (payload?.clientId && payload.clientId === TAB_CLIENT_ID) return;
            const me = authUserRef.current;
            const currentPartner = partnerRef.current;
            if (
              !me?.id ||
              !currentPartner?.id ||
              payload?.actorId !== me.id ||
              payload?.partnerId !== currentPartner.id ||
              typeof payload?.lastReadAt !== 'number'
            ) {
              return;
            }
            applyServerReadAt(payload.lastReadAt);
          })
          .on('broadcast', { event: 'pet:changed' }, (msg) => {
            const payload = msg?.payload as { clientId?: string | null } | undefined;
            if (payload?.clientId && payload.clientId === TAB_CLIENT_ID) return;
            if (!partnerRef.current?.id) return;
            void refreshPet();
          })
          .subscribe((status) => {
            if (status === 'SUBSCRIBED') {
              if (subscribed.has(topic)) scheduleSync(true);
              subscribed.add(topic);
            }
          });
        channels.push(channel);
      }
    })();

    const handleResumeSync = () => {
      if (document.visibilityState === 'hidden') return;
      if (syncStatusRef.current !== 'idle' || Date.now() - lastVerifiedAtRef.current < 2000) return;
      void syncCloudQuietly(true, true);
    };

    document.addEventListener('visibilitychange', handleResumeSync);
    window.addEventListener('online', handleResumeSync);

    return () => {
      cancelled = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      document.removeEventListener('visibilitychange', handleResumeSync);
      window.removeEventListener('online', handleResumeSync);
      if (activeClient && channels.length > 0) {
        for (const ch of channels) {
          void activeClient.removeChannel(ch);
        }
      }
    };
  }, [
    acceptPetExit,
    applyServerReadAt,
    authToken,
    authUser?.id,
    isCloudMode,
    loadingLedger,
    awaitingSnapshot,
    partner?.id,
    syncCloudQuietly,
    refreshPet,
  ]);

  const completeAuthTransition = useCallback(
    async (auth: AuthResponse, shouldSyncLocal: boolean) => {
      const epoch = ++sessionEpoch.current;
      setListSearch(null);
      resetLedger();
      setCloudExpenses([]);
      setRequestAccount(auth.user.id);
      setChatImageCacheAccount(auth.user.id);
      setLoadingLedger(true);
      setSyncStatus('syncing');
      setAuthToken(auth.token ?? null);
      setAuthUser(auth.user);
      setPartner(auth.partner);
      setOwnerFilter('mine');
      lastVerifiedAtRef.current = Date.now();
      const syncLocal = shouldSyncLocal && localExpenses.length > 0;
      let received = false;
      if (!syncLocal) {
        void readLedgerCache(auth.user.id, auth.partner?.id ?? null).then(cache => {
          if (cache && !received && sessionEpoch.current === epoch && hydrateLedger(cache)) {
            setAwaitingSnapshot(true);
            setLoadingLedger(false);
          }
        });
      }
      const sync = async () => {
        const ticket = beginRead();
        const list = syncLocal ? await syncLocalExpensesApi(localExpenses, auth.token, ticket.query)
          : await fetchExpenses(auth.token, ticket.query);
        received = true;
        if (sessionEpoch.current !== epoch || !acceptLedger(auth.user, list, ticket)) return;
        setAwaitingSnapshot(false);
        setLoadingLedger(false);
        setSyncStatus('idle');
        setPartner(list.partner);
      };
      const finish = sync().catch(error => {
        if (sessionEpoch.current !== epoch) return;
        if (error instanceof ApiError && error.status === 401) clearAccount();
        else {
          setSyncStatus('retrying');
          setBootAttempt(n => n + 1);
        }
        if (syncLocal) throw new Error('账号已创建，本机账单未能确认同步，原记录仍在本机。');
      });
      if (syncLocal) await finish;
    },
    [acceptLedger, beginRead, clearAccount, hydrateLedger, localExpenses, resetLedger],
  );

  const handleLogin = useCallback(
    async (username: string, password: string, syncLocal: boolean) => {
      const auth = await loginAccount(username, password);
      await completeAuthTransition(auth, syncLocal);
      setIsSettingsOpen(false);
      showSuccess('已登录');
    },
    [completeAuthTransition, showSuccess],
  );

  const handleRegister = useCallback(
    async (username: string, password: string, syncLocal: boolean) => {
      const auth = await registerAccount(username, password);
      await completeAuthTransition(auth, syncLocal);
    },
    [completeAuthTransition],
  );

  const handleCreatePairCode = useCallback(() => {
    return createPairCodeApi(authToken);
  }, [authToken]);

  const handleJoinPairCode = useCallback(
    async (code: string) => {
      const res = await joinPairCodeApi(code, authToken);
      setPartner(res.partner);
      setOwnerFilter('mine');
      await refreshCloudExpenses(authToken);
    },
    [authToken, refreshCloudExpenses],
  );

  const handleUnpairPartner = useCallback(async () => {
    await unpairPartnerApi(authToken);
    const uid = authUserRef.current?.id;
    resetLedger();
    setCloudExpenses(prev => prev.filter(item => item.isMine !== false));
    if (uid) void writeLedgerCache(uid, null);
    setPartner(null);
    setOwnerFilter('mine');
    setChatMessages([]);

    setActivePage((prev) => (prev === 'pet' || prev === 'chat' ? 'calendar' : prev));
    await refreshCloudExpenses(authToken);
  }, [authToken, refreshCloudExpenses, resetLedger]);

  const commitChatSendResponse = useCallback(
    (
      partnerId: string,
      epoch: number,
      res: Awaited<ReturnType<typeof sendChatMessageApi>>,
      operationId?: string,
    ) => {
      if (epoch !== sessionEpoch.current || partnerRef.current?.id !== partnerId) return;
      if (operationId) {
        outgoingPayloadsRef.current.delete(operationId);
        setOutgoingChatMessages(prev => prev.filter(m => m.operationId !== operationId));
      }
      flushStaggerQueue();
      setChatMessages(prev => mergeChatMessages(prev, res.reply ? [res.message, res.reply] : [res.message]));
      const recorded = res.expenses ?? (res.expense ? [res.expense] : []);
      if (recorded.length) {
        const ids = new Set(recorded.map(item => item.id));
        setCloudExpenses(prev => [...prev.filter(e => !ids.has(e.id) &&
          !(e.isMine !== false && e.date === recorded[0].date && isNoSpendExpense(e))), ...recorded]);
        void refreshCloudExpenses(undefined, true, recorded[0].date).catch(() => {});
      }
    },
    [flushStaggerQueue, refreshCloudExpenses],
  );

  const handleSendChatMessage = useCallback(
    async (payload: { text?: string; share?: ChatSharePayload | null; operationId?: string }) => {
      if (!isCloudMode || !partner?.id) return;
      const epoch = sessionEpoch.current;
      const res = await sendChatMessageApi({
        ...payload, partnerId: partner.id, audMode, timezoneOffset: new Date().getTimezoneOffset(), sentAt: Date.now(),
      }, authToken);
      commitChatSendResponse(partner.id, epoch, res);
    },
    [authToken, commitChatSendResponse, isCloudMode, partner?.id, audMode],
  );

  const runOutgoingChatSend = useCallback(
    async (operationId: string) => {
      const payload = outgoingPayloadsRef.current.get(operationId);
      if (!payload || inFlightOpsRef.current.has(operationId)) return;
      const epoch = sessionEpoch.current;
      inFlightOpsRef.current.add(operationId);
      const { attachment, quote, ...request } = payload;
      const earlier = uploadTail.current;
      let release: (() => void) | undefined;
      const completion = attachment || earlier
        ? new Promise<void>(resolve => { release = resolve; }) : null;
      if (completion) uploadTail.current = completion;
      try {
        const sent = attachment ? await uploadAttachment(attachment, payload.partnerId, authTokenRef.current, progress => {
          setOutgoingChatMessages(prev => prev.map(m => m.operationId === operationId
            ? { ...m, uploadProgress: progress } : m));
        }) : undefined;
        if (attachment && sent) {
          // A retry after a lost chat response reuses the original blob and operation ID.
          payload.attachment = { media: sent, letPetSee: attachment.letPetSee };
        }
        if (earlier) await earlier;
        if (epoch !== sessionEpoch.current || partnerRef.current?.id !== payload.partnerId) return;
        const media = sent && { id: sent.id, kind: sent.kind, letPetSee: attachment?.letPetSee };
        const res = await sendChatMessageApi({
          ...request, media, quoteId: quote?.id, quotePosition: quote?.position,
        }, authTokenRef.current);
        commitChatSendResponse(payload.partnerId, epoch, res, operationId);
      } catch (err) {
        if (epoch !== sessionEpoch.current || partnerRef.current?.id !== payload.partnerId) return;
        const message = err instanceof Error ? err.message : '发送失败，点击重新发送';
        setOutgoingChatMessages(prev =>
          prev.map(m =>
            m.operationId === operationId
              ? { ...m, deliveryStatus: 'failed', sendError: message }
              : m,
          ),
        );
      } finally {
        if (earlier) await earlier;
        release?.();
        if (uploadTail.current === completion) uploadTail.current = null;
        inFlightOpsRef.current.delete(operationId);
      }
    },
    [commitChatSendResponse],
  );

  const handleSendChatMessageOptimistic = useCallback(
    (payload: ChatDraft) => {
      if (!isCloudMode || !partner?.id || !authUser?.id) return;
      const sentAt = Date.now();
      const requestPayload = {
        text: payload.text,
        attachment: payload.attachment,
        quote: payload.quote,
        partnerId: partner.id,
        audMode,
        timezoneOffset: new Date().getTimezoneOffset(),
        sentAt,
        operationId: payload.operationId,
      };
      outgoingPayloadsRef.current.set(payload.operationId, requestPayload);
      const optimistic: ChatMessage = {
        id: 'tmp-' + payload.operationId,
        senderId: authUser.id,
        senderName: myName!,
        senderAvatar: authUser.avatar ?? null,
        isMine: true,
        text: payload.text,
        media: payload.attachment?.media,
        quote: payload.quote,
        localFile: payload.attachment?.file,
        createdAt: new Date(sentAt).toISOString(),
        deliveryStatus: 'sending',
        operationId: payload.operationId,
      };
      setOutgoingChatMessages(prev => [...prev, optimistic]);
      void runOutgoingChatSend(payload.operationId);
    },
    [audMode, authUser?.avatar, authUser?.id, myName, isCloudMode, partner?.id, runOutgoingChatSend],
  );

  const handleRetryChatMessage = useCallback(
    (operationId: string) => {
      const payload = outgoingPayloadsRef.current.get(operationId);
      if (!payload || inFlightOpsRef.current.has(operationId)) return;
      setOutgoingChatMessages(prev =>
        prev.map(m =>
          m.operationId === operationId
            ? { ...m, deliveryStatus: 'sending', sendError: undefined }
            : m,
        ),
      );
      void runOutgoingChatSend(operationId);
    },
    [runOutgoingChatSend],
  );

  const displayChatMessages = useMemo(
    () => (outgoingChatMessages.length === 0 ? chatMessages : mergeChatMessages(chatMessages, outgoingChatMessages)),
    [chatMessages, outgoingChatMessages],
  );

  const handleAdoptPet = useCallback(
    async (name: string, partnerDailyBudget: number) => {
      await commitPet(ctx => adoptPetApi(name, partnerDailyBudget, ctx));
    }, [commitPet],
  );

  const handleClaimYesterdayCoins = useCallback(
    async (yesterdayKey: string) => {
      const res = await commitPet(ctx => claimYesterdayCoinsApi(
        { yesterdayKey, todayKey, audToCnyRate: audRateInfo.rate }, ctx,
      ));
      return res.earnedCoins;
    }, [audRateInfo.rate, commitPet, todayKey],
  );

  const handleFeedPet = useCallback(
    (expectedCost: number) => commitPet(ctx =>
      feedPetApi({ mode: 'once', expectedCost, todayKey }, ctx)),
    [commitPet, todayKey],
  );

  const handlePetTask = useCallback(async (input: PetTaskInput) => {
    const result = await commitPet(ctx => petTasksApi({
      ...input, todayKey,
      ...(input.op === 'claim' && input.rewards.includes('yesterday') ? { audToCnyRate: audRateInfo.rate } : {}),
    }, ctx));
    return result.earnedCoins;
  }, [audRateInfo.rate, commitPet, todayKey]);

  // Calendar, chat and synced records all converge here. Never count a pending
  // optimistic row. The server looks up this one ID in the signed-in user's hash.
  const todayExpenseId = useMemo(() => cloudExpenses.find(item =>
    item.date === todayKey && item.isMine !== false && !item.pendingSync)?.id,
  [cloudExpenses, todayKey]);
  const recordSync = useRef({ key: '', attempts: 0, pending: false });
  const [syncingTask, setSyncingTask] = useState(false);
  useEffect(() => {
    if (!authUser || !partner || !petState || sessionPending || tasksPending || awaitingSnapshot || !todayExpenseId ||
        petState.dailyTasksByUser?.[authUser.id]?.[todayKey]?.record) return;
    const key = [authUser.id, partner.id, todayKey, todayExpenseId].join(':');
    if (recordSync.current.key !== key) recordSync.current = { key, attempts: 0, pending: false };
    const sync = recordSync.current;
    if (sync.pending || sync.attempts >= 2) return;
    // Retry once with the refreshed revision if another room action won the race.
    const timer = window.setTimeout(async () => {
      sync.pending = true;
      sync.attempts++;
      setSyncingTask(true);
      try {
        await handlePetTask({ op: 'record', expenseId: todayExpenseId });
      } catch {
        // Manual retry remains available in the task sheet.
      } finally {
        sync.pending = false;
        setSyncingTask(false);
      }
    }, sync.attempts ? 1200 : 0);
    return () => window.clearTimeout(timer);
  }, [authUser, partner, petState, sessionPending, tasksPending, awaitingSnapshot, todayExpenseId, todayKey, handlePetTask, syncingTask]);

  const handleSetPartnerBudget = useCallback(
    async (dailyBudget: number) => {
      await commitPet(ctx => setPartnerBudgetApi({ targetUserId: ctx.partnerId, dailyBudget }, ctx));
    }, [commitPet],
  );

  const handleUpdatePet = useCallback(
    async (payload: { name?: string; itemId?: string; equip?: boolean; expectedPrice?: number }) => {
      await commitPet(ctx => updatePetApi(payload, ctx));
    }, [commitPet],
  );

  const handleGoToDateFromPet = useCallback((dateKey: string) => {
    const targetDate = parseDateKey(dateKey);
    setListSearch(null);
    setActiveYm({
      year: targetDate.getFullYear(),
      monthIndex: targetDate.getMonth(),
    });
    setSelectedDateKey(dateKey);
    setOwnerFilter('mine');
    setActivePage('calendar');
  }, []);

  const handleLogout = useCallback(async () => {
    await logoutAccount(authToken);
    clearAccount();
  }, [authToken, clearAccount]);

  const handleChangeMonth = useCallback(
    (delta: number) => {
      setMonthDirection(delta);
      const nextYm = addMonthsToYm(activeYm.year, activeYm.monthIndex, delta);
      setActiveYm(nextYm);
      setSelectedDateKey(null);
    },
    [activeYm.monthIndex, activeYm.year],
  );

  const handleSelectDate = useCallback(
    (dateKey: string) => {
      if (dateKey > todayKey) return;
      setSelectedDateKey(dateKey);
    },
    [todayKey],
  );

  const handleAddRow = useCallback(
    (dateKey: string, title: string, amount: number, currency?: ExpenseCurrency) => {
      const resolvedCurrency: ExpenseCurrency =
        currency === 'AUD' || currency === 'CNY'
          ? currency
          : audMode
            ? 'AUD'
            : 'CNY';

      if (!isCloudMode) {
        const newItem: Expense = {
          id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: dateKey,
          title,
          amount,
          currency: resolvedCurrency,
        };
        setLocalExpenses((prev) => [
          ...prev.filter((item) => !(item.date === dateKey && isNoSpendExpense(item))),
          newItem,
        ]);
        setDeletedUndo(null);
        setSavedNotice({ title });
        return;
      }

      if (partner && ownerFilter !== 'mine') {
        return;
      }

      const existingNoSpends = cloudExpenses.filter(
        (item) => item.date === dateKey && item.isMine !== false && isNoSpendExpense(item),
      );
      setDeletedUndo(null);
      writes.enqueue(newExpense({ date: dateKey, title, amount, currency: resolvedCurrency },
        existingNoSpends.map(item => item.id)));
    },
    [audMode, cloudExpenses, isCloudMode, ownerFilter, partner, writes.enqueue],
  );

  const handleSetNoSpendDay = useCallback(
    (dateKey: string) => {
      if (isCloudMode && partner && ownerFilter !== 'mine') {
        return;
      }

      if (!isCloudMode) {
        const newItem: Expense = {
          id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: dateKey,
          title: NO_SPEND_TITLE,
          amount: 0,
          currency: 'CNY',
        };
        setLocalExpenses(prev => prev.some(item => item.date === dateKey) ? prev : [...prev, newItem]);
        return;
      }

      if (cloudExpenses.some(item => item.date === dateKey && item.isMine !== false)) return;

      writes.enqueue(newExpense({ date: dateKey, title: NO_SPEND_TITLE, amount: 0, currency: 'CNY' }, []));
    },
    [cloudExpenses, isCloudMode, ownerFilter, partner, writes.enqueue],
  );

  const handleClearNoSpendDay = useCallback(
    (dateKey: string) => {
      if (isCloudMode && partner && ownerFilter !== 'mine') {
        return;
      }

      if (!isCloudMode) {
        setLocalExpenses((prev) =>
          prev.filter((item) => !(item.date === dateKey && isNoSpendExpense(item))),
        );
        return;
      }

      const existingNoSpends = cloudExpenses.filter(
        (item) => item.date === dateKey && item.isMine !== false && isNoSpendExpense(item),
      );
      for (const item of existingNoSpends) {
        writes.enqueue({ kind: 'delete', id: item.id, date: dateKey, operationId: operationId() });
      }
    },
    [cloudExpenses, isCloudMode, ownerFilter, partner, writes.enqueue],
  );

  const handleUpdateRow = useCallback(
    (
      id: string,
      patch: { title?: string; amount?: number; currency?: ExpenseCurrency },
    ) => {
      if (!isCloudMode) {
        const targetTitle =
          patch.title ??
          localExpenses.find((item) => item.id === id)?.title ??
          '未命名';
        setLocalExpenses((prev) =>
          prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
        );
        setDeletedUndo(null);
        setSavedNotice({ title: targetTitle });
        return;
      }

      if (partner && ownerFilter !== 'mine') {
        return;
      }

      const target = cloudExpenses.find(item => item.id === id && item.isMine !== false);
      if (!target) return;
      setDeletedUndo(null);
      writes.enqueue({
        kind: 'update', operationId: operationId(), id, date: target.date,
        item: { date: target.date, title: patch.title ?? target.title, amount: patch.amount ?? target.amount,
          currency: patch.currency ?? target.currency ?? 'CNY' },
      });
    },
    [cloudExpenses, isCloudMode, localExpenses, ownerFilter, partner, writes.enqueue],
  );

  const handleDeleteRow = useCallback(
    (expense: Expense) => {
      if (expense.isMine === false) return;
      if (isCloudMode && partner && ownerFilter !== 'mine') return;

      if (!isCloudMode) {
        setLocalExpenses((prev) => prev.filter((item) => item.id !== expense.id));
        setSavedNotice(null);
        setDeletedUndo(expense);
        return;
      }

      writes.enqueue({ kind: 'delete', id: expense.id, date: expense.date, operationId: operationId() });
      setDeletedUndo(expense);
    },
    [isCloudMode, ownerFilter, partner, writes.enqueue],
  );

  const handleUndoDelete = useCallback(() => {
    if (!deletedUndo) return;
    const restored = deletedUndo;
    setDeletedUndo(null);

    if (!isCloudMode) {
      setLocalExpenses((prev) => [...prev, restored]);
      return;
    }

    handleAddRow(
      restored.date,
      restored.title || '未命名',
      restored.amount,
      restored.currency,
    );
  }, [deletedUndo, handleAddRow, isCloudMode]);

  useEffect(() => {
    if (!deletedUndo) return;
    const timer = window.setTimeout(() => {
      setDeletedUndo(null);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [deletedUndo]);

  useEffect(() => {
    if (!savedNotice) return;
    const timer = window.setTimeout(() => {
      setSavedNotice(null);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [savedNotice]);

  const inPetRoom = activePage === 'pet' && isCloudMode && !!authUser && !!partner;
  const isFullPage = inPetRoom || inChatPage;
  const petLedgerPending = sessionPending || tasksPending || awaitingSnapshot;
  const hasPetReward = useMemo(() => {
    if (isFullPage || !authUser || !partner || !petState) return false;
    return getPetRewards({
      pet: petState, myUserId: authUser.id, partnerId: partner.id, expenses: cloudExpenses,
      todayKey, audToCnyRate: audRateInfo.rate, ledgerPending: petLedgerPending,
    }).hasReward;
  }, [isFullPage, authUser, partner, petState, cloudExpenses, todayKey, audRateInfo.rate, petLedgerPending]);

  const restoreLedgerFromSubpage = useCallback(() => {
    const { page, scrollY } = ledgerReturn.current;
    setActivePage(page);
    requestAnimationFrame(() => window.scrollTo(0, scrollY));
  }, []);

  // If active subpage becomes unavailable (logout/unpair), return to calendar.
  useEffect(() => {
    if (verifying || awaitingSnapshot || (activePage !== 'chat' && activePage !== 'pet')) return;
    if (authUser && partner && (activePage !== 'pet' || isCloudMode)) return;
    setActivePage('calendar');
  }, [verifying, awaitingSnapshot, activePage, authUser, partner, isCloudMode]);

  const openSubpage = useCallback((page: 'chat' | 'pet') => {
    if (activePage === 'calendar' || activePage === 'list' || activePage === 'statistics') {
      ledgerReturn.current = { page: activePage, scrollY: window.scrollY };
    }
    window.scrollTo(0, 0);
    setActivePage(page);
  }, [activePage]);

  const closeSubpage = useCallback(() => {
    restoreLedgerFromSubpage();
  }, [restoreLedgerFromSubpage]);

  const openChatPage = useCallback(() => openSubpage('chat'), [openSubpage]);
  const closeChatPage = closeSubpage;
  const closePetPage = closeSubpage;

  return (
    <div
      className={`flex flex-col bg-canvas text-ink ${
        inChatPage
          ? 'fixed inset-0 overflow-hidden'
          : isFullPage
            ? 'h-dvh overflow-hidden'
            : isCloudMode && partner && activePage !== 'statistics'
              ? 'min-h-screen pb-24'
              : 'min-h-screen pb-[var(--safe-bottom)]'
      }`}
    >
      {!isFullPage && (
        <AppHeader
          activePage={activePage}
          verifying={verifying}
          ledgerPending={sessionPending}
          syncing={syncStatus === 'syncing'}
          accountName={myName}
          showPetEntry={Boolean(isCloudMode && partner)}
          hasPetReward={hasPetReward}
          avatarUrl={authUser?.avatar ?? null}
          onSelectPage={page => {
            if (page === 'pet') {
              if (activePage !== 'pet') openSubpage('pet');
              return;
            }
            if (page === 'chat') {
              if (activePage !== 'chat') openSubpage('chat');
              return;
            }
            if (page === 'statistics' || activePage === 'statistics') window.scrollTo(0, 0);
            if (page !== 'list') setListSearch(null);
            setActivePage(page);
          }}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />
      )}

      <main className={`flex-1 flex flex-col w-full ${isFullPage ? 'min-h-0' : ''}`}>
        {blocked && !isFullPage && (
          <button className="self-center py-2 text-sm text-accent" onClick={retryLedger}>
            账单同步失败，点击重试
          </button>
        )}
        {inPetRoom ? (
          <PetPage
            onBack={closePetPage}
            myUserId={authUser.id}
            partner={partner}
            pet={petState}
            isLoading={isLoadingPet}
            onRetry={petLoadFailed ? refreshPet : undefined}
            expenses={cloudExpenses}
            todayKey={todayKey}
            audToCnyRate={audRateInfo.rate}
            onAdopt={handleAdoptPet}
            onClaimYesterday={handleClaimYesterdayCoins}
            onFeed={handleFeedPet}
            onTask={handlePetTask}
            todayExpenseId={todayExpenseId}
            syncingTask={syncingTask}
            ledgerPending={petLedgerPending}
            onSetPartnerBudget={handleSetPartnerBudget}
            onUpdatePet={handleUpdatePet}
            onGoToDate={handleGoToDateFromPet}
          />
        ) : inChatPage ? (
          <ChatModal
            key={authUser.id + ':' + partner.id}
            isOpen
            onClose={closeChatPage}
            messages={displayChatMessages}
            onLoadOlder={hasOlderChat ? () => fetchChat(true) : undefined}
            token={authToken}
            petName={petState?.name}
            audMode={audMode}
            pendingPet={pendingPet}
            staggeringReply={staggeringPetReply}
            petFailed={!!pendingPet && failedPetId === pendingPet.id}
            petFailReason={pendingPet && failedPetId === pendingPet.id ? failedPetReason : undefined}
            lastReadAt={lastReadChatAt}
            onReadThrough={markChatRead}
            isLoading={isLoadingChat}
            myAvatar={authUser.avatar ?? null}
            partner={partner}
            onPreviewDaily={canPreviewDigest ? () => previewDailyApi(authToken) : undefined}
            onSendMessage={handleSendChatMessageOptimistic}
            onExitPetChat={handleExitPetChat}
            onRetryMessage={handleRetryChatMessage}
          />
        ) : activePage === 'statistics' ? (
          <StatisticsPage
            expenses={activeExpenses}
            pending={ledgerPending}
            today={todayKey}
            rate={audRateInfo.rate}
            owner={partner ? statsOwner : 'mine'}
            onOwnerChange={setStatsOwner}
            period={statsPeriod}
            onPeriodChange={setStatsPeriod}
            partner={partner}
          />
        ) : (
          <MonthCalendar
            ledgerPending={ledgerPending}
            year={activeYm.year}
            monthIndex={activeYm.monthIndex}
            direction={monthDirection}
            displayMode={activePage === 'list' ? 'list' : 'calendar'}
            search={search}
            onSearchChange={setListSearch}
            todayKey={todayKey}
            selectedDateKey={selectedDateKey}
            expenses={filteredExpenses}
            audToCnyRate={audRateInfo.rate}
            partnerName={partnerName}
            ownerFilter={ownerFilter}
            partnerStreak={partnerStreak}
            onChangeOwnerFilter={setOwnerFilter}
            onOpenStreak={() => setIsStreakOpen(true)}
            onChangeMonth={handleChangeMonth}
            onSelectDate={handleSelectDate}
            onOpenDay={(date, highlightId) => setListDay({ date, highlightId })}
            detailPanel={
              detailDate ? (
                <DayDetailPanel
                  sheet={activePage === 'list' ? {
                    highlightId: listDay?.highlightId,
                    onClose: () => setListDay(null),
                  } : undefined}
                  ledgerPending={activePage === 'list'
                    ? sessionPending || !!(ledgerPage && needsMonth(ledgerPage, detailDate.slice(0, 7)))
                    : ledgerPending}
                  sync={writes.sync}
                  dateKey={detailDate}
                  todayKey={todayKey}
                  expenses={filteredExpenses}
                  audMode={audMode}
                  audToCnyRate={audRateInfo.rate}
                  ownerFilter={ownerFilter}
                  myUserId={authUser?.id}
                  myName={myName}
                  partnerId={partner?.id}
                  partnerName={partnerName}
                  partnerAvatar={partner?.avatar ?? null}
                  onAddRow={handleAddRow}
                  onUpdateRow={handleUpdateRow}
                  onDeleteRow={handleDeleteRow}
                  onSetNoSpendDay={handleSetNoSpendDay}
                  onClearNoSpendDay={handleClearNoSpendDay}
                  onShareToChat={partner ? handleSendChatMessage : undefined}
                  onOpenChat={partner ? openChatPage : undefined}
                />
              ) : undefined
            }
          />
        )}
      </main>

      <StreakModal
        isOpen={isStreakOpen}
        streak={partnerStreak}
        myName={myName}
        myAvatar={authUser?.avatar ?? null}
        partnerName={partnerName}
        partnerAvatar={partner?.avatar ?? null}
        onClose={() => setIsStreakOpen(false)}
      />

      <SettingsDrawer
        isOpen={isSettingsOpen}
        chatNotifications={chatNotifications}
        onClose={() => setIsSettingsOpen(false)}
        user={authUser}
        partner={partner}
        localExpenseCount={localExpenses.length}
        audMode={audMode}
        audRateInfo={audRateInfo}
        onUpdateAvatar={handleUpdateAvatar}
        onUpdateProfile={handleProfileUpdate}
        onChangePassword={async change => {
          const epoch = sessionEpoch.current;
          await changePasswordApi(change, authToken);
          if (epoch !== sessionEpoch.current) return;
          setAuthToken(null);
          chatNotifications.rebind();
        }}
        onToggleAudMode={handleToggleAudMode}
        onLogin={handleLogin}
        onRegister={handleRegister}
        onCreatePairCode={handleCreatePairCode}
        onJoinPairCode={handleJoinPairCode}
        onUnpairPartner={handleUnpairPartner}
        onLogout={handleLogout}
      />

      {/* Floating Two-Person Chat Launcher (Apple Liquid Glass Gray) */}
      {!isFullPage && activePage !== 'statistics' && isCloudMode && partner && (
        <button
          type="button"
          onClick={openChatPage}
          aria-label={
            unreadChatCount > 0
              ? `打开双人聊天，有 ${unreadChatCount} 条未读消息`
              : '打开双人聊天'
          }
          className="fixed right-5 sm:right-8 bottom-[var(--safe-bottom)] z-30 w-14 h-14 rounded-full bg-raised/90 backdrop-blur-2xl backdrop-saturate-180 border border-ink/10 text-ink shadow-lg flex items-center justify-center active:scale-95 transition-transform"
        >
          <MessageCircle className="w-[26px] h-[26px]" />
          {unreadChatCount > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-action text-on-action font-num text-[11px] font-bold flex items-center justify-center ring-2 ring-raised">
              {unreadChatCount > 99 ? '99+' : unreadChatCount}
            </span>
          )}
        </button>
      )}

      {deletedUndo && (
        <BottomToast message={`${writes.deleting(deletedUndo.id) ? '正在删除' : '已删除'}「${deletedUndo.title || '未命名'}」`} onUndo={handleUndoDelete} />
      )}
      {!deletedUndo && savedNotice && (
        <BottomToast message={`已保存「${savedNotice.title || '未命名'}」`} truncate />
      )}
      {cloudNotice}
      {(writes.problem?.message || writes.volatile) && (
        <ToastSlot>
          <div role="alert" className="flex max-w-full items-center gap-3 rounded-2xl bg-raised border border-line px-4 py-2 text-xs text-ink shadow-xl">
            <span>{writes.volatile ? '本机存储不可用，同步前请勿关闭页面' : writes.problem?.message}</span>
            {writes.problem?.canDiscard && <button type="button" onClick={writes.discard}
              className="pointer-events-auto min-h-10 shrink-0 text-secondary">放弃修改</button>}
            {writes.problem && <button type="button" onClick={writes.retry}
              className="pointer-events-auto min-h-10 shrink-0 font-semibold text-accent">重试</button>}
          </div>
        </ToastSlot>
      )}
      {syncStatus === 'retrying' ? (
        <ToastSlot>
          <div role="alert" className="flex items-center gap-3 rounded-2xl bg-raised border border-line px-4 py-1 text-xs text-ink shadow-xl">
            <span>暂时无法同步账本</span>
            <button type="button" className="pointer-events-auto min-h-10 shrink-0 font-semibold text-accent" onClick={() => {
              setSyncStatus('syncing');
              setBootAttempt(n => n + 1);
            }}>立即重试</button>
            {verifying && (
              <button type="button" className="pointer-events-auto min-h-10 shrink-0 text-secondary" onClick={clearAccount}>
                暂用本地
              </button>
            )}
          </div>
        </ToastSlot>
      ) : !verifying && !writes.problem && !writes.volatile && <OfflineIndicator />}
    </div>
  );
}
