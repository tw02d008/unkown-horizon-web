import { BUILDINGS, FACTIONS, RES, UNITS } from '../../shared/constants';
import type {
  BuildingInstanceData,
  GameData,
  IslandInfo,
  MapData,
  SavedAiState,
} from '../../shared/types';
import type { SeededPRNG } from '../core/SeededPRNG';
import { WORLD_FACTIONS, type DiplomacyManager } from '../diplomacy/DiplomacyManager';
import type { SettlementInventory } from '../economy/Storage';
import type { ShipEntity } from '../entities/ShipEntity';
import type { RoadPathfinder } from '../pathfinding/AStar';
import type { WaterPathfinder } from '../pathfinding/WaterPathfinder';
import { validateBuildingPlacement } from '../world/BuildValidator';
import type { WorldGrid } from '../world/Grid';

export type AiPersonality = 'mercantile' | 'martial';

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
  buildShipForOwner?: (ownerId: number, boatBuilderId: number, unitTypeId: number) => boolean;
  attackShip?: (attackerShipId: number, targetShipId: number) => boolean;
  attackBuilding?: (attackerShipId: number, targetBuildingId: number) => boolean;
  groundUnits?: ReadonlyMap<number, import('../entities/GroundUnitEntity').GroundUnitEntity>;
  recruitSoldierForOwner?: (ownerId: number, barracksId: number, unitTypeId?: number) => boolean;
  embarkSoldiersForOwner?: (ownerId: number, shipId: number) => boolean;
  disembarkSoldiersForOwner?: (ownerId: number, shipId: number) => boolean;
  moveGroundUnit?: (unitId: number, targetX: number, targetY: number) => boolean;
  attackWithGroundUnit?: (attackerUnitId: number, targetUnitId?: number, targetBuildingId?: number) => boolean;
}

const DECISION_INTERVAL_TICKS = 32; // every 2 seconds
const OFFER_COOLDOWN_TICKS = 16 * 95; // ~95 seconds between diplomatic proposals
const SHIP_BUILD_COOLDOWN_TICKS = 16 * 75;

const ROAD_CONNECTED_AI_BUILDINGS = new Set<number>([
  BUILDINGS.LUMBERJACK,
  BUILDINGS.FISHER,
  BUILDINGS.RESIDENTIAL,
  BUILDINGS.CLAY_PIT,
  BUILDINGS.BRICKYARD,
  BUILDINGS.FARM,
  BUILDINGS.WEAVER,
  BUILDINGS.MINE,
  BUILDINGS.CHARCOAL_BURNER,
  BUILDINGS.SMELTERY,
  BUILDINGS.TOOLMAKER,
  BUILDINGS.FIRE_STATION,
  BUILDINGS.VILLAGE_SCHOOL,
  BUILDINGS.TAVERN,
  BUILDINGS.BOAT_BUILDER,
  BUILDINGS.BARRACKS,
]);

