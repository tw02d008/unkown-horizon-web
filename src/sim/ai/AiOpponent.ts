import { BUILDINGS, FACTIONS, RES } from '../../shared/constants';
import type {
  BuildingInstanceData,
  GameData,
  IslandInfo,
  MapData,
  SavedAiState,
} from '../../shared/types';
import type { SeededPRNG } from '../core/SeededPRNG';
import type { DiplomacyManager } from '../diplomacy/DiplomacyManager';
import type { SettlementInventory } from '../economy/Storage';
import type { ShipEntity } from '../entities/ShipEntity';
import type { RoadPathfinder } from '../pathfinding/AStar';
import type { WaterPathfinder } from '../pathfinding/WaterPathfinder';
import { validateBuildingPlacement } from '../world/BuildValidator';
import type { WorldGrid } from '../world/Grid';

export interface AiWorldAccess {
  tick: number;
  mapData: MapData;
  gameData: GameData;
  grid: WorldGrid;
  prng: SeededPRNG;
  waterPathfinder: WaterPathfinder;
  pathfinder: RoadPathfinder;
  buildings: ReadonlyMap<number, BuildingInstanceData>;
  ships: ReadonlyMap<number, ShipEntity>;
  settledIslands: ReadonlySet<number>;
  settlementOwners: ReadonlyMap<number, number>;
  settlements: ReadonlyMap<number, SettlementInventory>;
  diplomacy: DiplomacyManager;
  gold: number;
  placeBuildingForOwner(
    ownerId: number,
    buildingId: number,
    gx: number,
    gy: number,
    rotation: number,
  ): boolean;
  placeRoadLineForOwner(
    ownerId: number,
    sx: number,
    sy: number,
    ex: number,
    ey: number,
    clockwise: boolean,
  ): boolean;
  moveShip(shipId: number, targetX: number, targetY: number): boolean;
}

const DECISION_INTERVAL_TICKS = 32; // every 2 seconds

function countBuildingsByType(
  buildings: ReadonlyMap<number, BuildingInstanceData>,
  ownerId: number,
  targetIds: Record<number, number>,
): void {
  for (const k of Object.keys(targetIds)) targetIds[Number(k)] = 0;
  for (const b of buildings.values()) {
    if (b.ownerId !== ownerId) continue;
    targetIds[b.buildingId] = (targetIds[b.buildingId] ?? 0) + 1;
  }
}

function findAdjacentRoadSeed(grid: WorldGrid, b: BuildingInstanceData): [number, number] | null {
  for (let x = b.x; x < b.x + b.sizeX; x++) {
    for (const y of [b.y - 1, b.y + b.sizeY]) {
      if (grid.isConstructible(x, y) && (grid.isRoad(x, y) || grid.getBuildingIdAt(x, y) === 0)) {
        return [x, y];
      }
    }
  }
  for (let y = b.y; y < b.y + b.sizeY; y++) {
    for (const x of [b.x - 1, b.x + b.sizeX]) {
      if (grid.isConstructible(x, y) && (grid.isRoad(x, y) || grid.getBuildingIdAt(x, y) === 0)) {
        return [x, y];
      }
    }
  }
  return null;
}

function hasAdjacentRoad(grid: WorldGrid, b: BuildingInstanceData): boolean {
  for (let x = b.x; x < b.x + b.sizeX; x++) {
    if (grid.isRoad(x, b.y - 1) || grid.isRoad(x, b.y + b.sizeY)) return true;
  }
  for (let y = b.y; y < b.y + b.sizeY; y++) {
    if (grid.isRoad(b.x - 1, y) || grid.isRoad(b.x + b.sizeX, y)) return true;
  }
  return false;
}

/**
 * Deterministic Utility-AI opponent that colonizes unoccupied islands,
 * evaluates building sites by utility score, builds roads & production chains,
 * and reacts to diplomacy.
 */
export class AiOpponent {
  decisionCooldown = 16;
  targetIslandId = -1;
  lastBuildTick = 0;
  private readonly countsScratch: Record<number, number> = {};

  exportState(gold: number): SavedAiState {
    return {
      gold,
      decisionCooldown: this.decisionCooldown,
      targetIslandId: this.targetIslandId,
      lastBuildTick: this.lastBuildTick,
    };
  }

  restoreState(saved?: SavedAiState): void {
    if (!saved) {
      this.decisionCooldown = 16;
      this.targetIslandId = -1;
      this.lastBuildTick = 0;
      return;
    }
    this.decisionCooldown = saved.decisionCooldown;
    this.targetIslandId = saved.targetIslandId;
    this.lastBuildTick = saved.lastBuildTick;
  }

