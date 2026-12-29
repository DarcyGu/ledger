import { publicProfile, type ProfileChange, type PublicProfile } from '../src/types/profile.ts';
import crypto from 'node:crypto';
import type { ChatQuote, ChatSharePayload } from '../src/types/expense.ts';
import { makeChatQuote } from '../src/utils/chatQuote.ts';
import { CHAT_BATCH_SIZE, CHAT_PAGE_SIZE, type ChatCursor, type ChatQuery } from '../src/types/chatHistory.ts';
import { Pool } from 'pg';
import {
  DEFAULT_COIN_LEDGER_PAGE_SIZE,
  sanitizeSharedPetState,
  type PetCatalogItem,
  type PetCoinLedgerEntry,
  type SharedPetState,
} from '../edge-functions/_lib/petConfig.ts';
import { getRuntimeConfig, markLocalPetItemUsed } from '../edge-functions/_lib/runtimeConfigStore.ts';
import {
  applyAdoptPet,
  applyClaimYesterdayCoins,
  applyFeedPet,
  applyPetTasks,
  type FeedParams,
  applySetPartnerBudget,
  applyUpdatePet,
  assertPetCoinChange,
} from '../edge-functions/_lib/petLogic.ts';

export type DbBackendMode = 'cloudbase-pg-api' | 'cloudbase-postgresql' | 'memory';

export interface StoredUser {
  nickname?: string;
  id: string;
  username: string;
  normalizedUsername: string;
  passwordHash: string;
  avatar?: string;
  partnerId?: string;
  createdAt: string;
}

export interface SessionRecord {
  userId: string;
  username: string;
  expiresAt: Date;
}

interface PasswordUpdate {
  id: string;
  tokenHash: string;
  newTokenHash: string;
  expiresAt: Date;
  previousHash: string;
  nextHash: string;
}

export type PartnerInfo = PublicProfile;

export type ExpenseCurrency = 'CNY' | 'AUD';

export interface ExpenseRecord {
  id: string;
  date: string;
  title: string;
  amount: number;
  currency?: ExpenseCurrency;
  userId?: string;
  ownerName?: string;
  isMine?: boolean;
}

export interface LedgerDatabase {
  readonly mode: DbBackendMode;
  init(): Promise<void>;
  createUser(params: {
    id: string;
    username: string;
    normalizedUsername: string;
    passwordHash: string;
  }): Promise<boolean>;
  findUserByNormalizedUsername(normalizedUsername: string): Promise<StoredUser | null>;
  findUserById(userId: string): Promise<StoredUser | null>;
  updateUserProfile?(userId: string, change: ProfileChange): Promise<StoredUser | null>;
  changePassword(update: PasswordUpdate): Promise<boolean>;
  updateUserAvatar(userId: string, avatar: string | null): Promise<StoredUser | null>;
  createSession(params: {
    tokenHash: string;
    userId: string;
    username: string;
    ttlSeconds: number;
  }): Promise<void>;
  findValidSession(tokenHash: string): Promise<SessionRecord | null>;
  extendSession(tokenHash: string, expiresAt: Date): Promise<void>;
  deleteSession(tokenHash: string): Promise<void>;
  listExpensesByUser(userId: string): Promise<ExpenseRecord[]>;
  listExpensesWithPartner(user: {
    id: string;
    username: string;
  }): Promise<{ expenses: ExpenseRecord[]; partner: PartnerInfo | null }>;
  syncExpenses(
    userId: string,
    items: Array<{
      id?: string;
      date: string;
      title: string;
      amount: number;
      currency?: ExpenseCurrency;
    }>,
  ): Promise<number>;
  getPartnerInfo(userId: string): Promise<PartnerInfo | null>;
  createPairCode(user: {
    id: string;
    username: string;
  }): Promise<{ code: string; expiresInSeconds: number }>;
  joinPairCode(
    userId: string,
    code: string,
  ): Promise<{ ok: true; partner: PartnerInfo } | { ok: false; status: number; error: string }>;
  unpairUser(userId: string): Promise<void>;
  createExpense(params: {
    id: string;
    userId: string;
    date: string;
    title: string;
    amount: number;
    currency?: ExpenseCurrency;
  }): Promise<ExpenseRecord>;
  updateExpense(params: {
    id: string;
    userId: string;
    date?: string;
    title?: string;
    amount?: number;
    currency?: ExpenseCurrency;
  }): Promise<ExpenseRecord | null>;
  deleteExpense(id: string, userId: string): Promise<ExpenseRecord | null>;
  listChatMessages(user: {
    id: string;
    username: string;
  }, query?: ChatQuery): Promise<{
    page?: ChatCursor;
    messages: Array<{
      id: string;
      senderId: string;
      senderName: string;
      senderAvatar?: string | null;
      quote?: ChatQuote;
      isMine: boolean;
      text?: string;
      share?: unknown;
      createdAt: string;
    }>;
    partner: PartnerInfo | null;
    lastReadAt?: number;
  }>;
  createChatMessage(params: {
    id: string;
    senderId: string;
    partnerId: string;
    quoteId?: string;
    text?: string;
    share?: ChatSharePayload | null;
  }): Promise<{
    id: string;
    senderId: string;
    senderName: string;
    senderAvatar?: string | null;
    quote?: ChatQuote;
    isMine: boolean;
    text?: string;
    share?: unknown;
    createdAt: string;
  }>;
  markChatRead(userId: string, partnerId: string, readAt?: number): Promise<number>;
  getPetState(user: {
    id: string;
    username: string;
  }): Promise<{ pet: SharedPetState | null; partner: PartnerInfo | null }>;
  adoptPet(
    user: { id: string; username: string },
    rawName: unknown,
    rawPartnerDailyBudget: unknown,
  ): Promise<
    { ok: true; pet: SharedPetState; partner: PartnerInfo } | { ok: false; status: number; error: string }
  >;
  claimYesterdayPetCoins(
    user: { id: string; username: string },
    params: { yesterdayKey: string; todayKey?: string; audToCnyRate?: number },
  ): Promise<
    | {
        ok: true;
        pet: SharedPetState;
        partner: PartnerInfo;
        earnedCoins: number;
        budgetCny: number;
        spentCny: number;
        yesterdayKey: string;
      }
    | { ok: false; status: number; error: string }
  >;
  petTasks(
    user: { id: string; username: string },
    input: Record<string, unknown>,
  ): Promise<
    { ok: true; pet: SharedPetState; partner: PartnerInfo; earnedCoins: number }
    | { ok: false; status: number; error: string }
  >;
  feedPet(
    user: { id: string; username: string },
    params?: FeedParams,
  ): Promise<
    | {
        ok: true;
        pet: SharedPetState;
        partner: PartnerInfo;
        feedCount: number;
        spentCoins: number;
        gainedExp: number;
        leveledUp: boolean;
      }
    | { ok: false; status: number; error: string }
  >;
  setPartnerPetBudget(
    user: { id: string; username: string },
    params: { targetUserId: unknown; dailyBudget: unknown },
  ): Promise<
    { ok: true; pet: SharedPetState; partner: PartnerInfo } | { ok: false; status: number; error: string }
  >;
  updatePet(
    user: { id: string; username: string },
    params: { name?: unknown; itemId?: unknown; equip?: unknown; expectedPrice?: unknown },
    catalog?: readonly PetCatalogItem[],
  ): Promise<
    { ok: true; pet: SharedPetState; partner: PartnerInfo } | { ok: false; status: number; error: string }
  >;
  listPetCoinLedger(
    user: { id: string; username: string },
    options?: { limit?: number; offset?: number },
  ): Promise<{
    entries: PetCoinLedgerEntry[];
    total: number;
    hasMore: boolean;
    partner: PartnerInfo | null;
  }>;
}

