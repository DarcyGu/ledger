import React, { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Camera, Check, CirclePlus, Crop, Image as PhotoIcon, Keyboard, Loader2, Mic, Plus, Smile, X } from 'lucide-react';
import { MAX_PHOTOS, type ChatMedia, type OutgoingMedia } from '../types/chatMedia';
import { ImageCropper } from './ImageCropper';
import { attachmentUrl, compressPhoto, decodePhoto, prepareGif, previewGif, type CropRect } from '../utils/chatMedia';
import { useCachedImageUrl } from '../hooks/useCachedImageUrl';
import { VoiceRecorder } from './VoiceRecorder';
import { useHold, type ChatMediaController } from './ChatMedia';

type Pick = { src: string; item: OutgoingMedia; file: File; ratio: number; crop?: CropRect };
type Selection = { picks: Pick[]; sticker: boolean };

function StickerButton({ ui, media, arrange, send }: {
  ui: ChatMediaController; media: ChatMedia; arrange: boolean; send: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [offset, setOffset] = useState([0, 0]);
  const pos = useRef([0, 0]);
  const cellRef = useRef<HTMLDivElement | null>(null);
  const { src } = useCachedImageUrl(attachmentUrl(media.id, false), { lazyRef: cellRef });
  const remove = () => ui.setAction({ type: 'remove', media });
  const hold = useHold(remove);
  return <div ref={cellRef} data-sticker-id={media.id} className="relative aspect-square">
    <button type="button" aria-label={arrange ? '拖动排序' : '发送收藏表情'}
      className={`size-full relative p-1.5 rounded-xl select-none [-webkit-touch-callout:none] ${arrange ? 'touch-none bg-white/5' : 'active:bg-white/10'}`}
      style={dragging ? { zIndex: 5, opacity: 0.85, transform: 'translate(' + offset[0] + 'px,' + offset[1] + 'px) scale(1.08)' } : undefined}
      {...(arrange ? {
        onPointerDown(e: React.PointerEvent) {
          if (ui.busy) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pos.current = [e.clientX, e.clientY];
          setDragging(true);
        },
        onPointerMove(e: React.PointerEvent) {
          if (dragging) setOffset([e.clientX - pos.current[0], e.clientY - pos.current[1]]);
        },
        onPointerUp(e: React.PointerEvent) {
          if (!dragging) return;
          setDragging(false);
          setOffset([0, 0]);
          const target = document.elementsFromPoint(e.clientX, e.clientY)
            .map(el => el.getAttribute('data-sticker-id')).find(id => id && id !== media.id);
          if (target) void ui.move(media.id, target);
        },
        onPointerCancel() { setDragging(false); setOffset([0, 0]); },
      } : hold)}
      onClick={() => !arrange && send()}>
      {src && <img src={src} alt="" draggable={false} className="size-full object-contain pointer-events-none rounded-md" />}
    </button>
    {arrange && <button type="button" aria-label="移除表情" onClick={remove}
      className="absolute top-0 right-0 size-6 grid place-items-center bg-slate-600 rounded-full"><X size={15} /></button>}
  </div>;
}

function SelectionPreview({ selection, close, submit, busy }: {
  selection: Selection; close: () => void; submit: (items: Pick[]) => void; busy: boolean;
}) {
  const { sticker, picks } = selection;
  const [index, setIndex] = useState(0);
  const [chosen, setChosen] = useState(() => picks.map(() => true));
  const [crops, setCrops] = useState<(CropRect | undefined)[]>([]);
  const count = chosen.filter(Boolean).length;
  const current = picks[index];
  const disabled = busy || !count;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={sticker ? '制作表情' : '照片预览'}
      className="fixed inset-0 z-50 bg-[#141419] text-white flex flex-col items-center pt-[env(safe-area-inset-top)] pb-[max(1rem,env(safe-area-inset-bottom))] select-none [-webkit-user-select:none] [-webkit-touch-callout:none]">
      <div className="w-full max-w-lg px-3 flex items-center justify-between py-2">
        <button type="button" className="p-3" aria-label="取消选择" onClick={close} disabled={busy}><X /></button>
        <span className="font-semibold">{sticker ? '制作表情' : (index + 1) + ' / ' + picks.length}</span>
        <div className="w-12" />
      </div>
      <ImageCropper key={current.src} src={current.src} ratio={current.ratio} crop={crops[index]} busy={busy}
        change={crop => setCrops(prev => {
          const next = [...prev];
          next[index] = crop;
          return next;
        })} />
      {picks.length > 1 && <div className="flex gap-2 w-full max-w-lg overflow-x-auto px-4 py-3">
        {picks.map((p, i) => <button key={p.src} type="button" disabled={busy} onClick={() => setIndex(i)} aria-label={'预览第' + (i + 1) + '张'}
          className={`relative size-16 shrink-0 rounded-lg overflow-hidden ${index === i ? 'ring-2 ring-emerald-400' : ''}`}>
          <img src={p.src} className={`size-full object-cover ${chosen[i] ? '' : 'opacity-40'}`} alt="" />
          {crops[i] && <span className="absolute bottom-1 left-1 bg-black/70 rounded p-0.5"><Crop size={12} /></span>}
          {chosen[i] && <span className="absolute top-1 right-1 bg-emerald-500 rounded-full p-0.5"><Check size={13} /></span>}
        </button>)}
      </div>}
      <div className="w-full max-w-lg px-5 pt-4 flex items-center gap-3 justify-between">
        {picks.length > 1 && <button type="button" disabled={busy} aria-pressed={chosen[index]} onClick={() => setChosen(chosen.map((v,i) => i === index ? !v : v))}
          className="text-sm py-2">{chosen[index] ? '取消选中' : '选中此照片'}</button>}
        {(sticker || (picks.length === 1 && current.item.media.mime === 'image/gif')) &&
          <span className="text-xs text-slate-400">{current.item.media.mime === 'image/gif' ? 'GIF · 将保留动画' : '仅添加到你的表情收藏'}</span>}
        <button type="button" disabled={disabled} onClick={() => submit(picks.flatMap((p, i) => chosen[i] ? [{ ...p, crop: crops[i] }] : []))}
          className="ml-auto flex items-center justify-center gap-2 rounded-full bg-emerald-500 px-5 py-2.5 min-w-24 font-semibold text-[15px] disabled:opacity-50">
          {busy && <Loader2 className="animate-spin" size={18} />}
          {sticker ? '添加表情' : count > 1 ? '发送 (' + count + ')' : '发送照片'}
        </button>
      </div>
    </div>, document.body);
}

