import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2, Pause, RotateCw, Volume2, X } from 'lucide-react';
import { chatMediaApi } from '../api/client';
import { attachmentUrl, uploadAttachment } from '../utils/chatMedia';
import { mediaLabel, type ChatMedia, type MediaLibrary, type OutgoingMedia } from '../types/chatMedia';
import type { ChatMessage } from '../types/expense';
import { useToast } from './BottomToast';

export type Panel = 'plus' | 'stickers' | 'voice' | null;
type Action = { type: 'photo' | 'remove'; media: ChatMedia }
  | { type: 'menu'; media: ChatMedia; message: ChatMessage };
const messageOf = (e: unknown) => e instanceof Error ? e.message : '操作失败，请重试';

export function useChatMedia(partnerId: string, token: string | null | undefined, hasVoice: boolean) {
  const [panel, setPanel] = useState<Panel>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [library, setLibrary] = useState<MediaLibrary | null>(null);
  const [transcripts, setTranscripts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [playing, setPlaying] = useState('');
  const audio = useRef<HTMLAudioElement | null>(null);
  const heard = useRef(new Set<string>());
  const { toast, showError, showSuccess } = useToast();
  const api = useCallback(<T,>(payload: Record<string, unknown>) =>
    chatMediaApi<T>({ ...payload, partnerId }, token), [partnerId, token]);
  const [loadFailed, setLoadFailed] = useState(false);
  const reload = useCallback(() => {
    setLoadFailed(false);
    void api<MediaLibrary>({ action: 'state' }).then(state => {
      state.played.forEach(id => heard.current.add(id));
      setLibrary({ ...state, played: Array.from(heard.current) });
    }).catch(() => setLoadFailed(true));
  }, [api]);
  const needsLibrary = panel === 'stickers' || hasVoice;
  useEffect(() => { if (needsLibrary && !library) reload(); }, [needsLibrary, reload, !!library]);

  const stop = useCallback(() => {
    audio.current?.pause();
    audio.current = null;
    setPlaying('');
  }, []);
  useEffect(() => {
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      audio.current?.pause();
      audio.current = null;
    };
  }, [stop]);

  function play(media: ChatMedia, mine: boolean) {
    if (playing === media.id) {
      audio.current?.pause();
      setPlaying('');
      return;
    }
    const url = attachmentUrl(media.id);
    const player = audio.current?.getAttribute('src') === url ? audio.current : new Audio(url);
    if (player !== audio.current) stop();
    audio.current = player;
    setPlaying(media.id);
    player.onended = () => { if (player === audio.current) stop(); };
    player.onplaying = () => {
      if (player !== audio.current || mine || heard.current.has(media.id)) return;
      heard.current.add(media.id);
      setLibrary(prev => prev && { ...prev, played: [...prev.played, media.id] });
      void api({ action: 'played', id: media.id }).catch(() => showError('播放记录同步失败'));
    };
    const failed = () => {
      if (player !== audio.current) return;
      stop();
      showError('语音无法播放，请重试');
    };
    player.onerror = failed;
    void player.play().catch(e => { if (e.name !== 'AbortError') failed(); });
  }

  async function favorite(input: OutgoingMedia) {
    setBusy('favorite');
    try {
      const uploaded = await uploadAttachment(input, partnerId, token);
      const { media } = await api<{ media: ChatMedia }>({ action: 'favorite', id: uploaded.id });
      setLibrary(prev => prev && { ...prev, stickers: [media, ...prev.stickers.filter(m => m.id !== media.id)] });
      showSuccess('已添加到表情');
      return true;
    } catch (e) {
      showError(messageOf(e));
      return false;
    } finally { setBusy(''); }
  }

  async function move(id: string, before: string) {
    if (!library || id === before || busy) return;
    const stickers = [...library.stickers];
    const from = stickers.findIndex(m => m.id === id);
    const to = stickers.findIndex(m => m.id === before);
    if (from < 0 || to < 0) return;
    stickers.splice(to, 0, ...stickers.splice(from, 1));
    setBusy('move');
    try {
      await api({ action: 'move', id, before });
      setLibrary(prev => prev && { ...prev, stickers });
    } catch (e) { showError(messageOf(e)); }
    finally { setBusy(''); }
  }

  async function perform(name: 'favorite' | 'remove' | 'transcribe', media: ChatMedia) {
    setAction(null);
    if (name === 'favorite') return favorite({ media });
    const id = media.id;
    setBusy(id);
    try {
      if (name === 'remove') {
        await api({ action: name, id });
        setLibrary(prev => prev && { ...prev, stickers: prev.stickers.filter(m => m.id !== id) });
      } else {
        const { text } = await api<{ text: string }>({ action: name, id });
        setTranscripts(prev => ({ ...prev, [id]: text }));
      }
    } catch (e) { showError(messageOf(e)); }
    finally { setBusy(''); }
  }
  return { panel, setPanel, action, setAction, library, busy, playing, stop, play, transcripts,
    favorite, perform, move, loadFailed, reload, toast, showError, showSuccess };
}
export type ChatMediaController = ReturnType<typeof useChatMedia>;

