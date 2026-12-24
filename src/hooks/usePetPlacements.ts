import { useSyncExternalStore } from 'react';
import { sanitizeRuntimeConfig, type RuntimeConfig } from '../../edge-functions/_lib/runtimeConfig';

type Snapshot = { version: number; pet: RuntimeConfig['pet'] };
const cacheKey = 'daxi-pet-public-v2';
const listeners = new Set<() => void>();
let pending: Promise<void> | undefined;
let timer: number;

function initial(): Snapshot {
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) return sanitizeRuntimeConfig(JSON.parse(cached));
  } catch { /* private mode */ }
  return sanitizeRuntimeConfig({});
}

let snapshot = initial();
export function refreshPetConfig(): Promise<void> {
  if (pending) return pending;
  pending = fetch('/api/config/public', { cache: 'no-store' }).then(async response => {
    if (!response.ok) return;
    const data = await response.json();
    if (!Array.isArray(data?.pet?.catalog) || !Number.isSafeInteger(data.version) || data.version < snapshot.version) return;
    const { pet, version } = sanitizeRuntimeConfig({
      version: data.version,
      pet: { ...data.pet, catalog: [...data.pet.catalog, ...(data.pet.unlistedCatalog ?? [])] },
    });
    if (version === snapshot.version && JSON.stringify(pet) === JSON.stringify(snapshot.pet)) return;
    snapshot = { pet, version };
    try { localStorage.setItem(cacheKey, JSON.stringify(snapshot)); } catch { /* private mode */ }
    listeners.forEach(notify => notify());
  }).catch(() => { /* retain the last complete catalog offline */ }).finally(() => { pending = undefined; });
  return pending;
}

function visibleRefresh() {
  if (document.visibilityState !== 'hidden') void refreshPetConfig();
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    visibleRefresh();
    timer = window.setInterval(visibleRefresh, 25_000);
    document.addEventListener('visibilitychange', visibleRefresh);
    window.addEventListener('focus', visibleRefresh);
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visibleRefresh);
      window.removeEventListener('focus', visibleRefresh);
    }
  };
}

const skip = () => () => {};
const read = () => snapshot;
export function usePetConfig(override?: RuntimeConfig['pet']) {
  const current = useSyncExternalStore(override ? skip : subscribe, read, read);
  return override ?? current.pet;
}
