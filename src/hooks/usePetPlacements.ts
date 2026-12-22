import { useEffect, useState } from 'react';
import {
  PET_CATALOG,
  sanitizePetImageUrl,
  type PetCatalogCategory,
  type PetCatalogItem,
  type PetCatalogSlot,
} from '../../edge-functions/_lib/petConfig';
import { sanitizePetPlacementsMap, type PetPlacementsMap } from '../../edge-functions/_lib/petPlacements';

const PLACEMENTS_STORAGE_KEY = 'daxi-pet-placements-v1';
const CATALOG_STORAGE_KEY = 'daxi-pet-catalog-v1';
const REFRESH_TTL_MS = 20_000;

const VALID_CATEGORIES = new Set<PetCatalogCategory>(['background', 'bed', 'accessory', 'toy', 'decor']);
const VALID_SLOTS = new Set<PetCatalogSlot>(['neck', 'head', 'eyes', 'background', 'bed', 'toy', 'left', 'right', 'window']);
const ITEM_ID_RE = /^[a-z0-9_]{2,48}$/;

function defaultCatalog(): PetCatalogItem[] {
  return PET_CATALOG.map((item) => ({ ...item, enabled: true }));
}

function sanitizeClientCatalog(raw: unknown): PetCatalogItem[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: PetCatalogItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : '';
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 24) : '';
    const category = obj.category as PetCatalogCategory;
    const slot = obj.slot as PetCatalogSlot;
    if (!ITEM_ID_RE.test(id) || seen.has(id) || !name) continue;
    if (!VALID_CATEGORIES.has(category) || !VALID_SLOTS.has(slot)) continue;
    const rawPrice = typeof obj.price === 'number' ? obj.price : Number(obj.price);
    const price = Number.isFinite(rawPrice) ? Math.max(0, Math.min(999999, Math.round(rawPrice))) : 0;
    const imageUrl = sanitizePetImageUrl(obj.imageUrl);
    seen.add(id);
    out.push({
      id,
      name,
      category,
      slot,
      price,
      enabled: obj.enabled !== false,
      ...(imageUrl ? { imageUrl } : {}),
    });
    if (out.length >= 100) break;
  }
  return out.length > 0 ? out : null;
}

function readStoredPlacements(): PetPlacementsMap {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(PLACEMENTS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizePetPlacementsMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

function writeStoredPlacements(next: PetPlacementsMap): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (Object.keys(next).length === 0) {
      window.localStorage.removeItem(PLACEMENTS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(PLACEMENTS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
}

function readStoredCatalog(): PetCatalogItem[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaultCatalog();
    const raw = window.localStorage.getItem(CATALOG_STORAGE_KEY);
    if (!raw) return defaultCatalog();
    return sanitizeClientCatalog(JSON.parse(raw)) ?? defaultCatalog();
  } catch {
    return defaultCatalog();
  }
}

function writeStoredCatalog(next: PetCatalogItem[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

let cachedPlacements: PetPlacementsMap = readStoredPlacements();
let cachedCatalog: PetCatalogItem[] = readStoredCatalog();
let cachedImageMap: Map<string, string> = buildImageMap(cachedCatalog);
let lastFetchedAt = 0;
let inflight: Promise<void> | null = null;
const placementListeners = new Set<(next: PetPlacementsMap) => void>();
const catalogListeners = new Set<(next: PetCatalogItem[]) => void>();

function buildImageMap(catalog: readonly PetCatalogItem[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const item of catalog) {
    if (item.imageUrl) {
      map.set(item.id, item.imageUrl);
    }
  }
  return map;
}

export function getCachedPetImageUrl(id: string): string | undefined {
  return cachedImageMap.get(id);
}

export function setCachedPetPlacements(next: PetPlacementsMap): void {
  cachedPlacements = sanitizePetPlacementsMap(next);
  lastFetchedAt = Date.now();
  writeStoredPlacements(cachedPlacements);
  placementListeners.forEach((cb) => cb(cachedPlacements));
}

export function setCachedPetCatalog(next: readonly PetCatalogItem[]): void {
  const sanitized = sanitizeClientCatalog(next);
  if (!sanitized) return;
  cachedCatalog = sanitized;
  cachedImageMap = buildImageMap(sanitized);
  lastFetchedAt = Date.now();
  writeStoredCatalog(sanitized);
  catalogListeners.forEach((cb) => cb(cachedCatalog));
}

async function fetchPublicPetConfig(): Promise<void> {
  if (inflight) return inflight;
  inflight = fetch('/api/config/public', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return;
      const data = (await res.json()) as {
        pet?: {
          placements?: unknown;
          catalog?: unknown;
          unlistedCatalog?: unknown;
        };
      };
      if (data?.pet && 'placements' in data.pet) {
        setCachedPetPlacements(sanitizePetPlacementsMap(data.pet.placements));
      }
      if (data?.pet && Array.isArray(data.pet.catalog)) {
        const listed = (sanitizeClientCatalog(data.pet.catalog) ?? []).map((item) => ({
          ...item,
          enabled: true,
        }));
        const unlistedRaw = Array.isArray(data.pet.unlistedCatalog)
          ? (sanitizeClientCatalog(data.pet.unlistedCatalog) ?? []).map((item) => ({
              ...item,
              enabled: false,
            }))
          : [];
        const merged = [...listed, ...unlistedRaw];
        if (merged.length > 0) {
          setCachedPetCatalog(merged);
        }
      }
    })
    .catch(() => {})
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function usePetPlacements(override?: PetPlacementsMap): PetPlacementsMap {
  const [placements, setPlacements] = useState<PetPlacementsMap>(override ?? cachedPlacements);

  useEffect(() => {
    if (override) {
      setPlacements(override);
      return;
    }
    setPlacements(cachedPlacements);
    const onUpdate = (next: PetPlacementsMap) => setPlacements(next);
    placementListeners.add(onUpdate);
    if (Date.now() - lastFetchedAt > REFRESH_TTL_MS) {
      void fetchPublicPetConfig();
    }
    return () => {
      placementListeners.delete(onUpdate);
    };
  }, [override]);

  return override ?? placements;
}

export function usePetCatalog(override?: PetCatalogItem[]): PetCatalogItem[] {
  const [catalog, setCatalog] = useState<PetCatalogItem[]>(override ?? cachedCatalog);

  useEffect(() => {
    if (override) {
      setCatalog(override);
      return;
    }
    setCatalog(cachedCatalog);
    const onUpdate = (next: PetCatalogItem[]) => setCatalog(next);
    catalogListeners.add(onUpdate);
    if (Date.now() - lastFetchedAt > REFRESH_TTL_MS) {
      void fetchPublicPetConfig();
    }
    return () => {
      catalogListeners.delete(onUpdate);
    };
  }, [override]);

  return override ?? catalog;
}
