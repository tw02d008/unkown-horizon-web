import { BUILDINGS, FACTIONS, isAiFaction, RES, TICK_RATE, TIER, UNIT_STRIDE, UNITS } from '../../shared/constants';
import { getGermanBuildingName, getGermanResourceName } from '../../shared/deNames';
import {
  computeIslandFertilities,
  getBuildingUpgradeSpec,
  getHubCumulativeExtraStorage,
  getRequiredBuildingTier,
  getTierNameDe,
  type FertilityKey,
} from '../../shared/progression';
import { FogOfWarGrid } from '../../shared/fogOfWar';
import { ensureSyntheticBuildingDefs } from '../../shared/syntheticBuildings';
import type {
  ActionSetChoice,
  ActiveFireInfo,
  ArmyStance,
  BuildRejectionReason,
  BuildingInspectorInfo,
  BuildingInstanceData,
  BuildingStatusBadge,
  DifficultyLevel,
  DiplomacyEntry,
  DiplomaticEvent,
  DiplomaticProposal,
  DiplomaticStance,
  EconomyStats,
  FlotsamView,
  GameData,
  GroundUnitSummary,
  MapData,
  MatchSettings,
  ProjectileView,
  SaveGameSnapshot,
  ScenarioDef,
  ScenarioProgressView,
  ShipSummary,
  ShipTradePartnerInfo,
  SideQuestView,
  SoundEventCue,
  StatsHistoryPoint,
  TradeRouteConfig,
  VictoryGoalProgress,
  VictoryInfo,
  VictoryKind,
  VictoryStatsSummary,
  WarehouseInfo,
} from '../../shared/types';
import { spawnNeutralActors, stepNeutralActors } from '../actors/NeutralActors';
import { AiOpponent } from '../ai/AiOpponent';
import { CombatManager, defaultMaxHpForBuilding } from '../combat/CombatManager';
import type { SeededPRNG } from '../core/SeededPRNG';
import { SimLoop } from '../core/SimLoop';
import { DiplomacyManager, WORLD_FACTIONS } from '../diplomacy/DiplomacyManager';
import { CollectorManager } from '../economy/CollectorManager';
import { DisasterManager } from '../economy/DisasterManager';
import { buildInspectorInfo, computeEconomyStats } from '../economy/EconomyStats';
import { QuestManager, type QuestEvalContext } from '../quests/QuestManager';
import { ScenarioEngine } from '../scenario/ScenarioEngine';
import {
  canPauseBuilding,
  createEconomyBuilding,
  getConstructionDurationSeconds,
  stepEconomyBuildings,
  tryUpgradeResidentialHouse,
  type EconomyBuilding,
  type ServiceCoverage,
} from '../economy/Production';
import { SettlementInventory, type PlayerWallet } from '../economy/Storage';
import { findWarehouseDock, stepShips } from '../economy/TradeRoute';
import { GroundUnitEntity } from '../entities/GroundUnitEntity';
import { ShipEntity } from '../entities/ShipEntity';
import { findNearestWalkableLandTile, RoadPathfinder } from '../pathfinding/AStar';
import { WaterPathfinder } from '../pathfinding/WaterPathfinder';
import { hasResourcesForCosts, validateBuildingPlacement } from './BuildValidator';
import { WorldGrid } from './Grid';
import { generateNatureObjects } from './NatureGenerator';
import { computeRoadAction } from './RoadBitmask';
import { buildSaveSnapshot, restoreSavedEconBuildings, restoreSavedShips } from './SaveSerializer';

export interface MutationDiff {
  addedBuildings: BuildingInstanceData[];
  updatedBuildings: BuildingInstanceData[];
  removedBuildingIds: number[];
  claimedTiles: Array<[number, number]>;
}

export interface SimWorldOptions {
  readonly difficulty?: DifficultyLevel;
  readonly enableConstructionSites?: boolean;
  readonly enforceStorageLimits?: boolean;
  readonly enforceFertilities?: boolean;
  readonly enableFiniteDeposits?: boolean;
  readonly enableTreeRegrowth?: boolean;
  readonly matchSettings?: MatchSettings;
}

const DEFAULT_MATCH_SETTINGS: MatchSettings = {
  aiCount: 1,
  enablePirates: true,
  enableDisasters: true,
  startResources: 'standard',
};

interface DifficultyProfile {
  readonly goldCap: number;
  readonly boardsCap: number;
  readonly toolsCap: number;
  readonly foodCap: number;
  readonly bricksCap: number;
  readonly upkeepMultiplier: number;
  readonly consumptionMultiplier: number;
}

const DIFFICULTY_PROFILES: Record<DifficultyLevel, DifficultyProfile> = {
  relaxed: {
    goldCap: Infinity,
    boardsCap: Infinity,
    toolsCap: Infinity,
    foodCap: Infinity,
    bricksCap: Infinity,
    upkeepMultiplier: 0.7,
    consumptionMultiplier: 1.0,
  },
  normal: {
    goldCap: 6000,
    boardsCap: 24,
    toolsCap: 12,
    foodCap: 12,
    bricksCap: 2,
    upkeepMultiplier: 1.0,
    consumptionMultiplier: 1.2,
  },
  hard: {
    goldCap: 3500,
    boardsCap: 16,
    toolsCap: 8,
    foodCap: 8,
    bricksCap: 0,
    upkeepMultiplier: 1.35,
    consumptionMultiplier: 1.35,
  },
};

const UPKEEP_INTERVAL_TICKS = 30 * TICK_RATE;
const SOLDIER_UPKEEP_PER_HALF_MIN = 5;

const HUMAN_PLAYER_ID = FACTIONS.PLAYER;
const NATURE_OWNER_ID = FACTIONS.NATURE;
const SHIP_BUILD_COSTS: Record<number, number> = {
  [RES.GOLD]: 550,
  [RES.BOARDS]: 8,
  [RES.TOOLS]: 1,
};
const FRIGATE_BUILD_COSTS: Record<number, number> = {
  [RES.GOLD]: 750,
  [RES.BOARDS]: 13,
  [RES.TOOLS]: 2,
  [RES.CANNON]: 2,
};
const AI_FRIGATE_BUILD_COSTS: Record<number, number> = {
  [RES.GOLD]: 750,
  [RES.BOARDS]: 12,
};
const SHIP_OF_THE_LINE_BUILD_COSTS: Record<number, number> = {
  [RES.GOLD]: 1500,
  [RES.BOARDS]: 20,
  [RES.TOOLS]: 4,
  [RES.CANNON]: 5,
};
const AI_SHIP_OF_THE_LINE_BUILD_COSTS: Record<number, number> = {
  [RES.GOLD]: 1500,
  [RES.BOARDS]: 18,
};

function pickWeightedActionSet(choices: readonly ActionSetChoice[], prng: SeededPRNG): string {
  if (choices.length === 0) return '';
  let total = 0;
  for (let i = 0; i < choices.length; i++) total += choices[i]?.weight ?? 1;
  let roll = prng.next() * total;
  for (let i = 0; i < choices.length; i++) {
    const choice = choices[i];
    if (!choice) continue;
    roll -= choice.weight;
    if (roll <= 0) return choice.setId;
  }
  return choices[0]?.setId ?? '';
}

/**
 * Authoritative simulation world running inside the Web Worker (or headless in tests).
 * Owns the grid, multi-island settlements, economy, collectors, ships, and trade routes.
 */
export class SimWorld {
  readonly seed: number;
  readonly mapId: string;
  readonly mapData: MapData;
  readonly loop: SimLoop;
  readonly grid: WorldGrid;
  readonly gameData: GameData;
  readonly buildings = new Map<number, BuildingInstanceData>();
  readonly econBuildings = new Map<number, EconomyBuilding>();
  readonly settlements = new Map<number, SettlementInventory>();
  readonly settlementOwners = new Map<number, number>();
  readonly warehouses = new Map<number, WarehouseInfo>();
  readonly ships = new Map<number, ShipEntity>();
  readonly groundUnits = new Map<number, GroundUnitEntity>();
  readonly settledIslands = new Set<number>();
  readonly collectors = new CollectorManager();
  readonly disasters = new DisasterManager();
  readonly diplomacy = new DiplomacyManager();
  readonly aiOpponent = new AiOpponent(FACTIONS.AI_OPPONENT, 'mercantile');
  readonly aiOpponents: Array<{ ai: AiOpponent; wallet: PlayerWallet }> = [];
  readonly combat = new CombatManager();
  readonly scenario = new ScenarioEngine();
  readonly quests = new QuestManager();
  readonly pathfinder = new RoadPathfinder();
  readonly waterPathfinder: WaterPathfinder;
  readonly wallet: PlayerWallet = { gold: 0 };
  readonly aiWallet: PlayerWallet = { gold: 0 };
  readonly aiWallet2: PlayerWallet = { gold: 0 };
  readonly resources: Record<number, number> = {};
  readonly islandFertilities = new Map<number, Set<FertilityKey>>();
  readonly islandNames = new Map<number, string>();

  private readonly startGoods: Record<number, number> = {};
  private activeIslandId: number;
  private unlockedTier: number = TIER.SAILORS;
  private victoryState: VictoryInfo | null = null;
  private piratesSunk = 0;
  private islandsConquered = 0;
  private hadPlayerWarehouse = false;
  private hadAiWarehouse = false;
  readonly enforceTierUnlocks: boolean;
  difficulty: DifficultyLevel;
  taxRate = 1.0;
  upgradesLocked = false;
  armyStance: ArmyStance = 'defend';
  enableConstructionSites: boolean;
  enforceStorageLimits: boolean;
  enforceFertilities: boolean;
  enableFiniteDeposits: boolean;
  enableTreeRegrowth: boolean;
  matchSettings: MatchSettings;
  private upkeepTickCounter = 0;
  private lastBankruptWarnTick = -10000;
  private nextInstanceId = 1;
  private nextShipId = 100_000;
  private nextGroundUnitId = 200_000;
  private readonly tickAddedBuffer: BuildingInstanceData[] = [];
  private readonly tickUpdatedBuffer: BuildingInstanceData[] = [];
  private readonly tickRuinedBuffer: number[] = [];
  private readonly tickRemovedBuffer: number[] = [];
  private readonly tickClaimedBuffer: Array<[number, number]> = [];
  readonly fog: FogOfWarGrid;
  readonly statsHistory: StatsHistoryPoint[] = [];
  private readonly pendingFogReveals: number[] = [];
  private readonly pendingSoundCues: SoundEventCue[] = [];
  private readonly freeTraderStock = new Map<number, number>([
    [RES.BOARDS, 30],
    [RES.TOOLS, 18],
    [RES.BRICKS, 24],
    [RES.FOOD, 28],
    [RES.TEXTILE, 20],
    [RES.SALT, 16],
    [RES.LIQUOR, 14],
    [RES.MEDICAL_HERBS, 14],
    [RES.TOBACCO_PRODUCTS, 14],
    [RES.CONDIMENTS, 12],
    [RES.CONFECTIONERY, 12],
    [RES.SWORD, 10],
    [RES.CANNON, 6],
  ]);
  private cachedEconomyStats: EconomyStats = {
    incomePerMin: 0,
    upkeepPerMin: 0,
    netBalancePerMin: 0,
    buildingCount: 0,
    activeProducers: 0,
    bottlenecks: [],
  };
  private readonly coverageScratch: ServiceCoverage = {
    community: false,
    faith: false,
    education: false,
    getTogether: false,
    hygiene: false,
    doctor: false,
  };

  constructor(
    seed: number,
    mapData: MapData,
    gameData: GameData,
    skipInitialSpawn = false,
    scenario: ScenarioDef | null = null,
    enforceTierUnlocks = false,
    options?: SimWorldOptions,
  ) {
    this.seed = seed;
    this.mapId = mapData.id;
    this.mapData = mapData;
    this.enforceTierUnlocks = enforceTierUnlocks;
    this.difficulty = options?.difficulty ?? 'relaxed';
    this.enableConstructionSites = options?.enableConstructionSites ?? false;
    this.enforceStorageLimits = options?.enforceStorageLimits ?? false;
    this.enforceFertilities = options?.enforceFertilities ?? false;
    this.enableFiniteDeposits = options?.enableFiniteDeposits ?? false;
    this.enableTreeRegrowth = options?.enableTreeRegrowth ?? false;
    this.matchSettings = {
      ...DEFAULT_MATCH_SETTINGS,
      ...(options?.matchSettings ?? {}),
    };
    const fogEnabled =
      Boolean(this.matchSettings.enableFogOfWar) &&
      !scenario &&
      mapData.islands.length >= 2;
    this.fog = new FogOfWarGrid(mapData.bounds, fogEnabled);
    const normalizedGameData = ensureSyntheticBuildingDefs(gameData);
    this.loop = new SimLoop(seed);
    this.grid = new WorldGrid(mapData, normalizedGameData);
    this.waterPathfinder = new WaterPathfinder(this.grid);
    this.gameData = normalizedGameData;
    this.activeIslandId = mapData.islands[0]?.id ?? 0;

    // Configure active AI opponents (0, 1, or 2)
    this.aiOpponents.length = 0;
    if (this.matchSettings.aiCount >= 1) {
      this.aiOpponents.push({ ai: this.aiOpponent, wallet: this.aiWallet });
    }
    if (this.matchSettings.aiCount >= 2) {
      this.aiOpponents.push({
        ai: new AiOpponent(FACTIONS.AI_OPPONENT_2, 'martial'),
        wallet: this.aiWallet2,
      });
    }

    // Assign deterministic island fertilities (all fertilities granted in scenarios or single-island maps)
    const fertMap = computeIslandFertilities(
      mapData.islands.map((isl) => isl.id),
      seed,
      scenario !== null,
    );
    for (const [iidStr, keys] of Object.entries(fertMap)) {
      this.islandFertilities.set(Number(iidStr), new Set(keys));
    }

    const startMult =
      this.matchSettings.startResources === 'abundant'
        ? 1.5
        : this.matchSettings.startResources === 'scarce'
          ? 0.7
          : 1.0;

    const profile = DIFFICULTY_PROFILES[this.difficulty];
    for (const [resKey, amt] of Object.entries(gameData.balance.playerStartRes)) {
      const id = Number.parseInt(resKey, 10);
      if (id === RES.GOLD && !skipInitialSpawn) {
        const baseGold = Math.min(amt, profile.goldCap);
        this.wallet.gold += Math.round(baseGold * startMult);
        this.aiWallet.gold += amt;
        this.aiWallet2.gold += amt;
      }
    }
    for (const [resKey, amt] of Object.entries(gameData.balance.startResources)) {
      const id = Number.parseInt(resKey, 10);
      if (!Number.isFinite(id)) continue;
      let capped = amt;
      if (id === RES.BOARDS) capped = Math.min(amt, profile.boardsCap);
      else if (id === RES.TOOLS) capped = Math.min(amt, profile.toolsCap);
      else if (id === RES.FOOD) capped = Math.min(amt, profile.foodCap);
      else if (id === RES.BRICKS) capped = Math.min(amt, profile.bricksCap);
      const scaled = Math.round(capped * startMult);
      if (scaled > 0) this.startGoods[id] = scaled;
    }

    if (!skipInitialSpawn) {
      const nature = generateNatureObjects(mapData, gameData, seed);
      for (let i = 0; i < nature.length; i++) {
        const obj = nature[i];
        if (!obj) continue;
        const id = this.nextInstanceId++;
        const inst: BuildingInstanceData = {
          id,
          buildingId: obj.buildingId,
          x: obj.x,
          y: obj.y,
          sizeX: obj.sizeX,
          sizeY: obj.sizeY,
          rotation: obj.rotation,
          actionSetId: obj.actionSetId,
          action: obj.action,
          level: TIER.NATURE,
          ownerId: NATURE_OWNER_ID,
        };
        this.buildings.set(id, inst);
        this.grid.setBuildingFootprint(inst.x, inst.y, inst.sizeX, inst.sizeY, id, false);
        const def = gameData.buildings[inst.buildingId];
        if (def) this.econBuildings.set(id, createEconomyBuilding(inst, def, gameData, false));
      }

      this.spawnStarterShip(mapData);
      spawnNeutralActors(
        mapData,
        this.grid,
        this.waterPathfinder,
        () => this.nextShipId++,
        this.ships,
        this.matchSettings.enablePirates,
      );
    }
    this.syncActiveResources();
    this.refreshEconomyStats();
    this.scenario.setScenario(scenario, {
      tick: 0,
      grid: this.grid,
      pathfinder: this.pathfinder,
      buildings: this.buildings,
      econBuildings: this.econBuildings,
      settlements: this.settlements,
      settlementOwners: this.settlementOwners,
      stats: this.cachedEconomyStats,
    });
    if (!skipInitialSpawn) {
      this.revealAllPlayerVision();
      this.pendingFogReveals.length = 0; // Initial snapshot goes in READY
      this.recordStatsHistoryPoint(0);
      this.refreshEconomyStats();
    }
  }

  private revealFogAround(gx: number, gy: number, radiusTiles: number): void {
    if (!this.fog.enabled) return;
    const added = this.fog.revealCircle(gx, gy, radiusTiles);
    for (let i = 0; i < added.length; i++) {
      this.pendingFogReveals.push(added[i]!);
    }
  }

  private revealBuildingVision(inst: BuildingInstanceData): void {
    if (!this.fog.enabled || inst.ownerId !== HUMAN_PLAYER_ID) return;
    const cx = inst.x + (inst.sizeX - 1) * 0.5;
    const cy = inst.y + (inst.sizeY - 1) * 0.5;
    const radius =
      inst.buildingId === BUILDINGS.WAREHOUSE
        ? 18
        : inst.buildingId === BUILDINGS.STORAGE ||
            inst.buildingId === BUILDINGS.MAIN_SQUARE ||
            inst.buildingId === BUILDINGS.WOODEN_TOWER
          ? 13
          : 9;
    this.revealFogAround(cx, cy, radius);
  }

  private revealAllPlayerVision(): void {
    if (!this.fog.enabled) return;
    for (const s of this.ships.values()) {
      if (s.ownerId === HUMAN_PLAYER_ID) {
        this.revealFogAround(s.x, s.y, 16);
      }
    }
    for (const u of this.groundUnits.values()) {
      if (u.ownerId === HUMAN_PLAYER_ID) {
        this.revealFogAround(u.x, u.y, 10);
      }
    }
    for (const b of this.buildings.values()) {
      if (b.ownerId === HUMAN_PLAYER_ID) {
        this.revealBuildingVision(b);
      }
    }
  }

  private revealMovingPlayerUnitsVision(): void {
    if (!this.fog.enabled) return;
    for (const s of this.ships.values()) {
      if (s.ownerId === HUMAN_PLAYER_ID) {
        this.revealFogAround(s.x, s.y, 16);
      }
    }
    for (const u of this.groundUnits.values()) {
      if (u.ownerId === HUMAN_PLAYER_ID) {
        this.revealFogAround(u.x, u.y, 10);
      }
    }
  }

  drainFogReveals(): number[] {
    if (this.pendingFogReveals.length === 0) return [];
    return this.pendingFogReveals.splice(0, this.pendingFogReveals.length);
  }

  getActiveIslandId(): number {
    return this.activeIslandId;
  }

  setActiveIslandId(islandId: number): void {
    this.activeIslandId = islandId;
    this.syncActiveResources();
  }

  getSettlement(islandId: number): SettlementInventory | undefined {
    return this.settlements.get(islandId);
  }

  getInhabitants(ownerId: number = HUMAN_PLAYER_ID): number {
    let sum = 0;
    for (const eb of this.econBuildings.values()) {
      if (eb.instance.ownerId === ownerId) sum += eb.inhabitants;
    }
    return sum;
  }

  getPioneerCount(): number {
    let sum = 0;
    for (const eb of this.econBuildings.values()) {
      if (
        eb.instance.ownerId === HUMAN_PLAYER_ID &&
        eb.instance.buildingId === BUILDINGS.RESIDENTIAL &&
        eb.instance.level >= TIER.PIONEERS
      ) {
        sum += eb.inhabitants;
      }
    }
    return sum;
  }

  getWallet(ownerId: number): PlayerWallet | undefined {
    if (ownerId === HUMAN_PLAYER_ID) return this.wallet;
    if (ownerId === FACTIONS.AI_OPPONENT) return this.aiWallet;
    if (ownerId === FACTIONS.AI_OPPONENT_2) return this.aiWallet2;
    return undefined;
  }

  getIslandFertilitiesSnapshot(): Record<number, string[]> {
    const out: Record<number, string[]> = {};
    for (const [islandId, set] of this.islandFertilities) {
      out[islandId] = [...set];
    }
    return out;
  }

  private isFactionActive(factionId: number): boolean {
    if (factionId === FACTIONS.AI_OPPONENT) return this.matchSettings.aiCount >= 1;
    if (factionId === FACTIONS.AI_OPPONENT_2) return this.matchSettings.aiCount >= 2;
    if (factionId === FACTIONS.PIRATES) return this.matchSettings.enablePirates;
    return true;
  }

  private countOwnerIslands(ownerId: number): number {
    let n = 0;
    for (const o of this.settlementOwners.values()) {
      if (o === ownerId) n++;
    }
    return n;
  }

  getDiplomacyEntries(): DiplomacyEntry[] {
    const out: DiplomacyEntry[] = [];
    for (const faction of WORLD_FACTIONS) {
      if (faction.id === HUMAN_PLAYER_ID) continue;
      if (!this.isFactionActive(faction.id)) continue;
      const rel = this.diplomacy.getRelation(HUMAN_PLAYER_ID, faction.id);
      const aiWallet = isAiFaction(faction.id) ? this.getWallet(faction.id) : undefined;
      const gold = aiWallet
        ? aiWallet.gold
        : faction.kind === 'trader'
          ? 99999
          : 0;
      out.push({
        factionId: faction.id,
        name: faction.name,
        kind: faction.kind,
        stanceWithPlayer: rel.stance,
        reputation: rel.reputation,
        gold,
        inhabitants: isAiFaction(faction.id) ? this.getInhabitants(faction.id) : 0,
        islands: this.countOwnerIslands(faction.id),
        ...(faction.personality ? { personality: faction.personality } : {}),
      });
    }
    return out;
  }

  getDiplomaticEvents(): DiplomaticEvent[] {
    return this.diplomacy.getEvents();
  }

  getDiplomaticProposals(): DiplomaticProposal[] {
    return this.diplomacy.getProposals();
  }

  respondToDiplomacyProposal(proposalId: number, accept: boolean): boolean {
    const proposal = this.diplomacy.consumeProposal(proposalId);
    if (!proposal) return false;
    const tick = this.loop.getTick();
    const targetWallet = this.getWallet(proposal.fromFactionId);

    if (!accept) {
      if (proposal.kind === 'tribute_demand') {
        this.diplomacy.adjustReputation(HUMAN_PLAYER_ID, proposal.fromFactionId, -22);
        this.diplomacy.pushEvent(
          tick,
          `${proposal.fromFactionName}: Tributforderung abgelehnt (-22 Ruf)!`,
          { kind: 'warn' },
        );
        if (this.diplomacy.getReputation(HUMAN_PLAYER_ID, proposal.fromFactionId) <= 18) {
          this.diplomacy.setStance(
            HUMAN_PLAYER_ID,
            proposal.fromFactionId,
            'war',
            tick,
            'Abgelehnter Tribut',
          );
        }
      } else {
        this.diplomacy.adjustReputation(HUMAN_PLAYER_ID, proposal.fromFactionId, -5);
        this.diplomacy.pushEvent(tick, `Angebot von ${proposal.fromFactionName} abgelehnt.`);
      }
      return true;
    }

    if (proposal.goldAmount > 0) {
      if (this.wallet.gold < proposal.goldAmount) return false;
      this.wallet.gold -= proposal.goldAmount;
      if (targetWallet) targetWallet.gold += proposal.goldAmount;
      this.syncActiveResources();
    }

    if (proposal.kind === 'trade') {
      this.diplomacy.setStance(HUMAN_PLAYER_ID, proposal.fromFactionId, 'trade', tick, 'Angebot angenommen');
    } else if (proposal.kind === 'alliance') {
      this.diplomacy.setStance(HUMAN_PLAYER_ID, proposal.fromFactionId, 'alliance', tick, 'Bündnis geschlossen');
    } else if (proposal.kind === 'peace') {
      this.diplomacy.setStance(HUMAN_PLAYER_ID, proposal.fromFactionId, 'neutral', tick, 'Friedensvertrag');
    } else if (proposal.kind === 'tribute_demand') {
      this.diplomacy.adjustReputation(HUMAN_PLAYER_ID, proposal.fromFactionId, 20);
      this.diplomacy.pushEvent(
        tick,
        `Tribut (${proposal.goldAmount} G) an ${proposal.fromFactionName} gezahlt (+20 Ruf).`,
        { kind: 'success' },
      );
    }
    return true;
  }

