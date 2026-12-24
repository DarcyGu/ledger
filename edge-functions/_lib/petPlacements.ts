import type { PetCatalogCategory } from './petConfig.ts';

export interface PetAccessoryPlacement {
  kind: 'accessory';
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: number;
  pivotX: number;
  pivotY: number;
}

export interface PetBackgroundPlacement {
  kind: 'background';
  posX: number;
  posY: number;
  zoom?: number;
}

export interface PetBedPlacement {
  kind: 'bed';
  depth: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  rotate?: number;
}

export interface PetRoomPropPlacement {
  kind: 'prop';
  offsetX: number;
  offsetY: number;
  scale: number;
  rotate?: number;
}

export type PetItemPlacement =
  | PetAccessoryPlacement
  | PetBackgroundPlacement
  | PetBedPlacement
  | PetRoomPropPlacement;

export type PetPlacementsMap = Record<string, PetItemPlacement>;

// Exact built-in coordinates preserved 1:1 from PetArtwork.tsx (512 × 768 portrait).
export const DEFAULT_ACCESSORY_PLACEMENTS: Record<string, PetAccessoryPlacement> = {
  acc_santa_hat: { kind: 'accessory', x: 117, y: -42, width: 400, height: 243, rotate: 3, pivotX: 256, pivotY: 106 },
  acc_bow: { kind: 'accessory', x: 179, y: 318, width: 155, height: 118, rotate: -3, pivotX: 257, pivotY: 337 },
  acc_scarf: { kind: 'accessory', x: 79, y: 258, width: 352, height: 258, rotate: -2, pivotX: 258, pivotY: 330 },
  acc_glasses: { kind: 'accessory', x: 142, y: 168, width: 231, height: 97, rotate: -5, pivotX: 257, pivotY: 217 },
  acc_beret: { kind: 'accessory', x: 149, y: -20, width: 213, height: 135, rotate: 11, pivotX: 255, pivotY: 92 },
  acc_crown: { kind: 'accessory', x: 168, y: -19, width: 178, height: 120, rotate: -9, pivotX: 257, pivotY: 85 },
};

// Exact built-in CSS values preserved 1:1 from PetRoom.css.
export const DEFAULT_BACKGROUND_PLACEMENT: PetBackgroundPlacement = {
  kind: 'background',
  posX: 52,
  posY: 55,
};

export const DEFAULT_BACKGROUND_PLACEMENTS: Record<string, PetBackgroundPlacement> = {
  bg_snow: { kind: 'background', posX: 66, posY: 53 },
};

export const DEFAULT_BED_DEPTH = 0.18;

export const DEFAULT_BED_DEPTHS: Record<string, number> = {
  bed_wicker: 0.17,
};

export function getDefaultPetPlacement(id: string, category: PetCatalogCategory): PetItemPlacement {
  if (category === 'accessory') {
    const exact = DEFAULT_ACCESSORY_PLACEMENTS[id];
    return exact
      ? { ...exact }
      : { kind: 'accessory', x: 156, y: 120, width: 200, height: 150, rotate: 0, pivotX: 256, pivotY: 195 };
  }
  if (category === 'background') {
    const exact = DEFAULT_BACKGROUND_PLACEMENTS[id] ?? DEFAULT_BACKGROUND_PLACEMENT;
    return { ...exact };
  }
  if (category === 'bed') {
    return {
      kind: 'bed',
      depth: DEFAULT_BED_DEPTHS[id] ?? DEFAULT_BED_DEPTH,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
    };
  }
  return {
    kind: 'prop',
    offsetX: 0,
    offsetY: 0,
    scale: 1,
  };
}

export function isSamePetPlacement(a: PetItemPlacement, b: PetItemPlacement): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'accessory' && b.kind === 'accessory') {
    return a.x === b.x
      && a.y === b.y
      && a.width === b.width
      && a.height === b.height
      && a.rotate === b.rotate
      && a.pivotX === b.pivotX
      && a.pivotY === b.pivotY;
  }
  if (a.kind === 'background' && b.kind === 'background') {
    return a.posX === b.posX && a.posY === b.posY && (a.zoom ?? 1) === (b.zoom ?? 1);
  }
  if (a.kind === 'bed' && b.kind === 'bed') {
    return a.depth === b.depth
      && a.offsetX === b.offsetX
      && a.offsetY === b.offsetY
      && a.scale === b.scale && (a.rotate ?? 0) === (b.rotate ?? 0);
  }
  if (a.kind === 'prop' && b.kind === 'prop') {
    return a.offsetX === b.offsetX && a.offsetY === b.offsetY && a.scale === b.scale && (a.rotate ?? 0) === (b.rotate ?? 0);
  }
  return false;
}

function clampNum(value: unknown, fallback: number, min: number, max: number, digits = 2): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(min, Math.min(max, num));
  const factor = 10 ** digits;
  return Math.round(clamped * factor) / factor;
}

const PLACEMENT_ID_RE = /^[a-z0-9_]{2,48}$/;

export function sanitizePetPlacement(raw: unknown): PetItemPlacement | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.kind === 'accessory') {
    return {
      kind: 'accessory',
      x: clampNum(obj.x, 156, -400, 700, 1),
      y: clampNum(obj.y, 120, -400, 900, 1),
      width: clampNum(obj.width, 200, 16, 900, 1),
      height: clampNum(obj.height, 150, 16, 900, 1),
      rotate: clampNum(obj.rotate, 0, -180, 180, 1),
      pivotX: clampNum(obj.pivotX, 256, -200, 712, 1),
      pivotY: clampNum(obj.pivotY, 195, -200, 968, 1),
    };
  }
  if (obj.kind === 'background') {
    return {
      kind: 'background',
      ...(obj.zoom ? { zoom: clampNum(obj.zoom, 1, 1, 3) } : {}),
      posX: clampNum(obj.posX, 52, 0, 100, 1),
      posY: clampNum(obj.posY, 55, 0, 100, 1),
    };
  }
  if (obj.kind === 'bed') {
    return {
      kind: 'bed',
      depth: clampNum(obj.depth, DEFAULT_BED_DEPTH, 0, 0.5, 3),
      offsetX: clampNum(obj.offsetX, 0, -40, 40, 2),
      offsetY: clampNum(obj.offsetY, 0, -40, 40, 2),
      ...(obj.rotate ? { rotate: clampNum(obj.rotate, 0, -180, 180, 1) } : {}),
      scale: clampNum(obj.scale, 1, 0.3, 2.5, 2),
    };
  }
  if (obj.kind === 'prop') {
    return {
      kind: 'prop',
      offsetX: clampNum(obj.offsetX, 0, -50, 50, 2),
      offsetY: clampNum(obj.offsetY, 0, -50, 50, 2),
      ...(obj.rotate ? { rotate: clampNum(obj.rotate, 0, -180, 180, 1) } : {}),
      scale: clampNum(obj.scale, 1, 0.3, 2.5, 2),
    };
  }
  return null;
}

export function sanitizePetPlacementsMap(raw: unknown): PetPlacementsMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: PetPlacementsMap = {};
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    const cleanId = id.trim().toLowerCase();
    if (!PLACEMENT_ID_RE.test(cleanId) || cleanId in Object.prototype) continue;
    const sanitized = sanitizePetPlacement(entry);
    if (!sanitized) continue;
    out[cleanId] = sanitized;
  }
  return out;
}

export function clonePetPlacementsMap(map: PetPlacementsMap): PetPlacementsMap {
  const out: PetPlacementsMap = {};
  for (const [id, value] of Object.entries(map)) {
    out[id] = { ...value };
  }
  return out;
}