  step(ctx: AiWorldAccess): boolean {
    if (this.decisionCooldown > 0) {
      this.decisionCooldown--;
      return false;
    }
    this.decisionCooldown = DECISION_INTERVAL_TICKS;

    // 1. Check if AI already owns an island settlement
    let aiIslandId = -1;
    for (const [islandId, ownerId] of ctx.settlementOwners) {
      if (ownerId === FACTIONS.AI_OPPONENT) {
        aiIslandId = islandId;
        break;
      }
    }

    if (aiIslandId < 0) {
      return this.tryColonizeFreeIsland(ctx);
    }

    const island = ctx.mapData.islands.find((i) => i.id === aiIslandId);
    const inv = ctx.settlements.get(aiIslandId);
    if (!island || !inv) return false;

    return this.evaluateAndAct(ctx, island, inv);
  }

  private tryColonizeFreeIsland(ctx: AiWorldAccess): boolean {
    if (ctx.mapData.islands.length < 2) return false;

    const aiShip = [...ctx.ships.values()].find((s) => s.ownerId === FACTIONS.AI_OPPONENT);
    if (!aiShip) return false;

    // Pick largest unsettled island other than island[0] (player start island)
    let targetIsland: IslandInfo | undefined;
    if (this.targetIslandId >= 0 && !ctx.settledIslands.has(this.targetIslandId)) {
      targetIsland = ctx.mapData.islands.find((i) => i.id === this.targetIslandId);
    }
    if (!targetIsland) {
      const startId = ctx.mapData.islands[0]?.id ?? -1;
      let bestTiles = -1;
      for (const isl of ctx.mapData.islands) {
        if (isl.id === startId || ctx.settledIslands.has(isl.id)) continue;
        if (isl.tileCount > bestTiles) {
          bestTiles = isl.tileCount;
          targetIsland = isl;
        }
      }
      if (targetIsland) this.targetIslandId = targetIsland.id;
    }
    if (!targetIsland) return false;

    // Find valid warehouse coastal spot on targetIsland
    let spot: [number, number] | null = null;
    for (let y = targetIsland.minY; y <= targetIsland.maxY && !spot; y += 2) {
      for (let x = targetIsland.minX; x <= targetIsland.maxX; x += 2) {
        const chk = validateBuildingPlacement(
          ctx.grid,
          ctx.gameData,
          ctx.buildings,
          { [RES.GOLD]: ctx.gold, [RES.BOARDS]: 30, [RES.TOOLS]: 30 },
          ctx.settledIslands,
          FACTIONS.AI_OPPONENT,
          BUILDINGS.WAREHOUSE,
          x,
          y,
          45,
          true,
        );
        if (chk.valid) {
          spot = [x, y];
          break;
        }
      }
    }
    if (!spot) return false;

    const dist = Math.hypot(aiShip.x - (spot[0] + 1), aiShip.y - (spot[1] + 1));
    if (dist <= 8) {
      const ok = ctx.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.WAREHOUSE, spot[0], spot[1], 45);
      if (ok) {
        ctx.diplomacy.pushEvent(ctx.tick, `Vasco da Gama besiedelt Insel ${targetIsland.id}`);
        this.lastBuildTick = ctx.tick;
        return true;
      }
      return false;
    }

