import { GROUND_ID } from '../../shared/constants';
import type { GameData, MapData } from '../../shared/types';

/**
 * Authoritative flat-array world grid storing terrain, islands, settlements,
 * building occupancy, and road flags for deterministic simulation & pathfinding.
 */
export class WorldGrid {
  readonly minX: number;
  readonly minY: number;
  readonly width: number;
  readonly height: number;
  readonly groundIds: Int16Array;
  readonly islandIds: Int16Array;
  readonly constructible: Uint8Array;
  readonly coastline: Uint8Array;
  readonly settlementOwner: Int16Array;
  readonly buildingAt: Int32Array;
  readonly roadMask: Uint8Array;

  constructor(map: MapData, gameData: GameData) {
    this.minX = map.bounds.minX;
    this.minY = map.bounds.minY;
    this.width = map.bounds.width;
    this.height = map.bounds.height;

    const size = this.width * this.height;
    this.groundIds = new Int16Array(size).fill(-1);
    this.islandIds = new Int16Array(size).fill(-1);
    this.constructible = new Uint8Array(size);
    this.coastline = new Uint8Array(size);
    this.settlementOwner = new Int16Array(size).fill(-1);
    this.buildingAt = new Int32Array(size);
    this.roadMask = new Uint8Array(size);

    for (let i = 0; i < map.tiles.length; i++) {
      const tile = map.tiles[i];
      if (!tile) continue;
      const [x, y, groundId, , , islandId] = tile;
      if (!this.inBounds(x, y)) continue;
      const idx = this.indexOf(x, y);
      this.groundIds[idx] = groundId;
      this.islandIds[idx] = islandId;

      const classes = gameData.groundClasses[groundId];
      if (classes) {
        if (classes.includes('constructible')) this.constructible[idx] = 1;
        if (classes.includes('coastline')) this.coastline[idx] = 1;
      } else {
        if (
          groundId === GROUND_ID.GRASS ||
          groundId === GROUND_ID.GRASS_BEACH ||
          groundId === GROUND_ID.BEACH
        ) {
          this.constructible[idx] = 1;
        } else if (groundId === GROUND_ID.SHALLOW_WATER || groundId === GROUND_ID.BEACH_SHALLOW) {
          this.coastline[idx] = 1;
        }
      }
    }
  }

  inBounds(x: number, y: number): boolean {
    return (
      x >= this.minX &&
      y >= this.minY &&
      x < this.minX + this.width &&
      y < this.minY + this.height
    );
  }

  indexOf(x: number, y: number): number {
    return (y - this.minY) * this.width + (x - this.minX);
  }

  isRoad(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    return (this.roadMask[this.indexOf(x, y)] ?? 0) > 0;
  }

  getRoadTier(x: number, y: number): 0 | 1 | 2 {
    if (!this.inBounds(x, y)) return 0;
    const v = this.roadMask[this.indexOf(x, y)] ?? 0;
    return v >= 2 ? 2 : v === 1 ? 1 : 0;
  }

  isConstructible(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    return (this.constructible[this.indexOf(x, y)] ?? 0) === 1;
  }

  isCoastline(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    return (this.coastline[this.indexOf(x, y)] ?? 0) === 1;
  }

  getIslandId(x: number, y: number): number {
    if (!this.inBounds(x, y)) return -1;
    return this.islandIds[this.indexOf(x, y)] ?? -1;
  }

  getSettlementOwner(x: number, y: number): number {
    if (!this.inBounds(x, y)) return -1;
    return this.settlementOwner[this.indexOf(x, y)] ?? -1;
  }

  getBuildingIdAt(x: number, y: number): number {
    if (!this.inBounds(x, y)) return 0;
    return this.buildingAt[this.indexOf(x, y)] ?? 0;
  }

  setBuildingFootprint(
    x: number,
    y: number,
    w: number,
    h: number,
    instanceId: number,
    isRoad: boolean | number = false,
  ): void {
    const roadVal = typeof isRoad === 'number' ? isRoad : isRoad ? 1 : 0;
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const tx = x + dx;
        const ty = y + dy;
        if (!this.inBounds(tx, ty)) continue;
        const idx = this.indexOf(tx, ty);
        this.buildingAt[idx] = instanceId;
        this.roadMask[idx] = roadVal;
      }
    }
  }
}
