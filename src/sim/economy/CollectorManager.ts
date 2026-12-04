import { BUILDINGS, FACTIONS, RES, TICK_RATE, UNITS } from '../../shared/constants';
import { getGermanBuildingName, getGermanResourceName } from '../../shared/deNames';
import { getHubExtraMarketCarts } from '../../shared/progression';
import type { BuildingDef, BuildingInstanceData, GameData, SavedCollectorState } from '../../shared/types';
import type { EconomyBuilding } from '../economy/Production';
import type { SettlementInventory } from '../economy/Storage';
import { CollectorUnit, UNIT_BUFFER_STRIDE } from '../entities/UnitEntity';
import type { RoadPathfinder } from '../pathfinding/AStar';
import type { WorldGrid } from '../world/Grid';
import {
  buildStraightGridPath,
  collectAdjacentRoadTiles,
  distanceBetweenBuildings,
  findAvailableOutputResource,
  findNeededCompanyInput,
  findNeededResidentialGood,
  findShortestBetweenRoadLists,
  isFieldBuilding,
} from './CollectorHelpers';

const STORAGE_HUB_IDS = new Set<number>([
  BUILDINGS.WAREHOUSE,
  BUILDINGS.STORAGE,
  BUILDINGS.MAIN_SQUARE,
]);

const MAX_PICKUP_SAMPLES = 40;
const TREE_REGROW_TICKS = 35 * TICK_RATE;
const FORESTER_MAX_TREES_IN_RADIUS = 28;

export interface CollectorStepCallbacks {
  readonly onFellTree?: (treeId: number) => void;
  readonly onPlantTree?: (x: number, y: number, ownerId: number) => boolean;
}

export class CollectorManager {
  readonly units = new Map<number, CollectorUnit>();
  nextUnitId = 1;
  private readonly reservedTargets = new Set<number>();
  private readonly reservedPlantTiles = new Set<string>();
  private plantDispatchNonce = 0;
  private recentPickupWaitTicks: number[] = [];
  private completedPickups = 0;

  onBuildingAdded(inst: BuildingInstanceData, def?: BuildingDef): void {
    const cx = Math.floor(inst.x + inst.sizeX * 0.5);
    const cy = Math.floor(inst.y + inst.sizeY * 0.5);
    const extraCarts = getHubExtraMarketCarts(inst.buildingId, inst.level);

    if (inst.buildingId === BUILDINGS.WAREHOUSE) {
      for (let i = 0; i < 3 + extraCarts; i++) this.spawnUnit(UNITS.STORAGE_COLLECTOR, inst.id, cx, cy, 8);
    } else if (inst.buildingId === BUILDINGS.STORAGE || inst.buildingId === BUILDINGS.MAIN_SQUARE) {
      for (let i = 0; i < 2 + extraCarts; i++) this.spawnUnit(UNITS.STORAGE_COLLECTOR, inst.id, cx, cy, 8);
    } else if (inst.buildingId === BUILDINGS.LUMBERJACK) {
      this.spawnUnit(UNITS.LUMBERJACK_COLLECTOR, inst.id, cx, cy, 1);
    } else if (inst.buildingId === BUILDINGS.FORESTER) {
      this.spawnUnit(UNITS.FORESTER_COLLECTOR, inst.id, cx, cy, 1);
    } else if (inst.buildingId === BUILDINGS.RESIDENTIAL) {
      this.spawnUnit(UNITS.SETTLER_COLLECTOR, inst.id, cx, cy, 1);
    } else if (inst.buildingId === BUILDINGS.FARM) {
      const count = def?.collectors[UNITS.FIELD_COLLECTOR] ?? 2;
      for (let i = 0; i < count; i++) this.spawnUnit(UNITS.FIELD_COLLECTOR, inst.id, cx, cy, 4);
    } else if (inst.buildingId === BUILDINGS.FIRE_STATION) {
      this.spawnUnit(UNITS.DISASTER_RECOVERY_COLLECTOR, inst.id, cx, cy, 1);
    } else if (def) {
      const buildingCols = def.collectors[UNITS.BUILDING_COLLECTOR] ?? 0;
      for (let i = 0; i < buildingCols; i++) {
        this.spawnUnit(UNITS.BUILDING_COLLECTOR, inst.id, cx, cy, 4);
      }
      const rescueCols = def.collectors[UNITS.DISASTER_RECOVERY_COLLECTOR] ?? 0;
      for (let i = 0; i < rescueCols; i++) {
        this.spawnUnit(UNITS.DISASTER_RECOVERY_COLLECTOR, inst.id, cx, cy, 1);
      }
    }
  }

