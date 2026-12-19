import type { Library } from '../types';

/** Cópia local da biblioteca (IndexedDB) para abrir na hora, antes de a rede responder. */
const DB = 'kalim-cache';
const STORE = 'lib';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function cacheKey(owner: string, repo: string, branch: string, path: string): string {
  return [owner.trim(), repo.trim(), branch.trim(), path.trim()].join('|');
}

export async function readCachedLibrary(key: string): Promise<Library | null> {
  try {
    const db = await open();
    return await new Promise((resolve) => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => {
        const v = r.result as Library | undefined;
        resolve(v && Array.isArray(v.items) ? v : null);
      };
      r.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function writeCachedLibrary(key: string, lib: Library): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(lib, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // cache é só um atalho
  }
}
