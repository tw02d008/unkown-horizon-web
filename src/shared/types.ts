export interface ResourceDef {
  id: number;
  name: string;
  value: number | null;
  tradeable: boolean;
  shownInInventory: boolean;
}

export interface TierDef {
  level: number;
  name: string;
  taxIncome: number;
  inhabitantsMax: number;
}

export interface ProductionLineDef {
  id: string;
  time: number;
  produces: Array<[number, number]>;
  consumes: Array<[number, number]>;
  level?: number[];
  enabledByDefault?: boolean;
  changesAnimation?: boolean;
}

export interface StorageDef {
  type: 'SettlementStorage' | 'SlotsStorage' | 'PositiveSizedSlotStorage' | 'PositiveTotalNumSlotsStorage';
  slotSizes?: Record<number, number>;
  limit?: number;
  slotNum?: number;
}

export interface ActionSetChoice {
  setId: string;
  weight: number;
}

export interface BuildingDef {
  id: number;
  key: string;
  name: string | Record<number, string>;
  baseclass: string;
  radius: number;
  cost: number;
  costInactive: number;
  sizeX: number;
  sizeY: number;
  inhabitants: number;
  tooltipText: string | null;
  tier: number;
  buildingCosts: Record<number, number>;
  showStatusIcons: boolean;
  translucent: boolean;
  health: number;
  storage: StorageDef | null;
  productionLines: ProductionLineDef[];
  collectors: Record<number, number>;
  fieldBuilder: number | null;
  depositResources: Record<number, { minAmount: number; maxAmount: number }>;
  actionsets: Record<number, ActionSetChoice[]>;
}

export interface UnitDef {
  id: number;
  key: string;
  name: string;
  baseclass: string;
  radius: number;
  velocity: number;
  health: number;
  storage: StorageDef | null;
  actionsets: Record<number, ActionSetChoice[]>;
}

export interface AnimSequence {
  durationMs: number;
  frames: string[];
}

export type ActionSetMap = Record<string, Record<string, Record<number, AnimSequence>>>;
export type TileSetMap = Record<string, Record<string, Record<number, AnimSequence>>>;

export interface BuildMenuGroup {
  title: string;
  buildings: number[];
}

export interface BuildMenuTab {
  id: string;
  icon: string;
  headline?: string;
  helptext?: string;
  groups: BuildMenuGroup[];
}

export interface BalanceData {
  values: Record<string, number>;
  startResources: Record<number, number>;
  playerStartRes: Record<number, number>;
  storageBuildingCapacity: Record<number, number>;
}

export interface GameData {
  version: string;
  resources: Record<number, ResourceDef>;
  tiers: TierDef[];
  tileSets: Record<number, string[]>;
  groundClasses: Record<number, string[]>;
  relatedBuildings: Array<{ building: number; relatedBuilding: number; showInMenu: boolean }>;
  balance: BalanceData;
  buildings: Record<number, BuildingDef>;
  units: Record<number, UnitDef>;
  buildMenuPerTier: BuildMenuTab[];
  buildMenuPerType: BuildMenuTab[];
  actionSetIndex: ActionSetMap;
  tileSetIndex: TileSetMap;
}

/** Compact tuple: [x, y, groundId, actionId, rotation, islandId] */
export type MapTileTuple = [number, number, number, string, number, number];

export interface IslandInfo {
  id: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  tileCount: number;
}

export interface MapData {
  id: string;
  name: string;
  properties: Record<string, string>;
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    width: number;
    height: number;
  };
  islands: IslandInfo[];
  tiles: MapTileTuple[];
}

export interface MapIndexEntry {
  id: string;
  name: string;
  file: string;
  width: number;
  height: number;
  tileCount: number;
  islandCount: number;
  properties: Record<string, string>;
}

export interface AtlasManifest {
  version: string;
  categories: Record<string, string[]>;
}

export type DifficultyLevel = 'relaxed' | 'normal' | 'hard';
export type ArmyStance = 'defend' | 'attack' | 'hold';
export type RandomMapSize = 'small' | 'medium' | 'large';
export type RandomMapRichness = 'scarce' | 'normal' | 'rich';
export type StartResourcesPreset = 'scarce' | 'standard' | 'abundant';

export interface RandomMapConfig {
  readonly seed: number;
  readonly size: RandomMapSize;
  readonly islandCount?: number;
  readonly richness?: RandomMapRichness;
}

export interface MatchSettings {
  readonly aiCount: 0 | 1 | 2;
  readonly enablePirates: boolean;
  readonly enableDisasters: boolean;
  readonly enableFogOfWar?: boolean;
  readonly startResources: StartResourcesPreset;
  readonly randomMapConfig?: RandomMapConfig;
  readonly coopTeamMode?: boolean;
}

export interface EmbarkedSoldierData {
  readonly id: number;
  readonly name: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly unitTypeId: number;
}

