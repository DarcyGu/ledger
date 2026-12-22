import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2, Pause, RotateCw, Volume2, X } from 'lucide-react';
import { chatMediaApi } from '../api/client';
import { attachmentUrl, uploadAttachment } from '../utils/chatMedia';
import { loadCachedImageBlob } from '../utils/chatImageCache';
import { useCachedImageUrl } from '../hooks/useCachedImageUrl';
import { mediaLabel, type ChatMedia, type MediaLibrary, type OutgoingMedia } from '../types/chatMedia';
import type { ChatMessage } from '../types/expense';
import { useToast } from './BottomToast';

export type Panel = 'plus' | 'stickers' | 'voice' | null;
type Action =
  | { type: 'photo'; media: ChatMedia }
  | { type: 'remove'; media: ChatMedia }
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
  const [imgError, setImgError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const local = useFileUrl(msg.localFile);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const hold = useHold(() => { if (!msg.deliveryStatus) ui.setAction({ type: 'menu', media, message: msg }); });
  const caption = ui.transcripts[media.id];
  const ratio = (media.width || 1) / (media.height || 1);
  const remoteUrl = !voice && !msg.localFile ? attachmentUrl(media.id, !sticker) : null;
  const cached = useCachedImageUrl(remoteUrl, { attempt, lazyRef: buttonRef });
  const src = msg.localFile ? local : cached.src;
  const bad = imgError || cached.failed;
  return <>
    <div className="flex items-center gap-2 max-w-full">
      {msg.deliveryStatus === 'failed' && msg.operationId &&
        <button type="button" aria-label="重发附件" title={msg.sendError} onClick={() => retry?.(msg.operationId!)}
          className="size-8 grid place-items-center shrink-0 text-white bg-rose-500 rounded-full"><RotateCw size={16} /></button>}
      {msg.deliveryStatus === 'sending' && <span className="flex items-center gap-1 text-[11px] text-slate-400 tabular-nums">
        <Loader2 size={15} className="animate-spin" />{msg.uploadProgress ? msg.uploadProgress + '%' : null}
      </span>}
      <button ref={buttonRef} type="button" disabled={!!msg.deliveryStatus} {...hold}
        onClick={() => {
          if (voice) ui.play(media, msg.isMine);
          else if (bad) { setImgError(false); setAttempt(n => n + 1); }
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
          src && <img src={src} draggable={false} onError={() => setImgError(true)} alt={mediaLabel[media.kind]}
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

function photoFilename(mime: string): string {
  const raw = (mime.split('/')[1] || 'jpg').toLowerCase().split(';')[0];
  const ext = raw === 'jpeg' ? 'jpg' : raw.replace(/[^a-z0-9]/g, '') || 'jpg';
  return `照片.${ext}`;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function canShareFile(file: File): boolean {
  try {
    return typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      Boolean(navigator.canShare?.({ files: [file] }));
  } catch {
    return false;
  }
}

function usePhotoSaver(media: ChatMedia, onError: (msg: string) => void) {
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<File | null>(null);
  const loadingRef = useRef<Promise<File> | null>(null);
  const src = attachmentUrl(media.id);

  const loadFile = useCallback(async (): Promise<File> => {
    if (fileRef.current) return fileRef.current;
    if (!loadingRef.current) {
      loadingRef.current = loadCachedImageBlob(src)
        .then(blob => {
          const mime = blob.type || media.mime || 'image/jpeg';
          const file = new File([blob], photoFilename(mime), { type: mime });
          fileRef.current = file;
          return file;
        })
        .finally(() => {
          loadingRef.current = null;
        });
    }
    return loadingRef.current;
  }, [media, src]);

  useEffect(() => {
    fileRef.current = null;
    loadingRef.current = null;
    if (media.kind === 'voice') return;
    void loadFile().catch(() => {});
  }, [media.id, media.kind, loadFile]);

  const save = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    try {
      const cached = fileRef.current;
      const file = cached ?? await loadFile();
      if (canShareFile(file)) {
        try {
          await navigator.share({ files: [file] });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (!cached && err instanceof DOMException && err.name === 'NotAllowedError') {
            onError('图片已准备好，请再点一次保存');
            return;
          }
          downloadBlob(file, file.name);
        }
        return;
      }
      downloadBlob(file, file.name);
    } catch {
      onError('保存失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  }, [loadFile, onError, saving]);

  return { save, saving };
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const PHOTO_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

function rubberBand(value: number, min: number, max: number, factor = 0.3): number {
  if (value < min) return min + (value - min) * factor;
  if (value > max) return max + (value - max) * factor;
  return value;
}

function PhotoViewer({ media, close, onError }: { media: ChatMedia; close: () => void; onError: (msg: string) => void }) {
  const [imgError, setImgError] = useState(false);
  const src = attachmentUrl(media.id);
  const cached = useCachedImageUrl(src);
  const bad = imgError || cached.failed;
  const displaySrc = cached.src;
  const { save, saving } = usePhotoSaver(media, onError);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    const stage = stageRef.current;
    const img = imgRef.current;
    const root = rootRef.current;
    if (!stage || !img || !root || bad || !displaySrc) return;

    let state = { scale: 1, x: 0, y: 0 };
    let naturalW = media.width || 1;
    let naturalH = media.height || 1;
    let momentumRaf = 0;
    let closeTimer = 0;
    let dismissing = false;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let lastTouchEndTime = 0;
    let singleTapTimer = 0;
    let tapStart: { x: number; y: number; time: number; moved: boolean } | null = null;
    const clearSingleTap = () => {
      if (singleTapTimer) {
        window.clearTimeout(singleTapTimer);
        singleTapTimer = 0;
      }
    };

    type Gesture =
      | {
          mode: 'pinch';
          startDist: number;
          startScale: number;
          startX: number;
          startY: number;
          startFx: number;
          startFy: number;
        }
      | {
          mode: 'pan';
          startX: number;
          startY: number;
          lastX: number;
          lastY: number;
          lastTime: number;
          vx: number;
          vy: number;
          baseX: number;
          baseY: number;
        }
      | {
          mode: 'dismiss';
          startX: number;
          startY: number;
          lastY: number;
          lastTime: number;
          vy: number;
        }
      | {
          mode: 'undecided';
          startX: number;
          startY: number;
          lastX: number;
          lastY: number;
          lastTime: number;
        };
    let gesture: Gesture | null = null;

    const getBox = () => {
      const rect = stage.getBoundingClientRect();
      const cw = rect.width || window.innerWidth || 390;
      const ch = rect.height || window.innerHeight || 600;
      const imgRatio = naturalW / Math.max(1, naturalH);
      const boxRatio = cw / Math.max(1, ch);
      const fitW = imgRatio > boxRatio ? cw : ch * imgRatio;
      const fitH = imgRatio > boxRatio ? cw / imgRatio : ch;
      return { rect, cw, ch, fitW, fitH };
    };

    const getBounds = (scale: number) => {
      const { cw, ch, fitW, fitH } = getBox();
      return {
        maxX: Math.max(0, (fitW * scale - cw) / 2),
        maxY: Math.max(0, (fitH * scale - ch) / 2),
      };
    };

    const clampPan = (scale: number, x: number, y: number) => {
      const { maxX, maxY } = getBounds(scale);
      return {
        x: Math.max(-maxX, Math.min(maxX, x)),
        y: Math.max(-maxY, Math.min(maxY, y)),
      };
    };

    const applyTransform = (transition = 'none', bgOpacity = 1) => {
      img.style.transition = transition;
      img.style.transform = `translate3d(${state.x}px, ${state.y}px, 0) scale(${state.scale})`;
      root.style.transition = transition === 'none' ? 'none' : `background-color 220ms ${PHOTO_EASE}`;
      root.style.backgroundColor = bgOpacity >= 1 ? 'rgb(0 0 0)' : `rgb(0 0 0 / ${bgOpacity})`;
    };

    const cancelMomentum = () => {
      if (momentumRaf) {
        window.cancelAnimationFrame(momentumRaf);
        momentumRaf = 0;
      }
    };

    const syncNatural = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        naturalW = img.naturalWidth;
        naturalH = img.naturalHeight;
      }
    };
    if (img.complete) syncNatural();
    img.addEventListener('load', syncNatural);

    const focalOf = (clientX: number, clientY: number) => {
      const { rect } = getBox();
      return {
        fx: clientX - (rect.left + rect.width / 2),
        fy: clientY - (rect.top + rect.height / 2),
      };
    };

    const zoomToAt = (targetScale: number, clientX: number, clientY: number) => {
      cancelMomentum();
      const s1 = Math.max(MIN_SCALE, Math.min(MAX_SCALE, targetScale));
      if (s1 <= MIN_SCALE + 0.01) {
        state = { scale: 1, x: 0, y: 0 };
      } else {
        const { fx, fy } = focalOf(clientX, clientY);
        const ratio = s1 / state.scale;
        const clamped = clampPan(s1, fx - (fx - state.x) * ratio, fy - (fy - state.y) * ratio);
        state = { scale: s1, x: clamped.x, y: clamped.y };
      }
      applyTransform(`transform 260ms ${PHOTO_EASE}`);
    };

    const startPinch = (t1: Touch, t2: Touch) => {
      cancelMomentum();
      const startDist = Math.max(10, Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY));
      const { fx, fy } = focalOf((t1.clientX + t2.clientX) / 2, (t1.clientY + t2.clientY) / 2);
      gesture = {
        mode: 'pinch',
        startDist,
        startScale: state.scale,
        startX: state.x,
        startY: state.y,
        startFx: fx,
        startFy: fy,
      };
      tapStart = null;
      img.style.willChange = 'transform';
    };

    const onTouchStart = (e: TouchEvent) => {
      if (dismissing) return;
      cancelMomentum();
      clearSingleTap();
      if (e.touches.length === 2) {
        if (e.cancelable) e.preventDefault();
        startPinch(e.touches[0], e.touches[1]);
        return;
      }
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const now = performance.now();
      tapStart = { x: t.clientX, y: t.clientY, time: now, moved: false };
      img.style.willChange = 'transform';
      if (state.scale > 1.01) {
        gesture = {
          mode: 'pan',
          startX: t.clientX,
          startY: t.clientY,
          lastX: t.clientX,
          lastY: t.clientY,
          lastTime: now,
          vx: 0,
          vy: 0,
          baseX: state.x,
          baseY: state.y,
        };
      } else {
        gesture = {
          mode: 'undecided',
          startX: t.clientX,
          startY: t.clientY,
          lastX: t.clientX,
          lastY: t.clientY,
          lastTime: now,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (dismissing || !gesture) return;
      if (e.cancelable) e.preventDefault();
      const now = performance.now();

      if (e.touches.length === 2) {
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        if (gesture.mode !== 'pinch') {
          startPinch(t1, t2);
          return;
        }
        const dist = Math.max(10, Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY));
        const rawScale = gesture.startScale * (dist / gesture.startDist);
        const nextScale = rubberBand(rawScale, MIN_SCALE, MAX_SCALE, 0.25);
        const clampedScale = Math.max(0.65, Math.min(5.2, nextScale));
        const { fx, fy } = focalOf((t1.clientX + t2.clientX) / 2, (t1.clientY + t2.clientY) / 2);
        const ratio = clampedScale / gesture.startScale;
        const rawX = fx - (gesture.startFx - gesture.startX) * ratio;
        const rawY = fy - (gesture.startFy - gesture.startY) * ratio;
        const { maxX, maxY } = getBounds(clampedScale);
        state = {
          scale: clampedScale,
          x: rubberBand(rawX, -maxX, maxX, 0.35),
          y: rubberBand(rawY, -maxY, maxY, 0.35),
        };
        applyTransform('none', 1);
        return;
      }

      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (tapStart && Math.hypot(t.clientX - tapStart.x, t.clientY - tapStart.y) > 12) {
        tapStart.moved = true;
      }

      if (gesture.mode === 'undecided') {
        const dx = t.clientX - gesture.startX;
        const dy = t.clientY - gesture.startY;
        if (Math.hypot(dx, dy) < 8) return;
        if (dy > 0 && dy > Math.abs(dx) * 1.15) {
          gesture = {
            mode: 'dismiss',
            startX: gesture.startX,
            startY: gesture.startY,
            lastY: t.clientY,
            lastTime: now,
            vy: 0,
          };
        } else {
          return;
        }
      }

      if (gesture.mode === 'dismiss') {
        const dt = Math.max(1, now - gesture.lastTime);
        gesture.vy = gesture.vy * 0.35 + ((t.clientY - gesture.lastY) / dt) * 0.65;
        gesture.lastY = t.clientY;
        gesture.lastTime = now;
        const dy = Math.max(0, t.clientY - gesture.startY);
        const dx = (t.clientX - gesture.startX) * 0.35;
        state = { scale: Math.max(0.88, 1 - dy / 2200), x: dx, y: dy };
        applyTransform('none', Math.max(0.35, 1 - dy / 460));
        return;
      }

      if (gesture.mode === 'pan') {
        const dt = Math.max(1, now - gesture.lastTime);
        const ivx = (t.clientX - gesture.lastX) / dt;
        const ivy = (t.clientY - gesture.lastY) / dt;
        gesture.vx = gesture.vx * 0.35 + ivx * 0.65;
        gesture.vy = gesture.vy * 0.35 + ivy * 0.65;
        gesture.lastX = t.clientX;
        gesture.lastY = t.clientY;
        gesture.lastTime = now;
        const { maxX, maxY } = getBounds(state.scale);
        state = {
          scale: state.scale,
          x: rubberBand(gesture.baseX + (t.clientX - gesture.startX), -maxX, maxX, 0.3),
          y: rubberBand(gesture.baseY + (t.clientY - gesture.startY), -maxY, maxY, 0.3),
        };
        applyTransform('none', 1);
      }
    };

    const startMomentum = (vx: number, vy: number) => {
      let curVx = Math.max(-2.6, Math.min(2.6, vx));
      let curVy = Math.max(-2.6, Math.min(2.6, vy));
      let lastFrame = performance.now();
      const { maxX, maxY } = getBounds(state.scale);
      const step = (now: number) => {
        const dt = Math.min(32, Math.max(1, now - lastFrame));
        lastFrame = now;
        const nextX = Math.max(-maxX, Math.min(maxX, state.x + curVx * dt));
        const nextY = Math.max(-maxY, Math.min(maxY, state.y + curVy * dt));
        const moved = Math.abs(nextX - state.x) > 0.2 || Math.abs(nextY - state.y) > 0.2;
        state.x = nextX;
        state.y = nextY;
        applyTransform('none', 1);
        const decay = Math.pow(0.92, dt / 16);
        curVx *= decay;
        curVy *= decay;
        if (!moved || Math.hypot(curVx, curVy) < 0.03) {
          momentumRaf = 0;
          return;
        }
        momentumRaf = window.requestAnimationFrame(step);
      };
      momentumRaf = window.requestAnimationFrame(step);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (dismissing) return;
      const now = performance.now();
      lastTouchEndTime = now;

      // Smoothly transition 2-finger pinch -> 1-finger pan without jumping.
      if (e.touches.length === 1 && gesture?.mode === 'pinch') {
        lastTapTime = 0;
        const t = e.touches[0];
        const settledScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, state.scale));
        if (settledScale > 1.01) {
          gesture = {
            mode: 'pan',
            startX: t.clientX,
            startY: t.clientY,
            lastX: t.clientX,
            lastY: t.clientY,
            lastTime: now,
            vx: 0,
            vy: 0,
            baseX: state.x,
            baseY: state.y,
          };
        } else {
          gesture = null;
        }
        return;
      }

      if (e.touches.length > 0) return;

      const current = gesture;
      gesture = null;

      // Single-tap anywhere closes (after double-tap window); double-tap zooms/resets.
      const tap = tapStart;
      tapStart = null;
      if (current?.mode !== 'pinch' && tap && !tap.moved && now - tap.time < 300) {
        if (lastTapTime && now - lastTapTime < 300 && Math.hypot(tap.x - lastTapX, tap.y - lastTapY) < 36) {
          lastTapTime = 0;
          clearSingleTap();
          if (state.scale > 1.05) {
            zoomToAt(1, tap.x, tap.y);
          } else {
            zoomToAt(DOUBLE_TAP_SCALE, tap.x, tap.y);
          }
          return;
        }
        lastTapTime = now;
        lastTapX = tap.x;
        lastTapY = tap.y;
        clearSingleTap();
        singleTapTimer = window.setTimeout(() => {
          singleTapTimer = 0;
          if (!dismissing) closeRef.current();
        }, 300);
        return;
      }

      if (!current) return;

      if (current.mode === 'dismiss') {
        const dy = Math.max(0, current.lastY - current.startY);
        if (dy > 100 || (current.vy > 0.45 && dy > 48)) {
          dismissing = true;
          const { ch } = getBox();
          state = { scale: 0.85, x: state.x, y: Math.max(dy + 160, ch * 0.75) };
          applyTransform(`transform 190ms ${PHOTO_EASE}`, 0);
          closeTimer = window.setTimeout(() => closeRef.current(), 190);
          return;
        }
        state = { scale: 1, x: 0, y: 0 };
        applyTransform(`transform 240ms ${PHOTO_EASE}`, 1);
        return;
      }

      if (current.mode === 'pinch') {
        const targetScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, state.scale));
        if (targetScale <= 1.02) {
          state = { scale: 1, x: 0, y: 0 };
        } else {
          const clamped = clampPan(targetScale, state.x, state.y);
          state = { scale: targetScale, x: clamped.x, y: clamped.y };
        }
        applyTransform(`transform 240ms ${PHOTO_EASE}`, 1);
        return;
      }

      if (current.mode === 'pan') {
        const { maxX, maxY } = getBounds(state.scale);
        const outOfBounds = Math.abs(state.x) > maxX + 0.5 || Math.abs(state.y) > maxY + 0.5;
        if (outOfBounds) {
          const clamped = clampPan(state.scale, state.x, state.y);
          state = { scale: state.scale, x: clamped.x, y: clamped.y };
          applyTransform(`transform 240ms ${PHOTO_EASE}`, 1);
        } else if (Math.hypot(current.vx, current.vy) > 0.08) {
          startMomentum(current.vx, current.vy);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelMomentum();
      clearSingleTap();
      const delta = -e.deltaY * (e.ctrlKey ? 0.012 : 0.0025);
      const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, state.scale * Math.exp(delta)));
      if (next <= 1.01) {
        state = { scale: 1, x: 0, y: 0 };
      } else {
        const { fx, fy } = focalOf(e.clientX, e.clientY);
        const ratio = next / state.scale;
        const clamped = clampPan(next, fx - (fx - state.x) * ratio, fy - (fy - state.y) * ratio);
        state = { scale: next, x: clamped.x, y: clamped.y };
      }
      applyTransform('none', 1);
    };

    const onClick = () => {
      // Ignore synthetic click emitted after touch input (handled by onTouchEnd).
      if (lastTouchEndTime && performance.now() - lastTouchEndTime < 600) return;
      clearSingleTap();
      singleTapTimer = window.setTimeout(() => {
        singleTapTimer = 0;
        if (!dismissing) closeRef.current();
      }, 300);
    };

    const onDoubleClick = (e: MouseEvent) => {
      // Ignore synthetic dblclick emitted after a touch double-tap (which would immediately undo the zoom).
      if (lastTouchEndTime && performance.now() - lastTouchEndTime < 600) return;
      clearSingleTap();
      if (state.scale > 1.05) zoomToAt(1, e.clientX, e.clientY);
      else zoomToAt(DOUBLE_TAP_SCALE, e.clientX, e.clientY);
    };

    const preventNativeGesture = (e: Event) => {
      if (e.cancelable) e.preventDefault();
    };

    stage.addEventListener('touchstart', onTouchStart, { passive: false });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd, { passive: true });
    stage.addEventListener('touchcancel', onTouchEnd, { passive: true });
    stage.addEventListener('wheel', onWheel, { passive: false });
    stage.addEventListener('click', onClick);
    stage.addEventListener('dblclick', onDoubleClick);
    root.addEventListener('gesturestart', preventNativeGesture, { passive: false });
    root.addEventListener('gesturechange', preventNativeGesture, { passive: false });

    return () => {
      cancelMomentum();
      clearSingleTap();
      window.clearTimeout(closeTimer);
      img.removeEventListener('load', syncNatural);
      stage.removeEventListener('touchstart', onTouchStart);
      stage.removeEventListener('touchmove', onTouchMove);
      stage.removeEventListener('touchend', onTouchEnd);
      stage.removeEventListener('touchcancel', onTouchEnd);
      stage.removeEventListener('wheel', onWheel);
      stage.removeEventListener('click', onClick);
      stage.removeEventListener('dblclick', onDoubleClick);
      root.removeEventListener('gesturestart', preventNativeGesture);
      root.removeEventListener('gesturechange', preventNativeGesture);
    };
  }, [bad, media.width, media.height, displaySrc]);

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label="查看大图"
      onClick={e => { if (e.target === e.currentTarget) close(); }}
      className="fixed inset-0 z-50 bg-black flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] select-none [-webkit-user-select:none] [-webkit-touch-callout:none]"
    >
      <div
        onClick={e => { if (e.target === e.currentTarget) close(); }}
        className="relative z-10 flex justify-between items-center px-3 py-2 text-white"
      >
        <button type="button" aria-label="关闭大图" className="p-3" onClick={close}><X /></button>
        <button type="button" aria-label="保存图片" className="p-3 disabled:opacity-50" disabled={saving || bad} onClick={() => void save()}>
          {saving ? <Loader2 className="animate-spin" /> : <Download />}
        </button>
      </div>
      <div
        ref={stageRef}
        onClick={bad || !displaySrc ? close : undefined}
        className="flex-1 min-h-0 flex items-center justify-center overflow-hidden touch-none"
      >
        {bad ? (
          <div className="text-slate-400 text-center">图片加载失败</div>
        ) : !displaySrc ? (
          <Loader2 className="size-7 text-white/70 animate-spin" />
        ) : (
          <img
            ref={imgRef}
            src={displaySrc}
            alt="聊天大图"
            draggable={false}
            onError={() => setImgError(true)}
            className="max-w-full max-h-full object-contain select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [transform-origin:center_center]"
          />
        )}
      </div>
    </div>
  );
}