    if (aiShip.state === 'IDLE') {
      return ctx.moveShip(aiShip.id, spot[0], spot[1]);
    }
    return false;
  }

  private evaluateAndAct(ctx: AiWorldAccess, island: IslandInfo, inv: SettlementInventory): boolean {
    const res = inv.toSnapshot();
    const boards = res[RES.BOARDS] ?? 0;
    const food = res[RES.FOOD] ?? 0;
    const tools = res[RES.TOOLS] ?? 0;
    const bricks = res[RES.BRICKS] ?? 0;

    countBuildingsByType(ctx.buildings, FACTIONS.AI_OPPONENT, this.countsScratch);
    const lumberjacks = this.countsScratch[BUILDINGS.LUMBERJACK] ?? 0;
    const fishers = this.countsScratch[BUILDINGS.FISHER] ?? 0;
    const houses = this.countsScratch[BUILDINGS.RESIDENTIAL] ?? 0;
    const squares = this.countsScratch[BUILDINGS.MAIN_SQUARE] ?? 0;
    const clayPits = this.countsScratch[BUILDINGS.CLAY_PIT] ?? 0;
    const brickyards = this.countsScratch[BUILDINGS.BRICKYARD] ?? 0;
    const pavilions = this.countsScratch[BUILDINGS.PAVILION] ?? 0;

    // Step A: Road connectivity has highest priority so collectors can flow
    const aiWh = [...ctx.buildings.values()].find(
      (b) => b.ownerId === FACTIONS.AI_OPPONENT && b.buildingId === BUILDINGS.WAREHOUSE,
    );
    if (aiWh) {
      const whSeed = findAdjacentRoadSeed(ctx.grid, aiWh);
      if (whSeed) {
        for (const b of ctx.buildings.values()) {
          if (b.ownerId !== FACTIONS.AI_OPPONENT) continue;
          if (
            b.buildingId !== BUILDINGS.LUMBERJACK &&
            b.buildingId !== BUILDINGS.FISHER &&
            b.buildingId !== BUILDINGS.RESIDENTIAL &&
            b.buildingId !== BUILDINGS.CLAY_PIT &&
            b.buildingId !== BUILDINGS.BRICKYARD
          ) {
            continue;
          }
          if (hasAdjacentRoad(ctx.grid, b)) continue;
          const targetSeed = findAdjacentRoadSeed(ctx.grid, b);
          if (targetSeed && ctx.placeRoadLineForOwner(FACTIONS.AI_OPPONENT, targetSeed[0], targetSeed[1], whSeed[0], whSeed[1], true)) {
            this.lastBuildTick = ctx.tick;
            return true;
          }
        }
      }
    }

    // Step B: Utility scoring across key economy & settlement goals
    let bestId = 0;
    let bestUtility = 0;

    const consider = (bid: number, score: number): void => {
      if (score <= bestUtility) return;
      const def = ctx.gameData.buildings[bid];
      if (!def) return;
      for (const [k, amt] of Object.entries(def.buildingCosts)) {
        if ((res[Number.parseInt(k, 10)] ?? 0) < amt) return;
      }
      bestUtility = score;
      bestId = bid;
    };

    if (lumberjacks < 2) consider(BUILDINGS.LUMBERJACK, 100 - lumberjacks * 35 + Math.max(0, 20 - boards) * 2);
    if (fishers < 2) consider(BUILDINGS.FISHER, 95 - fishers * 35 + Math.max(0, 20 - food) * 2);
    if (houses < 4 && food >= 6 && boards >= 4) consider(BUILDINGS.RESIDENTIAL, 85 - houses * 15);
    if (squares === 0 && houses >= 2) consider(BUILDINGS.MAIN_SQUARE, 78);
    if (pavilions === 0 && houses >= 2) consider(BUILDINGS.PAVILION, 72);
    if (clayPits === 0 && tools >= 4) consider(BUILDINGS.CLAY_PIT, 70);
    if (clayPits > 0 && brickyards === 0 && bricks < 8) consider(BUILDINGS.BRICKYARD, 75);

    if (bestId <= 0) return false;

    const pos = this.findBestSiteFor(ctx, island, bestId, aiWh);
    if (!pos) return false;
    const placed = ctx.placeBuildingForOwner(FACTIONS.AI_OPPONENT, bestId, pos[0], pos[1], 45);
    if (placed) this.lastBuildTick = ctx.tick;
    return placed;
  }

  private findBestSiteFor(
    ctx: AiWorldAccess,
    island: IslandInfo,
    buildingId: number,
    wh?: BuildingInstanceData,
  ): [number, number] | null {
    const res = ctx.settlements.get(island.id)?.toSnapshot() ?? { [RES.GOLD]: ctx.gold };
    let bestPos: [number, number] | null = null;
    let bestScore = -Infinity;
    const step = buildingId === BUILDINGS.CLAY_PIT ? 1 : 2;

    for (let y = island.minY; y <= island.maxY; y += step) {
      for (let x = island.minX; x <= island.maxX; x += step) {
        const chk = validateBuildingPlacement(
          ctx.grid,
          ctx.gameData,
          ctx.buildings,
          res,
          ctx.settledIslands,
          FACTIONS.AI_OPPONENT,
          buildingId,
          x,
          y,
          45,
          false,
        );
        if (!chk.valid) continue;

        let score = 0;
        if (buildingId === BUILDINGS.LUMBERJACK) {
          // Score higher when surrounded by trees
          for (const b of ctx.buildings.values()) {
            if (b.buildingId === BUILDINGS.TREE && Math.hypot(b.x - x, b.y - y) <= 5) {
              score += 10;
            }
          }
        }
        if (wh) {
          score -= Math.hypot(x - wh.x, y - wh.y) * 0.5;
        }
        if (score > bestScore) {
          bestScore = score;
          bestPos = [x, y];
        }
      }
    }
    return bestPos;
  }
}
