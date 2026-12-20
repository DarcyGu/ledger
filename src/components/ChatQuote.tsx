import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Quote, X } from 'lucide-react';
import type { ChatMessage, ChatQuote } from '../types/expense';
import { attachmentUrl } from '../utils/chatMedia';
import { makeChatQuote } from '../utils/chatQuote';
import { useHold, type ChatMediaController } from './ChatMedia';

export function MentionAvatar({ name, onMention, children }: {
  name: string; onMention: () => void; children: React.ReactNode;
}) {
  const hold = useHold(onMention);
  return <button type="button" {...hold} aria-label={'长按提及' + name}
    className="flex shrink-0 select-none [-webkit-touch-callout:none] [&_img]:pointer-events-none"
    onKeyDown={e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onMention(); }
    }}>
    {children}
  </button>;
}

export function QuoteSnippet({ quote }: { quote: ChatQuote }) {
  return <>
    {quote.media && quote.media.kind !== 'voice' &&
      <img src={attachmentUrl(quote.media.id, true)} alt="" loading="lazy" className="size-8 rounded-md object-cover shrink-0" />}
    <span className="min-w-0 break-words line-clamp-2 leading-5">
      <span className="font-medium text-slate-300">{quote.senderName}：</span>{quote.text}
    </span>
  </>;
}

export function QuotedMessage({ quote, jump }: { quote: ChatQuote; jump: (id: string) => boolean }) {
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    if (!expanded) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); setExpanded(false); }
    };
    document.addEventListener('keydown', close, true);
    return () => document.removeEventListener('keydown', close, true);
  }, [expanded]);
  return <>
    <button type="button" onClick={() => { if (!jump(quote.id)) setExpanded(true); }}
      aria-label={'查看引用 ' + quote.senderName + '：' + quote.text}
      className="flex items-center gap-2 max-w-full bg-white/[.07] hover:bg-white/10 text-slate-400 text-[13px] rounded-xl px-3 py-2 text-left">
      <QuoteSnippet quote={quote} />
    </button>
    {expanded && createPortal(
      <div className="fs-exclude fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-5" data-private="chat" onClick={() => setExpanded(false)}>
        <div role="dialog" aria-label="引用原文" className="w-full max-w-md rounded-2xl bg-[#292932] text-white p-4" onClick={e => e.stopPropagation()}>
          <div className="flex items-center justify-between gap-2 text-sm text-slate-300">
            <span className="truncate">{quote.senderName} · {new Date(quote.createdAt).toLocaleString()}</span>
            <button type="button" aria-label="关闭" onClick={() => setExpanded(false)} className="grid size-9 place-items-center"><X size={18} /></button>
          </div>
          <div className="max-h-[60dvh] overflow-auto whitespace-pre-wrap break-words select-text">
            {quote.media && quote.media.kind !== 'voice' &&
              <img src={attachmentUrl(quote.media.id)} className="max-h-[36dvh] rounded-lg mb-2" alt="" />}
            {quote.media?.kind === 'voice' && <audio controls src={attachmentUrl(quote.media.id)} className="max-w-full" />}
            {quote.text}
          </div>
        </div>
      </div>, document.body)}
  </>;
}

export function MessagePress({ message, children, className, onQuote, ui }: {
  message: ChatMessage;
  children: React.ReactNode;
  className?: string;
  onQuote?: (message: ChatMessage) => void;
  ui: ChatMediaController;
}) {
  const bubble = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(false);
  const hold = useHold(() => setSelected(true));
  const feed = selected ? bubble.current?.closest('[data-chat-feed]') : null;
  useLayoutEffect(() => {
    const target = bubble.current, popover = menu.current;
    if (!feed || !target || !popover) return;
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(target);
    selection?.removeAllRanges();
    selection?.addRange(range);
    const place = () => {
      const bounds = feed.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      const width = popover.offsetWidth, height = popover.offsetHeight;
      const x = rect.left - bounds.left + (rect.width - width) / 2;
      const above = rect.top - bounds.top - height - 9;
      const y = above >= 6 ? above : Math.min(rect.bottom - bounds.top + 9, bounds.height - height - 6);
      popover.style.left = Math.max(8, Math.min(x, bounds.width - width - 8)) + 'px';
      popover.style.top = Math.max(6, y) + 'px';
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(feed);
    const close = () => setSelected(false);
    const outside = (e: PointerEvent) => { if (!popover.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    feed.addEventListener('scroll', close);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
      feed.removeEventListener('scroll', close);
      if (selection?.anchorNode && target.contains(selection.anchorNode)) selection.removeAllRanges();
    };
  }, [feed]);

  const copy = async () => {
    try {
      const text = message.text && !message.share && !message.petBatch
        ? message.text : makeChatQuote(message).text;
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else if (!document.execCommand('copy')) throw Error();
      ui.showSuccess('已复制');
    } catch {
      ui.showError('复制失败，请重试');
    }
    setSelected(false);
  };
  return <>
    <div ref={bubble} {...hold} className={`${className ?? ''} [-webkit-touch-callout:none] ${selected
      ? 'select-text selection:bg-emerald-200 selection:text-slate-950' : 'select-none'}`}
      onKeyDown={e => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); setSelected(true); } }}
      tabIndex={0} aria-haspopup="menu" aria-expanded={selected}>
      {children}
    </div>
    {feed?.parentElement && createPortal(
      <div ref={menu} role="menu" aria-label="消息操作" onPointerDown={e => e.preventDefault()}
        onClick={e => e.stopPropagation()}
        className="absolute z-30 flex items-center rounded-xl bg-[#363640] text-white shadow-lg ring-1 ring-white/10 text-sm divide-x divide-white/10">
        {onQuote && <button type="button" role="menuitem" onClick={() => { setSelected(false); onQuote(message); }}
          className="flex items-center justify-center gap-1.5 h-11 px-4"><Quote size={15} />引用</button>}
        <button type="button" role="menuitem" onClick={copy} className="flex items-center justify-center gap-1.5 h-11 px-4">
          <Copy size={15} />复制
        </button>
      </div>, feed.parentElement)}
  </>;
}