function countBuildingsByTypeOnIsland(
  buildings: ReadonlyMap<number, BuildingInstanceData>,
  grid: WorldGrid,
  ownerId: number,
  islandId: number,
  targetIds: Record<number, number>,
): void {
  for (const k of Object.keys(targetIds)) targetIds[Number(k)] = 0;
  for (const b of buildings.values()) {
    if (b.ownerId !== ownerId) continue;
    if (islandId >= 0 && grid.getIslandId(b.x, b.y) !== islandId) continue;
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
 * Deterministic multi-tier Utility-AI opponent supporting multiple personalities,
 * 2nd-island colonization, Tier 0-2 production chains, coastal defense, warship fleets,
 * allied pirate defense, and interactive diplomatic proposals.
 */
export class AiOpponent {
  readonly factionId: number;
  readonly personality: AiPersonality;
  decisionCooldown = 16;
  targetIslandId = -1;
  lastBuildTick = 0;
  lastOfferTick = 0;
  lastShipBuildTick = 0;
  private readonly countsScratch: Record<number, number> = {};

  constructor(
    factionId: number = FACTIONS.AI_OPPONENT,
    personality: AiPersonality = factionId === FACTIONS.AI_OPPONENT_2 ? 'martial' : 'mercantile',
  ) {
    this.factionId = factionId;
    this.personality = personality;
  }

  exportState(gold: number): SavedAiState {
    return {
      factionId: this.factionId,
      personality: this.personality,
      gold,
      decisionCooldown: this.decisionCooldown,
      targetIslandId: this.targetIslandId,
      lastBuildTick: this.lastBuildTick,
      lastOfferTick: this.lastOfferTick,
      lastShipBuildTick: this.lastShipBuildTick,
    };
  }

  restoreState(saved?: SavedAiState): void {
    if (!saved) {
      this.decisionCooldown = 16;
      this.targetIslandId = -1;
      this.lastBuildTick = 0;
      this.lastOfferTick = 0;
      this.lastShipBuildTick = 0;
      return;
    }
    this.decisionCooldown = saved.decisionCooldown;
    this.targetIslandId = saved.targetIslandId;
    this.lastBuildTick = saved.lastBuildTick;
    this.lastOfferTick = saved.lastOfferTick ?? 0;
    this.lastShipBuildTick = saved.lastShipBuildTick ?? 0;
  }

  step(ctx: AiWorldAccess): boolean {
    if (this.decisionCooldown > 0) {
      this.decisionCooldown--;
      return false;
    }
    this.decisionCooldown = DECISION_INTERVAL_TICKS;

    let anyChanged = false;

    // 1. Collect islands owned by this AI faction
    const ownedIslands: number[] = [];
    for (const [islandId, ownerId] of ctx.settlementOwners) {
      if (ownerId === this.factionId) ownedIslands.push(islandId);
    }

    if (ownedIslands.length === 0) {
      return this.tryColonizeFreeIsland(ctx, false);
    }

    // 2. Step naval fleet combat & allied defense
    if (this.stepFleetOrders(ctx, ownedIslands)) {
      anyChanged = true;
    }

    // 2b. Step ground troop recruitment, defense & amphibious landings
    if (this.stepMilitaryAndAmphibious(ctx, ownedIslands)) {
      anyChanged = true;
    }

    // 3. Evaluate periodic diplomatic offers/demands toward player
    if (this.stepDiplomaticProposals(ctx, ownedIslands)) {
      anyChanged = true;
    }

    // 4. Build economy across owned islands (round-robin or primary first)
    for (let i = 0; i < ownedIslands.length; i++) {
      const iid = ownedIslands[i]!;
      const island = ctx.mapData.islands.find((isl) => isl.id === iid);
      const inv = ctx.settlements.get(iid);
      if (!island || !inv) continue;
      if (this.evaluateAndAct(ctx, island, inv, ownedIslands.length)) {
        anyChanged = true;
        break;
      }
    }

    // 5. Try expanding to a 2nd island once primary settlement is well-established
    if (!anyChanged && ownedIslands.length < 2) {
      const primaryId = ownedIslands[0]!;
      const primaryInv = ctx.settlements.get(primaryId);
      countBuildingsByTypeOnIsland(ctx.buildings, ctx.grid, this.factionId, primaryId, this.countsScratch);
      const houses = this.countsScratch[BUILDINGS.RESIDENTIAL] ?? 0;
      const boards = primaryInv?.get(RES.BOARDS) ?? 0;
      if (houses >= 5 && boards >= 14 && ctx.gold >= 400) {
        if (this.tryColonizeFreeIsland(ctx, true)) {
          anyChanged = true;
        }
      }
    }

    return anyChanged;
  }

  private getFactionDisplayName(): string {
    return WORLD_FACTIONS.find((f) => f.id === this.factionId)?.name ?? `KI ${this.factionId}`;
  }

  private stepMilitaryAndAmphibious(
    ctx: AiWorldAccess,
    ownedIslands: readonly number[],
  ): boolean {
    if (!ctx.groundUnits) return false;
    let changed = false;

    const myTroops: import('../entities/GroundUnitEntity').GroundUnitEntity[] = [];
    for (const u of ctx.groundUnits.values()) {
      if (u.ownerId === this.factionId) myTroops.push(u);
    }

    const atWarWithPlayer = ctx.diplomacy.areEnemies(this.factionId, FACTIONS.PLAYER);
    const desiredTroops = atWarWithPlayer ? (this.personality === 'martial' ? 5 : 4) : this.personality === 'martial' ? 3 : 2;

    // 1. Recruit troops at AI barracks (mix of Swordsmen, Musketeers & Siege Cannons in war)
    if (
      ctx.recruitSoldierForOwner &&
      myTroops.length < desiredTroops &&
      ctx.gold >= 500
    ) {
      for (const b of ctx.buildings.values()) {
        if (b.ownerId !== this.factionId || b.buildingId !== BUILDINGS.BARRACKS || b.underConstruction) {
          continue;
        }
        const roll = ctx.prng.nextInt(0, 99);
        const unitType =
          atWarWithPlayer && roll < 22
            ? UNITS.SIEGE_CANNON
            : roll < 60
              ? UNITS.MUSKETEER
              : UNITS.SWORDSMAN;
        if (ctx.recruitSoldierForOwner(this.factionId, b.id, unitType)) {
          changed = true;
          break;
        }
      }
    }

    if (!atWarWithPlayer) return changed;

    // 2. Amphibious invasion: embark AI troops on an AI warship/transport and land on a player island
    const playerWarehouses = [...ctx.buildings.values()].filter(
      (b) => b.ownerId === FACTIONS.PLAYER && b.buildingId === BUILDINGS.WAREHOUSE,
    );
    const targetWh = playerWarehouses[0];
    if (!targetWh) return changed;
    const targetIslandId = ctx.grid.getIslandId(targetWh.x, targetWh.y);

    // 2a. Any AI troops already on the player's island advance to attack the player's warehouse/troops
    for (const u of myTroops) {
      if (u.state !== 'IDLE') continue;
      if (ctx.grid.getIslandId(Math.round(u.x), Math.round(u.y)) === targetIslandId) {
        if (ctx.attackWithGroundUnit?.(u.id, undefined, targetWh.id)) {
          changed = true;
        }
      }
    }

    // 2b. Check ships carrying embarked AI troops -> sail to player coast & disembark
    for (const ship of ctx.ships.values()) {
      if (ship.ownerId !== this.factionId) continue;
      if (ship.embarkedSoldiers.length > 0) {
        const distToTarget = Math.hypot(ship.x - targetWh.x, ship.y - targetWh.y);
        if (distToTarget <= 9) {
          if (ctx.disembarkSoldiersForOwner?.(this.factionId, ship.id)) {
            changed = true;
          }
        } else if (ship.state === 'IDLE') {
          if (ctx.moveShip(ship.id, targetWh.x, targetWh.y)) {
            changed = true;
          }
        }
        continue;
      }

      // 2c. Embark troops from an owned AI island if we have >= 2 troops ready on land
      if (
        ship.troopCapacity > 0 &&
        ship.state === 'IDLE' &&
        ctx.embarkSoldiersForOwner
      ) {
        for (const iid of ownedIslands) {
          const troopsOnIsland = myTroops.filter(
            (u) => ctx.grid.getIslandId(Math.round(u.x), Math.round(u.y)) === iid,
          );
          if (troopsOnIsland.length < 2) continue;
          const homeWh = [...ctx.buildings.values()].find(
            (b) =>
              b.ownerId === this.factionId &&
              b.buildingId === BUILDINGS.WAREHOUSE &&
              ctx.grid.getIslandId(b.x, b.y) === iid,
          );
          if (!homeWh) continue;
          if (Math.hypot(ship.x - homeWh.x, ship.y - homeWh.y) <= 10) {
            if (ctx.embarkSoldiersForOwner(this.factionId, ship.id)) {
              ctx.moveShip(ship.id, targetWh.x, targetWh.y);
              changed = true;
              break;
            }
          } else {
            ctx.moveShip(ship.id, homeWh.x, homeWh.y);
            changed = true;
            break;
          }
        }
      }
    }

    return changed;
  }

  private stepFleetOrders(ctx: AiWorldAccess, ownedIslands: readonly number[]): boolean {
    if (!ctx.attackShip) return false;
    let changed = false;

    const myWarships: ShipEntity[] = [];
    for (const s of ctx.ships.values()) {
      if (
        s.ownerId === this.factionId &&
        (s.unitTypeId === UNITS.SHIP_OF_THE_LINE ||
          s.unitTypeId === UNITS.FRIGATE ||
          s.unitTypeId === UNITS.HUKER_SHIP)
      ) {
        myWarships.push(s);
      }
    }
    if (myWarships.length === 0) return false;

    const myWarehouses: BuildingInstanceData[] = [];
    for (const b of ctx.buildings.values()) {
      if (b.ownerId === this.factionId && b.buildingId === BUILDINGS.WAREHOUSE) {
        myWarehouses.push(b);
      }
    }

    const alliedWithPlayer = ctx.diplomacy.areAllies(this.factionId, FACTIONS.PLAYER);

    for (const ship of myWarships) {
      if (ship.attackTargetShipId > 0 || ship.attackTargetBuildingId > 0 || ship.embarkedSoldiers.length > 0) continue;
      // Only dispatch Warships offensively; Hukers stay free for colonization unless actively defending close home waters
      const isFrigate = ship.unitTypeId === UNITS.FRIGATE || ship.unitTypeId === UNITS.SHIP_OF_THE_LINE;
      if (!isFrigate && ownedIslands.length < 2) continue;

      let bestEnemyShip: ShipEntity | null = null;
      let bestDist = Infinity;

      for (const other of ctx.ships.values()) {
        if (other.ownerId === this.factionId || other.hp <= 0) continue;
        const isDirectEnemy = ctx.diplomacy.areEnemies(this.factionId, other.ownerId);
        const isPirateThreateningAlly =
          alliedWithPlayer && other.ownerId === FACTIONS.PIRATES;
        if (!isDirectEnemy && !isPirateThreateningAlly) continue;

        const d = Math.hypot(ship.x - other.x, ship.y - other.y);
        const maxEngagementRange = isFrigate ? 65 : 22;
        if (d < maxEngagementRange && d < bestDist) {
          bestDist = d;
          bestEnemyShip = other;
        }
      }

      if (bestEnemyShip) {
        if (ctx.attackShip(ship.id, bestEnemyShip.id)) {
          changed = true;
        }
        continue;
      }

      // If at war with a faction & piloting a frigate, raid enemy coastal warehouses
      if (isFrigate && ctx.attackBuilding) {
        let bestEnemyWh: BuildingInstanceData | null = null;
        let bestWhDist = Infinity;
        for (const b of ctx.buildings.values()) {
          if (b.buildingId !== BUILDINGS.WAREHOUSE) continue;
          if (!ctx.diplomacy.areEnemies(this.factionId, b.ownerId)) continue;
          const d = Math.hypot(ship.x - b.x, ship.y - b.y);
          if (d < bestWhDist) {
            bestWhDist = d;
            bestEnemyWh = b;
          }
        }
        if (bestEnemyWh && ctx.attackBuilding(ship.id, bestEnemyWh.id)) {
          changed = true;
        }
      } else if (isFrigate && ship.state === 'IDLE' && myWarehouses[0]) {
        // Patrol gently near home warehouse
        const home = myWarehouses[0];
        const distHome = Math.hypot(ship.x - home.x, ship.y - home.y);
        if (distHome > 18) {
          ctx.moveShip(ship.id, home.x, home.y);
        }
      }
    }

    return changed;
  }

  private stepDiplomaticProposals(ctx: AiWorldAccess, ownedIslands: readonly number[]): boolean {
    if (ownedIslands.length === 0) return false;
    if (ctx.tick < 16 * 60 || ctx.tick - this.lastOfferTick < OFFER_COOLDOWN_TICKS) return false;
    if (ctx.diplomacy.hasPendingProposalFrom(this.factionId)) return false;

    const stance = ctx.diplomacy.getStance(this.factionId, FACTIONS.PLAYER);
    const rep = ctx.diplomacy.getReputation(this.factionId, FACTIONS.PLAYER);

    if (stance === 'neutral' && rep >= 58) {
      this.lastOfferTick = ctx.tick;
      ctx.diplomacy.pushProposal(
        this.factionId,
        'trade',
        0,
        'Bietet einen gegenseitigen Handelsvertrag an (offene Kontore für Handelsrouten).',
        ctx.tick,
      );
      return true;
    }

    if (stance === 'trade' && rep >= 78) {
      this.lastOfferTick = ctx.tick;
      ctx.diplomacy.pushProposal(
        this.factionId,
        'alliance',
        0,
        'Bietet eine feste Allianz an (gemeinsame Piratenabwehr & 15% Handelsbonus).',
        ctx.tick,
      );
      return true;
    }

    if (stance === 'war' && ctx.tick - this.lastOfferTick > OFFER_COOLDOWN_TICKS * 1.3) {
      this.lastOfferTick = ctx.tick;
      const demand = this.personality === 'martial' ? 400 : 250;
      ctx.diplomacy.pushProposal(
        this.factionId,
        'peace',
        demand,
        `Bietet einen Friedensvertrag gegen ${demand} Gold Reparationen an.`,
        ctx.tick,
      );
      return true;
    }

    if (this.personality === 'martial' && stance === 'neutral' && rep <= 42) {
      this.lastOfferTick = ctx.tick;
      ctx.diplomacy.pushProposal(
        this.factionId,
        'tribute_demand',
        300,
        'Fordert 300 Gold Tribut für friedliche Nachbarschaft — Ablehnung verschlechtert den Ruf!',
        ctx.tick,
      );
      return true;
    }

    return false;
  }

  private tryColonizeFreeIsland(ctx: AiWorldAccess, isExpansion: boolean): boolean {
    if (ctx.mapData.islands.length < 2) return false;

    const aiShip = [...ctx.ships.values()].find(
      (s) => s.ownerId === this.factionId && s.unitTypeId === UNITS.HUKER_SHIP,
    ) ?? [...ctx.ships.values()].find((s) => s.ownerId === this.factionId);
    if (!aiShip) return false;

    let targetIsland: IslandInfo | undefined;
    if (this.targetIslandId >= 0 && !ctx.settledIslands.has(this.targetIslandId)) {
      targetIsland = ctx.mapData.islands.find((i) => i.id === this.targetIslandId);
    }
    if (!targetIsland) {
      const startId = ctx.mapData.islands[0]?.id ?? -1;
      let bestScore = -Infinity;
      for (const isl of ctx.mapData.islands) {
        if (isl.id === startId || ctx.settledIslands.has(isl.id)) continue;
        // Spread different AI factions onto distinct islands
        const bias = this.factionId === FACTIONS.AI_OPPONENT_2 ? isl.maxX * 0.25 : -isl.minX * 0.1;
        const score = isl.tileCount + bias;
        if (score > bestScore) {
          bestScore = score;
          targetIsland = isl;
        }
      }
      if (targetIsland) this.targetIslandId = targetIsland.id;
    }
    if (!targetIsland) return false;

    let spot: [number, number] | null = null;
    for (let y = targetIsland.minY; y <= targetIsland.maxY && !spot; y += 2) {
      for (let x = targetIsland.minX; x <= targetIsland.maxX; x += 2) {
        const chk = validateBuildingPlacement(
          ctx.grid,
          ctx.gameData,
          ctx.buildings,
          { [RES.GOLD]: ctx.gold, [RES.BOARDS]: 30, [RES.TOOLS]: 30 },
          ctx.settledIslands,
          this.factionId,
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
      const ok = ctx.placeBuildingForOwner(this.factionId, BUILDINGS.WAREHOUSE, spot[0], spot[1], 45);
      if (ok) {
        const verb = isExpansion ? 'expandiert auf' : 'besiedelt';
        ctx.diplomacy.pushEvent(
          ctx.tick,
          `${this.getFactionDisplayName()} ${verb} Insel ${targetIsland.id}`,
          { kind: 'info', x: spot[0], y: spot[1] },
        );
        this.targetIslandId = -1;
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

  private evaluateAndAct(
    ctx: AiWorldAccess,
    island: IslandInfo,
    inv: SettlementInventory,
    ownedIslandCount: number,
  ): boolean {
    const res = inv.toSnapshot();
    const boards = res[RES.BOARDS] ?? 0;
    const food = res[RES.FOOD] ?? 0;
    const tools = res[RES.TOOLS] ?? 0;
    const bricks = res[RES.BRICKS] ?? 0;

    countBuildingsByTypeOnIsland(ctx.buildings, ctx.grid, this.factionId, island.id, this.countsScratch);
    const lumberjacks = this.countsScratch[BUILDINGS.LUMBERJACK] ?? 0;
    const foresters = this.countsScratch[BUILDINGS.FORESTER] ?? 0;
    const fishers = this.countsScratch[BUILDINGS.FISHER] ?? 0;
    const houses = this.countsScratch[BUILDINGS.RESIDENTIAL] ?? 0;
    const squares = this.countsScratch[BUILDINGS.MAIN_SQUARE] ?? 0;
    const clayPits = this.countsScratch[BUILDINGS.CLAY_PIT] ?? 0;
    const brickyards = this.countsScratch[BUILDINGS.BRICKYARD] ?? 0;
    const pavilions = this.countsScratch[BUILDINGS.PAVILION] ?? 0;
    const farms = this.countsScratch[BUILDINGS.FARM] ?? 0;
    const pastures = this.countsScratch[BUILDINGS.PASTURE] ?? 0;
    const weavers = this.countsScratch[BUILDINGS.WEAVER] ?? 0;
    const potatoFields = this.countsScratch[BUILDINGS.POTATO_FIELD] ?? 0;
    const fireStations = this.countsScratch[BUILDINGS.FIRE_STATION] ?? 0;
    const schools = this.countsScratch[BUILDINGS.VILLAGE_SCHOOL] ?? 0;
    const boatBuilders = this.countsScratch[BUILDINGS.BOAT_BUILDER] ?? 0;
    const towers = this.countsScratch[BUILDINGS.WOODEN_TOWER] ?? 0;
    const mines = this.countsScratch[BUILDINGS.MINE] ?? 0;
    const charcoal = this.countsScratch[BUILDINGS.CHARCOAL_BURNER] ?? 0;
    const smelteries = this.countsScratch[BUILDINGS.SMELTERY] ?? 0;
    const toolmakers = this.countsScratch[BUILDINGS.TOOLMAKER] ?? 0;
    const taverns = this.countsScratch[BUILDINGS.TAVERN] ?? 0;
    const weaponsmiths = this.countsScratch[BUILDINGS.WEAPONSMITH] ?? 0;
    const barracksCount = this.countsScratch[BUILDINGS.BARRACKS] ?? 0;
    const walls = this.countsScratch[BUILDINGS.BARRIER] ?? 0;

    // Step A: Road connectivity has highest priority so collectors can flow
    const aiWh = [...ctx.buildings.values()].find(
      (b) =>
        b.ownerId === this.factionId &&
        b.buildingId === BUILDINGS.WAREHOUSE &&
        ctx.grid.getIslandId(b.x, b.y) === island.id,
    );
    if (aiWh) {
      const whSeed = findAdjacentRoadSeed(ctx.grid, aiWh);
      if (whSeed) {
        for (const b of ctx.buildings.values()) {
          if (b.ownerId !== this.factionId) continue;
          if (ctx.grid.getIslandId(b.x, b.y) !== island.id) continue;
          if (!ROAD_CONNECTED_AI_BUILDINGS.has(b.buildingId)) continue;
          if (hasAdjacentRoad(ctx.grid, b)) continue;
          const targetSeed = findAdjacentRoadSeed(ctx.grid, b);
          if (
            targetSeed &&
            ctx.placeRoadLineForOwner(this.factionId, targetSeed[0], targetSeed[1], whSeed[0], whSeed[1], true)
          ) {
            this.lastBuildTick = ctx.tick;
            return true;
          }
        }
      }
    }

    // Step B: Build warships or replacement trading ships at Boat Builder
    if (
      boatBuilders > 0 &&
      ctx.buildShipForOwner &&
      ctx.tick - this.lastShipBuildTick >= SHIP_BUILD_COOLDOWN_TICKS
    ) {
      const bb = [...ctx.buildings.values()].find(
        (b) =>
          b.ownerId === this.factionId &&
          b.buildingId === BUILDINGS.BOAT_BUILDER &&
          ctx.grid.getIslandId(b.x, b.y) === island.id,
      );
      if (bb) {
        let hukerCount = 0;
        let frigateCount = 0;
        for (const s of ctx.ships.values()) {
          if (s.ownerId !== this.factionId) continue;
          if (s.unitTypeId === UNITS.FRIGATE) frigateCount++;
          else if (s.unitTypeId === UNITS.HUKER_SHIP) hukerCount++;
        }
        const atWarWithPlayer = ctx.diplomacy.areEnemies(this.factionId, FACTIONS.PLAYER);
        const desiredFrigates = this.personality === 'martial' || atWarWithPlayer ? 2 : 1;
        if (hukerCount === 0 && boards >= 10 && ctx.gold >= 600) {
          if (ctx.buildShipForOwner(this.factionId, bb.id, UNITS.HUKER_SHIP)) {
            this.lastShipBuildTick = ctx.tick;
            return true;
          }
        } else if (frigateCount < desiredFrigates && boards >= 14 && ctx.gold >= 800) {
          if (ctx.buildShipForOwner(this.factionId, bb.id, UNITS.FRIGATE)) {
            this.lastShipBuildTick = ctx.tick;
            return true;
          }
        }
      }
    }

    // Step C: Multi-tier utility scoring across economy, services & defense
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

    const maxHouses = ownedIslandCount === 1 ? 7 : 5;
    const martialBonus = this.personality === 'martial' ? 14 : 0;

    // Tier 0: Basic survival & growth
    if (lumberjacks < 2) consider(BUILDINGS.LUMBERJACK, 100 - lumberjacks * 35 + Math.max(0, 20 - boards) * 2);
    if (lumberjacks >= 1 && foresters < 1) consider(BUILDINGS.FORESTER, 78);
    if (fishers < 2) consider(BUILDINGS.FISHER, 95 - fishers * 35 + Math.max(0, 20 - food) * 2);
    if (houses < maxHouses && food >= 5 && boards >= 4) consider(BUILDINGS.RESIDENTIAL, 86 - houses * 8);
    if (squares === 0 && houses >= 2) consider(BUILDINGS.MAIN_SQUARE, 80);
    if (pavilions === 0 && houses >= 2) consider(BUILDINGS.PAVILION, 74);

    // Tier 1: Bricks, textiles, farm food, fire safety, shipyard & coastal tower
    if (clayPits === 0 && tools >= 3) consider(BUILDINGS.CLAY_PIT, 72);
    if (clayPits > 0 && brickyards === 0 && bricks < 10) consider(BUILDINGS.BRICKYARD, 77);
    if (farms === 0 && houses >= 3 && boards >= 6) consider(BUILDINGS.FARM, 68);
    if (farms > 0 && pastures < 2) consider(BUILDINGS.PASTURE, 66 - pastures * 8);
    if (farms > 0 && potatoFields < 1 && food < 20) consider(BUILDINGS.POTATO_FIELD, 64);
    if (pastures > 0 && weavers === 0) consider(BUILDINGS.WEAVER, 67);
    if (fireStations === 0 && houses >= 4) consider(BUILDINGS.FIRE_STATION, 65);
    if (schools === 0 && houses >= 4 && bricks >= 2) consider(BUILDINGS.VILLAGE_SCHOOL, 62);
    if (boatBuilders === 0 && houses >= 3 && boards >= 8) consider(BUILDINGS.BOAT_BUILDER, 63 + martialBonus);
    if (towers < (this.personality === 'martial' ? 2 : 1) && houses >= 4 && bricks >= 2) {
      consider(BUILDINGS.WOODEN_TOWER, 58 + martialBonus - towers * 12);
    }

    // Tier 2: Iron/Tools chain & Tavern
    if (mines === 0 && houses >= 5 && tools >= 2) consider(BUILDINGS.MINE, 56);
    if (mines > 0 && charcoal === 0) consider(BUILDINGS.CHARCOAL_BURNER, 59);
    if (mines > 0 && charcoal > 0 && smelteries === 0) consider(BUILDINGS.SMELTERY, 60);
    if (smelteries > 0 && toolmakers === 0) consider(BUILDINGS.TOOLMAKER, 61);
    if (taverns === 0 && houses >= 5 && bricks >= 3) consider(BUILDINGS.TAVERN, 54);
    if (smelteries > 0 && weaponsmiths === 0) consider(BUILDINGS.WEAPONSMITH, 55 + martialBonus);
    if (barracksCount === 0 && houses >= 4 && bricks >= 6) {
      consider(BUILDINGS.BARRACKS, 57 + martialBonus);
    }
    if (walls < (this.personality === 'martial' ? 4 : 2) && houses >= 4 && bricks >= 2) {
      consider(BUILDINGS.BARRIER, 48 + martialBonus - walls * 4);
    }

    if (bestId <= 0) return false;

    const pos = this.findBestSiteFor(ctx, island, bestId, aiWh);
    if (!pos) return false;
    const placed = ctx.placeBuildingForOwner(this.factionId, bestId, pos[0], pos[1], 45);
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
    const isDepositBuilding =
      buildingId === BUILDINGS.CLAY_PIT ||
      buildingId === BUILDINGS.MINE ||
      buildingId === BUILDINGS.STONE_PIT;
    const isFarmField =
      buildingId === BUILDINGS.PASTURE || buildingId === BUILDINGS.POTATO_FIELD;
    const step = isDepositBuilding ? 1 : 2;

    const aiFarm = isFarmField
      ? [...ctx.buildings.values()].find(
          (b) =>
            b.ownerId === this.factionId &&
            b.buildingId === BUILDINGS.FARM &&
            ctx.grid.getIslandId(b.x, b.y) === island.id,
        )
      : undefined;

    const aiLumberjack =
      buildingId === BUILDINGS.FORESTER
        ? [...ctx.buildings.values()].find(
            (b) =>
              b.ownerId === this.factionId &&
              b.buildingId === BUILDINGS.LUMBERJACK &&
              ctx.grid.getIslandId(b.x, b.y) === island.id,
          )
        : undefined;

    for (let y = island.minY; y <= island.maxY; y += step) {
      for (let x = island.minX; x <= island.maxX; x += step) {
        const chk = validateBuildingPlacement(
          ctx.grid,
          ctx.gameData,
          ctx.buildings,
          res,
          ctx.settledIslands,
          this.factionId,
          buildingId,
          x,
          y,
          45,
          false,
        );
        if (!chk.valid) continue;

        let score = 0;
        if (buildingId === BUILDINGS.LUMBERJACK) {
          for (const b of ctx.buildings.values()) {
            if (b.buildingId === BUILDINGS.TREE && Math.hypot(b.x - x, b.y - y) <= 5) {
              score += 10;
            }
          }
        }
        if (aiLumberjack) {
          const dLj = Math.hypot(x - aiLumberjack.x, y - aiLumberjack.y);
          if (dLj > 8) continue;
          score += 30 - Math.abs(dLj - 3.5) * 4;
        }
        if (aiFarm) {
          const dFarm = Math.hypot(x - aiFarm.x, y - aiFarm.y);
          if (dFarm > 7) continue;
          score -= dFarm * 2;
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
