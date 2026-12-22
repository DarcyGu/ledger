import { useEffect, useState } from 'react';
import { sanitizePetPlacementsMap, type PetPlacementsMap } from '../../edge-functions/_lib/petPlacements';

const STORAGE_KEY = 'daxi-pet-placements-v1';
const REFRESH_TTL_MS = 20_000;

let cachedPlacements: PetPlacementsMap = readStoredPlacements();
let lastFetchedAt = 0;
let inflight: Promise<PetPlacementsMap> | null = null;
const listeners = new Set<(next: PetPlacementsMap) => void>();

function readStoredPlacements(): PetPlacementsMap {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(STORAGE_KEY);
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
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
}

export function setCachedPetPlacements(next: PetPlacementsMap): void {
  cachedPlacements = sanitizePetPlacementsMap(next);
  lastFetchedAt = Date.now();
  writeStoredPlacements(cachedPlacements);
  listeners.forEach((cb) => cb(cachedPlacements));
}

async function fetchPlacements(): Promise<PetPlacementsMap> {
  if (inflight) return inflight;
  inflight = fetch('/api/config/public', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return cachedPlacements;
      const data = (await res.json()) as { pet?: { placements?: unknown } };
      if (data?.pet && 'placements' in data.pet) {
        const next = sanitizePetPlacementsMap(data.pet.placements);
        setCachedPetPlacements(next);
        return next;
      }
      return cachedPlacements;
    })
    .catch(() => cachedPlacements)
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
    listeners.add(onUpdate);
    if (Date.now() - lastFetchedAt > REFRESH_TTL_MS) {
      void fetchPlacements();
    }
    return () => {
      listeners.delete(onUpdate);
    };
  }, [override]);

  return override ?? placements;
}