  addMarketCartsForHub(inst: BuildingInstanceData, count: number): void {
    const cx = Math.floor(inst.x + inst.sizeX * 0.5);
    const cy = Math.floor(inst.y + inst.sizeY * 0.5);
    for (let i = 0; i < count; i++) {
      this.spawnUnit(UNITS.STORAGE_COLLECTOR, inst.id, cx, cy, 8);
    }
  }

  onBuildingRemoved(buildingId: number): void {
    for (const [uid, unit] of this.units) {
      if (unit.homeBuildingId === buildingId) {
        if (unit.targetBuildingId > 0) this.reservedTargets.delete(unit.targetBuildingId);
        if (unit.unitTypeId === UNITS.FORESTER_COLLECTOR && (unit.targetTileX !== 0 || unit.targetTileY !== 0)) {
          this.reservedPlantTiles.delete(`${unit.targetTileX},${unit.targetTileY}`);
        }
        this.units.delete(uid);
      }
    }
  }

  clear(): void {
    this.units.clear();
    this.reservedTargets.clear();
    this.reservedPlantTiles.clear();
    this.recentPickupWaitTicks = [];
    this.completedPickups = 0;
    this.nextUnitId = 1;
  }

  exportSavedStates(): SavedCollectorState[] {
    const out: SavedCollectorState[] = [];
    for (const unit of this.units.values()) {
      out.push(unit.toSavedState());
    }
    return out;
  }

  restoreSavedStates(savedList: readonly SavedCollectorState[], nextUnitId: number): void {
    this.clear();
    this.nextUnitId = Math.max(1, nextUnitId);
    for (let i = 0; i < savedList.length; i++) {
      const s = savedList[i];
      if (!s) continue;
      const unit = CollectorUnit.fromSavedState(s);
      this.units.set(unit.id, unit);
      if (unit.state !== 'IDLE' && unit.targetBuildingId > 0 && unit.unitTypeId !== UNITS.SETTLER_COLLECTOR) {
        this.reservedTargets.add(unit.targetBuildingId);
      }
      if (
        unit.state !== 'IDLE' &&
        unit.unitTypeId === UNITS.FORESTER_COLLECTOR &&
        (unit.targetTileX !== 0 || unit.targetTileY !== 0)
      ) {
        this.reservedPlantTiles.add(`${unit.targetTileX},${unit.targetTileY}`);
      }
    }
  }

  /** Steps all collectors and returns `true` if `settlementInventory`, trees, or disasters changed. */
  step(
    grid: WorldGrid,
    pathfinder: RoadPathfinder,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    settlement: SettlementInventory,
    enableTreeRegrowth = false,
    updatedOut?: BuildingInstanceData[],
    callbacks?: CollectorStepCallbacks,
  ): boolean {
    let changed = false;
    const getRoadTier = (x: number, y: number): number => grid.getRoadTier(x, y);

    for (const unit of this.units.values()) {
      const home = econBuildings.get(unit.homeBuildingId);
      if (!home) continue;

      if (unit.state === 'IDLE') {
        if (unit.waitTicksLeft > 0) {
          unit.waitTicksLeft--;
          continue;
        }
        this.tryDispatchUnit(unit, home, grid, pathfinder, econBuildings, settlement);
        continue;
      }

      if (unit.state === 'WORK_AT_TARGET') {
        unit.workTicksLeft--;
        if (unit.workTicksLeft <= 0) {
          if (this.finishWorkAtTarget(unit, home, econBuildings, settlement, enableTreeRegrowth, updatedOut, callbacks)) {
            changed = true;
          }
          unit.flipToReturnPath(getRoadTier);
        }
        continue;
      }

      const moveResult = unit.advanceMovement(getRoadTier);
      if (moveResult === 'ARRIVED_TARGET') {
        const workDuration =
          unit.unitTypeId === UNITS.FORESTER_COLLECTOR
            ? 20
            : unit.unitTypeId === UNITS.LUMBERJACK_COLLECTOR || unit.unitTypeId === UNITS.DISASTER_RECOVERY_COLLECTOR
              ? 16
              : 8;
        unit.startReturnHome(workDuration);
      } else if (moveResult === 'ARRIVED_HOME') {
        if (this.finishReturnHome(unit, home, settlement)) {
          changed = true;
        }
        if (unit.targetBuildingId > 0) {
          this.reservedTargets.delete(unit.targetBuildingId);
        }
        if (unit.unitTypeId === UNITS.FORESTER_COLLECTOR && (unit.targetTileX !== 0 || unit.targetTileY !== 0)) {
          this.reservedPlantTiles.delete(`${unit.targetTileX},${unit.targetTileY}`);
        }
        const hx = Math.floor(home.instance.x + home.instance.sizeX * 0.5);
        const hy = Math.floor(home.instance.y + home.instance.sizeY * 0.5);
        const restTicks = unit.unitTypeId === UNITS.FORESTER_COLLECTOR ? 36 : 12;
        unit.resetIdle(hx, hy, restTicks);
      }
    }

    return changed;
  }

