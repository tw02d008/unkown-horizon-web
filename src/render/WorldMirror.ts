import { BUILDINGS } from '../shared/constants';
import type { FertilityKey } from '../shared/progression';
import { ensureSyntheticBuildingDefs } from '../shared/syntheticBuildings';
import type { BuildingInstanceData, GameData, MapData, ShipSummary } from '../shared/types';
import { RoadPathfinder } from '../sim/pathfinding/AStar';
import {
  hasResourcesForCosts,
  validateBuildingPlacement,
  type PlacementValidationResult,
} from '../sim/world/BuildValidator';
import { WorldGrid } from '../sim/world/Grid';

const HUMAN_PLAYER_ID = 1;

function roadTierForBuilding(buildingId: number): 0 | 1 | 2 {
  if (buildingId === BUILDINGS.GRAVEL_PATH) return 2;
  if (buildingId === BUILDINGS.TRAIL) return 1;
  return 0;
}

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
  readonly islandFertilities = new Map<number, Set<FertilityKey>>();
  ships: ShipSummary[] = [];
  resources: Record<number, number> = {};
  localPlayerId: number = HUMAN_PLAYER_ID;
  private readonly pathfinder = new RoadPathfinder();

  constructor(mapData: MapData, gameData: GameData, localPlayerId: number = HUMAN_PLAYER_ID) {
    const normalized = ensureSyntheticBuildingDefs(gameData);
    this.grid = new WorldGrid(mapData, normalized);
    this.gameData = normalized;
    this.localPlayerId = localPlayerId;
  }

  setLocalPlayerId(ownerId: number): void {
    this.localPlayerId = ownerId;
  }

  setIslandFertilities(fertMap?: Record<number, string[]>): void {
    if (!fertMap) return;
    this.islandFertilities.clear();
    for (const [k, list] of Object.entries(fertMap)) {
      const iid = Number(k);
      if (Number.isFinite(iid)) {
        this.islandFertilities.set(iid, new Set(list as FertilityKey[]));
      }
    }
  }

  applyReady(
    buildings: readonly BuildingInstanceData[],
    resources: Record<number, number>,
    ships: ShipSummary[],
    islandFertilities?: Record<number, string[]>,
  ): void {
    this.buildings.clear();
    this.settledIslands.clear();
    this.islandOwners.clear();
    this.grid.buildingAt.fill(0);
    this.grid.roadMask.fill(0);
    this.grid.settlementOwner.fill(-1);
    this.resources = { ...resources };
    this.ships = ships;
    this.setIslandFertilities(islandFertilities);

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (!b) continue;
      this.buildings.set(b.id, b);
      this.grid.setBuildingFootprint(b.x, b.y, b.sizeX, b.sizeY, b.id, roadTierForBuilding(b.buildingId));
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
      this.grid.setBuildingFootprint(b.x, b.y, b.sizeX, b.sizeY, b.id, roadTierForBuilding(b.buildingId));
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
      if (!b) continue;
      const prev = this.buildings.get(b.id);
      if (!prev) continue;
      if (prev.x !== b.x || prev.y !== b.y || prev.sizeX !== b.sizeX || prev.sizeY !== b.sizeY) {
        this.grid.setBuildingFootprint(prev.x, prev.y, prev.sizeX, prev.sizeY, 0, false);
        this.grid.setBuildingFootprint(b.x, b.y, b.sizeX, b.sizeY, b.id, roadTierForBuilding(b.buildingId));
      }
      this.buildings.set(b.id, b);
      if (b.buildingId === BUILDINGS.WAREHOUSE) {
        const islandId = this.grid.getIslandId(b.x, b.y);
        if (islandId >= 0) {
          this.settledIslands.add(islandId);
          this.islandOwners.set(islandId, b.ownerId);
        }
      }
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
    skipResourceCheck = false,
    ignoreBuildingId?: number,
  ): PlacementValidationResult {
    const ignored = ignoreBuildingId !== undefined ? this.buildings.get(ignoreBuildingId) : undefined;
    const ignoredRoadTier = ignored ? roadTierForBuilding(ignored.buildingId) : 0;
    if (ignored) {
      this.grid.setBuildingFootprint(ignored.x, ignored.y, ignored.sizeX, ignored.sizeY, 0, false);
    }
    const result = validateBuildingPlacement(
      this.grid,
      this.gameData,
      this.buildings,
      this.resources,
      this.settledIslands,
      this.localPlayerId,
      buildingId,
      gx,
      gy,
      rotation,
      skipResourceCheck,
      (x, y, sx, sy) => {
        const cx = x + sx * 0.5 - 0.5;
        const cy = y + sy * 0.5 - 0.5;
        return this.ships.some((s) => s.ownerId === this.localPlayerId && Math.hypot(s.x - cx, s.y - cy) <= 8);
      },
      this.islandFertilities.size > 0 ? this.islandFertilities : undefined,
    );
    if (ignored) {
      this.grid.setBuildingFootprint(ignored.x, ignored.y, ignored.sizeX, ignored.sizeY, ignored.id, ignoredRoadTier);
    }
    return result;
  }

  previewRoadLine(
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    clockwise: boolean,
    roadBuildingId: number = BUILDINGS.TRAIL,
  ): { tiles: Array<[number, number]>; valid: boolean } {
    const chosenRoadId = roadBuildingId === BUILDINGS.GRAVEL_PATH ? BUILDINGS.GRAVEL_PATH : BUILDINGS.TRAIL;
    const targetTier = chosenRoadId === BUILDINGS.GRAVEL_PATH ? 2 : 1;
    const roadDef = this.gameData.buildings[chosenRoadId];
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
          this.localPlayerId,
          chosenRoadId,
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
      if (this.grid.getRoadTier(tx, ty) < targetTier) newCount++;
    }
    const affordable =
      !roadDef || newCount === 0 || hasResourcesForCosts(this.resources, roadDef.buildingCosts, newCount);
    return { tiles: path, valid: affordable };
  }
}
