import { MediaActions, MediaBubble, useChatMedia } from './ChatMedia';
import { MentionAvatar, MessagePress, QuotedMessage, QuoteSnippet } from './ChatQuote';
import { makeChatQuote } from '../utils/chatQuote';
import { MediaComposer } from './MediaComposer';
import { CHAT_PAGE_SIZE } from '../types/chatHistory';
import type { ChatDraft, OutgoingMedia } from '../types/chatMedia';
import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEdgeSwipeBack } from '../hooks/useEdgeSwipeBack';
import { ChevronDown, ChevronLeft, ChevronUp, Loader2, ReceiptText, RotateCw, X } from 'lucide-react';
import { addressPet, isExplicitBookingCommand, isLedgerReceipt, parsePetBooking, petCurrencyTotals, PET_REPLY_MS } from '../../edge-functions/_lib/petChatIntent';
import type { DailyPreview } from '../api/client';
import type { ChatMessage, ChatQuote, PartnerInfo } from '../types/expense';
import { IosUserIcon } from './IosIcons';
import { LedgerShareCard, PetBatchCard } from './LedgerShareCard';

interface ChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  isLoading: boolean;
  myAvatar: string | null;
  partner: PartnerInfo;
  petName?: string;
  audMode?: boolean;
  pendingPet?: ChatMessage | null;
  staggeringReply?: boolean;
  petFailed?: boolean;
  petFailReason?: string;
  token?: string | null;
  lastReadAt?: number;
  onLoadOlder?: () => Promise<void>;
  onReadThrough?: (timestamp: number) => void;
  onPreviewDaily?: () => Promise<DailyPreview | null>;
  onSendMessage: (payload: ChatDraft) => void | Promise<void>;
  onRetryMessage?: (operationId: string) => void | Promise<void>;
}

export function computeUnreadChatState(
  messages: ChatMessage[],
  lastReadAt?: number | null,
  includeFirstVisit = false,
) {
  if (lastReadAt == null || lastReadAt < 0 || (!includeFirstVisit && lastReadAt === 0) || !Number.isFinite(lastReadAt)) {
    return { unreadMessages: [] as ChatMessage[], firstUnreadId: undefined, unreadCount: 0 };
  }
  const unreadMessages = messages.filter((m) => {
    if (m.isMine) return false;
    const ts = Date.parse(m.createdAt);
    return Number.isFinite(ts) && ts > lastReadAt;
  });
  return {
    unreadMessages,
    firstUnreadId: unreadMessages[0]?.id,
    unreadCount: unreadMessages.length,
  };
}

export function initialChatStart(messages: ChatMessage[], lastReadAt = 0) {
  const recent = Math.max(0, messages.length - CHAT_PAGE_SIZE);
  const first = messages.findIndex(m => !m.isMine && Date.parse(m.createdAt) > lastReadAt);
  return first < 0 ? recent : Math.min(recent, first);
}

export interface EntryUnreadSnapshot {
  locked: boolean;
  unreadIds: string[];
  firstUnreadId?: string;
  unreadCount: number;
}

const EMPTY_ENTRY_UNREAD: EntryUnreadSnapshot = {
  locked: false,
  unreadIds: [],
  firstUnreadId: undefined,
  unreadCount: 0,
};

export function resolveEntryUnreadSnapshot(
  messages: ChatMessage[],
  lastReadAt?: number | null,
): EntryUnreadSnapshot {
  // A confirmed first visit has a zero cursor. All received messages then
  // count, just as they do on the launcher, even before the first receipt.
  const { unreadMessages, firstUnreadId, unreadCount } = computeUnreadChatState(messages, lastReadAt, true);
  return {
    locked: true,
    unreadIds: unreadMessages.map((m) => m.id),
    firstUnreadId,
    unreadCount,
  };
}

export function resolveVisibleUnreadState(
  messages: ChatMessage[],
  snapshot: EntryUnreadSnapshot,
) {
  if (!snapshot.locked || snapshot.unreadIds.length === 0) {
    return { unreadMessages: [] as ChatMessage[], firstUnreadId: undefined, unreadCount: 0 };
  }
  const idSet = new Set(snapshot.unreadIds);
  const unreadMessages = messages.filter((m) => idSet.has(m.id));
  return {
    unreadMessages,
    firstUnreadId: unreadMessages[0]?.id,
    unreadCount: unreadMessages.length,
  };
}

// A restored iOS visual viewport can still describe the previous keyboard.
// Only an active composer or its short dismissal animation owns that inset.
export function resolveChatViewport({
  layoutHeight, visibleHeight, offsetTop, scale, focused, dismissing,
}: {
  layoutHeight: number; visibleHeight: number; offsetTop: number; scale: number;
  focused: boolean; dismissing: boolean;
}) {
  const zoomed = scale > 1.01;
  const gap = layoutHeight - visibleHeight;
  const trackingCollapse = !focused && dismissing && gap > 4;
  const keyboardOpen = (focused || trackingCollapse) && !zoomed && gap > 120;
  const constrained = zoomed || trackingCollapse || (focused && gap > 4);
  return {
    constrained, keyboardOpen, trackingCollapse,
    // Keyboard panning can start a frame earlier than the height change.
    top: focused || constrained ? Math.max(0, Math.round(offsetTop)) : 0,
    height: Math.round(constrained ? visibleHeight : layoutHeight),
  };
}

export function shouldForceScrollForKeyboard(
  prevKeyboardOpen: boolean,
  nextKeyboardOpen: boolean,
): boolean {
  return !prevKeyboardOpen && nextKeyboardOpen;
}

export function isTapToDismissKeyboard(params: {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  hasSelection: boolean;
  isInteractiveTarget: boolean;
}): boolean {
  if (params.isInteractiveTarget || params.hasSelection) return false;
  return Math.hypot(params.endX - params.startX, params.endY - params.startY) <= 10;
}

export function shouldDismissKeyboardOnDrag(params: {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  hasSelection: boolean;
}): boolean {
  if (params.hasSelection) return false;
  return Math.hypot(params.currentX - params.startX, params.currentY - params.startY) > 8;
}

export function shouldLockVerticalKeyboardDismiss(
  dx: number,
  dy: number,
  hasSelection: boolean,
): boolean {
  if (hasSelection) return false;
  return Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx);
}

export function computeAnchoredScrollTop(
  scrollHeight: number,
  clientHeight: number,
  distanceFromBottom: number,
): number {
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  return Math.min(maxScroll, Math.max(0, maxScroll - Math.max(0, distanceFromBottom)));
}

export function computeManualDragScrollTop(
  currentScrollTop: number,
  deltaY: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  return Math.min(maxScroll, Math.max(0, currentScrollTop - deltaY));
}

export function shouldAutoLoadOlderHistory(params: {
  top: number;
  previousTop: number;
  historyStatus: 'idle' | 'loading' | 'failed';
  loading: boolean;
  hasOlder: boolean;
  gestureLocked: boolean;
  now: number;
  cooldownUntil: number;
  initialized: boolean;
}): boolean {
  if (!params.initialized || !params.hasOlder) return false;
  if (params.loading || params.historyStatus !== 'idle') return false;
  if (params.gestureLocked || params.now < params.cooldownUntil) return false;
  return params.top < 100 && params.top < params.previousTop;
}

export function computePreservedScrollTop(params: {
  currentScrollTop: number;
  bubbleOffsetTop: number;
  savedOffsetTop: number;
  scrollHeight: number;
  clientHeight: number;
}): number {
  const delta = params.bubbleOffsetTop - params.savedOffsetTop;
  const maxScroll = Math.max(0, params.scrollHeight - params.clientHeight);
  return Math.min(maxScroll, Math.max(0, params.currentScrollTop + delta));
}

export function petReplyStaggerMs(text = ''): number {
  const len = text.trim().length;
  return Math.min(1300, Math.max(650, 450 + len * 28));
}

