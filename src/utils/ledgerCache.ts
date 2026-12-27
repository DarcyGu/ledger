import { monthVersion, type MonthlyBook } from './monthlyLedger';
import type { Expense } from '../types/expense';
import type { BootstrapResponse } from '../api/client';

// Only access a snapshot after the server has confirmed BOTH account IDs.
// A cached balance or a pet is never used to authorize a purchase.
type Snapshot = Omit<BootstrapResponse, 'pet'>;
const prefix = (uid: string) => 'v2:' + uid + ':';
const maxAge = 7 * 86400000;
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
      const req = db.transaction(storeName).objectStore(storeName).get(prefix(uid));
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        const row = req.result;
        resolve(row?.user?.id === uid && (row.partner?.id ?? null) === pid &&
          Array.isArray(row.expenses) && Date.now() - row.savedAt < maxAge ? row : null);
      };
    });
  } catch { return null; }
}

export async function writeLedgerCache(uid: string, value: Snapshot | null) {
  try {
    const db = await open();
    const store = db.transaction(storeName, 'readwrite').objectStore(storeName);
    const key = prefix(uid);
    store.delete(uid); // legacy all-history snapshot
    if (!value) store.delete(IDBKeyRange.bound(key, key + '\uffff'));
    else {
      const { user, partner, expenses, page } = value;
      store.put({ user, partner, expenses, page, savedAt: Date.now() }, key);
    }
  } catch { /* Cache is optional, e.g. when storage is unavailable. */ }
}

// Historical pages are keyed by both verified identities and reusable only
// when the current server manifest still matches both month revisions.
export async function readMonthCache(book: MonthlyBook, months: string[]) {
  const hits = new Map<string, Expense[]>();
  try {
    const db = await open();
    const store = db.transaction(storeName).objectStore(storeName);
    await Promise.all(months.map(month => new Promise<void>(resolve => {
      const req = store.get('v2:' + book.scope + ':' + month);
      req.onerror = () => resolve();
      req.onsuccess = () => {
        const row = req.result;
        if (row?.version === monthVersion(book.page, month) &&
            Date.now() - row.savedAt < maxAge && Array.isArray(row.rows)) hits.set(month, row.rows);
        resolve();
      };
    })));
  } catch { /* Storage disabled. */ }
  return hits;
}

export async function writeMonthCache(book: MonthlyBook, months: string[]) {
  try {
    const db = await open();
    const store = db.transaction(storeName, 'readwrite').objectStore(storeName);
    const pages = new Map(months.map(m => [m, [] as Expense[]]));
    for (const item of book.rows) pages.get(item.date.slice(0, 7))?.push(item);
    for (const [month, rows] of pages) {
      store.put({ version: monthVersion(book.page, month), savedAt: Date.now(), rows },
        'v2:' + book.scope + ':' + month);
    }
  } catch { /* Storage disabled or full. */ }
}
