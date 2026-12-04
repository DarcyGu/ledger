import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Send, X } from 'lucide-react';
import type { ChatMessage, PartnerInfo } from '../types/expense';
import { useModalViewport } from '../hooks/useVisualViewportStyle';
import { IosUserIcon } from './IosIcons';
import { LedgerShareCard } from './LedgerShareCard';

interface ChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  isLoading: boolean;
  myAvatar: string | null;
  partner: PartnerInfo;
  onSendMessage: (payload: { text: string }) => Promise<void>;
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

export const ChatModal: React.FC<ChatModalProps> = ({
  isOpen,
  onClose,
  messages,
  isLoading,
  myAvatar,
  partner,
  onSendMessage,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const { containerRef, viewportStyle, isKeyboardOpen } = useModalViewport(isOpen);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [draftText, setDraftText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSendError(null);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const el = scrollRef.current;
    if (!el) return;
    const timer = window.setTimeout(() => {
      el.scrollTop = el.scrollHeight;
    }, 30);
    return () => window.clearTimeout(timer);
  }, [isOpen, messages.length, viewportStyle?.height]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSending) return;
    const cleanText = draftText.trim();
    if (!cleanText) return;

    setIsSending(true);
    setSendError(null);
    setDraftText('');
    try {
      await onSendMessage({ text: cleanText });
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
          className="fixed inset-0 z-50"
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
            className="fixed inset-0 bg-slate-950/35 backdrop-blur-[2px]"
          />

          {/* Viewport-Bounded Positioning Layer */}
          <div
            ref={containerRef}
            style={viewportStyle}
            onClick={(e) => {
              if (e.target === e.currentTarget) onClose();
            }}
            className={`fixed inset-x-0 top-0 h-dvh z-10 flex flex-col items-center pt-[max(env(safe-area-inset-top),16px)] sm:p-4 ${
              isKeyboardOpen ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden'
            }`}
          >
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
              className={`mt-auto sm:my-auto shrink-0 relative w-full sm:max-w-lg ${
                isKeyboardOpen
                  ? 'h-[86dvh] sm:h-[680px]'
                  : 'h-[min(86dvh,100%)] sm:h-[min(680px,100%)] max-h-full'
              } bg-[#F7F8FA] rounded-t-3xl sm:rounded-2xl border border-slate-200/80 shadow-2xl overflow-hidden flex flex-col`}
            >
              {/* Mobile Drag Handle */}
              <div className="sm:hidden pt-2 pb-0.5 flex justify-center bg-white shrink-0">
                <div className="w-9 h-1 rounded-full bg-slate-200" />
              </div>

            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 bg-white border-b border-slate-200/80 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                {partner.avatar ? (
                  <img
                    src={partner.avatar}
                    alt={partner.username}
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-full object-cover ring-1 ring-slate-200/80 shrink-0"
                  />
                ) : (
                  <IosUserIcon className="w-9 h-9 text-slate-400 shrink-0" />
                )}
                <div className="text-[16px] font-semibold text-slate-900 truncate">
                  {partner.username}
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="关闭聊天"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-500 active:bg-slate-100 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Messages Feed */}
            <div
              ref={scrollRef}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 sm:px-4 py-4 flex flex-col"
            >
              <div className={isKeyboardOpen ? 'mt-auto space-y-3' : 'space-y-3'}>
                {isLoading && messages.length === 0 ? (
                  <div className="py-16 text-center text-xs text-slate-400">
                    正在加载消息...
                  </div>
                ) : (
                messages.map((msg, idx) => {
                  const prevMsg = idx > 0 ? messages[idx - 1] : null;
                  const showTimestamp =
                    !prevMsg ||
                    new Date(msg.createdAt).getTime() -
                      new Date(prevMsg.createdAt).getTime() >
                      5 * 60 * 1000;
                  const avatarSrc = msg.isMine ? myAvatar : (partner.avatar ?? msg.senderAvatar);

                  return (
                    <div key={msg.id} className="space-y-2">
                      {showTimestamp && (
                        <div className="text-center text-[11px] font-num text-slate-400 py-1">
                          {formatMessageTime(msg.createdAt)}
                        </div>
                      )}

                      <div
                        className={`flex items-start gap-2.5 ${
                          msg.isMine ? 'flex-row-reverse' : 'flex-row'
                        }`}
                      >
                        {avatarSrc ? (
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
                          {msg.share && <LedgerShareCard share={msg.share} />}

                          {msg.text && (
                            <div
                              className={`px-3.5 py-2.5 rounded-2xl text-[15px] leading-relaxed break-words whitespace-pre-wrap select-text ${
                                msg.isMine
                                  ? 'bg-emerald-500 text-white rounded-tr-sm'
                                  : 'bg-white text-slate-800 border border-slate-200/80 rounded-tl-sm'
                              }`}
                            >
                              {msg.text}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
                )}
              </div>
            </div>

            {/* Composer */}
            <div className="bg-white border-t border-slate-200/80 px-3 sm:px-4 pt-2.5 pb-[var(--safe-bottom-compact)] sm:pb-3 space-y-2 shrink-0">
              {sendError && (
                <div className="text-xs text-rose-600 px-1">{sendError}</div>
              )}

              <form onSubmit={handleSubmit} className="flex items-center gap-2">
                <input
                  ref={inputRef}
                  type="text"
                  maxLength={500}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  placeholder="发消息..."
                  aria-label="聊天消息输入框"
                  className="flex-1 min-w-0 min-h-[44px] px-4 rounded-2xl bg-slate-100 text-[16px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-slate-50 focus:ring-2 focus:ring-emerald-500/40"
                />

                <button
                  type="submit"
                  disabled={!canSend}
                  aria-label="发送消息"
                  className="min-h-[44px] px-4 rounded-2xl bg-emerald-500 text-white text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:opacity-85 disabled:opacity-40"
                >
                  <Send className="w-4 h-4" />
                  <span>发送</span>
                </button>
              </form>
            </div>
            </motion.div>
          </div>
        </div>
      )}
    </AnimatePresence>
  );
};