function PhotoActionSheet({ action, ui, onQuote, close }: {
  action: { type: 'remove' | 'menu'; media: ChatMedia; message?: ChatMessage };
  ui: ChatMediaController;
  onQuote: (message: ChatMessage) => void;
  close: () => void;
}) {
  const { type, media } = action;
  const remove = type === 'remove', voice = media.kind === 'voice';
  const { save, saving } = usePhotoSaver(media, ui.showError);
  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-end justify-center select-none [-webkit-user-select:none] [-webkit-touch-callout:none]" onClick={close}>
      <div role="dialog" aria-label="附件操作" onClick={e => e.stopPropagation()}
        className="w-full max-w-lg p-3 pb-[max(env(safe-area-inset-bottom),14px)] text-[16px] text-white space-y-2">
        <div className="rounded-2xl overflow-hidden bg-[#2b2b36] text-center divide-y divide-white/10">
          {action.type === 'menu' && action.message && <button type="button" className="w-full py-4" onClick={() => {
            close();
            onQuote(action.message!);
          }}>引用</button>}
          {voice && <p className="p-3 text-xs text-slate-400">转写结果仅你可见</p>}
          {remove && <p className="p-3 text-xs text-slate-400">移除收藏后，聊天记录里的表情仍然保留。</p>}
          <button type="button" className={`w-full py-4 ${remove ? 'text-rose-400' : ''}`} disabled={!!ui.busy}
            onClick={() => void ui.perform(remove ? 'remove' : voice ? 'transcribe' : 'favorite', media)}>
            {remove ? '从表情中移除' : voice ? '转文字' : '添加到表情'}
          </button>
          {!voice && !remove && <button type="button" className="block w-full py-4 disabled:opacity-50" disabled={saving}
            onClick={() => void save()}>{saving ? '正在准备…' : '保存图片'}</button>}
        </div>
        <button type="button" onClick={close} className="w-full py-4 rounded-2xl bg-[#2b2b36]">取消</button>
      </div>
    </div>
  );
}

export function MediaActions({ ui, onQuote }: { ui: ChatMediaController; onQuote: (message: ChatMessage) => void }) {
  const action = ui.action;
  if (!action) return null;
  const close = () => ui.setAction(null);
  if (action.type === 'photo') {
    return createPortal(<PhotoViewer media={action.media} close={close} onError={ui.showError} />, document.body);
  }
  return createPortal(<PhotoActionSheet action={action} ui={ui} onQuote={onQuote} close={close} />, document.body);
}
