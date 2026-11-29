import { isSaveGameSnapshot } from '../shared/guards';
import type { SaveGameSnapshot } from '../shared/types';

const DB_NAME = 'unknown-horizons-web-saves';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';

function openSaveDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'slotId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveToIndexedDb(snapshot: SaveGameSnapshot, slotId = 'quicksave'): Promise<void> {
  const db = await openSaveDb();
  const payload = {
    slotId,
    snapshot: { ...snapshot, savedAtIso: new Date().toISOString() },
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(payload);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to write savegame'));
  });
  db.close();
}

export async function loadFromIndexedDb(slotId = 'quicksave'): Promise<SaveGameSnapshot | null> {
  const db = await openSaveDb();
  const record = await new Promise<{ slotId: string; snapshot: unknown } | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(slotId);
    req.onsuccess = () => resolve(req.result as { slotId: string; snapshot: unknown } | undefined);
    req.onerror = () => reject(req.error ?? new Error('Failed to read savegame'));
  });
  db.close();
  if (!record || !isSaveGameSnapshot(record.snapshot)) return null;
  return record.snapshot;
}

export function downloadSnapshotJson(snapshot: SaveGameSnapshot): void {
  const enriched: SaveGameSnapshot = {
    ...snapshot,
    savedAtIso: new Date().toISOString(),
  };
  const blob = new Blob([JSON.stringify(enriched, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `uh-${snapshot.mapId}-tick${snapshot.tick}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function parseImportedSnapshot(jsonText: string): SaveGameSnapshot {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isSaveGameSnapshot(parsed)) {
    throw new Error('Ungültige Spielstand-Datei (Formatfehler).');
  }
  return parsed;
}