export interface BuildingInstanceData {
  readonly id: number;
  readonly buildingId: number;
  readonly x: number;
  readonly y: number;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly rotation: number;
  actionSetId: string;
  action: string;
  level: number;
  ownerId: number;
  hp?: number;
  maxHp?: number;
  underConstruction?: boolean;
  constructionProgress?: number;
  paused?: boolean;
  regrowing?: boolean;
}

export interface WarehouseTradeOffer {
  mode: 'none' | 'buy' | 'sell';
  limit: number;
}

export interface WarehouseInfo {
  readonly id: number;
  readonly ownerId: number;
  readonly islandId: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly level?: number;
  readonly resources?: Record<number, number>;
  tradeOffers?: Record<number, WarehouseTradeOffer>;
}

export type DiplomaticStance = 'war' | 'neutral' | 'trade' | 'alliance';
export type FactionKind = 'human' | 'ai' | 'trader' | 'pirate';

export interface DiplomaticRelationRecord {
  factionA: number;
  factionB: number;
  stance: DiplomaticStance;
  reputation: number;
}

export interface DiplomacyEntry {
  readonly factionId: number;
  readonly name: string;
  readonly kind: FactionKind;
  readonly stanceWithPlayer: DiplomaticStance;
  readonly reputation: number;
  readonly gold: number;
  readonly inhabitants: number;
  readonly islands: number;
  readonly personality?: 'mercantile' | 'martial';
}

export type DiplomaticProposalKind = 'trade' | 'alliance' | 'peace' | 'tribute_demand';

export interface DiplomaticProposal {
  readonly id: number;
  readonly fromFactionId: number;
  readonly fromFactionName: string;
  readonly toFactionId?: number;
  readonly kind: DiplomaticProposalKind;
  readonly goldAmount: number;
  readonly message: string;
  readonly createdTick: number;
  readonly expiresTick: number;
}

export type EventSeverity = 'info' | 'warn' | 'danger' | 'success';

export interface DiplomaticEvent {
  readonly tick: number;
  readonly text: string;
  readonly kind?: EventSeverity;
  readonly x?: number;
  readonly y?: number;
}

export interface SavedAiState {
  factionId?: number;
  personality?: 'mercantile' | 'martial';
  gold: number;
  decisionCooldown: number;
  targetIslandId: number;
  lastBuildTick: number;
  lastOfferTick?: number;
  lastShipBuildTick?: number;
}

export interface SavedDiplomacyState {
  relations: DiplomaticRelationRecord[];
  proposals?: DiplomaticProposal[];
  nextProposalId?: number;
}

export interface TradeRouteResourceOrder {
  resourceId: number;
  mode: 'load' | 'unload';
  amount: number;
}

export interface TradeRouteStop {
  warehouseId: number;
  resourceId: number;
  mode: 'load' | 'unload';
  amount: number;
  orders?: TradeRouteResourceOrder[];
  waitUntilFull?: boolean;
}

export interface TradeRouteConfig {
  enabled: boolean;
  stops: TradeRouteStop[];
}

export interface ShipTradePartnerInfo {
  readonly kind: 'trader' | 'ai';
  readonly partnerId: number;
  readonly factionId: number;
  readonly name: string;
  readonly stance: DiplomaticStance;
  readonly stock: Record<number, number>;
  readonly buyPrices: Record<number, number>;
  readonly sellPrices: Record<number, number>;
}

export type BuildingStatusBadgeKind =
  | 'no_road'
  | 'missing_input'
  | 'storage_full'
  | 'paused'
  | 'upgrade_ready'
  | 'fire'
  | 'plague';

export interface BuildingStatusBadge {
  readonly buildingId: number;
  readonly x: number;
  readonly y: number;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly kind: BuildingStatusBadgeKind;
}

export interface ShipSummary {
  readonly id: number;
  readonly ownerId: number;
  readonly unitTypeId: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly state: string;
  readonly capacity: number;
  readonly cargo: Record<number, number>;
  readonly nearWarehouseId?: number;
  readonly nearWarehouseName?: string;
  readonly nearTradePartner?: ShipTradePartnerInfo;
  readonly tradeRoute: TradeRouteConfig | null;
  readonly escortShipId?: number | null;
  readonly patrolActive?: boolean;
  readonly repairing?: boolean;
  readonly repairProgress?: number;
  readonly embarkedCount?: number;
  readonly troopCapacity?: number;
  readonly equippedItemId?: import('./expansion').ExpansionItemId | null;
  readonly onExpedition?: boolean;
}

export interface GroundUnitSummary {
  readonly id: number;
  readonly ownerId: number;
  readonly unitTypeId: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly state: string;
}

export interface SavedGroundUnitState {
  id: number;
  ownerId: number;
  unitTypeId: number;
  name: string;
  x: number;
  y: number;
  facingDeg: number;
  state: 'IDLE' | 'MARCHING' | 'FIGHTING';
  actionCode: number;
  hp: number;
  maxHp: number;
  attackCooldown: number;
  isAttackingTicks: number;
  targetUnitId: number;
  targetBuildingId: number;
  path: Array<[number, number]>;
  pathIndex: number;
  stepFromX: number;
  stepFromY: number;
  stepToX: number;
  stepToY: number;
  stepProgress: number;
  stepDuration: number;
}