  setDiplomacyAction(
    factionId: number,
    action: 'war' | 'neutral' | 'trade' | 'alliance' | 'tribute',
  ): boolean {
    const tick = this.loop.getTick();
    if (factionId === HUMAN_PLAYER_ID || factionId === FACTIONS.NATURE) return false;
    const targetWallet = isAiFaction(factionId) ? this.getWallet(factionId) : undefined;

    if (action === 'tribute') {
      if (this.wallet.gold < 250) return false;
      this.wallet.gold -= 250;
      if (targetWallet) targetWallet.gold += 250;
      this.diplomacy.adjustReputation(HUMAN_PLAYER_ID, factionId, 20);
      this.diplomacy.pushEvent(
        tick,
        `Tribut (250 Gold) an ${WORLD_FACTIONS.find((f) => f.id === factionId)?.name ?? `Partei ${factionId}`}`,
      );
      if (
        factionId === FACTIONS.PIRATES &&
        this.diplomacy.getStance(HUMAN_PLAYER_ID, factionId) === 'war' &&
        this.diplomacy.getReputation(HUMAN_PLAYER_ID, factionId) >= 35
      ) {
        this.diplomacy.setStance(HUMAN_PLAYER_ID, factionId, 'neutral', tick, 'Waffenstillstand');
      }
      this.syncActiveResources();
      return true;
    }

    if (action === 'war') {
      return this.diplomacy.setStance(HUMAN_PLAYER_ID, factionId, 'war', tick, 'Kriegserklärung');
    }

    if (action === 'neutral') {
      if (factionId === FACTIONS.PIRATES) {
        if (this.wallet.gold < 500) return false;
        this.wallet.gold -= 500;
        this.syncActiveResources();
      }
      return this.diplomacy.setStance(HUMAN_PLAYER_ID, factionId, 'neutral', tick, 'Frieden');
    }

    if (action === 'trade') {
      if (factionId === FACTIONS.PIRATES) return false;
      if (isAiFaction(factionId) && this.diplomacy.getReputation(HUMAN_PLAYER_ID, factionId) < 45) {
        if (this.wallet.gold < 300) return false;
        this.wallet.gold -= 300;
        if (targetWallet) targetWallet.gold += 300;
        this.syncActiveResources();
      }
      return this.diplomacy.setStance(HUMAN_PLAYER_ID, factionId, 'trade', tick, 'Handelsabkommen');
    }

    if (action === 'alliance') {
      if (factionId === FACTIONS.PIRATES) return false;
      const curStance: DiplomaticStance = this.diplomacy.getStance(HUMAN_PLAYER_ID, factionId);
      if (curStance === 'war') return false;
      if (this.diplomacy.getReputation(HUMAN_PLAYER_ID, factionId) < 70) {
        if (this.wallet.gold < 600) return false;
        this.wallet.gold -= 600;
        if (targetWallet) targetWallet.gold += 600;
        this.syncActiveResources();
      }
      return this.diplomacy.setStance(HUMAN_PLAYER_ID, factionId, 'alliance', tick, 'Bündnis');
    }

    return false;
  }

  getSnapshotResources(): Record<number, number> {
    this.syncActiveResources();
    return { ...this.resources };
  }

  getAllBuildings(): BuildingInstanceData[] {
    return [...this.buildings.values()];
  }

  getWarehouseSummaries(): WarehouseInfo[] {
    return [...this.warehouses.values()].map((w) => {
      let resources: Record<number, number> | undefined;
      if (w.ownerId === HUMAN_PLAYER_ID) {
        const inv = this.settlements.get(w.islandId);
        if (inv) {
          resources = {};
          for (const [k, v] of Object.entries(inv.resources)) {
            const rid = Number.parseInt(k, 10);
            if (rid !== RES.GOLD && v > 0) resources[rid] = Math.floor(v);
          }
        }
      }
      return {
        ...w,
        ...(resources ? { resources } : {}),
        ...(w.tradeOffers
          ? { tradeOffers: Object.fromEntries(Object.entries(w.tradeOffers).map(([k, v]) => [k, { ...v }])) }
          : {}),
      };
    });
  }

  getIslandNamesSnapshot(): Record<number, string> {
    const out: Record<number, string> = {};
    for (const [id, name] of this.islandNames) {
      out[id] = name;
    }
    return out;
  }

  renameIsland(
    islandId: number,
    rawName: string,
  ): { ok: true; name: string } | { ok: false; reason: string } {
    const clean = rawName.trim().replace(/\s+/g, ' ').slice(0, 36);
    if (clean.length === 0) {
      return { ok: false, reason: 'Bitte gib einen gültigen Namen ein.' };
    }
    const exists = this.mapData.islands.some((isl) => isl.id === islandId);
    if (!exists) {
      return { ok: false, reason: 'Insel nicht gefunden.' };
    }
    const existingOwner = this.settlementOwners.get(islandId);
    if (existingOwner !== undefined && existingOwner !== HUMAN_PLAYER_ID) {
      return { ok: false, reason: 'Fremde Inseln können nicht umbenannt werden.' };
    }
    this.islandNames.set(islandId, clean);
    for (const [id, wh] of this.warehouses.entries()) {
      if (wh.islandId === islandId && wh.ownerId === HUMAN_PLAYER_ID) {
        this.warehouses.set(id, { ...wh, name: clean });
      }
    }
    return { ok: true, name: clean };
  }

  renameWarehouse(
    warehouseId: number,
    rawName: string,
  ): { ok: true; name: string } | { ok: false; reason: string } {
    const wh = this.warehouses.get(warehouseId);
    if (!wh || wh.ownerId !== HUMAN_PLAYER_ID) {
      return { ok: false, reason: 'Nur eigene Kontore können umbenannt werden.' };
    }
    const clean = rawName.trim().replace(/\s+/g, ' ').slice(0, 36);
    if (clean.length === 0) {
      return { ok: false, reason: 'Bitte gib einen gültigen Namen ein.' };
    }
    this.warehouses.set(warehouseId, { ...wh, name: clean });
    this.islandNames.set(wh.islandId, clean);
    return { ok: true, name: clean };
  }

  setWarehouseTrade(
    warehouseId: number,
    resourceId: number,
    mode: 'none' | 'buy' | 'sell',
    limit: number,
  ): boolean {
    const wh = this.warehouses.get(warehouseId);
    if (!wh || wh.ownerId !== HUMAN_PLAYER_ID || !Number.isFinite(resourceId)) return false;
    wh.tradeOffers ??= {};
    if (mode === 'none') {
      delete wh.tradeOffers[resourceId];
    } else {
      wh.tradeOffers[resourceId] = { mode, limit: Math.max(0, Math.min(200, Math.floor(limit))) };
    }
    return true;
  }

  findNearestPlayerWarehouseForShip(ship: ShipEntity, maxDist = 14): WarehouseInfo | null {
    let best: WarehouseInfo | null = null;
    let bestDist = maxDist + 0.001;
    for (const wh of this.warehouses.values()) {
      if (wh.ownerId !== HUMAN_PLAYER_ID) continue;
      const b = this.buildings.get(wh.id);
      if (b?.underConstruction) continue;
      const d = Math.hypot(wh.x - ship.x, wh.y - ship.y);
      if (d <= bestDist) {
        bestDist = d;
        best = wh;
      }
    }
    return best;
  }

  /**
   * Manually transfers goods between a player's ship and a nearby player warehouse (≤ 14 tiles).
   * - `amount > 0`: load from warehouse onto ship
   * - `amount < 0`: unload from ship into warehouse
   * - `resourceId === 0` & `amount < 0`: unload ALL cargo from ship into warehouse
   */
  transferShipCargo(
    shipId: number,
    warehouseId: number,
    resourceId: number,
    amount: number,
  ): { ok: true; moved: number; direction: 'load' | 'unload'; warehouseName: string } | { ok: false; reason: string } {
    const ship = this.ships.get(shipId);
    if (!ship || ship.ownerId !== HUMAN_PLAYER_ID) {
      return { ok: false, reason: 'Schiff nicht gefunden.' };
    }
    const wh =
      (warehouseId > 0 ? this.warehouses.get(warehouseId) : undefined) ??
      this.findNearestPlayerWarehouseForShip(ship, 14);
    if (!wh || wh.ownerId !== HUMAN_PLAYER_ID) {
      return {
        ok: false,
        reason: 'Kein eigenes Kontor in Reichweite — segle näher ans Kontor (≤ 14 Felder).',
      };
    }
    const whBuilding = this.buildings.get(wh.id);
    if (whBuilding?.underConstruction) {
      return { ok: false, reason: 'Das Kontor befindet sich noch im Bau.' };
    }
    const dist = Math.hypot(wh.x - ship.x, wh.y - ship.y);
    if (dist > 14.5) {
      return {
        ok: false,
        reason: `Zu weit von „${wh.name}“ entfernt — segle näher ans Kontor zum Be-/Entladen.`,
      };
    }
    const inv = this.settlements.get(wh.islandId);
    if (!inv) {
      return { ok: false, reason: 'Siedlungslager nicht gefunden.' };
    }

    // Special case: unload ALL goods from ship into warehouse
    if (resourceId === 0 && amount < 0) {
      let totalMoved = 0;
      for (const [rid, onBoard] of [...ship.cargo.entries()]) {
        if (onBoard <= 0) continue;
        const freeWh = inv.getFree(rid);
        const take = Math.min(onBoard, freeWh);
        if (take <= 0) continue;
        const removed = ship.removeCargo(rid, take);
        if (removed > 0) {
          inv.add(rid, removed);
          totalMoved += removed;
        }
      }
      if (totalMoved <= 0) {
        return {
          ok: false,
          reason:
            ship.getTotalCargo() === 0
              ? 'Das Schiff hat keine Ladung an Bord.'
              : `Kein freier Lagerplatz in „${wh.name}“.`,
        };
      }
      this.pendingSoundCues.push({ key: 'events_click', x: ship.x, y: ship.y });
      return { ok: true, moved: totalMoved, direction: 'unload', warehouseName: wh.name };
    }

    if (!Number.isFinite(resourceId) || resourceId <= 0 || resourceId === RES.GOLD || amount === 0) {
      return { ok: false, reason: 'Ungültige Ware oder Menge.' };
    }

    if (amount > 0) {
      // Load: warehouse -> ship
      const freeShip = ship.getFreeCargoSpace();
      if (freeShip <= 0) {
        return { ok: false, reason: `Laderaum von ${ship.name} ist voll (${ship.capacity}/${ship.capacity}).` };
      }
      const avail = Math.floor(inv.get(resourceId));
      if (avail <= 0) {
        return { ok: false, reason: `Nicht genug Vorrat in „${wh.name}“.` };
      }
      const want = Math.min(Math.floor(amount), avail, freeShip);
      if (want <= 0 || !inv.consume(resourceId, want)) {
        return { ok: false, reason: `Nicht genug Vorrat in „${wh.name}“.` };
      }
      const added = ship.addCargo(resourceId, want);
      if (added < want) inv.add(resourceId, want - added);
      this.pendingSoundCues.push({ key: 'events_click', x: ship.x, y: ship.y });
      return { ok: true, moved: added, direction: 'load', warehouseName: wh.name };
    }

    // Unload: ship -> warehouse
    const onBoard = ship.getCargo(resourceId);
    if (onBoard <= 0) {
      return { ok: false, reason: 'Diese Ware befindet sich nicht an Bord.' };
    }
    const freeWh = Math.floor(inv.getFree(resourceId));
    if (freeWh <= 0) {
      return { ok: false, reason: `Lager in „${wh.name}“ ist für diese Ware voll.` };
    }
    const want = Math.min(Math.floor(Math.abs(amount)), onBoard, freeWh);
    const removed = ship.removeCargo(resourceId, want);
    if (removed <= 0) {
      return { ok: false, reason: 'Entladen nicht möglich.' };
    }
    inv.add(resourceId, removed);
    this.pendingSoundCues.push({ key: 'events_click', x: ship.x, y: ship.y });
    return { ok: true, moved: removed, direction: 'unload', warehouseName: wh.name };
  }

  private getDirectTradeUnitPrices(resId: number, stance: DiplomaticStance): { buy: number; sell: number } {
    const rawVal = this.gameData.resources[resId]?.value;
    const base = typeof rawVal === 'number' && rawVal > 0 ? Math.max(4, rawVal) : 12;
    const buyMult = stance === 'alliance' ? 1.0 : stance === 'trade' ? 1.15 : 1.3;
    const sellMult = stance === 'alliance' ? 0.85 : stance === 'trade' ? 0.8 : 0.7;
    return {
      buy: Math.max(2, Math.round(base * buyMult)),
      sell: Math.max(1, Math.round(base * sellMult)),
    };
  }

  private restockFreeTraderTick(): void {
    const targets: ReadonlyArray<readonly [number, number]> = [
      [RES.BOARDS, 30],
      [RES.TOOLS, 18],
      [RES.BRICKS, 24],
      [RES.FOOD, 28],
      [RES.TEXTILE, 20],
      [RES.SALT, 16],
      [RES.LIQUOR, 14],
      [RES.MEDICAL_HERBS, 14],
      [RES.TOBACCO_PRODUCTS, 14],
      [RES.CONDIMENTS, 12],
      [RES.CONFECTIONERY, 12],
      [RES.SWORD, 10],
      [RES.CANNON, 6],
    ];
    for (const [resId, maxAmt] of targets) {
      const cur = this.freeTraderStock.get(resId) ?? 0;
      if (cur < maxAmt) {
        this.freeTraderStock.set(resId, Math.min(maxAmt, cur + 2));
      }
    }
  }

  findNearestTradePartnerForShip(ship: ShipEntity, maxDist = 14): ShipTradePartnerInfo | null {
    let bestKind: 'trader' | 'ai' | null = null;
    let bestId = 0;
    let bestFactionId = 0;
    let bestName = '';
    let bestStance: DiplomaticStance = 'trade';
    let bestDist = maxDist + 0.001;
    let bestIslandId = -1;

    // 1. Check Free Trader ship proximity
    for (const other of this.ships.values()) {
      if (other.ownerId !== FACTIONS.FREE_TRADER) continue;
      const d = Math.hypot(other.x - ship.x, other.y - ship.y);
      if (d <= bestDist) {
        bestDist = d;
        bestKind = 'trader';
        bestId = other.id;
        bestFactionId = FACTIONS.FREE_TRADER;
        bestName = 'Freihändler';
        bestStance = this.diplomacy.getStance(HUMAN_PLAYER_ID, FACTIONS.FREE_TRADER);
        bestIslandId = -1;
      }
    }

    // 2. Check foreign AI warehouses where diplomacy is not war
    for (const wh of this.warehouses.values()) {
      if (wh.ownerId === HUMAN_PLAYER_ID || wh.ownerId === FACTIONS.PIRATES) continue;
      const b = this.buildings.get(wh.id);
      if (b?.underConstruction) continue;
      const stance = this.diplomacy.getStance(HUMAN_PLAYER_ID, wh.ownerId);
      if (stance === 'war') continue;
      const d = Math.hypot(wh.x - ship.x, wh.y - ship.y);
      if (d <= bestDist) {
        bestDist = d;
        bestKind = 'ai';
        bestId = wh.id;
        bestFactionId = wh.ownerId;
        const fName = this.getFactionDisplayName(wh.ownerId);
        bestName = `${fName} · ${wh.name}`;
        bestStance = stance;
        bestIslandId = wh.islandId;
      }
    }

    if (!bestKind) return null;

    const stock: Record<number, number> = {};
    const buyPrices: Record<number, number> = {};
    const sellPrices: Record<number, number> = {};
    const catalogIds = new Set<number>(this.freeTraderStock.keys());
    for (const rid of ship.cargo.keys()) {
      if (rid !== RES.GOLD) catalogIds.add(rid);
    }

    if (bestKind === 'trader') {
      for (const rid of catalogIds) {
        const amt = this.freeTraderStock.get(rid) ?? 0;
        if (amt > 0) stock[rid] = amt;
        const p = this.getDirectTradeUnitPrices(rid, bestStance);
        buyPrices[rid] = p.buy;
        sellPrices[rid] = p.sell;
      }
    } else {
      const inv = bestIslandId >= 0 ? this.settlements.get(bestIslandId) : undefined;
      if (inv) {
        for (const [k, v] of Object.entries(inv.resources)) {
          const rid = Number.parseInt(k, 10);
          if (!Number.isFinite(rid) || rid === RES.GOLD) continue;
          catalogIds.add(rid);
          // AI keeps a small reserve of 4 units for core construction goods
          const reserve = rid === RES.BOARDS || rid === RES.TOOLS || rid === RES.FOOD ? 4 : 0;
          const avail = Math.max(0, Math.floor(v) - reserve);
          if (avail > 0) stock[rid] = avail;
        }
      }
      for (const rid of catalogIds) {
        const p = this.getDirectTradeUnitPrices(rid, bestStance);
        buyPrices[rid] = p.buy;
        sellPrices[rid] = p.sell;
      }
    }

    return {
      kind: bestKind,
      partnerId: bestId,
      factionId: bestFactionId,
      name: bestName,
      stance: bestStance,
      stock,
      buyPrices,
      sellPrices,
    };
  }

  /**
   * Executes a direct ship-side trade with a nearby Free Trader ship or peaceful AI warehouse.
   * - `amount > 0`: player buys goods onto the ship (deducts gold)
   * - `amount < 0`: player sells goods from the ship (earns gold; `resourceId === 0` sells all cargo)
   */
  tradeShipWithPartner(
    shipId: number,
    partnerKind: 'trader' | 'ai',
    partnerId: number,
    resourceId: number,
    amount: number,
  ): { ok: true; message: string; goldDelta: number; moved: number } | { ok: false; reason: string } {
    const ship = this.ships.get(shipId);
    if (!ship || ship.ownerId !== HUMAN_PLAYER_ID) {
      return { ok: false, reason: 'Schiff nicht gefunden.' };
    }

    let partnerX = 0;
    let partnerY = 0;
    let partnerFactionId: number = FACTIONS.FREE_TRADER;
    let partnerName = 'Freihändler';
    let partnerInv: SettlementInventory | undefined;
    let partnerWallet: PlayerWallet | undefined;

    if (partnerKind === 'trader') {
      const traderShip = this.ships.get(partnerId);
      if (!traderShip || traderShip.ownerId !== FACTIONS.FREE_TRADER) {
        return { ok: false, reason: 'Freihändler-Schiff nicht mehr in Reichweite.' };
      }
      partnerX = traderShip.x;
      partnerY = traderShip.y;
      partnerFactionId = FACTIONS.FREE_TRADER;
      partnerName = 'Freihändler';
    } else {
      const wh = this.warehouses.get(partnerId);
      if (!wh || wh.ownerId === HUMAN_PLAYER_ID || wh.ownerId === FACTIONS.PIRATES) {
        return { ok: false, reason: 'Handelskontor nicht gefunden.' };
      }
      const b = this.buildings.get(wh.id);
      if (b?.underConstruction) {
        return { ok: false, reason: 'Dieses Kontor befindet sich noch im Bau.' };
      }
      partnerX = wh.x;
      partnerY = wh.y;
      partnerFactionId = wh.ownerId;
      partnerName = `${this.getFactionDisplayName(wh.ownerId)} (${wh.name})`;
      partnerInv = this.settlements.get(wh.islandId);
      partnerWallet = this.getWallet(wh.ownerId);
    }

    const stance = this.diplomacy.getStance(HUMAN_PLAYER_ID, partnerFactionId);
    if (stance === 'war') {
      return { ok: false, reason: `Kein Handel möglich — du befindest dich im Krieg mit ${partnerName}.` };
    }
    if (Math.hypot(partnerX - ship.x, partnerY - ship.y) > 15) {
      return { ok: false, reason: `Zu weit von ${partnerName} entfernt — segle näher heran (≤ 14 Felder).` };
    }

    // Special case: sell ALL cargo from ship
    if (resourceId === 0 && amount < 0) {
      let totalUnits = 0;
      let totalGold = 0;
      for (const [rid, onBoard] of [...ship.cargo.entries()]) {
        if (onBoard <= 0) continue;
        const unitPrice = this.getDirectTradeUnitPrices(rid, stance).sell;
        const maxPartnerCanBuy =
          partnerKind === 'ai' && partnerWallet ? Math.floor(partnerWallet.gold / unitPrice) : onBoard;
        const qty = Math.min(onBoard, Math.max(0, maxPartnerCanBuy));
        if (qty <= 0) continue;
        const removed = ship.removeCargo(rid, qty);
        if (removed <= 0) continue;
        const revenue = removed * unitPrice;
        this.wallet.gold += revenue;
        if (partnerKind === 'trader') {
          this.freeTraderStock.set(rid, Math.min(60, (this.freeTraderStock.get(rid) ?? 0) + removed));
        } else {
          if (partnerWallet) partnerWallet.gold = Math.max(0, partnerWallet.gold - revenue);
          partnerInv?.add(rid, removed);
        }
        totalUnits += removed;
        totalGold += revenue;
      }
      if (totalUnits <= 0) {
        return {
          ok: false,
          reason:
            ship.getTotalCargo() === 0
              ? 'Dein Schiff hat keine Waren zum Verkaufen an Bord.'
              : `${partnerName} hat derzeit nicht genug Gold.`,
        };
      }
      if (totalUnits >= 5) {
        this.diplomacy.adjustReputation(HUMAN_PLAYER_ID, partnerFactionId, 1);
      }
      this.pendingSoundCues.push({ key: 'events_click', x: ship.x, y: ship.y });
      return {
        ok: true,
        moved: totalUnits,
        goldDelta: totalGold,
        message: `💰 ${totalUnits} Waren an ${partnerName} verkauft (+${totalGold} G)!`,
      };
    }

    if (!Number.isFinite(resourceId) || resourceId <= 0 || resourceId === RES.GOLD || amount === 0) {
      return { ok: false, reason: 'Ungültige Ware oder Menge.' };
    }

    const resName = getGermanResourceName(resourceId, this.gameData);
    const prices = this.getDirectTradeUnitPrices(resourceId, stance);

    if (amount > 0) {
      // Buy from partner -> ship
      const freeShip = ship.getFreeCargoSpace();
      if (freeShip <= 0) {
        return { ok: false, reason: `Laderaum von ${ship.name} ist voll (${ship.capacity}/${ship.capacity}).` };
      }
      const partnerAvail =
        partnerKind === 'trader'
          ? (this.freeTraderStock.get(resourceId) ?? 0)
          : Math.max(
              0,
              Math.floor(partnerInv?.get(resourceId) ?? 0) -
                (resourceId === RES.BOARDS || resourceId === RES.TOOLS || resourceId === RES.FOOD ? 4 : 0),
            );
      if (partnerAvail <= 0) {
        return { ok: false, reason: `${partnerName} hat derzeit keine ${resName} im Angebot.` };
      }
      const maxAffordable = Math.floor(this.wallet.gold / prices.buy);
      if (maxAffordable <= 0) {
        return { ok: false, reason: `Nicht genug Gold (${prices.buy} G pro ${resName} benötigt).` };
      }
      const qty = Math.min(Math.floor(amount), freeShip, partnerAvail, maxAffordable);
      if (qty <= 0) {
        return { ok: false, reason: 'Kauf nicht möglich.' };
      }
      if (partnerKind === 'ai' && partnerInv && !partnerInv.consume(resourceId, qty)) {
        return { ok: false, reason: `${partnerName} hat nicht genug ${resName}.` };
      }
      const loaded = ship.addCargo(resourceId, qty);
      if (loaded <= 0) {
        if (partnerKind === 'ai') partnerInv?.add(resourceId, qty);
        return { ok: false, reason: 'Laderaum ist voll.' };
      }
      if (loaded < qty && partnerKind === 'ai') {
        partnerInv?.add(resourceId, qty - loaded);
      }
      if (partnerKind === 'trader') {
        this.freeTraderStock.set(resourceId, Math.max(0, (this.freeTraderStock.get(resourceId) ?? 0) - loaded));
      }
      const totalCost = loaded * prices.buy;
      this.wallet.gold = Math.max(0, this.wallet.gold - totalCost);
      if (partnerKind === 'ai' && partnerWallet) {
        partnerWallet.gold += totalCost;
      }
      if (loaded >= 5) {
        this.diplomacy.adjustReputation(HUMAN_PLAYER_ID, partnerFactionId, 1);
      }
      this.pendingSoundCues.push({ key: 'events_click', x: ship.x, y: ship.y });
      return {
        ok: true,
        moved: loaded,
        goldDelta: -totalCost,
        message: `🛒 ${loaded} ${resName} bei ${partnerName} gekauft (-${totalCost} G).`,
      };
    }

    // Sell from ship -> partner
    const onBoard = ship.getCargo(resourceId);
    if (onBoard <= 0) {
      return { ok: false, reason: `Keine ${resName} an Bord.` };
    }
    const maxPartnerCanBuy =
      partnerKind === 'ai' && partnerWallet ? Math.floor(partnerWallet.gold / prices.sell) : onBoard;
    if (maxPartnerCanBuy <= 0) {
      return { ok: false, reason: `${partnerName} hat nicht genug Gold für diesen Ankauf.` };
    }
    const qty = Math.min(Math.floor(Math.abs(amount)), onBoard, maxPartnerCanBuy);
    const removed = ship.removeCargo(resourceId, qty);
    if (removed <= 0) {
      return { ok: false, reason: 'Verkauf nicht möglich.' };
    }
    const revenue = removed * prices.sell;
    this.wallet.gold += revenue;
    if (partnerKind === 'trader') {
      this.freeTraderStock.set(resourceId, Math.min(60, (this.freeTraderStock.get(resourceId) ?? 0) + removed));
    } else {
      if (partnerWallet) partnerWallet.gold = Math.max(0, partnerWallet.gold - revenue);
      partnerInv?.add(resourceId, removed);
    }
    if (removed >= 5) {
      this.diplomacy.adjustReputation(HUMAN_PLAYER_ID, partnerFactionId, 1);
    }
    this.pendingSoundCues.push({ key: 'events_click', x: ship.x, y: ship.y });
    return {
      ok: true,
      moved: removed,
      goldDelta: revenue,
      message: `💰 ${removed} ${resName} an ${partnerName} verkauft (+${revenue} G).`,
    };
  }