const ENV_ID_PATTERN = /^[a-zA-Z0-9_-]{3,64}$/;

function extractEnvFromApiKey(apiKey: string): string | null {
  const parts = apiKey.split('.');
  if (parts.length !== 3 || !parts[1]) {
    return null;
  }
  try {
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;
    const candidate =
      typeof payload.env === 'string'
        ? payload.env
        : typeof payload.envId === 'string'
          ? payload.envId
          : typeof payload.tcb_env === 'string'
            ? payload.tcb_env
            : '';
    const trimmed = candidate.trim();
    return ENV_ID_PATTERN.test(trimmed) ? trimmed : null;
  } catch {
    return null;
  }
}

const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIR_TTL_SECONDS = 60 * 15;

export class MemoryLedgerDatabase implements LedgerDatabase {
  public readonly mode: DbBackendMode = 'memory';
  private readonly users = new Map<string, StoredUser>();
  private readonly usersById = new Map<string, StoredUser>();
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly expenses = new Map<string, ExpenseRecord[]>();
  private readonly pairCodes = new Map<
    string,
    { userId: string; username: string; expiresAt: number }
  >();
  private readonly chatRooms = new Map<
    string,
    Array<{
      id: string;
      senderId: string;
      quote?: ChatQuote;
      text?: string;
      share?: ChatSharePayload | null;
      createdAt: string;
    }>
  >();
  private readonly chatReadMap = new Map<string, number>();
  private readonly petRooms = new Map<string, SharedPetState>();
  private readonly petCoinLedgers = new Map<string, PetCoinLedgerEntry[]>();

  async init(): Promise<void> {
    // No initialization needed for in-memory preview fallback
  }

  async createUser(params: {
    id: string;
    username: string;
    normalizedUsername: string;
    passwordHash: string;
  }): Promise<boolean> {
    if (this.users.has(params.normalizedUsername)) {
      return false;
    }
    const user: StoredUser = {
      ...params,
      createdAt: new Date().toISOString(),
    };
    this.users.set(params.normalizedUsername, user);
    this.usersById.set(params.id, user);
    this.expenses.set(params.id, []);
    return true;
  }

  async findUserByNormalizedUsername(
    normalizedUsername: string,
  ): Promise<StoredUser | null> {
    return this.users.get(normalizedUsername) ?? null;
  }

  async findUserById(userId: string): Promise<StoredUser | null> {
    return this.usersById.get(userId) ?? null;
  }

  async changePassword({ id, tokenHash, previousHash, nextHash, newTokenHash, expiresAt }: PasswordUpdate) {
    const user = this.usersById.get(id);
    const current = this.sessions.get(tokenHash);
    if (!user || user.passwordHash !== previousHash || current?.userId !== id ||
        current.expiresAt.getTime() <= Date.now()) return false;
    user.passwordHash = nextHash;
    for (const [key, session] of this.sessions) {
      if (session.userId === id) this.sessions.delete(key);
    }
    this.sessions.set(newTokenHash, { ...current, expiresAt });
    return true;
  }

  async updateUserProfile(id: string, change: ProfileChange) {
    const user = this.usersById.get(id);
    if (!user) return null;
    if ('username' in change) {
      const normalized = change.username.toLowerCase();
      if (this.users.has(normalized) && this.users.get(normalized)?.id !== id) return null;
      this.users.delete(user.normalizedUsername);
      user.nickname ??= user.username;
      user.username = change.username;
      user.normalizedUsername = normalized;
      this.users.set(normalized, user);
    } else {
      user.nickname = change.nickname;
    }
    for (const session of this.sessions.values()) {
      if (session.userId === id) session.username = user.nickname;
    }
    return user;
  }

  async updateUserAvatar(
    userId: string,
    avatar: string | null,
  ): Promise<StoredUser | null> {
    const user = this.usersById.get(userId);
    if (!user) return null;
    if (avatar) {
      user.avatar = avatar;
    } else {
      delete user.avatar;
    }
    return user;
  }

  async createSession(params: {
    tokenHash: string;
    userId: string;
    username: string;
    ttlSeconds: number;
  }): Promise<void> {
    this.sessions.set(params.tokenHash, {
      userId: params.userId,
      username: params.username,
      expiresAt: new Date(Date.now() + params.ttlSeconds * 1000),
    });
  }

  async findValidSession(tokenHash: string): Promise<SessionRecord | null> {
    const rec = this.sessions.get(tokenHash);
    if (!rec) return null;
    if (rec.expiresAt.getTime() <= Date.now()) {
      this.sessions.delete(tokenHash);
      return null;
    }
    return rec;
  }

  async extendSession(tokenHash: string, expiresAt: Date): Promise<void> {
    const session = this.sessions.get(tokenHash);
    if (session && session.expiresAt.getTime() > Date.now()) session.expiresAt = expiresAt;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    this.sessions.delete(tokenHash);
  }

  async getPartnerInfo(userId: string): Promise<PartnerInfo | null> {
    const user = this.usersById.get(userId);
    if (!user?.partnerId) return null;
    const partner = this.usersById.get(user.partnerId);
    if (!partner) return null;
    return publicProfile(partner);
  }

  async createPairCode(user: {
    id: string;
    username: string;
  }): Promise<{ code: string; expiresInSeconds: number }> {
    for (let attempt = 0; attempt < 5; attempt++) {
      let code = '';
      const bytes = crypto.randomBytes(6);
      for (let i = 0; i < 6; i++) {
        code += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
      }
      const existing = this.pairCodes.get(code);
      if (!existing || existing.expiresAt <= Date.now()) {
        this.pairCodes.set(code, {
          userId: user.id,
          username: user.username,
          expiresAt: Date.now() + PAIR_TTL_SECONDS * 1000,
        });
        return { code, expiresInSeconds: PAIR_TTL_SECONDS };
      }
    }
    throw new Error('生成配对码失败，请稍后重试');
  }

  async joinPairCode(
    userId: string,
    rawCode: string,
  ): Promise<
    { ok: true; partner: PartnerInfo } | { ok: false; status: number; error: string }
  > {
    const code = rawCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      return { ok: false, status: 400, error: '请输入 6 位有效配对码' };
    }
    const entry = this.pairCodes.get(code);
    if (!entry || entry.expiresAt <= Date.now()) {
      this.pairCodes.delete(code);
      return { ok: false, status: 404, error: '配对码不存在或已过期' };
    }
    if (entry.userId === userId) {
      return { ok: false, status: 400, error: '不能与自己配对' };
    }