  buildUnitSnapshot(): Float32Array {
    let visibleCount = 0;
    for (const u of this.units.values()) {
      if (u.isVisible()) visibleCount++;
    }
    const buf = new Float32Array(visibleCount * UNIT_BUFFER_STRIDE);
    let offset = 0;
    for (const u of this.units.values()) {
      if (!u.isVisible()) continue;
      u.writeToBuffer(buf, offset);
      offset += UNIT_BUFFER_STRIDE;
    }
    return buf;
  }

  private spawnUnit(
    unitTypeId: number,
    homeBuildingId: number,
    x: number,
    y: number,
    capacity: number,
  ): void {
    const id = this.nextUnitId++;
    const unit = new CollectorUnit(id, unitTypeId, homeBuildingId, x, y, capacity);
    unit.waitTicksLeft = (id % 8) * 2;
    this.units.set(id, unit);
  }

  private tryDispatchUnit(
    unit: CollectorUnit,
    home: EconomyBuilding,
    grid: WorldGrid,
    pathfinder: RoadPathfinder,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    settlement: SettlementInventory,
  ): void {
    if (home.underConstruction || home.paused) {
      unit.waitTicksLeft = 16;
      return;
    }
    if (unit.unitTypeId === UNITS.LUMBERJACK_COLLECTOR) {
      this.dispatchLumberjack(unit, home, econBuildings);
    } else if (unit.unitTypeId === UNITS.FORESTER_COLLECTOR) {
      this.dispatchForester(unit, home, grid, econBuildings);
    } else if (unit.unitTypeId === UNITS.FIELD_COLLECTOR) {
      this.dispatchFieldCollector(unit, home, econBuildings);
    } else if (unit.unitTypeId === UNITS.STORAGE_COLLECTOR) {
      this.dispatchMarketCart(unit, home, grid, pathfinder, econBuildings, settlement);
    } else if (unit.unitTypeId === UNITS.BUILDING_COLLECTOR) {
      this.dispatchCompanyInputCollector(unit, home, grid, pathfinder, econBuildings, settlement);
    } else if (unit.unitTypeId === UNITS.SETTLER_COLLECTOR) {
      this.dispatchSettlerCollector(unit, home, grid, pathfinder, econBuildings, settlement);
    } else if (unit.unitTypeId === UNITS.DISASTER_RECOVERY_COLLECTOR) {
      this.dispatchDisasterRecovery(unit, home, grid, pathfinder, econBuildings, settlement);
    }
  }

  private dispatchLumberjack(
    unit: CollectorUnit,
    home: EconomyBuilding,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
  ): void {
    if (home.storage.getFree(RES.TREES) < 1) {
      unit.waitTicksLeft = 16;
      return;
    }
    const maxRadius = Math.max(5, home.def.radius);
    let bestTree: EconomyBuilding | null = null;
    let bestDist = Infinity;

    for (const candidate of econBuildings.values()) {
      if (candidate.instance.buildingId !== BUILDINGS.TREE) continue;
      if (candidate.regrowTicksLeft !== undefined && candidate.regrowTicksLeft > 0) continue;
      if (candidate.storage.get(RES.TREES) < 1) continue;
      if (this.reservedTargets.has(candidate.instance.id)) continue;
      const dist = distanceBetweenBuildings(home.instance, candidate.instance);
      if (dist <= maxRadius + 1.5 && dist < bestDist) {
        bestDist = dist;
        bestTree = candidate;
      }
    }

    if (!bestTree) {
      unit.waitTicksLeft = 24;
      return;
    }
    const hx = Math.floor(home.instance.x + home.instance.sizeX * 0.5);
    const hy = Math.floor(home.instance.y + home.instance.sizeY * 0.5);
    this.reservedTargets.add(bestTree.instance.id);
    unit.assignOutboundPath(bestTree.instance.id, buildStraightGridPath(hx, hy, bestTree.instance.x, bestTree.instance.y));
  }

