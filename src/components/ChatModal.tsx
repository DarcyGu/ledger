import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronUp, ReceiptText, Send } from 'lucide-react';
import { addressPet, isExplicitBookingCommand, parsePetBooking, petCurrencyTotals, PET_REPLY_MS } from '../../edge-functions/_lib/petChatIntent';
import type { DailyPreview } from '../api/client';
import type { ChatMessage, PartnerInfo } from '../types/expense';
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
  lastReadAt?: number;
  onPreviewDaily?: () => Promise<DailyPreview | null>;
  onSendMessage: (payload: { text: string; operationId: string }) => Promise<void>;
}

export function computeUnreadChatState(
  messages: ChatMessage[],
  lastReadAt?: number | null,
) {
  if (!lastReadAt || lastReadAt <= 0 || !Number.isFinite(lastReadAt)) {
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
  const { unreadMessages, firstUnreadId, unreadCount } = computeUnreadChatState(messages, lastReadAt);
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

export function shouldLockChatSwipe(dx: number, dy: number): 'swipe' | 'scroll' | 'undecided' {
  if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return 'undecided';
  if (dx > 8 && dx > Math.abs(dy) * 1.35) return 'swipe';
  if (Math.abs(dy) >= 8 || dx < -8) return 'scroll';
  return 'undecided';
}

export function isChatSwipeDismissTrigger(
  distanceX: number,
  velocityPxPerMs: number,
  containerWidth: number,
): boolean {
  if (distanceX <= 0) return false;
  const width = Math.max(containerWidth, 320);
  const distanceThreshold = Math.min(140, Math.max(84, width * 0.3));
  if (distanceX >= distanceThreshold) return true;
  return distanceX >= 48 && velocityPxPerMs >= 0.45;
}

export function computeChatSwipeVisuals(offsetX: number, containerWidth: number) {
  const safeOffset = Math.max(0, offsetX);
  const width = Math.max(containerWidth, 320);
  const progress = Math.min(1, safeOffset / width);
  return {
    progress,
    opacity: Number((1 - progress * 0.28).toFixed(4)),
    scale: Number((1 - progress * 0.025).toFixed(4)),
    shadowOpacity: safeOffset > 0 ? Number((0.45 * (1 - progress * 0.4)).toFixed(4)) : 0,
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
    if (deadline && Date.parse(message.createdAt) >= deadline) expire();
    if (!message.senderId.startsWith('pet:')) {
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
  onPreviewDaily,
  onSendMessage,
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
  const isSwipingRef = useRef(false);
  const viewportTopRef = useRef(0);
  const closeTimerRef = useRef<number | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const [viewport, setViewport] = useState<{
    top: number;
    height: number;
    keyboardOpen: boolean;
    trackingCollapse?: boolean;
  } | null>(null);
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const clearSwipeInlineStyles = (el: HTMLElement) => {
    const top = viewportTopRef.current;
    el.style.transform = top > 0 ? `translate3d(0, ${top}px, 0)` : '';
    el.style.opacity = '';
    el.style.boxShadow = '';
    el.style.transition = '';
    el.style.willChange = '';
  };

  const requestAnimatedClose = React.useCallback(() => {
    if (isClosingRef.current) return;
    const el = sectionRef.current;
    if (!el || prefersReducedMotionRef.current) {
      isClosingRef.current = true;
      onCloseRef.current();
      return;
    }
    isClosingRef.current = true;
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && el.contains(activeEl)) {
      activeEl.blur();
    }
    el.style.willChange = 'transform, opacity';
    el.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease-out';
    el.style.transform = 'translate3d(100%, 0, 0) scale(0.975)';
    el.style.opacity = '0';
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      onCloseRef.current();
    }, 220);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      isClosingRef.current = false;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      return;
    }
    const el = sectionRef.current;
    if (!el) return;

    isClosingRef.current = false;
    let enterRaf1 = 0;
    let enterRaf2 = 0;
    let enterTimer: number | null = null;
    if (!prefersReducedMotionRef.current) {
      el.style.willChange = 'transform, opacity';
      el.style.transition = 'none';
      el.style.transform = 'translate3d(28px, 0, 0)';
      el.style.opacity = '0';
      enterRaf1 = window.requestAnimationFrame(() => {
        enterRaf2 = window.requestAnimationFrame(() => {
          if (isClosingRef.current) return;
          el.style.transition = 'transform 210ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out';
          el.style.transform = 'translate3d(0, 0, 0)';
          el.style.opacity = '1';
          enterTimer = window.setTimeout(() => {
            if (!isClosingRef.current) clearSwipeInlineStyles(el);
          }, 230);
        });
      });
    }

    type SwipeSession = {
      startX: number;
      startY: number;
      lastX: number;
      lastTime: number;
      currentX: number;
      velocity: number;
      width: number;
      mode: 'undecided' | 'swipe' | 'scroll';
    };
    let swipe: SwipeSession | null = null;

    const resetSwipe = (animate: boolean) => {
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      if (!animate || prefersReducedMotionRef.current) {
        clearSwipeInlineStyles(el);
        return;
      }
      el.style.willChange = 'transform, opacity';
      el.style.transition = 'transform 230ms cubic-bezier(0.2, 0.9, 0.25, 1), opacity 200ms ease-out, box-shadow 200ms ease-out';
      const top = viewportTopRef.current;
      el.style.transform = `translate3d(0, ${top}px, 0) scale(1)`;
      el.style.opacity = '1';
      el.style.boxShadow = 'none';
      snapTimerRef.current = window.setTimeout(() => {
        snapTimerRef.current = null;
        if (!isClosingRef.current) clearSwipeInlineStyles(el);
      }, 240);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (isClosingRef.current || e.touches.length !== 1) {
        if (swipe?.mode === 'swipe') resetSwipe(true);
        swipe = null;
        return;
      }
      const target = e.target;
      if (target instanceof Element && target.closest('[data-no-swipe], textarea, input, select, a, button')) {
        swipe = null;
        return;
      }
      const selection = window.getSelection?.();
      if (selection && selection.toString().length > 0) {
        swipe = null;
        return;
      }
      const t = e.touches[0];
      swipe = {
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastTime: performance.now(),
        currentX: 0,
        velocity: 0,
        width: el.getBoundingClientRect().width || window.innerWidth || 375,
        mode: 'undecided',
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!swipe || isClosingRef.current) return;
      if (e.touches.length !== 1) {
        if (swipe.mode === 'swipe') resetSwipe(true);
        swipe = null;
        return;
      }
      const t = e.touches[0];
      const dx = t.clientX - swipe.startX;
      const dy = t.clientY - swipe.startY;
      if (swipe.mode === 'undecided') {
        const decision = shouldLockChatSwipe(dx, dy);
        if (decision === 'scroll') {
          swipe = null;
          return;
        }
        if (decision === 'undecided') return;
        swipe.mode = 'swipe';
        isSwipingRef.current = true;
        if (enterTimer !== null) {
          window.clearTimeout(enterTimer);
          enterTimer = null;
        }
        if (snapTimerRef.current !== null) {
          window.clearTimeout(snapTimerRef.current);
          snapTimerRef.current = null;
        }
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLElement && el.contains(activeEl)) {
          activeEl.blur();
        }
        el.style.willChange = 'transform, opacity';
        el.style.transition = 'none';
      }

      if (e.cancelable) e.preventDefault();
      const nowMs = performance.now();
      const dt = nowMs - swipe.lastTime;
      const offsetX = Math.max(0, dx);
      if (dt > 0) {
        const instantVelocity = (t.clientX - swipe.lastX) / dt;
        swipe.velocity = swipe.velocity * 0.4 + instantVelocity * 0.6;
      }
      swipe.lastX = t.clientX;
      swipe.lastTime = nowMs;
      swipe.currentX = offsetX;

      const visuals = computeChatSwipeVisuals(offsetX, swipe.width);
      el.style.transform = `translate3d(${offsetX}px, ${viewportTopRef.current}px, 0) scale(${visuals.scale})`;
      el.style.opacity = String(visuals.opacity);
      el.style.boxShadow = visuals.shadowOpacity > 0
        ? `-16px 0 40px rgba(0, 0, 0, ${visuals.shadowOpacity})`
        : 'none';
    };

    const finishTouch = (cancelled: boolean) => {
      if (!swipe) return;
      const finished = swipe;
      swipe = null;
      isSwipingRef.current = false;
      if (finished.mode !== 'swipe' || isClosingRef.current) return;
      if (!cancelled && isChatSwipeDismissTrigger(finished.currentX, finished.velocity, finished.width)) {
        requestAnimatedClose();
      } else {
        resetSwipe(true);
      }
    };

    const onTouchEnd = () => finishTouch(false);
    const onTouchCancel = () => finishTouch(true);

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      window.cancelAnimationFrame(enterRaf1);
      window.cancelAnimationFrame(enterRaf2);
      if (enterTimer !== null) window.clearTimeout(enterTimer);
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [isOpen, requestAnimatedClose]);

  const [entryUnread, setEntryUnread] = useState<EntryUnreadSnapshot>(() => {
    if (!isOpen) return EMPTY_ENTRY_UNREAD;
    if (messages.length > 0 || !isLoading) {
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
      const next = (messages.length > 0 || !isLoading)
        ? resolveEntryUnreadSnapshot(messages, lastReadAt)
        : EMPTY_ENTRY_UNREAD;
      entryUnreadRef.current = next;
      setEntryUnread(next);
    }
    prevIsOpenRef.current = isOpen;
  }, [isOpen, isLoading, lastReadAt, messages]);

  React.useLayoutEffect(() => {
    if (!isOpen || entryUnreadRef.current.locked) return;
    if (messages.length > 0 || !isLoading) {
      const next = resolveEntryUnreadSnapshot(messages, lastReadAt);
      entryUnreadRef.current = next;
      setEntryUnread(next);
    }
  }, [isOpen, isLoading, lastReadAt, messages]);

  const [draftText, setDraftText] = useState('');
  const [caret, setCaret] = useState(0);
  const [picking, setPicking] = useState(false);
  const [now, setNow] = useState(Date.now);
  const retry = useRef<{ text: string; operationId: string } | null>(null);
  const lastHuman = [...messages].reverse().find(m => !m.senderId.startsWith('pet:'));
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
  const booking = !address.mentioned && !address.other
    ? parsePetBooking(address.body, false, audMode)
    : undefined;
  React.useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input || !isOpen) return;
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
  }, [draftText, isOpen]);
  const insertMention = (name: string, button = false) => {
    const resetEmptyBooking = button && !partial && /^\s*记账\s*$/u.test(draftText);
    const pos = partial ? caret - partial[1].length - 1 : button ? 0 : caret;
    const after = resetEmptyBooking ? '' : draftText.slice(partial ? caret : pos).trimStart();
    const head = (resetEmptyBooking ? '' : draftText.slice(0, pos)) + '@' + name + ' ';
    const value = button && address.mentioned && !partial ? draftText : head + after;
    if (value.length > 500) return;
    const cursor = value === draftText ? value.length : head.length;
    setPicking(false);
    setDraftText(value);
    setCaret(cursor);
    inputRef.current?.focus();
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(cursor, cursor));
  };
  const insertBookingPrefix = () => {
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
    inputRef.current?.focus();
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

  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [preview, setPreview] = useState<DailyPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const previewRun = useRef(0);
  // Keep the temporary bubble out of the app's chat history and read receipts.
  const visibleMessages = preview ? [...messages, preview.message] : messages;

  // Only evaluate unread markers against real chat messages captured on entry
  // so live partner/pet replies and daily previews never trigger "以下为新消息".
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
  const skipNextFocusSnapRef = useRef(false);
  const unreadCountRef = useRef(unreadCount);
  unreadCountRef.current = unreadCount;
  const [showJumpToUnread, setShowJumpToUnread] = useState(false);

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
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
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
    isNearBottomRef.current = maxScroll - targetScrollTop < 80;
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
    isNearBottomRef.current = distanceFromBottom < 80;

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
    hasReachedUnreadRef.current = true;
    setShowJumpToUnread(false);
    scrollToFirstUnread(true);
  };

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
    const distanceFromBottom = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
    collapseAnchorRef.current = {
      distanceFromBottom,
      active: true,
      deadline: Date.now() + 900,
    };
  };

  const stopMomentumAndScrollBottom = () => {
    cancelManualMomentum();
    const el = scrollRef.current;
    if (!el) return;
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
    collapseAnchorRef.current = null;
    hasInitiallyScrolledRef.current = true;
    isNearBottomRef.current = true;
    stopMomentumAndScrollBottom();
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
    collapseAnchorRef.current = null;
    if (skipNextFocusSnapRef.current) {
      skipNextFocusSnapRef.current = false;
      isNearBottomRef.current = true;
      return;
    }
    forceScrollToBottom();
  };

  const handleInputBlur = () => {
    clearForcePinTimers();
  };

  useEffect(() => () => clearForcePinTimers(), [clearForcePinTimers]);

  const dismissComposerFocus = (anchorForKeyboardCollapse = false) => {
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
    feedTapStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleFeedClick = (e: React.MouseEvent<HTMLDivElement>) => {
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
      setSendError(null);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (candidates.length) { setPicking(false); return; }
        requestAnimatedClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, requestAnimatedClose, candidates.length]);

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

    let maxHeight = Math.max(window.innerHeight, vv.height);
    let lastKeyboardOpen = false;
    let lastTrackingCollapse = false;
    let appliedViewportTransform = false;

    const applyViewportFrame = () => {
      if (vv.height > maxHeight) maxHeight = vv.height;
      // Avoid stale maxHeight after orientation change.
      if (window.innerHeight > maxHeight || Math.abs(window.innerWidth - vv.width) > 120) {
        maxHeight = Math.max(window.innerHeight, vv.height);
      }
      const keyboardGap = Math.max(0, maxHeight - vv.height);
      const keyboardOpen = keyboardGap > 120;
      const isZoomed = typeof vv.scale === 'number' && vv.scale > 1.01;
      const anchor = collapseAnchorRef.current;
      const trackingCollapse = Boolean(anchor?.active && Date.now() <= anchor.deadline && keyboardGap > 4);
      const active = keyboardOpen || trackingCollapse || isZoomed || keyboardGap > 4;
      const top = active ? Math.max(0, Math.round(vv.offsetTop)) : 0;
      const height = Math.max(0, Math.round(vv.height));

      viewportTopRef.current = top;
      const el = sectionRef.current;
      if (el) {
        if (active) {
          el.style.flex = 'none';
          el.style.height = `${height}px`;
          el.style.maxHeight = `${height}px`;
        } else {
          el.style.flex = '';
          el.style.height = '';
          el.style.maxHeight = '';
        }
        if (!isSwipingRef.current && !isClosingRef.current) {
          if (top > 0) {
            el.style.transform = `translate3d(0, ${top}px, 0)`;
            appliedViewportTransform = true;
          } else if (appliedViewportTransform) {
            el.style.transform = '';
            appliedViewportTransform = false;
          }
        }
      }

      if (collapseAnchorRef.current?.active) {
        applyCollapseAnchor();
        if (!keyboardOpen && !trackingCollapse) {
          collapseAnchorRef.current = null;
        }
      } else if (hasInitiallyScrolledRef.current && isNearBottomRef.current) {
        scrollToBottom(false);
        handleScroll();
      }

      const nextViewport = { top, height, keyboardOpen, trackingCollapse };
      viewportRef.current = nextViewport;

      // Only trigger a React render when boolean UI flags actually change (no per-frame re-render storm).
      if (keyboardOpen !== lastKeyboardOpen || trackingCollapse !== lastTrackingCollapse) {
        lastKeyboardOpen = keyboardOpen;
        lastTrackingCollapse = trackingCollapse;
        setViewport(nextViewport);
      }
    };

    applyViewportFrame();
    vv.addEventListener('resize', applyViewportFrame);
    vv.addEventListener('scroll', applyViewportFrame);
    window.addEventListener('resize', applyViewportFrame);
    window.addEventListener('orientationchange', applyViewportFrame);
    return () => {
      viewportTopRef.current = 0;
      const el = sectionRef.current;
      if (el) {
        el.style.flex = '';
        el.style.height = '';
        el.style.maxHeight = '';
        if (!isClosingRef.current && appliedViewportTransform) el.style.transform = '';
      }
      vv.removeEventListener('resize', applyViewportFrame);
      vv.removeEventListener('scroll', applyViewportFrame);
      window.removeEventListener('resize', applyViewportFrame);
      window.removeEventListener('orientationchange', applyViewportFrame);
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
      if (hasInitiallyScrolledRef.current && isNearBottomRef.current) {
        scrollToBottom(false);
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
      clearForcePinTimers();
      cancelManualMomentum();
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
          dismissComposerFocus(false);
        }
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
      if (!cancelled && finished?.mode === 'manual-scroll' && Math.abs(finished.velocityY) > 0.15) {
        startManualMomentum(finished.velocityY);
      }
    };

    const onTouchEnd = () => finishDrag(false);
    const onTouchCancel = () => finishDrag(true);

    const onWheel = (e: WheelEvent) => {
      clearForcePinTimers();
      cancelManualMomentum();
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
      hasReachedUnreadRef.current = false;
      setShowJumpToUnread(false);
      return;
    }
    const el = scrollRef.current;
    if (!el) return;

    if (!hasInitiallyScrolledRef.current) {
      if (visibleMessages.length === 0 && isLoading) return;
      // Scroll immediately before paint so reopening never flashes the top of history.
      scrollToBottom(false);
      hasInitiallyScrolledRef.current = true;
      handleScroll();
      const raf = window.requestAnimationFrame(() => {
        scrollToBottom(false);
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

    if (isNearBottomRef.current) {
      scrollToBottom(false);
      handleScroll();
      const timer = window.setTimeout(() => {
        if (isNearBottomRef.current) {
          scrollToBottom(false);
          handleScroll();
        }
      }, 40);
      return () => window.clearTimeout(timer);
    } else {
      handleScroll();
    }
  }, [isOpen, firstUnreadId, visibleMessages.length, isLoading, preview, typing, notices.size]);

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
    if (!viewport || !hasInitiallyScrolledRef.current || !isNearBottomRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      scrollToBottom(false);
      handleScroll();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, viewport?.height, viewport?.top, viewport?.keyboardOpen, viewport?.trackingCollapse, clearForcePinTimers]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSending) return;
    const cleanText = draftText.trim();
    if (!cleanText) return;

    setIsSending(true);
    setSendError(null);
    setDraftText('');
    setPicking(false);
    const payload = retry.current?.text === cleanText ? retry.current : {
      text: cleanText, operationId: crypto.randomUUID?.() ?? 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2),
    };
    retry.current = payload;
    try {
      await onSendMessage(payload);
      retry.current = null;
      dismissUnread();
      isNearBottomRef.current = true;
      hasInitiallyScrolledRef.current = true;
      scrollToBottom(true);
      skipNextFocusSnapRef.current = true;
      window.setTimeout(() => {
        inputRef.current?.focus();
        skipNextFocusSnapRef.current = false;
      }, 20);
    } catch (err) {
      setDraftText(cleanText);
      setSendError(err instanceof Error ? err.message : '发送失败，请重试');
    } finally {
      setIsSending(false);
    }
  };

  const canSend = draftText.trim().length > 0 && !isSending;

  if (!isOpen) return null;

  return (
    <section
      ref={sectionRef}
      className="fs-exclude w-full flex-1 min-h-0 flex flex-col bg-[#1a1a22] overflow-hidden"
      data-private="chat"
      aria-label={`与 ${partner.username} 聊天`}
    >
          {/* Full-screen Page Header */}
          <header className="bg-[#1a1a22] border-b border-white/10 pt-[env(safe-area-inset-top)] shrink-0 touch-none transform-gpu">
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
              onScroll={handleScroll}
              onPointerDown={handleFeedPointerDown}
              onPointerCancel={() => { feedTapStartRef.current = null; }}
              onClick={handleFeedClick}
              className="no-scrollbar absolute inset-0 overflow-y-auto overflow-x-hidden overscroll-y-contain"
            >
              <div ref={contentRef} className="w-full max-w-2xl mx-auto px-3.5 sm:px-5 pt-4 pb-6 space-y-3">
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
                    const isPet = msg.senderId.startsWith('pet:');
                    const avatarSrc = msg.isMine ? myAvatar : (partner.avatar ?? msg.senderAvatar);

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
                            {isPet ? (
                              <PetFace />
                            ) : avatarSrc ? (
                              <img
                                src={avatarSrc}
                                alt={msg.senderName}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-full object-cover ring-1 ring-slate-200/80 shrink-0 mt-0.5"
                              />
                            ) : (
                              <IosUserIcon className="w-8 h-8 shrink-0 mt-0.5 text-slate-400" />
                            )}

                            <div
                              className={`flex flex-col gap-1.5 max-w-[78%] ${
                                msg.isMine ? 'items-end' : 'items-start'
                              }`}
                            >
                              {isPet && <span className="text-xs text-slate-400 break-all">{msg.senderName}</span>}
                              {msg.share && <LedgerShareCard share={msg.share} />}
                              {isPet && msg.petBatch && <PetBatchCard batch={msg.petBatch} />}

                              {msg.text && !(isPet && msg.petBatch) && (
                                <div
                                  className={`px-3.5 py-2.5 rounded-2xl text-[15px] leading-relaxed break-words whitespace-pre-wrap ${
                                    msg.isMine
                                      ? 'bg-emerald-500 text-white rounded-tr-sm'
                                      : 'bg-[#fbfbfa] text-slate-900 border border-slate-200/80 rounded-tl-sm'
                                  }`}
                                >
                                  {msg.text}
                                </div>
                              )}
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

              {/* Floating Quick Navigation Pill */}
              <AnimatePresence>
                {showJumpToUnread && unreadCount > 0 && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20">
                    <div className="w-full max-w-2xl mx-auto px-3 sm:px-5 flex justify-end">
                      <motion.button
                        initial={{ opacity: 0, y: 10, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 10, scale: 0.95 }}
                        transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
                        type="button"
                        onClick={handleJumpToFirstUnread}
                        aria-label={`滚动到第一条未读消息，共有 ${unreadCount} 条新消息`}
                        className="pointer-events-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#22222c]/95 hover:bg-[#2c2c38] active:scale-95 transition-all text-xs font-medium text-emerald-300 border border-emerald-500/30 shadow-xl backdrop-blur-md"
                      >
                        <span className="size-2 rounded-full bg-emerald-400 animate-pulse" />
                        <span>{unreadCount} 条新消息</span>
                        <ChevronUp className="w-3.5 h-3.5 text-emerald-400" />
                      </motion.button>
                    </div>
                  </div>
                )}
              </AnimatePresence>
            </div>

            {/* Composer */}
            <div
              data-no-swipe="true"
              className={`bg-[#1a1a22] border-t border-white/10 pt-2.5 ${
                viewport?.keyboardOpen ? 'pb-2.5' : 'pb-[var(--safe-bottom-compact)]'
              } sm:pb-4 shrink-0 touch-none`}
            >
              <div className="w-full max-w-2xl mx-auto px-3 sm:px-5 space-y-2">
              {sendError && (
                <div className="text-xs text-rose-400 px-1">{sendError}</div>
              )}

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
                    : !address.mentioned && !address.other && isExplicitBookingCommand(address.body) ? <span className="text-slate-300">在后面输入品名和金额，如 鸡排11 奶茶8</span>
                    : active ? <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-emerald-400" />自动回复中 · 闲置 10 分钟退出</span>
                    : null}
                </div>
              )}
              <form onSubmit={handleSubmit} className="flex items-end gap-2">
                <textarea
                  ref={inputRef}
                  rows={1}
                  maxLength={500}
                  enterKeyHint="send"
                  value={draftText}
                  onChange={e => {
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
                  className="flex-1 min-w-0 min-h-[44px] max-h-[116px] resize-none px-4 py-2.5 rounded-2xl bg-[#fbfbfa] text-[16px] leading-6 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                />

                <button
                  type="submit"
                  disabled={!canSend}
                  aria-label="发送消息"
                  className={`min-h-[44px] px-4 rounded-2xl text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:opacity-85 transition-colors ${
                    canSend
                      ? 'bg-emerald-500 text-white shadow-sm'
                      : 'bg-white/15 text-slate-400'
                  }`}
                >
                  <Send className="w-4 h-4" />
                  <span>发送</span>
                </button>
              </form>
              </div>
            </div>
    </section>
  );
};