export function MediaComposer({ ui, children, focus, send }: {
  ui: ChatMediaController; children: React.ReactNode; focus: () => void;
  send: (items: OutgoingMedia[]) => void;
}) {
  const { panel, setPanel } = ui;
  const [arrange, setArrange] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const album = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const sticker = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => () => {
    selection?.picks.forEach(p => URL.revokeObjectURL(p.src));
  }, [selection]);
  useEffect(() => { setArrange(false); }, [panel]);
  useEffect(() => {
    if (!selection) return;
    const dismiss = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); if (!loading) setSelection(undefined); }
    };
    window.addEventListener('keydown', dismiss, true);
    return () => window.removeEventListener('keydown', dismiss, true);
  }, [selection, loading]);

  async function select(input: HTMLInputElement, forSticker = false) {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length || loading) return;
    if (files.length > MAX_PHOTOS) return ui.showError('一次最多选 ' + MAX_PHOTOS + ' 张照片');
    setLoading(true);
    const picks: Pick[] = [];
    try {
      for (const file of files) {
        const gif = await previewGif(file, forSticker ? 'sticker' : 'photo');
        if (gif) {
          picks.push({ item: gif, file, ratio: gif.media.width! / gif.media.height!, src: URL.createObjectURL(gif.file!) });
          continue;
        }
        const image = await decodePhoto(file);
        try {
          const item = await compressPhoto(image, forSticker);
          picks.push({ item, file, ratio: image.width / image.height, src: URL.createObjectURL(item.file!) });
        } finally {
          if ('close' in image) image.close();
        }
      }
      if (active.current) setSelection({ picks, sticker: forSticker });
      else picks.forEach(p => URL.revokeObjectURL(p.src));
    } catch (e) {
      picks.forEach(p => URL.revokeObjectURL(p.src));
      ui.showError(e instanceof Error ? e.message : '无法处理这张照片');
    } finally { setLoading(false); }
  }

  async function confirm(picks: Pick[]) {
    if (loading || !selection || !picks.length) return;
    setLoading(true);
    try {
      const items: OutgoingMedia[] = [];
      for (const { file, item, crop } of picks) {
        if (item.media.mime === 'image/gif') {
          items.push(await prepareGif(item, crop));
          if (!active.current) return;
          continue;
        }
        if (!crop) {
          items.push(item);
          continue;
        }
        // Decode originals one at a time so a small crop keeps its detail on mobile.
        const source = await decodePhoto(file);
        try {
          items.push(await compressPhoto(source, selection.sticker, crop));
        } finally {
          if ('close' in source) source.close();
        }
        if (!active.current) return;
      }
      if (selection.sticker) {
        if (!await ui.favorite(items[0])) return;
      } else {
        send(items);
        setPanel(null);
      }
      setSelection(undefined);
    } catch (e) { ui.showError(e instanceof Error ? e.message : '操作失败，请重试'); }
    finally { setLoading(false); }
  }

  const toggle = (next: 'voice' | 'stickers' | 'plus') => {
    if (next === panel) {
      flushSync(() => setPanel(null));
      focus();
    } else {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      setPanel(next);
    }
  };
  const icon = 'grid place-items-center size-10 shrink-0 active:scale-90 transition-transform rounded-full text-slate-100 aria-pressed:text-emerald-300';
  return <>
    <input hidden type="file" aria-label="从相册选照片" multiple accept="image/*" ref={album} onChange={e => void select(e.target)} />
    <input hidden type="file" aria-label="拍摄照片" capture="environment" accept="image/*" ref={camera} onChange={e => void select(e.target)} />
    <input hidden type="file" aria-label="制作收藏表情" accept="image/*" ref={sticker} onChange={e => void select(e.target, true)} />
    <div className="flex gap-0.5 items-end -mx-1.5">
      <button type="button" className={icon} aria-label={panel === 'voice' ? '切换键盘' : '切换语音'} aria-pressed={panel === 'voice'}
        onClick={() => toggle('voice')}>{panel === 'voice' ? <Keyboard size={25} /> : <Mic size={24} strokeWidth={1.8} />}</button>
      <div className={`flex-1 min-w-0 ${panel === 'voice' ? 'hidden' : 'flex'}`}>{children}</div>
      {panel === 'voice' && <VoiceRecorder send={item => send([item])} error={ui.showError} onStart={ui.stop} />}
      <button type="button" aria-label="收藏表情" aria-pressed={panel === 'stickers'} className={icon}
        onClick={() => toggle('stickers')}>{panel === 'stickers' ? <Keyboard size={25} /> : <Smile size={26} strokeWidth={1.8} />}</button>
      <button type="button" className={icon} aria-label="更多功能" aria-pressed={panel === 'plus'}
        onClick={() => toggle('plus')}><CirclePlus size={26} strokeWidth={1.8} /></button>
    </div>
    {loading && !selection && <div role="status" className="text-xs text-emerald-300 text-center">正在处理照片…</div>}
    {panel === 'plus' && <div className="pt-5 pb-6 border-t border-white/5 grid grid-cols-4 gap-3 text-slate-300 text-[13px]">
      {[{ name: '相册', node: album, Icon: PhotoIcon }, { name: '拍照', node: camera, Icon: Camera }].map(({ name, node, Icon }) =>
        <button type="button" key={name} disabled={loading} onClick={() => node.current?.click()} className="flex flex-col items-center gap-2">
          <span className="size-14 rounded-[18px] bg-white/10 text-white grid place-items-center active:bg-white/20"><Icon size={26} strokeWidth={1.7} /></span>
          {name}
        </button>)}
    </div>}
    {panel === 'stickers' && <div className="border-t border-white/5 pb-2">
      <div className="flex items-center justify-between h-11 px-1 text-xs text-slate-400">
        <span>{arrange ? '拖动排序' : '我的表情'}</span>
        {ui.busy ? <Loader2 className="animate-spin" size={15} /> : !!ui.library?.stickers.length &&
          <button type="button" className="text-emerald-300 text-sm p-2" onClick={() => setArrange(!arrange)}>{arrange ? '完成' : '管理'}</button>}
      </div>
      <div className="overflow-y-auto overscroll-contain h-[min(28dvh,235px)] touch-pan-y">
        <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 px-1">
          <button type="button" aria-label="添加自定义表情" disabled={loading}
            className="grid place-items-center aspect-square bg-white/5 rounded-xl border border-dashed border-white/20 text-slate-300 active:bg-white/15"
            onClick={() => sticker.current?.click()}><Plus size={28} /></button>
          {ui.library?.stickers.map(m => <StickerButton key={m.id} ui={ui} media={m} arrange={arrange} send={() => send([{ media: m }])} />)}
        </div>
        {ui.loadFailed && <button type="button" onClick={ui.reload} className="block p-3 text-center text-sm text-slate-400">表情加载失败，点此重试</button>}
      </div>
    </div>}
    {selection && <SelectionPreview selection={selection} close={() => setSelection(undefined)}
      submit={confirm} busy={loading} />}
  </>;
}
