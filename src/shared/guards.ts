import type {
  AtlasManifest,
  AudioManifest,
  GameData,
  MapData,
  MapIndexEntry,
  SaveGameSnapshot,
  ScenarioDef,
  ScenarioIndexEntry,
} from './types';

export function isAudioManifest(value: unknown): value is AudioManifest {
  if (!isRecord(value)) return false;
  return (
    typeof value['version'] === 'string' &&
    isRecord(value['music']) &&
    isRecord(value['sounds'])
  );
}

export function isScenarioIndex(value: unknown): value is ScenarioIndexEntry[] {
  return (
    Array.isArray(value) &&
    value.every(
      (e) =>
        isRecord(e) &&
        typeof e['id'] === 'string' &&
        typeof e['name'] === 'string' &&
        typeof e['file'] === 'string',
    )
  );
}

export function isScenarioDef(value: unknown): value is ScenarioDef {
  if (!isRecord(value)) return false;
  return (
    typeof value['id'] === 'string' &&
    typeof value['name'] === 'string' &&
    typeof value['mapId'] === 'string' &&
    Array.isArray(value['events'])
  );
}

export function isSaveGameSnapshot(value: unknown): value is SaveGameSnapshot {
  if (!isRecord(value)) return false;
  return (
    value['version'] === 1 &&
    typeof value['mapId'] === 'string' &&
    typeof value['seed'] === 'number' &&
    typeof value['prngState'] === 'number' &&
    typeof value['tick'] === 'number' &&
    typeof value['paused'] === 'boolean' &&
    typeof value['activeIslandId'] === 'number' &&
    typeof value['nextInstanceId'] === 'number' &&
    typeof value['nextShipId'] === 'number' &&
    typeof value['nextCollectorId'] === 'number' &&
    typeof value['walletGold'] === 'number' &&
    Array.isArray(value['settledIslands']) &&
    Array.isArray(value['settlements']) &&
    Array.isArray(value['warehouses']) &&
    Array.isArray(value['claimedTiles']) &&
    Array.isArray(value['buildings']) &&
    Array.isArray(value['econStates']) &&
    Array.isArray(value['collectors']) &&
    Array.isArray(value['ships'])
  );
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function isGameData(value: unknown): value is GameData {
  if (!isRecord(value)) return false;
  return (
    typeof value['version'] === 'string' &&
    isRecord(value['resources']) &&
    Array.isArray(value['tiers']) &&
    isRecord(value['tileSets']) &&
    isRecord(value['groundClasses']) &&
    isRecord(value['balance']) &&
    isRecord(value['buildings']) &&
    isRecord(value['units']) &&
    isRecord(value['actionSetIndex']) &&
    isRecord(value['tileSetIndex'])
  );
}

export function isMapData(value: unknown): value is MapData {
  if (!isRecord(value)) return false;
  return (
    typeof value['id'] === 'string' &&
    typeof value['name'] === 'string' &&
    isRecord(value['bounds']) &&
    Array.isArray(value['islands']) &&
    Array.isArray(value['tiles'])
  );
}

export function isMapIndex(value: unknown): value is MapIndexEntry[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry['id'] === 'string' &&
        typeof entry['file'] === 'string' &&
        typeof entry['tileCount'] === 'number',
    )
  );
}

export function isAtlasManifest(value: unknown): value is AtlasManifest {
  if (!isRecord(value)) return false;
  if (typeof value['version'] !== 'string' || !isRecord(value['categories'])) return false;
  return Object.values(value['categories']).every((entry) => isStringArray(entry));
}
