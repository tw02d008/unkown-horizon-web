import { BUILDINGS } from '../shared/constants';
import type { BuildingInstanceData, GameData, MapData, ShipSummary } from '../shared/types';
import { RoadPathfinder } from '../sim/pathfinding/AStar';
import {
  hasResourcesForCosts,
  validateBuildingPlacement,
  type PlacementValidationResult,
} from '../sim/world/BuildValidator';
import { WorldGrid } from '../sim/world/Grid';

const HUMAN_PLAYER_ID = 1;

/**
 * Lightweight main-thread mirror of grid occupancy, settlements, ships, and resources
 * synchronized from Worker snapshots for zero-latency 60 FPS build previews.
 */
export class WorldMirror {
  readonly grid: WorldGrid;
  readonly gameData: GameData;
  readonly buildings = new Map<number, BuildingInstanceData>();
  readonly settledIslands = new Set<number>();
  readonly islandOwners = new Map<number, number>();
  ships: ShipSummary[] = [];
  resources: Record<number, number> = {};
  private readonly pathfinder = new RoadPathfinder();

  constructor(mapData: MapData, gameData: GameData) {
    this.grid = new WorldGrid(mapData, gameData);
    this.gameData = gameData;
  }

  applyReady(
    buildings: readonly BuildingInstanceData[],
    resources: Record<number, number>,
    ships: ShipSummary[],
  ): void {
    this.buildings.clear();
    this.settledIslands.clear();
    this.islandOwners.clear();
    this.grid.buildingAt.fill(0);
    this.grid.roadMask.fill(0);
    this.grid.settlementOwner.fill(-1);
    this.resources = { ...resources };
    this.ships = ships;

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (!b) continue;
      this.buildings.set(b.id, b);
      this.grid.setBuildingFootprint(b.x, b.y, b.sizeX, b.sizeY, b.id, b.buildingId === BUILDINGS.TRAIL);
      if (b.buildingId === BUILDINGS.WAREHOUSE) {
        const islandId = this.grid.getIslandId(b.x, b.y);
        if (islandId >= 0) {
          this.settledIslands.add(islandId);
          this.islandOwners.set(islandId, b.ownerId);
        }
      }
    }

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (
        !b ||
        (b.buildingId !== BUILDINGS.WAREHOUSE &&
          b.buildingId !== BUILDINGS.STORAGE &&
          b.buildingId !== BUILDINGS.LOOKOUT)
      ) {
        continue;
      }
      const islandId = this.grid.getIslandId(b.x, b.y);
      const rad = this.gameData.buildings[b.buildingId]?.radius ?? 24;
      if (islandId >= 0) this.claimRadius(b.x, b.y, b.sizeX, b.sizeY, rad, islandId, b.ownerId);
    }
  }

  private claimRadius(
    gx: number,
    gy: number,
    sx: number,
    sy: number,
    rad: number,
    islandId: number,
    ownerId: number,
  ): void {
    const rSq = rad * rad;
    for (let ty = gy - rad; ty <= gy + sy - 1 + rad; ty++) {
      for (let tx = gx - rad; tx <= gx + sx - 1 + rad; tx++) {
        if (this.grid.getIslandId(tx, ty) !== islandId) continue;
        const cx = Math.max(gx, Math.min(tx, gx + sx - 1));
        const cy = Math.max(gy, Math.min(ty, gy + sy - 1));
        if ((tx - cx) * (tx - cx) + (ty - cy) * (ty - cy) > rSq) continue;
        const idx = this.grid.indexOf(tx, ty);
        if ((this.grid.settlementOwner[idx] ?? -1) === -1) this.grid.settlementOwner[idx] = ownerId;
      }
    }
  }

  applyDiff(
    resources: Record<number, number>,
    added: readonly BuildingInstanceData[],
    updated: readonly BuildingInstanceData[],
    removedIds: readonly number[],
    claimedTiles: readonly [number, number][],
    ships: ShipSummary[],
  ): void {
    this.resources = { ...resources };
    this.ships = ships;

    for (let i = 0; i < removedIds.length; i++) {
      const id = removedIds[i];
      if (id === undefined) continue;
      const old = this.buildings.get(id);
      if (old) {
        this.grid.setBuildingFootprint(old.x, old.y, old.sizeX, old.sizeY, 0, false);
        this.buildings.delete(id);
        if (old.buildingId === BUILDINGS.WAREHOUSE) {
          const iid = this.grid.getIslandId(old.x, old.y);
          let hasOtherWh = false;
          for (const rem of this.buildings.values()) {
            if (rem.buildingId === BUILDINGS.WAREHOUSE && this.grid.getIslandId(rem.x, rem.y) === iid) {
              hasOtherWh = true;
              break;
            }
          }
          if (!hasOtherWh && iid >= 0) {
            this.settledIslands.delete(iid);
            this.islandOwners.delete(iid);
            const { width, height, islandIds, settlementOwner } = this.grid;
            for (let k = 0; k < width * height; k++) {
              if (islandIds[k] === iid) settlementOwner[k] = -1;
            }
          }
        }
      }
    }

    for (let i = 0; i < added.length; i++) {
      const b = added[i];
      if (!b) continue;
      this.buildings.set(b.id, b);
      this.grid.setBuildingFootprint(b.x, b.y, b.sizeX, b.sizeY, b.id, b.buildingId === BUILDINGS.TRAIL);
      if (b.buildingId === BUILDINGS.WAREHOUSE) {
        const islandId = this.grid.getIslandId(b.x, b.y);
        if (islandId >= 0) {
          this.settledIslands.add(islandId);
          this.islandOwners.set(islandId, b.ownerId);
        }
      }
    }

    for (let i = 0; i < updated.length; i++) {
      const b = updated[i];
      if (b) this.buildings.set(b.id, b);
    }

    for (let i = 0; i < claimedTiles.length; i++) {
      const pt = claimedTiles[i];
      if (!pt) continue;
      if (this.grid.inBounds(pt[0], pt[1])) {
        const iid = this.grid.getIslandId(pt[0], pt[1]);
        this.grid.settlementOwner[this.grid.indexOf(pt[0], pt[1])] = this.islandOwners.get(iid) ?? HUMAN_PLAYER_ID;
      }
    }
  }

  validatePreview(
    buildingId: number,
    gx: number,
    gy: number,
    rotation: number,
  ): PlacementValidationResult {
    return validateBuildingPlacement(
      this.grid,
      this.gameData,
      this.buildings,
      this.resources,
      this.settledIslands,
      HUMAN_PLAYER_ID,
      buildingId,
      gx,
      gy,
      rotation,
      false,
      (x, y, sx, sy) => {
        const cx = x + sx * 0.5 - 0.5;
        const cy = y + sy * 0.5 - 0.5;
        return this.ships.some((s) => s.ownerId === HUMAN_PLAYER_ID && Math.hypot(s.x - cx, s.y - cy) <= 8);
      },
    );
  }

  previewRoadLine(
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    clockwise: boolean,
  ): { tiles: Array<[number, number]>; valid: boolean } {
    const trailDef = this.gameData.buildings[BUILDINGS.TRAIL];
    const path = this.pathfinder.findRoadLine(
      this.grid,
      startX,
      startY,
      endX,
      endY,
      (x, y) =>
        validateBuildingPlacement(
          this.grid,
          this.gameData,
          this.buildings,
          this.resources,
          this.settledIslands,
          HUMAN_PLAYER_ID,
          BUILDINGS.TRAIL,
          x,
          y,
          45,
          true,
        ).valid,
      clockwise ? 0 : 1,
    );
    if (!path || path.length === 0) {
      return { tiles: [[endX, endY]], valid: false };
    }
    let newCount = 0;
    for (const [tx, ty] of path) {
      if (!this.grid.isRoad(tx, ty)) newCount++;
    }
    const affordable =
      !trailDef || newCount === 0 || hasResourcesForCosts(this.resources, trailDef.buildingCosts, newCount);
    return { tiles: path, valid: affordable };
  }
}