export function useHold(hold: () => void) {
  const timer = useRef<number | undefined>(undefined);
  const start = useRef([0, 0]);
  const held = useRef(false);
  const clear = () => window.clearTimeout(timer.current);
  useEffect(() => clear, []);
  return {
    onPointerDown(e: React.PointerEvent) {
      clear();
      held.current = false;
      start.current = [e.clientX, e.clientY];
      timer.current = window.setTimeout(() => { held.current = true; hold(); }, 480);
    },
    onPointerMove(e: React.PointerEvent) {
      if (Math.hypot(e.clientX - start.current[0], e.clientY - start.current[1]) > 9) clear();
    },
    onPointerUp: clear, onPointerCancel: clear, onPointerLeave: clear,
    onContextMenu(e: React.MouseEvent) {
      e.preventDefault();
      clear();
      if (!held.current) hold();
      held.current = true;
    },
    onClickCapture(e: React.MouseEvent) {
      if (held.current) { e.preventDefault(); e.stopPropagation(); }
    },
  };
}

function useFileUrl(file?: Blob) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!file) return;
    const local = URL.createObjectURL(file);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [file]);
  return url;
}

export function MediaBubble({ msg, ui, retry }: {
  msg: ChatMessage; ui: ChatMediaController; retry?: (id: string) => void;
}) {
  const media = msg.media!;
  const voice = media.kind === 'voice', sticker = media.kind === 'sticker';
  const playing = ui.playing === media.id;
  const [bad, setBad] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const local = useFileUrl(msg.localFile);
  const hold = useHold(() => { if (!msg.deliveryStatus) ui.setAction({ type: 'menu', media, message: msg }); });
  const caption = ui.transcripts[media.id];
  const ratio = (media.width || 1) / (media.height || 1);
  const src = msg.localFile ? local : attachmentUrl(media.id, true) + (attempt ? '&retry=' + attempt : '');
  return <>
    <div className="flex items-center gap-2 max-w-full">
      {msg.deliveryStatus === 'failed' && msg.operationId &&
        <button type="button" aria-label="重发附件" title={msg.sendError} onClick={() => retry?.(msg.operationId!)}
          className="size-8 grid place-items-center shrink-0 text-white bg-rose-500 rounded-full"><RotateCw size={16} /></button>}
      {msg.deliveryStatus === 'sending' && <span className="flex items-center gap-1 text-[11px] text-slate-400 tabular-nums">
        <Loader2 size={15} className="animate-spin" />{msg.uploadProgress ? msg.uploadProgress + '%' : null}
      </span>}
      <button type="button" disabled={!!msg.deliveryStatus} {...hold}
        onClick={() => {
          if (voice) ui.play(media, msg.isMine);
          else if (bad) { setBad(false); setAttempt(n => n + 1); }
          else ui.setAction({ type: 'photo', media });
        }}
        aria-label={voice ? (playing ? '暂停' : '播放') + media.seconds + '秒语音' : '查看' + mediaLabel[media.kind]}
        className={`select-none [-webkit-touch-callout:none] overflow-hidden max-w-full ${voice
          ? 'min-h-11 px-3.5 flex items-center gap-2 rounded-2xl ' + (msg.isMine ? 'bg-emerald-500 text-white rounded-tr-sm flex-row-reverse' : 'bg-[#fbfbfa] text-slate-900 rounded-tl-sm')
          : sticker ? 'rounded-lg' : 'rounded-2xl bg-white/5'}`}
        style={voice ? { width: Math.min(238, 108 + (media.seconds || 1) * 2.5) } : {
          width: Math.max(70, Math.min(sticker ? 115 : 210, ratio * (sticker ? 130 : 270))), aspectRatio: Math.min(3, Math.max(0.45, ratio)),
        }}>
        {voice ? <>
          {playing ? <Pause size={18} fill="currentColor" /> : <Volume2 size={19} className={msg.isMine ? 'rotate-180' : ''} />}
          <span className="text-[15px] tabular-nums">{media.seconds}″</span>
          {playing && <span className="flex gap-0.5 items-center">{[6, 13, 9, 15].map(h =>
            <i key={h} className="w-0.5 bg-current rounded-full animate-pulse" style={{ height: h, animationDelay: h * 60 + 'ms' }} />)}</span>}
        </> : bad ? <span className="text-xs text-slate-400">点按重试</span> :
          src && <img loading="lazy" src={src} draggable={false} onError={() => setBad(true)} alt={mediaLabel[media.kind]}
            className={`size-full pointer-events-none ${sticker ? 'object-contain' : 'object-cover'}`} />}
      </button>
      {voice && !msg.isMine && ui.library && !ui.library.played.includes(media.id) &&
        <span className="size-2 bg-rose-500 rounded-full" aria-label="未播放" />}
    </div>
    {voice && (ui.busy === media.id || caption) &&
      <div className="text-sm text-slate-100 bg-white/10 px-3 py-2 rounded-xl whitespace-pre-wrap break-words">
        {caption || '正在转文字…'}
      </div>}
  </>;
}