    const currentUser = this.usersById.get(userId);
    const creator = this.usersById.get(entry.userId);
    if (!currentUser || !creator) {
      return { ok: false, status: 404, error: '发起配对的账号不存在' };
    }
    if (currentUser.partnerId && currentUser.partnerId !== creator.id) {
      return { ok: false, status: 409, error: '你已绑定其他共享账号，请先解除绑定' };
    }
    if (creator.partnerId && creator.partnerId !== currentUser.id) {
      return { ok: false, status: 409, error: '对方已绑定其他共享账号' };
    }

    currentUser.partnerId = creator.id;
    creator.partnerId = currentUser.id;
    this.pairCodes.delete(code);
    return {
      ok: true,
      partner: publicProfile(creator),
    };
  }

  async unpairUser(userId: string): Promise<void> {
    const user = this.usersById.get(userId);
    if (!user) return;
    const oldPartnerId = user.partnerId;
    delete user.partnerId;
    if (oldPartnerId) {
      const partner = this.usersById.get(oldPartnerId);
      if (partner && partner.partnerId === userId) {
        delete partner.partnerId;
      }
    }
  }

  async listExpensesByUser(userId: string): Promise<ExpenseRecord[]> {
    return [...(this.expenses.get(userId) ?? [])];
  }

  async listExpensesWithPartner(user: {
    id: string;
    username: string;
  }): Promise<{ expenses: ExpenseRecord[]; partner: PartnerInfo | null }> {
    const partner = await this.getPartnerInfo(user.id);
    const mine = (this.expenses.get(user.id) ?? []).map((item) => ({
      ...item,
      userId: user.id,
      ownerName: user.username,
      isMine: true,
    }));
    const theirs = partner
      ? (this.expenses.get(partner.id) ?? []).map((item) => ({
          ...item,
          userId: partner.id,
          ownerName: partner.nickname || partner.username,
          isMine: false,
        }))
      : [];
    const merged = [...mine, ...theirs].sort((a, b) => a.date.localeCompare(b.date));
    return { expenses: merged, partner };
  }

  async syncExpenses(
    userId: string,
    items: Array<{
      id?: string;
      date: string;
      title: string;
      amount: number;
      currency?: ExpenseCurrency;
    }>,
  ): Promise<number> {
    const list = this.expenses.get(userId) ?? [];
    const byId = new Map(list.map((item) => [item.id, item]));
    let count = 0;
    for (let i = 0; i < items.length; i++) {
      const raw = items[i];
      const id =
        raw.id && raw.id.length <= 64 && /^[a-zA-Z0-9_-]+$/.test(raw.id)
          ? raw.id
          : `sync-${Date.now()}-${i}-${crypto.randomBytes(3).toString('hex')}`;
      byId.set(id, {
        id,
        date: raw.date,
        title: raw.title,
        amount: Math.round(raw.amount * 100) / 100,
        currency: raw.currency === 'AUD' ? 'AUD' : 'CNY',
      });
      count++;
    }
    this.expenses.set(userId, Array.from(byId.values()));
    return count;
  }

  async createExpense(params: {
    id: string;
    userId: string;
    date: string;
    title: string;
    amount: number;
    currency?: ExpenseCurrency;
  }): Promise<ExpenseRecord> {
    const list = this.expenses.get(params.userId) ?? [];
    const user = this.usersById.get(params.userId);
    const currency: ExpenseCurrency = params.currency === 'AUD' ? 'AUD' : 'CNY';
    const created: ExpenseRecord = {
      id: params.id,
      date: params.date,
      title: params.title,
      amount: params.amount,
      currency,
      userId: params.userId,
      ownerName: user?.nickname || user?.username,
      isMine: true,
    };
    list.push({
      id: params.id,
      date: params.date,
      title: params.title,
      amount: params.amount,
      currency,
    });
    this.expenses.set(params.userId, list);
    return created;
  }

  async updateExpense(params: {
    id: string;
    userId: string;
    date?: string;
    title?: string;
    amount?: number;
    currency?: ExpenseCurrency;
  }): Promise<ExpenseRecord | null> {
    const list = this.expenses.get(params.userId) ?? [];
    const index = list.findIndex((item) => item.id === params.id);
    if (index === -1) return null;
    const current = list[index];
    const updatedBase: ExpenseRecord = {
      ...current,
      date: params.date ?? current.date,
      title: params.title ?? current.title,
      amount: params.amount ?? current.amount,
      currency:
        params.currency !== undefined
          ? params.currency
          : current.currency ?? 'CNY',
    };
    list[index] = updatedBase;
    const user = this.usersById.get(params.userId);
    return {
      ...updatedBase,
      userId: params.userId,
      ownerName: user?.nickname || user?.username,
      isMine: true,
    };
  }

  async deleteExpense(id: string, userId: string): Promise<ExpenseRecord | null> {
    const list = this.expenses.get(userId) ?? [];
    const index = list.findIndex((item) => item.id === id);
    if (index === -1) return null;
    const [deleted] = list.splice(index, 1);
    const user = this.usersById.get(userId);
    return {
      ...deleted,
      userId,
      ownerName: user?.nickname || user?.username,
      isMine: true,
    };
  }

  async listChatMessages(user: { id: string; username: string }, query?: ChatQuery) {
    const partner = await this.getPartnerInfo(user.id);
    if (!partner) {
      return { messages: [], partner: null, lastReadAt: 0 };
    }
    const [a, b] = [user.id, partner.id].sort();
    const roomKey = `${a}:${b}`;
    const meRecord = this.usersById.get(user.id);
    const stored = this.chatRooms.get(roomKey) ?? [];
    const lastReadAt = this.chatReadMap.get(`${user.id}:${partner.id}`) ?? 0;
    let end = Math.min(stored.length, query?.before ?? stored.length);
    let start = Math.max(0, end - (query ? CHAT_PAGE_SIZE : 100));
    const seen = Math.max(lastReadAt, query?.readAt ?? 0);
    if (query?.after != null) {
      start = Math.min(query.after, stored.length);
      end = Math.min(stored.length, start + CHAT_BATCH_SIZE);
    } else if (query?.readAt != null) {
      while (start > 0 && end - start < CHAT_BATCH_SIZE && Date.parse(stored[start - 1].createdAt) > seen) start--;
    }
    return {
      partner: query ? { id: partner.id, username: partner.username } : partner,
      lastReadAt,
      page: query && {
        before: start || null, after: end,
        moreAfter: query.after != null && end < stored.length,
        moreUnread: query.readAt != null && start > 0 && Date.parse(stored[start - 1].createdAt) > seen,
      },
      messages: stored.slice(start, end).map((msg) => {
        const isMine = msg.senderId === user.id;
        return {
          id: msg.id,
          senderId: msg.senderId,
          senderName: isMine ? user.username : partner.nickname || partner.username,
          senderAvatar: query ? null : isMine ? (meRecord?.avatar ?? null) : (partner.avatar ?? null),
          isMine,
          text: msg.text,
          quote: msg.quote,
          share: msg.share ?? null,
          createdAt: msg.createdAt,
        };
      }),
    };
  }

  async createChatMessage(params: {
    id: string;
    senderId: string;
    partnerId: string;
    quoteId?: string;
    text?: string;
    share?: ChatSharePayload | null;
  }) {
    const [a, b] = [params.senderId, params.partnerId].sort();
    const roomKey = `${a}:${b}`;
    const list = this.chatRooms.get(roomKey) ?? [];
    const source = params.quoteId && list.find(m => m.id === params.quoteId);
    if (params.quoteId && !source) throw new Error('找不到引用的消息');
    const quote = source ? makeChatQuote({
      ...source, senderName: this.usersById.get(source.senderId)?.nickname ?? this.usersById.get(source.senderId)?.username ?? '',
      isMine: source.senderId === params.senderId,
    }) : undefined;
    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const entry = {
      id: params.id,
      senderId: params.senderId,
      quote,
      text: params.text,
      share: params.share ?? null,
      createdAt,
    };
    list.push(entry);
    this.chatRooms.set(roomKey, list);
    const readKey = `${params.senderId}:${params.partnerId}`;
    this.chatReadMap.set(readKey, Math.max(this.chatReadMap.get(readKey) ?? 0, nowMs));
    const sender = this.usersById.get(params.senderId);
    return {
      id: entry.id,
      senderId: entry.senderId,
      senderName: sender?.nickname ?? sender?.username ?? '',
      senderAvatar: sender?.avatar ?? null,
      isMine: true,
      text: entry.text,
      quote,
      share: entry.share,
      createdAt,
    };
  }

  async markChatRead(userId: string, partnerId: string, readAt?: number): Promise<number> {
    const readKey = `${userId}:${partnerId}`;
    const existing = this.chatReadMap.get(readKey) ?? 0;
    const [a, b] = [userId, partnerId].sort();
    const stored = this.chatRooms.get(`${a}:${b}`) ?? [];
    const latestMsg = stored[stored.length - 1];
    const latestMsgTs = latestMsg ? Date.parse(latestMsg.createdAt) : 0;
    const safeLatestMsgTs = Number.isFinite(latestMsgTs) ? latestMsgTs : 0;
    const serverNow = Date.now();
    const maxAllowed = Math.max(serverNow, safeLatestMsgTs) + 5000;
    const safeRequested =
      typeof readAt === 'number' && Number.isFinite(readAt) && readAt > 0
        ? Math.min(Math.floor(readAt), maxAllowed)
        : 0;
    const nextReadAt = Math.max(existing, safeRequested || Math.max(serverNow, safeLatestMsgTs));
    this.chatReadMap.set(readKey, nextReadAt);
    return nextReadAt;
  }

  private petPairKey(userIdA: string, userIdB: string): string {
    const [a, b] = [userIdA, userIdB].sort();
    return `${a}:${b}`;
  }

  private savePet(key: string, pet: SharedPetState, entry?: PetCoinLedgerEntry | PetCoinLedgerEntry[]): void {
    assertPetCoinChange(this.petRooms.get(key)?.coins ?? 0, pet.coins, entry);
    if (entry) {
      const ledger = this.petCoinLedgers.get(key) ?? [];
      for (const row of Array.isArray(entry) ? entry : [entry]) ledger.unshift(row);
      this.petCoinLedgers.set(key, ledger);
    }
    this.petRooms.set(key, pet);
  }

  async listPetCoinLedger(
    user: { id: string; username: string },
    options: { limit?: number; offset?: number } = {},
  ): Promise<{
    entries: PetCoinLedgerEntry[];
    total: number;
    hasMore: boolean;
    partner: PartnerInfo | null;
  }> {
    const partner = await this.getPartnerInfo(user.id);
    if (!partner) return { entries: [], total: 0, hasMore: false, partner: null };
    const rawLimit =
      typeof options.limit === 'number' && Number.isFinite(options.limit)
        ? options.limit
        : DEFAULT_COIN_LEDGER_PAGE_SIZE;
    const rawOffset =
      typeof options.offset === 'number' && Number.isFinite(options.offset)
        ? options.offset
        : 0;
    const { limits } = await getRuntimeConfig();
    const safeLimit = Math.max(1, Math.min(limits.maxCoinLedgerPageSize, Math.floor(rawLimit)));
    const safeOffset = Math.max(0, Math.floor(rawOffset));
    const list = this.petCoinLedgers.get(this.petPairKey(user.id, partner.id)) ?? [];
    const entries = list.slice(safeOffset, safeOffset + safeLimit);
    return {
      entries,
      total: list.length,
      hasMore: safeOffset + entries.length < list.length,
      partner,
    };
  }

  async getPetState(user: {
    id: string;
    username: string;
  }): Promise<{ pet: SharedPetState | null; partner: PartnerInfo | null }> {
    const partner = await this.getPartnerInfo(user.id);
    if (!partner) return { pet: null, partner: null };
    const stored = this.petRooms.get(this.petPairKey(user.id, partner.id));
    return {
      pet: stored ? sanitizeSharedPetState(stored, user.id, partner.id) : null,
      partner,
    };
  }

  async adoptPet(
    user: { id: string; username: string },
    rawName: unknown,
    rawPartnerDailyBudget: unknown,
  ): Promise<
    { ok: true; pet: SharedPetState; partner: PartnerInfo } | { ok: false; status: number; error: string }
  > {
    const partner = await this.getPartnerInfo(user.id);
    if (!partner) {
      return { ok: false, status: 400, error: '请先绑定双人共享账号' };
    }
    const key = this.petPairKey(user.id, partner.id);
    const rules = (await getRuntimeConfig()).pet;
    const existing = this.petRooms.get(key) ?? null;
    const result = applyAdoptPet(existing, user, partner, rawName, rawPartnerDailyBudget, rules);
    if (!result.ok) return result;
    this.savePet(key, result.pet);
    return { ok: true, pet: result.pet, partner };
  }

  async claimYesterdayPetCoins(
    user: { id: string; username: string },
    params: { yesterdayKey: string; todayKey?: string; audToCnyRate?: number },
  ): Promise<
    | {
        ok: true;
        pet: SharedPetState;
        partner: PartnerInfo;
        earnedCoins: number;
        budgetCny: number;
        spentCny: number;
        yesterdayKey: string;
      }
    | { ok: false; status: number; error: string }
  > {
    const partner = await this.getPartnerInfo(user.id);
    if (!partner) {
      return { ok: false, status: 400, error: '请先绑定双人共享账号' };
    }
    const key = this.petPairKey(user.id, partner.id);
    const myExpenses = await this.listExpensesByUser(user.id);
    const existing = this.petRooms.get(key) ?? null;
    const result = applyClaimYesterdayCoins(existing, user, myExpenses, params);
    if (!result.ok) return result;
    this.savePet(key, result.pet, result.coinEntry);
    return {
      ok: true,
      pet: result.pet,
      partner,
      earnedCoins: result.earnedCoins,
      budgetCny: result.budgetCny,
      spentCny: result.spentCny,
      yesterdayKey: result.yesterdayKey,
    };
  }

  async petTasks(user: { id: string; username: string }, input: Record<string, unknown>) {
    const partner = await this.getPartnerInfo(user.id);
    if (!partner) return { ok: false as const, status: 400, error: '请先绑定双人共享账号' };
    const key = this.petPairKey(user.id, partner.id);
    const records = await this.listExpensesByUser(user.id);
    const result = applyPetTasks(this.petRooms.get(key) ?? null, user,
      input.op === 'record' ? records.filter(e => e.id === input.expenseId) : records, input);
    if (!result.ok) return result;
    this.savePet(key, result.pet, result.coinEntries);
    return { ok: true as const, pet: result.pet, partner, earnedCoins: result.earnedCoins };
  }

  async feedPet(
    user: { id: string; username: string },
    params?: FeedParams,
  ): Promise<
    | {
        ok: true;
        pet: SharedPetState;
        partner: PartnerInfo;
        feedCount: number;
        spentCoins: number;
        gainedExp: number;
        leveledUp: boolean;
      }
    | { ok: false; status: number; error: string }
  > {
    const partner = await this.getPartnerInfo(user.id);
    if (!partner) {
      return { ok: false, status: 400, error: '请先绑定双人共享账号' };
    }
    const key = this.petPairKey(user.id, partner.id);
    const rules = (await getRuntimeConfig()).pet;
    const existing = this.petRooms.get(key) ?? null;
    const result = applyFeedPet(existing, user, params, rules);
    if (!result.ok) return result;
    this.savePet(key, result.pet, result.coinEntry);
    return {
      ok: true,
      pet: result.pet,
      partner,
      feedCount: result.feedCount,
      spentCoins: result.spentCoins,
      gainedExp: result.gainedExp,
      leveledUp: result.leveledUp,
    };
  }

  async setPartnerPetBudget(
    user: { id: string; username: string },
    params: { targetUserId: unknown; dailyBudget: unknown },
  ): Promise<
    { ok: true; pet: SharedPetState; partner: PartnerInfo } | { ok: false; status: number; error: string }
  > {
    const partner = await this.getPartnerInfo(user.id);
    if (!partner) {
      return { ok: false, status: 400, error: '请先绑定双人共享账号' };
    }
    const key = this.petPairKey(user.id, partner.id);
    const rules = (await getRuntimeConfig()).pet;
    const existing = this.petRooms.get(key) ?? null;
    const result = applySetPartnerBudget(existing, user, partner, params, rules);
    if (!result.ok) return result;
    this.savePet(key, result.pet);
    return { ok: true, pet: result.pet, partner };
  }

  async updatePet(
    user: { id: string; username: string },
    params: { name?: unknown; itemId?: unknown; equip?: unknown; expectedPrice?: unknown },
    catalog?: readonly PetCatalogItem[],
  ): Promise<
    { ok: true; pet: SharedPetState; partner: PartnerInfo } | { ok: false; status: number; error: string }
  > {
    const partner = await this.getPartnerInfo(user.id);
    if (!partner) {
      return { ok: false, status: 400, error: '请先绑定双人共享账号' };
    }
    const key = this.petPairKey(user.id, partner.id);
    const rules = (await getRuntimeConfig()).pet;
    const existing = this.petRooms.get(key) ?? null;
    const result = applyUpdatePet(existing, user, params, catalog ?? rules.catalog, rules);
    if (result.ok) result.pet.unlockedItems.forEach(markLocalPetItemUsed);
    if (!result.ok) return result;
    this.savePet(key, result.pet, result.coinEntry);
    return { ok: true, pet: result.pet, partner };
  }
}

