import React, { useLayoutEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { AdminPetCatalogItem, RuntimeConfig } from '../../edge-functions/_lib/runtimeConfig';
import {
  getDefaultPetPlacement, sanitizePetPlacement,
  isSamePetPlacement,
  type PetItemPlacement,
  type PetPlacementsMap,
} from '../../edge-functions/_lib/petPlacements';
import { templateOf, defaultItem, PET_CATEGORIES, DEFAULT_PET_RULES, type PetCatalogSlot } from '../../edge-functions/_lib/petConfig';
import { AdminPetPreview, devices } from './AdminPetPreview';

interface AdminPlacementEditorProps {
  rules?: RuntimeConfig['pet'];
  catalog: AdminPetCatalogItem[];
  placements: PetPlacementsMap;
  selectedId: string | null;
  onSelectId: (id: string) => void;
  onChangePlacement: (id: string, next: PetItemPlacement | null) => void;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (next: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit = '',
  onChange,
}) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="text-slate-400">{label}</span>
      <div className="flex items-center gap-1">
        <input
          type="number"
          step={step}
          value={value}
          onChange={(e) => {
            const num = Number(e.target.value);
            if (Number.isFinite(num)) onChange(num);
          }}
          className="w-20 px-2 py-0.5 rounded bg-[#14141b] border border-[#2b2b3a] text-xs font-mono tabular-nums text-right text-[#fbfbfa] focus:outline-none focus:border-emerald-500"
        />
        {unit && <span className="text-[11px] text-slate-500 w-7 shrink-0">{unit}</span>}
      </div>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={Math.max(min, Math.min(max, value))}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full h-1.5 rounded-lg appearance-none bg-[#2b2b3a] accent-emerald-500 cursor-pointer"
    />
  </div>
);

export const slotLabels: Record<PetCatalogSlot, string> = {
  background: '背景', bed: '猫窝', head: '头部', neck: '颈部', eyes: '眼部',
  toy: '玩具', left: '左侧家具', right: '右侧家具', window: '窗户',
};

const field = 'w-full min-w-0 px-3 py-2 text-sm rounded-lg bg-[#14141b] border border-[#343443] text-slate-100';
const panel = 'min-w-0 bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-4 space-y-4';

export const AdminPlacementEditor: React.FC<AdminPlacementEditorProps> = ({
  rules, catalog, placements, selectedId, onSelectId, onChangePlacement,
}) => {
  const item = catalog.find(i => i.id === selectedId) ?? catalog[0];
  const [model, setModel] = useState(0);
  const [shop, setShop] = useState(false);
  const [guides, setGuides] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [companions, setCompanions] = useState<Record<string, string>>({});
  const outer = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const drag = useRef<{ id: number; x: number; y: number; start: PetItemPlacement; unitX: number; unitY: number } | null>(null);
  useLayoutEffect(() => {
    const el = outer.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  if (!item) return <p>请先添加商品</p>;
  const device = devices[model];
  const scale = Math.min(1, width / device.w, 720 / device.h);
  const base = getDefaultPetPlacement(templateOf(item), item.category);
  const current = placements[item.id]?.kind === base.kind ? placements[item.id] : base;
  const config = { ...(rules ?? DEFAULT_PET_RULES), placements,
    catalog: catalog.map(i => i.id === item.id ? { ...i, enabled: true, status: 'listed' as const } : i) };
  const slots = Object.keys(slotLabels) as PetCatalogSlot[];
  const items = slots.flatMap(slot => {
    if (item.slot === slot) return [item];
    const other = catalog.find(i => i.slot === slot && (companions[slot] === undefined ? defaultItem(i) : i.id === companions[slot]));
    return other ? [other] : [];
  });
  const commit = (next: PetItemPlacement) => {
    const clean = sanitizePetPlacement(next);
    if (clean) onChangePlacement(item.id, isSamePetPlacement(clean, base) ? null : clean);
  };

  const down = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    const doc = el.querySelector('iframe')?.contentDocument;
    const scene = doc?.querySelector('.pet-scene')?.getBoundingClientRect();
    if (!scene || !doc || drag.current || !event.isPrimary) return;
    const rect = el.getBoundingClientRect();
    const factor = rect.width / device.w;
    if ((event.clientX - rect.left) / factor > scene.right || (event.clientY - rect.top) / factor > scene.bottom) return;
    let unitX = 100 / scene.width;
    let unitY = 100 / scene.height;
    if (current.kind === 'accessory') {
      const cat = doc.querySelector('.room-cat')?.getBoundingClientRect();
      if (!cat?.width) return;
      unitX = 512 / cat.width;
      unitY = 768 / cat.height;
    } else if (current.kind === 'background') {
      const img = doc.querySelector<HTMLImageElement>('.room-panorama');
      if (!img?.naturalWidth) return;
      const cover = Math.max(scene.width / img.naturalWidth, scene.height / img.naturalHeight) * (current.zoom ?? 1);
      const unit = (overflow: number) => overflow < 0.5 ? 0 : -100 / overflow;
      unitX = unit(img.naturalWidth * cover - scene.width);
      unitY = unit(img.naturalHeight * cover - scene.height);
    }
    el.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: current, unitX: unitX / factor, unitY: unitY / factor };
  };
  const move = (event: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const dx = (event.clientX - d.x) * d.unitX;
    const dy = (event.clientY - d.y) * d.unitY;
    const p = d.start;
    if (p.kind === 'background') commit({ ...p, posX: p.posX + dx, posY: p.posY + dy });
    else if (p.kind === 'accessory') commit({ ...p, x: p.x + dx, y: p.y + dy, pivotX: p.pivotX + dx, pivotY: p.pivotY + dy });
    else commit({ ...p, offsetX: p.offsetX + dx, offsetY: p.offsetY + dy });
  };

  function slider(label: string, key: string, min: number, max: number, step = 0.1, unit = '', fallback = 0) {
    const value = Number(current[key as keyof PetItemPlacement] ?? fallback);
    return <SliderRow {...{ label, value, min, max, step, unit }} onChange={v => commit({ ...current, [key]: v })} />;
  }
  const limit = current.kind === 'bed' ? 40 : 50;
  const button = (active: boolean) => 'px-3 py-1.5 rounded-lg text-xs ' + (active ? 'text-emerald-200 bg-emerald-500/20' : 'text-slate-300 bg-white/5');
  return <div className="grid xl:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
    <section className={panel}>
      <div className="flex gap-2 flex-wrap items-center">
        <select aria-label="设备尺寸" className={field + ' !w-auto'} value={model} onChange={e => setModel(Number(e.target.value))}>
          {devices.map((d, i) => <option key={i} value={i}>{d.w} × {d.h} · {d.w > d.h ? '横屏' : '竖屏'}</option>)}
        </select>
        <button className={button(!shop)} onClick={() => setShop(false)}>小窝</button>
        <button className={button(shop)} onClick={() => setShop(true)}>商店</button>
        <button className={button(zoom)} onClick={() => setZoom(!zoom)}>放大</button>
        <button className={button(guides)} onClick={() => setGuides(!guides)}>参考线</button>
      </div>
      <div ref={outer} className="w-full flex justify-center bg-[#101015] rounded-xl overflow-hidden">
        <div className="relative overflow-hidden" style={{ width: device.w * scale, height: device.h * scale }}>
          <div className="admin-room-virtual absolute left-0 top-0 origin-top-left cursor-grab active:cursor-grabbing touch-none select-none"
            style={{ width: device.w, height: device.h, transform: 'scale(' + scale + ')', ...(zoom ? {
              transformOrigin: (device.w > device.h ? '27%' : '50%') + (shop && device.w < device.h ? ' 28%' : ' 50%'),
              transform: 'scale(' + scale * 1.8 + ')',
              left: (device.w * (scale - 1)) * (device.w > device.h ? 0.27 : 0.5),
              top: (device.h * (scale - 1)) * (shop && device.w < device.h ? 0.28 : 0.5),
            } : {}) }}
            onPointerDown={down} onPointerMove={move} onLostPointerCapture={() => { drag.current = null; }}>
            <AdminPetPreview selected={item} device={device} config={config} items={items} shop={shop} />
            {guides && <div className="pointer-events-none absolute inset-0" style={{
              backgroundImage: 'linear-gradient(to right,#ffffff65 1px,transparent 1px),linear-gradient(to bottom,#ffffff65 1px,transparent 1px)',
              backgroundSize: '10% 10%',
            }} />}
          </div>
        </div>
      </div>
      <p className="text-xs text-slate-400">拖动画面调整「{item.name}」。预览使用示例账号，包含设备安全区。搭配只用于预览。</p>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {slots.filter(s => s !== item.slot).map(slot => <label key={slot} className="text-xs text-slate-400">{slotLabels[slot]}
          <select className={field} value={items.find(i => i.slot === slot)?.id ?? ''}
            onChange={e => setCompanions({ ...companions, [slot]: e.target.value })}>
            {!['background','bed'].includes(slot) && <option value="">无</option>}
            {catalog.filter(i => i.slot === slot).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </label>)}
      </div>
    </section>
    <section className={panel}>
      <div className="flex justify-between items-center">
        <h2 className="font-semibold">调整位置</h2>
        <button className={button(false)} onClick={() => onChangePlacement(item.id, null)}>
          <RotateCcw className="inline mr-1" size={13} />恢复模板</button>
      </div>
      <select aria-label="调整商品" className={field} value={item.id} onChange={e => onSelectId(e.target.value)}>
        {Object.entries(PET_CATEGORIES).map(([key, label]) => <optgroup key={key} label={label}>
          {catalog.filter(i => i.category === key).map(i => <option key={i.id} value={i.id}>{i.name}{placements[i.id] ? ' · 已调整' : ''}</option>)}
        </optgroup>)}
      </select>
      {current.kind === 'accessory' ? <>
        <SliderRow label="等比缩放" value={current.width} min={16} max={900} step={1} onChange={v => {
          const k = Math.max(16/current.width, 16/current.height, Math.min(900/current.height, 900/current.width, v/current.width));
          commit({ ...current, width: current.width*k, height: current.height*k,
            x: current.pivotX + (current.x-current.pivotX)*k, y: current.pivotY + (current.y-current.pivotY)*k });
        }} />
        {slider('水平', 'x', -400, 700)}
        {slider('垂直', 'y', -400, 900)}
        {slider('角度', 'rotate', -180, 180, 0.1, '°')}
        <details className="space-y-3"><summary className="text-xs text-slate-400 cursor-pointer">尺寸与旋转中心</summary>
          {slider('宽度', 'width', 16, 900)}{slider('高度', 'height', 16, 900)}
          {slider('中心 X', 'pivotX', -200, 712)}{slider('中心 Y', 'pivotY', -200, 968)}
        </details>
      </> : current.kind === 'background' ? <>
        {slider('缩放', 'zoom', 1, 3, 0.01, '×', 1)}
        {slider('水平焦点', 'posX', 0, 100, 0.1, '%')}
        {slider('垂直焦点', 'posY', 0, 100, 0.1, '%')}
        <p className="text-xs text-slate-400">图片铺满屏幕，只有超出画面的方向可以拖动。放大后可调整更多范围。</p>
      </> : <>
        {slider('水平偏移', 'offsetX', -limit, limit, 0.01, '%')}
        {slider('垂直偏移', 'offsetY', -limit, limit, 0.01, '%')}
        {slider('缩放', 'scale', 0.3, 2.5, 0.01, '×')}
        {slider('角度', 'rotate', -180, 180, 0.1, '°')}
        {current.kind === 'bed' && slider('坐垫深度', 'depth', 0, 0.5, 0.001)}
      </>}
    </section>
  </div>;
};