export interface ProjectileView {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly arcHeight: number;
}

export interface FlotsamView {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly gold: number;
  readonly cargo: Record<number, number>;
}

export interface SavedProjectileState {
  id: number;
  sourceOwnerId: number;
  targetShipId: number;
  targetKind?: 'ship' | 'building' | 'unit';
  targetBuildingId?: number;
  targetUnitId?: number;
  fromGroundUnit?: boolean;
  startX: number;
  startY: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  progress: number;
  durationTicks: number;
  damage: number;
}

export interface AudioManifest {
  version: string;
  music: {
    calm: string[];
    combat: string[];
    menu: string[];
  };
  sounds: Record<string, string>;
}

export interface ScenarioConditionDef {
  type: string;
  arguments: Array<number | string>;
}

export interface ScenarioLogbookPage {
  headline: string;
  message: string;
  task: string;
  paragraphs: string[];
}

export interface ScenarioActionDef {
  type: 'logbook' | 'set_var' | 'win' | 'lose';
  page?: ScenarioLogbookPage;
  varName?: string;
  varValue?: number;
}

export interface ScenarioEventDef {
  id: string;
  conditions: ScenarioConditionDef[];
  actions: ScenarioActionDef[];
}

export interface ScenarioDef {
  id: string;
  name: string;
  description: string;
  difficulty: string;
  mapId: string;
  events: ScenarioEventDef[];
}

export interface ScenarioIndexEntry {
  id: string;
  name: string;
  difficulty: string;
  mapId: string;
  file: string;
  description: string;
}

export interface ScenarioProgressView {
  scenarioId: string;
  scenarioName: string;
  status: 'freeplay' | 'active' | 'won' | 'lost';
  currentHeadline: string;
  currentTask: string;
  logEntries: Array<{ tick: number; headline: string; message: string; task: string }>;
}

export interface SavedScenarioState {
  scenarioId: string;
  scenarioName: string;
  status: 'freeplay' | 'active' | 'won' | 'lost';
  vars: Record<string, number>;
  firedEventIds: string[];
  entries: Array<{ tick: number; headline: string; message: string; task: string }>;
  currentHeadline: string;
  currentTask: string;
}

export interface BottleneckWarning {
  readonly buildingId: number;
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly reason: 'NO_ROAD' | 'MISSING_INPUT' | 'STORAGE_FULL';
  readonly missingResId?: number;
}

export interface ResourceFlowEntry {
  readonly resId: number;
  readonly stock: number;
  readonly productionPerMin: number;
  readonly residentDemandPerMin: number;
  readonly industryDemandPerMin: number;
  readonly totalDemandPerMin: number;
  readonly netPerMin: number;
  readonly producerCount: number;
  readonly activeProducerCount: number;
}

export interface PopulationOverview {
  readonly totalInhabitants: number;
  readonly maxInhabitants: number;
  readonly houseCount: number;
  readonly avgHappiness: number;
  readonly housesWithFood: number;
  readonly housesWithCommunity: number;
  readonly foodDemandPerMin: number;
  readonly foodProductionPerMin: number;
  readonly unlockedTier: number;
}

export interface WaitingProducerInfo {
  readonly buildingId: number;
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly resId: number;
  readonly amount: number;
  readonly waitSeconds: number;
  readonly cartEnRoute: boolean;
}

export interface LogisticsOverview {
  readonly totalCarts: number;
  readonly busyCarts: number;
  readonly utilizationPct: number;
  readonly waitingProducers: number;
  readonly currentMaxWaitSec: number;
  readonly avgPickupWaitSec: number;
  readonly completedPickups: number;
  readonly status: 'ok' | 'busy' | 'congested';
  readonly topWaiting: WaitingProducerInfo[];
}

export interface StatsHistoryPoint {
  readonly tick: number;
  readonly gold: number;
  readonly inhabitants: number;
  readonly netBalance: number;
  readonly militaryPower: number;
}

export interface EconomyStats {
  readonly incomePerMin: number;
  readonly upkeepPerMin: number;
  readonly netBalancePerMin: number;
  readonly buildingCount: number;
  readonly activeProducers: number;
  readonly bottlenecks: BottleneckWarning[];
  readonly resourceFlows?: ResourceFlowEntry[];
  readonly population?: PopulationOverview;
  readonly logistics?: LogisticsOverview;
  readonly buildingCounts?: Record<number, number>;
  readonly difficulty?: DifficultyLevel;
  readonly taxRate?: number;
  readonly upgradesLocked?: boolean;
  readonly storageLimit?: number;
  readonly soldierUpkeepPerMin?: number;
  readonly armyStance?: ArmyStance;
  readonly history?: StatsHistoryPoint[];
  readonly piratesSunk?: number;
}