class CloudBasePgRestDatabase implements LedgerDatabase {
  public readonly mode: DbBackendMode = 'cloudbase-pg-api';
  private readonly restBaseUrl: string;
  private readonly apiKey: string;

  constructor(restBaseUrl: string, apiKey: string) {
    this.restBaseUrl = restBaseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
  }

  private async request<T>(
    tableWithQuery: string,
    options: {
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      body?: unknown;
      prefer?: string;
    },
  ): Promise<{ status: number; data: T; rawText: string }> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: 'application/json',
    };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (options.prefer) {
      headers.Prefer = options.prefer;
    }

    const response = await fetch(`${this.restBaseUrl}/${tableWithQuery}`, {
      method: options.method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(8000),
    });

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    return {
      status: response.status,
      data: parsed as T,
      rawText,
    };
  }

  private assertOk(status: number, rawText: string, action: string): void {
    if (status >= 200 && status < 300) {
      return;
    }
    throw new Error(`CloudBase PG API ${action} failed (${status}): ${rawText}`);
  }

  async init(): Promise<void> {
    for (const table of ['users?select=id&limit=1', 'sessions?select=token_hash&limit=1', 'expenses?select=id&limit=1']) {
      const res = await this.request<unknown>(table, { method: 'GET' });
      if (res.status === 404 || res.rawText.includes('RESOURCE_NOT_FOUND')) {
        console.warn(
          '[CloudBasePG-API] 数据表尚未创建，请在 CloudBase 控制台 PostgreSQL SQL 编辑器中执行 cloudbase/schema.sql',
        );
        return;
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error(
          `[CloudBasePG-API] API Key 鉴权失败 (${res.status})，请检查 CLOUDBASE_APIKEY 与 TCB_ENV`,
        );
      }
      if (res.status < 200 || res.status >= 300) {
        console.warn(
          `[CloudBasePG-API] 启动检查返回状态 ${res.status}: ${res.rawText}`,
        );
        return;
      }
    }
  }

  async createUser(params: {
    id: string;
    username: string;
    normalizedUsername: string;
    passwordHash: string;
  }): Promise<boolean> {
    const res = await this.request<unknown>('users', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        id: params.id,
        username: params.username,
        normalized_username: params.normalizedUsername,
        password_hash: params.passwordHash,
      },
    });

    if (
      res.status === 409 ||
      res.rawText.includes('23505') ||
      res.rawText.toLowerCase().includes('duplicate')
    ) {
      return false;
    }

    this.assertOk(res.status, res.rawText, 'createUser');
    return true;
  }

  async findUserByNormalizedUsername(
    normalizedUsername: string,
  ): Promise<StoredUser | null> {
    const query =
      `users?select=id,username,normalized_username,password_hash,created_at` +
      `&normalized_username=eq.${encodeURIComponent(normalizedUsername)}&limit=1`;
    const res = await this.request<
      Array<{
        id: string;
        username: string;
        normalized_username: string;
        password_hash: string;
        created_at: string;
      }>
    >(query, { method: 'GET' });

    this.assertOk(res.status, res.rawText, 'findUserByNormalizedUsername');
    const row = Array.isArray(res.data) ? res.data[0] : undefined;
    if (!row) return null;

    return {
      id: row.id,
      username: row.username,
      normalizedUsername: row.normalized_username,
      passwordHash: row.password_hash,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  async findUserById(userId: string): Promise<StoredUser | null> {
    const query =
      `users?select=id,username,normalized_username,password_hash,created_at` +
      `&id=eq.${encodeURIComponent(userId)}&limit=1`;
    const res = await this.request<
      Array<{
        id: string;
        username: string;
        normalized_username: string;
        password_hash: string;
        created_at: string;
      }>
    >(query, { method: 'GET' });
    this.assertOk(res.status, res.rawText, 'findUserById');
    const row = Array.isArray(res.data) ? res.data[0] : undefined;
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      normalizedUsername: row.normalized_username,
      passwordHash: row.password_hash,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  async changePassword({ id, tokenHash, previousHash, nextHash, newTokenHash, expiresAt }: PasswordUpdate) {
    const response = await this.request<boolean>('rpc/change_ledger_password', {
      method: 'POST',
      body: {
        account_id: id, current_token_hash: tokenHash, previous_hash: previousHash, next_hash: nextHash,
        new_token_hash: newTokenHash, new_expiry: expiresAt.toISOString(),
      },
    });
    this.assertOk(response.status, response.rawText, 'changePassword');
    return response.data === true;
  }

  async updateUserAvatar(
    userId: string,
    avatar: string | null,
  ): Promise<StoredUser | null> {
    const user = await this.findUserById(userId);
    if (!user) return null;
    return {
      ...user,
      avatar: avatar ?? undefined,
    };
  }

  async getPartnerInfo(): Promise<PartnerInfo | null> {
    return null;
  }

  async createPairCode(): Promise<{ code: string; expiresInSeconds: number }> {
    throw new Error('当前数据库模式暂不支持配对，请配置 Upstash Redis');
  }

  async joinPairCode(): Promise<
    { ok: true; partner: PartnerInfo } | { ok: false; status: number; error: string }
  > {
    return {
      ok: false,
      status: 501,
      error: '当前数据库模式暂不支持配对，请配置 Upstash Redis',
    };
  }

  async unpairUser(): Promise<void> {}

  async listExpensesWithPartner(user: {
    id: string;
    username: string;
  }): Promise<{ expenses: ExpenseRecord[]; partner: PartnerInfo | null }> {
    const list = await this.listExpensesByUser(user.id);
    return {
      expenses: list.map((item) => ({
        ...item,
        userId: user.id,
        ownerName: user.username,
        isMine: true,
      })),
      partner: null,
    };
  }

  async syncExpenses(
    userId: string,
    items: Array<{ id?: string; date: string; title: string; amount: number }>,
  ): Promise<number> {
    let count = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const id =
        item.id && item.id.length <= 64 && /^[a-zA-Z0-9_-]+$/.test(item.id)
          ? item.id
          : generateExpenseId();
      await this.createExpense({
        id,
        userId,
        date: item.date,
        title: item.title,
        amount: item.amount,
      });
      count++;
    }
    return count;
  }

  async createSession(params: {
    tokenHash: string;
    userId: string;
    username: string;
    ttlSeconds: number;
  }): Promise<void> {
    const expiresAt = new Date(Date.now() + params.ttlSeconds * 1000).toISOString();
    const res = await this.request<unknown>('sessions', {
      method: 'POST',
      prefer: 'return=representation,resolution=merge-duplicates',
      body: {
        token_hash: params.tokenHash,
        user_id: params.userId,
        username: params.username,
        expires_at: expiresAt,
      },
    });
    this.assertOk(res.status, res.rawText, 'createSession');
  }

  async findValidSession(tokenHash: string): Promise<SessionRecord | null> {
    const nowIso = new Date().toISOString();
    const query =
      `sessions?select=user_id,username,expires_at` +
      `&token_hash=eq.${encodeURIComponent(tokenHash)}` +
      `&expires_at=gt.${encodeURIComponent(nowIso)}&limit=1`;
    const res = await this.request<
      Array<{
        user_id: string;
        username: string;
        expires_at: string;
      }>
    >(query, { method: 'GET' });

    this.assertOk(res.status, res.rawText, 'findValidSession');
    const row = Array.isArray(res.data) ? res.data[0] : undefined;
    if (!row) return null;

    return {
      userId: row.user_id,
      username: row.username,
      expiresAt: new Date(row.expires_at),
    };
  }

  async extendSession(tokenHash: string, expiresAt: Date): Promise<void> {
    const query = `sessions?token_hash=eq.${encodeURIComponent(tokenHash)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}`;
    const res = await this.request<unknown>(query, { method: 'PATCH', body: { expires_at: expiresAt.toISOString() } });
    this.assertOk(res.status, res.rawText, 'extendSession');
  }

  async deleteSession(tokenHash: string): Promise<void> {
    const query = `sessions?token_hash=eq.${encodeURIComponent(tokenHash)}`;
    const res = await this.request<unknown>(query, { method: 'DELETE' });
    this.assertOk(res.status, res.rawText, 'deleteSession');
  }

  async listExpensesByUser(userId: string): Promise<ExpenseRecord[]> {
    const query =
      `expenses?select=id,expense_date,title,amount` +
      `&user_id=eq.${encodeURIComponent(userId)}` +
      `&order=expense_date.asc,created_at.asc,id.asc&limit=5000`;
    const res = await this.request<
      Array<{
        id: string;
        expense_date: string;
        title: string;
        amount: number | string;
      }>
    >(query, { method: 'GET' });

    this.assertOk(res.status, res.rawText, 'listExpensesByUser');
    if (!Array.isArray(res.data)) return [];

    return res.data.map((row) => ({
      id: row.id,
      date: row.expense_date,
      title: row.title,
      amount: Number(row.amount),
    }));
  }

  async createExpense(params: {
    id: string;
    userId: string;
    date: string;
    title: string;
    amount: number;
  }): Promise<ExpenseRecord> {
    const res = await this.request<
      Array<{
        id: string;
        expense_date: string;
        title: string;
        amount: number | string;
      }>
    >('expenses', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        id: params.id,
        user_id: params.userId,
        expense_date: params.date,
        title: params.title,
        amount: params.amount,
      },
    });

    this.assertOk(res.status, res.rawText, 'createExpense');
    const row = Array.isArray(res.data) ? res.data[0] : undefined;
    if (!row) {
      return {
        id: params.id,
        date: params.date,
        title: params.title,
        amount: params.amount,
      };
    }
    return {
      id: row.id,
      date: row.expense_date,
      title: row.title,
      amount: Number(row.amount),
    };
  }

  async updateExpense(params: {
    id: string;
    userId: string;
    date?: string;
    title?: string;
    amount?: number;
  }): Promise<ExpenseRecord | null> {
    const patchBody: Record<string, unknown> = {};
    if (params.date !== undefined) patchBody.expense_date = params.date;
    if (params.title !== undefined) patchBody.title = params.title;
    if (params.amount !== undefined) patchBody.amount = params.amount;

    const filter =
      `expenses?id=eq.${encodeURIComponent(params.id)}` +
      `&user_id=eq.${encodeURIComponent(params.userId)}`;

    if (Object.keys(patchBody).length === 0) {
      const readRes = await this.request<
        Array<{
          id: string;
          expense_date: string;
          title: string;
          amount: number | string;
        }>
      >(`${filter}&select=id,expense_date,title,amount&limit=1`, { method: 'GET' });
      this.assertOk(readRes.status, readRes.rawText, 'updateExpense(read)');
      const row = Array.isArray(readRes.data) ? readRes.data[0] : undefined;
      if (!row) return null;
      return {
        id: row.id,
        date: row.expense_date,
        title: row.title,
        amount: Number(row.amount),
      };
    }

    const res = await this.request<
      Array<{
        id: string;
        expense_date: string;
        title: string;
        amount: number | string;
      }>
    >(filter, {
      method: 'PATCH',
      prefer: 'return=representation',
      body: patchBody,
    });

    this.assertOk(res.status, res.rawText, 'updateExpense');
    const row = Array.isArray(res.data) ? res.data[0] : undefined;
    if (!row) return null;
    return {
      id: row.id,
      date: row.expense_date,
      title: row.title,
      amount: Number(row.amount),
    };
  }

  async deleteExpense(id: string, userId: string): Promise<ExpenseRecord | null> {
    const query =
      `expenses?id=eq.${encodeURIComponent(id)}` +
      `&user_id=eq.${encodeURIComponent(userId)}`;
    const res = await this.request<
      Array<{
        id: string;
        expense_date: string;
        title: string;
        amount: number | string;
      }>
    >(query, {
      method: 'DELETE',
      prefer: 'return=representation',
    });

    this.assertOk(res.status, res.rawText, 'deleteExpense');
    const row = Array.isArray(res.data) ? res.data[0] : undefined;
    if (!row) return null;
    return {
      id: row.id,
      date: row.expense_date,
      title: row.title,
      amount: Number(row.amount),
    };
  }

  async listChatMessages() {
    return { messages: [], partner: null };
  }

  async createChatMessage(): Promise<never> {
    throw new Error('当前数据库模式暂不支持双人聊天，请配置 Upstash Redis');
  }

  async markChatRead(): Promise<number> {
    return 0;
  }

  async getPetState() {
    return { pet: null, partner: null };
  }

  async listPetCoinLedger() {
    return { entries: [], total: 0, hasMore: false, partner: null };
  }

  async adoptPet() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }

  async claimYesterdayPetCoins() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }

  async petTasks() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }

  async feedPet() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }

  async setPartnerPetBudget() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }

  async updatePet() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }
}

