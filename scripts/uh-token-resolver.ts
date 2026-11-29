import { BUILDINGS, RES, TIER, UNITS } from '../src/shared/constants.ts';

const TOKEN_TABLES: Record<string, Record<string, number>> = {
  BUILDINGS,
  RES,
  UNITS,
  TIER,
};

/** Resolves UH symbolic tokens like `BUILDINGS.WAREHOUSE` or `RES.BOARDS` into numeric IDs. */
export function resolveToken(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const dotIdx = value.indexOf('.');
  if (dotIdx <= 0) return value;
  const prefix = value.slice(0, dotIdx);
  const table = TOKEN_TABLES[prefix];
  if (!table) return value;
  const member = value.slice(dotIdx + 1);
  const resolved = table[member];
  if (resolved === undefined) {
    throw new Error(`Unknown UH constant token: ${value}`);
  }
  return resolved;
}

/** Recursively resolves symbolic tokens across objects, arrays, and object keys. */
export function resolveGameTokens(data: unknown): unknown {
  if (Array.isArray(data)) {
    return data.map((item) => resolveGameTokens(item));
  }
  if (data !== null && typeof data === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) {
      const resolvedKey = String(resolveToken(k));
      out[resolvedKey] = resolveGameTokens(v);
    }
    return out;
  }
  return resolveToken(data);
}

/** Strips Unknown Horizons' `_ ` gettext marker prefix from display strings. */
export function cleanLabel(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.startsWith('_ ') ? raw.slice(2).trim() : raw.trim();
}
