import { BUILDINGS, CAMERA_ROTATIONS, GROUND_ID, TIER } from '../../shared/constants';
import type { ActionSetChoice, GameData, MapData } from '../../shared/types';
import { SeededPRNG } from '../core/SeededPRNG';

export interface NatureObject {
  readonly id: number;
  readonly buildingId: number;
  readonly x: number;
  readonly y: number;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly rotation: number;
  readonly actionSetId: string;
  readonly action: string;
}

function pickWeightedActionSet(choices: readonly ActionSetChoice[], prng: SeededPRNG): string {
  if (choices.length === 0) return '';
  let total = 0;
  for (let i = 0; i < choices.length; i++) {
    total += choices[i]?.weight ?? 1;
  }
  let roll = prng.next() * total;
  for (let i = 0; i < choices.length; i++) {
    const choice = choices[i];
    if (!choice) continue;
    roll -= choice.weight;
    if (roll <= 0) return choice.setId;
  }
  return choices[0]?.setId ?? '';
}

function canPlaceFootprint(
  gx: number,
  gy: number,
  w: number,
  h: number,
  minX: number,
  minY: number,
  width: number,
  height: number,
  groundGrid: Int16Array,
  occupied: Uint8Array,
  requireAllGrass: boolean,
): boolean {
  for (let dy = 0; dy < h; dy++) {
    const ty = gy + dy - minY;
    if (ty < 0 || ty >= height) return false;
    for (let dx = 0; dx < w; dx++) {
      const tx = gx + dx - minX;
      if (tx < 0 || tx >= width) return false;
      const idx = ty * width + tx;
      if ((occupied[idx] ?? 1) !== 0) return false;
      const g = groundGrid[idx] ?? -1;
      if (requireAllGrass ? g !== GROUND_ID.GRASS : g < 0) return false;
    }
  }
  return true;
}

function markOccupied(
  gx: number,
  gy: number,
  w: number,
  h: number,
  minX: number,
  minY: number,
  width: number,
  occupied: Uint8Array,
): void {
  for (let dy = 0; dy < h; dy++) {
    const ty = gy + dy - minY;
    for (let dx = 0; dx < w; dx++) {
      const tx = gx + dx - minX;
      occupied[ty * width + tx] = 1;
    }
  }
}

function isTreeSuitable(
  gx: number,
  gy: number,
  minX: number,
  minY: number,
  width: number,
  height: number,
  groundGrid: Int16Array,
  occupied: Uint8Array,
): boolean {
  const cx = gx - minX;
  const cy = gy - minY;
  const centerIdx = cy * width + cx;
  if ((occupied[centerIdx] ?? 1) !== 0) return false;
  if ((groundGrid[centerIdx] ?? -1) !== GROUND_ID.GRASS) return false;

  for (let dy = -1; dy <= 1; dy++) {
    const ny = cy + dy;
    if (ny < 0 || ny >= height) return false;
    for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx;
      if (nx < 0 || nx >= width) return false;
      if ((groundGrid[ny * width + nx] ?? -1) !== GROUND_ID.GRASS) return false;
    }
  }
  return true;
}

/**
 * Generates deterministic static nature objects (mountains, resource deposits, trees, ambient rocks)
 * for a converted map using Mulberry32, mirroring `uh-original/horizons/world/worldutils.py`.
 */
