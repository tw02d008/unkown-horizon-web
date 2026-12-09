import { GROUND_ID } from './constants';
import type { IslandInfo, MapData, MapTileTuple, RandomMapConfig, RandomMapSize } from './types';

class LocalPRNG {
  private state: number;

  constructor(seed: number) {
    this.state = (seed | 0) || 1;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }
}

interface SizePreset {
  readonly span: number;
  readonly defaultIslands: number;
  readonly minRadius: number;
  readonly maxRadius: number;
  readonly labelDe: string;
}

const SIZE_PRESETS: Record<RandomMapSize, SizePreset> = {
  small: { span: 78, defaultIslands: 4, minRadius: 9, maxRadius: 13, labelDe: 'Klein' },
  medium: { span: 104, defaultIslands: 6, minRadius: 10, maxRadius: 15, labelDe: 'Mittel' },
  large: { span: 132, defaultIslands: 8, minRadius: 11, maxRadius: 16, labelDe: 'Groß' },
};

interface IslandSeed {
  id: number;
  cx: number;
  cy: number;
  baseRadius: number;
  phase1: number;
  phase2: number;
  phase3: number;
  amp1: number;
  amp2: number;
  amp3: number;
  stretchX: number;
  stretchY: number;
}

/**
 * Generates a deterministic multi-island Unknown Horizons `MapData` archipelago
 * compatible with `WorldGrid`, `NatureGenerator`, `WaterPathfinder`, and `MapRenderer`.
 */