class CloudBasePostgresDatabase implements LedgerDatabase {
  public readonly mode: DbBackendMode = 'cloudbase-postgresql';
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
    this.pool.on('error', (err) => {
      console.error('[CloudBasePG] Pool error:', err.message);
    });
  }

  async init(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        normalized_username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
      ON sessions (expires_at);
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS expenses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expense_date TEXT NOT NULL,
        title TEXT NOT NULL,
        amount NUMERIC(12, 2) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS idx_expenses_user_date
      ON expenses (user_id, expense_date, created_at);
    `);
  }

  async createUser(params: {
    id: string;
    username: string;
    normalizedUsername: string;
    passwordHash: string;
  }): Promise<boolean> {
    const result = await this.pool.query(
      `
      INSERT INTO users (id, username, normalized_username, password_hash)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (normalized_username) DO NOTHING
      RETURNING id
      `,
      [params.id, params.username, params.normalizedUsername, params.passwordHash],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async findUserByNormalizedUsername(
    normalizedUsername: string,
  ): Promise<StoredUser | null> {
    const result = await this.pool.query<{
      id: string;
      username: string;
      normalized_username: string;
      password_hash: string;
      created_at: Date;
    }>(
      `
      SELECT id, username, normalized_username, password_hash, created_at
      FROM users
      WHERE normalized_username = $1
      LIMIT 1
      `,
      [normalizedUsername],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      normalizedUsername: row.normalized_username,
      passwordHash: row.password_hash,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  async findUserById(userId: string): Promise<StoredUser | null> {
    const result = await this.pool.query<{
      id: string;
      username: string;
      normalized_username: string;
      password_hash: string;
      created_at: Date;
    }>(
      `SELECT id, username, normalized_username, password_hash, created_at FROM users WHERE id = $1 LIMIT 1`,
      [userId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      normalizedUsername: row.normalized_username,
      passwordHash: row.password_hash,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  async changePassword({ id, tokenHash, previousHash, nextHash, newTokenHash, expiresAt }: PasswordUpdate) {
    const { rows } = await this.pool.query<{ saved: boolean }>(`
      WITH changed AS (
        UPDATE users SET password_hash = $4 WHERE id = $1 AND password_hash = $3
          AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = $2 AND user_id = $1 AND expires_at > NOW() FOR UPDATE)
        RETURNING id
      ), rotated AS (
        UPDATE sessions SET token_hash = $5, expires_at = $6
        WHERE user_id IN (SELECT id FROM changed) AND token_hash = $2
        RETURNING user_id
      ), revoked AS (
        DELETE FROM sessions WHERE user_id IN (SELECT id FROM changed) AND token_hash <> $2
      )
      SELECT EXISTS (SELECT 1 FROM rotated) AS saved
    `, [id, tokenHash, previousHash, nextHash, newTokenHash, expiresAt]);
    return rows[0].saved;
  }

  async updateUserAvatar(
    userId: string,
    avatar: string | null,
  ): Promise<StoredUser | null> {
    const user = await this.findUserById(userId);
    if (!user) return null;
    return {
      ...user,
      avatar: avatar ?? undefined,
    };
  }

  async getPartnerInfo(): Promise<PartnerInfo | null> {
    return null;
  }

  async createPairCode(): Promise<{ code: string; expiresInSeconds: number }> {
    throw new Error('当前数据库模式暂不支持配对，请配置 Upstash Redis');
  }

  async joinPairCode(): Promise<
    { ok: true; partner: PartnerInfo } | { ok: false; status: number; error: string }
  > {
    return {
      ok: false,
      status: 501,
      error: '当前数据库模式暂不支持配对，请配置 Upstash Redis',
    };
  }

  async unpairUser(): Promise<void> {}

  async listExpensesWithPartner(user: {
    id: string;
    username: string;
  }): Promise<{ expenses: ExpenseRecord[]; partner: PartnerInfo | null }> {
    const list = await this.listExpensesByUser(user.id);
    return {
      expenses: list.map((item) => ({
        ...item,
        userId: user.id,
        ownerName: user.username,
        isMine: true,
      })),
      partner: null,
    };
  }

  async syncExpenses(
    userId: string,
    items: Array<{ id?: string; date: string; title: string; amount: number }>,
  ): Promise<number> {
    let count = 0;
    for (const item of items) {
      const id =
        item.id && item.id.length <= 64 && /^[a-zA-Z0-9_-]+$/.test(item.id)
          ? item.id
          : generateExpenseId();
      await this.pool.query(
        `
        INSERT INTO expenses (id, user_id, expense_date, title, amount)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (id) DO UPDATE SET expense_date = EXCLUDED.expense_date, title = EXCLUDED.title, amount = EXCLUDED.amount
        WHERE expenses.user_id = $2
        `,
        [id, userId, item.date, item.title, item.amount],
      );
      count++;
    }
    return count;
  }

  async createSession(params: {
    tokenHash: string;
    userId: string;
    username: string;
    ttlSeconds: number;
  }): Promise<void> {
    const expiresAt = new Date(Date.now() + params.ttlSeconds * 1000);
    await this.pool.query(
      `
      INSERT INTO sessions (token_hash, user_id, username, expires_at)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (token_hash) DO UPDATE
      SET user_id = EXCLUDED.user_id,
          username = EXCLUDED.username,
          expires_at = EXCLUDED.expires_at
      `,
      [params.tokenHash, params.userId, params.username, expiresAt],
    );
  }

  async findValidSession(tokenHash: string): Promise<SessionRecord | null> {
    const result = await this.pool.query<{
      user_id: string;
      username: string;
      expires_at: Date;
    }>(
      `
      SELECT user_id, username, expires_at
      FROM sessions
      WHERE token_hash = $1 AND expires_at > NOW()
      LIMIT 1
      `,
      [tokenHash],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      userId: row.user_id,
      username: row.username,
      expiresAt: new Date(row.expires_at),
    };
  }

  async extendSession(tokenHash: string, expiresAt: Date): Promise<void> {
    await this.pool.query('UPDATE sessions SET expires_at = $2 WHERE token_hash = $1 AND expires_at > NOW()', [tokenHash, expiresAt]);
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash]);
  }

  async listExpensesByUser(userId: string): Promise<ExpenseRecord[]> {
    const result = await this.pool.query<{
      id: string;
      expense_date: string;
      title: string;
      amount: string;
    }>(
      `
      SELECT id, expense_date, title, amount
      FROM expenses
      WHERE user_id = $1
      ORDER BY expense_date ASC, created_at ASC, id ASC
      `,
      [userId],
    );

    return result.rows.map((row) => ({
      id: row.id,
      date: row.expense_date,
      title: row.title,
      amount: Number(row.amount),
    }));
  }

  async createExpense(params: {
    id: string;
    userId: string;
    date: string;
    title: string;
    amount: number;
  }): Promise<ExpenseRecord> {
    const result = await this.pool.query<{
      id: string;
      expense_date: string;
      title: string;
      amount: string;
    }>(
      `
      INSERT INTO expenses (id, user_id, expense_date, title, amount)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id, expense_date, title, amount
      `,
      [params.id, params.userId, params.date, params.title, params.amount],
    );
    const row = result.rows[0];
    return {
      id: row.id,
      date: row.expense_date,
      title: row.title,
      amount: Number(row.amount),
    };
  }

  async updateExpense(params: {
    id: string;
    userId: string;
    date?: string;
    title?: string;
    amount?: number;
  }): Promise<ExpenseRecord | null> {
    const result = await this.pool.query<{
      id: string;
      expense_date: string;
      title: string;
      amount: string;
    }>(
      `
      UPDATE expenses
      SET expense_date = COALESCE($3, expense_date),
          title = COALESCE($4, title),
          amount = COALESCE($5, amount)
      WHERE id = $1 AND user_id = $2
      RETURNING id, expense_date, title, amount
      `,
      [
        params.id,
        params.userId,
        params.date ?? null,
        params.title ?? null,
        params.amount ?? null,
      ],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      date: row.expense_date,
      title: row.title,
      amount: Number(row.amount),
    };
  }

  async deleteExpense(id: string, userId: string): Promise<ExpenseRecord | null> {
    const result = await this.pool.query<{
      id: string;
      expense_date: string;
      title: string;
      amount: string;
    }>(
      `
      DELETE FROM expenses
      WHERE id = $1 AND user_id = $2
      RETURNING id, expense_date, title, amount
      `,
      [id, userId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      date: row.expense_date,
      title: row.title,
      amount: Number(row.amount),
    };
  }

  async listChatMessages() {
    return { messages: [], partner: null };
  }

  async createChatMessage(): Promise<never> {
    throw new Error('当前数据库模式暂不支持双人聊天，请配置 Upstash Redis');
  }

  async markChatRead(): Promise<number> {
    return 0;
  }

  async getPetState() {
    return { pet: null, partner: null };
  }

  async listPetCoinLedger() {
    return { entries: [], total: 0, hasMore: false, partner: null };
  }

  async adoptPet() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }

  async claimYesterdayPetCoins() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }

  async petTasks() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }

  async feedPet() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }

  async setPartnerPetBudget() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }

  async updatePet() {
    return { ok: false as const, status: 501, error: '当前数据库模式暂不支持双人宠物，请配置 Upstash Redis' };
  }
}

export function generateExpenseId(): string {
  return `exp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