  private getFactionDisplayName(factionId: number): string {
    if (factionId === FACTIONS.FREE_TRADER) return 'Freihändler';
    if (factionId === FACTIONS.PIRATES) return 'Schwarze Korsaren';
    const entry = WORLD_FACTIONS.find((f) => f.id === factionId);
    return entry?.name ?? `Partei ${factionId}`;
  }

  private hasPerimeterRoad(x: number, y: number, sizeX: number, sizeY: number): boolean {
    for (let dx = 0; dx < sizeX; dx++) {
      if (this.grid.isRoad(x + dx, y - 1) || this.grid.isRoad(x + dx, y + sizeY)) return true;
    }
    for (let dy = 0; dy < sizeY; dy++) {
      if (this.grid.isRoad(x - 1, y + dy) || this.grid.isRoad(x + sizeX, y + dy)) return true;
    }
    return false;
  }

  /**
   * Computes floating on-map status badges for player buildings (disasters, paused,
   * missing road, missing input, full output storage, or residential upgrade ready).
   */
  getBuildingStatusBadges(): BuildingStatusBadge[] {
    const out: BuildingStatusBadge[] = [];
    const levelUpReq = this.gameData.balance.values['happiness_level_up_requirement'] ?? 80;

    for (const eb of this.econBuildings.values()) {
      const inst = eb.instance;
      if (inst.ownerId !== HUMAN_PLAYER_ID || eb.underConstruction) continue;
      if (
        inst.buildingId === BUILDINGS.TRAIL ||
        inst.buildingId === BUILDINGS.GRAVEL_PATH ||
        inst.buildingId === BUILDINGS.TREE
      ) {
        continue;
      }

      const def = this.gameData.buildings[inst.buildingId];
      const sizeX = def?.sizeX ?? inst.sizeX;
      const sizeY = def?.sizeY ?? inst.sizeY;
      let kind: BuildingStatusBadge['kind'] | null = null;

      if (eb.onFire) {
        kind = 'fire';
      } else if (eb.diseaseTicksRemaining > 0) {
        kind = 'plague';
      } else if (eb.paused) {
        kind = 'paused';
      } else if (inst.buildingId === BUILDINGS.RESIDENTIAL) {
        if (inst.level < TIER.ARISTOCRATS && eb.happiness >= levelUpReq) {
          const islId = this.grid.getIslandId(inst.x, inst.y);
          const inv = islId >= 0 ? this.settlements.get(islId) : undefined;
          if (inv) {
            const reqBoards = inst.level === TIER.MERCHANTS ? 4 : 3;
            const reqBricks =
              inst.level === TIER.SAILORS
                ? 0
                : inst.level === TIER.PIONEERS
                  ? 3
                  : inst.level === TIER.SETTLERS
                    ? 4
                    : inst.level === TIER.CITIZENS
                      ? 5
                      : 6;
            if (inv.get(RES.BOARDS) >= reqBoards && inv.get(RES.BRICKS) >= reqBricks) {
              kind = 'upgrade_ready';
            }
          }
        }
      } else if (def && def.productionLines.length > 0 && !eb.producing) {
        const needsRoad =
          inst.buildingId !== BUILDINGS.WAREHOUSE &&
          inst.buildingId !== BUILDINGS.STORAGE &&
          inst.buildingId !== BUILDINGS.MAIN_SQUARE &&
          inst.buildingId !== BUILDINGS.FISHER &&
          inst.buildingId !== BUILDINGS.HUNTER &&
          inst.buildingId !== BUILDINGS.SALT_PONDS &&
          inst.buildingId !== BUILDINGS.FORESTER;
        if (needsRoad && !this.hasPerimeterRoad(inst.x, inst.y, sizeX, sizeY)) {
          kind = 'no_road';
        } else {
          const line = def.productionLines[0];
          if (line) {
            const outputFull = line.produces.some(([rid, amt]) => amt > 0 && eb.storage.getFree(rid) < amt);
            if (outputFull) {
              kind = 'storage_full';
            } else {
              const missingIn = line.consumes.some(
                ([rid, amt]) => amt < 0 && eb.storage.get(rid) < Math.abs(amt),
              );
              if (missingIn) kind = 'missing_input';
            }
          }
        }
      }

      if (kind) {
        out.push({
          buildingId: inst.id,
          x: inst.x,
          y: inst.y,
          sizeX,
          sizeY,
          kind,
        });
      }
    }
    return out;
  }

  getShipSummaries(): ShipSummary[] {
    return [...this.ships.values()].map((s) => {
      const summary = s.toSummary();
      if (s.ownerId !== HUMAN_PLAYER_ID) return summary;
      const nearWh = this.findNearestPlayerWarehouseForShip(s, 14);
      const nearPartner = this.findNearestTradePartnerForShip(s, 14);
      return {
        ...summary,
        ...(nearWh ? { nearWarehouseId: nearWh.id, nearWarehouseName: nearWh.name } : {}),
        ...(nearPartner ? { nearTradePartner: nearPartner } : {}),
      };
    });
  }

  getGroundUnitSummaries(): GroundUnitSummary[] {
    return [...this.groundUnits.values()].map((u) => u.toSummary());
  }

  private findShipNearFootprint(
    gx: number,
    gy: number,
    sizeX: number,
    sizeY: number,
    maxDist = 8,
    ownerId: number = HUMAN_PLAYER_ID,
  ): ShipEntity | undefined {
    const cx = gx + sizeX * 0.5 - 0.5;
    const cy = gy + sizeY * 0.5 - 0.5;
    for (const ship of this.ships.values()) {
      if (ship.ownerId !== ownerId) continue;
      if (Math.hypot(ship.x - cx, ship.y - cy) <= maxDist) return ship;
    }
    return undefined;
  }

  hasShipNearFootprint(
    gx: number,
    gy: number,
    sizeX: number,
    sizeY: number,
    maxDist = 8,
    ownerId: number = HUMAN_PLAYER_ID,
  ): boolean {
    return this.findShipNearFootprint(gx, gy, sizeX, sizeY, maxDist, ownerId) !== undefined;
  }