export interface ResidentialNeedItem {
  readonly label: string;
  readonly satisfied: boolean;
  readonly detail?: string;
}

export interface ResidentialInspectorDetails {
  readonly happinessDeltaPerSec: number;
  readonly hasRoad: boolean;
  readonly maxInhabitants: number;
  readonly needs: ResidentialNeedItem[];
  readonly upgradeHint: string;
  readonly taxIncomePerMin?: number;
}

export interface StorageHubInspectorInfo {
  readonly marketCarts: number;
  readonly busyCarts?: number;
  readonly cartTasks?: string[];
  readonly avgPickupWaitSec?: number;
  readonly waitingProducers?: number;
  readonly sharedInventory: Record<number, number>;
  readonly note: string;
  readonly storageLimit?: number;
}

export interface BuildingSlotEntry {
  readonly resId: number;
  readonly amount: number;
  readonly limit: number;
  readonly role: 'input' | 'output';
}

export interface ProductionInspectorDetails {
  readonly status: 'producing' | 'waiting_input' | 'storage_full' | 'no_road' | 'paused' | 'depleted' | 'idle';
  readonly statusLabel: string;
  readonly cycleSeconds: number;
  readonly remainingSeconds: number;
  readonly ratePerMin: number;
  readonly utilizationPct: number;
  readonly inputWaitSeconds: number;
  readonly avgInputWaitSeconds: number;
  readonly outputWaitSeconds: number;
  readonly avgPickupWaitSeconds: number;
  readonly pickupSamples: number;
  readonly cartEnRoute: boolean;
  readonly missingResId?: number;
  readonly slots: BuildingSlotEntry[];
  readonly recipeText: string;
  readonly depositRemaining?: number;
  readonly depositMax?: number;
}

export interface BuildingUpgradeInfo {
  readonly nextLevel: number;
  readonly label: string;
  readonly costs: Record<number, number>;
  readonly benefitText: string;
  readonly canAfford: boolean;
  readonly requiredTier?: number;
}

export interface ServiceInspectorDetails {
  readonly coveredHouses: number;
  readonly radius: number;
  readonly note: string;
}

export interface InspectorRadiusInfo {
  readonly radius: number;
  readonly kind: 'territory' | 'harvest' | 'service' | 'combat';
  readonly label: string;
  readonly siblingCount: number;
}

export interface BuildingInspectorInfo {
  readonly id: number;
  readonly buildingId: number;
  readonly name: string;
  readonly level: number;
  readonly x: number;
  readonly y: number;
  readonly inhabitants: number;
  readonly happiness: number;
  readonly producing: boolean;
  readonly progressRatio: number;
  readonly storage: Record<number, number>;
  readonly ownerId: number;
  readonly ownerName?: string;
  readonly ownerKind?: 'player' | 'ai' | 'trader' | 'pirate' | 'nature';
  readonly diplomaticStance?: DiplomaticStance;
  readonly isForeign?: boolean;
  readonly onFire: boolean;
  readonly plagued: boolean;
  readonly hp: number;
  readonly maxHp: number;
  readonly upkeepPerMin?: number;
  readonly upkeepInactivePerMin?: number;
  readonly repairing?: boolean;
  readonly repairProgress?: number;
  readonly paused?: boolean;
  readonly canPause?: boolean;
  readonly underConstruction?: boolean;
  readonly constructionProgress?: number;
  readonly constructionSecondsLeft?: number;
  readonly radiusInfo?: InspectorRadiusInfo;
  readonly residentialDetails?: ResidentialInspectorDetails;
  readonly hubInfo?: StorageHubInspectorInfo;
  readonly productionDetails?: ProductionInspectorDetails;
  readonly serviceDetails?: ServiceInspectorDetails;
  readonly upgradeInfo?: BuildingUpgradeInfo;
  readonly islandFertilities?: string[];
  readonly warehouseName?: string;
  readonly islandId?: number;
}

export interface SoundEventCue {
  readonly key: string;
  readonly x: number;
  readonly y: number;
}

export interface SavedFlotsamState {
  id: number;
  x: number;
  y: number;
  gold: number;
  cargo: Record<number, number>;
  ttlTicks: number;
}

export interface ActiveFireInfo {
  readonly buildingId: number;
  readonly x: number;
  readonly y: number;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly ticksRemaining: number;
}

export interface SavedEconBuildingState {
  id: number;
  progressTicks: number;
  totalTicks: number;
  producing: boolean;
  activeLineIndex: number;
  storage: Record<number, number>;
  happiness: number;
  inhabitants: number;
  foodTicksLeft: number;
  needTicksLeft: Record<number, number>;
  communitySatisfied: boolean;
  taxTicks: number;
  onFire: boolean;
  fireTicksRemaining: number;
  diseaseTicksRemaining: number;
  repairing?: boolean;
  repairTicksLeft?: number;
  repairTotalTicks?: number;
  repairStartHp?: number;
  paused?: boolean;
  underConstruction?: boolean;
  buildTicksLeft?: number;
  buildTotalTicks?: number;
  depositRemaining?: number;
  depositMax?: number;
  woodRemaining?: number;
  regrowTicksLeft?: number;
}

