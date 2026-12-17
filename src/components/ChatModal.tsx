import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Send, X } from 'lucide-react';
import type { DailyPreview } from '../api/client';
import type { ChatMessage, PartnerInfo } from '../types/expense';
import { IosUserIcon } from './IosIcons';
import { LedgerShareCard } from './LedgerShareCard';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

interface ChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  isLoading: boolean;
  myAvatar: string | null;
  partner: PartnerInfo;
  onPreviewDaily?: () => Promise<DailyPreview>;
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
  onPreviewDaily,
  onSendMessage,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [draftText, setDraftText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [preview, setPreview] = useState<DailyPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const previewRun = useRef(0);
  // Keep the temporary bubble out of the app's chat history and read receipts.
  const visibleMessages = preview ? [...messages, preview.message] : messages;

  const previewDaily = async () => {
    if (!onPreviewDaily || previewing) return;
    const run = ++previewRun.current;
    setPreviewing(true);
    setSendError(null);
    try {
      const result = await onPreviewDaily();
      if (previewRun.current === run) setPreview(result);
    } catch (error) {
      if (previewRun.current === run) setSendError(error instanceof Error ? error.message : '日报预览失败');
    } finally {
      if (previewRun.current === run) setPreviewing(false);
    }
  };

  useBodyScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) {
      previewRun.current++;
      setPreview(null);
      setPreviewing(false);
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
  }, [isOpen, messages.length, preview]);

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
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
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
            className="relative z-10 w-full sm:max-w-lg h-[88vh] sm:h-[680px] sm:max-h-[86vh] bg-[#1a1a22] rounded-t-3xl sm:rounded-3xl border border-white/10 shadow-2xl overflow-hidden flex flex-col"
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
            <div
              ref={scrollRef}
              className="flex-1 overflow-y-auto overscroll-contain touch-pan-y px-3.5 sm:px-4 py-4 space-y-3"
            >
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
                    <div key={msg.id} className="space-y-2">
                      {preview?.message === msg ? (
                        <div role="status" className="text-center text-xs text-emerald-300 py-1">
                          {preview.day.slice(5).replace('-', '/')} · 仅自己可见 · {
                            preview.source === 'gemini' ? 'Gemini' : preview.source === 'empty' ? '双方未记账' : '备用文案'
                          }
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
                          <svg
                            role="img"
                            aria-label="暹罗猫"
                            viewBox="2 -48 486 486"
                            className="w-8 h-8 shrink-0 mt-0.5 rounded-full bg-[#fff0dd] overflow-hidden"
                          >
                            <image href="/assets/siamese/seal-point.png" width="512" height="768" />
                          </svg>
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

                          {msg.text && (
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
                    </div>
                  );
                })
              )}
            </div>

            {/* Composer */}
            <div className="bg-[#1a1a22] border-t border-white/10 px-3 sm:px-4 pt-2.5 pb-[var(--safe-bottom-compact)] sm:pb-3 space-y-2 shrink-0 touch-none">
              {sendError && (
                <div className="text-xs text-rose-400 px-1">{sendError}</div>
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
                  className="flex-1 min-w-0 min-h-[44px] px-4 rounded-2xl bg-[#fbfbfa] text-[16px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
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