  getTierCounts(): Record<number, number> {
    const counts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const eb of this.econBuildings.values()) {
      if (eb.instance.buildingId === BUILDINGS.RESIDENTIAL && eb.instance.ownerId === HUMAN_PLAYER_ID) {
        const lvl = eb.instance.level;
        counts[lvl] = (counts[lvl] ?? 0) + eb.inhabitants;
      }
    }
    return counts;
  }

  getActiveFires(): ActiveFireInfo[] {
    return this.disasters.getActiveFires(this.econBuildings);
  }

  getActivePlagues(): ActiveFireInfo[] {
    return this.disasters.getActivePlagues(this.econBuildings);
  }

  triggerFire(buildingInstanceId?: number): { updatedBuildings: BuildingInstanceData[] } {
    const updated: BuildingInstanceData[] = [];
    const ignitedId = this.disasters.igniteBuilding(this.econBuildings, buildingInstanceId, updated);
    if (ignitedId !== null) {
      const b = this.buildings.get(ignitedId);
      const label = b ? getGermanBuildingName(b.buildingId, this.gameData, b.level) : 'Gebäude';
      this.diplomacy.pushEvent(this.loop.getTick(), `🔥 Brand ausgebrochen in ${label}! Feuerwehr benötigt.`, {
        kind: 'danger',
        ...(b ? { x: b.x, y: b.y } : {}),
      });
    }
    return { updatedBuildings: updated };
  }

  triggerPlague(buildingInstanceId?: number): { updatedBuildings: BuildingInstanceData[] } {
    const updated: BuildingInstanceData[] = [];
    const infectedId = this.disasters.infectBuilding(this.econBuildings, buildingInstanceId, updated);
    if (infectedId !== null) {
      const b = this.buildings.get(infectedId);
      this.diplomacy.pushEvent(this.loop.getTick(), '☣ Pestausbruch in einem Wohnhaus! Arzt & Heilkräuter benötigt.', {
        kind: 'danger',
        ...(b ? { x: b.x, y: b.y } : {}),
      });
    }
    return { updatedBuildings: updated };
  }

  getUnlockedTier(): number {
    return this.unlockedTier;
  }

  private syncUnlockedTier(): boolean {
    let highest = this.unlockedTier;
    for (const eb of this.econBuildings.values()) {
      if (eb.instance.buildingId === BUILDINGS.RESIDENTIAL && eb.instance.ownerId === HUMAN_PLAYER_ID) {
        if (eb.instance.level > highest) highest = eb.instance.level;
      }
    }
    if (highest > this.unlockedTier) {
      this.unlockedTier = highest;
      this.diplomacy.pushEvent(
        this.loop.getTick(),
        `🎉 Neue Zivilisationsstufe erreicht: ${getTierNameDe(highest)}! Neue Gebäude im Baumenü freigeschaltet.`,
        { kind: 'success' },
      );
      return true;
    }
    return false;
  }

  exportSnapshot(mapId = this.mapId): SaveGameSnapshot {
    return buildSaveSnapshot({
      mapId,
      seed: this.seed,
      prngState: this.loop.prng.getState(),
      tick: this.loop.getTick(),
      paused: this.loop.isPaused(),
      activeIslandId: this.activeIslandId,
      nextInstanceId: this.nextInstanceId,
      nextShipId: this.nextShipId,
      wallet: this.wallet,
      aiWallet: this.aiWallet,
      grid: this.grid,
      settledIslands: this.settledIslands,
      settlementOwners: this.settlementOwners,
      settlements: this.settlements,
      warehouses: this.warehouses,
      buildings: this.buildings,
      econBuildings: this.econBuildings,
      collectors: this.collectors,
      ships: this.ships,
      groundUnits: this.groundUnits,
      nextGroundUnitId: this.nextGroundUnitId,
      disasters: this.disasters,
      diplomacy: this.diplomacy,
      aiOpponent: this.aiOpponent,
      aiOpponents: this.aiOpponents,
      combat: this.combat,
      scenario: this.scenario,
      questState: this.quests.exportState(),
      victoryState: {
        victory: this.victoryState
          ? { ...this.victoryState, stats: { ...this.victoryState.stats } }
          : null,
        piratesSunk: this.piratesSunk,
        islandsConquered: this.islandsConquered,
        hadPlayerWarehouse: this.hadPlayerWarehouse,
        hadAiWarehouse: this.hadAiWarehouse,
      },
      unlockedTier: this.unlockedTier,
      enforceTierUnlocks: this.enforceTierUnlocks,
      difficulty: this.difficulty,
      taxRate: this.taxRate,
      upgradesLocked: this.upgradesLocked,
      armyStance: this.armyStance,
      enableConstructionSites: this.enableConstructionSites,
      enforceStorageLimits: this.enforceStorageLimits,
      enforceFertilities: this.enforceFertilities,
      enableFiniteDeposits: this.enableFiniteDeposits,
      enableTreeRegrowth: this.enableTreeRegrowth,
      matchSettings: this.matchSettings,
      fogOfWar: this.fog.exportSnapshot(),
      statsHistory: this.statsHistory,
      islandNames: this.islandNames,
      upkeepTickCounter: this.upkeepTickCounter,
    });
  }

  getEconomyStats(): EconomyStats {
    return this.cachedEconomyStats;
  }

  getScenarioProgress(): ScenarioProgressView {
    return this.scenario.getView();
  }

  setScenario(scenario: ScenarioDef | null): void {
    this.victoryState = null;
    this.refreshEconomyStats();
    this.scenario.setScenario(scenario, {
      tick: this.loop.getTick(),
      grid: this.grid,
      pathfinder: this.pathfinder,
      buildings: this.buildings,
      econBuildings: this.econBuildings,
      settlements: this.settlements,
      settlementOwners: this.settlementOwners,
      stats: this.cachedEconomyStats,
    });
  }

  private createQuestContext(tick: number): QuestEvalContext {
    const friendlyAiFactions: Array<{ id: number; name: string }> = [];
    for (const entry of this.aiOpponents) {
      const stance = this.diplomacy.getStance(HUMAN_PLAYER_ID, entry.ai.factionId);
      if (stance !== 'war') {
        const meta = WORLD_FACTIONS.find((f) => f.id === entry.ai.factionId);
        friendlyAiFactions.push({ id: entry.ai.factionId, name: meta?.name ?? `KI ${entry.ai.factionId}` });
      }
    }
    let hasPlayerWarehouse = false;
    for (const w of this.warehouses.values()) {
      if (w.ownerId === HUMAN_PLAYER_ID) {
        hasPlayerWarehouse = true;
        break;
      }
    }
    let hasActivePirateShips = false;
    for (const s of this.ships.values()) {
      if (s.ownerId === FACTIONS.PIRATES) {
        hasActivePirateShips = true;
        break;
      }
    }

    return {
      tick,
      unlockedTier: this.unlockedTier,
      hasPlayerWarehouse,
      inhabitants: this.getInhabitants(HUMAN_PLAYER_ID),
      piratesSunk: this.piratesSunk,
      piratesEnabled: this.matchSettings.enablePirates,
      hasActivePirateShips,
      friendlyAiFactions,
      gameData: this.gameData,
      countPlayerBuilding: (buildingId: number) => {
        let count = 0;
        for (const b of this.buildings.values()) {
          if (b.ownerId === HUMAN_PLAYER_ID && b.buildingId === buildingId && !b.underConstruction) {
            count++;
          }
        }
        return count;
      },
      getActiveResourceAmount: (resourceId: number) => {
        const inv = this.settlements.get(this.activeIslandId);
        if (inv && this.settlementOwners.get(this.activeIslandId) === HUMAN_PLAYER_ID) {
          return inv.get(resourceId);
        }
        for (const [iid, ownerId] of this.settlementOwners) {
          if (ownerId === HUMAN_PLAYER_ID) {
            return this.settlements.get(iid)?.get(resourceId) ?? 0;
          }
        }
        return 0;
      },
      consumeActiveResource: (resourceId: number, amount: number) => {
        const inv = this.settlements.get(this.activeIslandId);
        if (inv && this.settlementOwners.get(this.activeIslandId) === HUMAN_PLAYER_ID) {
          return inv.consume(resourceId, amount);
        }
        for (const [iid, ownerId] of this.settlementOwners) {
          if (ownerId === HUMAN_PLAYER_ID) {
            const fallback = this.settlements.get(iid);
            if (fallback && fallback.consume(resourceId, amount)) {
              return true;
            }
          }
        }
        return false;
      },
      grantReward: (reward) => {
        this.wallet.gold += reward.gold;
        if (reward.reputation > 0 && isAiFaction(reward.giverFactionId)) {
          this.diplomacy.adjustReputation(HUMAN_PLAYER_ID, reward.giverFactionId, reward.reputation);
        }
        if (reward.resourceId !== undefined && reward.resourceAmount && reward.resourceAmount > 0) {
          const inv =
            this.settlementOwners.get(this.activeIslandId) === HUMAN_PLAYER_ID
              ? this.settlements.get(this.activeIslandId)
              : undefined;
          const targetInv =
            inv ??
            (() => {
              for (const [iid, ownerId] of this.settlementOwners) {
                if (ownerId === HUMAN_PLAYER_ID) return this.settlements.get(iid);
              }
              return undefined;
            })();
          if (targetInv) {
            targetInv.add(reward.resourceId, reward.resourceAmount);
          }
        }
        this.syncActiveResources();
      },
      onQuestEvent: (text, kind) => {
        this.diplomacy.pushEvent(tick, text, { kind });
      },
      nextFloat: () => this.loop.prng.next(),
    };
  }

  getQuestViews(): SideQuestView[] {
    return this.quests.getViews(this.createQuestContext(this.loop.getTick()));
  }

  getCompletedQuestsCount(): number {
    return this.quests.getCompletedCount();
  }

  spawnSideQuestNow(): boolean {
    const spawned = this.quests.spawnQuestNow(this.createQuestContext(this.loop.getTick()));
    return spawned !== null;
  }

  acceptQuest(questId: number): boolean {
    return this.quests.acceptQuest(questId, this.loop.getTick());
  }

  declineQuest(questId: number): boolean {
    return this.quests.declineQuest(questId);
  }

  deliverQuest(questId: number): { ok: boolean; reason?: string } {
    const res = this.quests.deliverQuest(questId, this.createQuestContext(this.loop.getTick()));
    if (res.ok) {
      this.pendingSoundCues.push({ key: 'events_new_settlement', x: 0, y: 0 });
      this.syncActiveResources();
      this.refreshEconomyStats();
      this.evaluateVictoryState(this.loop.getTick());
    }
    return res;
  }

  getVictoryState(): VictoryInfo | null {
    return this.victoryState;
  }

  acknowledgeVictory(): boolean {
    if (!this.victoryState || this.victoryState.acknowledged) return false;
    this.victoryState = {
      ...this.victoryState,
      acknowledged: true,
    };
    return true;
  }

  private buildVictoryStats(tick: number): VictoryStatsSummary {
    let islandsOwned = 0;
    for (const ownerId of this.settlementOwners.values()) {
      if (ownerId === HUMAN_PLAYER_ID) islandsOwned++;
    }
    let buildingsCount = 0;
    for (const b of this.buildings.values()) {
      if (b.ownerId === HUMAN_PLAYER_ID) buildingsCount++;
    }
    return {
      elapsedSeconds: Math.max(1, Math.floor(tick / TICK_RATE)),
      inhabitants: this.getInhabitants(HUMAN_PLAYER_ID),
      highestTier: this.unlockedTier,
      islandsOwned,
      buildingsCount,
      gold: Math.floor(this.wallet.gold),
      questsCompleted: this.quests.getCompletedCount(),
      piratesSunk: this.piratesSunk,
      islandsConquered: this.islandsConquered,
    };
  }

  getVictoryGoals(): VictoryGoalProgress[] {
    const inhabitants = this.getInhabitants(HUMAN_PLAYER_ID);
    const islandsOwned = this.countOwnerIslands(HUMAN_PLAYER_ID);
    const completedQuests = this.quests.getCompletedCount();
    const isMultiIsland = this.mapData.islands.length >= 2;

    let hasAristocratOrMetropolis = false;
    for (const b of this.buildings.values()) {
      if (b.ownerId !== HUMAN_PLAYER_ID) continue;
      if (
        (b.buildingId === BUILDINGS.RESIDENTIAL && b.level >= TIER.ARISTOCRATS) ||
        (b.buildingId === BUILDINGS.WAREHOUSE && b.level >= 3) ||
        (b.buildingId === BUILDINGS.MONUMENT && b.level >= 3)
      ) {
        hasAristocratOrMetropolis = true;
        break;
      }
    }
    const hasCompletedMonument = [...this.buildings.values()].some(
      (b) => b.ownerId === HUMAN_PLAYER_ID && b.buildingId === BUILDINGS.MONUMENT && b.level >= 3,
    );
    const metroPopRatio = Math.min(1, inhabitants / 80);
    const metroTierRatio = hasAristocratOrMetropolis ? 1 : Math.min(0.85, this.unlockedTier / TIER.ARISTOCRATS);
    const metroAchieved = hasCompletedMonument || (hasAristocratOrMetropolis && inhabitants >= 80);
    const metroProgress = metroAchieved ? 1 : Math.min(0.99, metroPopRatio * 0.5 + metroTierRatio * 0.5);

    const goldTarget = isMultiIsland ? 15000 : 20000;
    const goldRatio = Math.min(1, this.wallet.gold / goldTarget);
    const questRatio = Math.min(1, completedQuests / 3);
    const secondFactor = isMultiIsland ? Math.min(1, islandsOwned / 2) : Math.min(1, inhabitants / 60);
    const tradeAchieved =
      this.wallet.gold >= goldTarget &&
      completedQuests >= 3 &&
      (isMultiIsland ? islandsOwned >= 2 : inhabitants >= 60);
    const tradeProgress = tradeAchieved ? 1 : Math.min(0.99, (goldRatio + questRatio + secondFactor) / 3);

    const goals: VictoryGoalProgress[] = [
      {
        id: 'metropolis',
        icon: '👑',
        label: 'Metropolen-Sieg',
        detail: hasCompletedMonument
          ? '⛪ Große Kathedrale vollendet ✓'
          : `${inhabitants}/80 Einw. · ${hasAristocratOrMetropolis ? 'Aristokraten/Metropole ✓' : `Stufe: ${getTierNameDe(this.unlockedTier)} → Aristokraten / Kathedrale`}`,
        progress: metroProgress,
        achieved: metroAchieved,
      },
      {
        id: 'trade_empire',
        icon: '💰',
        label: 'Handelsimperium',
        detail: isMultiIsland
          ? `${Math.floor(this.wallet.gold)}/${goldTarget} G · ${islandsOwned}/2 Inseln · ${completedQuests}/3 Auftr.`
          : `${Math.floor(this.wallet.gold)}/${goldTarget} G · ${inhabitants}/60 Einw. · ${completedQuests}/3 Auftr.`,
        progress: tradeProgress,
        achieved: tradeAchieved,
      },
    ];

    if (this.aiOpponents.length > 0) {
      let aiIslands = 0;
      for (const ownerId of this.settlementOwners.values()) {
        if (isAiFaction(ownerId)) aiIslands++;
      }
      const domAchieved = this.hadAiWarehouse && islandsOwned > 0 && aiIslands === 0;
      const domProgress = domAchieved
        ? 1
        : this.hadAiWarehouse
          ? Math.max(0.1, 1 - aiIslands / Math.max(1, this.aiOpponents.length + 1))
          : 0;
      goals.push({
        id: 'domination',
        icon: '⚔',
        label: 'Vorherrschaft',
        detail: domAchieved
          ? 'Alle Rivalen bezwungen ✓'
          : this.hadAiWarehouse
            ? `Noch ${aiIslands} feindl. Insel${aiIslands === 1 ? '' : 'n'} übrig`
            : 'KI baut noch ihre erste Siedlung…',
        progress: domProgress,
        achieved: domAchieved,
      });
    }

    return goals;
  }

  private triggerVictoryOutcome(
    kind: VictoryKind,
    isVictory: boolean,
    title: string,
    subtitle: string,
    tick: number,
  ): boolean {
    if (this.victoryState !== null) return false;
    this.victoryState = {
      kind,
      isVictory,
      title,
      subtitle,
      achievedTick: tick,
      acknowledged: false,
      stats: this.buildVictoryStats(tick),
    };
    this.diplomacy.pushEvent(tick, `${isVictory ? '🏆' : '💀'} ${title} — ${subtitle}`, {
      kind: isVictory ? 'success' : 'danger',
    });
    this.pendingSoundCues.push({
      key: isVictory ? 'events_scenario_win' : 'events_scenario_lose',
      x: 0,
      y: 0,
    });
    return true;
  }

  private evaluateVictoryState(tick: number): boolean {
    let playerWarehouses = 0;
    let aiWarehouses = 0;
    for (const w of this.warehouses.values()) {
      if (w.ownerId === HUMAN_PLAYER_ID) playerWarehouses++;
      else if (isAiFaction(w.ownerId)) aiWarehouses++;
    }
    if (playerWarehouses > 0) this.hadPlayerWarehouse = true;
    if (aiWarehouses > 0) this.hadAiWarehouse = true;

    if (this.victoryState !== null) return false;

    const scView = this.scenario.getView();
    if (scView.status === 'won') {
      return this.triggerVictoryOutcome(
        'scenario_win',
        true,
        `Szenario gewonnen: ${scView.scenarioName}!`,
        'Alle Aufgaben des Szenarios wurden erfolgreich erfüllt.',
        tick,
      );
    }
    if (scView.status === 'lost') {
      return this.triggerVictoryOutcome(
        'scenario_loss',
        false,
        `Szenario gescheitert: ${scView.scenarioName}`,
        'Die Bedingungen für das Szenario konnten nicht gehalten werden.',
        tick,
      );
    }
    if (scView.status !== 'freeplay') return false;

    // Freeplay defeat check: player once settled, now has neither Kontor nor ship left
    let playerShips = 0;
    for (const s of this.ships.values()) {
      if (s.ownerId === HUMAN_PLAYER_ID) playerShips++;
    }
    if (this.hadPlayerWarehouse && playerWarehouses === 0 && playerShips === 0) {
      return this.triggerVictoryOutcome(
        'defeat',
        false,
        'Niederlage — Dein Reich ist gefallen',
        'Alle Kontore und Schiffe deiner Flotte gingen verloren.',
        tick,
      );
    }

    // Freeplay victory paths
    const goals = this.getVictoryGoals();
    const metro = goals.find((g) => g.id === 'metropolis');
    if (metro?.achieved) {
      return this.triggerVictoryOutcome(
        'metropolis',
        true,
        'Metropolen-Sieg errungen!',
        'Deine blühende Siedlung hat den Glanz der Aristokraten erreicht und strahlt über das gesamte Archipel.',
        tick,
      );
    }
    const dom = goals.find((g) => g.id === 'domination');
    if (dom?.achieved) {
      return this.triggerVictoryOutcome(
        'domination',
        true,
        'Vorherrschaft über das Archipel!',
        'Alle konkurrierenden Fraktionen wurden militärisch bezwungen — die See gehört allein dir.',
        tick,
      );
    }
    const trade = goals.find((g) => g.id === 'trade_empire');
    if (trade?.achieved) {
      return this.triggerVictoryOutcome(
        'trade_empire',
        true,
        'Handelsimperium vollendet!',
        'Durch geschickten Handel, erfüllte Aufträge und pralle Schatzkammern beherrschst du die Handelsrouten.',
        tick,
      );
    }
    return false;
  }

  inspectBuilding(instanceId: number | null): BuildingInspectorInfo | null {
    if (instanceId === null || instanceId <= 0) return null;
    const inst = this.buildings.get(instanceId);
    if (!inst) return null;
    const isForeign = inst.ownerId !== HUMAN_PLAYER_ID;
    const ownerFaction = isForeign
      ? WORLD_FACTIONS.find((f) => f.id === inst.ownerId)
      : undefined;
    const diplomaticStance =
      isForeign && inst.ownerId > 0
        ? this.diplomacy.getStance(HUMAN_PLAYER_ID, inst.ownerId)
        : undefined;
    const eb = this.econBuildings.get(instanceId);
    const cov =
      !isForeign && eb && inst.buildingId === BUILDINGS.RESIDENTIAL
        ? { ...this.getHouseCoverage(eb) }
        : undefined;
    const islandId = !isForeign ? this.getBuildingIsland(inst) : -1;
    const inv = !isForeign && islandId >= 0 ? this.settlements.get(islandId) : undefined;
    const stock = inv?.toSnapshot();
    const storageLimit = inv ? inv.getCapacity() : undefined;
    const profile = DIFFICULTY_PROFILES[this.difficulty];
    const fertSet = !isForeign && islandId >= 0 ? this.islandFertilities.get(islandId) : undefined;
    const base = buildInspectorInfo(
      instanceId,
      this.buildings,
      this.econBuildings,
      this.gameData,
      this.grid,
      cov,
      stock,
      {
        taxRate: this.taxRate,
        upgradesLocked: this.upgradesLocked,
        upkeepMultiplier: profile.upkeepMultiplier,
        collectors: this.collectors,
        unlockedTier: this.unlockedTier,
        enforceTierUnlocks: this.enforceTierUnlocks,
        ...(storageLimit !== undefined && Number.isFinite(storageLimit) ? { storageLimit } : {}),
        ...(fertSet ? { islandFertilities: [...fertSet] } : {}),
        ...(ownerFaction ? { ownerName: ownerFaction.name } : {}),
        ...(diplomaticStance ? { diplomaticStance } : {}),
      },
    );
    if (!base) return null;
    const wh = inst.buildingId === BUILDINGS.WAREHOUSE ? this.warehouses.get(inst.id) : undefined;
    if (wh) {
      return { ...base, warehouseName: wh.name, islandId: wh.islandId };
    }
    return islandId >= 0 ? { ...base, islandId } : base;
  }

  drainSoundCues(): SoundEventCue[] {
    if (this.pendingSoundCues.length === 0) return [];
    return this.pendingSoundCues.splice(0, this.pendingSoundCues.length);
  }

  private countPlayerSoldiers(): number {
    let total = 0;
    for (const u of this.groundUnits.values()) {
      if (u.ownerId === HUMAN_PLAYER_ID) total++;
    }
    for (const s of this.ships.values()) {
      if (s.ownerId === HUMAN_PLAYER_ID) total += s.embarkedSoldiers.length;
    }
    return total;
  }

  private computeIslandStorageLimit(islandId: number): number {
    if (!this.enforceStorageLimits) return Infinity;
    let cap = 0;
    for (const b of this.buildings.values()) {
      if (b.underConstruction) continue;
      if (this.getBuildingIsland(b) !== islandId) continue;
      if (b.buildingId === BUILDINGS.WAREHOUSE) {
        cap += 40 + getHubCumulativeExtraStorage(b.buildingId, b.level);
      } else if (b.buildingId === BUILDINGS.STORAGE) {
        cap += 30 + getHubCumulativeExtraStorage(b.buildingId, b.level);
      } else if (b.buildingId === BUILDINGS.MAIN_SQUARE) {
        cap += 20 + getHubCumulativeExtraStorage(b.buildingId, b.level);
      }
    }
    return Math.max(40, cap);
  }

  private syncSettlementStorageCapacities(): void {
    for (const [islandId, inv] of this.settlements) {
      inv.setCapacity(this.computeIslandStorageLimit(islandId));
    }
  }

  private refreshEconomyStats(): void {
    const profile = DIFFICULTY_PROFILES[this.difficulty];
    const activeInv = this.settlements.get(this.activeIslandId);
    const storageLimit = activeInv ? activeInv.getCapacity() : undefined;
    const base = computeEconomyStats(
      this.buildings,
      this.econBuildings,
      this.gameData,
      this.grid,
      HUMAN_PLAYER_ID,
      this.resources,
      this.unlockedTier,
      {
        difficulty: this.difficulty,
        taxRate: this.taxRate,
        upgradesLocked: this.upgradesLocked,
        upkeepMultiplier: profile.upkeepMultiplier,
        consumptionMultiplier: profile.consumptionMultiplier,
        ...(storageLimit !== undefined && Number.isFinite(storageLimit) ? { storageLimit } : {}),
        soldierCount: this.countPlayerSoldiers(),
        armyStance: this.armyStance,
        collectors: this.collectors,
      },
    );
    this.cachedEconomyStats = {
      ...base,
      history: this.statsHistory.map((p) => ({ ...p })),
      piratesSunk: this.piratesSunk,
    };
  }

  private recordStatsHistoryPoint(tick: number): void {
    let militaryPower = 0;
    for (const s of this.ships.values()) {
      if (s.ownerId !== HUMAN_PLAYER_ID) continue;
      if (s.unitTypeId === UNITS.SHIP_OF_THE_LINE) militaryPower += 5;
      else if (s.unitTypeId === UNITS.FRIGATE) militaryPower += 3;
      else militaryPower += 1;
    }
    for (const u of this.groundUnits.values()) {
      if (u.ownerId !== HUMAN_PLAYER_ID) continue;
      if (u.unitTypeId === UNITS.SIEGE_CANNON) militaryPower += 4;
      else if (u.unitTypeId === UNITS.MUSKETEER) militaryPower += 3;
      else militaryPower += 2;
    }
    for (const b of this.buildings.values()) {
      if (b.ownerId !== HUMAN_PLAYER_ID || b.underConstruction) continue;
      if (b.buildingId === BUILDINGS.WOODEN_TOWER) militaryPower += 2;
      else if (b.buildingId === BUILDINGS.BARRIER) militaryPower += 1;
    }
    this.statsHistory.push({
      tick,
      gold: Math.round(this.wallet.gold),
      inhabitants: this.getInhabitants(HUMAN_PLAYER_ID),
      netBalance: Math.round(this.cachedEconomyStats.netBalancePerMin),
      militaryPower,
    });
    if (this.statsHistory.length > 60) {
      this.statsHistory.splice(0, this.statsHistory.length - 60);
    }
  }

  private stepConstructionSites(tick: number): boolean {
    let changed = false;
    for (const eb of this.econBuildings.values()) {
      if (!eb.underConstruction) continue;
      eb.buildTicksLeft = Math.max(0, eb.buildTicksLeft - 1);
      const progress =
        eb.buildTotalTicks > 0
          ? Math.max(0, Math.min(1, 1 - eb.buildTicksLeft / eb.buildTotalTicks))
          : 1;
      eb.instance.constructionProgress = progress;

      if (eb.buildTicksLeft <= 0) {
        eb.underConstruction = false;
        eb.buildTotalTicks = 0;
        eb.instance.underConstruction = false;
        eb.instance.constructionProgress = 1;
        this.collectors.onBuildingAdded(eb.instance, eb.def);
        if (
          eb.instance.buildingId === BUILDINGS.WAREHOUSE ||
          eb.instance.buildingId === BUILDINGS.STORAGE ||
          eb.instance.buildingId === BUILDINGS.MAIN_SQUARE
        ) {
          this.syncSettlementStorageCapacities();
        }
        this.tickUpdatedBuffer.push({ ...eb.instance });
        if (eb.instance.ownerId === HUMAN_PLAYER_ID) {
          const label = getGermanBuildingName(eb.instance.buildingId, this.gameData, eb.instance.level);
          this.pendingSoundCues.push({ key: 'build', x: eb.instance.x, y: eb.instance.y });
          if (
            eb.instance.buildingId === BUILDINGS.WAREHOUSE ||
            eb.instance.buildingId === BUILDINGS.BARRACKS ||
            eb.instance.buildingId === BUILDINGS.BOAT_BUILDER ||
            eb.instance.buildingId === BUILDINGS.WOODEN_TOWER
          ) {
            this.diplomacy.pushEvent(tick, `🏗 ${label} fertiggestellt!`, {
              kind: 'success',
              x: eb.instance.x,
              y: eb.instance.y,
            });
          }
        }
        changed = true;
      } else if (tick % 4 === 0) {
        this.tickUpdatedBuffer.push({ ...eb.instance });
        changed = true;
      }
    }
    return changed;
  }

  /** Deducts real monthly (every 30s) building upkeep & soldier wages from player gold. */
  private stepUpkeep(tick: number): boolean {
    this.upkeepTickCounter++;
    if (this.upkeepTickCounter < UPKEEP_INTERVAL_TICKS) return false;
    this.upkeepTickCounter = 0;

    const profile = DIFFICULTY_PROFILES[this.difficulty];
    let halfMinCost = this.countPlayerSoldiers() * SOLDIER_UPKEEP_PER_HALF_MIN;

    for (const eb of this.econBuildings.values()) {
      const inst = eb.instance;
      if (inst.ownerId !== HUMAN_PLAYER_ID) continue;
      if (eb.underConstruction || inst.buildingId === BUILDINGS.RESIDENTIAL) continue;
      const def = eb.def;
      if (def.cost <= 0 && def.costInactive <= 0) continue;
      const active =
        !eb.paused &&
        (eb.producing ||
          inst.buildingId === BUILDINGS.WAREHOUSE ||
          inst.buildingId === BUILDINGS.STORAGE ||
          inst.buildingId === BUILDINGS.MAIN_SQUARE ||
          inst.buildingId === BUILDINGS.FIRE_STATION ||
          inst.buildingId === BUILDINGS.DOCTOR ||
          inst.buildingId === BUILDINGS.BARRACKS ||
          inst.buildingId === BUILDINGS.WOODEN_TOWER ||
          inst.buildingId === BUILDINGS.BOAT_BUILDER ||
          inst.buildingId === BUILDINGS.PAVILION ||
          inst.buildingId === BUILDINGS.VILLAGE_SCHOOL ||
          inst.buildingId === BUILDINGS.TAVERN ||
          inst.buildingId === BUILDINGS.PUBLIC_BATH);
      halfMinCost += active ? def.cost : def.costInactive;
    }

    const totalDeduct = Math.round(halfMinCost * profile.upkeepMultiplier);
    if (totalDeduct <= 0) return false;

    const prevGold = this.wallet.gold;
    this.wallet.gold = Math.max(0, this.wallet.gold - totalDeduct);
    for (const [islandId, inv] of this.settlements) {
      if ((this.settlementOwners.get(islandId) ?? HUMAN_PLAYER_ID) === HUMAN_PLAYER_ID) {
        inv.resources[RES.GOLD] = this.wallet.gold;
      }
    }

    if (this.wallet.gold === 0 && prevGold < totalDeduct && tick - this.lastBankruptWarnTick >= UPKEEP_INTERVAL_TICKS * 2) {
      this.lastBankruptWarnTick = tick;
      this.diplomacy.pushEvent(
        tick,
        `💸 Kasse leer! Unterhalt (${totalDeduct * 2} G/Min) übersteigt Steuern — erhöhe Steuern oder pausiere Betriebe.`,
        { kind: 'warn' },
      );
    }
    return prevGold !== this.wallet.gold;
  }

  private evaluateScenarioStep(tick: number): boolean {
    this.refreshEconomyStats();
    const res = this.scenario.evaluate({
      tick,
      grid: this.grid,
      pathfinder: this.pathfinder,
      buildings: this.buildings,
      econBuildings: this.econBuildings,
      settlements: this.settlements,
      settlementOwners: this.settlementOwners,
      stats: this.cachedEconomyStats,
      piratesSunk: this.piratesSunk,
      gold: this.wallet.gold,
    });
    if (res === 'win') this.pendingSoundCues.push({ key: 'events_scenario_win', x: 0, y: 0 });
    else if (res === 'lose') this.pendingSoundCues.push({ key: 'events_scenario_lose', x: 0, y: 0 });
    else if (res === 'progress') this.pendingSoundCues.push({ key: 'success', x: 0, y: 0 });
    return res !== 'none';
  }

  static fromSnapshot(snapshot: SaveGameSnapshot, mapData: MapData, gameData: GameData): SimWorld {
    const world = new SimWorld(snapshot.seed, mapData, gameData, true, null, snapshot.enforceTierUnlocks ?? false, {
      difficulty: snapshot.difficulty ?? 'relaxed',
      enableConstructionSites: snapshot.enableConstructionSites ?? false,
      enforceStorageLimits: snapshot.enforceStorageLimits ?? false,
      enforceFertilities: snapshot.enforceFertilities ?? false,
      enableFiniteDeposits: snapshot.enableFiniteDeposits ?? false,
      enableTreeRegrowth: snapshot.enableTreeRegrowth ?? false,
      ...(snapshot.matchSettings ? { matchSettings: snapshot.matchSettings } : {}),
    });
    world.unlockedTier = snapshot.unlockedTier ?? TIER.SAILORS;
    world.taxRate = snapshot.taxRate ?? 1.0;
    world.upgradesLocked = snapshot.upgradesLocked ?? false;
    world.armyStance = snapshot.armyStance ?? 'defend';
    world.upkeepTickCounter = snapshot.upkeepTickCounter ?? 0;
    world.wallet.gold = snapshot.walletGold;
    world.aiWallet.gold = snapshot.aiState?.gold ?? snapshot.walletGold;
    world.activeIslandId = snapshot.activeIslandId;
    world.nextInstanceId = snapshot.nextInstanceId;
    world.nextShipId = snapshot.nextShipId;

    if (snapshot.settlementOwners) {
      for (const entry of snapshot.settlementOwners) {
        world.settlementOwners.set(entry.islandId, entry.ownerId);
      }
    }
    for (const iid of snapshot.settledIslands) {
      world.settledIslands.add(iid);
      if (!world.settlementOwners.has(iid)) world.settlementOwners.set(iid, HUMAN_PLAYER_ID);
    }
    for (const s of snapshot.settlements) {
      const ownerId = world.settlementOwners.get(s.islandId) ?? HUMAN_PLAYER_ID;
      const wallet = world.getWallet(ownerId) ?? world.wallet;
      const inv = new SettlementInventory(wallet, s.resources);
      world.settlements.set(s.islandId, inv);
    }
    for (const w of snapshot.warehouses) {
      world.warehouses.set(w.id, {
        ...w,
        ownerId: w.ownerId ?? world.settlementOwners.get(w.islandId) ?? HUMAN_PLAYER_ID,
        ...(w.tradeOffers
          ? { tradeOffers: Object.fromEntries(Object.entries(w.tradeOffers).map(([k, v]) => [k, { ...v }])) }
          : {}),
      });
    }
    for (const [tx, ty] of snapshot.claimedTiles) {
      const idx = world.grid.indexOf(tx, ty);
      if (idx >= 0) {
        const iid = world.grid.getIslandId(tx, ty);
        world.grid.settlementOwner[idx] = world.settlementOwners.get(iid) ?? HUMAN_PLAYER_ID;
      }
    }
    for (const b of snapshot.buildings) {
      const copy: BuildingInstanceData = { ...b };
      const maxHp = copy.maxHp ?? defaultMaxHpForBuilding(copy.buildingId);
      if (maxHp > 0) {
        copy.maxHp = maxHp;
        copy.hp = copy.hp ?? maxHp;
      }
      world.buildings.set(copy.id, copy);
      const roadTier =
        copy.buildingId === BUILDINGS.GRAVEL_PATH
          ? 2
          : copy.buildingId === BUILDINGS.TRAIL
            ? 1
            : 0;
      world.grid.setBuildingFootprint(
        copy.x,
        copy.y,
        copy.sizeX,
        copy.sizeY,
        copy.id,
        roadTier,
      );
    }

    restoreSavedEconBuildings(snapshot, world.buildings, world.econBuildings, gameData);
    world.collectors.restoreSavedStates(snapshot.collectors, snapshot.nextCollectorId);
    restoreSavedShips(snapshot, world.ships);
    world.groundUnits.clear();
    world.nextGroundUnitId = snapshot.nextGroundUnitId ?? 200_000;
    if (snapshot.groundUnits) {
      for (const gs of snapshot.groundUnits) {
        world.groundUnits.set(gs.id, GroundUnitEntity.fromSavedState(gs));
      }
    }
    world.disasters.checkCounter = snapshot.disasterCheckCounter;
    world.disasters.plagueCheckCounter = snapshot.plagueCheckCounter ?? 0;
    world.diplomacy.restoreState(snapshot.diplomacy);
    if (snapshot.aiStates && snapshot.aiStates.length > 0) {
      for (const savedAi of snapshot.aiStates) {
        const fid = savedAi.factionId ?? FACTIONS.AI_OPPONENT;
        const entry = world.aiOpponents.find((e) => e.ai.factionId === fid);
        if (entry) {
          entry.wallet.gold = savedAi.gold;
          entry.ai.restoreState(savedAi);
        }
      }
    } else {
      world.aiOpponent.restoreState(snapshot.aiState);
    }
    world.combat.restore(
      snapshot.projectiles,
      snapshot.flotsam,
      snapshot.towerCooldowns,
      snapshot.nextProjectileId ?? 1,
      snapshot.nextFlotsamId ?? 1,
    );
    world.scenario.restoreState(snapshot.scenarioState);
    world.quests.restoreState(snapshot.questState);
    if (snapshot.victoryState) {
      world.victoryState = snapshot.victoryState.victory
        ? { ...snapshot.victoryState.victory, stats: { ...snapshot.victoryState.victory.stats } }
        : null;
      world.piratesSunk = snapshot.victoryState.piratesSunk ?? 0;
      world.islandsConquered = snapshot.victoryState.islandsConquered ?? 0;
      world.hadPlayerWarehouse = snapshot.victoryState.hadPlayerWarehouse ?? false;
      world.hadAiWarehouse = snapshot.victoryState.hadAiWarehouse ?? false;
    }
    world.loop.setTick(snapshot.tick);
    world.loop.setPaused(snapshot.paused);
    world.loop.prng.setState(snapshot.prngState);
    world.syncSettlementStorageCapacities();
    world.syncUnlockedTier();
    world.syncActiveResources();
    if (snapshot.fogOfWar) {
      if (snapshot.fogOfWar.enabled && world.fog.enabled) {
        world.fog.applyRevealedIndices(snapshot.fogOfWar.exploredCells);
      } else if (!snapshot.fogOfWar.enabled && world.fog.enabled) {
        world.fog.cells.fill(1);
      }
    } else if (world.fog.enabled) {
      world.revealAllPlayerVision();
    }
    if (snapshot.statsHistory && snapshot.statsHistory.length > 0) {
      world.statsHistory.splice(0, world.statsHistory.length, ...snapshot.statsHistory.map((p) => ({ ...p })));
    }
    if (snapshot.islandNames) {
      for (const [k, v] of Object.entries(snapshot.islandNames)) {
        const iid = Number.parseInt(k, 10);
        if (Number.isFinite(iid) && typeof v === 'string' && v.trim().length > 0) {
          world.islandNames.set(iid, v.trim());
        }
      }
    }
    world.pendingFogReveals.length = 0;
    world.refreshEconomyStats();
    return world;
  }

  private isShipNearDockyard(ship: ShipEntity, maxDist = 8): boolean {
    for (const b of this.buildings.values()) {
      if (b.ownerId !== ship.ownerId) continue;
      if (b.buildingId !== BUILDINGS.BOAT_BUILDER && b.buildingId !== BUILDINGS.WAREHOUSE) continue;
      const bx = b.x + b.sizeX * 0.5 - 0.5;
      const by = b.y + b.sizeY * 0.5 - 0.5;
      if (Math.hypot(ship.x - bx, ship.y - by) <= maxDist) {
        return true;
      }
    }
    return false;
  }

  private stepRepairs(tick: number): boolean {
    let changed = false;

    for (const eb of this.econBuildings.values()) {
      if (!eb.repairing) continue;
      const b = eb.instance;
      const maxHp = b.maxHp ?? 0;
      if (maxHp <= 0 || eb.onFire) {
        eb.repairing = false;
        eb.repairTicksLeft = 0;
        eb.repairTotalTicks = 0;
        changed = true;
        continue;
      }

      eb.repairTicksLeft = Math.max(0, eb.repairTicksLeft - 1);
      const total = Math.max(1, eb.repairTotalTicks);
      const progress = 1 - eb.repairTicksLeft / total;
      const startHp = Math.min(maxHp, Math.max(0, eb.repairStartHp));
      const nextHp =
        eb.repairTicksLeft <= 0
          ? maxHp
          : Math.min(maxHp, Math.max(b.hp ?? startHp, Math.round(startHp + (maxHp - startHp) * progress)));

      const finished = eb.repairTicksLeft <= 0 || nextHp >= maxHp;
      if (finished) {
        b.hp = maxHp;
        eb.repairing = false;
        eb.repairTicksLeft = 0;
        eb.repairTotalTicks = 0;
        this.tickUpdatedBuffer.push({ ...b });
        const label = getGermanBuildingName(b.buildingId, this.gameData, b.level);
        this.diplomacy.pushEvent(tick, `✅ ${label} vollständig repariert`);
        if (b.ownerId === HUMAN_PLAYER_ID) {
          this.pendingSoundCues.push({ key: 'build', x: b.x, y: b.y });
        }
        changed = true;
      } else if (nextHp !== b.hp || tick % 8 === 0) {
        b.hp = nextHp;
        if (tick % 8 === 0) {
          this.tickUpdatedBuffer.push({ ...b });
          changed = true;
        }
      }
    }

    for (const ship of this.ships.values()) {
      if (!ship.repairing) continue;
      if (ship.hp >= ship.maxHp) {
        ship.repairing = false;
        ship.repairTicksLeft = 0;
        ship.repairTotalTicks = 0;
        changed = true;
        continue;
      }
      if (ship.state === 'SAILING' || !this.isShipNearDockyard(ship, 9)) {
        continue;
      }

      ship.repairTicksLeft = Math.max(0, ship.repairTicksLeft - 1);
      const total = Math.max(1, ship.repairTotalTicks);
      const progress = 1 - ship.repairTicksLeft / total;
      const startHp = Math.min(ship.maxHp, Math.max(0, ship.repairStartHp));
      const nextHp =
        ship.repairTicksLeft <= 0
          ? ship.maxHp
          : Math.min(ship.maxHp, Math.max(ship.hp, Math.round(startHp + (ship.maxHp - startHp) * progress)));

      const finished = ship.repairTicksLeft <= 0 || nextHp >= ship.maxHp;
      if (finished) {
        ship.hp = ship.maxHp;
        ship.repairing = false;
        ship.repairTicksLeft = 0;
        ship.repairTotalTicks = 0;
        this.diplomacy.pushEvent(tick, `✅ ${ship.name} in der Werft vollständig repariert`);
        if (ship.ownerId === HUMAN_PLAYER_ID) {
          this.pendingSoundCues.push({ key: 'build', x: ship.x, y: ship.y });
        }
        changed = true;
      } else if (nextHp !== ship.hp || tick % 8 === 0) {
        ship.hp = nextHp;
        if (tick % 8 === 0) changed = true;
      }
    }

    return changed;
  }

  stepTick(): {
    tick: number;
    stateChanged: boolean;
    addedBuildings: BuildingInstanceData[];
    updatedBuildings: BuildingInstanceData[];
    removedBuildingIds: number[];
    claimedTiles: Array<[number, number]>;
    unitSnapshot: Float32Array;
  } {
    const tick = this.loop.step();
    if (this.loop.isPaused()) {
      return {
        tick,
        stateChanged: false,
        addedBuildings: [],
        updatedBuildings: [],
        removedBuildingIds: [],
        claimedTiles: [],
        unitSnapshot: this.buildCombinedUnitSnapshot(),
      };
    }

    this.tickAddedBuffer.length = 0;
    this.tickUpdatedBuffer.length = 0;
    this.tickRuinedBuffer.length = 0;
    this.tickRemovedBuffer.length = 0;
    this.tickClaimedBuffer.length = 0;
    let econChanged = false;

    const prevFireIds = new Set<number>();
    const prevPlagueIds = new Set<number>();
    for (const eb of this.econBuildings.values()) {
      if (eb.onFire) prevFireIds.add(eb.instance.id);
      if (eb.diseaseTicksRemaining > 0) prevPlagueIds.add(eb.instance.id);
    }

    const constructionChanged = this.stepConstructionSites(tick);
    if (constructionChanged) econChanged = true;

    const profile = DIFFICULTY_PROFILES[this.difficulty];
    for (const [islandId, inv] of this.settlements) {
      const islandOwner = this.settlementOwners.get(islandId) ?? HUMAN_PLAYER_ID;
      const islandBuildings = new Map<number, EconomyBuilding>();
      for (const [id, eb] of this.econBuildings) {
        if (eb.instance.buildingId === BUILDINGS.TREE || this.getBuildingIsland(eb.instance) === islandId) {
          islandBuildings.set(id, eb);
        }
      }
      if (
        stepEconomyBuildings(
          tick,
          islandBuildings,
          inv,
          this.gameData,
          this.loop.prng,
          (house) => this.getHouseCoverage(house),
          this.tickUpdatedBuffer,
          {
            ...(islandOwner === HUMAN_PLAYER_ID
              ? {
                  taxRate: this.taxRate,
                  upgradesLocked: this.upgradesLocked,
                  consumptionMultiplier: profile.consumptionMultiplier,
                }
              : {}),
            onDepositDepleted: (eb) => {
              if (eb.instance.ownerId === HUMAN_PLAYER_ID) {
                const label = getGermanBuildingName(eb.instance.buildingId, this.gameData, eb.instance.level);
                this.diplomacy.pushEvent(
                  tick,
                  `⛏ ${label}: Vorkommen vollständig erschöpft!`,
                  { kind: 'warn', x: eb.instance.x, y: eb.instance.y },
                );
              }
            },
          },
        )
      ) {
        econChanged = true;
      }
      if (
        this.collectors.step(
          this.grid,
          this.pathfinder,
          islandBuildings,
          inv,
          this.enableTreeRegrowth,
          this.tickUpdatedBuffer,
          {
            onFellTree: (treeId) => {
              this.fellTreeInternal(treeId);
            },
            onPlantTree: (tx, ty) => this.plantSaplingAt(tx, ty),
          },
        )
      ) {
        econChanged = true;
      }
    }

    if (this.stepUpkeep(tick)) {
      econChanged = true;
    }

    // Detect fires extinguished or plagues cured by Fire Station / Doctor collectors
    for (const fid of prevFireIds) {
      const eb = this.econBuildings.get(fid);
      if (eb && !eb.onFire && eb.instance.buildingId !== BUILDINGS.SETTLER_RUIN) {
        const label = getGermanBuildingName(eb.instance.buildingId, this.gameData, eb.instance.level);
        this.diplomacy.pushEvent(tick, `🚒 Brand in ${label} erfolgreich gelöscht!`, {
          kind: 'success',
          x: eb.instance.x,
          y: eb.instance.y,
        });
      }
    }
    for (const pid of prevPlagueIds) {
      const eb = this.econBuildings.get(pid);
      if (eb && eb.diseaseTicksRemaining <= 0 && eb.instance.buildingId !== BUILDINGS.SETTLER_RUIN) {
        this.diplomacy.pushEvent(tick, '⚕ Pestausbruch durch Arzt geheilt!', {
          kind: 'success',
          x: eb.instance.x,
          y: eb.instance.y,
        });
      }
    }

    const tierUnlocked = econChanged || tick % TICK_RATE === 0 ? this.syncUnlockedTier() : false;

    const preStepFireIds = new Set<number>();
    const preStepPlagueIds = new Set<number>();
    for (const eb of this.econBuildings.values()) {
      if (eb.onFire) preStepFireIds.add(eb.instance.id);
      if (eb.diseaseTicksRemaining > 0) preStepPlagueIds.add(eb.instance.id);
    }

    if (
      this.matchSettings.enableDisasters &&
      this.disasters.step(
        this.econBuildings,
        this.loop.prng,
        this.gameData,
        this.tickUpdatedBuffer,
        this.tickRuinedBuffer,
      )
    ) {
      econChanged = true;
    }

    for (const eb of this.econBuildings.values()) {
      const id = eb.instance.id;
      if (eb.onFire && !preStepFireIds.has(id)) {
        const label = getGermanBuildingName(eb.instance.buildingId, this.gameData, eb.instance.level);
        this.diplomacy.pushEvent(tick, `🔥 Brand ausgebrochen in ${label}! Feuerwehr benötigt.`, {
          kind: 'danger',
          x: eb.instance.x,
          y: eb.instance.y,
        });
        this.pendingSoundCues.push({ key: 'invalid', x: eb.instance.x, y: eb.instance.y });
      }
      if (eb.diseaseTicksRemaining > 0 && !preStepPlagueIds.has(id)) {
        this.diplomacy.pushEvent(tick, '☣ Pestausbruch in der Siedlung! Arzt & Heilkräuter benötigt.', {
          kind: 'danger',
          x: eb.instance.x,
          y: eb.instance.y,
        });
        this.pendingSoundCues.push({ key: 'invalid', x: eb.instance.x, y: eb.instance.y });
      }
      if (eb.instance.buildingId === BUILDINGS.SETTLER_RUIN) {
        if (preStepFireIds.has(id)) {
          this.diplomacy.pushEvent(tick, '🏚 Wohnhaus abgebrannt und zur Ruine verfallen! (Feuerwehr fehlte)', {
            kind: 'danger',
            x: eb.instance.x,
            y: eb.instance.y,
          });
        } else if (preStepPlagueIds.has(id)) {
          this.diplomacy.pushEvent(tick, '🏚 Wohnhaus an der Pest zur Ruine verfallen! (Arzt/Heilkräuter fehlten)', {
            kind: 'danger',
            x: eb.instance.x,
            y: eb.instance.y,
          });
        }
      }
    }

    if (this.tickRuinedBuffer.length > 0) {
      const dummyDiff: MutationDiff = {
        addedBuildings: [],
        updatedBuildings: [],
        removedBuildingIds: this.tickRemovedBuffer,
        claimedTiles: [],
      };
      for (let i = 0; i < this.tickRuinedBuffer.length; i++) {
        const rid = this.tickRuinedBuffer[i];
        if (rid !== undefined) {
          const doomed = this.buildings.get(rid);
          if (doomed) {
            const label = getGermanBuildingName(doomed.buildingId, this.gameData, doomed.level);
            this.diplomacy.pushEvent(tick, `🏚 ${label} vollständig abgebrannt!`, {
              kind: 'danger',
              x: doomed.x,
              y: doomed.y,
            });
          }
          this.removeBuildingInternal(rid, dummyDiff);
        }
      }
      this.syncSettlementStorageCapacities();
    }

    let aiChanged = this.diplomacy.expireProposals(tick);
    for (let i = 0; i < this.aiOpponents.length; i++) {
      const entry = this.aiOpponents[i];
      if (!entry) continue;
      const stepped = entry.ai.step({
        tick,
        mapData: this.mapData,
        gameData: this.gameData,
        grid: this.grid,
        prng: this.loop.prng,
        waterPathfinder: this.waterPathfinder,
        pathfinder: this.pathfinder,
        buildings: this.buildings,
        ships: this.ships,
        settledIslands: this.settledIslands,
        settlementOwners: this.settlementOwners,
        settlements: this.settlements,
        diplomacy: this.diplomacy,
        gold: entry.wallet.gold,
        placeBuildingForOwner: (ownerId, bid, gx, gy, rot) => {
          const res = this.placeBuildingForOwner(ownerId, bid, gx, gy, rot);
          if (!res.ok) return false;
          for (const a of res.diff.addedBuildings) this.tickAddedBuffer.push(a);
          for (const u of res.diff.updatedBuildings) this.tickUpdatedBuffer.push(u);
          for (const r of res.diff.removedBuildingIds) this.tickRemovedBuffer.push(r);
          for (const c of res.diff.claimedTiles) this.tickClaimedBuffer.push(c);
          return true;
        },
        placeRoadLineForOwner: (ownerId, sx, sy, ex, ey, cw) => {
          const res = this.placeRoadLineForOwner(ownerId, sx, sy, ex, ey, cw);
          if (!res.ok) return false;
          for (const a of res.diff.addedBuildings) this.tickAddedBuffer.push(a);
          for (const u of res.diff.updatedBuildings) this.tickUpdatedBuffer.push(u);
          for (const r of res.diff.removedBuildingIds) this.tickRemovedBuffer.push(r);
          return true;
        },
        moveShip: (shipId, tx, ty) => this.moveShip(shipId, tx, ty),
        buildShipForOwner: (_ownerId, bbId, unitTypeId) => this.buildShip(bbId, unitTypeId).ok,
        attackShip: (attackerId, targetId) => this.attackShip(attackerId, targetId),
        attackBuilding: (attackerId, targetId) => this.attackBuilding(attackerId, targetId),
        groundUnits: this.groundUnits,
        recruitSoldierForOwner: (_ownerId, barracksId, unitTypeId) =>
          this.recruitSoldier(barracksId, unitTypeId).ok,
        embarkSoldiersForOwner: (ownerId, shipId) => this.embarkSoldiersForOwner(ownerId, shipId).ok,
        disembarkSoldiersForOwner: (ownerId, shipId) =>
          this.disembarkSoldiersForOwner(ownerId, shipId).ok,
        moveGroundUnit: (unitId, tx, ty) => this.moveGroundUnit(unitId, tx, ty),
        attackWithGroundUnit: (unitId, targetUnitId, targetBuildingId) =>
          this.attackWithGroundUnit(unitId, targetUnitId, targetBuildingId),
      });
      if (stepped) aiChanged = true;
    }

    if (tick % 4 === 0) {
      this.revealMovingPlayerUnitsVision();
    }
    if (tick % 8 === 0) {
      this.stepShipEscortsAndPatrols();
    }
    if (tick % 256 === 0) {
      this.restockFreeTraderTick();
    }
    const neutralChanged = stepNeutralActors({
      tick,
      grid: this.grid,
      gameData: this.gameData,
      waterPathfinder: this.waterPathfinder,
      ships: this.ships,
      warehouses: this.warehouses,
      buildings: this.buildings,
      settlements: this.settlements,
      diplomacy: this.diplomacy,
      prng: this.loop.prng,
      getWallet: (ownerId) => this.getWallet(ownerId),
    });

    const shipChanged = stepShips(this.ships, this.grid, this.waterPathfinder, {
      getWarehouseBuilding: (id) => this.buildings.get(id),
      getWarehouseInventory: (id) => {
        const info = this.warehouses.get(id);
        return info ? this.settlements.get(info.islandId) : undefined;
      },
      getWallet: (ownerId) => this.getWallet(ownerId),
      canTradeOwners: (ownerA, ownerB) => {
        if (ownerA === ownerB) return true;
        const st = this.diplomacy.getStance(ownerA, ownerB);
        return st === 'trade' || st === 'alliance';
      },
      areAllies: (ownerA, ownerB) => this.diplomacy.areAllies(ownerA, ownerB),
      gameData: this.gameData,
    });

    const repairChanged = this.stepRepairs(tick);

    const prevProjectileCount = this.combat.projectiles.length;
    const combatChanged = this.combat.step({
      tick,
      ships: this.ships,
      groundUnits: this.groundUnits,
      buildings: this.buildings,
      diplomacy: this.diplomacy,
      prng: this.loop.prng,
      armyStance: this.armyStance,
      getWallet: (ownerId) => this.getWallet(ownerId),
      onBuildingDamaged: (b) => {
        this.tickUpdatedBuffer.push({ ...b });
      },
      onBuildingDestroyed: (b) => {
        this.handleBuildingDestroyed(b);
      },
      onBuildingCaptured: (b, attackerOwnerId) => {
        this.captureWarehouse(b, attackerOwnerId);
      },
      onShipDestroyed: (ship, attackerOwnerId) => {
        if (ship.ownerId === FACTIONS.PIRATES && attackerOwnerId === HUMAN_PLAYER_ID) {
          this.piratesSunk++;
          // Peaceful & allied AI rivals pay a Pirate Bounty (+250 G & +8 reputation each)
          for (const aiEntry of this.aiOpponents) {
            const fid = aiEntry.ai.factionId;
            if (this.diplomacy.areEnemies(HUMAN_PLAYER_ID, fid)) continue;
            this.wallet.gold += 250;
            this.diplomacy.adjustReputation(HUMAN_PLAYER_ID, fid, 8);
            const fname = this.getFactionDisplayName(fid);
            this.diplomacy.pushEvent(
              tick,
              `🏴‍☠️ Kopfgeld! ${fname} dankt für die Versenkung von ${ship.name} (+250 G · +8 Ruf).`,
              { kind: 'success', x: ship.x, y: ship.y },
            );
          }
          this.syncActiveResources();
          this.refreshEconomyStats();
        }
      },
      onGroundAutoAdvance: (unit, targetX, targetY, targetUnitId, targetBuildingId) => {
        const unitIsland = this.grid.getIslandId(Math.round(unit.x), Math.round(unit.y));
        const targetIsland = this.grid.getIslandId(targetX, targetY);
        if (unitIsland >= 0 && targetIsland >= 0 && unitIsland !== targetIsland) return;
        if (targetUnitId || targetBuildingId) {
          this.attackWithGroundUnit(unit.id, targetUnitId, targetBuildingId);
        } else {
          this.moveGroundUnit(unit.id, targetX, targetY);
        }
      },
    });

    if (this.combat.projectiles.length > prevProjectileCount) {
      const latest = this.combat.projectiles[this.combat.projectiles.length - 1];
      if (latest) this.pendingSoundCues.push({ key: 'smith', x: latest.startX, y: latest.startY });
    }

    for (let i = 0; i < this.tickUpdatedBuffer.length; i++) {
      const u = this.tickUpdatedBuffer[i];
      if (u && u.ownerId === HUMAN_PLAYER_ID && u.buildingId === BUILDINGS.RESIDENTIAL && u.level >= TIER.PIONEERS) {
        if (econChanged) this.pendingSoundCues.push({ key: 'events_new_era', x: u.x, y: u.y });
        break;
      }
    }

    let scenarioChanged = false;
    let questOrVictoryChanged = false;
    if (tick % 16 === 0) {
      scenarioChanged = this.evaluateScenarioStep(tick);
      const qRes = this.quests.step(this.createQuestContext(tick));
      if (qRes.completedQuest) {
        this.pendingSoundCues.push({ key: 'events_new_settlement', x: 0, y: 0 });
      }
      const vChanged = this.evaluateVictoryState(tick);
      questOrVictoryChanged = qRes.changed || vChanged;
    }

    const periodicStatsRefresh = tick % 32 === 0 && this.settledIslands.size > 0;
    const recordHistory = tick > 0 && tick % 480 === 0;
    if (
      econChanged ||
      tierUnlocked ||
      shipChanged ||
      neutralChanged ||
      aiChanged ||
      combatChanged ||
      repairChanged ||
      scenarioChanged ||
      questOrVictoryChanged ||
      periodicStatsRefresh ||
      recordHistory
    ) {
      this.syncActiveResources();
      if (tierUnlocked || periodicStatsRefresh || questOrVictoryChanged || recordHistory) {
        this.refreshEconomyStats();
      }
      if (recordHistory) {
        this.recordStatsHistoryPoint(tick);
        this.refreshEconomyStats();
      }
    }

    return {
      tick,
      stateChanged:
        econChanged ||
        tierUnlocked ||
        shipChanged ||
        neutralChanged ||
        aiChanged ||
        combatChanged ||
        repairChanged ||
        scenarioChanged ||
        questOrVictoryChanged ||
        periodicStatsRefresh ||
        this.combat.projectiles.length > 0 ||
        this.tickAddedBuffer.length > 0 ||
        this.tickUpdatedBuffer.length > 0 ||
        this.tickRemovedBuffer.length > 0,
      addedBuildings: this.tickAddedBuffer.length > 0 ? [...this.tickAddedBuffer] : [],
      updatedBuildings: this.tickUpdatedBuffer.length > 0 ? [...this.tickUpdatedBuffer] : [],
      removedBuildingIds: this.tickRemovedBuffer.length > 0 ? [...this.tickRemovedBuffer] : [],
      claimedTiles: this.tickClaimedBuffer.length > 0 ? [...this.tickClaimedBuffer] : [],
      unitSnapshot: this.buildCombinedUnitSnapshot(),
    };
  }

  getProjectileViews(): ProjectileView[] {
    return this.combat.getProjectileViews();
  }

  getFlotsamViews(): FlotsamView[] {
    return this.combat.getFlotsamViews();
  }

  moveShip(shipId: number, targetX: number, targetY: number): boolean {
    const ship = this.ships.get(shipId);
    if (!ship) return false;
    const dock = this.waterPathfinder.findNearestDockTile(this.grid, targetX, targetY, 8);
    if (!dock) return false;
    const path = this.waterPathfinder.findPath(this.grid, ship.x, ship.y, dock[0], dock[1]);
    if (!path) return false;
    ship.attackTargetShipId = 0;
    ship.attackTargetBuildingId = 0;
    ship.escortShipId = null;
    ship.patrolOrigin = null;
    ship.patrolTarget = null;
    if (ship.tradeRoute) ship.tradeRoute.enabled = false;
    ship.setPath(path);
    return true;
  }

  setShipEscort(shipId: number, targetShipId: number | null): { ok: boolean; message: string } {
    const ship = this.ships.get(shipId);
    if (!ship || ship.ownerId !== HUMAN_PLAYER_ID) {
      return { ok: false, message: 'Schiff nicht gefunden.' };
    }
    if (targetShipId === null) {
      ship.escortShipId = null;
      return { ok: true, message: `${ship.name}: Eskorte beendet.` };
    }
    if (targetShipId === shipId) {
      return { ok: false, message: 'Ein Schiff kann sich nicht selbst eskortieren.' };
    }
    const target = this.ships.get(targetShipId);
    if (!target || target.ownerId !== HUMAN_PLAYER_ID) {
      return { ok: false, message: 'Zielschiff für Eskorte nicht gefunden.' };
    }
    ship.escortShipId = target.id;
    ship.patrolOrigin = null;
    ship.patrolTarget = null;
    if (ship.tradeRoute) ship.tradeRoute.enabled = false;
    this.navigateShipInternal(ship, Math.round(target.x), Math.round(target.y));
    return { ok: true, message: `🛡 ${ship.name} eskortiert nun ${target.name}.` };
  }

  setShipPatrol(shipId: number, targetX?: number, targetY?: number): { ok: boolean; message: string } {
    const ship = this.ships.get(shipId);
    if (!ship || ship.ownerId !== HUMAN_PLAYER_ID) {
      return { ok: false, message: 'Schiff nicht gefunden.' };
    }
    if (targetX === undefined || targetY === undefined) {
      ship.patrolOrigin = null;
      ship.patrolTarget = null;
      return { ok: true, message: `${ship.name}: Patrouille gestoppt.` };
    }
    const dock = this.waterPathfinder.findNearestDockTile(this.grid, Math.round(targetX), Math.round(targetY), 8);
    if (!dock) {
      return { ok: false, message: 'Kein schiffbares Gewässer am Patrouillenpunkt.' };
    }
    const originX = Math.round(ship.x);
    const originY = Math.round(ship.y);
    if (Math.hypot(dock[0] - originX, dock[1] - originY) < 2) {
      return { ok: false, message: 'Patrouillenpunkt liegt zu nah an der aktuellen Position.' };
    }
    const path = this.waterPathfinder.findPath(this.grid, originX, originY, dock[0], dock[1]);
    if (!path || path.length <= 1) {
      return { ok: false, message: 'Kein Seeweg zum Patrouillenpunkt gefunden.' };
    }
    ship.escortShipId = null;
    if (ship.tradeRoute) ship.tradeRoute.enabled = false;
    ship.patrolOrigin = { x: originX, y: originY };
    ship.patrolTarget = { x: dock[0], y: dock[1] };
    ship.patrolGoingToTarget = true;
    ship.setPath(path);
    return { ok: true, message: `🔁 ${ship.name} patrouilliert nun zwischen (${originX}, ${originY}) und (${dock[0]}, ${dock[1]}).` };
  }

  private navigateShipInternal(ship: ShipEntity, targetX: number, targetY: number): boolean {
    const dock = this.waterPathfinder.findNearestDockTile(this.grid, targetX, targetY, 8);
    if (!dock) return false;
    const path = this.waterPathfinder.findPath(this.grid, Math.round(ship.x), Math.round(ship.y), dock[0], dock[1]);
    if (!path || path.length <= 1) return false;
    ship.setPath(path);
    return true;
  }

  private stepShipEscortsAndPatrols(): void {
    for (const ship of this.ships.values()) {
      if (ship.ownerId !== HUMAN_PLAYER_ID) continue;

      if (ship.escortShipId !== null) {
        const target = this.ships.get(ship.escortShipId);
        if (!target) {
          ship.escortShipId = null;
          continue;
        }
        const dist = Math.hypot(target.x - ship.x, target.y - ship.y);
        if (dist > 4.5 && ship.state === 'IDLE') {
          this.navigateShipInternal(ship, Math.round(target.x), Math.round(target.y));
        }
        continue;
      }

      if (ship.patrolOrigin && ship.patrolTarget && ship.state === 'IDLE') {
        const dest = ship.patrolGoingToTarget ? ship.patrolTarget : ship.patrolOrigin;
        const distToDest = Math.hypot(dest.x - ship.x, dest.y - ship.y);
        if (distToDest <= 2.5) {
          ship.patrolGoingToTarget = !ship.patrolGoingToTarget;
        }
        const nextDest = ship.patrolGoingToTarget ? ship.patrolTarget : ship.patrolOrigin;
        this.navigateShipInternal(ship, nextDest.x, nextDest.y);
      }
    }
  }

  attackShip(attackerShipId: number, targetShipId: number): boolean {
    const attacker = this.ships.get(attackerShipId);
    const target = this.ships.get(targetShipId);
    if (!attacker || !target || attacker.id === target.id) return false;
    if (!this.diplomacy.areEnemies(attacker.ownerId, target.ownerId)) return false;
    attacker.attackTargetShipId = target.id;
    attacker.attackTargetBuildingId = 0;
    if (Math.hypot(target.x - attacker.x, target.y - attacker.y) > 5.5) {
      const dock = this.waterPathfinder.findNearestDockTile(this.grid, Math.round(target.x), Math.round(target.y), 6);
      if (dock) {
        const path = this.waterPathfinder.findPath(this.grid, Math.round(attacker.x), Math.round(attacker.y), dock[0], dock[1]);
        if (path && path.length > 1) attacker.setPath(path);
      }
    }
    return true;
  }

  attackBuilding(attackerShipId: number, targetBuildingId: number): boolean {
    const attacker = this.ships.get(attackerShipId);
    const target = this.buildings.get(targetBuildingId);
    if (!attacker || !target || target.ownerId <= 0 || (target.maxHp ?? 0) <= 0) return false;
    if (!this.diplomacy.areEnemies(attacker.ownerId, target.ownerId)) return false;
    attacker.attackTargetBuildingId = target.id;
    attacker.attackTargetShipId = 0;
    const tx = Math.round(target.x + target.sizeX * 0.5 - 0.5);
    const ty = Math.round(target.y + target.sizeY * 0.5 - 0.5);
    if (Math.hypot(tx - attacker.x, ty - attacker.y) > 6.5) {
      const dock = this.waterPathfinder.findNearestDockTile(this.grid, tx, ty, 8);
      if (dock) {
        const path = this.waterPathfinder.findPath(this.grid, Math.round(attacker.x), Math.round(attacker.y), dock[0], dock[1]);
        if (path && path.length > 1) attacker.setPath(path);
      }
    }
    return true;
  }

  repairBuilding(buildingInstanceId: number): MutationDiff | null {
    const b = this.buildings.get(buildingInstanceId);
    if (!b || !b.maxHp || b.maxHp <= 0) return null;
    const curHp = b.hp ?? b.maxHp;
    if (curHp >= b.maxHp) return null;
    const eb = this.econBuildings.get(buildingInstanceId);
    if (!eb || eb.onFire || eb.repairing) return null;

    const wallet = this.getWallet(b.ownerId);
    const missing = b.maxHp - curHp;
    const cost = Math.max(10, Math.ceil(missing * 0.25));
    if (!wallet || wallet.gold < cost) return null;

    wallet.gold -= cost;
    const durationTicks = Math.max(TICK_RATE * 4, Math.min(TICK_RATE * 20, Math.round((missing / 20) * TICK_RATE)));
    eb.repairing = true;
    eb.repairStartHp = curHp;
    eb.repairTotalTicks = durationTicks;
    eb.repairTicksLeft = durationTicks;
    this.syncActiveResources();
    const label = getGermanBuildingName(b.buildingId, this.gameData, b.level);
    const seconds = Math.ceil(durationTicks / TICK_RATE);
    this.diplomacy.pushEvent(this.loop.getTick(), `🔧 ${label}: Reparatur gestartet (-${cost} G, ~${seconds}s)`);
    return { addedBuildings: [], updatedBuildings: [{ ...b }], removedBuildingIds: [], claimedTiles: [] };
  }

  toggleBuildingPause(buildingInstanceId: number): MutationDiff | null {
    const b = this.buildings.get(buildingInstanceId);
    const eb = this.econBuildings.get(buildingInstanceId);
    if (!b || !eb || b.ownerId !== HUMAN_PLAYER_ID || eb.underConstruction) return null;
    if (!canPauseBuilding(b.buildingId)) return null;

    eb.paused = !eb.paused;
    b.paused = eb.paused;
    if (eb.paused) {
      b.action = 'idle';
    }
    this.refreshEconomyStats();
    return { addedBuildings: [], updatedBuildings: [{ ...b }], removedBuildingIds: [], claimedTiles: [] };
  }

  setTaxRate(taxRate: number): boolean {
    const clamped = Math.max(0.5, Math.min(1.5, Math.round(taxRate * 100) / 100));
    if (Math.abs(clamped - this.taxRate) < 0.001) return false;
    this.taxRate = clamped;
    this.refreshEconomyStats();
    return true;
  }

  setUpgradeLock(locked: boolean): boolean {
    if (this.upgradesLocked === locked) return false;
    this.upgradesLocked = locked;
    this.refreshEconomyStats();
    return true;
  }

  setArmyStance(stance: ArmyStance): boolean {
    if (this.armyStance === stance) return false;
    this.armyStance = stance;
    this.refreshEconomyStats();
    return true;
  }

  recruitSoldier(
    barracksId: number,
    unitTypeId: number = UNITS.SWORDSMAN,
  ): { ok: true; unit: GroundUnitEntity } | { ok: false; reason: BuildRejectionReason } {
    const barracks = this.buildings.get(barracksId);
    if (!barracks || barracks.buildingId !== BUILDINGS.BARRACKS || barracks.underConstruction) {
      return { ok: false, reason: 'BLOCKED' };
    }
    const isAi = isAiFaction(barracks.ownerId);
    const isSiege = unitTypeId === UNITS.SIEGE_CANNON;
    const isMusketeer = unitTypeId === UNITS.MUSKETEER;
    const goldCost = isSiege ? 500 : isMusketeer ? 350 : 300;
    const islandId = this.getBuildingIsland(barracks);
    const inv = this.settlements.get(islandId);
    const wallet = this.getWallet(barracks.ownerId);
    const eb = this.econBuildings.get(barracksId);
    if (!inv || !wallet || wallet.gold < goldCost) {
      return { ok: false, reason: 'INSUFFICIENT_RESOURCES' };
    }

    if (isSiege) {
      if (!isAi && (inv.get(RES.CANNON) < 2 || inv.get(RES.TOOLS) < 1)) {
        return { ok: false, reason: 'INSUFFICIENT_RESOURCES' };
      }
    } else {
      const hasSword = (eb?.storage.get(RES.SWORD) ?? 0) >= 1 || inv.get(RES.SWORD) >= 1;
      if (!isAi && !hasSword) {
        return { ok: false, reason: 'INSUFFICIENT_RESOURCES' };
      }
      if (!isAi && isMusketeer && inv.get(RES.TOOLS) < 1) {
        return { ok: false, reason: 'INSUFFICIENT_RESOURCES' };
      }
    }

    const spawn = findNearestWalkableLandTile(
      this.grid,
      barracks.x + Math.floor(barracks.sizeX * 0.5),
      barracks.y + barracks.sizeY,
      4,
      this.buildings,
    );
    if (!spawn) return { ok: false, reason: 'BLOCKED' };

    wallet.gold -= goldCost;
    if (isSiege) {
      if (!isAi) {
        inv.consume(RES.CANNON, 2);
        inv.consume(RES.TOOLS, 1);
      }
    } else {
      if (!eb || eb.storage.remove(RES.SWORD, 1) <= 0) inv.consume(RES.SWORD, 1);
      if (isMusketeer && !isAi) inv.consume(RES.TOOLS, 1);
    }

    const id = this.nextGroundUnitId++;
    const num = id - 200_000 + 1;
    const prefix =
      barracks.ownerId === FACTIONS.AI_OPPONENT
        ? 'Vasco '
        : barracks.ownerId === FACTIONS.AI_OPPONENT_2
          ? 'Barbarossa '
          : '';
    const baseName = isSiege
      ? `Belagerungskanone #${num}`
      : isMusketeer
        ? `Musketier #${num}`
        : `Schwertkämpfer #${num}`;
    const resolvedType = isSiege
      ? UNITS.SIEGE_CANNON
      : isMusketeer
        ? UNITS.MUSKETEER
        : UNITS.SWORDSMAN;
    const unit = new GroundUnitEntity(
      id,
      `${prefix}${baseName}`,
      spawn[0],
      spawn[1],
      barracks.ownerId,
      resolvedType,
    );
    this.groundUnits.set(id, unit);
    this.syncActiveResources();
    this.refreshEconomyStats();
    if (barracks.ownerId === HUMAN_PLAYER_ID) {
      const costText = isSiege
        ? '-500 G, -2 Kanonen, -1 Werkz.'
        : isMusketeer
          ? '-350 G, -1 Schwert, -1 Werkz.'
          : '-300 G, -1 Schwert';
      this.diplomacy.pushEvent(this.loop.getTick(), `${unit.name} in der Kaserne rekrutiert (${costText})`);
    }
    return { ok: true, unit };
  }

  moveGroundUnit(unitId: number, targetX: number, targetY: number): boolean {
    const unit = this.groundUnits.get(unitId);
    if (!unit) return false;
    const dest = findNearestWalkableLandTile(this.grid, targetX, targetY, 4, this.buildings);
    if (!dest) return false;
    const path = this.pathfinder.findLandPath(this.grid, unit.x, unit.y, dest[0], dest[1], this.buildings);
    if (!path) return false;
    unit.targetUnitId = 0;
    unit.targetBuildingId = 0;
    unit.setPath(path);
    return true;
  }

  attackWithGroundUnit(attackerUnitId: number, targetUnitId?: number, targetBuildingId?: number): boolean {
    const attacker = this.groundUnits.get(attackerUnitId);
    if (!attacker) return false;

    if (targetUnitId && targetUnitId > 0) {
      const target = this.groundUnits.get(targetUnitId);
      if (!target || !this.diplomacy.areEnemies(attacker.ownerId, target.ownerId)) return false;
      attacker.targetUnitId = target.id;
      attacker.targetBuildingId = 0;
      const dest = findNearestWalkableLandTile(this.grid, Math.round(target.x), Math.round(target.y), 3, this.buildings);
      if (dest) {
        const path = this.pathfinder.findLandPath(this.grid, attacker.x, attacker.y, dest[0], dest[1], this.buildings);
        if (path && path.length > 1) attacker.setPath(path);
      }
      return true;
    }

    if (targetBuildingId && targetBuildingId > 0) {
      const targetB = this.buildings.get(targetBuildingId);
      if (!targetB || targetB.ownerId <= 0 || (targetB.maxHp ?? 0) <= 0) return false;
      if (!this.diplomacy.areEnemies(attacker.ownerId, targetB.ownerId)) return false;
      attacker.targetBuildingId = targetB.id;
      attacker.targetUnitId = 0;
      const dest = findNearestWalkableLandTile(
        this.grid,
        targetB.x + Math.floor(targetB.sizeX * 0.5),
        targetB.y + Math.floor(targetB.sizeY * 0.5),
        4,
        this.buildings,
      );
      if (dest) {
        const path = this.pathfinder.findLandPath(this.grid, attacker.x, attacker.y, dest[0], dest[1], this.buildings);
        if (path && path.length > 1) attacker.setPath(path);
      }
      return true;
    }

    return false;
  }

  /** Commands all player soldiers on the target's island (or specified island) as a single squad. */
  commandAllSoldiers(
    targetX: number,
    targetY: number,
    islandId?: number,
    targetUnitId?: number,
    targetBuildingId?: number,
  ): boolean {
    const targetIsland = islandId ?? this.grid.getIslandId(targetX, targetY);
    const candidates: GroundUnitEntity[] = [];
    for (const u of this.groundUnits.values()) {
      if (u.ownerId !== HUMAN_PLAYER_ID) continue;
      const uIsland = this.grid.getIslandId(Math.round(u.x), Math.round(u.y));
      if (targetIsland >= 0 && uIsland >= 0 && uIsland !== targetIsland) continue;
      candidates.push(u);
    }
    if (candidates.length === 0) return false;

    const formationOffsets: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];

    let movedAny = false;
    for (let i = 0; i < candidates.length; i++) {
      const unit = candidates[i];
      if (!unit) continue;
      if (targetUnitId || targetBuildingId) {
        if (this.attackWithGroundUnit(unit.id, targetUnitId, targetBuildingId)) {
          movedAny = true;
        }
      } else {
        const [ox, oy] = formationOffsets[i % formationOffsets.length] ?? [0, 0];
        if (
          this.moveGroundUnit(unit.id, targetX + ox, targetY + oy) ||
          this.moveGroundUnit(unit.id, targetX, targetY)
        ) {
          movedAny = true;
        }
      }
    }
    return movedAny;
  }

  /** Embarks player soldiers near the ship (or on the adjacent island) onto the ship's troop deck. */
  embarkSoldiers(shipId: number): { ok: true; count: number } | { ok: false; reason: string } {
    return this.embarkSoldiersForOwner(HUMAN_PLAYER_ID, shipId);
  }

  embarkSoldiersForOwner(
    ownerId: number,
    shipId: number,
  ): { ok: true; count: number } | { ok: false; reason: string } {
    const ship = this.ships.get(shipId);
    if (!ship || ship.ownerId !== ownerId) {
      return { ok: false, reason: 'Schiff nicht gefunden.' };
    }
    if (ship.troopCapacity <= 0) {
      return { ok: false, reason: 'Dieses Schiff kann keine Truppen transportieren.' };
    }
    const freeSlots = ship.troopCapacity - ship.embarkedSoldiers.length;
    if (freeSlots <= 0) {
      return { ok: false, reason: `Truppendeck auf ${ship.name} ist voll (${ship.troopCapacity}/${ship.troopCapacity}).` };
    }

    const sx = Math.round(ship.x);
    const sy = Math.round(ship.y);
    const nearLand = findNearestWalkableLandTile(this.grid, sx, sy, 8, this.buildings);
    const nearIslandId = nearLand ? this.grid.getIslandId(nearLand[0], nearLand[1]) : -1;

    const eligible: Array<{ unit: GroundUnitEntity; dist: number }> = [];
    for (const u of this.groundUnits.values()) {
      if (u.ownerId !== ownerId) continue;
      const dist = Math.hypot(u.x - ship.x, u.y - ship.y);
      const uIsland = this.grid.getIslandId(Math.round(u.x), Math.round(u.y));
      if (dist <= 10 || (nearIslandId >= 0 && uIsland === nearIslandId)) {
        eligible.push({ unit: u, dist });
      }
    }

    if (eligible.length === 0) {
      return {
        ok: false,
        reason: 'Keine eigenen Soldaten in Küstennähe — segle dein Schiff nah an die Insel deiner Soldaten.',
      };
    }

    eligible.sort((a, b) => a.dist - b.dist);
    const toBoard = eligible.slice(0, freeSlots);
    for (const entry of toBoard) {
      const u = entry.unit;
      ship.embarkedSoldiers.push({
        id: u.id,
        name: u.name,
        hp: u.hp,
        maxHp: u.maxHp,
        unitTypeId: u.unitTypeId,
      });
      this.groundUnits.delete(u.id);
    }

    if (ownerId === HUMAN_PLAYER_ID) {
      this.pendingSoundCues.push({ key: 'ships_bell', x: ship.x, y: ship.y });
      this.diplomacy.pushEvent(
        this.loop.getTick(),
        `⛵ ${toBoard.length} Soldaten auf ${ship.name} eingeschifft (${ship.embarkedSoldiers.length}/${ship.troopCapacity}).`,
        { kind: 'info', x: Math.round(ship.x), y: Math.round(ship.y) },
      );
    }
    return { ok: true, count: toBoard.length };
  }

  /** Disembarks all embarked soldiers onto walkable beach/land tiles next to the ship. */
  disembarkSoldiers(shipId: number): { ok: true; count: number } | { ok: false; reason: string } {
    return this.disembarkSoldiersForOwner(HUMAN_PLAYER_ID, shipId);
  }

  disembarkSoldiersForOwner(
    ownerId: number,
    shipId: number,
  ): { ok: true; count: number } | { ok: false; reason: string } {
    const ship = this.ships.get(shipId);
    if (!ship || ship.ownerId !== ownerId) {
      return { ok: false, reason: 'Schiff nicht gefunden.' };
    }
    if (ship.embarkedSoldiers.length === 0) {
      return { ok: false, reason: 'Keine Truppen an Bord.' };
    }

    const sx = Math.round(ship.x);
    const sy = Math.round(ship.y);
    const anchor = findNearestWalkableLandTile(this.grid, sx, sy, 8, this.buildings);
    if (!anchor) {
      return {
        ok: false,
        reason: 'Zu weit von einer Küste entfernt — segle nah an ein Ufer zum Anlanden.',
      };
    }

    const landedCount = ship.embarkedSoldiers.length;
    const offsets: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
    ];
    for (let i = 0; i < ship.embarkedSoldiers.length; i++) {
      const s = ship.embarkedSoldiers[i];
      if (!s) continue;
      const [ox, oy] = offsets[i % offsets.length] ?? [0, 0];
      const spot =
        findNearestWalkableLandTile(this.grid, anchor[0] + ox, anchor[1] + oy, 3, this.buildings) ?? anchor;
      const unit = new GroundUnitEntity(s.id, s.name, spot[0], spot[1], ship.ownerId, s.unitTypeId);
      unit.hp = Math.min(unit.maxHp, Math.max(1, s.hp));
      this.groundUnits.set(unit.id, unit);
    }
    ship.embarkedSoldiers.length = 0;

    if (ownerId === HUMAN_PLAYER_ID) {
      this.pendingSoundCues.push({ key: 'click', x: anchor[0], y: anchor[1] });
      this.diplomacy.pushEvent(
        this.loop.getTick(),
        `⚔ ${landedCount} Soldaten von ${ship.name} an Land gegangen!`,
        { kind: 'success', x: anchor[0], y: anchor[1] },
      );
    } else {
      const fname = this.getFactionDisplayName(ownerId);
      this.diplomacy.pushEvent(
        this.loop.getTick(),
        `🚨 Landung! ${fname} landet ${landedCount} Soldaten an der Küste an!`,
        { kind: 'danger', x: anchor[0], y: anchor[1] },
      );
    }
    return { ok: true, count: landedCount };
  }

  repairShip(shipId: number): boolean {
    const ship = this.ships.get(shipId);
    if (!ship || ship.hp >= ship.maxHp || ship.repairing) return false;
    const wallet = this.getWallet(ship.ownerId);
    if (!wallet || wallet.gold < 25) return false;

    if (!this.isShipNearDockyard(ship, 8)) return false;

    const missing = ship.maxHp - ship.hp;
    const cost = Math.min(wallet.gold, Math.max(25, Math.ceil(missing * 0.5)));
    wallet.gold -= cost;
    const durationTicks = Math.max(TICK_RATE * 4, Math.min(TICK_RATE * 20, Math.round((missing / 15) * TICK_RATE)));
    ship.setPath([]);
    ship.repairing = true;
    ship.repairStartHp = ship.hp;
    ship.repairTotalTicks = durationTicks;
    ship.repairTicksLeft = durationTicks;
    const seconds = Math.ceil(durationTicks / TICK_RATE);
    this.diplomacy.pushEvent(this.loop.getTick(), `🔧 ${ship.name}: Werftreparatur gestartet (-${cost} G, ~${seconds}s)`);
    this.syncActiveResources();
    return true;
  }

  setShipTradeRoute(shipId: number, route: TradeRouteConfig): boolean {
    const ship = this.ships.get(shipId);
    if (!ship) return false;
    ship.tradeRoute = {
      enabled: route.enabled,
      stops: route.stops.map((s) => ({
        ...s,
        ...(s.orders ? { orders: s.orders.map((o) => ({ ...o })) } : {}),
      })),
    };
    ship.routeStopIndex = 0;
    ship.tradeWaitRetries = 0;
    if (!route.enabled && ship.state === 'TRADING') ship.state = 'IDLE';
    return true;
  }

  buildShip(
    boatBuilderId: number,
    unitTypeId: number = UNITS.HUKER_SHIP,
  ): { ok: true; ship: ShipEntity } | { ok: false; reason: BuildRejectionReason } {
    const builder = this.buildings.get(boatBuilderId);
    if (!builder || builder.buildingId !== BUILDINGS.BOAT_BUILDER) {
      return { ok: false, reason: 'NO_BOAT_BUILDER' };
    }
    const isLineShip = unitTypeId === UNITS.SHIP_OF_THE_LINE;
    const isFrigate = unitTypeId === UNITS.FRIGATE;
    if (
      isLineShip &&
      builder.ownerId === HUMAN_PLAYER_ID &&
      this.enforceTierUnlocks &&
      this.unlockedTier < TIER.CITIZENS
    ) {
      return { ok: false, reason: 'TIER_LOCKED' };
    }
    const costs = isLineShip
      ? isAiFaction(builder.ownerId)
        ? AI_SHIP_OF_THE_LINE_BUILD_COSTS
        : SHIP_OF_THE_LINE_BUILD_COSTS
      : isFrigate
        ? isAiFaction(builder.ownerId)
          ? AI_FRIGATE_BUILD_COSTS
          : FRIGATE_BUILD_COSTS
        : SHIP_BUILD_COSTS;
    const islandId = this.getBuildingIsland(builder);
    const inv = this.settlements.get(islandId);
    if (!inv || !hasResourcesForCosts(inv.toSnapshot(), costs)) {
      return { ok: false, reason: 'INSUFFICIENT_RESOURCES' };
    }
    const dock = findWarehouseDock(this.grid, this.waterPathfinder, builder);
    if (!dock) return { ok: false, reason: 'NO_COAST' };

    for (const [k, amt] of Object.entries(costs)) {
      inv.consume(Number.parseInt(k, 10), amt);
    }
    const shipId = this.nextShipId++;
    const num = shipId - 100_000 + 1;
    const prefix =
      builder.ownerId === FACTIONS.AI_OPPONENT
        ? 'Vasco '
        : builder.ownerId === FACTIONS.AI_OPPONENT_2
          ? 'Barbarossa '
          : '';
    const baseName = isLineShip
      ? `Linienschiff #${num}`
      : isFrigate
        ? `Fregatte #${num}`
        : `Huker #${num}`;
    const resolvedType = isLineShip
      ? UNITS.SHIP_OF_THE_LINE
      : isFrigate
        ? UNITS.FRIGATE
        : UNITS.HUKER_SHIP;
    const ship = new ShipEntity(
      shipId,
      `${prefix}${baseName}`,
      dock[0],
      dock[1],
      builder.ownerId,
      resolvedType,
    );
    this.ships.set(shipId, ship);
    this.syncActiveResources();
    return { ok: true, ship };
  }

  upgradeBuilding(
    buildingInstanceId: number,
  ): { ok: true; diff: MutationDiff; newBuildingId: number } | { ok: false; reason: BuildRejectionReason } {
    const inst = this.buildings.get(buildingInstanceId);
    if (!inst || inst.ownerId !== HUMAN_PLAYER_ID) {
      return { ok: false, reason: 'UNKNOWN_BUILDING' };
    }
    const eb = this.econBuildings.get(buildingInstanceId);
    if (eb?.underConstruction) {
      return { ok: false, reason: 'BLOCKED' };
    }
    const spec = getBuildingUpgradeSpec(inst.buildingId, inst.level);
    if (!spec) {
      return { ok: false, reason: 'BLOCKED' };
    }
    if (this.enforceTierUnlocks && spec.requiredTier !== undefined && this.unlockedTier < spec.requiredTier) {
      return { ok: false, reason: 'TIER_LOCKED' };
    }
    const islandId = this.getBuildingIsland(inst);
    const inv = this.settlements.get(islandId);
    if (!inv || !hasResourcesForCosts(inv.toSnapshot(), spec.costs)) {
      return { ok: false, reason: 'INSUFFICIENT_RESOURCES' };
    }

    // Road upgrade: TRAIL -> GRAVEL_PATH
    if (spec.convertsToBuildingId === BUILDINGS.GRAVEL_PATH) {
      for (const [k, amt] of Object.entries(spec.costs)) {
        inv.consume(Number.parseInt(k, 10), amt);
      }
      const rx = inst.x;
      const ry = inst.y;
      const diff: MutationDiff = { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] };
      this.removeBuildingInternal(inst.id, diff);
      const gravelDef = this.gameData.buildings[BUILDINGS.GRAVEL_PATH];
      const tierKey = gravelDef
        ? Number(Object.keys(gravelDef.actionsets)[0] ?? TIER.SAILORS)
        : TIER.SAILORS;
      const choices = gravelDef?.actionsets[tierKey] ?? [];
      const actionSetId = pickWeightedActionSet(choices, this.loop.prng) || inst.actionSetId;
      const newId = this.nextInstanceId++;
      const upgraded: BuildingInstanceData = {
        id: newId,
        buildingId: BUILDINGS.GRAVEL_PATH,
        x: rx,
        y: ry,
        sizeX: 1,
        sizeY: 1,
        rotation: 315,
        actionSetId,
        action: 'single',
        level: tierKey,
        ownerId: HUMAN_PLAYER_ID,
      };
      this.buildings.set(newId, upgraded);
      this.grid.setBuildingFootprint(rx, ry, 1, 1, newId, 2);
      upgraded.action = computeRoadAction(rx, ry, (tx, ty) => this.grid.isRoad(tx, ty));
      this.updateNeighborRoads(rx, ry, newId, diff);
      diff.addedBuildings.push({ ...upgraded });
      this.pendingSoundCues.push({ key: 'build', x: rx, y: ry });
      this.syncActiveResources();
      return { ok: true, diff, newBuildingId: newId };
    }

    // Hub upgrade (Kontor / Lagerzelt / Marktplatz)
    for (const [k, amt] of Object.entries(spec.costs)) {
      inv.consume(Number.parseInt(k, 10), amt);
    }
    inst.level = spec.nextLevel;
    const def = this.gameData.buildings[inst.buildingId];
    if (def?.actionsets[inst.level] && def.actionsets[inst.level]!.length > 0) {
      inst.actionSetId = pickWeightedActionSet(def.actionsets[inst.level]!, this.loop.prng);
    }
    if (spec.extraMarketCarts > 0) {
      this.collectors.addMarketCartsForHub(inst, spec.extraMarketCarts);
    }
    if (inst.buildingId === BUILDINGS.WAREHOUSE) {
      const wh = this.warehouses.get(inst.id);
      if (wh) {
        this.warehouses.set(inst.id, { ...wh, level: inst.level });
      }
    }
    this.syncSettlementStorageCapacities();
    this.syncActiveResources();
    this.refreshEconomyStats();
    this.diplomacy.pushEvent(
      this.loop.getTick(),
      `⬆ ${spec.label} ausgebaut (${spec.benefitText})!`,
      { kind: 'success', x: inst.x, y: inst.y },
    );
    this.pendingSoundCues.push({ key: 'events_new_era', x: inst.x, y: inst.y });
    return {
      ok: true,
      diff: {
        addedBuildings: [],
        updatedBuildings: [{ ...inst }],
        removedBuildingIds: [],
        claimedTiles: [],
      },
      newBuildingId: inst.id,
    };
  }

  upgradeAllReadyHouses(
    islandId?: number,
  ): { upgraded: number; diff: MutationDiff; message: string } {
    const targetIsland = islandId ?? this.activeIslandId;
    const inv = this.settlements.get(targetIsland);
    const diff: MutationDiff = {
      addedBuildings: [],
      updatedBuildings: [],
      removedBuildingIds: [],
      claimedTiles: [],
    };
    if (!inv) {
      return { upgraded: 0, diff, message: 'Keine aktive Siedlung zum Ausbauen.' };
    }

    let upgraded = 0;
    for (const eb of this.econBuildings.values()) {
      if (eb.instance.ownerId !== HUMAN_PLAYER_ID) continue;
      if (eb.instance.buildingId !== BUILDINGS.RESIDENTIAL) continue;
      if (this.getBuildingIsland(eb.instance) !== targetIsland) continue;
      const cov = this.getHouseCoverage(eb);
      if (
        tryUpgradeResidentialHouse(
          eb,
          inv,
          cov,
          this.gameData,
          this.loop.prng,
          diff.updatedBuildings,
        )
      ) {
        upgraded++;
        if (eb.instance.level > this.unlockedTier) {
          this.unlockedTier = Math.min(TIER.ARISTOCRATS, eb.instance.level);
        }
      }
    }

    if (upgraded > 0) {
      this.syncActiveResources();
      this.refreshEconomyStats();
      this.pendingSoundCues.push({ key: 'events_new_era', x: 0, y: 0 });
      this.diplomacy.pushEvent(
        this.loop.getTick(),
        `⬆ Massen-Ausbau: ${upgraded} Wohnh${upgraded === 1 ? 'aus' : 'äuser'} aufgestiegen!`,
        { kind: 'success' },
      );
      return {
        upgraded,
        diff,
        message: `⬆ ${upgraded} Wohnh${upgraded === 1 ? 'aus' : 'äuser'} ausgebaut!`,
      };
    }

    return {
      upgraded: 0,
      diff,
      message: 'Keine Wohnhäuser bereit (Zufriedenheit ≥ 80%, Bedürfnisse & Baumaterial erforderlich).',
    };
  }

  placeBuilding(
    buildingId: number,
    gx: number,
    gy: number,
    requestedRotation: number,
  ): { ok: true; diff: MutationDiff } | { ok: false; reason: BuildRejectionReason } {
    return this.placeBuildingForOwner(HUMAN_PLAYER_ID, buildingId, gx, gy, requestedRotation);
  }

  placeBuildingForOwner(
    ownerId: number,
    buildingId: number,
    gx: number,
    gy: number,
    requestedRotation: number,
  ): { ok: true; diff: MutationDiff } | { ok: false; reason: BuildRejectionReason } {
    if (
      ownerId === HUMAN_PLAYER_ID &&
      this.enforceTierUnlocks &&
      getRequiredBuildingTier(buildingId, this.gameData) > this.unlockedTier
    ) {
      return { ok: false, reason: 'TIER_LOCKED' };
    }

    const ownerWallet = this.getWallet(ownerId) ?? this.wallet;
    const ownerHasSettlement = this.countOwnerIslands(ownerId) > 0;
    const targetIsland = this.findIslandInRect(gx, gy, 3, 3);
    const isColonization = buildingId === BUILDINGS.WAREHOUSE && ownerHasSettlement;
    const nearShip = isColonization
      ? this.findShipNearFootprint(gx, gy, 3, 3, 8, ownerId)
      : undefined;
    const settlementInv =
      buildingId === BUILDINGS.WAREHOUSE
        ? this.getOrCreatePreviewInv(targetIsland, ownerId)
        : this.settlements.get(this.grid.getIslandId(gx, gy));
    const resSnapshot = isColonization
      ? this.getColonizationSnapshot(nearShip, ownerId)
      : settlementInv
        ? settlementInv.toSnapshot()
        : { [RES.GOLD]: ownerWallet.gold };

    const check = validateBuildingPlacement(
      this.grid,
      this.gameData,
      this.buildings,
      resSnapshot,
      this.settledIslands,
      ownerId,
      buildingId,
      gx,
      gy,
      requestedRotation,
      false,
      isColonization ? (x, y, sx, sy) => this.hasShipNearFootprint(x, y, sx, sy, 8, ownerId) : undefined,
      this.enforceFertilities && ownerId === HUMAN_PLAYER_ID ? this.islandFertilities : undefined,
    );
    if (!check.valid) return { ok: false, reason: check.reason ?? 'BLOCKED' };
    if (check.alreadyRoad) {
      return { ok: true, diff: { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] } };
    }

    const def = this.gameData.buildings[buildingId];
    if (!def) return { ok: false, reason: 'UNKNOWN_BUILDING' };

    let activeInv = this.settlements.get(check.islandId);
    if (buildingId === BUILDINGS.WAREHOUSE && !activeInv) {
      const isFirstForOwner = !ownerHasSettlement;
      activeInv = new SettlementInventory(ownerWallet, isFirstForOwner ? this.startGoods : {});
      this.settlements.set(check.islandId, activeInv);
      this.settlementOwners.set(check.islandId, ownerId);
      if (ownerId === HUMAN_PLAYER_ID) this.activeIslandId = check.islandId;
    }
    if (!activeInv) return { ok: false, reason: 'NO_SETTLEMENT' };

    if (isColonization) {
      this.deductColonizationCosts(def.buildingCosts, nearShip, ownerId);
    } else {
      for (const [k, amt] of Object.entries(def.buildingCosts)) {
        activeInv.consume(Number.parseInt(k, 10), amt);
      }
    }

    const diff: MutationDiff = { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] };
    for (const tearId of check.tearIds) this.removeBuildingInternal(tearId, diff);

    const preferredTier =
      buildingId === BUILDINGS.MONUMENT
        ? 0
        : def.actionsets[def.tier]
          ? def.tier
          : TIER.SAILORS;
    const tierKey = def.actionsets[preferredTier]
      ? preferredTier
      : Number(Object.keys(def.actionsets)[0] ?? TIER.SAILORS);
    const choices = def.actionsets[tierKey] ?? [];
    const actionSetId = pickWeightedActionSet(choices, this.loop.prng);
    const isRoad = buildingId === BUILDINGS.TRAIL || buildingId === BUILDINGS.GRAVEL_PATH;
    const roadTier = buildingId === BUILDINGS.GRAVEL_PATH ? 2 : buildingId === BUILDINGS.TRAIL ? 1 : 0;
    const id = this.nextInstanceId++;

    const maxHp = defaultMaxHpForBuilding(buildingId);
    const buildSec =
      this.enableConstructionSites &&
      ownerId === HUMAN_PLAYER_ID &&
      !isRoad &&
      !(buildingId === BUILDINGS.WAREHOUSE && !ownerHasSettlement)
        ? getConstructionDurationSeconds(buildingId, def)
        : 0;
    const startsUnderConstruction = buildSec > 0;
    const inst: BuildingInstanceData = {
      id,
      buildingId,
      x: gx,
      y: gy,
      sizeX: check.sizeX,
      sizeY: check.sizeY,
      rotation: check.rotation,
      actionSetId,
      action: isRoad ? 'single' : 'idle',
      level: tierKey,
      ownerId,
      ...(maxHp > 0 ? { hp: maxHp, maxHp } : {}),
      ...(startsUnderConstruction ? { underConstruction: true, constructionProgress: 0 } : {}),
    };

    this.buildings.set(id, inst);
    this.revealBuildingVision(inst);
    this.grid.setBuildingFootprint(inst.x, inst.y, inst.sizeX, inst.sizeY, id, roadTier);
    if (!isRoad) {
      const eb = createEconomyBuilding(inst, def, this.gameData, this.enableFiniteDeposits);
      if (startsUnderConstruction) {
        eb.underConstruction = true;
        eb.buildTotalTicks = buildSec * TICK_RATE;
        eb.buildTicksLeft = eb.buildTotalTicks;
      }
      this.econBuildings.set(id, eb);
      if (!startsUnderConstruction) {
        this.collectors.onBuildingAdded(inst, def);
      }
    }
    if (buildingId === BUILDINGS.WAREHOUSE) {
      this.settledIslands.add(check.islandId);
      const whNum = this.warehouses.size + 1;
      const prefix =
        ownerId === FACTIONS.AI_OPPONENT
          ? 'Vasco-Kontor'
          : ownerId === FACTIONS.AI_OPPONENT_2
            ? 'Barbarossa-Kontor'
            : 'Kontor';
      const customIslandName =
        ownerId === HUMAN_PLAYER_ID ? this.islandNames.get(check.islandId) : undefined;
      this.warehouses.set(id, {
        id,
        ownerId,
        islandId: check.islandId,
        name: customIslandName ?? `${prefix} ${whNum} (Insel ${check.islandId + 1})`,
        x: gx,
        y: gy,
        level: inst.level,
      });
    }
    if (
      buildingId === BUILDINGS.WAREHOUSE ||
      buildingId === BUILDINGS.STORAGE ||
      buildingId === BUILDINGS.MAIN_SQUARE
    ) {
      this.syncSettlementStorageCapacities();
    }
    if (
      (buildingId === BUILDINGS.WAREHOUSE ||
        buildingId === BUILDINGS.STORAGE ||
        buildingId === BUILDINGS.LOOKOUT) &&
      def.radius > 0
    ) {
      this.claimSettlementRadius(gx, gy, check.sizeX, check.sizeY, def.radius, check.islandId, ownerId, diff);
    }
    if (isRoad) {
      inst.action = computeRoadAction(gx, gy, (tx, ty) => this.grid.isRoad(tx, ty));
      this.updateNeighborRoads(gx, gy, id, diff);
    }

    diff.addedBuildings.push({ ...inst });
    if (ownerId === HUMAN_PLAYER_ID && !isRoad) {
      this.pendingSoundCues.push({
        key: buildingId === BUILDINGS.WAREHOUSE ? 'events_new_settlement' : 'build',
        x: gx,
        y: gy,
      });
    }
    this.syncActiveResources();
    if (ownerId === HUMAN_PLAYER_ID) {
      this.evaluateScenarioStep(this.loop.getTick());
    }
    return { ok: true, diff };
  }

  placeRoadLine(
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    clockwise: boolean,
    roadBuildingId: number = BUILDINGS.TRAIL,
  ): { ok: true; diff: MutationDiff } | { ok: false; reason: BuildRejectionReason } {
    return this.placeRoadLineForOwner(HUMAN_PLAYER_ID, startX, startY, endX, endY, clockwise, roadBuildingId);
  }

  placeRoadLineForOwner(
    ownerId: number,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    clockwise: boolean,
    roadBuildingId: number = BUILDINGS.TRAIL,
  ): { ok: true; diff: MutationDiff } | { ok: false; reason: BuildRejectionReason } {
    const chosenRoadId = roadBuildingId === BUILDINGS.GRAVEL_PATH ? BUILDINGS.GRAVEL_PATH : BUILDINGS.TRAIL;
    if (
      ownerId === HUMAN_PLAYER_ID &&
      this.enforceTierUnlocks &&
      getRequiredBuildingTier(chosenRoadId, this.gameData) > this.unlockedTier
    ) {
      return { ok: false, reason: 'TIER_LOCKED' };
    }
    const roadDef = this.gameData.buildings[chosenRoadId];
    if (!roadDef) return { ok: false, reason: 'UNKNOWN_BUILDING' };
    const islandId = this.grid.getIslandId(startX, startY);
    const inv = this.settlements.get(islandId);
    if (!inv || (this.settlementOwners.get(islandId) ?? HUMAN_PLAYER_ID) !== ownerId) {
      return { ok: false, reason: 'NO_SETTLEMENT' };
    }

    const targetRoadTier = chosenRoadId === BUILDINGS.GRAVEL_PATH ? 2 : 1;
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
          inv.toSnapshot(),
          this.settledIslands,
          ownerId,
          chosenRoadId,
          x,
          y,
          45,
          true,
        ).valid,
      clockwise ? 0 : 1,
    );
    if (!path || path.length === 0) return { ok: false, reason: 'BLOCKED' };

    let newSegments = 0;
    for (const [px, py] of path) {
      if (this.grid.getRoadTier(px, py) < targetRoadTier) newSegments++;
    }
    if (newSegments > 0 && !hasResourcesForCosts(inv.toSnapshot(), roadDef.buildingCosts, newSegments)) {
      return { ok: false, reason: 'INSUFFICIENT_RESOURCES' };
    }

    const combined: MutationDiff = { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] };
    const updatedMap = new Map<number, BuildingInstanceData>();
    const removedSet = new Set<number>();
    for (const [px, py] of path) {
      if (this.grid.getRoadTier(px, py) >= targetRoadTier) continue;
      const res = this.placeBuildingForOwner(ownerId, chosenRoadId, px, py, 45);
      if (!res.ok) continue;
      combined.addedBuildings.push(...res.diff.addedBuildings);
      for (const rid of res.diff.removedBuildingIds) {
        if (!removedSet.has(rid)) {
          removedSet.add(rid);
          combined.removedBuildingIds.push(rid);
        }
        updatedMap.delete(rid);
      }
      for (const u of res.diff.updatedBuildings) {
        if (!removedSet.has(u.id)) updatedMap.set(u.id, u);
      }
    }
    for (const added of combined.addedBuildings) {
      const live = this.buildings.get(added.id);
      if (live) added.action = live.action;
      updatedMap.delete(added.id);
    }
    combined.updatedBuildings.push(...updatedMap.values());
    return { ok: true, diff: combined };
  }

  demolishAt(gx: number, gy: number): { ok: true; diff: MutationDiff } | { ok: false; reason: BuildRejectionReason } {
    const id = this.grid.getBuildingIdAt(gx, gy);
    if (id <= 0) return { ok: false, reason: 'BLOCKED' };
    const inst = this.buildings.get(id);
    if (!inst) return { ok: false, reason: 'BLOCKED' };
    if (
      inst.buildingId === BUILDINGS.WAREHOUSE ||
      inst.buildingId === BUILDINGS.MOUNTAIN ||
      inst.buildingId === BUILDINGS.CLAY_DEPOSIT ||
      inst.buildingId === BUILDINGS.STONE_DEPOSIT ||
      (inst.ownerId !== HUMAN_PLAYER_ID && inst.ownerId !== NATURE_OWNER_ID)
    ) {
      return { ok: false, reason: 'NOT_TEARABLE' };
    }
    const diff: MutationDiff = { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] };
    const wasRoad = inst.buildingId === BUILDINGS.TRAIL || inst.buildingId === BUILDINGS.GRAVEL_PATH;
    const rx = inst.x;
    const ry = inst.y;

    // 50% material refund for player-owned buildings (excluding ruins & trails)
    if (inst.ownerId === HUMAN_PLAYER_ID && !wasRoad && inst.buildingId !== BUILDINGS.SETTLER_RUIN) {
      const def = this.gameData.buildings[inst.buildingId];
      const islandId = this.getBuildingIsland(inst);
      const inv = islandId >= 0 ? this.settlements.get(islandId) : undefined;
      if (def && inv) {
        for (const [k, amt] of Object.entries(def.buildingCosts)) {
          const resId = Number.parseInt(k, 10);
          if (resId !== RES.GOLD && amt > 0) {
            const refund = Math.floor(amt * 0.5);
            if (refund > 0) inv.add(resId, refund);
          }
        }
      }
    }

    this.removeBuildingInternal(id, diff);
    if (wasRoad) this.updateNeighborRoads(rx, ry, 0, diff);
    this.syncSettlementStorageCapacities();
    this.syncActiveResources();
    this.refreshEconomyStats();
    return { ok: true, diff };
  }

  moveBuilding(
    buildingInstanceId: number,
    targetX: number,
    targetY: number,
    requestedRotation: number,
  ): { ok: true; diff: MutationDiff; message: string } | { ok: false; reason: string } {
    const inst = this.buildings.get(buildingInstanceId);
    if (!inst) return { ok: false, reason: 'Gebäude nicht gefunden.' };
    if (inst.ownerId !== HUMAN_PLAYER_ID) {
      return { ok: false, reason: 'Nur eigene Gebäude können verschoben werden.' };
    }
    if (inst.underConstruction) {
      return { ok: false, reason: 'Gebäude im Bau können nicht verschoben werden.' };
    }
    const existingEb = this.econBuildings.get(inst.id);
    if (existingEb?.onFire) {
      return { ok: false, reason: 'Brennende Gebäude können nicht verschoben werden.' };
    }
    if (
      inst.buildingId === BUILDINGS.WAREHOUSE ||
      inst.buildingId === BUILDINGS.CLAY_PIT ||
      inst.buildingId === BUILDINGS.MINE ||
      inst.buildingId === BUILDINGS.STONE_PIT ||
      inst.buildingId === BUILDINGS.TREE ||
      inst.buildingId === BUILDINGS.MOUNTAIN ||
      inst.buildingId === BUILDINGS.CLAY_DEPOSIT ||
      inst.buildingId === BUILDINGS.STONE_DEPOSIT ||
      inst.buildingId === BUILDINGS.SETTLER_RUIN
    ) {
      return { ok: false, reason: 'Kontor und Rohstoffminen sind fest verankert.' };
    }

    const isRoad = inst.buildingId === BUILDINGS.TRAIL || inst.buildingId === BUILDINGS.GRAVEL_PATH;
    const isFreeMove =
      isRoad ||
      inst.buildingId === BUILDINGS.BARRIER ||
      inst.buildingId === BUILDINGS.PASTURE ||
      inst.buildingId === BUILDINGS.POTATO_FIELD ||
      inst.buildingId === BUILDINGS.SUGARCANE_FIELD ||
      inst.buildingId === BUILDINGS.TOBACCO_FIELD ||
      inst.buildingId === BUILDINGS.CATTLE_RUN ||
      inst.buildingId === BUILDINGS.HERBARY ||
      inst.buildingId === BUILDINGS.SPICE_FIELD ||
      inst.buildingId === BUILDINGS.CORN_FIELD ||
      inst.buildingId === BUILDINGS.HOP_FIELD ||
      inst.buildingId === BUILDINGS.VINEYARD ||
      inst.buildingId === BUILDINGS.COCOA_FIELD ||
      inst.buildingId === BUILDINGS.ALVEARIES;
    const fee = isFreeMove ? 0 : 25;
    if (this.wallet.gold < fee) {
      return { ok: false, reason: `Nicht genug Gold zum Verschieben (${fee} G benötigt).` };
    }

    const oldX = inst.x;
    const oldY = inst.y;
    const oldSizeX = inst.sizeX;
    const oldSizeY = inst.sizeY;
    const oldIslandId = this.getBuildingIsland(inst);
    const oldRoadTier =
      inst.buildingId === BUILDINGS.GRAVEL_PATH ? 2 : inst.buildingId === BUILDINGS.TRAIL ? 1 : 0;

    if (oldX === targetX && oldY === targetY && inst.rotation === requestedRotation) {
      return { ok: false, reason: 'Gebäude steht bereits an dieser Stelle.' };
    }

    // Temporarily vacate old footprint so overlapping moves validate cleanly
    this.grid.setBuildingFootprint(oldX, oldY, oldSizeX, oldSizeY, 0, false);

    const settlementInv = oldIslandId >= 0 ? this.settlements.get(oldIslandId) : undefined;
    const resSnapshot = settlementInv ? settlementInv.toSnapshot() : { [RES.GOLD]: this.wallet.gold };
    const check = validateBuildingPlacement(
      this.grid,
      this.gameData,
      this.buildings,
      resSnapshot,
      this.settledIslands,
      HUMAN_PLAYER_ID,
      inst.buildingId,
      targetX,
      targetY,
      requestedRotation,
      true,
      undefined,
      this.enforceFertilities ? this.islandFertilities : undefined,
    );

    if (!check.valid || check.islandId !== oldIslandId) {
      // Restore original footprint immediately
      this.grid.setBuildingFootprint(oldX, oldY, oldSizeX, oldSizeY, inst.id, oldRoadTier);
      if (check.valid && check.islandId !== oldIslandId) {
        return { ok: false, reason: 'Gebäude können nur auf derselben Insel verschoben werden.' };
      }
      return { ok: false, reason: 'Zielplatz ist blockiert oder ungeeignet.' };
    }

    if (fee > 0) {
      this.wallet.gold = Math.max(0, this.wallet.gold - fee);
      for (const [islandId, inv] of this.settlements) {
        if ((this.settlementOwners.get(islandId) ?? HUMAN_PLAYER_ID) === HUMAN_PLAYER_ID) {
          inv.resources[RES.GOLD] = this.wallet.gold;
        }
      }
    }

    const diff: MutationDiff = { addedBuildings: [], updatedBuildings: [], removedBuildingIds: [], claimedTiles: [] };
    for (const tearId of check.tearIds) {
      if (tearId !== inst.id) this.removeBuildingInternal(tearId, diff);
    }

    const moved: BuildingInstanceData = {
      ...inst,
      x: targetX,
      y: targetY,
      sizeX: check.sizeX,
      sizeY: check.sizeY,
      rotation: check.rotation,
    };
    this.buildings.set(moved.id, moved);
    if (existingEb) {
      this.econBuildings.set(moved.id, { ...existingEb, instance: moved });
    }
    this.grid.setBuildingFootprint(moved.x, moved.y, moved.sizeX, moved.sizeY, moved.id, oldRoadTier);

    if (isRoad) {
      moved.action = computeRoadAction(moved.x, moved.y, (tx, ty) => this.grid.isRoad(tx, ty));
      this.updateNeighborRoads(oldX, oldY, moved.id, diff);
      this.updateNeighborRoads(moved.x, moved.y, moved.id, diff);
    }

    const def = this.gameData.buildings[moved.buildingId];
    if (!isRoad && def) {
      this.collectors.onBuildingRemoved(moved.id);
      this.collectors.onBuildingAdded(moved, def);
      if (
        def.radius > 0 &&
        (moved.buildingId === BUILDINGS.STORAGE ||
          moved.buildingId === BUILDINGS.MAIN_SQUARE ||
          moved.buildingId === BUILDINGS.LOOKOUT ||
          moved.buildingId === BUILDINGS.SIGNAL_FIRE)
      ) {
        this.claimSettlementRadius(
          moved.x,
          moved.y,
          moved.sizeX,
          moved.sizeY,
          def.radius,
          oldIslandId,
          HUMAN_PLAYER_ID,
          diff,
        );
      }
    }

    this.revealBuildingVision(moved);
    diff.updatedBuildings.push({ ...moved });
    this.pendingSoundCues.push({ key: 'build', x: moved.x, y: moved.y });
    this.syncActiveResources();
    this.refreshEconomyStats();

    const label = getGermanBuildingName(moved.buildingId, this.gameData, moved.level);
    return {
      ok: true,
      diff,
      message: fee > 0 ? `✥ ${label} verschoben (-${fee} G)` : `✥ ${label} verschoben`,
    };
  }

  private spawnStarterShip(mapData: MapData): void {
    const island = mapData.islands[0];
    if (!island) return;
    const coastX = island.maxX + 2;
    const coastY = Math.floor((island.minY + island.maxY) * 0.5);
    const dock = this.waterPathfinder.findNearestDockTile(this.grid, coastX, coastY, 10);
    if (dock) {
      const id = this.nextShipId++;
      this.ships.set(id, new ShipEntity(id, 'Huker #1', dock[0], dock[1], HUMAN_PLAYER_ID));
    }

    const otherIslands = mapData.islands.filter((isl) => isl.id !== island.id);
    if (this.matchSettings.aiCount >= 1 && otherIslands.length >= 1) {
      const aiIsland1 = otherIslands[otherIslands.length - 1]!;
      const aiDock1 = this.waterPathfinder.findNearestDockTile(
        this.grid,
        aiIsland1.maxX + 2,
        Math.floor((aiIsland1.minY + aiIsland1.maxY) * 0.5),
        10,
      );
      if (aiDock1) {
        const aiShipId = this.nextShipId++;
        this.ships.set(
          aiShipId,
          new ShipEntity(aiShipId, 'Vasco Huker #1', aiDock1[0], aiDock1[1], FACTIONS.AI_OPPONENT),
        );
      }
    }

    if (this.matchSettings.aiCount >= 2 && otherIslands.length >= 2) {
      const aiIsland2 = otherIslands[0]!;
      const aiDock2 = this.waterPathfinder.findNearestDockTile(
        this.grid,
        aiIsland2.minX - 2,
        Math.floor((aiIsland2.minY + aiIsland2.maxY) * 0.5),
        10,
      );
      if (aiDock2) {
        const aiShipId2 = this.nextShipId++;
        this.ships.set(
          aiShipId2,
          new ShipEntity(aiShipId2, 'Barbarossa Huker #1', aiDock2[0], aiDock2[1], FACTIONS.AI_OPPONENT_2),
        );
      }
    }
  }

  private buildCombinedUnitSnapshot(): Float32Array {
    const collectors = this.collectors.buildUnitSnapshot();
    const extraCount = this.ships.size + this.groundUnits.size;
    if (extraCount === 0) return collectors;
    const out = new Float32Array(collectors.length + extraCount * UNIT_STRIDE);
    out.set(collectors, 0);
    let offset = collectors.length;
    for (const ship of this.ships.values()) {
      ship.writeToBuffer(out, offset);
      offset += UNIT_STRIDE;
    }
    for (const gu of this.groundUnits.values()) {
      gu.writeToBuffer(out, offset);
      offset += UNIT_STRIDE;
    }
    return out;
  }

  private getOrCreatePreviewInv(islandId: number, ownerId: number = HUMAN_PLAYER_ID): SettlementInventory {
    const existing = this.settlements.get(islandId);
    if (existing) return existing;
    const wallet = this.getWallet(ownerId) ?? this.wallet;
    const isFirstForOwner = this.countOwnerIslands(ownerId) === 0;
    return new SettlementInventory(wallet, isFirstForOwner ? this.startGoods : {});
  }

  private getColonizationSnapshot(
    nearShip: ShipEntity | undefined,
    ownerId: number = HUMAN_PLAYER_ID,
  ): Record<number, number> {
    const wallet = this.getWallet(ownerId) ?? this.wallet;
    const out: Record<number, number> = { [RES.GOLD]: wallet.gold };
    if (nearShip) {
      for (const [resId, amt] of nearShip.cargo) {
        out[resId] = (out[resId] ?? 0) + amt;
      }
    }
    for (const [islandId, inv] of this.settlements) {
      if ((this.settlementOwners.get(islandId) ?? HUMAN_PLAYER_ID) !== ownerId) continue;
      for (const [k, v] of Object.entries(inv.resources)) {
        const resId = Number.parseInt(k, 10);
        if (resId !== RES.GOLD) out[resId] = (out[resId] ?? 0) + v;
      }
    }
    return out;
  }

  private deductColonizationCosts(
    costs: Record<number, number>,
    nearShip: ShipEntity | undefined,
    ownerId: number = HUMAN_PLAYER_ID,
  ): void {
    const wallet = this.getWallet(ownerId) ?? this.wallet;
    for (const [k, amt] of Object.entries(costs)) {
      const resId = Number.parseInt(k, 10);
      if (!Number.isFinite(resId) || amt <= 0) continue;
      if (resId === RES.GOLD) {
        wallet.gold -= amt;
        continue;
      }
      let remaining = amt;
      if (nearShip) {
        remaining -= nearShip.removeCargo(resId, remaining);
      }
      for (const [islandId, inv] of this.settlements) {
        if ((this.settlementOwners.get(islandId) ?? HUMAN_PLAYER_ID) !== ownerId) continue;
        if (remaining <= 0) break;
        const avail = inv.get(resId);
        const take = Math.min(avail, remaining);
        if (take > 0 && inv.consume(resId, take)) remaining -= take;
      }
    }
  }

  private findIslandInRect(gx: number, gy: number, w: number, h: number): number {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const iid = this.grid.getIslandId(gx + dx, gy + dy);
        if (iid >= 0) return iid;
      }
    }
    return -1;
  }

  private getBuildingIsland(b: BuildingInstanceData): number {
    return this.findIslandInRect(b.x, b.y, b.sizeX, b.sizeY);
  }

  private syncActiveResources(): void {
    for (const key of Object.keys(this.resources)) delete this.resources[Number(key)];
    let inv: SettlementInventory | undefined;
    if ((this.settlementOwners.get(this.activeIslandId) ?? HUMAN_PLAYER_ID) === HUMAN_PLAYER_ID) {
      inv = this.settlements.get(this.activeIslandId);
    }
    if (!inv) {
      for (const [islandId, candidate] of this.settlements) {
        if ((this.settlementOwners.get(islandId) ?? HUMAN_PLAYER_ID) === HUMAN_PLAYER_ID) {
          inv = candidate;
          this.activeIslandId = islandId;
          break;
        }
      }
    }
    if (!inv) {
      inv = new SettlementInventory(this.wallet, this.countOwnerIslands(HUMAN_PLAYER_ID) === 0 ? this.startGoods : {});
    }
    Object.assign(this.resources, inv.toSnapshot());
  }

  private getHouseCoverage(house: EconomyBuilding): ServiceCoverage {
    const cov = this.coverageScratch;
    cov.community = false;
    cov.faith = false;
    cov.education = false;
    cov.getTogether = false;
    cov.hygiene = false;
    cov.doctor = false;
    cov.monumentBonus = 0;

    const hx = house.instance.x + house.instance.sizeX * 0.5 - 0.5;
    const hy = house.instance.y + house.instance.sizeY * 0.5 - 0.5;
    const houseRadius = house.def.radius > 0 ? house.def.radius : 12;
    const houseIsland = this.getBuildingIsland(house.instance);

    for (const eb of this.econBuildings.values()) {
      if (eb.onFire || eb.underConstruction) continue;
      const bid = eb.instance.buildingId;
      const cx = eb.instance.x + eb.instance.sizeX * 0.5 - 0.5;
      const cy = eb.instance.y + eb.instance.sizeY * 0.5 - 0.5;
      const dist = Math.hypot(hx - cx, hy - cy);

      if ((bid === BUILDINGS.MAIN_SQUARE || bid === BUILDINGS.WAREHOUSE) && dist <= (bid === BUILDINGS.MAIN_SQUARE ? houseRadius + 6 : houseRadius + 2)) {
        cov.community = true;
      } else if (bid === BUILDINGS.PAVILION && dist <= houseRadius + 3) {
        cov.faith = true;
      } else if (bid === BUILDINGS.VILLAGE_SCHOOL && dist <= houseRadius + 4) {
        cov.education = true;
      } else if (
        bid === BUILDINGS.TAVERN &&
        dist <= houseRadius + 4 &&
        (eb.producing || eb.storage.get(RES.GET_TOGETHER) > 0 || eb.storage.get(RES.LIQUOR) > 0)
      ) {
        cov.getTogether = true;
      } else if (bid === BUILDINGS.PUBLIC_BATH && dist <= houseRadius + 4) {
        cov.hygiene = true;
      } else if (bid === BUILDINGS.DOCTOR && dist <= (eb.def.radius > 0 ? eb.def.radius + 3 : houseRadius + 2)) {
        cov.doctor = true;
      } else if (
        bid === BUILDINGS.MONUMENT &&
        eb.instance.ownerId === house.instance.ownerId &&
        this.getBuildingIsland(eb.instance) === houseIsland
      ) {
        if (eb.instance.level >= 1) {
          cov.faith = true;
          const bonus = eb.instance.level >= 3 ? 25 : eb.instance.level === 2 ? 18 : 10;
          if (bonus > (cov.monumentBonus ?? 0)) cov.monumentBonus = bonus;
        }
      }
    }
    return cov;
  }

  private removeBuildingInternal(id: number, diff: MutationDiff): void {
    const inst = this.buildings.get(id);
    if (!inst) return;
    this.grid.setBuildingFootprint(inst.x, inst.y, inst.sizeX, inst.sizeY, 0, false);
    this.buildings.delete(id);
    this.econBuildings.delete(id);
    this.collectors.onBuildingRemoved(id);
    diff.removedBuildingIds.push(id);
  }

  private fellTreeInternal(treeId: number): void {
    const inst = this.buildings.get(treeId);
    if (!inst || inst.buildingId !== BUILDINGS.TREE) return;
    const diff: MutationDiff = {
      addedBuildings: [],
      updatedBuildings: this.tickUpdatedBuffer,
      removedBuildingIds: this.tickRemovedBuffer,
      claimedTiles: [],
    };
    this.removeBuildingInternal(treeId, diff);
  }

  private plantSaplingAt(tx: number, ty: number): boolean {
    if (
      !this.grid.inBounds(tx, ty) ||
      !this.grid.isConstructible(tx, ty) ||
      this.grid.isCoastline(tx, ty) ||
      this.grid.getBuildingIdAt(tx, ty) !== 0 ||
      this.grid.isRoad(tx, ty)
    ) {
      return false;
    }
    const treeDef = this.gameData.buildings[BUILDINGS.TREE];
    if (!treeDef) return false;
    const choices =
      treeDef.actionsets[TIER.NATURE] ??
      Object.values(treeDef.actionsets)[0] ??
      [];
    const actionSetId = pickWeightedActionSet(choices, this.loop.prng);
    const id = this.nextInstanceId++;
    const inst: BuildingInstanceData = {
      id,
      buildingId: BUILDINGS.TREE,
      x: tx,
      y: ty,
      sizeX: 1,
      sizeY: 1,
      rotation: 45,
      actionSetId,
      action: 'idle_full',
      level: TIER.NATURE,
      ownerId: NATURE_OWNER_ID,
      regrowing: true,
    };
    this.buildings.set(id, inst);
    this.grid.setBuildingFootprint(tx, ty, 1, 1, id, false);
    const eb = createEconomyBuilding(inst, treeDef, this.gameData, false);
    eb.woodRemaining = 0;
    eb.regrowTicksLeft = 35 * TICK_RATE;
    const preTree = eb.storage.get(RES.TREES);
    if (preTree > 0) eb.storage.remove(RES.TREES, preTree);
    this.econBuildings.set(id, eb);
    this.tickAddedBuffer.push({ ...inst });
    return true;
  }

  private handleBuildingDestroyed(b: BuildingInstanceData): void {
    const diff: MutationDiff = {
      addedBuildings: [],
      updatedBuildings: this.tickUpdatedBuffer,
      removedBuildingIds: this.tickRemovedBuffer,
      claimedTiles: [],
    };
    this.removeBuildingInternal(b.id, diff);
    for (const ship of this.ships.values()) {
      if (ship.attackTargetBuildingId === b.id) ship.attackTargetBuildingId = 0;
    }

    const label = getGermanBuildingName(b.buildingId, this.gameData, b.level);
    this.diplomacy.pushEvent(this.loop.getTick(), `⚔ ${label} zerstört!`);
    this.pendingSoundCues.push({
      key: b.buildingId === BUILDINGS.WAREHOUSE && b.ownerId === HUMAN_PLAYER_ID ? 'events_scenario_lose' : 'smith',
      x: b.x,
      y: b.y,
    });

    if (b.buildingId === BUILDINGS.WAREHOUSE) {
      this.warehouses.delete(b.id);
      const islandId = this.getBuildingIsland(b);
      let remainingOnIsland = false;
      for (const w of this.warehouses.values()) {
        if (w.islandId === islandId && w.ownerId === b.ownerId) {
          remainingOnIsland = true;
          break;
        }
      }
      if (!remainingOnIsland && islandId >= 0) {
        this.settledIslands.delete(islandId);
        this.settlementOwners.delete(islandId);
        this.settlements.delete(islandId);
        const { width, height, settlementOwner, islandIds } = this.grid;
        for (let i = 0; i < width * height; i++) {
          if (islandIds[i] === islandId && settlementOwner[i] === b.ownerId) {
            settlementOwner[i] = -1;
          }
        }
      }
    }
  }

  /**
   * Militarily captures an enemy Kontor (Warehouse) and transfers the entire island settlement,
   * buildings, roads, territory, and 50% of stored goods intact to the conquering faction.
   */
  captureWarehouse(warehouseInst: BuildingInstanceData, newOwnerId: number): boolean {
    if (warehouseInst.buildingId !== BUILDINGS.WAREHOUSE) return false;
    const oldOwnerId = warehouseInst.ownerId;
    if (oldOwnerId === newOwnerId || newOwnerId <= 0) return false;

    const islandId = this.getBuildingIsland(warehouseInst);
    if (islandId < 0) return false;

    const maxHp = warehouseInst.maxHp ?? 600;
    warehouseInst.maxHp = maxHp;
    warehouseInst.hp = Math.max(1, Math.round(maxHp * 0.5));

    const capturedIds = new Set<number>();
    let capturedCount = 0;
    for (const b of this.buildings.values()) {
      if (b.ownerId !== oldOwnerId) continue;
      if (this.getBuildingIsland(b) !== islandId) continue;
      b.ownerId = newOwnerId;
      capturedIds.add(b.id);
      capturedCount++;
      this.tickUpdatedBuffer.push({ ...b });

      // Reset collectors for captured hubs & factories so they serve the new owner cleanly
      this.collectors.onBuildingRemoved(b.id);
      const eb = this.econBuildings.get(b.id);
      if (!eb?.underConstruction) {
        this.collectors.onBuildingAdded(b, this.gameData.buildings[b.buildingId]);
      }
    }

    // Update WarehouseInfo records on this island
    for (const [wid, w] of this.warehouses.entries()) {
      if (w.islandId === islandId && w.ownerId === oldOwnerId) {
        const ownerPrefix =
          newOwnerId === HUMAN_PLAYER_ID
            ? ''
            : `${WORLD_FACTIONS.find((f) => f.id === newOwnerId)?.name ?? `KI ${newOwnerId}`} · `;
        this.warehouses.set(wid, {
          ...w,
          ownerId: newOwnerId,
          name: `${ownerPrefix}Kontor (Insel #${islandId})`,
        });
      }
    }

    // Transfer island territory tiles
    const { width, height, minX, minY, settlementOwner, islandIds } = this.grid;
    for (let i = 0; i < width * height; i++) {
      if (islandIds[i] === islandId && settlementOwner[i] === oldOwnerId) {
        settlementOwner[i] = newOwnerId;
        const gx = minX + (i % width);
        const gy = minY + Math.floor(i / width);
        this.tickClaimedBuffer.push([gx, gy]);
      }
    }

    // Transfer settlement inventory (50% of stored goods captured intact) & bind to new owner's wallet
    const oldInv = this.settlements.get(islandId);
    const lootGoods: Record<number, number> = {};
    if (oldInv) {
      for (const [k, v] of Object.entries(oldInv.toSnapshot())) {
        const resId = Number(k);
        if (resId !== RES.GOLD && v > 0) {
          const kept = Math.max(1, Math.floor(v * 0.5));
          lootGoods[resId] = kept;
        }
      }
    }
    const newWallet = this.getWallet(newOwnerId) ?? this.wallet;
    const cap = this.computeIslandStorageLimit(islandId);
    this.settlements.set(islandId, new SettlementInventory(newWallet, lootGoods, cap));
    this.settlementOwners.set(islandId, newOwnerId);
    this.settledIslands.add(islandId);

    // Stop conquering faction's ships & ground units from attacking their newly captured buildings
    for (const ship of this.ships.values()) {
      if (ship.ownerId === newOwnerId && capturedIds.has(ship.attackTargetBuildingId)) {
        ship.attackTargetBuildingId = 0;
      }
    }
    for (const u of this.groundUnits.values()) {
      if (u.ownerId === newOwnerId && capturedIds.has(u.targetBuildingId)) {
        u.targetBuildingId = 0;
      }
    }

    if (newOwnerId === HUMAN_PLAYER_ID) {
      this.islandsConquered++;
      this.activeIslandId = islandId;
      this.syncActiveResources();
    }

    const oldName = WORLD_FACTIONS.find((f) => f.id === oldOwnerId)?.name ?? `Partei ${oldOwnerId}`;
    const newName = WORLD_FACTIONS.find((f) => f.id === newOwnerId)?.name ?? `Partei ${newOwnerId}`;
    const headline =
      newOwnerId === HUMAN_PLAYER_ID
        ? `🏴 Insel #${islandId} erobert! Kontor & ${capturedCount} Gebäude von ${oldName} übernommen (+50% Vorräte).`
        : `🏴 ${newName} hat Insel #${islandId} (${capturedCount} Gebäude) von ${oldName} erobert!`;
    this.diplomacy.pushEvent(this.loop.getTick(), headline, {
      kind: newOwnerId === HUMAN_PLAYER_ID ? 'success' : 'danger',
      x: warehouseInst.x,
      y: warehouseInst.y,
    });
    this.pendingSoundCues.push({
      key: newOwnerId === HUMAN_PLAYER_ID ? 'events_new_settlement' : 'events_scenario_lose',
      x: warehouseInst.x,
      y: warehouseInst.y,
    });
    this.refreshEconomyStats();
    return true;
  }

  private updateNeighborRoads(cx: number, cy: number, skipId: number, diff: MutationDiff): void {
    const seen = new Set<number>();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.grid.isRoad(nx, ny)) continue;
        const nid = this.grid.getBuildingIdAt(nx, ny);
        if (nid <= 0 || nid === skipId || seen.has(nid)) continue;
        seen.add(nid);
        const neighbor = this.buildings.get(nid);
        if (!neighbor) continue;
        const nextAction = computeRoadAction(nx, ny, (tx, ty) => this.grid.isRoad(tx, ty));
        if (neighbor.action !== nextAction) {
          neighbor.action = nextAction;
          diff.updatedBuildings.push({ ...neighbor });
        }
      }
    }
  }

  private claimSettlementRadius(
    gx: number,
    gy: number,
    sizeX: number,
    sizeY: number,
    radius: number,
    islandId: number,
    ownerId: number,
    diff: MutationDiff,
  ): void {
    const rSq = radius * radius;
    for (let ty = gy - radius; ty <= gy + sizeY - 1 + radius; ty++) {
      for (let tx = gx - radius; tx <= gx + sizeX - 1 + radius; tx++) {
        if (this.grid.getIslandId(tx, ty) !== islandId) continue;
        const cx = Math.max(gx, Math.min(tx, gx + sizeX - 1));
        const cy = Math.max(gy, Math.min(ty, gy + sizeY - 1));
        if ((tx - cx) * (tx - cx) + (ty - cy) * (ty - cy) > rSq) continue;
        const idx = this.grid.indexOf(tx, ty);
        if ((this.grid.settlementOwner[idx] ?? -1) === -1) {
          this.grid.settlementOwner[idx] = ownerId;
          diff.claimedTiles.push([tx, ty]);
        }
      }
    }
  }
}