export interface SavedCollectorState {
  id: number;
  unitTypeId: number;
  homeBuildingId: number;
  x: number;
  y: number;
  capacity: number;
  state: 'IDLE' | 'MOVE_TO_TARGET' | 'WORK_AT_TARGET' | 'MOVE_HOME';
  waitTicksLeft: number;
  workTicksLeft: number;
  targetBuildingId: number;
  targetTileX?: number;
  targetTileY?: number;
  carryResource: number;
  carryAmount: number;
  requestedResId: number;
  facingDeg: number;
  actionCode: number;
  path: Array<[number, number]>;
  pathIndex: number;
  stepFromX: number;
  stepFromY: number;
  stepToX: number;
  stepToY: number;
  stepProgress: number;
  stepDuration: number;
}

export interface SavedShipState {
  id: number;
  ownerId?: number;
  unitTypeId?: number;
  name: string;
  x: number;
  y: number;
  facingDeg: number;
  state: 'IDLE' | 'SAILING' | 'TRADING';
  actionCode: number;
  cargo: Record<number, number>;
  embarkedSoldiers?: EmbarkedSoldierData[];
  tradeRoute: TradeRouteConfig | null;
  routeStopIndex: number;
  tradeWaitTicks: number;
  escortShipId?: number | null;
  patrolOrigin?: { x: number; y: number } | null;
  patrolTarget?: { x: number; y: number } | null;
  patrolGoingToTarget?: boolean;
  patrolWaypoints?: Array<[number, number]>;
  patrolIndex?: number;
  raidCooldown?: number;
  hp?: number;
  maxHp?: number;
  attackCooldown?: number;
  isFiringTicks?: number;
  attackTargetShipId?: number;
  attackTargetBuildingId?: number;
  repairing?: boolean;
  repairTicksLeft?: number;
  repairTotalTicks?: number;
  repairStartHp?: number;
  path: Array<[number, number]>;
  pathIndex: number;
  stepFromX: number;
  stepFromY: number;
  stepToX: number;
  stepToY: number;
  stepProgress: number;
  stepDuration: number;
  equippedItemId?: import('./expansion').ExpansionItemId | null;
  onExpedition?: boolean;
}

export type SideQuestKind = 'deliver_goods' | 'sink_pirates' | 'build_structure' | 'reach_population';
export type SideQuestStatus = 'offered' | 'active';
export type SideQuestGiverKind = 'trader' | 'ai' | 'governor';

export interface SideQuestView {
  readonly id: number;
  readonly kind: SideQuestKind;
  readonly status: SideQuestStatus;
  readonly giverKind: SideQuestGiverKind;
  readonly giverFactionId: number;
  readonly giverName: string;
  readonly title: string;
  readonly description: string;
  readonly targetResourceId?: number;
  readonly targetBuildingId?: number;
  readonly targetAmount: number;
  readonly currentAmount: number;
  readonly rewardGold: number;
  readonly rewardReputation: number;
  readonly rewardResourceId?: number;
  readonly rewardResourceAmount?: number;
  readonly remainingTicks: number;
  readonly totalTicks: number;
  readonly canDeliver: boolean;
}

export interface SavedSideQuestRecord {
  id: number;
  kind: SideQuestKind;
  status: SideQuestStatus;
  giverKind: SideQuestGiverKind;
  giverFactionId: number;
  giverName: string;
  title: string;
  description: string;
  targetResourceId?: number;
  targetBuildingId?: number;
  targetAmount: number;
  baselineValue: number;
  rewardGold: number;
  rewardReputation: number;
  rewardResourceId?: number;
  rewardResourceAmount?: number;
  createdTick: number;
  expiresTick: number;
}

export interface SavedQuestManagerState {
  quests: SavedSideQuestRecord[];
  nextQuestId: number;
  nextSpawnTick: number;
  completedCount: number;
}

export type VictoryKind = 'metropolis' | 'domination' | 'trade_empire' | 'scenario_win' | 'scenario_loss' | 'defeat';

export interface VictoryStatsSummary {
  readonly elapsedSeconds: number;
  readonly inhabitants: number;
  readonly highestTier: number;
  readonly islandsOwned: number;
  readonly buildingsCount: number;
  readonly gold: number;
  readonly questsCompleted: number;
  readonly piratesSunk: number;
  readonly islandsConquered: number;
}

export interface VictoryInfo {
  readonly kind: VictoryKind;
  readonly isVictory: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly achievedTick: number;
  readonly acknowledged: boolean;
  readonly stats: VictoryStatsSummary;
}

export interface VictoryGoalProgress {
  readonly id: 'metropolis' | 'domination' | 'trade_empire';
  readonly icon: string;
  readonly label: string;
  readonly detail: string;
  readonly progress: number;
  readonly achieved: boolean;
}

