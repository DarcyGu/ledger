import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Move, RotateCcw } from 'lucide-react';
import type { AdminPetCatalogItem } from '../../edge-functions/_lib/runtimeConfig';
import {
  getDefaultPetPlacement,
  isSamePetPlacement,
  type PetItemPlacement,
  type PetPlacementsMap,
} from '../../edge-functions/_lib/petPlacements';
import { PetAccessory, PetArtwork } from './PetArtwork';
import { SiameseCatScene } from './SiameseCatScene';

interface AdminPlacementEditorProps {
  catalog: AdminPetCatalogItem[];
  placements: PetPlacementsMap;
  selectedId: string | null;
  onSelectId: (id: string) => void;
  onChangePlacement: (id: string, next: PetItemPlacement | null) => void;
}

const CATEGORY_ORDER: Array<{ key: AdminPetCatalogItem['category']; label: string }> = [
  { key: 'accessory', label: '饰品' },
  { key: 'background', label: '背景' },
  { key: 'bed', label: '猫窝' },
  { key: 'toy', label: '玩具' },
  { key: 'decor', label: '家具' },
];

function roundTo(val: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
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

export const AdminPlacementEditor: React.FC<AdminPlacementEditorProps> = ({
  catalog,
  placements,
  selectedId,
  onSelectId,
  onChangePlacement,
}) => {
  const activeItem = useMemo(() => {
    const found = selectedId ? catalog.find((i) => i.id === selectedId) : undefined;
    return found ?? catalog.find((i) => i.category === 'accessory') ?? catalog[0] ?? null;
  }, [catalog, selectedId]);

  const [categoryFilter, setCategoryFilter] = useState<AdminPetCatalogItem['category']>(
    activeItem?.category ?? 'accessory',
  );
  const [viewMode, setViewMode] = useState<'closeup' | 'room'>(
    activeItem?.category === 'accessory' ? 'closeup' : 'room',
  );
  const [roomAspect, setRoomAspect] = useState<'portrait' | 'landscape'>('portrait');
  const [showGuides, setShowGuides] = useState(true);
  const [dragging, setDragging] = useState(false);

  // Companion preview items so the admin can verify overlaps in room view
  const [previewBgId, setPreviewBgId] = useState('bg_mint');
  const [previewBedId, setPreviewBedId] = useState('bed_wicker');

  const svgRef = useRef<SVGSVGElement | null>(null);
  const roomOuterRef = useRef<HTMLDivElement | null>(null);
  const roomStageRef = useRef<HTMLDivElement | null>(null);
  const [roomOuterWidth, setRoomOuterWidth] = useState(290);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPlacement: PetItemPlacement;
  } | null>(null);

  const visibleItems = useMemo(
    () => catalog.filter((i) => i.category === categoryFilter),
    [catalog, categoryFilter],
  );

  const defaultPlacement = useMemo(
    () => (activeItem ? getDefaultPetPlacement(activeItem.id, activeItem.category) : null),
    [activeItem],
  );

  const currentPlacement: PetItemPlacement | null = useMemo(() => {
    if (!activeItem || !defaultPlacement) return null;
    const saved = placements[activeItem.id];
    return saved && saved.kind === defaultPlacement.kind ? saved : defaultPlacement;
  }, [activeItem, defaultPlacement, placements]);

  const isCustomized = Boolean(activeItem && placements[activeItem.id]);

  // Keep local filter aligned when parent jumps directly from the shop catalog table
  useEffect(() => {
    if (!selectedId) return;
    const target = catalog.find((i) => i.id === selectedId);
    if (!target) return;
    setCategoryFilter(target.category);
    setViewMode(target.category === 'accessory' ? 'closeup' : 'room');
  }, [catalog, selectedId]);

  const selectItem = (item: AdminPetCatalogItem) => {
    onSelectId(item.id);
    setCategoryFilter(item.category);
    if (item.category === 'accessory') {
      setViewMode('closeup');
    } else {
      setViewMode('room');
    }
  };

  const commitPlacement = (next: PetItemPlacement) => {
    if (!activeItem || !defaultPlacement) return;
    if (isSamePetPlacement(next, defaultPlacement)) {
      onChangePlacement(activeItem.id, null);
    } else {
      onChangePlacement(activeItem.id, next);
    }
  };

  // Build scene items for the real SiameseCatScene room preview
  const sceneItems = useMemo(() => {
    const pick = (id: string) => catalog.find((c) => c.id === id);
    const list: AdminPetCatalogItem[] = [];
    const bgItem = (activeItem?.category === 'background' ? activeItem : pick(previewBgId))
      ?? catalog.find((c) => c.category === 'background');
    const bedItem = (activeItem?.category === 'bed' ? activeItem : pick(previewBedId))
      ?? catalog.find((c) => c.category === 'bed');
    if (bgItem) list.push(bgItem);
    if (bedItem) list.push(bedItem);
    if (activeItem && activeItem.category !== 'background' && activeItem.category !== 'bed') {
      list.push(activeItem);
    }
    return list;
  }, [activeItem, catalog, previewBedId, previewBgId]);

  const effectiveViewMode = activeItem?.category === 'accessory' ? viewMode : 'room';
  const customizedCount = Object.keys(placements).length;
  const activeBgId = sceneItems.find((i) => i.slot === 'background')?.id ?? 'bg_mint';

  // True virtual device dimensions so PetRoom.css matches the real app regardless of desktop window size.
  const virtualW = roomAspect === 'portrait' ? 390 : 844;
  const virtualH = roomAspect === 'portrait' ? 844 : 480;

  useLayoutEffect(() => {
    const el = roomOuterRef.current;
    if (!el || effectiveViewMode !== 'room') return;
    const measure = () => {
      if (el.clientWidth > 0) setRoomOuterWidth(el.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [effectiveViewMode, roomAspect]);

  const roomScale = Math.min(roomOuterWidth / virtualW, 1);

  // --- Drag handlers for close-up SVG accessory editor ---
  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!currentPlacement || currentPlacement.kind !== 'accessory') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPlacement: { ...currentPlacement },
    };
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const st = dragStateRef.current;
    const svg = svgRef.current;
    if (!st || st.pointerId !== e.pointerId || !svg || st.startPlacement.kind !== 'accessory') return;
    const ctm = svg.getScreenCTM();
    if (!ctm || ctm.a === 0 || ctm.d === 0) return;
    const dx = (e.clientX - st.startClientX) / ctm.a;
    const dy = (e.clientY - st.startClientY) / ctm.d;
    commitPlacement({
      ...st.startPlacement,
      x: roundTo(st.startPlacement.x + dx, 1),
      y: roundTo(st.startPlacement.y + dy, 1),
      pivotX: roundTo(st.startPlacement.pivotX + dx, 1),
      pivotY: roundTo(st.startPlacement.pivotY + dy, 1),
    });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (dragStateRef.current?.pointerId === e.pointerId) {
      dragStateRef.current = null;
      setDragging(false);
    }
  };

  // --- Drag handlers for full room preview stage ---
  const handleRoomPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!currentPlacement) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPlacement: { ...currentPlacement },
    };
  };

  const handleRoomPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    const stage = roomStageRef.current;
    if (!st || st.pointerId !== e.pointerId || !stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dxPx = e.clientX - st.startClientX;
    const dyPx = e.clientY - st.startClientY;

    if (st.startPlacement.kind === 'background') {
      // Dragging left reveals more of the right edge, matching image panning intuition.
      const nextX = Math.max(0, Math.min(100, roundTo(st.startPlacement.posX - (dxPx / rect.width) * 100, 1)));
      const nextY = Math.max(0, Math.min(100, roundTo(st.startPlacement.posY - (dyPx / rect.height) * 100, 1)));
      commitPlacement({ kind: 'background', posX: nextX, posY: nextY });
      return;
    }

    if (st.startPlacement.kind === 'bed' || st.startPlacement.kind === 'prop') {
      const nextX = Math.max(-45, Math.min(45, roundTo(st.startPlacement.offsetX + (dxPx / rect.width) * 100, 2)));
      const nextY = Math.max(-45, Math.min(45, roundTo(st.startPlacement.offsetY + (dyPx / rect.height) * 100, 2)));
      commitPlacement({ ...st.startPlacement, offsetX: nextX, offsetY: nextY });
      return;
    }

    if (st.startPlacement.kind === 'accessory') {
      const catEl = stage.querySelector('.room-cat');
      const catRect = catEl?.getBoundingClientRect();
      if (!catRect || catRect.width <= 0 || catRect.height <= 0) return;
      const dx = dxPx * (512 / catRect.width);
      const dy = dyPx * (768 / catRect.height);
      commitPlacement({
        ...st.startPlacement,
        x: roundTo(st.startPlacement.x + dx, 1),
        y: roundTo(st.startPlacement.y + dy, 1),
        pivotX: roundTo(st.startPlacement.pivotX + dx, 1),
        pivotY: roundTo(st.startPlacement.pivotY + dy, 1),
      });
    }
  };

  if (!activeItem || !currentPlacement || !defaultPlacement) {
    return (
      <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-6 text-sm text-slate-400">
        商店目录中暂无可调整位置的素材。
      </section>
    );
  }

  // Proportional scale ratio relative to default dimensions (for accessory quick scale slider)
  const accessoryScalePct =
    currentPlacement.kind === 'accessory' && defaultPlacement.kind === 'accessory'
      ? Math.round((currentPlacement.width / defaultPlacement.width) * 100)
      : 100;

  const handleAccessoryScalePct = (pct: number) => {
    if (currentPlacement.kind !== 'accessory' || defaultPlacement.kind !== 'accessory') return;
    const factor = Math.max(0.25, Math.min(2.5, pct / 100));
    const centerX = currentPlacement.x + currentPlacement.width / 2;
    const centerY = currentPlacement.y + currentPlacement.height / 2;
    const nextW = roundTo(defaultPlacement.width * factor, 1);
    const nextH = roundTo(defaultPlacement.height * factor, 1);
    commitPlacement({
      ...currentPlacement,
      width: nextW,
      height: nextH,
      x: roundTo(centerX - nextW / 2, 1),
      y: roundTo(centerY - nextH / 2, 1),
    });
  };

  const hasCustomMaskNote =
    activeItem.id === 'acc_santa_hat' || activeItem.id === 'acc_scarf' || activeItem.id === 'acc_bow';

  const bgChoices = catalog.filter((c) => c.category === 'background');
  const bedChoices = catalog.filter((c) => c.category === 'bed');

  return (
    <div className="space-y-5">
      {/* Category & Item Picker */}
      <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {CATEGORY_ORDER.map(({ key, label }) => {
              const active = categoryFilter === key;
              const catCustomCount = catalog.filter((i) => i.category === key && placements[i.id]).length;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setCategoryFilter(key);
                    const first = catalog.find((i) => i.category === key);
                    if (first) selectItem(first);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    active
                      ? 'bg-[#242434] text-[#fbfbfa] font-medium border border-[#3a3a4e]'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  <span>{label}</span>
                  {catCustomCount > 0 && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-label={`已调整 ${catCustomCount} 件`} />
                  )}
                </button>
              );
            })}
          </div>
          <div className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
            {customizedCount > 0
              ? `已自定义 ${customizedCount} 件素材（其余完全沿用默认位置）`
              : '当前所有素材均使用代码默认位置'}
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {visibleItems.map((item) => {
            const selected = item.id === activeItem.id;
            const modified = Boolean(placements[item.id]);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectItem(item)}
                className={`relative flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors shrink-0 ${
                  selected
                    ? 'border-emerald-500/80 bg-emerald-500/10 text-[#fbfbfa]'
                    : 'border-[#2b2b3a] bg-[#14141b] text-slate-300 hover:border-[#3c3c50]'
                }`}
              >
                <span className="w-8 h-8 rounded-md bg-[#222230] overflow-hidden flex items-center justify-center shrink-0">
                  <PetArtwork id={item.id} imageUrl={item.imageUrl} className={item.category === 'background' ? 'w-full h-full object-cover' : 'w-7 h-7 object-contain'} />
                </span>
                <span className="text-xs whitespace-nowrap">{item.name}</span>
                {modified && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" title="已自定义位置" />
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Visual Stage + Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(320px,1.08fr)_minmax(300px,0.92fr)] gap-5 items-start">
        {/* Left: Interactive Live Preview */}
        <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {activeItem.category === 'accessory' && (
                <>
                  <button
                    type="button"
                    onClick={() => setViewMode('closeup')}
                    className={`px-2.5 py-1 rounded-md text-xs whitespace-nowrap ${
                      effectiveViewMode === 'closeup' ? 'bg-[#2a2a3c] text-[#fbfbfa] font-medium' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    饰品特写
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('room')}
                    className={`px-2.5 py-1 rounded-md text-xs whitespace-nowrap ${
                      effectiveViewMode === 'room' ? 'bg-[#2a2a3c] text-[#fbfbfa] font-medium' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    房间全景
                  </button>
                </>
              )}
              {effectiveViewMode === 'room' && (
                <>
                  <button
                    type="button"
                    onClick={() => setRoomAspect('portrait')}
                    className={`px-2.5 py-1 rounded-md text-xs whitespace-nowrap ${
                      roomAspect === 'portrait' ? 'bg-[#2a2a3c] text-[#fbfbfa] font-medium' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    竖屏比例
                  </button>
                  <button
                    type="button"
                    onClick={() => setRoomAspect('landscape')}
                    className={`px-2.5 py-1 rounded-md text-xs whitespace-nowrap ${
                      roomAspect === 'landscape' ? 'bg-[#2a2a3c] text-[#fbfbfa] font-medium' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    横屏比例
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuides((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border whitespace-nowrap ${
                showGuides
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-[#2b2b3a] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>辅助线</span>
            </button>
          </div>

          <style>{`
            .admin-room-virtual[data-aspect="portrait"] .pet-room {
              --safe-bottom: 34px !important;
              --nav-top: 12px !important;
              --shop-overlap: 22px !important;
              --preview-height: 844px !important;
              --shop-width: 390px !important;
              --bed-width: min(280.8px, 523.28px, 450px) !important;
              --shop-paws: max(168.8px, 94.584px) !important;
              --cat-height: min(214.5px, 232.1px, 370px, 522.92px) !important;
              --paws: max(30cqh, calc(34px + 124px + var(--bed-width) * .25)) !important;
              --horizon: calc(var(--paws) + 4cqh) !important;
              --furniture-size: min(32cqw, 27cqh) !important;
              --furniture-height: min(43cqw, 33cqh) !important;
            }
            .admin-room-virtual[data-aspect="landscape"] .pet-room {
              --safe-bottom: 16px !important;
              --nav-top: 12px !important;
              --shop-overlap: 0px !important;
              --preview-height: 480px !important;
              --shop-width: 354px !important;
              --bed-width: 260px !important;
              --shop-paws: 100px !important;
              --cat-height: 210px !important;
              --paws: 110px !important;
              --horizon: calc(var(--paws) + 4cqh) !important;
              --furniture-size: min(32cqw, 27cqh) !important;
              --furniture-height: min(43cqw, 33cqh) !important;
            }
            .admin-room-virtual .pet-room > :is(.room-bed, .room-cat, .room-object, .room-toy) {
              margin-left: 0 !important;
            }
            .admin-room-virtual .room-left,
            .admin-room-virtual .room-window {
              margin-right: 0 !important;
            }
          `}</style>

          <div className={`flex justify-center bg-[#14141b] border border-[#2b2b3a] rounded-xl overflow-hidden ${
            effectiveViewMode === 'closeup' ? 'px-3 pt-10 pb-3' : 'p-3'
          }`}>
            {effectiveViewMode === 'closeup' && currentPlacement.kind === 'accessory' ? (
              <svg
                ref={svgRef}
                viewBox="0 0 512 768"
                onPointerDown={handleSvgPointerDown}
                onPointerMove={handleSvgPointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className={`w-full max-w-[340px] aspect-[2/3] select-none touch-none overflow-visible rounded-lg ${
                  dragging ? 'cursor-grabbing' : 'cursor-grab'
                }`}
                style={{
                  backgroundImage:
                    'radial-gradient(circle, rgba(255,255,255,0.06) 1px, transparent 1px)',
                  backgroundSize: '20px 20px',
                }}
              >
                <defs>
                  <clipPath id="admin-cat-portrait-clip">
                    <path
                      d={`${
                        activeItem.id === 'acc_santa_hat'
                          ? 'M0 0H252V68Q330 62 391 108L427 165H512'
                          : 'M0 0H512'
                      } V768 H0Z`}
                    />
                  </clipPath>
                </defs>

                {showGuides && (
                  <g opacity="0.25" stroke="#94a3b8" strokeDasharray="6 6" strokeWidth="1.5">
                    <line x1="256" y1="0" x2="256" y2="768" />
                    <line x1="0" y1="215" x2="512" y2="215" />
                    <line x1="0" y1="330" x2="512" y2="330" />
                  </g>
                )}

                <image
                  href="/assets/siamese/seal-point.png"
                  width="512"
                  height="768"
                  clipPath="url(#admin-cat-portrait-clip)"
                  opacity="0.96"
                />

                <PetAccessory id={activeItem.id} imageUrl={activeItem.imageUrl} placement={currentPlacement} />

                {showGuides && (
                  <g pointerEvents="none">
                    <rect
                      x={currentPlacement.x}
                      y={currentPlacement.y}
                      width={currentPlacement.width}
                      height={currentPlacement.height}
                      transform={`rotate(${currentPlacement.rotate} ${currentPlacement.pivotX} ${currentPlacement.pivotY})`}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="2.5"
                      strokeDasharray="10 6"
                    />
                    <circle
                      cx={currentPlacement.pivotX}
                      cy={currentPlacement.pivotY}
                      r="7"
                      fill="#10b981"
                      stroke="#14141b"
                      strokeWidth="2"
                    />
                  </g>
                )}
              </svg>
            ) : (
              <div
                ref={roomOuterRef}
                className={`relative mx-auto overflow-hidden rounded-lg ${
                  roomAspect === 'portrait' ? 'w-full max-w-[290px]' : 'w-full'
                }`}
                style={{
                  height: `${Math.round(virtualH * roomScale)}px`,
                }}
              >
                <div
                  ref={roomStageRef}
                  data-background={activeBgId}
                  data-aspect={roomAspect}
                  onPointerDown={handleRoomPointerDown}
                  onPointerMove={handleRoomPointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className={`pet-scene admin-room-virtual absolute top-0 left-0 select-none touch-none ${
                    dragging ? 'cursor-grabbing' : 'cursor-grab'
                  }`}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: `${virtualW}px`,
                    height: `${virtualH}px`,
                    transform: `scale(${roomScale})`,
                    transformOrigin: 'top left',
                  }}
                >
                  <SiameseCatScene
                    items={sceneItems}
                    interactive={false}
                    placements={placements}
                  />
                  {showGuides && (
                    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
                      <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-emerald-400/50" />
                      <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-emerald-400/35" />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Move className="w-3.5 h-3.5 text-emerald-400" />
              <span>直接拖拽画面即可移动素材，松手后点右上角「保存更改」生效</span>
            </span>

            {effectiveViewMode === 'room' && (
              <div className="flex items-center gap-2">
                {activeItem.category !== 'background' && bgChoices.length > 0 && (
                  <select
                    aria-label="预览背景"
                    value={previewBgId}
                    onChange={(e) => setPreviewBgId(e.target.value)}
                    className="px-2 py-1 rounded bg-[#14141b] border border-[#2b2b3a] text-[11px] text-slate-200"
                  >
                    {bgChoices.map((b) => (
                      <option key={b.id} value={b.id}>背景：{b.name}</option>
                    ))}
                  </select>
                )}
                {activeItem.category !== 'bed' && bedChoices.length > 0 && (
                  <select
                    aria-label="预览猫窝"
                    value={previewBedId}
                    onChange={(e) => setPreviewBedId(e.target.value)}
                    className="px-2 py-1 rounded bg-[#14141b] border border-[#2b2b3a] text-[11px] text-slate-200"
                  >
                    {bedChoices.map((b) => (
                      <option key={b.id} value={b.id}>猫窝：{b.name}</option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right: Numeric Inspector */}
        <section className="bg-[#1c1c26] border border-[#2b2b3a] rounded-xl p-5 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-lg bg-[#14141b] border border-[#2b2b3a] overflow-hidden flex items-center justify-center shrink-0">
                <PetArtwork
                  id={activeItem.id}
                  className={activeItem.category === 'background' ? 'w-full h-full object-cover' : 'w-9 h-9 object-contain'}
                />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">{activeItem.name}</div>
                <div className="text-xs text-slate-400 font-mono truncate">{activeItem.id}</div>
                <div className={`text-[11px] mt-0.5 ${isCustomized ? 'text-emerald-400' : 'text-slate-500'}`}>
                  {isCustomized ? '已自定义位置（会随 JSON 导出）' : '使用代码默认位置'}
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={!isCustomized}
              onClick={() => onChangePlacement(activeItem.id, null)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#2b2b3a] text-xs text-slate-300 hover:text-white disabled:opacity-35 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>恢复默认</span>
            </button>
          </div>

          <div className="space-y-4">
            {currentPlacement.kind === 'accessory' && (
              <>
                <SliderRow
                  label="等比缩放"
                  value={accessoryScalePct}
                  min={30}
                  max={200}
                  step={1}
                  unit="%"
                  onChange={handleAccessoryScalePct}
                />
                <div className="border-t border-[#2b2b3a] pt-4 space-y-3.5">
                  <SliderRow
                    label="水平位置 X"
                    value={currentPlacement.x}
                    min={-150}
                    max={450}
                    step={0.5}
                    unit="px"
                    onChange={(v) => commitPlacement({ ...currentPlacement, x: roundTo(v, 1) })}
                  />
                  <SliderRow
                    label="垂直位置 Y"
                    value={currentPlacement.y}
                    min={-150}
                    max={650}
                    step={0.5}
                    unit="px"
                    onChange={(v) => commitPlacement({ ...currentPlacement, y: roundTo(v, 1) })}
                  />
                  <SliderRow
                    label="宽度"
                    value={currentPlacement.width}
                    min={24}
                    max={600}
                    step={1}
                    unit="px"
                    onChange={(v) => commitPlacement({ ...currentPlacement, width: Math.max(16, roundTo(v, 1)) })}
                  />
                  <SliderRow
                    label="高度"
                    value={currentPlacement.height}
                    min={24}
                    max={600}
                    step={1}
                    unit="px"
                    onChange={(v) => commitPlacement({ ...currentPlacement, height: Math.max(16, roundTo(v, 1)) })}
                  />
                  <SliderRow
                    label="旋转角度"
                    value={currentPlacement.rotate}
                    min={-180}
                    max={180}
                    step={0.5}
                    unit="°"
                    onChange={(v) => commitPlacement({ ...currentPlacement, rotate: roundTo(v, 1) })}
                  />
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-400">旋转中心 X</label>
                      <input
                        type="number"
                        step={1}
                        value={currentPlacement.pivotX}
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          if (Number.isFinite(num)) {
                            commitPlacement({ ...currentPlacement, pivotX: roundTo(num, 1) });
                          }
                        }}
                        className="w-full px-2.5 py-1.5 rounded bg-[#14141b] border border-[#2b2b3a] text-xs font-mono tabular-nums text-[#fbfbfa]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-400">旋转中心 Y</label>
                      <input
                        type="number"
                        step={1}
                        value={currentPlacement.pivotY}
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          if (Number.isFinite(num)) {
                            commitPlacement({ ...currentPlacement, pivotY: roundTo(num, 1) });
                          }
                        }}
                        className="w-full px-2.5 py-1.5 rounded bg-[#14141b] border border-[#2b2b3a] text-xs font-mono tabular-nums text-[#fbfbfa]"
                      />
                    </div>
                  </div>
                </div>
                {hasCustomMaskNote && (
                  <p className="text-[11px] leading-relaxed text-slate-400 border-t border-[#2b2b3a] pt-3">
                    提示：该饰品的耳朵/下巴遮罩路径或蝴蝶结颈带保持在代码中以确保贴合稳定，此处只调整素材本身的坐标、尺寸和旋转。
                  </p>
                )}
              </>
            )}

            {currentPlacement.kind === 'background' && (
              <>
                <SliderRow
                  label="水平焦点 X"
                  value={currentPlacement.posX}
                  min={0}
                  max={100}
                  step={0.5}
                  unit="%"
                  onChange={(v) => commitPlacement({ ...currentPlacement, posX: roundTo(v, 1) })}
                />
                <SliderRow
                  label="垂直焦点 Y"
                  value={currentPlacement.posY}
                  min={0}
                  max={100}
                  step={0.5}
                  unit="%"
                  onChange={(v) => commitPlacement({ ...currentPlacement, posY: roundTo(v, 1) })}
                />
                <p className="text-[11px] leading-relaxed text-slate-400 border-t border-[#2b2b3a] pt-3">
                  调整的是房间全景图裁切时的焦点位置，不影响商店缩略图。
                </p>
              </>
            )}

            {currentPlacement.kind === 'bed' && (
              <>
                <SliderRow
                  label="坐姿贴合深度 (depth)"
                  value={currentPlacement.depth}
                  min={0.05}
                  max={0.35}
                  step={0.005}
                  onChange={(v) => commitPlacement({ ...currentPlacement, depth: roundTo(v, 3) })}
                />
                <SliderRow
                  label="左右偏移"
                  value={currentPlacement.offsetX}
                  min={-30}
                  max={30}
                  step={0.5}
                  unit="cqw"
                  onChange={(v) => commitPlacement({ ...currentPlacement, offsetX: roundTo(v, 2) })}
                />
                <SliderRow
                  label="上下偏移"
                  value={currentPlacement.offsetY}
                  min={-30}
                  max={30}
                  step={0.5}
                  unit="cqh"
                  onChange={(v) => commitPlacement({ ...currentPlacement, offsetY: roundTo(v, 2) })}
                />
                <SliderRow
                  label="缩放比例"
                  value={currentPlacement.scale}
                  min={0.4}
                  max={2}
                  step={0.02}
                  unit="×"
                  onChange={(v) => commitPlacement({ ...currentPlacement, scale: roundTo(v, 2) })}
                />
              </>
            )}

            {currentPlacement.kind === 'prop' && (
              <>
                <SliderRow
                  label="左右偏移"
                  value={currentPlacement.offsetX}
                  min={-40}
                  max={40}
                  step={0.5}
                  unit="cqw"
                  onChange={(v) => commitPlacement({ ...currentPlacement, offsetX: roundTo(v, 2) })}
                />
                <SliderRow
                  label="上下偏移"
                  value={currentPlacement.offsetY}
                  min={-40}
                  max={40}
                  step={0.5}
                  unit="cqh"
                  onChange={(v) => commitPlacement({ ...currentPlacement, offsetY: roundTo(v, 2) })}
                />
                <SliderRow
                  label="缩放比例"
                  value={currentPlacement.scale}
                  min={0.4}
                  max={2}
                  step={0.02}
                  unit="×"
                  onChange={(v) => commitPlacement({ ...currentPlacement, scale: roundTo(v, 2) })}
                />
                <p className="text-[11px] leading-relaxed text-slate-400 border-t border-[#2b2b3a] pt-3">
                  基于当前响应式锚点做相对偏移与底边对齐缩放，不破坏多屏幕适配骨架。
                </p>
              </>
            )}
          </div>

          <div className="border-t border-[#2b2b3a] pt-4 space-y-1.5">
            <div className="text-[11px] text-slate-400">当前配置 JSON</div>
            <pre className="p-2.5 rounded-lg bg-[#14141b] border border-[#2b2b3a] text-[11px] font-mono text-slate-300 overflow-x-auto">
              {isCustomized
                ? JSON.stringify(currentPlacement, null, 2)
                : '// 未自定义，完全沿用代码内置位置'}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
};