export function generateNatureObjects(
  map: MapData,
  gameData: GameData,
  seed: number,
): NatureObject[] {
  const prng = new SeededPRNG(seed);
  const { minX, minY, width, height } = map.bounds;
  const cellCount = width * height;
  const groundGrid = new Int16Array(cellCount).fill(-1);
  const occupied = new Uint8Array(cellCount);
  const treeFlags = new Uint8Array(cellCount);

  for (let i = 0; i < map.tiles.length; i++) {
    const tile = map.tiles[i];
    if (!tile) continue;
    const tx = tile[0] - minX;
    const ty = tile[1] - minY;
    if (tx >= 0 && ty >= 0 && tx < width && ty < height) {
      groundGrid[ty * width + tx] = tile[2];
    }
  }

  const objects: NatureObject[] = [];
  let nextId = 1;

  const tryPlaceMultiTile = (
    buildingId: number,
    targetCount: number,
    action: string,
  ): void => {
    const def = gameData.buildings[buildingId];
    if (!def) return;
    const choices = def.actionsets[TIER.NATURE] ?? [];
    if (choices.length === 0) return;

    let placed = 0;
    const maxAttempts = Math.max(40, targetCount * 30);
    for (let attempt = 0; attempt < maxAttempts && placed < targetCount; attempt++) {
      const gx = prng.nextInt(minX, minX + width - def.sizeX);
      const gy = prng.nextInt(minY, minY + height - def.sizeY);
      if (
        !canPlaceFootprint(
          gx,
          gy,
          def.sizeX,
          def.sizeY,
          minX,
          minY,
          width,
          height,
          groundGrid,
          occupied,
          true,
        )
      ) {
        continue;
      }
      // Keep a 1-tile clearance around large deposits/mountains
      if (
        !canPlaceFootprint(
          gx - 1,
          gy - 1,
          def.sizeX + 2,
          def.sizeY + 2,
          minX,
          minY,
          width,
          height,
          groundGrid,
          occupied,
          true,
        )
      ) {
        continue;
      }
      markOccupied(gx, gy, def.sizeX, def.sizeY, minX, minY, width, occupied);
      const rot = CAMERA_ROTATIONS[prng.nextInt(0, 3)] ?? 45;
      objects.push({
        id: nextId++,
        buildingId,
        x: gx,
        y: gy,
        sizeX: def.sizeX,
        sizeY: def.sizeY,
        rotation: rot,
        actionSetId: pickWeightedActionSet(choices, prng),
        action,
      });
      placed++;
    }
  };

  const islandFactor = Math.max(1, map.islands.length);
  const richnessProp = map.properties['resource_richness'];
  const richnessMult = richnessProp === 'rich' ? 1.55 : richnessProp === 'scarce' ? 0.65 : 1.0;
  tryPlaceMultiTile(
    BUILDINGS.MOUNTAIN,
    Math.max(1, Math.min(14, Math.round(Math.min(8, islandFactor * 2) * richnessMult))),
    'idle',
  );
  tryPlaceMultiTile(
    BUILDINGS.CLAY_DEPOSIT,
    Math.max(1, Math.min(16, Math.round(Math.min(10, islandFactor * 2) * richnessMult))),
    'idle',
  );
  tryPlaceMultiTile(
    BUILDINGS.STONE_DEPOSIT,
    Math.max(1, Math.min(12, Math.round(Math.min(8, islandFactor + 1) * richnessMult))),
    'idle',
  );

  const treesEnabled = map.properties['trees_enabled'] !== '0';
  const treeDef = gameData.buildings[BUILDINGS.TREE];
  const ambientDef = gameData.buildings[BUILDINGS.AMBIENT];
  const treeChoices = treeDef?.actionsets[TIER.NATURE] ?? [];
  const ambientChoices = ambientDef?.actionsets[TIER.NATURE] ?? [];

  for (let i = 0; i < map.tiles.length; i++) {
    const tile = map.tiles[i];
    if (!tile) continue;
    const gx = tile[0];
    const gy = tile[1];
    if (!isTreeSuitable(gx, gy, minX, minY, width, height, groundGrid, occupied)) {
      continue;
    }

    const tx = gx - minX;
    const ty = gy - minY;
    let hasNeighborTree = false;
    for (let dy = -1; dy <= 1 && !hasNeighborTree; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nIdx = (ty + dy) * width + (tx + dx);
        if ((treeFlags[nIdx] ?? 0) === 1 && prng.nextInt(0, 2) === 0) {
          hasNeighborTree = true;
          break;
        }
      }
    }

    if (treesEnabled && treeChoices.length > 0 && (prng.nextInt(0, 18) === 0 || hasNeighborTree)) {
      const idx = ty * width + tx;
      occupied[idx] = 1;
      treeFlags[idx] = 1;
      objects.push({
        id: nextId++,
        buildingId: BUILDINGS.TREE,
        x: gx,
        y: gy,
        sizeX: 1,
        sizeY: 1,
        rotation: CAMERA_ROTATIONS[prng.nextInt(0, 3)] ?? 45,
        actionSetId: pickWeightedActionSet(treeChoices, prng),
        action: 'idle_full',
      });
    } else if (ambientChoices.length > 0 && prng.nextInt(0, 24) === 0) {
      const idx = ty * width + tx;
      occupied[idx] = 1;
      objects.push({
        id: nextId++,
        buildingId: BUILDINGS.AMBIENT,
        x: gx,
        y: gy,
        sizeX: 1,
        sizeY: 1,
        rotation: CAMERA_ROTATIONS[prng.nextInt(0, 3)] ?? 45,
        actionSetId: pickWeightedActionSet(ambientChoices, prng),
        action: 'idle',
      });
    }
  }

  return objects;
}