export interface SavedVictoryState {
  victory: VictoryInfo | null;
  piratesSunk: number;
  islandsConquered: number;
  hadPlayerWarehouse: boolean;
  hadAiWarehouse: boolean;
}

export interface SaveGameSnapshot {
  version: 1;
  savedAtIso?: string;
  mapId: string;
  seed: number;
  prngState: number;
  tick: number;
  paused: boolean;
  activeIslandId: number;
  nextInstanceId: number;
  nextShipId: number;
  nextCollectorId: number;
  walletGold: number;
  settledIslands: number[];
  settlements: Array<{ islandId: number; resources: Record<number, number> }>;
  warehouses: WarehouseInfo[];
  claimedTiles: Array<[number, number]>;
  buildings: BuildingInstanceData[];
  econStates: SavedEconBuildingState[];
  collectors: SavedCollectorState[];
  ships: SavedShipState[];
  disasterCheckCounter: number;
  plagueCheckCounter?: number;
  diplomacy?: SavedDiplomacyState;
  aiState?: SavedAiState;
  aiStates?: SavedAiState[];
  settlementOwners?: Array<{ islandId: number; ownerId: number }>;
  projectiles?: SavedProjectileState[];
  flotsam?: SavedFlotsamState[];
  towerCooldowns?: Array<{ buildingId: number; cooldown: number }>;
  nextProjectileId?: number;
  nextFlotsamId?: number;
  groundUnits?: SavedGroundUnitState[];
  nextGroundUnitId?: number;
  scenarioState?: SavedScenarioState;
  questState?: SavedQuestManagerState;
  victoryState?: SavedVictoryState;
  unlockedTier?: number;
  enforceTierUnlocks?: boolean;
  difficulty?: DifficultyLevel;
  taxRate?: number;
  upgradesLocked?: boolean;
  armyStance?: ArmyStance;
  enableConstructionSites?: boolean;
  enforceStorageLimits?: boolean;
  enforceFertilities?: boolean;
  enableFiniteDeposits?: boolean;
  enableTreeRegrowth?: boolean;
  matchSettings?: MatchSettings;
  fogOfWar?: import('./fogOfWar').FogOfWarSnapshot;
  statsHistory?: StatsHistoryPoint[];
  islandNames?: Record<number, string>;
  humanPlayers?: import('../sim/world/PlayerState').SavedHumanPlayerState[];
  upkeepTickCounter?: number;
  wind?: import('./expansion').SavedWindState;
  islandSpecializations?: Record<number, import('./expansion').IslandSpecializationId>;
  expeditions?: import('./expansion').SavedExpeditionManagerState;
  worldEvent?: import('./worldEvents').SavedWorldEventState;
}

export type BuildRejectionReason =
  | 'NO_ISLAND'
  | 'UNFIT_TILE'
  | 'NO_COAST'
  | 'NO_DEPOSIT'
  | 'NO_SETTLEMENT'
  | 'ISLAND_ALREADY_SETTLED'
  | 'ONLY_NEAR_SHIP'
  | 'NO_BOAT_BUILDER'
  | 'BLOCKED'
  | 'INSUFFICIENT_RESOURCES'
  | 'TIER_LOCKED'
  | 'INFERTILE_ISLAND'
  | 'UNKNOWN_BUILDING'
  | 'NOT_TEARABLE';

