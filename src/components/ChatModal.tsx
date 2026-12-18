import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronUp, ReceiptText, Send, X } from 'lucide-react';
import { addressPet, isExplicitBookingCommand, parsePetBooking, petCurrencyTotals, PET_REPLY_MS } from '../../edge-functions/_lib/petChatIntent';
import type { DailyPreview } from '../api/client';
import type { ChatMessage, PartnerInfo } from '../types/expense';
import { IosUserIcon } from './IosIcons';
import { LedgerShareCard, PetBatchCard } from './LedgerShareCard';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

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
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [viewport, setViewport] = useState<{ top: number; height: number; keyboardOpen: boolean } | null>(null);

  const [sessionUnreadCutoff, setSessionUnreadCutoff] = useState<number | null>(() =>
    isOpen && typeof lastReadAt === 'number' && lastReadAt > 0 ? lastReadAt : null,
  );
  const prevIsOpenRef = useRef(isOpen);

  useEffect(() => {
    if (isOpen && !prevIsOpenRef.current) {
      setSessionUnreadCutoff(typeof lastReadAt === 'number' && lastReadAt > 0 ? lastReadAt : 0);
    } else if (!isOpen && prevIsOpenRef.current) {
      setSessionUnreadCutoff(null);
    }
    prevIsOpenRef.current = isOpen;
  }, [isOpen, lastReadAt]);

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

  const { unreadMessages, firstUnreadId, unreadCount } = React.useMemo(() => {
    return computeUnreadChatState(visibleMessages, sessionUnreadCutoff);
  }, [visibleMessages, sessionUnreadCutoff]);

  const firstUnreadRef = useRef<HTMLDivElement | null>(null);
  const hasInitiallyScrolledRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const [showJumpToUnread, setShowJumpToUnread] = useState(false);
  const [hasReachedUnread, setHasReachedUnread] = useState(false);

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
    if (!el) return;
    if (unreadEl) {
      const targetRect = unreadEl.getBoundingClientRect();
      const containerRect = el.getBoundingClientRect();
      const targetScrollTop = Math.max(0, targetRect.top - containerRect.top + el.scrollTop - 14);
      if (smooth) {
        el.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
      } else {
        el.scrollTop = targetScrollTop;
      }
    } else {
      scrollToBottom(smooth);
    }
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 80;

    if (hasReachedUnread) {
      setShowJumpToUnread(false);
      return;
    }

    if (firstUnreadRef.current && unreadCount > 0) {
      const containerRect = el.getBoundingClientRect();
      const unreadRect = firstUnreadRef.current.getBoundingClientRect();
      if (unreadRect.top >= containerRect.top) {
        setHasReachedUnread(true);
        setShowJumpToUnread(false);
      } else {
        const isAboveViewport = unreadRect.bottom < containerRect.top + 20;
        setShowJumpToUnread(isAboveViewport);
      }
    } else {
      setShowJumpToUnread(false);
    }
  };

  const handleJumpToFirstUnread = () => {
    setHasReachedUnread(true);
    setShowJumpToUnread(false);
    scrollToFirstUnread(true);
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

  useBodyScrollLock(isOpen);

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
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, candidates.length]);

  useEffect(() => {
    if (!isOpen) {
      setViewport(null);
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    let maxHeight = window.innerHeight;
    const syncViewport = () => {
      if (vv.height > maxHeight) maxHeight = vv.height;
      // Avoid stale maxHeight after orientation change.
      if (window.innerHeight > maxHeight || Math.abs(window.innerWidth - vv.width) > 120) {
        maxHeight = Math.max(window.innerHeight, vv.height);
      }
      const keyboardOpen = maxHeight - vv.height > 120;
      setViewport({
        top: Math.max(0, Math.round(vv.offsetTop)),
        height: Math.round(vv.height),
        keyboardOpen,
      });
    };
    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
    };
  }, [isOpen]);

  // Keep the latest message visible above the composer when the iOS keyboard opens or images finish loading.
  useEffect(() => {
    if (!isOpen) return;
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl || !contentEl || typeof ResizeObserver === 'undefined') return;
    const keepPinned = () => {
      if (hasInitiallyScrolledRef.current && isNearBottomRef.current) {
        scrollToBottom(false);
        handleScroll();
      }
    };
    const ro = new ResizeObserver(keepPinned);
    ro.observe(scrollEl);
    ro.observe(contentEl);
    return () => ro.disconnect();
  }, [isOpen, unreadCount, hasReachedUnread]);

  React.useLayoutEffect(() => {
    if (!isOpen) {
      hasInitiallyScrolledRef.current = false;
      setShowJumpToUnread(false);
      setHasReachedUnread(false);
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
    if (!isOpen || !viewport || !hasInitiallyScrolledRef.current || !isNearBottomRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      scrollToBottom(false);
      handleScroll();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, viewport?.height, viewport?.top]);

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
      isNearBottomRef.current = true;
      hasInitiallyScrolledRef.current = true;
      scrollToBottom(true);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    } catch (err) {
      setDraftText(cleanText);
      setSendError(err instanceof Error ? err.message : '发送失败，请重试');
    } finally {
      setIsSending(false);
    }
  };

  const canSend = draftText.trim().length > 0 && !isSending;

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fs-exclude fixed inset-x-0 top-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
          style={
            viewport
              ? { top: `${viewport.top}px`, height: `${viewport.height}px` }
              : { bottom: 0 }
          }
          data-private="chat"
          role="dialog"
          aria-modal="true"
          aria-label={`与 ${partner.username} 聊天`}
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.18 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px] touch-none"
          />

          {/* Chat Sheet / Modal */}
          <motion.div
            initial={{ y: prefersReducedMotion ? 0 : '100%', opacity: prefersReducedMotion ? 1 : 0.9 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: prefersReducedMotion ? 0 : '100%', opacity: prefersReducedMotion ? 1 : 0.9 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 420, damping: 38, mass: 0.9 }
            }
            className={`relative z-10 w-full sm:max-w-lg ${
              viewport?.keyboardOpen
                ? 'h-[calc(100%-6px)] sm:h-[680px]'
                : 'h-[88dvh] max-h-full sm:h-[680px]'
            } sm:max-h-[86dvh] bg-[#1a1a22] rounded-t-3xl sm:rounded-3xl border border-white/10 shadow-2xl overflow-hidden flex flex-col`}
          >
            {/* Mobile Drag Handle */}
            <div className="sm:hidden pt-2 pb-0.5 flex justify-center bg-[#1a1a22] shrink-0 touch-none">
              <div className="w-9 h-1 rounded-full bg-white/20" />
            </div>

            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#1a1a22] border-b border-white/10 shrink-0 touch-none">
              <div className="flex items-center gap-2.5 min-w-0">
                {partner.avatar ? (
                  <img
                    src={partner.avatar}
                    alt={partner.username}
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-full object-cover ring-1 ring-white/20 shrink-0"
                  />
                ) : (
                  <IosUserIcon className="w-9 h-9 text-slate-400 shrink-0" />
                )}
                <div className="text-[16px] font-semibold text-[#fbfbfa] truncate">
                  {partner.username}
                </div>
              </div>

              {onPreviewDaily && (
                <button type="button" onClick={previewDaily} disabled={previewing}
                  className="ml-auto shrink-0 min-h-[44px] px-2 text-sm font-medium text-emerald-300 disabled:opacity-60">
                  {previewing ? '生成中…' : preview ? '重新预览' : '预览日报'}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭聊天"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-300 active:bg-white/10 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Messages Feed */}
            <div className="relative flex-1 min-h-0 overflow-hidden">
              <div
                ref={scrollRef}
                onScroll={handleScroll}
                className="no-scrollbar h-full overflow-y-auto overscroll-contain touch-pan-y px-3.5 sm:px-4"
              >
                <div ref={contentRef} className="pt-4 pb-5 space-y-3">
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
                  <div className="pointer-events-none absolute right-3 bottom-3 z-20 flex flex-col items-end">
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
                )}
              </AnimatePresence>
            </div>

            {/* Composer */}
            <div className={`bg-[#1a1a22] border-t border-white/10 px-3 sm:px-4 pt-2.5 ${
              viewport?.keyboardOpen ? 'pb-2.5' : 'pb-[var(--safe-bottom-compact)]'
            } sm:pb-3 space-y-2 shrink-0 touch-none`}>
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
              <form onSubmit={handleSubmit} className="flex items-end gap-2">
                <textarea
                  ref={inputRef}
                  rows={1}
                  maxLength={500}
                  value={draftText}
                  onChange={e => {
                    setDraftText(e.target.value);
                    setCaret(e.target.selectionStart ?? e.target.value.length);
                    setPicking(true);
                  }}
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
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