export function createLedgerDatabase(): LedgerDatabase {
  const apiKey = (process.env.CLOUDBASE_APIKEY ?? process.env.TCB_APIKEY ?? '').trim();
  const explicitBaseUrl = process.env.CLOUDBASE_HTTP_API_BASE_URL?.trim();
  const rawEnvId = (
    process.env.TCB_ENV ??
    process.env.CLOUDBASE_ENV_ID ??
    ''
  ).trim();

  if (apiKey) {
    if (explicitBaseUrl) {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(explicitBaseUrl);
      } catch {
        throw new Error('CLOUDBASE_HTTP_API_BASE_URL 格式无效');
      }
      if (parsedUrl.protocol !== 'https:') {
        throw new Error('CLOUDBASE_HTTP_API_BASE_URL 必须使用 HTTPS');
      }
      const base = explicitBaseUrl.replace(/\/+$/, '');
      const restBaseUrl = base.endsWith('/v1/rdb/rest') ? base : `${base}/v1/rdb/rest`;
      return new CloudBasePgRestDatabase(restBaseUrl, apiKey);
    }

    const envId = rawEnvId || extractEnvFromApiKey(apiKey) || '';
    if (envId) {
      if (!ENV_ID_PATTERN.test(envId)) {
        throw new Error('TCB_ENV / CLOUDBASE_ENV_ID 格式无效');
      }
      const isIntl = process.env.TCB_IS_INTL === 'true';
      const domain = isIntl ? 'api.intl.tcloudbasegateway.com' : 'api.tcloudbasegateway.com';
      return new CloudBasePgRestDatabase(
        `https://${envId}.${domain}/v1/rdb/rest`,
        apiKey,
      );
    }

    console.warn(
      '[CloudBasePG-API] 已检测到 CLOUDBASE_APIKEY，但未能解析环境 ID，请设置 TCB_ENV（或 CLOUDBASE_ENV_ID），当前暂回退内存模式。',
    );
  }

  const connectionString = process.env.DATABASE_URL?.trim();
  const pgHost = process.env.PGHOST?.trim();

  if (connectionString) {
    const useSsl =
      process.env.PGSSL === 'true' ||
      connectionString.includes('sslmode=require') ||
      connectionString.includes('tencent');
    const pool = new Pool({
      connectionString,
      connectionTimeoutMillis: 5000,
      max: 10,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    });
    return new CloudBasePostgresDatabase(pool);
  }

  if (pgHost && process.env.PGUSER?.trim() && process.env.PGDATABASE?.trim()) {
    const useSsl = process.env.PGSSL !== 'false';
    const pool = new Pool({
      host: pgHost,
      port: Number(process.env.PGPORT) || 5432,
      database: process.env.PGDATABASE.trim(),
      user: process.env.PGUSER.trim(),
      password: process.env.PGPASSWORD ?? '',
      connectionTimeoutMillis: 5000,
      max: 10,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    });
    return new CloudBasePostgresDatabase(pool);
  }

  return new MemoryLedgerDatabase();
}