export type MainToSimMessage =
  | {
      type: 'INIT';
      seed: number;
      mapData: MapData;
      gameData: GameData;
      scenario?: ScenarioDef | null;
      enforceTierUnlocks?: boolean;
      difficulty?: DifficultyLevel;
      enableConstructionSites?: boolean;
      enforceStorageLimits?: boolean;
      enforceFertilities?: boolean;
      enableFiniteDeposits?: boolean;
      enableTreeRegrowth?: boolean;
      matchSettings?: MatchSettings;
    }
  | { type: 'SET_SCENARIO'; scenario: ScenarioDef | null }
  | { type: 'ACCEPT_QUEST'; questId: number }
  | { type: 'DECLINE_QUEST'; questId: number }
  | { type: 'DELIVER_QUEST'; questId: number }
  | { type: 'ACKNOWLEDGE_VICTORY' }
  | { type: 'INSPECT_BUILDING'; buildingInstanceId: number | null }
  | { type: 'PLACE_BUILDING'; buildingId: number; x: number; y: number; rotation: number }
  | { type: 'MOVE_BUILDING'; buildingInstanceId: number; targetX: number; targetY: number; rotation: number }
  | { type: 'RENAME_ISLAND'; islandId: number; name: string }
  | { type: 'RENAME_WAREHOUSE'; warehouseId: number; name: string }
  | {
      type: 'PLACE_ROAD_LINE';
      startX: number;
      startY: number;
      endX: number;
      endY: number;
      clockwise: boolean;
      roadBuildingId?: number;
    }
  | { type: 'UPGRADE_BUILDING'; buildingInstanceId: number }
  | { type: 'UPGRADE_ALL_HOUSES'; islandId?: number }
  | { type: 'DEMOLISH'; x: number; y: number }
  | { type: 'FIND_ROAD_PATH'; startX: number; startY: number; endX: number; endY: number }
  | { type: 'MOVE_SHIP'; shipId: number; targetX: number; targetY: number }
  | { type: 'BUILD_SHIP'; boatBuilderId: number; unitTypeId?: number }
  | { type: 'REPAIR_SHIP'; shipId: number }
  | { type: 'SET_SHIP_ESCORT'; shipId: number; targetShipId: number | null }
  | { type: 'SET_SHIP_PATROL'; shipId: number; targetX?: number; targetY?: number }
  | { type: 'ATTACK_SHIP'; attackerShipId: number; targetShipId: number }
  | { type: 'ATTACK_BUILDING'; attackerShipId: number; targetBuildingId: number }
  | { type: 'REPAIR_BUILDING'; buildingInstanceId: number }
  | { type: 'TOGGLE_BUILDING_PAUSE'; buildingInstanceId: number }
  | { type: 'SET_TAX_RATE'; taxRate: number }
  | { type: 'SET_UPGRADE_LOCK'; locked: boolean }
  | { type: 'SET_ARMY_STANCE'; stance: ArmyStance }
  | {
      type: 'COMMAND_ALL_SOLDIERS';
      targetX: number;
      targetY: number;
      islandId?: number;
      targetUnitId?: number;
      targetBuildingId?: number;
    }
  | { type: 'EMBARK_SOLDIERS'; shipId: number }
  | { type: 'DISEMBARK_SOLDIERS'; shipId: number }
  | {
      type: 'TRANSFER_SHIP_CARGO';
      shipId: number;
      warehouseId: number;
      resourceId: number;
      /** Positive = load from warehouse onto ship, negative = unload from ship into warehouse. */
      amount: number;
    }
  | {
      type: 'TRADE_SHIP_WITH_PARTNER';
      shipId: number;
      partnerKind: 'trader' | 'ai';
      partnerId: number;
      resourceId: number;
      /** Positive = buy onto ship, negative = sell from ship (resourceId=0 sells all cargo). */
      amount: number;
    }
  | { type: 'RECRUIT_SOLDIER'; barracksId: number; unitTypeId?: number }
  | { type: 'MOVE_GROUND_UNIT'; unitId: number; targetX: number; targetY: number }
  | { type: 'ATTACK_GROUND_TARGET'; attackerUnitId: number; targetUnitId?: number; targetBuildingId?: number }
  | { type: 'SET_TRADE_ROUTE'; shipId: number; route: TradeRouteConfig }
  | {
      type: 'SET_WAREHOUSE_TRADE';
      warehouseId: number;
      resourceId: number;
      mode: 'none' | 'buy' | 'sell';
      limit: number;
    }
  | { type: 'SELECT_SETTLEMENT'; islandId: number }
  | { type: 'SET_SPEED'; multiplier: number }
  | { type: 'PAUSE'; paused: boolean }
  | { type: 'EXPORT_SAVE'; requestId: number; mapId: string }
  | { type: 'IMPORT_SAVE'; snapshot: SaveGameSnapshot; mapData: MapData; gameData: GameData }
  | { type: 'TRIGGER_FIRE'; buildingInstanceId?: number }
  | { type: 'TRIGGER_PLAGUE'; buildingInstanceId?: number }
  | {
      type: 'SET_DIPLOMACY';
      factionId: number;
      action: 'war' | 'neutral' | 'trade' | 'alliance' | 'tribute';
    }
  | {
      type: 'RESPOND_DIPLOMACY_PROPOSAL';
      proposalId: number;
      accept: boolean;
    }
  | {
      type: 'INIT_MULTIPLAYER';
      seed: number;
      mapData: MapData;
      gameData: GameData;
      humanPlayers: import('../sim/world/PlayerState').HumanPlayerInit[];
      localPlayerId: number;
      enforceTierUnlocks?: boolean;
      difficulty?: DifficultyLevel;
      enableConstructionSites?: boolean;
      enforceStorageLimits?: boolean;
      enforceFertilities?: boolean;
      enableFiniteDeposits?: boolean;
      enableTreeRegrowth?: boolean;
      matchSettings?: MatchSettings;
    }
  | {
      type: 'STEP_LOCKSTEP_TURN';
      turn: number;
      batches: import('./multiplayer').LockstepTurnBatch[];
      ticksPerTurn: number;
    }
  | {
      type: 'REQUEST_MP_SNAPSHOT';
      targetPeerId: string;
      turn: number;
      mapId: string;
    }
  | {
      type: 'SET_ISLAND_SPECIALIZATION';
      islandId: number;
      specialization: import('./expansion').IslandSpecializationId;
    }
  | {
      type: 'START_EXPEDITION';
      shipId: number;
      kind: import('./expansion').ExpeditionKind;
    }
  | {
      type: 'RESOLVE_EXPEDITION_CHOICE';
      expeditionId: number;
      choiceIndex: 0 | 1;
    }
  | {
      type: 'EQUIP_SHIP_ITEM';
      shipId: number;
      itemId: import('./expansion').ExpansionItemId | null;
    }
  | {
      type: 'EQUIP_ISLAND_ITEM';
      islandId: number;
      itemId: import('./expansion').ExpansionItemId | null;
    }
  | {
      type: 'APPLY_MP_SNAPSHOT';
      snapshot: SaveGameSnapshot;
      mapData: MapData;
      gameData: GameData;
      localPlayerId: number;
      turn?: number;
    };

