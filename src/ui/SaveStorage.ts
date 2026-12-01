import { isSaveGameSnapshot } from '../shared/guards';
import type { SaveGameSnapshot } from '../shared/types';

const DB_NAME = 'unknown-horizons-web-saves';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const AUTO_SAVE_SLOTS = ['autosave-1', 'autosave-2', 'autosave-3'] as const;

export interface SaveSlotMeta {
  readonly slotId: string;
  readonly name: string;
  readonly mapId: string;
  readonly mapName: string;
  readonly tick: number;
  readonly inhabitants: number;
  readonly gold: number;
  readonly savedAtIso: string;
  readonly isAutoSave: boolean;
}

interface StoredSaveRecord {
  slotId: string;
  name?: string;
  mapName?: string;
  inhabitants?: number;
  isAutoSave?: boolean;
  savedAtIso?: string;
  snapshot: SaveGameSnapshot;
}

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
    req.onerror = () => reject(req.error ?? new Error('Speicherdatenbank konnte nicht geöffnet werden.'));
  });
}

function recordToMeta(rec: StoredSaveRecord): SaveSlotMeta | null {
  if (!rec || !isSaveGameSnapshot(rec.snapshot)) return null;
  const snap = rec.snapshot;
  const savedAtIso = rec.savedAtIso ?? snap.savedAtIso ?? '';
  const isAutoSave = Boolean(rec.isAutoSave || rec.slotId.startsWith('autosave'));
  let inhabitants = rec.inhabitants ?? 0;
  if (inhabitants === 0 && Array.isArray(snap.econStates)) {
    for (const st of snap.econStates) {
      if (st && typeof st.inhabitants === 'number') inhabitants += st.inhabitants;
    }
  }
  const fallbackName =
    rec.slotId === 'quicksave'
      ? 'Schnellspeicherung'
      : isAutoSave
        ? `Auto-Speicherung (${rec.slotId.replace('autosave-', '#')})`
        : rec.slotId;
  return {
    slotId: rec.slotId,
    name: rec.name?.trim() || fallbackName,
    mapId: snap.mapId,
    mapName: rec.mapName?.trim() || snap.mapId,
    tick: snap.tick,
    inhabitants,
    gold: Math.round(snap.walletGold),
    savedAtIso,
    isAutoSave,
  };
}

export async function saveToIndexedDb(
  snapshot: SaveGameSnapshot,
  slotId = 'quicksave',
  meta?: { name?: string; mapName?: string; inhabitants?: number; isAutoSave?: boolean },
): Promise<SaveSlotMeta> {
  const db = await openSaveDb();
  const savedAtIso = new Date().toISOString();
  const enrichedSnapshot: SaveGameSnapshot = { ...snapshot, savedAtIso };
  const payload: StoredSaveRecord = {
    slotId,
    name: meta?.name ?? (slotId === 'quicksave' ? 'Schnellspeicherung' : slotId),
    mapName: meta?.mapName ?? snapshot.mapId,
    inhabitants: meta?.inhabitants ?? 0,
    isAutoSave: meta?.isAutoSave ?? slotId.startsWith('autosave'),
    savedAtIso,
    snapshot: enrichedSnapshot,
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(payload);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Spielstand konnte nicht gespeichert werden.'));
  });
  db.close();
  return recordToMeta(payload)!;
}

export async function saveNamedSlot(
  name: string,
  snapshot: SaveGameSnapshot,
  meta?: { mapName?: string; inhabitants?: number },
): Promise<SaveSlotMeta> {
  const trimmed = name.trim() || `Spielstand ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9äöüß]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const slotId = `slot-${slug || 'save'}-${Date.now().toString(36)}`;
  return saveToIndexedDb(snapshot, slotId, {
    name: trimmed,
    mapName: meta?.mapName,
    inhabitants: meta?.inhabitants,
    isAutoSave: false,
  });
}

export async function saveAutoSlot(
  snapshot: SaveGameSnapshot,
  meta?: { mapName?: string; inhabitants?: number },
): Promise<SaveSlotMeta> {
  const existing = await listSaveSlots();
  const autoById = new Map(existing.filter((s) => s.isAutoSave).map((s) => [s.slotId, s]));
  // Pick first unused autosave slot, else overwrite the oldest one
  let targetSlot: string = AUTO_SAVE_SLOTS[0];
  let oldestTime = Infinity;
  for (const candidate of AUTO_SAVE_SLOTS) {
    const found = autoById.get(candidate);
    if (!found) {
      targetSlot = candidate;
      break;
    }
    const ts = Date.parse(found.savedAtIso || '') || 0;
    if (ts < oldestTime) {
      oldestTime = ts;
      targetSlot = candidate;
    }
  }
  const slotNum = targetSlot.replace('autosave-', '#');
  return saveToIndexedDb(snapshot, targetSlot, {
    name: `Auto-Speicherung ${slotNum}`,
    mapName: meta?.mapName,
    inhabitants: meta?.inhabitants,
    isAutoSave: true,
  });
}

export async function listSaveSlots(): Promise<SaveSlotMeta[]> {
  const db = await openSaveDb();
  const records = await new Promise<StoredSaveRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve((req.result as StoredSaveRecord[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error('Spielstände konnten nicht gelesen werden.'));
  });
  db.close();
  const metas: SaveSlotMeta[] = [];
  for (const rec of records) {
    const m = recordToMeta(rec);
    if (m) metas.push(m);
  }
  metas.sort((a, b) => {
    const ta = Date.parse(a.savedAtIso || '') || 0;
    const tb = Date.parse(b.savedAtIso || '') || 0;
    return tb - ta;
  });
  return metas;
}

export async function deleteSaveSlot(slotId: string): Promise<void> {
  const db = await openSaveDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(slotId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Spielstand konnte nicht gelöscht werden.'));
  });
  db.close();
}

export async function loadFromIndexedDb(slotId = 'quicksave'): Promise<SaveGameSnapshot | null> {
  const db = await openSaveDb();
  const record = await new Promise<StoredSaveRecord | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(slotId);
    req.onsuccess = () => resolve(req.result as StoredSaveRecord | undefined);
    req.onerror = () => reject(req.error ?? new Error('Spielstand konnte nicht geladen werden.'));
  });
  db.close();
  if (!record || !isSaveGameSnapshot(record.snapshot)) return null;
  return record.snapshot;
}

export function downloadSnapshotJson(snapshot: SaveGameSnapshot, label?: string): void {
  const enriched: SaveGameSnapshot = {
    ...snapshot,
    savedAtIso: new Date().toISOString(),
  };
  const blob = new Blob([JSON.stringify(enriched, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeLabel = label ? label.replace(/[^a-zA-Z0-9_-]+/g, '_') : snapshot.mapId;
  a.download = `uh-${safeLabel}-tick${snapshot.tick}.json`;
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
