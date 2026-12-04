import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_ANIMATION_LENGTH_MS } from '../src/shared/constants.ts';
import type { ActionSetMap, AnimSequence, TileSetMap } from '../src/shared/types.ts';

export interface GfxScanResult {
  actionSetIndex: ActionSetMap;
  tileSetIndex: TileSetMap;
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

function listDirsSorted(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== '.DS_Store')
    .map((d) => d.name)
    .sort();
}

function sortFrameFiles(files: string[]): string[] {
  return [...files].sort((a, b) => {
    const ma = /\d+/.exec(a);
    const mb = /\d+/.exec(b);
    const na = ma ? Number.parseInt(ma[0], 10) : 0;
    const nb = mb ? Number.parseInt(mb[0], 10) : 0;
    return na !== nb ? na - nb : a.localeCompare(b);
  });
}

function loadFramesForRotation(rotDir: string, gfxRoot: string): string[] {
  const pngs = fs
    .readdirSync(rotDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.png'))
    .map((d) => d.name);
  const sorted = sortFrameFiles(pngs);
  return sorted.map((file) => toPosix(path.relative(gfxRoot, path.join(rotDir, file))));
}

function loadActionRotations(actionDir: string, gfxRoot: string): Record<number, AnimSequence> {
  const entries = fs.readdirSync(actionDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  let durationMs = DEFAULT_ANIMATION_LENGTH_MS;
  const rotDirs: string[] = [];
  for (const ent of entries) {
    if (ent.name === '.DS_Store') continue;
    if (ent.name.startsWith('tm_')) {
      const parsed = Number.parseInt(ent.name.slice(3), 10);
      if (Number.isFinite(parsed) && parsed > 0) durationMs = parsed;
    } else if (ent.isDirectory()) {
      rotDirs.push(ent.name);
    }
  }
  const rotations: Record<number, AnimSequence> = {};
  for (const rotStr of rotDirs) {
    const rot = Number.parseInt(rotStr, 10);
    if (!Number.isFinite(rot)) continue;
    const frames = loadFramesForRotation(path.join(actionDir, rotStr), gfxRoot);
    if (frames.length > 0) {
      rotations[rot] = { durationMs, frames };
    }
  }
  return rotations;
}

/**
 * Mirrors road/wall action names (`a`..`d`, `e`..`h`) across 90-degree rotations,
 * matching `GeneralLoader._rotate_roads` in `uh-original/horizons/util/loaders/loader.py`.
 */
function rotateRoadAction(action: string): string {
  if (action === 'single') return action;
  const base = 'abcdaefghe';
  const rotated: string[] = [];
  for (const ch of action) {
    const idx = base.indexOf(ch);
    rotated.push(idx >= 0 ? (base[idx + 1] ?? ch) : ch);
  }
  return rotated.sort().join('');
}

function buildMirroredRoadActions(
  baseAction: string,
  baseRotations: Record<number, AnimSequence>,
  target: Record<string, Record<number, AnimSequence>>,
): void {
  for (const [rotStr, seq] of Object.entries(baseRotations)) {
    const baseRot = Number.parseInt(rotStr, 10);
    let action = baseAction;
    for (let step = 1; step < 4; step++) {
      const rot = (baseRot + step * 90) % 360;
      action = rotateRoadAction(action);
      const bucket = (target[action] ??= {});
      bucket[rot] = seq;
    }
  }
}

function loadActionSet(setDir: string, gfxRoot: string): Record<string, Record<number, AnimSequence>> {
  const isRoadLike = setDir.includes('streets') || setDir.includes('wall');
  const actions: Record<string, Record<number, AnimSequence>> = {};
  for (const actionName of listDirsSorted(setDir)) {
    const actionDir = path.join(setDir, actionName);
    const rotations = loadActionRotations(actionDir, gfxRoot);
    actions[actionName] = rotations;
    if (isRoadLike) {
      buildMirroredRoadActions(actionName, rotations, actions);
    }
  }
  return actions;
}

/** Scans `uh-original/content/gfx` for all `as_*` action sets and `ts_*` tile sets. */
export function scanGfxSets(gfxRoot: string): GfxScanResult {
  const actionSetIndex: ActionSetMap = {};
  const tileSetIndex: TileSetMap = {};

  const walk = (dir: string, allowTileSets: boolean): void => {
    for (const name of listDirsSorted(dir)) {
      const fullPath = path.join(dir, name);
      if (name.startsWith('as_')) {
        actionSetIndex[name] = loadActionSet(fullPath, gfxRoot);
      } else if (allowTileSets && name.startsWith('ts_')) {
        tileSetIndex[name] = loadActionSet(fullPath, gfxRoot);
      } else {
        walk(fullPath, allowTileSets);
      }
    }
  };

  walk(gfxRoot, false);
  const baseDir = path.join(gfxRoot, 'base');
  if (fs.existsSync(baseDir)) {
    walk(baseDir, true);
  }

  return { actionSetIndex, tileSetIndex };
}
