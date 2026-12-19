import { useRef, useState, type PointerEvent } from 'react';
import { Check, Crop, RotateCcw, Square } from 'lucide-react';
import type { CropRect } from '../utils/chatMedia';

type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

const handles = [
  ['n', '上边', 'left-5 right-5 top-0 -translate-y-1/2 h-9 cursor-ns-resize', 'w-5 h-1 bg-white'],
  ['s', '下边', 'left-5 right-5 bottom-0 translate-y-1/2 h-9 cursor-ns-resize', 'w-5 h-1 bg-white'],
  ['w', '左边', 'top-5 bottom-5 left-0 -translate-x-1/2 w-9 cursor-ew-resize', 'w-1 h-5 bg-white'],
  ['e', '右边', 'top-5 bottom-5 right-0 translate-x-1/2 w-9 cursor-ew-resize', 'w-1 h-5 bg-white'],
  ['nw', '左上角', '-left-5 -top-5 size-10 cursor-nwse-resize', 'size-4 border-t-4 border-l-4 translate-x-1.5 translate-y-1.5'],
  ['ne', '右上角', '-right-5 -top-5 size-10 cursor-nesw-resize', 'size-4 border-t-4 border-r-4 -translate-x-1.5 translate-y-1.5'],
  ['sw', '左下角', '-left-5 -bottom-5 size-10 cursor-nesw-resize', 'size-4 border-b-4 border-l-4 translate-x-1.5 -translate-y-1.5'],
  ['se', '右下角', '-right-5 -bottom-5 size-10 cursor-nwse-resize', 'size-4 border-b-4 border-r-4 -translate-x-1.5 -translate-y-1.5'],
] as const;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function adjust(box: CropRect, handle: Handle, dx: number, dy: number, bounds: DOMRect): CropRect {
  const { left, right, top, bottom } = box;
  if (handle === 'move') {
    const x = clamp(dx, -left, 1 - right), y = clamp(dy, -top, 1 - bottom);
    return { left: left + x, right: right + x, top: top + y, bottom: bottom + y };
  }
  // Keep room for a finger to move the selection even after resizing it.
  const minW = Math.min(68 / bounds.width, right - left);
  const minH = Math.min(68 / bounds.height, bottom - top);
  return {
    left: handle.includes('w') ? clamp(left + dx, 0, right - minW) : left,
    right: handle.includes('e') ? clamp(right + dx, left + minW, 1) : right,
    top: handle.includes('n') ? clamp(top + dy, 0, bottom - minH) : top,
    bottom: handle.includes('s') ? clamp(bottom + dy, top + minH, 1) : bottom,
  };
}

export function ImageCropper({ src, ratio, crop, change, busy }: {
  src: string; ratio: number; crop?: CropRect; change: (next?: CropRect) => void; busy: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; bounds: DOMRect; box: CropRect; handle: Handle } | null>(null);

  function start(e: PointerEvent<HTMLDivElement>) {
    if (!crop || busy || !e.isPrimary || e.button !== 0) return;
    const handle = (e.target as HTMLElement).closest<HTMLElement>('[data-handle]')?.dataset.handle as Handle | undefined;
    if (!handle) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, bounds: e.currentTarget.getBoundingClientRect(), box: crop, handle };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || busy) return;
    change(adjust(d.box, d.handle, (e.clientX - d.x) / d.bounds.width, (e.clientY - d.y) / d.bounds.height, d.bounds));
  }
  function square() {
    setEditing(true);
    const x = Math.max(0, (1 - 1 / ratio) / 2), y = Math.max(0, (1 - ratio) / 2);
    change({ left: x, right: 1 - x, top: y, bottom: 1 - y });
  }

  const preview = !editing && crop;
  const width = preview ? preview.right - preview.left : 1;
  const height = preview ? preview.bottom - preview.top : 1;
  const aspect = ratio * width / height;
  const frame = editing && crop && {
    left: crop.left * 100 + '%', top: crop.top * 100 + '%',
    right: (1 - crop.right) * 100 + '%', bottom: (1 - crop.bottom) * 100 + '%',
  };
  return <>
    <div className="flex-1 min-h-0 w-full max-w-xl p-5 grid place-items-center [container-type:size]">
      <div className="relative touch-none select-none [-webkit-touch-callout:none]"
        style={{ width: 'min(100cqw, ' + aspect * 100 + 'cqh)', aspectRatio: aspect }}
        onPointerDown={start} onPointerMove={move} onPointerUp={move}
        onLostPointerCapture={() => { drag.current = null; }} onContextMenu={e => e.preventDefault()}>
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <img alt="图片预览" draggable={false} src={src} className="absolute max-w-none"
            style={{ width: 100 / width + '%', height: 100 / height + '%',
              left: preview ? -100 * preview.left / width + '%' : 0, top: preview ? -100 * preview.top / height + '%' : 0 }} />
        </div>
        {frame && <>
          <div className="absolute inset-0 overflow-hidden pointer-events-none">
            <div className="absolute shadow-[0_0_0_100vmax_rgba(0,0,0,0.6)]" style={frame} />
          </div>
          <div data-handle="move" aria-label="裁剪框" className="absolute cursor-move ring-1 ring-white" style={frame}>
            <div className="absolute inset-x-1/3 inset-y-0 border-x border-white/40 pointer-events-none" />
            <div className="absolute inset-y-1/3 inset-x-0 border-y border-white/40 pointer-events-none" />
            {handles.map(([key, name, area, mark]) =>
              <div key={key} aria-label={name} data-handle={key} className={'absolute grid place-items-center ' + area}>
                <span className={'pointer-events-none rounded-[1px] drop-shadow-sm ' + mark} />
              </div>)}
          </div>
        </>}
      </div>
    </div>
    <div className="text-xs text-slate-400 h-5">{editing && '拖动边框调整大小，拖动框内移动'}</div>
    <div className="flex justify-center gap-3 py-1">
      <button type="button" disabled={busy} className="flex items-center gap-2 px-4 h-11 rounded-full bg-white/10 text-sm"
        onClick={() => {
          if (editing) change(undefined);
          else if (!crop) change({ left: 0.1, top: 0.1, right: 0.9, bottom: 0.9 });
          setEditing(!editing);
        }}>
        {editing ? <><RotateCcw size={17} />恢复原图</> : <><Crop size={17} />{crop ? '调整裁剪' : '自由裁剪'}</>}
      </button>
      <button type="button" disabled={busy} className="flex items-center gap-2 px-4 h-11 rounded-full bg-white/10 text-sm"
        onClick={() => {
          if (editing) setEditing(false);
          else if (crop) change(undefined);
          else square();
        }}>
        {editing ? <><Check size={17} />完成裁剪</> : crop ? <><RotateCcw size={17} />恢复原图</> : <><Square size={17} />方形裁剪</>}
      </button>
    </div>
  </>;
}