export type SimToMainMessage =
  | {
      type: 'READY';
      tick: number;
      resources: Record<number, number>;
      activeIslandId: number;
      inhabitants: number;
      pioneers: number;
      tierCounts: Record<number, number>;
      unlockedTier?: number;
      activeFires: ActiveFireInfo[];
      activePlagues?: ActiveFireInfo[];
      statusBadges?: BuildingStatusBadge[];
      fogOfWar?: import('./fogOfWar').FogOfWarSnapshot;
      buildings: BuildingInstanceData[];
      warehouses: WarehouseInfo[];
      ships: ShipSummary[];
      groundUnits?: GroundUnitSummary[];
      settlementCount: number;
      diplomacy: DiplomacyEntry[];
      diplomaticEvents: DiplomaticEvent[];
      diplomaticProposals?: DiplomaticProposal[];
      islandFertilities?: Record<number, string[]>;
      islandNames?: Record<number, string>;
      islandSpecializations?: Record<number, import('./expansion').IslandSpecializationId>;
      islandItems?: Record<number, import('./expansion').ExpansionItemId>;
      wind?: import('./expansion').WindState;
      worldEvent?: import('./worldEvents').ActiveWorldEventView | null;
      expeditions?: import('./expansion').ActiveExpeditionView[];
      ownedItems?: import('./expansion').OwnedItemEntry[];
      projectiles: ProjectileView[];
      flotsam: FlotsamView[];
      economyStats: EconomyStats;
      scenarioProgress: ScenarioProgressView;
      quests?: SideQuestView[];
      completedQuestsCount?: number;
      victoryState?: VictoryInfo | null;
      victoryGoals?: VictoryGoalProgress[];
    }
  | { type: 'TICK_ACK'; tick: number }
  | {
      type: 'UNIT_SNAPSHOT';
      tick: number;
      units: Float32Array;
    }
  | {
      type: 'STATE_DIFF';
      tick: number;
      resources: Record<number, number>;
      activeIslandId: number;
      inhabitants: number;
      pioneers: number;
      tierCounts: Record<number, number>;
      unlockedTier?: number;
      activeFires: ActiveFireInfo[];
      activePlagues?: ActiveFireInfo[];
      statusBadges?: BuildingStatusBadge[];
      revealedFogCells?: number[];
      settlementCount: number;
      warehouses: WarehouseInfo[];
      ships: ShipSummary[];
      groundUnits?: GroundUnitSummary[];
      diplomacy: DiplomacyEntry[];
      diplomaticEvents: DiplomaticEvent[];
      diplomaticProposals?: DiplomaticProposal[];
      islandFertilities?: Record<number, string[]>;
      islandNames?: Record<number, string>;
      islandSpecializations?: Record<number, import('./expansion').IslandSpecializationId>;
      islandItems?: Record<number, import('./expansion').ExpansionItemId>;
      wind?: import('./expansion').WindState;
      worldEvent?: import('./worldEvents').ActiveWorldEventView | null;
      expeditions?: import('./expansion').ActiveExpeditionView[];
      ownedItems?: import('./expansion').OwnedItemEntry[];
      projectiles: ProjectileView[];
      flotsam: FlotsamView[];
      economyStats: EconomyStats;
      scenarioProgress: ScenarioProgressView;
      quests?: SideQuestView[];
      completedQuestsCount?: number;
      victoryState?: VictoryInfo | null;
      victoryGoals?: VictoryGoalProgress[];
      soundCues?: SoundEventCue[];
      addedBuildings: BuildingInstanceData[];
      updatedBuildings: BuildingInstanceData[];
      removedBuildingIds: number[];
      claimedTiles: Array<[number, number]>;
    }
  | { type: 'BUILD_REJECTED'; buildingId: number; reason: BuildRejectionReason }
  | { type: 'PATH_RESULT'; path: Array<[number, number]> | null }
  | { type: 'BUILDING_INSPECTED'; building: BuildingInspectorInfo | null }
  | { type: 'ACTION_NOTICE'; text: string; isError?: boolean }
  | { type: 'SAVE_EXPORTED'; requestId: number; snapshot: SaveGameSnapshot }
  | { type: 'LOAD_FAILED'; reason: string }
  | { type: 'TURN_DONE'; turn: number; tick: number; stateHash: number }
  | { type: 'MP_SNAPSHOT_READY'; targetPeerId: string; turn: number; snapshot: SaveGameSnapshot };