function PhotoViewer({ media, close }: { media: ChatMedia; close: () => void }) {
  const [zoom, setZoom] = useState(false);
  const [bad, setBad] = useState(false);
  const src = attachmentUrl(media.id);
  return <div role="dialog" aria-label="查看大图" className="fixed inset-0 z-50 bg-black flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] select-none [-webkit-user-select:none] [-webkit-touch-callout:none]">
    <div className="flex justify-between items-center px-3 py-2 text-white">
      <button type="button" aria-label="关闭大图" className="p-3" onClick={close}><X /></button>
      <a aria-label="保存图片" className="p-3" href={src} download={'照片.' + media.mime.split('/')[1]}><Download /></a>
    </div>
    <div className="flex-1 min-h-0 overflow-auto overscroll-contain touch-auto">
      {bad ? <div className="text-slate-400 text-center">图片加载失败</div> :
        <img src={src} alt="聊天大图" onClick={() => setZoom(v => !v)} onError={() => setBad(true)}
          className={zoom ? 'w-[200%] max-w-none' : 'size-full object-contain cursor-zoom-in'} />}
    </div>
  </div>;
}

export function MediaActions({ ui, onQuote }: { ui: ChatMediaController; onQuote: (message: ChatMessage) => void }) {
  const action = ui.action;
  if (!action) return null;
  const { type, media } = action;
  const close = () => ui.setAction(null);
  const remove = type === 'remove', voice = media.kind === 'voice';
  return createPortal(type === 'photo' ? <PhotoViewer media={media} close={close} /> : (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-end justify-center select-none [-webkit-user-select:none] [-webkit-touch-callout:none]" onClick={close}>
      <div role="dialog" aria-label="附件操作" onClick={e => e.stopPropagation()}
        className="w-full max-w-lg p-3 pb-[max(env(safe-area-inset-bottom),14px)] text-[16px] text-white space-y-2">
        <div className="rounded-2xl overflow-hidden bg-[#2b2b36] text-center divide-y divide-white/10">
          {action.type === 'menu' && <button type="button" className="w-full py-4" onClick={() => {
            close();
            onQuote(action.message);
          }}>引用</button>}
          {voice && <p className="p-3 text-xs text-slate-400">转写结果仅你可见</p>}
          {remove && <p className="p-3 text-xs text-slate-400">移除收藏后，聊天记录里的表情仍然保留。</p>}
          <button type="button" className={`w-full py-4 ${remove ? 'text-rose-400' : ''}`} disabled={!!ui.busy}
            onClick={() => void ui.perform(remove ? 'remove' : voice ? 'transcribe' : 'favorite', media)}>
            {remove ? '从表情中移除' : voice ? '转文字' : '添加到表情'}
          </button>
          {!voice && !remove && <a className="block w-full py-4" href={attachmentUrl(media.id)}
            download={'照片.' + media.mime.split('/')[1]}>保存图片</a>}
        </div>
        <button type="button" onClick={close} className="w-full py-4 rounded-2xl bg-[#2b2b36]">取消</button>
      </div>
    </div>), document.body);
}
