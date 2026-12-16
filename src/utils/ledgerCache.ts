import type { BootstrapResponse } from '../api/client';

// Only access a snapshot after the server has confirmed BOTH account IDs.
// A cached balance or a pet is never used to authorize a purchase.
type Snapshot = Omit<BootstrapResponse, 'pet'>;
const storeName = 'accounts';
let database: Promise<IDBDatabase> | undefined;

function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('daxi-ledger-cache', 1);
    req.onupgradeneeded = () => req.result.createObjectStore(storeName);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function readLedgerCache(uid: string, pid: string | null): Promise<Snapshot | null> {
  try {
    const db = await open();
    return await new Promise<Snapshot | null>(resolve => {
      const req = db.transaction(storeName).objectStore(storeName).get(uid);
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        const row = req.result;
        resolve(row?.user?.id === uid && (row.partner?.id ?? null) === pid &&
          Array.isArray(row.expenses) && Date.now() - row.savedAt < 7 * 86400000 ? row : null);
      };
    });
  } catch { return null; }
}

export async function writeLedgerCache(uid: string, value: Snapshot | null) {
  try {
    const db = await open();
    const store = db.transaction(storeName, 'readwrite').objectStore(storeName);
    if (!value) store.delete(uid);
    else {
      const { user, partner, expenses } = value;
      store.put({ user, partner, expenses, savedAt: Date.now() }, uid);
    }
  } catch { /* Cache is optional, e.g. when storage is unavailable. */ }
}