export function generateRandomMap(config: RandomMapConfig): MapData {
  const seed = Math.max(1, Math.floor(Math.abs(config.seed)) % 999999 || 1337);
  const size: RandomMapSize = config.size in SIZE_PRESETS ? config.size : 'medium';
  const preset = SIZE_PRESETS[size];
  const targetIslands = Math.max(
    2,
    Math.min(10, config.islandCount ?? preset.defaultIslands),
  );

  const prng = new LocalPRNG(seed);
  const half = Math.floor(preset.span / 2);
  const minX = -half;
  const minY = -half;
  const width = preset.span;
  const height = preset.span;
  const maxX = minX + width - 1;
  const maxY = minY + height - 1;

  // Place island centers with guaranteed sea channels between islands
  const seeds: IslandSeed[] = [];
  const margin = 12;

  for (let i = 0; i < targetIslands; i++) {
    const isStart = i === 0;
    const baseRadius = isStart
      ? Math.round((preset.minRadius + preset.maxRadius) * 0.56)
      : prng.range(preset.minRadius, preset.maxRadius);

    let chosenX = 0;
    let chosenY = 0;
    let placed = false;

    for (let attempt = 0; attempt < 220; attempt++) {
      const cx = prng.int(minX + margin + Math.ceil(baseRadius), maxX - margin - Math.ceil(baseRadius));
      const cy = prng.int(minY + margin + Math.ceil(baseRadius), maxY - margin - Math.ceil(baseRadius));
      let overlaps = false;
      for (const other of seeds) {
        const minDist = baseRadius + other.baseRadius + 10;
        if (Math.hypot(cx - other.cx, cy - other.cy) < minDist) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        chosenX = cx;
        chosenY = cy;
        placed = true;
        break;
      }
    }

    if (!placed) continue;

    seeds.push({
      id: seeds.length,
      cx: chosenX,
      cy: chosenY,
      baseRadius,
      phase1: prng.range(0, Math.PI * 2),
      phase2: prng.range(0, Math.PI * 2),
      phase3: prng.range(0, Math.PI * 2),
      amp1: prng.range(0.08, 0.19),
      amp2: prng.range(0.05, 0.13),
      amp3: prng.range(0.03, 0.08),
      stretchX: prng.range(0.86, 1.15),
      stretchY: prng.range(0.86, 1.15),
    });
  }

  // Fallback: guarantee at least 2 islands even on unlucky placements
  if (seeds.length < 2) {
    seeds.length = 0;
    seeds.push(
      {
        id: 0,
        cx: minX + Math.floor(width * 0.3),
        cy: minY + Math.floor(height * 0.5),
        baseRadius: preset.minRadius + 2,
        phase1: 0.4,
        phase2: 1.2,
        phase3: 2.3,
        amp1: 0.12,
        amp2: 0.07,
        amp3: 0.04,
        stretchX: 1.05,
        stretchY: 0.95,
      },
      {
        id: 1,
        cx: minX + Math.floor(width * 0.72),
        cy: minY + Math.floor(height * 0.48),
        baseRadius: preset.minRadius + 1,
        phase1: 2.1,
        phase2: 0.7,
        phase3: 3.8,
        amp1: 0.11,
        amp2: 0.08,
        amp3: 0.04,
        stretchX: 0.94,
        stretchY: 1.06,
      },
    );
  }

  // Rasterize land mask per island (-1 = water, >=0 = islandId)
  const cellCount = width * height;
  const landOwner = new Int16Array(cellCount).fill(-1);
  const idxOf = (x: number, y: number): number => (y - minY) * width + (x - minX);
  const inBounds = (x: number, y: number): boolean => x >= minX && x <= maxX && y >= minY && y <= maxY;

  for (const isl of seeds) {
    const scanR = Math.ceil(isl.baseRadius * 1.45) + 2;
    for (let gy = isl.cy - scanR; gy <= isl.cy + scanR; gy++) {
      for (let gx = isl.cx - scanR; gx <= isl.cx + scanR; gx++) {
        if (gx <= minX + 4 || gx >= maxX - 4 || gy <= minY + 4 || gy >= maxY - 4) continue;
        const dx = (gx - isl.cx) / isl.stretchX;
        const dy = (gy - isl.cy) / isl.stretchY;
        const dist = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);
        const distortion =
          1 +
          Math.sin(angle * 2 + isl.phase1) * isl.amp1 +
          Math.sin(angle * 3 + isl.phase2) * isl.amp2 +
          Math.cos(angle * 5 + isl.phase3) * isl.amp3;
        const effectiveRadius = isl.baseRadius * distortion;
        if (dist <= effectiveRadius) {
          const idx = idxOf(gx, gy);
          if (landOwner[idx] === -1) {
            landOwner[idx] = isl.id;
          }
        }
      }
    }
  }

  // 1-pass cellular smoothing to remove isolated 1-tile spikes/pinholes
  const smoothed = new Int16Array(landOwner);
  const cardDirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (let gy = minY + 3; gy <= maxY - 3; gy++) {
    for (let gx = minX + 3; gx <= maxX - 3; gx++) {
      const idx = idxOf(gx, gy);
      const cur = landOwner[idx]!;
      let sameOrLand = 0;
      let neighborIsland = -1;
      for (const [dx, dy] of cardDirs) {
        const n = landOwner[idxOf(gx + dx, gy + dy)]!;
        if (n >= 0) {
          sameOrLand++;
          neighborIsland = n;
        }
      }
      if (cur >= 0 && sameOrLand <= 1) {
        smoothed[idx] = -1;
      } else if (cur < 0 && sameOrLand >= 3 && neighborIsland >= 0) {
        smoothed[idx] = neighborIsland;
      }
    }
  }

  // Build layered ground classification:
  // Layer 3: inner GRASS (all 4 cardinal neighbors are land)
  // Layer 2: BEACH (land tile touching at least 1 water neighbor)
  // Layer 1: BEACH_SHALLOW (water tile touching at least 1 land tile — coastline!)
  // Layer 0: SHALLOW_WATER (water tile touching BEACH_SHALLOW)
  const tileGround = new Int16Array(cellCount).fill(-1);
  const tileIsland = new Int16Array(cellCount).fill(-1);

  for (let gy = minY + 2; gy <= maxY - 2; gy++) {
    for (let gx = minX + 2; gx <= maxX - 2; gx++) {
      const idx = idxOf(gx, gy);
      const owner = smoothed[idx]!;
      if (owner < 0) continue;
      let touchesWater = false;
      for (let dy = -1; dy <= 1 && !touchesWater; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (!inBounds(gx + dx, gy + dy) || smoothed[idxOf(gx + dx, gy + dy)]! < 0) {
            touchesWater = true;
            break;
          }
        }
      }
      tileGround[idx] = touchesWater ? GROUND_ID.BEACH : GROUND_ID.GRASS;
      tileIsland[idx] = owner;
    }
  }

  // Ring of BEACH_SHALLOW directly bordering land (essential for coastal buildings!)
  for (let gy = minY + 1; gy <= maxY - 1; gy++) {
    for (let gx = minX + 1; gx <= maxX - 1; gx++) {
      const idx = idxOf(gx, gy);
      if (tileGround[idx] !== -1) continue;
      let adjIsland = -1;
      for (let dy = -1; dy <= 1 && adjIsland < 0; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (!inBounds(gx + dx, gy + dy)) continue;
          const nOwner = smoothed[idxOf(gx + dx, gy + dy)]!;
          if (nOwner >= 0) {
            adjIsland = nOwner;
            break;
          }
        }
      }
      if (adjIsland >= 0) {
        tileGround[idx] = GROUND_ID.BEACH_SHALLOW;
        tileIsland[idx] = adjIsland;
      }
    }
  }

  // Outer SHALLOW_WATER ring around BEACH_SHALLOW
  for (let gy = minY; gy <= maxY; gy++) {
    for (let gx = minX; gx <= maxX; gx++) {
      const idx = idxOf(gx, gy);
      if (tileGround[idx] !== -1) continue;
      let adjCoastIsland = -1;
      for (const [dx, dy] of cardDirs) {
        if (!inBounds(gx + dx, gy + dy)) continue;
        const nIdx = idxOf(gx + dx, gy + dy);
        if (tileGround[nIdx] === GROUND_ID.BEACH_SHALLOW) {
          adjCoastIsland = tileIsland[nIdx]!;
          break;
        }
      }
      if (adjCoastIsland >= 0) {
        tileGround[idx] = GROUND_ID.SHALLOW_WATER;
        tileIsland[idx] = adjCoastIsland;
      }
    }
  }

  const resolveTransition = (
    gx: number,
    gy: number,
    isHigh: (x: number, y: number) => boolean,
  ): { actionId: string; rot: number } => {
    const n = isHigh(gx, gy - 1);
    const s = isHigh(gx, gy + 1);
    const e = isHigh(gx + 1, gy);
    const w = isHigh(gx - 1, gy);

    // Concave (inner) corners: two adjacent cardinal neighbors are high
    if (s && e && !n && !w) return { actionId: 'curve_in', rot: 45 };
    if (s && w && !n && !e) return { actionId: 'curve_in', rot: 315 };
    if (n && w && !s && !e) return { actionId: 'curve_in', rot: 225 };
    if (n && e && !s && !w) return { actionId: 'curve_in', rot: 135 };

    // Straight edges: single cardinal high neighbor (matching quattro.json exactly)
    if (s && !n) return { actionId: 'straight', rot: 315 };
    if (n && !s) return { actionId: 'straight', rot: 135 };
    if (e && !w) return { actionId: 'straight', rot: 45 };
    if (w && !e) return { actionId: 'straight', rot: 225 };

    // Convex (outer) corners: only a diagonal neighbor is high
    if (isHigh(gx + 1, gy + 1)) return { actionId: 'curve_out', rot: 45 };
    if (isHigh(gx - 1, gy + 1)) return { actionId: 'curve_out', rot: 315 };
    if (isHigh(gx - 1, gy - 1)) return { actionId: 'curve_out', rot: 225 };
    if (isHigh(gx + 1, gy - 1)) return { actionId: 'curve_out', rot: 135 };

    return { actionId: 'straight', rot: 45 };
  };

  // Emit tiles & compute IslandInfo bounds
  const tiles: MapTileTuple[] = [];
  const islandBounds = new Map<
    number,
    { minX: number; maxX: number; minY: number; maxY: number; tileCount: number }
  >();

  const isInnerGrass = (x: number, y: number): boolean =>
    inBounds(x, y) && tileGround[idxOf(x, y)] === GROUND_ID.GRASS;
  const isLand = (x: number, y: number): boolean =>
    inBounds(x, y) && smoothed[idxOf(x, y)]! >= 0;

  for (let gy = minY; gy <= maxY; gy++) {
    for (let gx = minX; gx <= maxX; gx++) {
      const idx = idxOf(gx, gy);
      let groundId = tileGround[idx]!;
      if (groundId < 0) continue;
      const islId = tileIsland[idx]!;

      let actionId = 'straight';
      let tileRot = 45;

      if (groundId === GROUND_ID.BEACH) {
        // Use smooth GRASS_BEACH transition where beach borders inner grass
        const hasAdjGrass =
          isInnerGrass(gx, gy - 1) ||
          isInnerGrass(gx, gy + 1) ||
          isInnerGrass(gx + 1, gy) ||
          isInnerGrass(gx - 1, gy) ||
          isInnerGrass(gx + 1, gy + 1) ||
          isInnerGrass(gx - 1, gy + 1) ||
          isInnerGrass(gx - 1, gy - 1) ||
          isInnerGrass(gx + 1, gy - 1);
        if (hasAdjGrass) {
          groundId = GROUND_ID.GRASS_BEACH;
          const tr = resolveTransition(gx, gy, isInnerGrass);
          actionId = tr.actionId;
          tileRot = tr.rot;
        }
      } else if (groundId === GROUND_ID.BEACH_SHALLOW) {
        const tr = resolveTransition(gx, gy, isLand);
        actionId = tr.actionId;
        tileRot = tr.rot;
      }

      tiles.push([gx, gy, groundId, actionId, tileRot, islId]);

      if (
        groundId === GROUND_ID.GRASS ||
        groundId === GROUND_ID.GRASS_BEACH ||
        groundId === GROUND_ID.BEACH ||
        groundId === GROUND_ID.BEACH_SHALLOW
      ) {
        let info = islandBounds.get(islId);
        if (!info) {
          info = { minX: gx, maxX: gx, minY: gy, maxY: gy, tileCount: 0 };
          islandBounds.set(islId, info);
        }
        if (gx < info.minX) info.minX = gx;
        if (gx > info.maxX) info.maxX = gx;
        if (gy < info.minY) info.minY = gy;
        if (gy > info.maxY) info.maxY = gy;
        info.tileCount++;
      }
    }
  }

  const islands: IslandInfo[] = [...islandBounds.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, info]) => ({
      id,
      minX: info.minX,
      maxX: info.maxX,
      minY: info.minY,
      maxY: info.maxY,
      tileCount: info.tileCount,
    }));

  const richness = config.richness ?? 'normal';
  return {
    id: `random-${seed}-${size}`,
    name: `Zufallsarchipel #${seed} (${preset.labelDe})`,
    properties: {
      generator: 'procedural',
      seed: String(seed),
      size,
      resource_richness: richness,
    },
    bounds: {
      minX,
      maxX,
      minY,
      maxY,
      width,
      height,
    },
    islands,
    tiles,
  };
}