  private dispatchForester(
    unit: CollectorUnit,
    home: EconomyBuilding,
    grid: WorldGrid,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
  ): void {
    const radius = Math.max(7, home.def.radius);
    const hx = Math.floor(home.instance.x + home.instance.sizeX * 0.5);
    const hy = Math.floor(home.instance.y + home.instance.sizeY * 0.5);
    const islandId = grid.getIslandId(home.instance.x, home.instance.y);
    if (islandId < 0) {
      unit.waitTicksLeft = 40;
      return;
    }

    // Count existing trees & saplings in radius so forest stays lush without solid overcrowding
    let treesInRadius = 0;
    for (const candidate of econBuildings.values()) {
      if (candidate.instance.buildingId !== BUILDINGS.TREE) continue;
      if (distanceBetweenBuildings(home.instance, candidate.instance) <= radius + 0.5) {
        treesInRadius++;
      }
    }
    if (treesInRadius >= FORESTER_MAX_TREES_IN_RADIUS) {
      unit.waitTicksLeft = 48;
      return;
    }

    const rSq = radius * radius;
    const minY = home.instance.y - radius;
    const maxY = home.instance.y + home.instance.sizeY - 1 + radius;
    const minX = home.instance.x - radius;
    const maxX = home.instance.x + home.instance.sizeX - 1 + radius;
    const nonce = ++this.plantDispatchNonce;

    let bestX = 0;
    let bestY = 0;
    let bestScore = -Infinity;
    let openCount = 0;

    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (grid.getIslandId(tx, ty) !== islandId) continue;
        if (grid.getSettlementOwner(tx, ty) !== home.instance.ownerId) continue;
        if (!grid.isConstructible(tx, ty) || grid.isCoastline(tx, ty)) continue;
        if (grid.getBuildingIdAt(tx, ty) !== 0 || grid.isRoad(tx, ty)) continue;

        const dx = tx - hx;
        const dy = ty - hy;
        const dSq = dx * dx + dy * dy;
        if (dSq < 2 || dSq > rSq) continue;

        const key = `${tx},${ty}`;
        if (this.reservedPlantTiles.has(key)) continue;

        // Avoid crowding enclosed town courtyards (skip tiles boxed in on 3+ sides)
        let adjBlocked = 0;
        if (grid.getBuildingIdAt(tx + 1, ty) > 0) adjBlocked++;
        if (grid.getBuildingIdAt(tx - 1, ty) > 0) adjBlocked++;
        if (grid.getBuildingIdAt(tx, ty + 1) > 0) adjBlocked++;
        if (grid.getBuildingIdAt(tx, ty - 1) > 0) adjBlocked++;
        if (adjBlocked >= 3) continue;

        openCount++;
        // Spread saplings naturally across the grove with deterministic variety
        const hash = (Math.imul(tx * 73856093 ^ ty * 19349663 ^ (nonce + unit.id) * 83492791, 2654435761) >>> 0) % 1000;
        const dist = Math.sqrt(dSq);
        const score = hash * 0.01 - Math.abs(dist - radius * 0.55) * 0.35 - adjBlocked * 2.5;
        if (score > bestScore) {
          bestScore = score;
          bestX = tx;
          bestY = ty;
        }
      }
    }

    if (openCount === 0 || bestScore === -Infinity) {
      unit.waitTicksLeft = 48;
      return;
    }

    // Keep natural balance (~42% tree density of available grove space)
    if (treesInRadius >= Math.ceil((treesInRadius + openCount) * 0.45)) {
      unit.waitTicksLeft = 48;
      return;
    }

    unit.targetTileX = bestX;
    unit.targetTileY = bestY;
    this.reservedPlantTiles.add(`${bestX},${bestY}`);
    unit.assignOutboundPath(0, buildStraightGridPath(hx, hy, bestX, bestY));
  }

  private dispatchFieldCollector(
    unit: CollectorUnit,
    home: EconomyBuilding,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
  ): void {
    const maxRadius = Math.max(6.5, home.def.radius + 4);
    let bestField: EconomyBuilding | null = null;
    let bestRes = 0;
    let bestDist = Infinity;

    for (const candidate of econBuildings.values()) {
      if (!isFieldBuilding(candidate.instance.buildingId)) continue;
      if (this.reservedTargets.has(candidate.instance.id)) continue;
      const line = candidate.def.productionLines[0];
      const outRes = line?.produces[0]?.[0] ?? 0;
      if (outRes <= 0 || candidate.storage.get(outRes) < 1 || home.storage.getFree(outRes) < 1) continue;
      const dist = distanceBetweenBuildings(home.instance, candidate.instance);
      if (dist <= maxRadius && dist < bestDist) {
        bestDist = dist;
        bestField = candidate;
        bestRes = outRes;
      }
    }

    if (!bestField || bestRes <= 0) {
      unit.waitTicksLeft = 20;
      return;
    }
    const hx = Math.floor(home.instance.x + home.instance.sizeX * 0.5);
    const hy = Math.floor(home.instance.y + home.instance.sizeY * 0.5);
    const tx = Math.floor(bestField.instance.x + bestField.instance.sizeX * 0.5);
    const ty = Math.floor(bestField.instance.y + bestField.instance.sizeY * 0.5);
    unit.requestedResId = bestRes;
    this.reservedTargets.add(bestField.instance.id);
    unit.assignOutboundPath(bestField.instance.id, buildStraightGridPath(hx, hy, tx, ty));
  }

  private dispatchMarketCart(
    unit: CollectorUnit,
    home: EconomyBuilding,
    grid: WorldGrid,
    pathfinder: RoadPathfinder,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    settlement: SettlementInventory,
  ): void {
    const homeRoads = collectAdjacentRoadTiles(grid, home.instance);
    if (homeRoads.length === 0) {
      unit.waitTicksLeft = 24;
      return;
    }

    const range = home.def.radius > 0 ? home.def.radius : 20;
    let bestProducer: EconomyBuilding | null = null;
    let bestPath: Array<[number, number]> | null = null;
    let bestResId = 0;
    let bestScore = -1;

    for (const candidate of econBuildings.values()) {
      if (candidate.underConstruction) continue;
      if (this.reservedTargets.has(candidate.instance.id)) continue;
      const avail = findAvailableOutputResource(candidate);
      if (!avail) continue;
      if (settlement.getFree(avail.resId) <= 0) continue;
      if (distanceBetweenBuildings(home.instance, candidate.instance) > range) continue;

      const targetRoads = collectAdjacentRoadTiles(grid, candidate.instance);
      if (targetRoads.length === 0) continue;
      const path = findShortestBetweenRoadLists(grid, pathfinder, homeRoads, targetRoads);
      if (!path) continue;

      const score = avail.amount * 10 - path.length * 0.25;
      if (score > bestScore) {
        bestScore = score;
        bestProducer = candidate;
        bestPath = path;
        bestResId = avail.resId;
      }
    }

    if (!bestProducer || !bestPath || bestResId <= 0) {
      unit.waitTicksLeft = 16;
      return;
    }
    unit.requestedResId = bestResId;
    this.reservedTargets.add(bestProducer.instance.id);
    unit.assignOutboundPath(bestProducer.instance.id, bestPath, 0, 0, (x, y) => grid.getRoadTier(x, y));
  }

  private dispatchCompanyInputCollector(
    unit: CollectorUnit,
    home: EconomyBuilding,
    grid: WorldGrid,
    pathfinder: RoadPathfinder,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    settlement: SettlementInventory,
  ): void {
    const neededRes = findNeededCompanyInput(home, settlement);
    if (neededRes <= 0) {
      unit.waitTicksLeft = 20;
      return;
    }
    const hub = this.findNearestRoadHub(home, grid, pathfinder, econBuildings);
    if (!hub) {
      unit.waitTicksLeft = 24;
      return;
    }
    unit.requestedResId = neededRes;
    unit.assignOutboundPath(hub.hub.instance.id, hub.path, 0, 0, (x, y) => grid.getRoadTier(x, y));
  }

  private dispatchSettlerCollector(
    unit: CollectorUnit,
    home: EconomyBuilding,
    grid: WorldGrid,
    pathfinder: RoadPathfinder,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    settlement: SettlementInventory,
  ): void {
    const neededRes = findNeededResidentialGood(home, settlement);
    if (neededRes <= 0) {
      unit.waitTicksLeft = 24;
      return;
    }
    const hub = this.findNearestRoadHub(home, grid, pathfinder, econBuildings);
    if (!hub) {
      unit.waitTicksLeft = 24;
      return;
    }
    unit.requestedResId = neededRes;
    unit.assignOutboundPath(hub.hub.instance.id, hub.path, 0, 0, (x, y) => grid.getRoadTier(x, y));
  }

  private dispatchDisasterRecovery(
    unit: CollectorUnit,
    home: EconomyBuilding,
    grid: WorldGrid,
    pathfinder: RoadPathfinder,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    settlement: SettlementInventory,
  ): void {
    const isFireStation = home.instance.buildingId === BUILDINGS.FIRE_STATION;
    if (!isFireStation && home.storage.get(RES.MEDICAL_HERBS) <= 0 && settlement.get(RES.MEDICAL_HERBS) <= 0) {
      unit.waitTicksLeft = 16;
      return;
    }
    const maxRadius = (home.def.radius > 0 ? home.def.radius : 12) + 2;
    let bestTarget: EconomyBuilding | null = null;
    let bestDist = Infinity;

    for (const candidate of econBuildings.values()) {
      if (this.reservedTargets.has(candidate.instance.id)) continue;
      const matches = isFireStation ? candidate.onFire : candidate.diseaseTicksRemaining > 0;
      if (!matches) continue;
      const dist = distanceBetweenBuildings(home.instance, candidate.instance);
      if (dist <= maxRadius && dist < bestDist) {
        bestDist = dist;
        bestTarget = candidate;
      }
    }

    if (!bestTarget) {
      unit.waitTicksLeft = 8;
      return;
    }

    const homeRoads = collectAdjacentRoadTiles(grid, home.instance);
    const targetRoads = collectAdjacentRoadTiles(grid, bestTarget.instance);
    const roadPath =
      homeRoads.length > 0 && targetRoads.length > 0
        ? findShortestBetweenRoadLists(grid, pathfinder, homeRoads, targetRoads)
        : null;

    const hx = Math.floor(home.instance.x + home.instance.sizeX * 0.5);
    const hy = Math.floor(home.instance.y + home.instance.sizeY * 0.5);
    const tx = Math.floor(bestTarget.instance.x + bestTarget.instance.sizeX * 0.5);
    const ty = Math.floor(bestTarget.instance.y + bestTarget.instance.sizeY * 0.5);
    const path = roadPath ?? buildStraightGridPath(hx, hy, tx, ty);

    this.reservedTargets.add(bestTarget.instance.id);
    unit.assignOutboundPath(bestTarget.instance.id, path, 0, 0, (x, y) => grid.getRoadTier(x, y));
  }

  private findNearestRoadHub(
    home: EconomyBuilding,
    grid: WorldGrid,
    pathfinder: RoadPathfinder,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
  ): { hub: EconomyBuilding; path: Array<[number, number]> } | null {
    const homeRoads = collectAdjacentRoadTiles(grid, home.instance);
    if (homeRoads.length === 0) return null;

    let bestHub: EconomyBuilding | null = null;
    let bestPath: Array<[number, number]> | null = null;
    for (const candidate of econBuildings.values()) {
      if (candidate.underConstruction) continue;
      if (!STORAGE_HUB_IDS.has(candidate.instance.buildingId)) continue;
      const hubRoads = collectAdjacentRoadTiles(grid, candidate.instance);
      if (hubRoads.length === 0) continue;
      const path = findShortestBetweenRoadLists(grid, pathfinder, homeRoads, hubRoads);
      if (path && (!bestPath || path.length < bestPath.length)) {
        bestPath = path;
        bestHub = candidate;
      }
    }
    return bestHub && bestPath ? { hub: bestHub, path: bestPath } : null;
  }

  private finishWorkAtTarget(
    unit: CollectorUnit,
    home: EconomyBuilding,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    settlement: SettlementInventory,
    enableTreeRegrowth = false,
    updatedOut?: BuildingInstanceData[],
    callbacks?: CollectorStepCallbacks,
  ): boolean {
    if (unit.unitTypeId === UNITS.FORESTER_COLLECTOR) {
      const tx = unit.targetTileX;
      const ty = unit.targetTileY;
      this.reservedPlantTiles.delete(`${tx},${ty}`);
      unit.targetTileX = 0;
      unit.targetTileY = 0;
      if (tx !== 0 || ty !== 0) {
        return callbacks?.onPlantTree?.(tx, ty, home.instance.ownerId) ?? false;
      }
      return false;
    }

    const target = econBuildings.get(unit.targetBuildingId);
    if (!target) return false;

    if (unit.unitTypeId === UNITS.LUMBERJACK_COLLECTOR) {
      const taken = target.storage.remove(RES.TREES, 1);
      unit.carryResource = RES.TREES;
      unit.carryAmount = taken;
      if (enableTreeRegrowth && taken > 0 && target.instance.buildingId === BUILDINGS.TREE) {
        const rem = (target.woodRemaining ?? 2) - 1;
        if (rem <= 0) {
          if (callbacks?.onFellTree) {
            callbacks.onFellTree(target.instance.id);
            return true;
          }
          target.woodRemaining = 0;
          target.regrowTicksLeft = TREE_REGROW_TICKS;
          target.instance.regrowing = true;
          updatedOut?.push({ ...target.instance });
          return true;
        } else {
          target.woodRemaining = rem;
          target.storage.add(RES.TREES, 1);
        }
      }
      return false;
    }
    if (unit.unitTypeId === UNITS.FIELD_COLLECTOR) {
      const resId = unit.requestedResId;
      if (resId > 0) {
        const taken = target.storage.remove(resId, Math.min(unit.capacity, home.storage.getFree(resId)));
        unit.carryResource = resId;
        unit.carryAmount = taken;
      }
      return false;
    }
    if (unit.unitTypeId === UNITS.STORAGE_COLLECTOR) {
      const resId = unit.requestedResId;
      if (resId > 0) {
        const freeInSettlement = settlement.getFree(resId);
        const cap = Number.isFinite(freeInSettlement)
          ? Math.min(unit.capacity, freeInSettlement)
          : unit.capacity;
        const taken = cap > 0 ? target.storage.remove(resId, cap) : 0;
        unit.carryResource = resId;
        unit.carryAmount = taken;
        if (taken > 0) {
          const waitTicks = target.outputWaitTicks;
          target.avgPickupWaitTicks =
            target.pickupSamples === 0
              ? waitTicks
              : target.avgPickupWaitTicks * 0.7 + waitTicks * 0.3;
          target.pickupSamples++;
          if (home.instance.ownerId === FACTIONS.PLAYER) {
            this.recentPickupWaitTicks.push(waitTicks);
            if (this.recentPickupWaitTicks.length > MAX_PICKUP_SAMPLES) {
              this.recentPickupWaitTicks.shift();
            }
            this.completedPickups++;
          }
          if (!findAvailableOutputResource(target)) {
            target.outputWaitTicks = 0;
          }
        }
      }
      return false;
    }
    if (unit.unitTypeId === UNITS.BUILDING_COLLECTOR) {
      const resId = unit.requestedResId;
      const want = Math.min(unit.capacity, home.storage.getFree(resId));
      let took = 0;
      for (let a = 0; a < want; a++) {
        if (!settlement.consume(resId, 1)) break;
        took++;
      }
      unit.carryResource = resId;
      unit.carryAmount = took;
      return took > 0;
    }
    if (unit.unitTypeId === UNITS.SETTLER_COLLECTOR) {
      const resId = unit.requestedResId > 0 ? unit.requestedResId : RES.FOOD;
      if (settlement.consume(resId, 1)) {
        unit.carryResource = resId;
        unit.carryAmount = 1;
        return true;
      }
      return false;
    }
    if (unit.unitTypeId === UNITS.DISASTER_RECOVERY_COLLECTOR) {
      if (home.instance.buildingId === BUILDINGS.FIRE_STATION && target.onFire) {
        target.onFire = false;
        target.fireTicksRemaining = 0;
        return true;
      }
      if (home.instance.buildingId === BUILDINGS.DOCTOR && target.diseaseTicksRemaining > 0) {
        const usedHerb =
          home.storage.remove(RES.MEDICAL_HERBS, 1) > 0 || settlement.consume(RES.MEDICAL_HERBS, 1);
        if (usedHerb) {
          target.diseaseTicksRemaining = 0;
          return true;
        }
      }
    }
    return false;
  }

  private finishReturnHome(
    unit: CollectorUnit,
    home: EconomyBuilding,
    settlement: SettlementInventory,
  ): boolean {
    if (unit.carryAmount <= 0) return false;
    if (unit.unitTypeId === UNITS.STORAGE_COLLECTOR) {
      settlement.add(unit.carryResource, unit.carryAmount);
      return true;
    }
    if (
      unit.unitTypeId === UNITS.LUMBERJACK_COLLECTOR ||
      unit.unitTypeId === UNITS.FIELD_COLLECTOR ||
      unit.unitTypeId === UNITS.BUILDING_COLLECTOR ||
      unit.unitTypeId === UNITS.SETTLER_COLLECTOR
    ) {
      home.storage.add(unit.carryResource, unit.carryAmount);
      return false;
    }
    return false;
  }

  isMarketCartEnRouteTo(buildingId: number): boolean {
    for (const unit of this.units.values()) {
      if (
        unit.unitTypeId === UNITS.STORAGE_COLLECTOR &&
        unit.targetBuildingId === buildingId &&
        (unit.state === 'MOVE_TO_TARGET' || unit.state === 'WORK_AT_TARGET')
      ) {
        return true;
      }
    }
    return false;
  }

  getHubCartSummary(
    hubBuildingId: number,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    gameData: GameData,
  ): { total: number; busy: number; tasks: string[] } {
    let total = 0;
    let busy = 0;
    const tasks: string[] = [];
    for (const unit of this.units.values()) {
      if (unit.unitTypeId !== UNITS.STORAGE_COLLECTOR || unit.homeBuildingId !== hubBuildingId) continue;
      total++;
      if (unit.state === 'IDLE') {
        tasks.push(`Karren #${total}: Bereit`);
      } else {
        busy++;
        const target = econBuildings.get(unit.targetBuildingId);
        const targetName = target
          ? getGermanBuildingName(target.instance.buildingId, gameData, target.instance.level)
          : 'Betrieb';
        const resId = unit.carryAmount > 0 ? unit.carryResource : unit.requestedResId;
        const resName = resId > 0 ? getGermanResourceName(resId, gameData) : 'Waren';
        if (unit.state === 'MOVE_HOME') {
          tasks.push(`Karren #${total}: Liefert ${unit.carryAmount}× ${resName}`);
        } else {
          tasks.push(`Karren #${total}: Holt ${resName} (${targetName})`);
        }
      }
    }
    return { total, busy, tasks };
  }

  getLogisticsStats(
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    ownerId: number,
  ): {
    totalCarts: number;
    busyCarts: number;
    avgPickupWaitSec: number;
    completedPickups: number;
    enRouteTargets: Set<number>;
  } {
    let totalCarts = 0;
    let busyCarts = 0;
    const enRouteTargets = new Set<number>();

    for (const unit of this.units.values()) {
      if (unit.unitTypeId !== UNITS.STORAGE_COLLECTOR) continue;
      const home = econBuildings.get(unit.homeBuildingId);
      if (!home || home.instance.ownerId !== ownerId || home.underConstruction) continue;
      totalCarts++;
      if (unit.state !== 'IDLE') {
        busyCarts++;
        if (
          unit.targetBuildingId > 0 &&
          (unit.state === 'MOVE_TO_TARGET' || unit.state === 'WORK_AT_TARGET')
        ) {
          enRouteTargets.add(unit.targetBuildingId);
        }
      }
    }

    let avgPickupWaitSec = 0;
    if (this.recentPickupWaitTicks.length > 0) {
      let sum = 0;
      for (let i = 0; i < this.recentPickupWaitTicks.length; i++) {
        sum += this.recentPickupWaitTicks[i]!;
      }
      avgPickupWaitSec = Math.round((sum / this.recentPickupWaitTicks.length / TICK_RATE) * 10) / 10;
    }

    return {
      totalCarts,
      busyCarts,
      avgPickupWaitSec,
      completedPickups: this.completedPickups,
      enRouteTargets,
    };
  }
}