function PetFace({ small = false }: { small?: boolean }) {
  return (
    <svg role="img" aria-label="暹罗猫" viewBox="2 -48 486 486"
      className={`shrink-0 rounded-full bg-[#fff0dd] overflow-hidden ${small ? 'size-6' : 'size-8 mt-0.5'}`}>
      <image href="/assets/siamese/seal-point.png" width="512" height="768" />
    </svg>
  );
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return `${hh}:${mm}`;
  }
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`;
}

// Keep the exit visible between sessions without posting a fake unread message.
export function petExitNotices(messages: ChatMessage[], now: number) {
  const notices = new Map<string, string>();
  let deadline = 0;
  let previous = '';
  const expire = () => {
    notices.set(previous, '已静默 10 分钟，自动回复模式已退出');
    deadline = 0;
  };
  for (const message of messages) {
    if (message.deliveryStatus) continue;
    if (deadline && Date.parse(message.createdAt) >= deadline) expire();
    if (!message.senderId.startsWith('pet:') && !isLedgerReceipt(message)) {
      deadline = message.petUntil ?? 0;
      if (message.petUntil === 0) notices.set(message.id, '自动回复模式已退出');
    }
    previous = message.id;
  }
  if (deadline && now >= deadline) expire();
  return notices;
}

export const ChatModal: React.FC<ChatModalProps> = ({
  isOpen,
  onClose,
  messages,
  isLoading,
  myAvatar,
  partner,
  petName, audMode = false, pendingPet, staggeringReply = false, petFailed, petFailReason,
  lastReadAt,
  onReadThrough, onLoadOlder, token,
  onPreviewDaily,
  onSendMessage,
  onRetryMessage,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const sectionRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const prefersReducedMotionRef = useRef(prefersReducedMotion);
  prefersReducedMotionRef.current = prefersReducedMotion;
  const isClosingRef = useRef(false);
  const [viewport, setViewport] = useState<{
    top: number;
    height: number;
    keyboardOpen: boolean;
    trackingCollapse?: boolean;
  } | null>(null);
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const requestAnimatedClose = React.useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    const activeEl = document.activeElement;
    const el = sectionRef.current;
    if (el && activeEl instanceof HTMLElement && el.contains(activeEl)) {
      activeEl.blur();
    }
    onCloseRef.current();
  }, []);

  useEdgeSwipeBack(sectionRef, {
    enabled: isOpen,
    onBack: onClose,
    reducedMotion: Boolean(prefersReducedMotion),
    isClosingRef,
  });

  useEffect(() => {
    isClosingRef.current = false;
  }, [isOpen]);

  const [entryUnread, setEntryUnread] = useState<EntryUnreadSnapshot>(() => {
    if (!isOpen) return EMPTY_ENTRY_UNREAD;
    if (!isLoading) {
      return resolveEntryUnreadSnapshot(messages, lastReadAt);
    }
    return EMPTY_ENTRY_UNREAD;
  });
  const entryUnreadRef = useRef(entryUnread);
  entryUnreadRef.current = entryUnread;
  const prevIsOpenRef = useRef(isOpen);

  useEffect(() => {
    if (!isOpen && prevIsOpenRef.current) {
      const next = EMPTY_ENTRY_UNREAD;
      entryUnreadRef.current = next;
      setEntryUnread(next);
    } else if (isOpen && !prevIsOpenRef.current) {
      hasReachedUnreadRef.current = false;
      const next = !isLoading
        ? resolveEntryUnreadSnapshot(messages, lastReadAt)
        : EMPTY_ENTRY_UNREAD;
      entryUnreadRef.current = next;
      setEntryUnread(next);
    }
    prevIsOpenRef.current = isOpen;
  }, [isOpen, isLoading, lastReadAt, messages]);

  React.useLayoutEffect(() => {
    if (!isOpen || entryUnreadRef.current.locked) return;
    if (!isLoading) {
      const next = resolveEntryUnreadSnapshot(messages, lastReadAt);
      entryUnreadRef.current = next;
      setEntryUnread(next);
    }
  }, [isOpen, isLoading, lastReadAt, messages]);

  const media = useChatMedia(partner.id, token, messages.some(m => m.media?.kind === 'voice'));
  const [draftText, setDraftText] = useState('');
  const [quote, setQuote] = useState<ChatQuote>();
  const autoMention = useRef('');
  const [caret, setCaret] = useState(0);
  const [picking, setPicking] = useState(false);
  const [now, setNow] = useState(Date.now);
  const lastHuman = [...messages].reverse().find(m => !m.deliveryStatus && !m.senderId.startsWith('pet:') && !isLedgerReceipt(m));
  const until = lastHuman?.petUntil;
  const active = !!petName && !!until && until > now;
  const waitingUntil = pendingPet && !petFailed ? Date.parse(pendingPet.createdAt) + PET_REPLY_MS : 0;
  const typing = !!petName && (staggeringReply || (active && waitingUntil > now));
  const notices = React.useMemo(() => petExitNotices(messages, now), [messages, now]);
  const start = draftText.slice(0, caret);
  const partial = picking && /(?:^|[\s，,。!！])[@＠]([^\s@＠]*)$/u.exec(start);
  const candidates = partial ? [petName, partner.username].filter((name): name is string =>
    !!name && name.toLowerCase().startsWith(partial[1].toLowerCase())) : [];
  const address = addressPet(draftText, petName ?? '', partner.username);
  const booking = !quote && !address.mentioned && !address.other
    ? parsePetBooking(address.body, false, audMode)
    : undefined;
  React.useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input || !isOpen) return;
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
  }, [draftText, isOpen]);
  const insertMention = (name: string, button = false) => {
    flushSync(() => media.setPanel(null));
    const resetEmptyBooking = button && !partial && /^\s*记账\s*$/u.test(draftText);
    const pos = partial ? caret - partial[1].length - 1 : button ? 0 : caret;
    const after = resetEmptyBooking ? '' : draftText.slice(partial ? caret : pos).trimStart();
    const head = (resetEmptyBooking ? '' : draftText.slice(0, pos)) + '@' + name + ' ';
    const alreadyMentioned = name === petName ? address.mentioned : address.other;
    let value = button && alreadyMentioned && !partial ? draftText : head + after;
    let cursor = value === draftText ? value.length : head.length;
    if (name === partner.username && autoMention.current && value.includes(autoMention.current)) {
      const offset = value.indexOf(autoMention.current);
      if (offset < cursor) cursor -= autoMention.current.length;
      value = value.replace(autoMention.current, '');
    }
    if (value.length > 500) {
      media.showError('消息过长，请先精简内容');
      return;
    }
    if (!value.startsWith(autoMention.current)) autoMention.current = '';
    setPicking(false);
    setDraftText(value);
    setCaret(cursor);
    inputRef.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(cursor, cursor));
  };
  const withoutAutoMention = () => draftText.startsWith(autoMention.current)
    ? draftText.slice(autoMention.current.length) : draftText;
  const cancelQuote = () => {
    setDraftText(withoutAutoMention());
    autoMention.current = '';
    setQuote(undefined);
  };
  const beginQuote = (message: ChatMessage) => {
    const next = makeChatQuote(message);
    const draft = withoutAutoMention();
    const target = addressPet(draft, petName ?? '', partner.username);
    const needsMention = next.kind === 'pet' && petName && (!until || until <= Date.now()) &&
      !target.mentioned && !target.other;
    const prefix = needsMention ? '@' + petName + ' ' : '';
    if (draft.length + prefix.length > 500) {
      media.showError('消息过长，请先精简内容');
      return;
    }
    autoMention.current = prefix;
    const value = prefix + draft;
    flushSync(() => {
      media.setPanel(null);
      setQuote(next);
      setPicking(false);
      setDraftText(value);
      setCaret(value.length);
    });
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.setSelectionRange(value.length, value.length);
  };

  const insertBookingPrefix = () => {
    flushSync(() => media.setPanel(null));
    cancelQuote();
    const cleanBody = address.mentioned ? address.body : draftText.trimStart();
    const value = !cleanBody
      ? '记账 '
      : isExplicitBookingCommand(cleanBody)
        ? (/^记账$/.test(cleanBody.trim()) ? '记账 ' : cleanBody)
        : '记账 ' + cleanBody;
    if (value.length > 500) return;
    const cursor = value.length;
    setPicking(false);
    setDraftText(value);
    setCaret(cursor);
    inputRef.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(cursor, cursor));
  };

  useEffect(() => {
    if (!isOpen) return;
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      const next = Math.min(...[until || 0, waitingUntil].filter(t => t > time));
      if (Number.isFinite(next)) timer = window.setTimeout(refresh, next - time + 10);
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [isOpen, until, waitingUntil]);

  const [preview, setPreview] = useState<DailyPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const previewRun = useRef(0);
  // The divider must already be mounted when the user taps the unread pill.
  // Freeze the start on entry so new bubbles never push older ones out.
  const [windowStart, setWindowStart] = useState<number | null>(null);
  const startIndex = windowStart ?? initialChatStart(messages, lastReadAt);
  const visibleMessages = messages.slice(startIndex);
  if (preview) visibleMessages.push(preview.message);
  const [historyStatus, setHistoryStatus] = useState<'idle' | 'loading' | 'failed'>('idle');
  const loadingHistory = useRef(false);
  const historyGestureLockedRef = useRef(false);
  const historyCooldownUntilRef = useRef(0);
  const lastWheelAtRef = useRef(0);
  const previousScroll = useRef(0);
  const anchor = useRef<{ bubble: Element; offset: number; firstId: string; count: number } | null>(null);
  const justAnchoredHistoryRef = useRef(false);
  const isTouchingRef = useRef(false);
  const handoffToManualScrollRef = useRef(false);
  const hasOlder = startIndex > 0 || !!onLoadOlder;

  React.useLayoutEffect(() => {
    if (!isLoading && windowStart == null) setWindowStart(startIndex);
  }, [isLoading, windowStart, startIndex]);

  const loadOlder = async (manual = false) => {
    if (loadingHistory.current || !hasOlder || isLoading) return;
    if (!manual) historyGestureLockedRef.current = true;
    historyCooldownUntilRef.current = Date.now() + 650;
    const content = contentRef.current;
    const first = visibleMessages[0];
    const bubble = first && document.getElementById('chat-msg-' + first.id)?.lastElementChild;
    if (bubble && content && first) {
      // Content-relative offsets allow the user to keep scrolling during the request.
      anchor.current = {
        bubble,
        offset: bubble.getBoundingClientRect().top - content.getBoundingClientRect().top,
        firstId: first.id,
        count: visibleMessages.length,
      };
    }
    if (startIndex > 0) {
      loadingHistory.current = true;
      setWindowStart(Math.max(0, startIndex - CHAT_PAGE_SIZE));
      return;
    }
    loadingHistory.current = true;
    setHistoryStatus('loading');
    try {
      await onLoadOlder?.();
      setHistoryStatus('idle');
    } catch {
      anchor.current = null;
      setHistoryStatus('failed');
    } finally {
      loadingHistory.current = false;
      historyCooldownUntilRef.current = Date.now() + 650;
    }
  };

  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    const saved = anchor.current;
    const prepended = Boolean(
      saved && (visibleMessages[0]?.id !== saved.firstId || visibleMessages.length > saved.count),
    );
    if (historyStatus === 'loading' && !prepended) return;
    if (historyStatus !== 'loading') loadingHistory.current = false;
    if (!el || !content || !saved) return;
    anchor.current = null;
    historyCooldownUntilRef.current = Date.now() + 650;
    if (!saved.bubble.isConnected) return;
    if (manualMomentumRafRef.current !== null) {
      window.cancelAnimationFrame(manualMomentumRafRef.current);
      manualMomentumRafRef.current = null;
    }
    const bubbleOffsetTop = saved.bubble.getBoundingClientRect().top - content.getBoundingClientRect().top;
    const targetTop = computePreservedScrollTop({
      currentScrollTop: el.scrollTop,
      bubbleOffsetTop,
      savedOffsetTop: saved.offset,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    });
    // Always kill active UIScrollView pan/inertia so it cannot snap scrollTop back to 0.
    // If a finger is still down, keep overflowY hidden through this touch and hand off to 1:1 manual scrolling.
    el.style.overflowY = 'hidden';
    void el.offsetHeight;
    el.scrollTop = targetTop;
    if (isTouchingRef.current) {
      handoffToManualScrollRef.current = true;
    } else {
      handoffToManualScrollRef.current = false;
      el.style.overflowY = '';
    }
    previousScroll.current = el.scrollTop;
    justAnchoredHistoryRef.current = true;
    handleScroll();
  }, [startIndex, historyStatus, messages]);

  // Freeze the divider on entry or explicit jump. Scrolling into live messages
  // advances the read cursor without ever inserting a divider.
  const { firstUnreadId, unreadCount } = React.useMemo(() => {
    return resolveVisibleUnreadState(messages, entryUnread);
  }, [messages, entryUnread]);

  const firstUnreadRef = useRef<HTMLDivElement | null>(null);
  const hasInitiallyScrolledRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const hasReachedUnreadRef = useRef(false);
  const prevKeyboardOpenRef = useRef(false);
  const feedTapStartRef = useRef<{ x: number; y: number } | null>(null);
  const collapseAnchorRef = useRef<{
    distanceFromBottom: number;
    active: boolean;
    deadline: number;
  } | null>(null);
  const forcePinTimersRef = useRef<number[]>([]);
  const forcePinRafRef = useRef<number | null>(null);
  const manualMomentumRafRef = useRef<number | null>(null);
  const smoothScrollUntilRef = useRef(0);
  const prevPanelRef = useRef<typeof media.panel>(null);
  const prevMsgMetaRef = useRef<{ count: number; lastId?: string; hasPreview: boolean }>({
    count: 0,
    lastId: undefined,
    hasPreview: false,
  });
  const unreadCountRef = useRef(unreadCount);
  unreadCountRef.current = unreadCount;
  const [showJumpToUnread, setShowJumpToUnread] = useState(false);
  const jumpBelowRef = useRef<string | null>(null);
  const pending = React.useMemo(
    () => computeUnreadChatState(messages, lastReadAt, true).unreadMessages,
    [messages, lastReadAt],
  );
  const below = React.useMemo(() => {
    const marked = new Set(entryUnread.unreadIds);
    return pending.filter(m => !marked.has(m.id));
  }, [pending, entryUnread]);
  // The touch and resize listeners live longer than an individual render.
  const readRef = useRef({ pending, onReadThrough });
  readRef.current = { pending, onReadThrough };

  const cancelManualMomentum = React.useCallback(() => {
    if (manualMomentumRafRef.current !== null) {
      window.cancelAnimationFrame(manualMomentumRafRef.current);
      manualMomentumRafRef.current = null;
    }
  }, []);

  const clearForcePinTimers = React.useCallback(() => {
    if (forcePinRafRef.current !== null) {
      window.cancelAnimationFrame(forcePinRafRef.current);
      forcePinRafRef.current = null;
    }
    if (forcePinTimersRef.current.length > 0) {
      for (const id of forcePinTimersRef.current) window.clearTimeout(id);
      forcePinTimersRef.current = [];
    }
  }, []);

  const dismissUnread = () => {
    const cleared: EntryUnreadSnapshot = { locked: true, unreadIds: [], firstUnreadId: undefined, unreadCount: 0 };
    entryUnreadRef.current = cleared;
    hasReachedUnreadRef.current = true;
    unreadCountRef.current = 0;
    setEntryUnread(cleared);
    setShowJumpToUnread(false);
  };

  const scrollToBottom = (smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    if (smooth) {
      smoothScrollUntilRef.current = Date.now() + 550;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      smoothScrollUntilRef.current = 0;
      el.scrollTop = el.scrollHeight;
      previousScroll.current = el.scrollTop;
    }
  };

  const scrollToFirstUnread = (smooth = false) => {
    const el = scrollRef.current;
    const unreadEl = firstUnreadRef.current;
    if (!el || !unreadEl) return;
    const targetRect = unreadEl.getBoundingClientRect();
    const containerRect = el.getBoundingClientRect();
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const targetScrollTop = Math.min(maxScroll, Math.max(0, targetRect.top - containerRect.top + el.scrollTop - 12));
    // Update near-bottom before smooth scrolling so ResizeObserver cannot yank back to bottom.
    isNearBottomRef.current = maxScroll - targetScrollTop <= 4;
    if (smooth) {
      el.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
    } else {
      el.scrollTop = targetScrollTop;
    }
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Keep near-bottom intent true while a programmatic smooth scroll to bottom is in flight.
    isNearBottomRef.current = Date.now() < smoothScrollUntilRef.current
      ? true
      : distanceFromBottom <= 4;

    const { pending, onReadThrough } = readRef.current;
    if (hasInitiallyScrolledRef.current && pending.length && onReadThrough && !document.hidden && !isClosingRef.current) {
      let lastSeen = pending.length - 1;
      if (!isNearBottomRef.current) {
        const bottom = el.getBoundingClientRect().bottom;
        // Find the last bubble that reached the viewport, excluding its timestamp.
        let low = 0, high = pending.length;
        while (low < high) {
          const mid = (low + high) >>> 1;
          const bubble = document.getElementById('chat-msg-' + pending[mid].id)?.lastElementChild;
          if (bubble && bubble.getBoundingClientRect().top < bottom - 12) low = mid + 1;
          else high = mid;
        }
        lastSeen = low - 1;
      }
      if (lastSeen >= 0) onReadThrough(Date.parse(pending[lastSeen].createdAt));
    }

    if (hasReachedUnreadRef.current || unreadCountRef.current <= 0 || !firstUnreadRef.current) {
      setShowJumpToUnread(false);
      return;
    }

    const containerRect = el.getBoundingClientRect();
    const unreadRect = firstUnreadRef.current.getBoundingClientRect();
    if (unreadRect.top >= containerRect.top - 4 && unreadRect.top <= containerRect.bottom) {
      hasReachedUnreadRef.current = true;
      setShowJumpToUnread(false);
    } else {
      const isAboveViewport = unreadRect.bottom < containerRect.top + 8;
      setShowJumpToUnread(isAboveViewport);
    }
  };

  const handleJumpToFirstUnread = () => {
    clearForcePinTimers();
    cancelManualMomentum();
    smoothScrollUntilRef.current = 0;
    hasReachedUnreadRef.current = true;
    setShowJumpToUnread(false);
    const index = visibleMessages.findIndex(m => m.id === firstUnreadId);
    scrollToFirstUnread(!prefersReducedMotion && index > 2);
    previousScroll.current = scrollRef.current?.scrollTop ?? 0;
  };

  const handleJumpBelow = () => {
    if (!below.length) return;
    clearForcePinTimers();
    cancelManualMomentum();
    smoothScrollUntilRef.current = 0;
    const firstUnreadId = below[0].id;
    jumpBelowRef.current = firstUnreadId;
    hasReachedUnreadRef.current = true;
    setShowJumpToUnread(false);
    setEntryUnread({ locked: true, firstUnreadId, unreadIds: below.map(m => m.id), unreadCount: below.length });
  };

  useEffect(() => {
    if (!isOpen) return;
    const resume = () => { if (!document.hidden) handleScroll(); };
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, [isOpen]);

  const applyCollapseAnchor = () => {
    const anchor = collapseAnchorRef.current;
    const el = scrollRef.current;
    if (!anchor?.active || !el) return false;
    if (Date.now() > anchor.deadline) {
      collapseAnchorRef.current = null;
      return false;
    }
    const target = computeAnchoredScrollTop(el.scrollHeight, el.clientHeight, anchor.distanceFromBottom);
    el.scrollTop = target;
    handleScroll();
    return true;
  };

  const captureCollapseAnchor = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (collapseAnchorRef.current?.active && Date.now() <= collapseAnchorRef.current.deadline) return;
    const stayAtBottom = isNearBottomRef.current || Date.now() < smoothScrollUntilRef.current;
    const distanceFromBottom = stayAtBottom
      ? 0
      : Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
    collapseAnchorRef.current = {
      distanceFromBottom,
      active: true,
      deadline: Date.now() + 900,
    };
    if (stayAtBottom) {
      smoothScrollUntilRef.current = 0;
      isNearBottomRef.current = true;
      el.scrollTop = el.scrollHeight;
      previousScroll.current = el.scrollTop;
    }
  };

  const stopMomentumAndScrollBottom = () => {
    cancelManualMomentum();
    const el = scrollRef.current;
    if (!el) return;
    if (Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop) < 1) return;
    // Briefly toggling overflowY cancels in-flight iOS WebKit kinetic inertia immediately.
    const prevOverflowY = el.style.overflowY;
    el.style.overflowY = 'hidden';
    void el.offsetHeight;
    el.scrollTop = el.scrollHeight;
    el.style.overflowY = prevOverflowY;
  };

  const forceScrollToBottom = () => {
    clearForcePinTimers();
    cancelManualMomentum();
    smoothScrollUntilRef.current = 0;
    collapseAnchorRef.current = null;
    hasInitiallyScrolledRef.current = true;
    isNearBottomRef.current = true;
    stopMomentumAndScrollBottom();
    if (scrollRef.current) previousScroll.current = scrollRef.current.scrollTop;
    handleScroll();
    // Re-pin across iOS/Android keyboard slide-up frames until the user scrolls or blurs.
    forcePinRafRef.current = window.requestAnimationFrame(() => {
      forcePinRafRef.current = null;
      scrollToBottom(false);
      handleScroll();
    });
    forcePinTimersRef.current = [80, 220, 380].map((delay) =>
      window.setTimeout(() => {
        if (!isNearBottomRef.current) return;
        scrollToBottom(false);
        handleScroll();
      }, delay),
    );
  };

  const handleInputFocus = () => {
    media.setPanel(null);
    collapseAnchorRef.current = null;
    forceScrollToBottom();
  };

  const handleInputBlur = () => {
    clearForcePinTimers();
    const wasSmoothToBottom = Date.now() < smoothScrollUntilRef.current;
    if (wasSmoothToBottom) {
      smoothScrollUntilRef.current = 0;
      isNearBottomRef.current = true;
    }
    if (!collapseAnchorRef.current?.active && (wasSmoothToBottom || isNearBottomRef.current)) {
      scrollToBottom(false);
      handleScroll();
    }
  };

  useEffect(() => () => clearForcePinTimers(), [clearForcePinTimers]);

  const dismissMediaPanel = () => media.setPanel(panel => panel === 'voice' ? panel : null);
  const dismissComposerFocus = (anchorForKeyboardCollapse = false) => {
    dismissMediaPanel();
    const input = inputRef.current;
    const isFocused = Boolean(input && document.activeElement === input);
    if (anchorForKeyboardCollapse && (viewportRef.current?.keyboardOpen || isFocused)) {
      captureCollapseAnchor();
    }
    if (!input || !isFocused) return;
    setPicking(false);
    input.blur();
  };

  const handleFeedPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    clearForcePinTimers();
    if (e.pointerType !== 'touch' && !loadingHistory.current) {
      historyGestureLockedRef.current = false;
    }
    if (Date.now() < smoothScrollUntilRef.current) isNearBottomRef.current = true;
    smoothScrollUntilRef.current = 0;
    feedTapStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleFeedClick = (e: React.MouseEvent<HTMLDivElement>) => {
    dismissMediaPanel();
    const start = feedTapStartRef.current;
    feedTapStartRef.current = null;
    const input = inputRef.current;
    if (!input || document.activeElement !== input) return;
    const target = e.target;
    const isInteractiveTarget = target instanceof Element && Boolean(target.closest('button, a, input, textarea, select'));
    const hasSelection = Boolean(window.getSelection?.()?.toString().length);
    const endX = start && e.clientX === 0 && e.clientY === 0 ? start.x : e.clientX;
    const endY = start && e.clientX === 0 && e.clientY === 0 ? start.y : e.clientY;
    if (!start || isTapToDismissKeyboard({
      startX: start.x,
      startY: start.y,
      endX,
      endY,
      hasSelection,
      isInteractiveTarget,
    })) {
      if (isInteractiveTarget || hasSelection) return;
      dismissComposerFocus(Boolean(viewportRef.current?.keyboardOpen));
    }
  };

  const previewDaily = async () => {
    if (!onPreviewDaily || previewing) return;
    const run = ++previewRun.current;
    setPreviewing(true);
    try {
      const result = await onPreviewDaily();
      if (previewRun.current === run && result) setPreview(result);
    } catch {
      // Errors stay in server logs; never display preview failures in the UI.
    } finally {
      if (previewRun.current === run) setPreviewing(false);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      setPicking(false);
      previewRun.current++;
      setPreview(null);
      setPreviewing(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (media.action) { media.setAction(null); return; }
        if (media.panel) { media.setPanel(null); return; }
        if (candidates.length) { setPicking(false); return; }
        requestAnimatedClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, requestAnimatedClose, candidates.length, media.panel, media.action]);

  useEffect(() => {
    if (!isOpen) {
      setViewport(null);
      return;
    }

    // Lock root document scroll while the standalone chat page is active so iOS Safari
    // cannot pan the whole layout viewport up behind the opening keyboard.
    const docEl = document.documentElement;
    const bodyEl = document.body;
    const prevDocOverflow = docEl.style.overflow;
    const prevDocHeight = docEl.style.height;
    const prevDocOverscroll = docEl.style.overscrollBehavior;
    const prevBodyPosition = bodyEl.style.position;
    const prevBodyInset = bodyEl.style.inset;
    const prevBodyWidth = bodyEl.style.width;
    const prevBodyHeight = bodyEl.style.height;
    const prevBodyOverflow = bodyEl.style.overflow;
    const prevBodyOverscroll = bodyEl.style.overscrollBehavior;

    if (window.scrollY !== 0) window.scrollTo(0, 0);
    docEl.style.overflow = 'hidden';
    docEl.style.height = '100%';
    docEl.style.overscrollBehavior = 'none';
    bodyEl.style.position = 'fixed';
    bodyEl.style.inset = '0';
    bodyEl.style.width = '100%';
    bodyEl.style.height = '100%';
    bodyEl.style.overflow = 'hidden';
    bodyEl.style.overscrollBehavior = 'none';

    const restoreRootScroll = () => {
      docEl.style.overflow = prevDocOverflow;
      docEl.style.height = prevDocHeight;
      docEl.style.overscrollBehavior = prevDocOverscroll;
      bodyEl.style.position = prevBodyPosition;
      bodyEl.style.inset = prevBodyInset;
      bodyEl.style.width = prevBodyWidth;
      bodyEl.style.height = prevBodyHeight;
      bodyEl.style.overflow = prevBodyOverflow;
      bodyEl.style.overscrollBehavior = prevBodyOverscroll;
    };

    const vv = window.visualViewport;
    if (!vv) return restoreRootScroll;

    const input = inputRef.current;
    let focused = !!input && document.activeElement === input;
    let hadKeyboardBeforeHide = false;
    let collapseTimer: number | undefined;
    const endCollapse = () => {
      window.clearTimeout(collapseTimer);
      collapseTimer = undefined;
    };
    let maxHeight = Math.max(window.innerHeight, vv.height);
    let layoutWidth = window.innerWidth;
    const section = sectionRef.current;
    let previous: ReturnType<typeof resolveChatViewport> | undefined;
    let frame: number | undefined;
    let sampleUntil = 0;

    const applyViewportFrame = () => {
      if (vv.height <= 0) return;
      // A rotation changes the layout width. Pinch zoom changes only vv.width.
      if (Math.abs(window.innerWidth - layoutWidth) > 40) {
        layoutWidth = window.innerWidth;
        maxHeight = window.innerHeight;
      }
      maxHeight = Math.max(maxHeight, window.innerHeight, vv.height);
      const next = resolveChatViewport({
        layoutHeight: maxHeight, visibleHeight: vv.height, offsetTop: vv.offsetTop,
        scale: vv.scale, focused, dismissing: collapseTimer !== undefined,
      });
      const { constrained, keyboardOpen, trackingCollapse, top, height } = next;
      if (!trackingCollapse && collapseTimer !== undefined) endCollapse();

      const flagsChanged = keyboardOpen !== (previous?.keyboardOpen ?? false) ||
        trackingCollapse !== (previous?.trackingCollapse ?? false);
      const sizeChanged = height !== previous?.height || constrained !== previous?.constrained;
      const moved = top !== previous?.top;
      if (!sizeChanged && !moved && !flagsChanged) return;
      previous = next;

      // Reserve transform for horizontal page transitions. The top inset must
      // follow the visible screen immediately, even while entering chat.
      if (section) {
        const nextTop = top ? `${top}px` : '';
        const nextMaxHeight = constrained ? `${height}px` : '';
        if (section.style.top !== nextTop) section.style.top = nextTop;
        if (section.style.maxHeight !== nextMaxHeight) section.style.maxHeight = nextMaxHeight;
      }

      if (collapseAnchorRef.current?.active) {
        applyCollapseAnchor();
        if (!keyboardOpen && !trackingCollapse) {
          collapseAnchorRef.current = null;
        }
      } else if (hasInitiallyScrolledRef.current && isNearBottomRef.current && Date.now() >= smoothScrollUntilRef.current) {
        scrollToBottom(false);
        handleScroll();
      }

      viewportRef.current = next;
      if (flagsChanged) setViewport(next);
    };

    // Scroll and resize can arrive separately or omit an intermediate frame.
    // Sample through the keyboard movement, then return to event-driven updates.
    const scheduleFrame = () => {
      if (frame !== undefined || document.hidden) return;
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        if (!focused && window.scrollY !== 0) window.scrollTo(0, 0);
        applyViewportFrame();
        if (performance.now() < sampleUntil) scheduleFrame();
      });
    };
    const trackKeyboard = () => {
      sampleUntil = performance.now() + 450;
      scheduleFrame();
    };
    const onFocus = () => {
      endCollapse();
      hadKeyboardBeforeHide = false;
      focused = true;
      trackKeyboard();
    };
    const onBlur = () => {
      focused = false;
      if (document.hidden) {
        endCollapse();
        applyViewportFrame();
        return;
      }
      // Some iOS keyboard dismissals never deliver the last viewport resize.
      // Follow the animation, then release the inline height unconditionally.
      if (previous?.keyboardOpen) {
        endCollapse();
        collapseTimer = window.setTimeout(() => {
          collapseTimer = undefined;
          applyViewportFrame();
        }, 450);
      }
      trackKeyboard();
    };
    const onHide = () => {
      const gap = Math.max(maxHeight, window.innerHeight, vv.height) - vv.height;
      const activeInput = Boolean(input && document.activeElement === input);
      const hasSoftwareKeyboard = Boolean(
        focused ||
        activeInput ||
        previous?.keyboardOpen ||
        previous?.trackingCollapse ||
        collapseTimer !== undefined ||
        gap > 120,
      );
      if (!hasSoftwareKeyboard) return;
      // iOS tears down or hides the soft keyboard when leaving the app or entering the app switcher
      // without always blurring the textarea or resetting visualViewport/dvh, leaving an empty gap.
      hadKeyboardBeforeHide = true;
      clearForcePinTimers();
      endCollapse();
      collapseAnchorRef.current = null;
      focused = false;
      if (activeInput && input) {
        input.blur();
      }
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      if (section) {
        section.style.top = '';
        section.style.maxHeight = '';
      }
      applyViewportFrame();
    };
    const onWindowBlur = (e: FocusEvent) => {
      if (e.target !== window) return;
      onHide();
    };
    const onResume = () => {
      if (document.hidden) return;
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      endCollapse();
      if (hadKeyboardBeforeHide) {
        hadKeyboardBeforeHide = false;
        clearForcePinTimers();
        collapseAnchorRef.current = null;
        if (input && document.activeElement === input) {
          input.blur();
        }
        focused = false;
      } else {
        focused = !!input && document.activeElement === input;
      }
      maxHeight = Math.max(maxHeight, window.innerHeight, vv.height, section?.parentElement?.clientHeight || 0);
      applyViewportFrame();
      trackKeyboard();
      if (hasInitiallyScrolledRef.current && isNearBottomRef.current && Date.now() >= smoothScrollUntilRef.current) {
        scrollToBottom(false);
        handleScroll();
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) onHide();
      else onResume();
    };
    applyViewportFrame();
    input?.addEventListener('focus', onFocus);
    input?.addEventListener('blur', onBlur);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onResume);
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onVisibilityChange);
    vv.addEventListener('resize', scheduleFrame);
    vv.addEventListener('scroll', scheduleFrame);
    window.addEventListener('resize', scheduleFrame);
    window.addEventListener('orientationchange', scheduleFrame);
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      if (section) {
        section.style.top = '';
        section.style.maxHeight = '';
      }
      endCollapse();
      input?.removeEventListener('focus', onFocus);
      input?.removeEventListener('blur', onBlur);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', onResume);
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      vv.removeEventListener('resize', scheduleFrame);
      vv.removeEventListener('scroll', scheduleFrame);
      window.removeEventListener('resize', scheduleFrame);
      window.removeEventListener('orientationchange', scheduleFrame);
      restoreRootScroll();
    };
  }, [isOpen]);

  // Keep the latest message visible above the composer when the iOS keyboard opens or images finish loading,
  // and keep messages gliding down with the closing keyboard like WeChat.
  useEffect(() => {
    if (!isOpen) return;
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl || !contentEl || typeof ResizeObserver === 'undefined') return;
    const keepPinned = () => {
      if (applyCollapseAnchor()) return;
      if (hasInitiallyScrolledRef.current) {
        if (isNearBottomRef.current && Date.now() >= smoothScrollUntilRef.current) scrollToBottom(false);
        handleScroll();
      }
    };
    const ro = new ResizeObserver(keepPinned);
    ro.observe(scrollEl);
    ro.observe(contentEl);
    return () => ro.disconnect();
  }, [isOpen]);

  // Non-passive scroll-area listeners: block finger-scroll while the keyboard is closing so messages
  // glide down with it, then seamlessly hand off to 1:1 manual scrolling if the finger stays down.
  useEffect(() => {
    if (!isOpen) return;
    const el = scrollRef.current;
    if (!el) return;

    type DragState = {
      startX: number;
      startY: number;
      lastY: number;
      lastTime: number;
      velocityY: number;
      mode: 'undecided' | 'dismiss-keyboard' | 'manual-scroll' | 'scroll' | 'horizontal';
    };
    let drag: DragState | null = null;

    const isCollapseActive = () => {
      const anchor = collapseAnchorRef.current;
      if (anchor?.active && Date.now() > anchor.deadline) {
        collapseAnchorRef.current = null;
      }
      return Boolean(
        viewportRef.current?.keyboardOpen ||
        viewportRef.current?.trackingCollapse ||
        collapseAnchorRef.current?.active,
      );
    };

    const startManualMomentum = (initialVelocityY: number) => {
      cancelManualMomentum();
      let velocityY = initialVelocityY;
      let lastFrame = performance.now();
      const step = (now: number) => {
        const dt = Math.min(32, Math.max(1, now - lastFrame));
        lastFrame = now;
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        const nextTop = computeManualDragScrollTop(el.scrollTop, velocityY * dt, el.scrollHeight, el.clientHeight);
        const moved = Math.abs(nextTop - el.scrollTop) > 0.25;
        el.scrollTop = nextTop;
        handleScroll();
        velocityY *= Math.pow(0.94, dt / 16);
        if (!moved || Math.abs(velocityY) < 0.02 || nextTop <= 0 || nextTop >= maxScroll) {
          manualMomentumRafRef.current = null;
          return;
        }
        manualMomentumRafRef.current = window.requestAnimationFrame(step);
      };
      manualMomentumRafRef.current = window.requestAnimationFrame(step);
    };

    const onTouchStart = (e: TouchEvent) => {
      isTouchingRef.current = e.touches.length > 0;
      handoffToManualScrollRef.current = false;
      if (el.style.overflowY === 'hidden') el.style.overflowY = '';
      clearForcePinTimers();
      cancelManualMomentum();
      if (!loadingHistory.current) {
        historyGestureLockedRef.current = false;
      }
      if (Date.now() < smoothScrollUntilRef.current) isNearBottomRef.current = true;
      smoothScrollUntilRef.current = 0;
      if (!viewportRef.current?.keyboardOpen && !viewportRef.current?.trackingCollapse) {
        collapseAnchorRef.current = null;
      }
      if (e.touches.length !== 1) {
        drag = null;
        return;
      }
      const t = e.touches[0];
      drag = {
        startX: t.clientX,
        startY: t.clientY,
        lastY: t.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        mode: 'undecided',
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!drag || e.touches.length !== 1) return;
      const t = e.touches[0];
      const now = performance.now();
      const dx = t.clientX - drag.startX;
      const dy = t.clientY - drag.startY;
      const deltaY = t.clientY - drag.lastY;
      const dt = Math.max(1, now - drag.lastTime);

      if (drag.mode === 'undecided') {
        if (dx > 8 && dx > Math.abs(dy) * 1.35) {
          drag.mode = 'horizontal';
          return;
        }
        const hasSelection = Boolean(window.getSelection?.()?.toString().length);
        if (!shouldLockVerticalKeyboardDismiss(dx, dy, hasSelection)) return;
        if (isCollapseActive()) {
          drag.mode = 'dismiss-keyboard';
          drag.lastY = t.clientY;
          drag.lastTime = now;
          drag.velocityY = 0;
          if (e.cancelable) e.preventDefault();
          dismissComposerFocus(true);
        } else {
          drag.mode = 'scroll';
          drag.lastY = t.clientY;
          drag.lastTime = now;
          dismissComposerFocus(false);
        }
        return;
      }

      if (drag.mode === 'scroll') {
        if (handoffToManualScrollRef.current) {
          handoffToManualScrollRef.current = false;
          drag.mode = 'manual-scroll';
          if (e.cancelable) e.preventDefault();
          el.scrollTop = computeManualDragScrollTop(el.scrollTop, deltaY, el.scrollHeight, el.clientHeight);
          handleScroll();
          drag.velocityY = Math.max(-2.5, Math.min(2.5, deltaY / dt));
        }
        drag.lastY = t.clientY;
        drag.lastTime = now;
        return;
      }

      if (drag.mode === 'dismiss-keyboard') {
        if (e.cancelable) e.preventDefault();
        if (!isCollapseActive()) {
          // Keyboard has finished collapsing while finger is still down: take over 1:1 scrolling seamlessly.
          drag.mode = 'manual-scroll';
          collapseAnchorRef.current = null;
          el.scrollTop = computeManualDragScrollTop(el.scrollTop, deltaY, el.scrollHeight, el.clientHeight);
          handleScroll();
          drag.velocityY = Math.max(-2.5, Math.min(2.5, deltaY / dt));
        } else {
          drag.velocityY = 0;
        }
        drag.lastY = t.clientY;
        drag.lastTime = now;
        return;
      }

      if (drag.mode === 'manual-scroll') {
        if (e.cancelable) e.preventDefault();
        el.scrollTop = computeManualDragScrollTop(el.scrollTop, deltaY, el.scrollHeight, el.clientHeight);
        handleScroll();
        const instantV = Math.max(-2.5, Math.min(2.5, deltaY / dt));
        drag.velocityY = drag.velocityY * 0.4 + instantV * 0.6;
        drag.lastY = t.clientY;
        drag.lastTime = now;
      }
    };

    const finishDrag = (cancelled: boolean) => {
      const finished = drag;
      drag = null;
      handoffToManualScrollRef.current = false;
      if (el.style.overflowY === 'hidden') el.style.overflowY = '';
      if (!cancelled && finished?.mode === 'manual-scroll' && Math.abs(finished.velocityY) > 0.15) {
        startManualMomentum(finished.velocityY);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      isTouchingRef.current = e.touches.length > 0;
      finishDrag(false);
    };
    const onTouchCancel = (e: TouchEvent) => {
      isTouchingRef.current = e.touches.length > 0;
      finishDrag(true);
    };

    const onWheel = (e: WheelEvent) => {
      clearForcePinTimers();
      cancelManualMomentum();
      const wheelNow = Date.now();
      if (wheelNow - lastWheelAtRef.current > 240 && !loadingHistory.current) {
        historyGestureLockedRef.current = false;
      }
      lastWheelAtRef.current = wheelNow;
      if (Date.now() < smoothScrollUntilRef.current) isNearBottomRef.current = true;
      smoothScrollUntilRef.current = 0;
      if (isCollapseActive()) {
        if (e.cancelable) e.preventDefault();
        dismissComposerFocus(true);
      } else {
        dismissComposerFocus(false);
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchCancel, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      cancelManualMomentum();
      isTouchingRef.current = false;
      handoffToManualScrollRef.current = false;
      if (el.style.overflowY === 'hidden') el.style.overflowY = '';
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
      el.removeEventListener('wheel', onWheel);
    };
  }, [isOpen, clearForcePinTimers, cancelManualMomentum]);

  React.useLayoutEffect(() => {
    if (!isOpen) {
      hasInitiallyScrolledRef.current = false;
      jumpBelowRef.current = null;
      hasReachedUnreadRef.current = false;
      smoothScrollUntilRef.current = 0;
      loadingHistory.current = false;
      historyGestureLockedRef.current = false;
      historyCooldownUntilRef.current = 0;
      anchor.current = null;
      justAnchoredHistoryRef.current = false;
      isTouchingRef.current = false;
      handoffToManualScrollRef.current = false;
      if (scrollRef.current?.style.overflowY === 'hidden') scrollRef.current.style.overflowY = '';
      setHistoryStatus('idle');
      prevPanelRef.current = null;
      prevMsgMetaRef.current = { count: 0, lastId: undefined, hasPreview: false };
      setShowJumpToUnread(false);
      return;
    }
    const el = scrollRef.current;
    if (!el) return;

    const lastMsgId = messages[messages.length - 1]?.id;
    const hasPreview = Boolean(preview);
    const prevPanel = prevPanelRef.current;
    prevPanelRef.current = media.panel;
    const prevMeta = prevMsgMetaRef.current;
    prevMsgMetaRef.current = { count: messages.length, lastId: lastMsgId, hasPreview };

    if (!hasInitiallyScrolledRef.current) {
      if (isLoading) return;
      // Scroll immediately before paint so reopening never flashes the top of history.
      scrollToBottom(false);
      hasInitiallyScrolledRef.current = true;
      handleScroll();
      const raf = window.requestAnimationFrame(() => {
        if (isNearBottomRef.current) scrollToBottom(false);
        handleScroll();
      });
      const timer = window.setTimeout(() => {
        if (isNearBottomRef.current) {
          scrollToBottom(false);
          handleScroll();
        }
      }, 120);
      return () => {
        window.cancelAnimationFrame(raf);
        window.clearTimeout(timer);
      };
    }

    const panelJustOpened = prevPanel !== media.panel && (media.panel === 'plus' || media.panel === 'stickers');
    if (panelJustOpened) {
      // Match keyboard open behavior: snap straight to the bottom even if scrolled far up.
      forceScrollToBottom();
      return;
    }

    if (jumpBelowRef.current && jumpBelowRef.current === firstUnreadId) {
      jumpBelowRef.current = null;
      smoothScrollUntilRef.current = 0;
      scrollToFirstUnread(!prefersReducedMotion);
      handleScroll();
      return;
    }

    if (justAnchoredHistoryRef.current) {
      justAnchoredHistoryRef.current = false;
      handleScroll();
      return;
    }

    const messageAdded =
      (lastMsgId !== prevMeta.lastId && messages.length >= prevMeta.count) ||
      (hasPreview && !prevMeta.hasPreview);
    const inSmoothWindow = Date.now() < smoothScrollUntilRef.current;

    if (messageAdded && (isNearBottomRef.current || inSmoothWindow)) {
      scrollToBottom(!prefersReducedMotion);
      return;
    }
    if (isNearBottomRef.current && !inSmoothWindow) {
      scrollToBottom(false);
      handleScroll();
      const timer = window.setTimeout(() => {
        if (isNearBottomRef.current && Date.now() >= smoothScrollUntilRef.current) {
          scrollToBottom(false);
          handleScroll();
        }
      }, 40);
      return () => window.clearTimeout(timer);
    } else if (!inSmoothWindow) {
      handleScroll();
    }
  }, [isOpen, firstUnreadId, messages, isLoading, preview, typing, notices.size, media.panel, startIndex]);

  useEffect(() => {
    if (!isOpen) {
      prevKeyboardOpenRef.current = false;
      feedTapStartRef.current = null;
      collapseAnchorRef.current = null;
      clearForcePinTimers();
      return;
    }
    const keyboardOpen = Boolean(viewport?.keyboardOpen);
    const trackingCollapse = Boolean(viewport?.trackingCollapse);
    const keyboardJustOpened = shouldForceScrollForKeyboard(prevKeyboardOpenRef.current, keyboardOpen);
    prevKeyboardOpenRef.current = keyboardOpen;

    if (keyboardJustOpened) {
      forceScrollToBottom();
      return;
    }
    if (collapseAnchorRef.current?.active) {
      applyCollapseAnchor();
      if (!keyboardOpen && !trackingCollapse) {
        collapseAnchorRef.current = null;
      }
      return;
    }
    if (!viewport || !hasInitiallyScrolledRef.current || !isNearBottomRef.current || Date.now() < smoothScrollUntilRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      if (Date.now() < smoothScrollUntilRef.current) return;
      scrollToBottom(false);
      handleScroll();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, viewport?.height, viewport?.top, viewport?.keyboardOpen, viewport?.trackingCollapse, clearForcePinTimers]);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleanText = draftText.trim();
    if (!cleanText) return;

    const operationId = crypto.randomUUID?.() ?? 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    setDraftText('');
    setPicking(false);
    dismissUnread();
    isNearBottomRef.current = true;
    hasInitiallyScrolledRef.current = true;
    void onSendMessage({ text: cleanText, operationId, quote });
    setQuote(undefined);
    autoMention.current = '';
    // Keep focus within the user gesture. Delayed focus cannot reopen the iOS keyboard.
    inputRef.current?.focus({ preventScroll: true });
  };

  const shareWithPet = !!petName && !address.other && (address.mentioned || active || quote?.kind === 'pet');
  function sendAttachments(items: OutgoingMedia[]) {
    const caption = quote || address.mentioned || address.other || items[0].media.kind === 'photo' ? draftText.trim() : '';
    if (caption) setDraftText('');
    setQuote(undefined);
    autoMention.current = '';
    setPicking(false);
    dismissUnread();
    isNearBottomRef.current = true;
    hasInitiallyScrolledRef.current = true;
    items.forEach((item, i) => {
      void onSendMessage({
        text: i ? '' : caption, operationId: crypto.randomUUID(), quote: i ? undefined : quote,
        attachment: { ...item, letPetSee: shareWithPet },
      });
    });
  }

  const jumpToQuote = (id: string) => {
    const index = messages.findIndex(m => m.id === id);
    if (index < 0) return false;
    clearForcePinTimers();
    cancelManualMomentum();
    smoothScrollUntilRef.current = 0;
    historyCooldownUntilRef.current = Date.now() + 850;
    dismissComposerFocus();
    isNearBottomRef.current = false;
    if (index < startIndex) flushSync(() => setWindowStart(Math.max(0, index - 4)));
    const el = scrollRef.current;
    const row = document.getElementById('chat-msg-' + id);
    if (!el || !row) return false;
    const rect = row.getBoundingClientRect();
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const targetTop = Math.min(
      maxScroll,
      Math.max(0, el.scrollTop + rect.top - el.getBoundingClientRect().top - Math.max(10, (el.clientHeight - rect.height) / 2)),
    );
    el.scrollTo({ top: targetTop, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    previousScroll.current = targetTop;
    if (!prefersReducedMotion) row.animate?.([
      { backgroundColor: 'rgb(52 211 153 / 0.22)' }, { backgroundColor: 'transparent' },
    ], { duration: 1100 });
    return true;
  };

  if (!isOpen) return null;

  return (
    <section
      ref={sectionRef}
      className="fs-exclude relative w-full flex-1 min-h-0 flex flex-col bg-[#1a1a22] overflow-clip select-none [-webkit-user-select:none] [-webkit-touch-callout:none]"
      data-private="chat"
      aria-label={`与 ${partner.username} 聊天`}
    >
          {/* Full-screen Page Header */}
          <header onClick={dismissMediaPanel} className="bg-[#1a1a22] border-b border-white/10 pt-[env(safe-area-inset-top)] shrink-0 touch-none transform-gpu">
            <div className="w-full max-w-2xl mx-auto flex items-center gap-2 px-2 sm:px-4 h-14">
              <button
                type="button"
                onClick={requestAnimatedClose}
                aria-label="返回"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-200 active:bg-white/10 shrink-0"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>

              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {partner.avatar ? (
                  <img
                    src={partner.avatar}
                    alt={partner.username}
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 rounded-full object-cover ring-1 ring-white/20 shrink-0"
                  />
                ) : (
                  <IosUserIcon className="w-8 h-8 text-slate-400 shrink-0" />
                )}
                <div className="text-[16px] font-semibold text-[#fbfbfa] truncate">
                  {partner.username}
                </div>
              </div>

              {onPreviewDaily && (
                <button type="button" onClick={previewDaily} disabled={previewing}
                  className="ml-auto shrink-0 min-h-[44px] px-2.5 text-sm font-medium text-emerald-300 disabled:opacity-60">
                  {previewing ? '生成中…' : preview ? '重新预览' : '预览日报'}
                </button>
              )}
            </div>
          </header>

          {/* Messages Feed */}
          <div className="relative flex-1 min-h-0">
            <div
              ref={scrollRef}
              data-chat-feed
              onScroll={event => {
                const feed = event.currentTarget;
                const top = feed.scrollTop;
                // Opening a panel also scrolls the pinned feed to its new bottom.
                if (media.panel && top !== previousScroll.current && feed.scrollHeight - feed.clientHeight - top > 4) {
                  dismissMediaPanel();
                }
                if (shouldAutoLoadOlderHistory({
                  top,
                  previousTop: previousScroll.current,
                  historyStatus,
                  loading: loadingHistory.current,
                  hasOlder,
                  gestureLocked: historyGestureLockedRef.current,
                  now: Date.now(),
                  cooldownUntil: historyCooldownUntilRef.current,
                  initialized: hasInitiallyScrolledRef.current,
                })) {
                  void loadOlder(false);
                }
                previousScroll.current = top;
                handleScroll();
              }}
              onPointerDown={handleFeedPointerDown}
              onPointerCancel={() => { feedTapStartRef.current = null; }}
              onClick={handleFeedClick}
              className="no-scrollbar absolute inset-0 overflow-y-auto overflow-x-hidden overscroll-y-contain [overflow-anchor:none]"
            >
              <div ref={contentRef} className="w-full max-w-2xl mx-auto px-3.5 sm:px-5 pt-4 pb-6 space-y-3">
                {hasOlder && (
                  <button type="button" disabled={historyStatus === 'loading'} onClick={() => void loadOlder(true)}
                    className="mx-auto flex h-8 items-center justify-center gap-1 px-4 text-xs text-slate-400">
                    {historyStatus === 'loading' ? <Loader2 className="size-4 animate-spin" aria-label="加载中" />
                      : historyStatus === 'failed' ? '加载失败，点此重试' : '查看更早的消息'}
                  </button>
                )}
                {isLoading && visibleMessages.length === 0 ? (
                  <div className="py-16 text-center text-xs text-slate-400">
                    正在加载消息...
                  </div>
                ) : (
                  visibleMessages.map((msg, idx) => {
                    const prevMsg = idx > 0 ? visibleMessages[idx - 1] : null;
                    const showTimestamp =
                      !prevMsg ||
                      new Date(msg.createdAt).getTime() -
                        new Date(prevMsg.createdAt).getTime() >
                        5 * 60 * 1000;
                    const receipt = isLedgerReceipt(msg);
                    const isPet = !receipt && msg.senderId.startsWith('pet:');
                    const avatarSrc = msg.isMine ? myAvatar : (partner.avatar ?? msg.senderAvatar);
                    const mentionName = isPet ? petName : !receipt && !msg.isMine ? partner.username : undefined;
                    const avatar = isPet ? <PetFace /> : avatarSrc ? (
                      <img src={avatarSrc} alt={msg.senderName} draggable={false} referrerPolicy="no-referrer"
                        className="w-8 h-8 rounded-full object-cover ring-1 ring-slate-200/80 shrink-0 mt-0.5" />
                    ) : <IosUserIcon className="w-8 h-8 shrink-0 mt-0.5 text-slate-400" />;
                    const press = { message: msg, ui: media,
                      onQuote: msg.deliveryStatus || preview?.message === msg ? undefined : beginQuote };

                    return (
                      <React.Fragment key={msg.id}>
                        {msg.id === firstUnreadId && (
                          <div
                            ref={firstUnreadRef}
                            data-testid="first-unread-divider"
                            className="my-3 flex items-center justify-center gap-3 select-none py-1"
                          >
                            <div className="h-px flex-1 bg-gradient-to-r from-transparent via-white/15 to-white/15" />
                            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs font-medium tracking-wide shadow-sm">
                              <span className="size-1.5 rounded-full bg-emerald-400" />
                              <span>以下为新消息</span>
                            </div>
                            <div className="h-px flex-1 bg-gradient-to-l from-transparent via-white/15 to-white/15" />
                          </div>
                        )}

                        <div id={'chat-msg-' + msg.id} className="space-y-2">
                          {preview?.message === msg ? (
                            <div role="status" className="text-center text-xs text-emerald-300 py-1">
                              {preview.day.slice(5).replace('-', '/')} · 仅自己可见 · Gemini
                            </div>
                          ) : showTimestamp && (
                            <div className="text-center text-[11px] font-num text-slate-400 py-1">
                              {formatMessageTime(msg.createdAt)}
                            </div>
                          )}

                          <div
                            className={`flex items-start gap-2.5 ${
                              msg.isMine ? 'flex-row-reverse' : 'flex-row'
                            }`}
                          >
                            {receipt ? (
                              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-emerald-400/15 text-emerald-300">
                                <ReceiptText size={17} />
                              </span>
                            ) : mentionName ? (
                              <MentionAvatar name={mentionName} onMention={() => insertMention(mentionName, true)}>
                                {avatar}
                              </MentionAvatar>
                            ) : avatar}

                            <div
                              className={`flex flex-col gap-1.5 max-w-[78%] ${
                                msg.isMine ? 'items-end' : 'items-start'
                              }`}
                            >
                              {(isPet || receipt) && <span className="text-xs text-slate-400 break-all">{receipt ? '快捷记账' : msg.senderName}</span>}
                              {msg.share && <MessagePress {...press} className="max-w-full">
                                <LedgerShareCard share={msg.share} />
                              </MessagePress>}
                              {receipt && msg.petBatch && <MessagePress {...press} className="max-w-full">
                                <PetBatchCard batch={msg.petBatch} />
                              </MessagePress>}

                              {msg.media && <MediaBubble ui={media} msg={msg} retry={onRetryMessage} />}
                              {msg.text && !(receipt && msg.petBatch) && (
                                <div className="flex items-center gap-2 max-w-full">
                                  {!msg.media && msg.isMine && msg.deliveryStatus === 'failed' && msg.operationId && (
                                    <button
                                      type="button"
                                      onClick={() => void onRetryMessage?.(msg.operationId!)}
                                      aria-label="发送失败，点击重新发送"
                                      title={msg.sendError || '发送失败，点击重新发送'}
                                      className="w-7 h-7 rounded-full bg-rose-500 text-white inline-flex items-center justify-center shrink-0 shadow-sm active:scale-95 transition-transform"
                                    >
                                      <RotateCw className="w-4 h-4" />
                                    </button>
                                  )}
                                  {!msg.media && msg.isMine && msg.deliveryStatus === 'sending' && (
                                    <Loader2
                                      aria-label="正在发送"
                                      className="w-4 h-4 text-slate-400/80 animate-spin shrink-0"
                                    />
                                  )}
                                  <MessagePress {...press}
                                    className={`min-w-0 px-3.5 py-2.5 rounded-2xl text-[15px] leading-relaxed break-words whitespace-pre-wrap ${
                                      msg.isMine
                                        ? msg.deliveryStatus === 'failed'
                                          ? 'bg-emerald-500/80 text-white rounded-tr-sm'
                                          : 'bg-emerald-500 text-white rounded-tr-sm'
                                        : 'bg-[#fbfbfa] text-slate-900 border border-slate-200/80 rounded-tl-sm'
                                    }`}
                                  >
                                    {msg.text}
                                  </MessagePress>
                                </div>
                              )}
                              {msg.quote && <QuotedMessage quote={msg.quote} jump={jumpToQuote} />}
                            </div>
                          </div>
                          {notices.has(msg.id) && <div role="status" className="py-1 text-center text-xs text-slate-400">
                            {notices.get(msg.id)}
                          </div>}
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
                {typing && (
                  <div role="status" className="flex items-center gap-2 pl-1 text-xs text-slate-300">
                    <PetFace small /> {petName}正在输入
                    <span className="inline-flex gap-1" aria-hidden="true">{[0, 1, 2].map(i =>
                      <i key={i} className="size-1 rounded-full bg-emerald-300 motion-safe:animate-pulse"
                        style={{ animationDelay: i * 180 + 'ms' }} />)}</span>
                  </div>
                )}
                {!typing && pendingPet && lastHuman?.id === pendingPet.id && active && (
                  <div role="status" className="text-center text-xs text-slate-400">
                    {petName}暂时没能回复
                    {petFailReason === 'missing_key' ? '（未配置 AI 密钥）'
                      : petFailReason === 'location_unsupported' ? '（AI 服务不支持当前服务器地区）'
                      : petFailReason === 'http_400' || petFailReason === 'http_403' ? `（AI 密钥或访问受限：${petFailReason}）`
                      : petFailReason === 'http_500' || petFailReason === 'http_502' || petFailReason === 'http_503' || petFailReason === 'http_504' ? '（AI 服务暂时繁忙）'
                      : petFailReason === 'rate_limited' ? '（请求太频繁，稍后再试）'
                      : petFailReason === 'quota_exhausted' ? '（AI 额度已用完）'
                      : petFailReason === 'timeout' ? '（AI 响应超时）'
                      : petFailReason === 'network_error' ? '（AI 网络连接失败）'
                      : petFailReason === 'incomplete' || petFailReason === 'invalid_output' ? '（AI 返回格式异常）'
                      : petFailReason === 'request_failed' ? '（后台处理异常）'
                      : petFailReason ? `（${petFailReason}）`
                      : ''}
                    ，可以再喊我一次
                  </div>
                )}
                </div>
              </div>

              <AnimatePresence>
                {[
                  { above: true, count: showJumpToUnread ? unreadCount : 0, jump: handleJumpToFirstUnread, Icon: ChevronUp },
                  { above: false, count: hasInitiallyScrolledRef.current ? below.length : 0, jump: handleJumpBelow, Icon: ChevronDown },
                ].map(({ above, count, jump, Icon }) => count > 0 && (
                  <motion.div
                    key={above ? 'above' : 'below'}
                    initial={{ opacity: 0, y: above ? -8 : 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
                    className={`pointer-events-none absolute inset-x-0 z-20 ${above ? 'top-3' : 'bottom-3'}`}
                  >
                    <div className="w-full max-w-2xl mx-auto px-3 sm:px-5 flex justify-end">
                      <button
                        type="button"
                        onMouseDown={e => e.preventDefault()}
                        onClick={jump}
                        aria-label={`${above ? '上方' : '下方'}有 ${count} 条新消息，跳到第一条`}
                        className="pointer-events-auto inline-flex items-center gap-1.5 px-3.5 min-h-9 rounded-full bg-[#22222c]/95 hover:bg-[#2c2c38] active:scale-95 transition-all text-xs font-medium text-emerald-300 border border-emerald-500/30 shadow-xl backdrop-blur-md"
                      >
                        <span>{count} 条新消息</span>
                        <Icon className="w-3.5 h-3.5 text-emerald-400" />
                      </button>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>

            {/* Composer */}
            <div
              className={`bg-[#1a1a22] border-t border-white/10 pt-2.5 ${
                viewport?.keyboardOpen ? 'pb-2.5' : 'pb-[var(--safe-bottom-compact)]'
              } sm:pb-4 shrink-0 touch-pan-y`}
            >
              <div className="w-full max-w-2xl mx-auto px-3 sm:px-5 space-y-2">

              {candidates.length > 0 && (
                <div className="flex flex-wrap gap-2 pb-1" aria-label="选择提及对象">
                  {candidates.map((name, i) => (
                    <button key={i} type="button" onPointerDown={e => e.preventDefault()} onClick={() => insertMention(name)}
                      className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2.5 text-sm text-white max-w-full">
                      {name === petName ? <PetFace small /> : <IosUserIcon className="size-6 text-slate-400" />}
                      <span className="truncate">{name}</span>
                      <span className="text-xs text-slate-400">{name === petName ? '宠物' : '搭档'}</span>
                    </button>
                  ))}
                </div>
              )}
              {!viewport?.keyboardOpen && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  {petName && (
                    <button type="button" aria-label={'@' + petName} onPointerDown={e => e.preventDefault()}
                      onClick={() => insertMention(petName, true)}
                      className="flex max-w-[43%] items-center gap-1.5 rounded-full bg-emerald-400/10 py-1.5 pl-1.5 pr-3 font-medium text-[13px] text-emerald-200 active:bg-emerald-400/20">
                      <PetFace small /><span className="truncate">@{petName}</span>
                    </button>
                  )}
                  <button type="button" aria-label="快捷记账" onPointerDown={e => e.preventDefault()}
                    onClick={insertBookingPrefix}
                    className="flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-400/10 py-1.5 pl-2 pr-3 font-medium text-[13px] text-emerald-200 active:bg-emerald-400/20">
                    <span className="size-6 rounded-full bg-emerald-400/15 flex items-center justify-center shrink-0">
                      <ReceiptText className="size-3.5 text-emerald-200" />
                    </span>
                    <span>记账</span>
                  </button>
                  {booking?.items ? <span className="text-emerald-200">今天将记 {booking.items.length} 笔 · {petCurrencyTotals(booking.items)}</span>
                    : booking?.error ? <span className="text-amber-200">请检查每笔的名称和金额</span>
                    : !quote && !address.mentioned && !address.other && isExplicitBookingCommand(address.body) ? <span className="text-slate-300">在后面输入品名和金额，如 鸡排11 奶茶8</span>
                    : active ? <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-emerald-400" />自动回复中 · 闲置 10 分钟退出</span>
                    : null}
                </div>
              )}
              {quote && <div
                onPointerDown={e => e.preventDefault()}
                onMouseDown={e => e.preventDefault()}
                className="flex items-center gap-2 bg-white/[.06] rounded-xl pl-3 pr-1 py-1.5 text-[13px] text-slate-400">
                <div className="flex items-center gap-2 min-w-0 flex-1 border-l-2 border-emerald-400/80 pl-2">
                  <QuoteSnippet quote={quote} />
                </div>
                <button type="button" aria-label="取消引用" onPointerDown={e => e.preventDefault()} onClick={cancelQuote}
                  className="size-9 shrink-0 grid place-items-center text-slate-300"><X size={17} /></button>
              </div>}
              <MediaComposer ui={media} send={sendAttachments} focus={() => inputRef.current?.focus({ preventScroll: true })}>
                <textarea
                  ref={inputRef}
                  rows={1}
                  maxLength={500}
                  enterKeyHint="send"
                  value={draftText}
                  onChange={e => {
                    if (!e.target.value.startsWith(autoMention.current)) autoMention.current = '';
                    setDraftText(e.target.value);
                    setCaret(e.target.selectionStart ?? e.target.value.length);
                    setPicking(true);
                  }}
                  onFocus={handleInputFocus}
                  onBlur={handleInputBlur}
                  onSelect={e => setCaret(e.currentTarget.selectionStart ?? 0)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault();
                      void handleSubmit();
                    }
                  }}
                  placeholder="发消息..."
                  aria-label="聊天消息输入框"
                  className="flex-1 min-w-0 min-h-[44px] max-h-[116px] resize-none px-4 py-2.5 rounded-2xl bg-[#fbfbfa] text-[16px] leading-6 text-slate-900 placeholder:text-slate-400 select-text [-webkit-user-select:text] focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                />

              </MediaComposer>
              <MediaActions ui={media} onQuote={beginQuote} />
              {media.toast}
              </div>
            </div>
    </section>
  );
};
