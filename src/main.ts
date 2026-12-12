import { Application } from 'pixi.js';
import { AudioEngine } from './audio/AudioEngine';
import {
  evaluateAchievements,
  loadUnlockedAchievements,
  saveUnlockedAchievements,
} from './shared/achievements';
import { BUILDINGS, FACTIONS, RES, TIER, UNITS, type CameraRotation } from './shared/constants';
import { getGermanBuildingName, getGermanMapName } from './shared/deNames';
import {
  isAtlasManifest,
  isAudioManifest,
  isGameData,
  isMapData,
  isMapIndex,
  isScenarioDef,
  isScenarioIndex,
} from './shared/guards';
import {
  CAMPAIGN_SCENARIO_ENTRIES,
  CAMPAIGN_SCENARIOS,
  computeCampaignMedal,
  getCampaignChapter,
  getNextCampaignChapter,
  recordCampaignCompletion,
  type CampaignChapterMeta,
} from './shared/campaign';
import { BUILTIN_SCENARIO_ENTRIES, BUILTIN_SCENARIOS } from './shared/customScenarios';
import { getBuildingRadiusInfo, getRequiredBuildingTier, getTierNameDe, TIER_UNLOCK_HINTS_DE } from './shared/progression';
import { generateRandomMap } from './shared/RandomMapGenerator';
import { ensureSyntheticBuildingDefs } from './shared/syntheticBuildings';
import type {
  ActiveFireInfo,
  BuildingInstanceData,
  DifficultyLevel,
  DiplomacyEntry,
  DiplomaticEvent,
  DiplomaticProposal,
  EconomyStats,
  FlotsamView,
  GroundUnitSummary,
  MainToSimMessage,
  MapData,
  MapIndexEntry,
  MatchSettings,
  ProjectileView,
  SaveGameSnapshot,
  ScenarioDef,
  ShipSummary,
  SideQuestView,
  SimToMainMessage,
  VictoryInfo,
  WarehouseInfo,
} from './shared/types';
import { stepCameraRotation, type IsoPoint } from './render/iso/IsoMath';
import { AssetCache } from './render/AssetCache';
import {
  AssetLoader,
  CORE_ATLAS_CATEGORIES,
  DEFERRED_TIER_CATEGORIES,
  detectAssetMemoryProfile,
  getCategoryLabelDe,
} from './render/AssetLoader';
import { BlueprintOverlay, type BlueprintPlan } from './render/BlueprintOverlay';
import { BuildPreview, collectSameTypeRangeCircles } from './render/BuildPreview';
import { CameraController } from './render/CameraController';
import { MapRenderer } from './render/MapRenderer';
import { FogOfWarLayer } from './render/FogOfWarLayer';
import { StatusBadgeOverlay } from './render/StatusBadgeOverlay';
import { TerritoryBorderOverlay } from './render/TerritoryBorderOverlay';
import { FogOfWarGrid } from './shared/fogOfWar';
import { ViewSync } from './render/ViewSync';
import { WorldMirror } from './render/WorldMirror';
import { createRenderLayers } from './render/layers/Layers';
import type { ActiveWorldEventView } from './shared/worldEvents';
import { AtmosphereLayer, type WeatherMoodMode } from './render/layers/AtmosphereLayer';
import { LivingWorldLayer } from './render/layers/LivingWorldLayer';
import { WaterLayer } from './render/layers/WaterLayer';
import { AdvisorBanner } from './ui/AdvisorBanner';
import { BuildMenu, isPlayerBuildableId, type ActiveTool } from './ui/BuildMenu';
import { ControlGroupBar, ControlGroupManager, type ControlGroupSlot } from './ui/ControlGroups';
import { DiplomacyPanel } from './ui/DiplomacyPanel';
import { EventLogPanel } from './ui/EventLogPanel';
import { HelpOverlay } from './ui/HelpOverlay';
import { Hud } from './ui/Hud';
import { LoadingOverlay } from './ui/LoadingOverlay';
import { Minimap } from './ui/Minimap';
import { ResourceBar } from './ui/ResourceBar';
import {
  deleteSaveSlot,
  downloadSnapshotJson,
  listSaveSlots,
  loadFromIndexedDb,
  parseImportedSnapshot,
  saveAutoSlot,
  saveNamedSlot,
  saveToIndexedDb,
} from './ui/SaveStorage';
import { ScenarioPanel } from './ui/ScenarioPanel';
import { ShipPanel } from './ui/ShipPanel';
import type { FertilityKey } from './shared/progression';
import type {
  ActiveExpeditionView,
  ExpansionItemId,
  IslandSpecializationId,
  OwnedItemEntry,
  WindState,
} from './shared/expansion';
import { pickDefaultMapEntry, RANDOM_MAP_ID, sortMapsForMenu, StartOverlay } from './ui/StartOverlay';
import { StatsPanel, type IslandInspectorData } from './ui/StatsPanel';
import { VictoryOverlay } from './ui/VictoryOverlay';
import { LockstepController } from './net/LockstepController';
import { MultiplayerClient } from './net/MultiplayerClient';
import {
  MP_TURN_TICKS,
  type MultiplayerCommand,
  type MultiplayerRoomState,
} from './shared/multiplayer';
import { MultiplayerOverlay, parseInviteRoomCodeFromHash } from './ui/MultiplayerOverlay';
import {
  detectTouchDevice,
  TOUCH_LONG_PRESS_MS,
  TouchActionBar,
  TouchGestureTracker,
  type TouchUiPreference,
} from './ui/TouchController';

const WORLD_SEED = 1602;
const AUTO_SAVE_INTERVAL_TICKS = 16 * 180; // every 3 minutes of gameplay
const assetCache = new AssetCache();

function isRoadBuildingId(buildingId: number): boolean {
  return buildingId === BUILDINGS.TRAIL || buildingId === BUILDINGS.GRAVEL_PATH;
}

async function fetchJson(url: string): Promise<unknown> {
  const { data } = await assetCache.fetchJson<unknown>(url);
  return data;
}

async function fetchManifestFresh(url: string): Promise<unknown> {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
    return res.json() as Promise<unknown>;
  } catch (err) {
    // Offline fallback: try cached copy if network is temporarily unavailable
    return fetchJson(url).catch(() => {
      throw err;
    });
  }
}

async function loadMapByEntry(entry: MapIndexEntry): Promise<MapData> {
  const raw = await fetchJson(`./${entry.file}`);
  if (!isMapData(raw)) throw new Error(`Invalid map data in ${entry.file}`);
  return raw;
}

async function bootstrap(): Promise<void> {
  const loadingOverlay = new LoadingOverlay();
  loadingOverlay.setStage('engine', 'active');
  loadingOverlay.setProgress(4, 'Initialisiere Grafik-Engine…', 'PixiJS WebGL Renderer wird gestartet');
  loadingOverlay.pushLog('Initialisiere PixiJS v8 Renderer…');

  const hud = new Hud();
  const resourceBar = new ResourceBar();
  const advisorBanner = new AdvisorBanner();
  const buildMenu = new BuildMenu();
  const diplomacyPanel = new DiplomacyPanel();
  const eventLogPanel = new EventLogPanel();
  const helpOverlay = new HelpOverlay();
  const statsPanel = new StatsPanel();
  const scenarioPanel = new ScenarioPanel();
  const shipPanel = new ShipPanel();
  const minimap = new Minimap();
  const startOverlay = new StartOverlay();
  const victoryOverlay = new VictoryOverlay();
  const touchActionBar = new TouchActionBar();
  const gestureTracker = new TouchGestureTracker();
  const audio = new AudioEngine();
  const container = document.getElementById('app');
  if (!container) throw new Error('#app container not found');

  const memoryProfile = detectAssetMemoryProfile();
  const maxDpr = memoryProfile.lowMemory ? 1.25 : 1.5;

  const app = new Application();
  await app.init({
    resizeTo: window,
    background: 0x0d1b2a,
    antialias: false,
    roundPixels: false,
    autoDensity: true,
    resolution: Math.min(window.devicePixelRatio || 1, maxDpr),
    // Disable aggressive mid-game GPU texture GC: our atlases are pre-scaled (@0.5x.webp on mobile)
    // and lazy-loaded by tier, whereas Pixi v8 GCSystem unloading active ImageBitmaps on iPadOS Safari
    // causes island terrain, buildings, and ships to vanish while shaders/graphics stay visible.
    gcActive: false,
    textureGCActive: false,
  });
  app.ticker.maxFPS = memoryProfile.lowMemory ? 45 : 60;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) app.ticker.stop();
    else app.ticker.start();
  });
  app.canvas.style.touchAction = 'none';
  container.appendChild(app.canvas);

  const layers = createRenderLayers();
  const camera = new CameraController(app, layers.root);
  app.stage.addChild(camera.viewport);

  loadingOverlay.setStage('engine', 'done');
  loadingOverlay.setStage('data', 'active');
  loadingOverlay.setProgress(10, 'Prüfe Asset-Version & lokalen Cache…', 'atlases/manifest.json');
  hud.setStatus('Lade Spieldaten, Audio & Textur-Atlanten...');

  // 1. Fetch tiny atlas manifest first so persistent Cache Storage is keyed by exact content hash
  const rawManifest = await fetchManifestFresh('./assets/atlases/manifest.json');
  if (!isAtlasManifest(rawManifest)) throw new Error('Invalid atlases/manifest.json');
  await assetCache.init(rawManifest.version);

  const dataFiles: ReadonlyArray<readonly [string, string]> = [
    ['./assets/game-data.json', 'Spieldaten (game-data.json)'],
    ['./assets/maps/index.json', 'Karten-Verzeichnis (maps/index.json)'],
    ['./assets/audio/manifest.json', 'Audio-Manifest (audio/manifest.json)'],
    ['./assets/scenarios/index.json', 'Szenarien (scenarios/index.json)'],
  ];
  let dataLoaded = 1;
  const totalDataFiles = dataFiles.length + 1;
  const dataResults = await Promise.all(
    dataFiles.map(async ([url, label]) => {
      const { data, fromCache } = await assetCache.fetchJson<unknown>(url);
      dataLoaded++;
      const stats = assetCache.getStats();
      const pct = 12 + (dataLoaded / totalDataFiles) * 14;
      loadingOverlay.pushLog(`${fromCache ? '⚡ Cache' : '⬇'} ${label}`);
      loadingOverlay.setProgress(pct, 'Lade Spieldaten & Manifeste…', `${label} (${dataLoaded}/${totalDataFiles})`);
      loadingOverlay.setTransferStats(dataLoaded, totalDataFiles, stats.networkBytes, stats.cacheHits);
      return data;
    }),
  );

  const [loadedGameData, rawMapIndex, rawAudioManifest, rawScenarioIndex] = dataResults;

  if (!isGameData(loadedGameData)) throw new Error('Invalid game-data.json');
  const rawGameData = ensureSyntheticBuildingDefs(loadedGameData);
  if (!isMapIndex(rawMapIndex)) throw new Error('Invalid maps/index.json');
  if (!isAudioManifest(rawAudioManifest)) throw new Error('Invalid audio/manifest.json');
  if (!isScenarioIndex(rawScenarioIndex)) throw new Error('Invalid scenarios/index.json');
  const allScenarioIndex = [...CAMPAIGN_SCENARIO_ENTRIES, ...BUILTIN_SCENARIO_ENTRIES, ...rawScenarioIndex];
  audio.setManifest(rawAudioManifest);

  loadingOverlay.setStage('data', 'done');
  loadingOverlay.setStage('atlases', 'active');
  loadingOverlay.setProgress(26, 'Lade Basis-Atlanten…', 'Bereite WebP-Spritesheets vor');
  if (memoryProfile.lowMemory) {
    loadingOverlay.pushLog('📱 Mobil-Modus aktiv (kompakte 0,5× WebP-Atlanten & On-Demand-Stufen)');
  }

  const assets = new AssetLoader(memoryProfile, assetCache);
  assets.setManifest(rawManifest);
  await assets.loadCategories(rawManifest, CORE_ATLAS_CATEGORIES, (p) => {
    const catLabel = getCategoryLabelDe(p.category);
    const ratio = p.total > 0 ? p.loaded / p.total : 1;
    const pct = 26 + ratio * 58;
    loadingOverlay.setProgress(
      pct,
      `Lade Basis-Atlanten (${p.loaded}/${p.total})…`,
      `${catLabel} — ${p.file}`,
    );
    loadingOverlay.setTransferStats(
      totalDataFiles + p.loaded,
      totalDataFiles + p.total,
      p.bytesLoaded,
      p.cacheHits,
    );
    if (p.phase === 'done') {
      loadingOverlay.pushLog(`${p.fromCache ? '⚡ Cache' : '✓'} ${catLabel}: ${p.file}`);
    }
  });

  loadingOverlay.setStage('atlases', 'done');
  loadingOverlay.setStage('map', 'active');
  loadingOverlay.setProgress(86, 'Lade Startkarte…', 'Initialisiere Karten-Renderer & Wasser-Shader');

  const mapRenderer = new MapRenderer(layers, assets, rawGameData);
  const territoryOverlay = new TerritoryBorderOverlay(layers.territory);
  const statusBadgeOverlay = new StatusBadgeOverlay(layers.overlay);
  const waterLayer = new WaterLayer(layers.water, layers.waterTilemap, layers.coast);
  const atmosphereLayer = new AtmosphereLayer(layers.root, layers.particle);
  const livingWorld = new LivingWorldLayer(
    layers.decal,
    layers.overlay,
    layers.particle,
    assets,
    rawGameData.actionSetIndex,
  );
  const controlGroups = new ControlGroupManager();
  const controlGroupBar = new ControlGroupBar();
  const blueprintOverlay = new BlueprintOverlay(layers.overlay);
  blueprintOverlay.setGameData(rawGameData);
  const buildPreview = new BuildPreview(layers.overlay, assets, rawGameData);
  const fogOverlay = new FogOfWarLayer(layers.overlay);
  const viewSync = new ViewSync();
  const rawWorker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
  const multiplayerOverlay = new MultiplayerOverlay();

  let localPlayerId: number = FACTIONS.PLAYER;
  let multiplayerActive = false;
  let mpPingMode = false;
  let mpClient: MultiplayerClient | null = null;
  let mpLockstep: LockstepController | null = null;

  const toMultiplayerCommand = (msg: MainToSimMessage): MultiplayerCommand | null => {
    switch (msg.type) {
      case 'PLACE_BUILDING':
        return { type: 'PLACE_BUILDING', buildingId: msg.buildingId, x: msg.x, y: msg.y, rotation: msg.rotation };
      case 'MOVE_BUILDING':
        return {
          type: 'MOVE_BUILDING',
          buildingInstanceId: msg.buildingInstanceId,
          targetX: msg.targetX,
          targetY: msg.targetY,
          rotation: msg.rotation,
        };
      case 'PLACE_ROAD_LINE':
        return {
          type: 'PLACE_ROAD_LINE',
          startX: msg.startX,
          startY: msg.startY,
          endX: msg.endX,
          endY: msg.endY,
          clockwise: msg.clockwise,
          ...(msg.roadBuildingId !== undefined ? { roadBuildingId: msg.roadBuildingId } : {}),
        };
      case 'DEMOLISH':
        return { type: 'DEMOLISH', x: msg.x, y: msg.y };
      case 'UPGRADE_BUILDING':
        return { type: 'UPGRADE_BUILDING', buildingInstanceId: msg.buildingInstanceId };
      case 'UPGRADE_ALL_HOUSES':
        return { type: 'UPGRADE_ALL_HOUSES', ...(msg.islandId !== undefined ? { islandId: msg.islandId } : {}) };
      case 'REPAIR_BUILDING':
        return { type: 'REPAIR_BUILDING', buildingInstanceId: msg.buildingInstanceId };
      case 'TOGGLE_BUILDING_PAUSE':
        return { type: 'TOGGLE_PAUSE_BUILDING', buildingInstanceId: msg.buildingInstanceId };
      case 'SET_TAX_RATE':
        return { type: 'SET_TAX_RATE', taxRate: msg.taxRate };
      case 'SET_UPGRADE_LOCK':
        return { type: 'SET_UPGRADE_LOCK', locked: msg.locked };
      case 'SET_ARMY_STANCE':
        return { type: 'SET_ARMY_STANCE', stance: msg.stance };
      case 'RECRUIT_SOLDIER':
        return {
          type: 'RECRUIT_SOLDIER',
          barracksId: msg.barracksId,
          ...(msg.unitTypeId !== undefined ? { unitTypeId: msg.unitTypeId } : {}),
        };
      case 'MOVE_GROUND_UNIT':
        return { type: 'MOVE_GROUND_UNIT', unitId: msg.unitId, targetX: msg.targetX, targetY: msg.targetY };
      case 'ATTACK_GROUND_TARGET':
        return {
          type: 'ATTACK_WITH_GROUND_UNIT',
          unitId: msg.attackerUnitId,
          ...(msg.targetUnitId !== undefined ? { targetUnitId: msg.targetUnitId } : {}),
          ...(msg.targetBuildingId !== undefined ? { targetBuildingId: msg.targetBuildingId } : {}),
        };
      case 'COMMAND_ALL_SOLDIERS':
        return {
          type: 'COMMAND_ALL_SOLDIERS',
          targetX: msg.targetX,
          targetY: msg.targetY,
          ...(msg.targetUnitId !== undefined ? { targetUnitId: msg.targetUnitId } : {}),
          ...(msg.targetBuildingId !== undefined ? { targetBuildingId: msg.targetBuildingId } : {}),
        };
      case 'EMBARK_SOLDIERS':
        return { type: 'EMBARK_SOLDIERS', shipId: msg.shipId };
      case 'DISEMBARK_SOLDIERS':
        return { type: 'DISEMBARK_SOLDIERS', shipId: msg.shipId };
      case 'BUILD_SHIP':
        return {
          type: 'BUILD_SHIP',
          boatBuilderId: msg.boatBuilderId,
          ...(msg.unitTypeId !== undefined ? { unitTypeId: msg.unitTypeId } : {}),
        };
      case 'MOVE_SHIP':
        return { type: 'MOVE_SHIP', shipId: msg.shipId, targetX: msg.targetX, targetY: msg.targetY };
      case 'ATTACK_SHIP':
        return { type: 'ATTACK_SHIP', attackerShipId: msg.attackerShipId, targetShipId: msg.targetShipId };
      case 'ATTACK_BUILDING':
        return { type: 'ATTACK_BUILDING', attackerShipId: msg.attackerShipId, targetBuildingId: msg.targetBuildingId };
      case 'SET_SHIP_ESCORT':
        return { type: 'SET_SHIP_ESCORT', shipId: msg.shipId, targetShipId: msg.targetShipId };
      case 'SET_SHIP_PATROL':
        return msg.targetX === undefined || msg.targetY === undefined
          ? { type: 'SET_SHIP_PATROL', shipId: msg.shipId, cancel: true }
          : { type: 'SET_SHIP_PATROL', shipId: msg.shipId, targetX: msg.targetX, targetY: msg.targetY };
      case 'REPAIR_SHIP':
        return { type: 'REPAIR_SHIP', shipId: msg.shipId };
      case 'SET_TRADE_ROUTE':
        return { type: 'SET_TRADE_ROUTE', shipId: msg.shipId, route: msg.route };
      case 'TRANSFER_SHIP_CARGO':
        return {
          type: 'TRANSFER_SHIP_CARGO',
          shipId: msg.shipId,
          warehouseId: msg.warehouseId,
          resourceId: msg.resourceId,
          amount: msg.amount,
        };
      case 'TRADE_SHIP_WITH_PARTNER':
        return {
          type: 'TRADE_SHIP_WITH_PARTNER',
          shipId: msg.shipId,
          partnerKind: msg.partnerKind,
          partnerId: msg.partnerId,
          resourceId: msg.resourceId,
          amount: msg.amount,
        };
      case 'SET_WAREHOUSE_TRADE':
        return {
          type: 'SET_WAREHOUSE_TRADE',
          warehouseId: msg.warehouseId,
          resourceId: msg.resourceId,
          mode: msg.mode,
          limit: msg.limit,
        };
      case 'SET_DIPLOMACY':
        return {
          type: 'SET_DIPLOMACY',
          factionId: msg.factionId,
          action: msg.action === 'neutral' ? 'peace' : msg.action,
        };
      case 'RESPOND_DIPLOMACY_PROPOSAL':
        return { type: 'RESPOND_DIPLOMACY_PROPOSAL', proposalId: msg.proposalId, accept: msg.accept };
      case 'RENAME_ISLAND':
        return { type: 'RENAME_ISLAND', islandId: msg.islandId, name: msg.name };
      case 'RENAME_WAREHOUSE':
        return { type: 'RENAME_WAREHOUSE', warehouseId: msg.warehouseId, name: msg.name };
      case 'SET_ISLAND_SPECIALIZATION':
        return {
          type: 'SET_ISLAND_SPECIALIZATION',
          islandId: msg.islandId,
          specialization: msg.specialization,
        };
      case 'START_EXPEDITION':
        return { type: 'START_EXPEDITION', shipId: msg.shipId, kind: msg.kind };
      case 'RESOLVE_EXPEDITION_CHOICE':
        return {
          type: 'RESOLVE_EXPEDITION_CHOICE',
          expeditionId: msg.expeditionId,
          choiceIndex: msg.choiceIndex,
        };
      case 'EQUIP_SHIP_ITEM':
        return { type: 'EQUIP_SHIP_ITEM', shipId: msg.shipId, itemId: msg.itemId };
      case 'EQUIP_ISLAND_ITEM':
        return { type: 'EQUIP_ISLAND_ITEM', islandId: msg.islandId, itemId: msg.itemId };
      default:
        return null;
    }
  };

  const dispatchToSim = (msg: MainToSimMessage): void => {
    if (!multiplayerActive) {
      rawWorker.postMessage(msg);
      return;
    }
    if (msg.type === 'PAUSE') {
      mpClient?.setPause(msg.paused);
      return;
    }
    if (msg.type === 'SET_SPEED') {
      const mult: 1 | 2 | 4 = msg.multiplier >= 4 ? 4 : msg.multiplier >= 2 ? 2 : 1;
      mpClient?.setSpeed(mult);
      return;
    }
    const mpCmd = toMultiplayerCommand(msg);
    if (mpCmd) {
      mpLockstep?.enqueueCommand(mpCmd);
      return;
    }
    rawWorker.postMessage(msg);
  };

  const worker = {
    postMessage: (msg: MainToSimMessage): void => dispatchToSim(msg),
    get onmessage(): ((this: Worker, ev: MessageEvent) => unknown) | null {
      return rawWorker.onmessage;
    },
    set onmessage(fn: ((this: Worker, ev: MessageEvent) => unknown) | null) {
      rawWorker.onmessage = fn;
    },
  };

  let initialBootCompleted = false;
  let currentMap: MapData | null = null;
  let worldMirror: WorldMirror | null = null;

  const setLocalPlayerFaction = (ownerId: number): void => {
    localPlayerId = ownerId;
    mapRenderer.setLocalPlayerId(ownerId);
    buildPreview.setLocalPlayerId(ownerId);
    minimap.setLocalPlayerId(ownerId);
    shipPanel.setLocalPlayerId(ownerId);
    worldMirror?.setLocalPlayerId(ownerId);
  };
  let clientFog: FogOfWarGrid | null = null;
  let buildRotation: CameraRotation = 45;
  let hoverGrid: IsoPoint | null = null;
  let roadDragStart: IsoPoint | null = null;
  let pathTestStart: IsoPoint | null = null;
  let lastPathResult: Array<[number, number]> | null = null;
  let blueprints: BlueprintPlan[] = [];
  let nextBlueprintId = 1;
  let movingBuildingId: number | null = null;
  const unlockedAchievements = loadUnlockedAchievements();
  statsPanel.setUnlockedAchievements(unlockedAchievements);
  let lastSimTick = 0;
  let lastZoomShown = -1;
  let buildingCount = 0;
  let unlockedTier: number = TIER.SAILORS;
  let unitsDirty = false;
  let elapsedMs = 0;
  let currentShips: ShipSummary[] = [];
  let currentGroundUnits: GroundUnitSummary[] = [];
  let selectedGroundUnitId: number | null = null;
  let armyCommandMode = false;
  let currentWarehouses: WarehouseInfo[] = [];
  let activeFires: ActiveFireInfo[] = [];
  let activePlagues: ActiveFireInfo[] = [];
  let currentProjectiles: ProjectileView[] = [];
  let currentFlotsam: FlotsamView[] = [];
  let currentDiplomacy: DiplomacyEntry[] = [];
  let lastEconomyStats: EconomyStats | null = null;
  let lastUnitSlots: readonly import('./render/ViewSync').InterpolatedUnitSlot[] = [];
  let activeIslandId = 0;
  let inspectedBuildingId: number | null = null;
  let inspectedIslandId: number | null = null;
  let warehouseHoverIslandId: number | null = null;
  let selectedShipInspectorId: number | null = null;
  let activeScenario: ScenarioDef | null = null;
  let activeScenarioId = 'freeplay';
  let activeDifficulty: DifficultyLevel = 'normal';
  let activeMatchSettings: MatchSettings = {
    aiCount: 1,
    enablePirates: true,
    enableDisasters: true,
    enableFogOfWar: true,
    startResources: 'standard',
  };
  let currentIslandFertilities: Record<number, string[]> = {};
  let currentIslandNames: Record<number, string> = {};
  let currentIslandSpecializations: Record<number, IslandSpecializationId> = {};
  let currentIslandItems: Record<number, ExpansionItemId> = {};
  let currentWind: WindState = { angleDeg: 45, strength: 0.65, compassDe: 'SO', labelDe: 'Frische Brise' };
  let currentWorldEvent: ActiveWorldEventView | null = null;
  let lastAnnouncedWorldEventKey = '';
  let idleShipCycleIdx = 0;
  let bottleneckCycleIdx = 0;
  const prevProjectilePos = new Map<number, { x: number; y: number }>();
  const prevShipHp = new Map<number, number>();
  let currentExpeditions: ActiveExpeditionView[] = [];
  let currentOwnedItems: OwnedItemEntry[] = [];
  let activeControlGroupSlot: ControlGroupSlot | null = null;
  let currentSpeedMultiplier = 1;
  let lastAutoSaveTick = 0;
  let nextSaveReqId = 1;
  const pendingSaveModes = new Map<number, { kind: 'idb' | 'download' | 'named' | 'auto'; name?: string }>();
  const camCenterGrid: IsoPoint = { x: 0, y: 0 };

  const seenAdvisorEvents = new Set<string>();
  const seenAdvisorProposalIds = new Set<number>();
  const seenQuestIds = new Set<number>();
  let lastVictoryState: VictoryInfo | null = null;

  advisorBanner.bind((x, y) => {
    camera.centerOnGrid(x, y);
    audio.playUiSfx('click');
  });

  const advisorEventKey = (ev: DiplomaticEvent): string => `${ev.tick}|${ev.text}`;

  const seedAdvisorSeen = (
    events: readonly DiplomaticEvent[],
    proposals: readonly DiplomaticProposal[],
    quests: readonly SideQuestView[] = [],
  ): void => {
    seenAdvisorEvents.clear();
    seenAdvisorProposalIds.clear();
    seenQuestIds.clear();
    for (const ev of events) seenAdvisorEvents.add(advisorEventKey(ev));
    for (const prop of proposals) seenAdvisorProposalIds.add(prop.id);
    for (const q of quests) seenQuestIds.add(q.id);
    advisorBanner.dismiss();
  };

  const announceAdvisorUpdates = (
    events: readonly DiplomaticEvent[],
    proposals: readonly DiplomaticProposal[],
    quests: readonly SideQuestView[] = [],
  ): void => {
    for (const q of quests) {
      if (seenQuestIds.has(q.id)) continue;
      seenQuestIds.add(q.id);
      advisorBanner.push({
        role: q.giverKind === 'ai' ? 'diplomat' : q.giverKind === 'trader' ? 'treasurer' : 'governor',
        title: `Neuer Auftrag (${q.giverName})`,
        text: `${q.title} (+${q.rewardGold} Gold) — Öffne 📜 Aufträge (J).`,
        severity: 'info',
      });
    }
    for (const prop of proposals) {
      if (seenAdvisorProposalIds.has(prop.id)) continue;
      seenAdvisorProposalIds.add(prop.id);
      advisorBanner.push({
        role: 'diplomat',
        title: prop.kind === 'tribute_demand' ? 'Tributforderung' : 'Diplomatisches Angebot',
        text: `${prop.fromFactionName}: ${prop.message}`,
        severity: prop.kind === 'tribute_demand' ? 'warn' : 'info',
      });
    }
    for (const ev of events) {
      const key = advisorEventKey(ev);
      if (seenAdvisorEvents.has(key)) continue;
      seenAdvisorEvents.add(key);
      if (seenAdvisorEvents.size > 240) {
        const first = seenAdvisorEvents.values().next().value;
        if (first !== undefined) seenAdvisorEvents.delete(first);
      }
      const loc = {
        ...(ev.x !== undefined ? { x: ev.x } : {}),
        ...(ev.y !== undefined ? { y: ev.y } : {}),
      };
      if (ev.text.includes('🏅')) {
        advisorBanner.push({
          role: 'governor',
          title: 'Auftrag erfüllt!',
          text: ev.text,
          severity: 'good',
          ...loc,
        });
      } else if (ev.text.includes('🏴') || ev.text.includes('erobert')) {
        advisorBanner.push({
          role: 'admiral',
          title: 'Insel-Eroberung',
          text: ev.text,
          severity: ev.kind === 'danger' ? 'danger' : 'good',
          ...loc,
        });
      } else if (ev.text.includes('🔥')) {
        advisorBanner.push({
          role: 'firechief',
          title: 'Feueralarm',
          text: ev.text,
          severity: 'danger',
          ...loc,
        });
      } else if (ev.text.includes('☣')) {
        advisorBanner.push({
          role: 'firechief',
          title: 'Seuchenwarnung',
          text: ev.text,
          severity: 'danger',
          ...loc,
        });
      } else if (ev.text.includes('⛏') || ev.text.includes('erschöpft')) {
        advisorBanner.push({
          role: 'treasurer',
          title: 'Vorkommen erschöpft',
          text: ev.text,
          severity: 'warn',
          ...loc,
        });
      } else if (ev.text.includes('⚔') && ev.kind === 'danger') {
        advisorBanner.push({
          role: 'admiral',
          title: 'Gefechtsmeldung',
          text: ev.text,
          severity: 'danger',
          ...loc,
        });
      } else if (ev.text.includes('⚓') && ev.kind === 'success') {
        advisorBanner.push({
          role: 'governor',
          title: 'Siedlungsgründung',
          text: ev.text,
          severity: 'good',
          ...loc,
        });
      }
    }
  };

  let touchUiPref: TouchUiPreference = 'auto';
  const detectedTouchDevice = detectTouchDevice();
  let lastPointerWasTouch = detectedTouchDevice;
  let isTouchUiActive = detectedTouchDevice;
  let touchRoadDrawMode = true;
  let touchShipCommandId: number | null = null;
  let patrolCommandShipId: number | null = null;
  let longPressTimer: number | null = null;

  const clearLongPressTimer = (): void => {
    if (longPressTimer !== null) {
      window.clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  };

  const updateCameraDragPolicy = (): void => {
    const tool = buildMenu.getActiveTool();
    if (tool.kind === 'none') {
      camera.setDragEnabled(true);
    } else if (isTouchUiActive) {
      if (tool.kind === 'build' && isRoadBuildingId(tool.buildingId)) {
        camera.setDragEnabled(!touchRoadDrawMode);
      } else {
        // On touch/iPad, allow 1-finger pan & 2-finger pinch while positioning building/demolish previews
        camera.setDragEnabled(true);
      }
    } else {
      camera.setDragEnabled(false);
    }
  };

  const syncTouchActionBar = (): void => {
    if (!isTouchUiActive) {
      touchActionBar.render({ kind: 'hidden' });
      return;
    }
    const tool = buildMenu.getActiveTool();
    if (tool.kind === 'build') {
      if (isRoadBuildingId(tool.buildingId)) {
        touchActionBar.render({ kind: 'road', drawMode: touchRoadDrawMode });
        return;
      }
      const info = buildMenu.getBuildingInfoForTouch(tool.buildingId);
      const hasTarget = hoverGrid !== null && worldMirror !== null;
      const valid =
        hasTarget && hoverGrid && worldMirror
          ? worldMirror.validatePreview(tool.buildingId, hoverGrid.x, hoverGrid.y, buildRotation).valid
          : false;
      touchActionBar.render({
        kind: 'build',
        title: info.title,
        subtitle: info.subtitle,
        hasTarget,
        valid,
      });
      return;
    }
    if (tool.kind === 'demolish') {
      const bid = hoverGrid && worldMirror ? worldMirror.grid.getBuildingIdAt(hoverGrid.x, hoverGrid.y) : 0;
      const b = bid > 0 ? worldMirror?.buildings.get(bid) : undefined;
      const targetLabel = b ? getGermanBuildingName(b.buildingId, rawGameData) : '';
      touchActionBar.render({
        kind: 'demolish',
        hasTarget: Boolean(b),
        targetLabel,
      });
      return;
    }
    if (tool.kind === 'eyedropper') {
      touchActionBar.render({ kind: 'eyedropper' });
      return;
    }
    if (tool.kind === 'pathTest') {
      touchActionBar.render({ kind: 'pathTest', hasStart: pathTestStart !== null });
      return;
    }
    if (armyCommandMode) {
      const count = currentGroundUnits.filter((u) => u.ownerId === localPlayerId).length;
      if (count > 0) {
        touchActionBar.render({
          kind: 'unit',
          unitKind: 'soldier',
          name: `Alle Soldaten (${count})`,
          hint: 'Tippe auf Land zum Marschieren oder auf Feinde zum Angreifen',
        });
        return;
      }
      armyCommandMode = false;
    }
    if (selectedGroundUnitId !== null) {
      const soldier = currentGroundUnits.find((u) => u.id === selectedGroundUnitId);
      if (soldier) {
        touchActionBar.render({
          kind: 'unit',
          unitKind: 'soldier',
          name: `${soldier.name} (${soldier.hp}/${soldier.maxHp} TP)`,
          hint: 'Tippe auf Land zum Marschieren oder auf Feinde zum Angreifen',
        });
        return;
      }
      selectedGroundUnitId = null;
    }
    if (touchShipCommandId !== null) {
      const ship = currentShips.find((s) => s.id === touchShipCommandId && s.ownerId === localPlayerId);
      if (ship) {
        touchActionBar.render({
          kind: 'unit',
          unitKind: 'ship',
          name: `${ship.name} (${ship.hp}/${ship.maxHp} TP)`,
          hint: 'Tippe auf Wasser zum Segeln oder auf Feinde zum Angreifen',
        });
        return;
      }
      touchShipCommandId = null;
    }
    touchActionBar.render({ kind: 'hidden' });
  };

  const syncTouchUiMode = (): void => {
    const nextTouch =
      touchUiPref === 'touch' ? true : touchUiPref === 'desktop' ? false : detectedTouchDevice || lastPointerWasTouch;
    const changed = nextTouch !== isTouchUiActive;
    isTouchUiActive = nextTouch;
    document.documentElement.classList.toggle('touch-ui', isTouchUiActive);
    const shouldCollapseShip = isTouchUiActive || window.innerWidth <= 1180;
    shipPanel.setCollapsible(shouldCollapseShip);
    if (changed) {
      updateCameraDragPolicy();
      refreshShipPanel();
      syncTouchActionBar();
    }
  };

  const applySpeed = (speed: number): void => {
    hud.setActiveSpeedButton(speed);
    if (speed <= 0) {
      worker.postMessage({ type: 'PAUSE', paused: true } satisfies MainToSimMessage);
    } else {
      currentSpeedMultiplier = speed;
      worker.postMessage({ type: 'PAUSE', paused: false } satisfies MainToSimMessage);
      worker.postMessage({ type: 'SET_SPEED', multiplier: speed } satisfies MainToSimMessage);
      viewSync.setSpeedMultiplier(speed);
    }
  };

  let visibleFiresCache: ActiveFireInfo[] = [];
  let visiblePlaguesCache: ActiveFireInfo[] = [];
  let visibleFlotsamCache: FlotsamView[] = [];
  let visibleShipsCache: ShipSummary[] = [];
  let visibleGroundUnitsCache: GroundUnitSummary[] = [];
  const visibleProjectilesScratch: Array<ProjectileView | ReturnType<typeof viewSync.updateProjectilesAtTime>[number]> = [];

  const rebuildFogVisibleCaches = (): void => {
    const fogActive = Boolean(clientFog && clientFog.enabled);
    if (!fogActive) {
      visibleFiresCache = activeFires;
      visiblePlaguesCache = activePlagues;
      visibleFlotsamCache = currentFlotsam;
      visibleShipsCache = currentShips;
      visibleGroundUnitsCache = currentGroundUnits;
      return;
    }
    const fog = clientFog!;
    visibleFiresCache = activeFires.filter((f) => fog.isExplored(Math.round(f.x), Math.round(f.y)));
    visiblePlaguesCache = activePlagues.filter((p) => fog.isExplored(Math.round(p.x), Math.round(p.y)));
    visibleFlotsamCache = currentFlotsam.filter((f) => fog.isExplored(Math.round(f.x), Math.round(f.y)));
    visibleShipsCache = currentShips.filter(
      (s) => s.ownerId === localPlayerId || fog.isExplored(Math.round(s.x), Math.round(s.y)),
    );
    visibleGroundUnitsCache = currentGroundUnits.filter(
      (u) => u.ownerId === localPlayerId || fog.isExplored(Math.round(u.x), Math.round(u.y)),
    );
  };

  let latestDiploEvents: DiplomaticEvent[] = [];
  let latestDiploProposals: DiplomaticProposal[] = [];
  let latestTierCounts: Record<number, number> = {};
  let diplomacyPanelDirty = false;
  let statsPanelDirty = false;
  let shipPanelDirty = false;
  let lastMinimapUpdateMs = 0;
  let lastLightSyncFireCount = -1;
  let prevShipCountForPrune = 0;
  let prevUnitCountForPrune = 0;

  const closeAllLeftPanels = (): void => {
    diplomacyPanel.setVisible(false);
    statsPanel.setVisible(false);
    scenarioPanel.setVisible(false);
    eventLogPanel.setVisible(false);
  };

  const isCompactPhoneViewport = (): boolean => Math.min(window.innerWidth, window.innerHeight) <= 500;

  const toggleLeftPanel = (target: 'diplomacy' | 'stats' | 'scenario' | 'eventlog'): void => {
    const nextDiplo = target === 'diplomacy' ? !diplomacyPanel.isVisible() : false;
    const nextStats = target === 'stats' ? !statsPanel.isVisible() : false;
    const nextScen = target === 'scenario' ? !scenarioPanel.isVisible() : false;
    const nextLog = target === 'eventlog' ? !eventLogPanel.isVisible() : false;
    diplomacyPanel.setVisible(nextDiplo);
    statsPanel.setVisible(nextStats);
    scenarioPanel.setVisible(nextScen);
    eventLogPanel.setVisible(nextLog);
    if (nextDiplo && diplomacyPanelDirty) {
      diplomacyPanelDirty = false;
      diplomacyPanel.update(currentDiplomacy, latestDiploEvents, latestDiploProposals);
    }
    if (nextStats && statsPanelDirty && lastEconomyStats) {
      statsPanelDirty = false;
      statsPanel.update(lastEconomyStats, latestTierCounts);
    }
    if (nextDiplo || nextStats || nextScen || nextLog) {
      if (isTouchUiActive || window.innerWidth <= 1180) {
        shipPanel.setVisible(false);
        inspectedBuildingId = null;
        inspectedIslandId = null;
        selectedShipInspectorId = null;
        statsPanel.showInspector(null);
      }
      if (isCompactPhoneViewport()) {
        buildMenu.setVisible(false);
        minimap.setCollapsed(true);
      }
    }
    audio.playUiSfx('flippage');
  };

  const tempGrid: IsoPoint = { x: 0, y: 0 };

  const updateHudStatus = (): void => {
    const mapName = currentMap ? getGermanMapName(currentMap.id, currentMap.name) : '-';
    const tiles = currentMap?.tiles.length ?? 0;
    hud.setStatus(`UH Web | Karte: ${mapName} (${tiles} Kacheln, ${buildingCount} Objekte) | Tick: ${lastSimTick}`);
  };

  const hasBoatBuilderOnActiveIsland = (): boolean => {
    if (!worldMirror) return false;
    for (const b of worldMirror.buildings.values()) {
      if (
        b.buildingId === BUILDINGS.BOAT_BUILDER &&
        worldMirror.grid.getIslandId(b.x, b.y) === activeIslandId
      ) {
        return true;
      }
    }
    return false;
  };

  const refreshShipPanel = (force = false): void => {
    if (!force && !shipPanel.isVisible()) {
      shipPanelDirty = true;
      return;
    }
    shipPanelDirty = false;
    shipPanel.update(
      currentShips,
      currentWarehouses,
      activeIslandId,
      hasBoatBuilderOnActiveIsland(),
      currentGroundUnits,
      lastEconomyStats?.armyStance ?? 'defend',
      currentDiplomacy,
      currentIslandFertilities,
    );
  };

  const refreshRangeOverlays = (): void => {
    if (!worldMirror) {
      buildPreview.clearRangeOverlays();
      return;
    }
    const camRot = camera.getRotation();
    const tool = buildMenu.getActiveTool();
    if (tool.kind === 'build' && !isRoadBuildingId(tool.buildingId)) {
      const rInfo = getBuildingRadiusInfo(tool.buildingId, rawGameData);
      if (rInfo) {
        const siblings = collectSameTypeRangeCircles(
          worldMirror.buildings,
          tool.buildingId,
          localPlayerId,
          null,
          rInfo.radius,
          rInfo.color,
        );
        buildPreview.updateSelectionAndSiblingRanges(null, null, siblings, camRot);
        return;
      }
      buildPreview.clearRangeOverlays();
      return;
    }
    if (inspectedBuildingId !== null) {
      const sel = worldMirror.buildings.get(inspectedBuildingId);
      if (sel) {
        const isForeign = sel.ownerId !== localPlayerId;
        const rInfo = getBuildingRadiusInfo(sel.buildingId, rawGameData);
        const showRadius = !isForeign || sel.buildingId === BUILDINGS.WOODEN_TOWER;
        const siblings =
          !isForeign && rInfo
            ? collectSameTypeRangeCircles(
                worldMirror.buildings,
                sel.buildingId,
                sel.ownerId,
                sel.id,
                rInfo.radius,
                rInfo.color,
              )
            : [];
        buildPreview.updateSelectionAndSiblingRanges(
          sel,
          showRadius && rInfo ? { radius: rInfo.radius, color: rInfo.color } : null,
          siblings,
          camRot,
        );
        return;
      }
    }
    buildPreview.clearRangeOverlays();
  };

  const buildIslandInspectorData = (
    islandId: number,
    isPreview = false,
  ): IslandInspectorData | null => {
    if (!worldMirror || !currentMap || islandId < 0) return null;
    const island = currentMap.islands.find((isl) => isl.id === islandId);
    if (!island) return null;

    const wh = currentWarehouses.find((w) => w.islandId === islandId);
    let ownerKind: IslandInspectorData['ownerKind'] = 'unclaimed';
    let ownerName: string | undefined;
    if (wh) {
      if (wh.ownerId === localPlayerId) {
        ownerKind = 'player';
      } else if (wh.ownerId === FACTIONS.PIRATES) {
        ownerKind = 'pirate';
        ownerName = 'Piraten';
      } else if (wh.ownerId === FACTIONS.FREE_TRADER) {
        ownerKind = 'trader';
        ownerName = 'Freihändler';
      } else {
        ownerKind = 'ai';
        ownerName = currentDiplomacy.find((d) => d.factionId === wh.ownerId)?.name ?? 'KI-Rivale';
      }
    }

    let trees = 0;
    let clay = 0;
    let iron = 0;
    let stone = 0;
    let fish = 0;
    const pad = 7;
    for (const b of worldMirror.buildings.values()) {
      if (b.buildingId === BUILDINGS.FISH_DEPOSIT) {
        if (
          b.x >= island.minX - pad &&
          b.x <= island.maxX + pad &&
          b.y >= island.minY - pad &&
          b.y <= island.maxY + pad
        ) {
          fish++;
        }
        continue;
      }
      if (worldMirror.grid.getIslandId(b.x, b.y) !== islandId) continue;
      if (b.buildingId === BUILDINGS.TREE) trees++;
      else if (b.buildingId === BUILDINGS.CLAY_DEPOSIT || b.buildingId === BUILDINGS.CLAY_PIT) clay++;
      else if (b.buildingId === BUILDINGS.MOUNTAIN || b.buildingId === BUILDINGS.MINE) iron++;
      else if (b.buildingId === BUILDINGS.STONE_DEPOSIT || b.buildingId === BUILDINGS.STONE_PIT) stone++;
    }

    const fertRaw = currentIslandFertilities[islandId] ?? [];
    const fertilities = fertRaw as FertilityKey[];
    const title = wh ? wh.name : currentIslandNames[islandId] ?? `Insel #${islandId + 1}`;
    return {
      islandId,
      title,
      ownerKind,
      ...(ownerName ? { ownerName } : {}),
      fertilities,
      deposits: { trees, clay, iron, stone, fish },
      tileCount: island.tileCount,
      centerX: Math.round((island.minX + island.maxX) / 2),
      centerY: Math.round((island.minY + island.maxY) / 2),
      isPreview,
      specialization: currentIslandSpecializations[islandId] ?? 'none',
      equippedIslandItem: currentIslandItems[islandId] ?? null,
    };
  };

  const refreshUnitInspector = (): void => {
    if (inspectedBuildingId !== null) return;
    const landSoldiers = currentGroundUnits.filter((u) => u.ownerId === localPlayerId);
    const stance = lastEconomyStats?.armyStance ?? 'defend';
    if (armyCommandMode) {
      if (landSoldiers.length > 0) {
        statsPanel.showSoldierInspector(null, landSoldiers.length, stance);
      } else {
        armyCommandMode = false;
        statsPanel.showInspector(null);
      }
      return;
    }
    if (selectedGroundUnitId !== null) {
      const soldier = landSoldiers.find((u) => u.id === selectedGroundUnitId) ?? null;
      if (soldier) {
        statsPanel.showSoldierInspector(soldier, landSoldiers.length, stance);
      } else {
        selectedGroundUnitId = null;
        statsPanel.showInspector(null);
      }
      return;
    }
    if (selectedShipInspectorId !== null) {
      const ship = currentShips.find((s) => s.id === selectedShipInspectorId && s.ownerId === localPlayerId);
      if (ship) {
        const nearWh = ship.nearWarehouseId
          ? currentWarehouses.find((w) => w.id === ship.nearWarehouseId)
          : undefined;
        const friendlyShips = currentShips.filter((s) => s.ownerId === localPlayerId);
        statsPanel.showShipInspector(ship, landSoldiers.length, nearWh?.resources, friendlyShips);
      } else {
        selectedShipInspectorId = null;
        statsPanel.showInspector(null);
      }
      return;
    }
    if (inspectedIslandId !== null) {
      const islData = buildIslandInspectorData(inspectedIslandId, false);
      if (islData) {
        statsPanel.showIslandInspector(islData);
      } else {
        inspectedIslandId = null;
        statsPanel.showInspector(null);
      }
    }
  };

  const clearWarehouseIslandPreview = (): void => {
    if (warehouseHoverIslandId !== null) {
      warehouseHoverIslandId = null;
      if (
        inspectedBuildingId === null &&
        inspectedIslandId === null &&
        selectedShipInspectorId === null &&
        selectedGroundUnitId === null &&
        !armyCommandMode
      ) {
        statsPanel.showInspector(null);
      }
    }
  };

  const syncBlueprints = (): void => {
    blueprintOverlay.setPlans(blueprints);
    buildMenu.setBlueprintCount(blueprints.length);
  };

  const clearBlueprints = (): void => {
    if (blueprints.length === 0) return;
    blueprints = [];
    syncBlueprints();
  };

  const findBlueprintAt = (gx: number, gy: number): BlueprintPlan | undefined =>
    blueprints.find((bp) => gx >= bp.x && gx < bp.x + bp.sizeX && gy >= bp.y && gy < bp.y + bp.sizeY);

  const blueprintsOverlap = (x: number, y: number, sx: number, sy: number): boolean =>
    blueprints.some((bp) => x < bp.x + bp.sizeX && x + sx > bp.x && y < bp.y + bp.sizeY && y + sy > bp.y);

  const pruneFulfilledBlueprints = (added: readonly BuildingInstanceData[]): void => {
    if (blueprints.length === 0 || added.length === 0) return;
    const before = blueprints.length;
    blueprints = blueprints.filter(
      (bp) =>
        !added.some(
          (b) =>
            b.x < bp.x + bp.sizeX &&
            b.x + b.sizeX > bp.x &&
            b.y < bp.y + bp.sizeY &&
            b.y + b.sizeY > bp.y,
        ),
    );
    if (blueprints.length !== before) syncBlueprints();
  };

  const buildAllBlueprints = (): void => {
    if (blueprints.length === 0) {
      resourceBar.showMessage('Keine Blaupausen vorhanden.');
      return;
    }
    audio.playUiSfx('build');
    const queue = [...blueprints];
    for (const bp of queue) {
      worker.postMessage({
        type: 'PLACE_BUILDING',
        buildingId: bp.buildingId,
        x: bp.x,
        y: bp.y,
        rotation: bp.rotation,
      } satisfies MainToSimMessage);
    }
    resourceBar.showMessage(`🔨 Baue ${queue.length} Blaupause${queue.length === 1 ? '' : 'n'}…`);
  };

  const isBuildingMovable = (b: BuildingInstanceData | undefined): boolean => {
    if (!b || b.ownerId !== localPlayerId) return false;
    if (b.underConstruction || activeFires.some((f) => f.buildingId === b.id)) return false;
    return (
      b.buildingId !== BUILDINGS.WAREHOUSE &&
      b.buildingId !== BUILDINGS.CLAY_PIT &&
      b.buildingId !== BUILDINGS.MINE &&
      b.buildingId !== BUILDINGS.STONE_PIT &&
      b.buildingId !== BUILDINGS.TREE &&
      b.buildingId !== BUILDINGS.MOUNTAIN &&
      b.buildingId !== BUILDINGS.CLAY_DEPOSIT &&
      b.buildingId !== BUILDINGS.STONE_DEPOSIT &&
      b.buildingId !== BUILDINGS.SETTLER_RUIN
    );
  };

  const evaluateAndNotifyAchievements = (
    resources: Record<number, number>,
    inhabitants: number,
    completedQuestsCount: number,
    stats: EconomyStats,
  ): void => {
    const playerWarehouses = currentWarehouses.filter((w) => w.ownerId === localPlayerId);
    const islandsOwned = new Set(playerWarehouses.map((w) => w.islandId)).size;
    let hasCompletedMonument = false;
    let wallCount = 0;
    if (worldMirror) {
      for (const b of worldMirror.buildings.values()) {
        if (b.ownerId !== localPlayerId || b.underConstruction) continue;
        if (b.buildingId === BUILDINGS.MONUMENT && b.level >= 3) hasCompletedMonument = true;
        if (b.buildingId === BUILDINGS.BARRIER) wallCount++;
      }
    }
    let hasShipOfTheLine = false;
    let warshipCount = 0;
    for (const s of currentShips) {
      if (s.ownerId !== localPlayerId) continue;
      if (s.unitTypeId === UNITS.SHIP_OF_THE_LINE) {
        hasShipOfTheLine = true;
        warshipCount++;
      } else if (s.unitTypeId === UNITS.FRIGATE) {
        warshipCount++;
      }
    }
    const hasAlliance = currentDiplomacy.some(
      (d) => d.factionId !== localPlayerId && d.stanceWithPlayer === 'alliance',
    );
    const newly = evaluateAchievements(
      {
        islandsOwned,
        inhabitants,
        gold: resources[RES.GOLD] ?? 0,
        highestTier: unlockedTier,
        piratesSunk: stats.piratesSunk ?? 0,
        completedQuests: completedQuestsCount,
        hasCompletedMonument,
        hasShipOfTheLine,
        hasAlliance,
        wallCount,
        warshipCount,
      },
      unlockedAchievements,
    );
    if (newly.length > 0) {
      saveUnlockedAchievements(unlockedAchievements);
      statsPanel.setUnlockedAchievements(unlockedAchievements);
      for (const ach of newly) {
        resourceBar.showMessage(`🏆 Erfolg freigeschaltet: ${ach.icon} ${ach.title}!`);
        advisorBanner.push({
          role: 'governor',
          title: `🏆 Erfolg: ${ach.icon} ${ach.title}`,
          text: ach.description,
          severity: 'good',
        });
      }
      audio.playUiSfx('success');
    }
  };

  const refreshHoverPreview = (): void => {
    refreshRangeOverlays();
    const tool = buildMenu.getActiveTool();
    if (!worldMirror || !hoverGrid || tool.kind === 'none') {
      buildPreview.clearHover();
      clearWarehouseIslandPreview();
      syncTouchActionBar();
      return;
    }
    if (tool.kind !== 'build' || tool.buildingId !== BUILDINGS.WAREHOUSE) {
      clearWarehouseIslandPreview();
    }
    const camRot = camera.getRotation();
    if (tool.kind === 'move') {
      if (movingBuildingId !== null) {
        const picked = worldMirror.buildings.get(movingBuildingId);
        if (!picked) {
          movingBuildingId = null;
          buildPreview.clearHover();
          syncTouchActionBar();
          return;
        }
        const origIsland = worldMirror.grid.getIslandId(picked.x, picked.y);
        const check = worldMirror.validatePreview(
          picked.buildingId,
          hoverGrid.x,
          hoverGrid.y,
          buildRotation,
          true,
          picked.id,
        );
        const validHere = check.valid && check.islandId === origIsland;
        const radiusInfo = getBuildingRadiusInfo(picked.buildingId, rawGameData);
        buildPreview.showSingleBuilding(
          picked.buildingId,
          {
            x: hoverGrid.x,
            y: hoverGrid.y,
            sizeX: check.sizeX,
            sizeY: check.sizeY,
            valid: validHere,
            rotation: check.rotation,
            radius: radiusInfo?.radius ?? 0,
            ...(radiusInfo ? { radiusColor: radiusInfo.color } : {}),
          },
          camRot,
        );
      } else {
        const targetId = worldMirror.grid.getBuildingIdAt(hoverGrid.x, hoverGrid.y);
        const b = targetId > 0 ? worldMirror.buildings.get(targetId) : undefined;
        buildPreview.showDemolishCursor(hoverGrid.x, hoverGrid.y, isBuildingMovable(b), camRot);
      }
      syncTouchActionBar();
      return;
    }
    if (tool.kind === 'demolish') {
      const targetId = worldMirror.grid.getBuildingIdAt(hoverGrid.x, hoverGrid.y);
      const hasBp = findBlueprintAt(hoverGrid.x, hoverGrid.y) !== undefined;
      buildPreview.showDemolishCursor(hoverGrid.x, hoverGrid.y, targetId > 0 || hasBp, camRot);
      syncTouchActionBar();
      return;
    }
    if (tool.kind === 'eyedropper') {
      const targetId = worldMirror.grid.getBuildingIdAt(hoverGrid.x, hoverGrid.y);
      const b = targetId > 0 ? worldMirror.buildings.get(targetId) : undefined;
      const validCopy = Boolean(b && isPlayerBuildableId(b.buildingId));
      buildPreview.showDemolishCursor(hoverGrid.x, hoverGrid.y, validCopy, camRot);
      syncTouchActionBar();
      return;
    }
    if (tool.kind === 'pathTest') {
      buildPreview.showDemolishCursor(hoverGrid.x, hoverGrid.y, worldMirror.grid.isRoad(hoverGrid.x, hoverGrid.y), camRot);
      syncTouchActionBar();
      return;
    }
    if (isRoadBuildingId(tool.buildingId) && roadDragStart) {
      const line = worldMirror.previewRoadLine(
        roadDragStart.x,
        roadDragStart.y,
        hoverGrid.x,
        hoverGrid.y,
        camRot === 45 || camRot === 225,
        tool.buildingId,
      );
      buildPreview.showRoadLine(line.tiles, line.valid, camRot);
      syncTouchActionBar();
      return;
    }
    const isBlueprint = buildMenu.isBlueprintMode();
    const check = worldMirror.validatePreview(tool.buildingId, hoverGrid.x, hoverGrid.y, buildRotation, isBlueprint);
    const bpBlocked = isBlueprint && blueprintsOverlap(hoverGrid.x, hoverGrid.y, check.sizeX, check.sizeY);
    const radiusInfo = getBuildingRadiusInfo(tool.buildingId, rawGameData);
    buildPreview.showSingleBuilding(
      tool.buildingId,
      {
        x: hoverGrid.x,
        y: hoverGrid.y,
        sizeX: check.sizeX,
        sizeY: check.sizeY,
        valid: check.valid && !bpBlocked,
        rotation: check.rotation,
        radius: radiusInfo?.radius ?? 0,
        ...(radiusInfo ? { radiusColor: radiusInfo.color } : {}),
      },
      camRot,
    );
    if (tool.buildingId === BUILDINGS.WAREHOUSE) {
      const hoverExplored = !clientFog || clientFog.isExplored(hoverGrid.x, hoverGrid.y);
      const hoverIsland = hoverExplored
        ? check.islandId >= 0
          ? check.islandId
          : worldMirror.grid.getIslandId(hoverGrid.x, hoverGrid.y)
        : -1;
      if (hoverIsland >= 0) {
        const islData = buildIslandInspectorData(hoverIsland, true);
        if (islData) {
          warehouseHoverIslandId = hoverIsland;
          statsPanel.showIslandInspector(islData);
        }
      } else {
        clearWarehouseIslandPreview();
      }
    }
    syncTouchActionBar();
  };

  const confirmTouchBuild = (): void => {
    const tool = buildMenu.getActiveTool();
    if (tool.kind !== 'build' || isRoadBuildingId(tool.buildingId) || !hoverGrid || !worldMirror) return;
    const isBlueprint = buildMenu.isBlueprintMode();
    const check = worldMirror.validatePreview(tool.buildingId, hoverGrid.x, hoverGrid.y, buildRotation, isBlueprint);
    if (!check.valid || (isBlueprint && blueprintsOverlap(hoverGrid.x, hoverGrid.y, check.sizeX, check.sizeY))) {
      audio.playUiSfx('invalid');
      resourceBar.showMessage('Bauplatz ungültig — tippe eine freie Stelle auf der Karte an.', true);
      return;
    }
    if (isBlueprint) {
      blueprints.push({
        id: nextBlueprintId++,
        buildingId: tool.buildingId,
        x: hoverGrid.x,
        y: hoverGrid.y,
        sizeX: check.sizeX,
        sizeY: check.sizeY,
        rotation: check.rotation,
      });
      syncBlueprints();
      audio.playUiSfx('click');
      resourceBar.showMessage(`📐 Blaupause platziert (${blueprints.length}) — per Klick oder 🔨 bauen.`);
      refreshHoverPreview();
      return;
    }
    worker.postMessage({
      type: 'PLACE_BUILDING',
      buildingId: tool.buildingId,
      x: hoverGrid.x,
      y: hoverGrid.y,
      rotation: buildRotation,
    } satisfies MainToSimMessage);
    refreshHoverPreview();
  };

  const confirmTouchDemolish = (): void => {
    const tool = buildMenu.getActiveTool();
    if (tool.kind !== 'demolish' || !hoverGrid || !worldMirror) return;
    const bid = worldMirror.grid.getBuildingIdAt(hoverGrid.x, hoverGrid.y);
    if (bid <= 0) {
      const bp = findBlueprintAt(hoverGrid.x, hoverGrid.y);
      if (bp) {
        blueprints = blueprints.filter((p) => p.id !== bp.id);
        syncBlueprints();
        audio.playUiSfx('click');
        hoverGrid = null;
        refreshHoverPreview();
        return;
      }
      audio.playUiSfx('invalid');
      return;
    }
    worker.postMessage({ type: 'DEMOLISH', x: hoverGrid.x, y: hoverGrid.y } satisfies MainToSimMessage);
    hoverGrid = null;
    refreshHoverPreview();
  };

  assets.setOnCategoryLoaded(() => {
    mapRenderer.refreshTextures();
    refreshHoverPreview();
  });

  app.canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    console.warn('[WebGL] Context lost — waiting for restore');
  });
  app.canvas.addEventListener('webglcontextrestored', () => {
    console.warn('[WebGL] Context restored — re-uploading textures and rebuilding tilemaps');
    void assets.restoreAllTexturesAfterContextLoss().then(() => {
      if (currentMap) {
        waterLayer.setMap(currentMap);
        mapRenderer.rebuildAfterContextRestore();
        if (worldMirror) {
          territoryOverlay.rebuild(worldMirror.grid, camera.getRotation());
          atmosphereLayer.syncLightSources(worldMirror.buildings, activeFires, camera.getRotation());
        }
        if (clientFog) {
          fogOverlay.setGrid(clientFog, camera.getRotation());
        }
      }
      refreshHoverPreview();
    });
  });

  const setTool = (tool: ActiveTool): void => {
    buildMenu.setActiveTool(tool);
    roadDragStart = null;
    pathTestStart = null;
    movingBuildingId = null;
    if (tool.kind === 'move') {
      resourceBar.showMessage('✥ Verschieben aktiv — klicke ein eigenes Gebäude zum Umsetzen (25 G).');
    }
    if (tool.kind === 'build') {
      const reqTier = getRequiredBuildingTier(tool.buildingId, rawGameData);
      const neededCats = AssetLoader.getCategoriesForTier(reqTier);
      if (tool.buildingId === BUILDINGS.FORESTER && !neededCats.includes('buildings-pioneers')) {
        void assets.ensureCategories([...neededCats, 'buildings-pioneers']);
      } else if (neededCats.length > 0) {
        void assets.ensureCategories(neededCats);
      }
    }
    if (tool.kind !== 'none') {
      touchShipCommandId = null;
      selectedGroundUnitId = null;
      selectedShipInspectorId = null;
      armyCommandMode = false;
      inspectedBuildingId = null;
      statsPanel.showInspector(null);
    }
    if (tool.kind === 'build' && isRoadBuildingId(tool.buildingId)) {
      touchRoadDrawMode = true;
    }
    if (isTouchUiActive && tool.kind === 'build' && !isRoadBuildingId(tool.buildingId)) {
      camera.getCenterGrid(camCenterGrid);
      hoverGrid = { x: Math.round(camCenterGrid.x), y: Math.round(camCenterGrid.y) };
    } else if (isTouchUiActive && (tool.kind === 'demolish' || tool.kind === 'eyedropper')) {
      hoverGrid = null;
    }
    updateCameraDragPolicy();
    territoryOverlay.setEmphasized(tool.kind === 'build');
    if (tool.kind !== 'pathTest') {
      lastPathResult = null;
      buildPreview.clearPath();
    }
    refreshHoverPreview();
  };

  const copyBuildingToTool = (buildingId: number, rotation?: number): void => {
    if (!isPlayerBuildableId(buildingId)) {
      audio.playUiSfx('invalid');
      resourceBar.showMessage('Dieses Objekt kann nicht als Bauvorlage kopiert werden.', true);
      return;
    }
    const reqTier = getRequiredBuildingTier(buildingId, rawGameData);
    const bName = getGermanBuildingName(buildingId, rawGameData);
    if (reqTier > unlockedTier) {
      audio.playUiSfx('invalid');
      const hint = TIER_UNLOCK_HINTS_DE[reqTier] ?? '';
      resourceBar.showMessage(
        `🔒 ${bName} benötigt ${getTierNameDe(reqTier)} (Stufe ${reqTier}). ${hint}`,
        true,
      );
      return;
    }
    if (rotation === 45 || rotation === 135 || rotation === 225 || rotation === 315) {
      buildRotation = rotation;
    }
    audio.playUiSfx('click');
    setTool({ kind: 'build', buildingId });
    resourceBar.showMessage(`📋 ${bName} kopiert — bereit zum Bauen.`);
  };

  const startLoadedMapData = (mapData: MapData, seed: number): void => {
    currentMap = mapData;
    lastAutoSaveTick = 0;
    worldMirror = new WorldMirror(mapData, rawGameData);
    territoryOverlay.clear();
    fogOverlay.clear();
    clientFog = null;
    mapRenderer.setFogGrid(null);
    minimap.setFogGrid(null);
    statusBadgeOverlay.clear();
    eventLogPanel.reset();
    viewSync.clear();
    viewSync.setSnapshotIntervalTicks(1);
    unitsDirty = false;
    selectedGroundUnitId = null;
    selectedShipInspectorId = null;
    armyCommandMode = false;
    touchShipCommandId = null;
    shipPanel.setSelectedShipId(null);
    setTool({ kind: 'none' });

    const focusBounds = mapData.islands[0] ?? mapData.bounds;
    camera.centerOnGrid((focusBounds.minX + focusBounds.maxX) * 0.5, (focusBounds.minY + focusBounds.maxY) * 0.5);
    waterLayer.setMap(mapData);
    atmosphereLayer.setMapBounds(mapData, camera.getRotation());
    minimap.setMap(mapData);
    startOverlay.syncSelections(mapData.id, activeScenarioId, activeDifficulty, activeMatchSettings);
    inspectedBuildingId = null;
    inspectedIslandId = null;
    warehouseHoverIslandId = null;
    statsPanel.showInspector(null);
    buildPreview.clearRangeOverlays();
    if (!initialBootCompleted) {
      const displayMap = getGermanMapName(mapData.id, mapData.name);
      loadingOverlay.setStage('map', 'done');
      loadingOverlay.setStage('sim', 'active');
      loadingOverlay.setProgress(95, 'Starte Simulations-Worker…', 'Erzeuge Welt, Natur & Startflotte');
      loadingOverlay.pushLog(`✓ Karte "${displayMap}" geladen (${mapData.tiles.length} Kacheln)`);
    }
    if (multiplayerActive) {
      multiplayerActive = false;
      mpPingMode = false;
      mpLockstep?.stop();
      mpLockstep = null;
      mpClient?.disconnect();
      mpClient = null;
      multiplayerOverlay.showConnectView();
      setLocalPlayerFaction(FACTIONS.PLAYER);
    }
    rawWorker.postMessage({
      type: 'INIT',
      seed,
      mapData,
      gameData: rawGameData,
      scenario: activeScenario,
      enforceTierUnlocks: true,
      difficulty: activeDifficulty,
      enableConstructionSites: true,
      enforceStorageLimits: true,
      enforceFertilities: true,
      enableFiniteDeposits: true,
      enableTreeRegrowth: true,
      matchSettings: activeMatchSettings,
    } satisfies MainToSimMessage);
  };

  const exitMultiplayerSession = (): void => {
    multiplayerActive = false;
    mpPingMode = false;
    multiplayerOverlay.setPingModeActive(false);
    mpLockstep?.stop();
    mpLockstep = null;
    mpClient?.disconnect();
    mpClient = null;
    multiplayerOverlay.showConnectView();
    setLocalPlayerFaction(FACTIONS.PLAYER);
    viewSync.setSnapshotIntervalTicks(1);
  };

  const startMultiplayerMatch = async (room: MultiplayerRoomState, startTurn: number): Promise<void> => {
    activeScenario = null;
    activeScenarioId = 'freeplay';
    activeDifficulty = room.settings.difficulty;
    activeMatchSettings = { ...room.settings.matchSettings };

    let mapData: MapData;
    if (room.settings.mapId === 'random' || room.settings.mapId === RANDOM_MAP_ID) {
      const cfg = room.settings.randomMap ?? {
        seed: room.settings.seed,
        size: 'medium' as const,
        islandCount: 4,
        richness: 'normal' as const,
      };
      mapData = generateRandomMap(cfg);
    } else {
      const entry = rawMapIndex.find((m) => m.id === room.settings.mapId) ?? rawMapIndex[0]!;
      mapData = await loadMapByEntry(entry);
    }

    const myFactionId = mpClient?.getFactionId() ?? FACTIONS.PLAYER;
    setLocalPlayerFaction(myFactionId);
    multiplayerActive = true;
    mpPingMode = false;
    multiplayerOverlay.setPingModeActive(false);

    currentMap = mapData;
    lastAutoSaveTick = 0;
    worldMirror = new WorldMirror(mapData, rawGameData, myFactionId);
    territoryOverlay.clear();
    fogOverlay.clear();
    clientFog = null;
    mapRenderer.setFogGrid(null);
    minimap.setFogGrid(null);
    statusBadgeOverlay.clear();
    eventLogPanel.reset();
    viewSync.clear();
    viewSync.setSnapshotIntervalTicks(MP_TURN_TICKS);
    unitsDirty = false;
    selectedGroundUnitId = null;
    selectedShipInspectorId = null;
    armyCommandMode = false;
    touchShipCommandId = null;
    shipPanel.setSelectedShipId(null);
    setTool({ kind: 'none' });

    const myIdx = Math.max(
      0,
      room.players.findIndex((p) => p.factionId === myFactionId),
    );
    const focusBounds = mapData.islands[myIdx % Math.max(1, mapData.islands.length)] ?? mapData.bounds;
    camera.centerOnGrid((focusBounds.minX + focusBounds.maxX) * 0.5, (focusBounds.minY + focusBounds.maxY) * 0.5);
    waterLayer.setMap(mapData);
    atmosphereLayer.setMapBounds(mapData, camera.getRotation());
    minimap.setMap(mapData);
    inspectedBuildingId = null;
    inspectedIslandId = null;
    warehouseHoverIslandId = null;
    statsPanel.showInspector(null);
    buildPreview.clearRangeOverlays();

    mpLockstep?.stop();
    mpLockstep = new LockstepController({
      submitTurn: (turn, commands, stateHash, stateHashTurn) => {
        mpClient?.submitTurn(turn, commands, stateHash, stateHashTurn);
      },
      executeTurn: (turn, batches, ticksPerTurn) => {
        rawWorker.postMessage({
          type: 'STEP_LOCKSTEP_TURN',
          turn,
          batches,
          ticksPerTurn,
        } satisfies MainToSimMessage);
      },
    });
    mpLockstep.setSpeedMultiplier(room.speedMultiplier);
    mpLockstep.setPaused(room.paused);

    rawWorker.postMessage({
      type: 'INIT_MULTIPLAYER',
      seed: room.settings.seed,
      mapData,
      gameData: rawGameData,
      humanPlayers: room.players.map((p) => ({
        factionId: p.factionId,
        name: p.name,
        color: p.color,
        aiTakeover: p.aiTakeover,
      })),
      localPlayerId: myFactionId,
      enforceTierUnlocks: true,
      difficulty: room.settings.difficulty,
      enableConstructionSites: true,
      enforceStorageLimits: true,
      enforceFertilities: true,
      enableFiniteDeposits: true,
      enableTreeRegrowth: true,
      matchSettings: room.settings.matchSettings,
    } satisfies MainToSimMessage);

    startOverlay.hide();
    multiplayerOverlay.updateRoomState(room);
    mpLockstep.start(startTurn);
    resourceBar.showMessage(`🌐 Multiplayer-Partie in Raum ${room.roomCode} gestartet!`);
  };

  const ensureMultiplayerClient = (): MultiplayerClient => {
    if (mpClient) return mpClient;
    mpClient = new MultiplayerClient({
      onConnected: (factionId, room) => {
            setLocalPlayerFaction(factionId);
        multiplayerOverlay.updateRoomState(room);
        if (room.phase === 'playing' && !multiplayerActive) {
          void startMultiplayerMatch(room, 0);
        }
      },
      onRoomState: (room) => {
            multiplayerOverlay.updateRoomState(room);
        if (multiplayerActive && mpLockstep) {
          mpLockstep.setPaused(room.paused);
          mpLockstep.setSpeedMultiplier(room.speedMultiplier);
          hud.setActiveSpeedButton(room.paused ? 0 : room.speedMultiplier);
          viewSync.setSpeedMultiplier(room.speedMultiplier);
        }
      },
      onMatchStarted: (room, startTurn) => {
        void startMultiplayerMatch(room, startTurn);
      },
      onCommitTurn: (turn, batches) => {
        mpLockstep?.onCommitTurn(turn, batches);
      },
      onChatEvent: (entry) => {
        multiplayerOverlay.appendChatMessage(entry);
        if (!entry.isSystem) audio.playUiSfx('events_click');
      },
      onMapPing: (ping) => {
        buildPreview.addMapPing(ping.x, ping.y, ping.color);
        minimap.addMapPing(ping.x, ping.y, ping.color);
        audio.playUiSfx('ships_bell');
        resourceBar.showMessage(`📍 ${ping.senderName} markiert (${ping.x}, ${ping.y})`);
      },
      onRequestSnapshot: (targetPeerId) => {
        if (!multiplayerActive || !currentMap) return;
        rawWorker.postMessage({
          type: 'REQUEST_MP_SNAPSHOT',
          targetPeerId,
          turn: mpLockstep?.getNextExecuteTurn() ?? 0,
          mapId: currentMap.id,
        } satisfies MainToSimMessage);
      },
      onSyncSnapshot: (turn, snapshot) => {
        if (!currentMap) return;
        rawWorker.postMessage({
          type: 'APPLY_MP_SNAPSHOT',
          snapshot,
          mapData: currentMap,
          gameData: rawGameData,
          localPlayerId,
          turn,
        } satisfies MainToSimMessage);
        mpLockstep?.resetToTurn(turn);
        resourceBar.showMessage('🔄 Spielstand mit dem Host synchronisiert!');
      },
      onError: (message) => {
        multiplayerOverlay.setStatus(message, true);
        resourceBar.showMessage(message, true);
      },
      onDisconnected: (reason, willRetry) => {
        if (willRetry) {
          resourceBar.showMessage(`⚠ Verbindung verloren (${reason}) — verbinde erneut…`, true);
        } else if (multiplayerActive) {
          resourceBar.showMessage(`⚠ Multiplayer-Verbindung getrennt (${reason}).`, true);
        } else {
          multiplayerOverlay.setStatus(`Verbindung getrennt: ${reason}`, true);
        }
      },
      onPingUpdate: (rttMs) => {
        multiplayerOverlay.setRtt(rttMs);
      },
    });
    return mpClient;
  };

  const initialMpClient = ensureMultiplayerClient();
  multiplayerOverlay.bind(rawMapIndex, initialMpClient.peerId, {
    onCreateRoom: async (serverUrl, playerName) => {
      try {
        const roomCode = await MultiplayerClient.createRoom(serverUrl);
        const client = ensureMultiplayerClient();
        client.connect(serverUrl, roomCode, playerName);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Raum konnte nicht erstellt werden.';
        multiplayerOverlay.setStatus(msg, true);
      }
    },
    onJoinRoom: (serverUrl, roomCode, playerName) => {
      const client = ensureMultiplayerClient();
      client.connect(serverUrl, roomCode, playerName);
    },
    onLeaveRoom: () => {
      exitMultiplayerSession();
    },
    onToggleReady: (ready) => {
      mpClient?.setReady(ready);
    },
    onUpdateSettings: (settings) => {
      mpClient?.updateSettings(settings);
    },
    onStartMatch: () => {
      mpClient?.startMatch();
    },
    onSendChat: (text) => {
      mpClient?.sendChat(text);
    },
    onForceAiTakeover: (targetPeerId) => {
      mpClient?.forceAiTakeover(targetPeerId);
    },
    onTogglePingMode: () => {
      mpPingMode = !mpPingMode;
      multiplayerOverlay.setPingModeActive(mpPingMode);
      if (mpPingMode) {
        resourceBar.showMessage('📍 Klicke auf die Karte, um einen Ping für alle Mitspieler zu setzen.');
      }
    },
  });

  const openMap = async (entry: MapIndexEntry): Promise<void> => {
    const displayMap = getGermanMapName(entry.id, entry.name);
    hud.setStatus(`Lade Karte "${displayMap}"...`);
    if (!initialBootCompleted) {
      loadingOverlay.pushLog(`⬇ Karte: ${displayMap} (${entry.file})`);
      loadingOverlay.setProgress(89, `Lade Karte "${displayMap}"…`, `${entry.width}×${entry.height} Kacheln`);
    }
    const mapData = await loadMapByEntry(entry);
    startLoadedMapData(mapData, WORLD_SEED);
  };

  const openRandomMap = (settings: MatchSettings): void => {
    const cfg = settings.randomMapConfig ?? { seed: 4242, size: 'medium' as const };
    hud.setStatus(`Generiere Zufallsarchipel #${cfg.seed}...`);
    const mapData = generateRandomMap(cfg);
    startLoadedMapData(mapData, cfg.seed);
    resourceBar.showMessage(`🎲 ${mapData.name} (${mapData.islands.length} Inseln) erzeugt!`);
  };

  const sortedMaps = sortMapsForMenu(rawMapIndex);
  const initialEntry = pickDefaultMapEntry(rawMapIndex);
  if (!initialEntry) throw new Error('No converted maps found in maps/index.json');

  const refreshSaveSlotsUI = async (): Promise<void> => {
    const slots = await listSaveSlots().catch(() => []);
    startOverlay.renderSaveSlots(slots);
  };

  const importSnapshotIntoWorker = async (snapshot: SaveGameSnapshot, label: string): Promise<void> => {
    let mapData: MapData | null = null;
    if (snapshot.matchSettings?.randomMapConfig) {
      mapData = generateRandomMap(snapshot.matchSettings.randomMapConfig);
    } else if (snapshot.mapId.startsWith('random-')) {
      const parts = snapshot.mapId.split('-');
      const parsedSeed = Number.parseInt(parts[1] ?? String(snapshot.seed), 10) || snapshot.seed;
      const parsedSize = parts[2] === 'small' || parts[2] === 'large' ? parts[2] : 'medium';
      mapData = generateRandomMap({ seed: parsedSeed, size: parsedSize });
    } else {
      const entry = rawMapIndex.find((m) => m.id === snapshot.mapId);
      if (!entry) {
        resourceBar.showMessage(`Karte "${snapshot.mapId}" nicht gefunden.`, true);
        return;
      }
      mapData = currentMap?.id === entry.id ? currentMap : await loadMapByEntry(entry);
      hud.setSelectedMap(entry.id);
    }
    if (snapshot.difficulty) activeDifficulty = snapshot.difficulty;
    if (snapshot.matchSettings) activeMatchSettings = { ...snapshot.matchSettings };
    currentMap = mapData;
    lastAutoSaveTick = snapshot.tick;
    startOverlay.syncSelections(mapData.id, activeScenarioId, activeDifficulty, activeMatchSettings);
    worldMirror = new WorldMirror(mapData, rawGameData);
    territoryOverlay.clear();
    fogOverlay.clear();
    clientFog = null;
    mapRenderer.setFogGrid(null);
    minimap.setFogGrid(null);
    statusBadgeOverlay.clear();
    viewSync.clear();
    viewSync.setSnapshotIntervalTicks(1);
    unitsDirty = false;
    selectedGroundUnitId = null;
    selectedShipInspectorId = null;
    inspectedBuildingId = null;
    armyCommandMode = false;
    shipPanel.setSelectedShipId(null);
    setTool({ kind: 'none' });
    buildPreview.clearRangeOverlays();
    const focusBounds = mapData.islands[0] ?? mapData.bounds;
    camera.centerOnGrid((focusBounds.minX + focusBounds.maxX) * 0.5, (focusBounds.minY + focusBounds.maxY) * 0.5);
    waterLayer.setMap(mapData);
    atmosphereLayer.setMapBounds(mapData, camera.getRotation());
    minimap.setMap(mapData);
    worker.postMessage({ type: 'IMPORT_SAVE', snapshot, mapData, gameData: rawGameData } satisfies MainToSimMessage);
    resourceBar.showMessage(`${label} (Tick ${snapshot.tick}) geladen.`);
  };

  const selectScenarioById = async (scenarioId: string): Promise<void> => {
    activeScenarioId = scenarioId;
    if (scenarioId === 'freeplay') {
      activeScenario = null;
      startOverlay.syncSelections(currentMap?.id ?? initialEntry.id, activeScenarioId, activeDifficulty, activeMatchSettings);
      worker.postMessage({ type: 'SET_SCENARIO', scenario: null } satisfies MainToSimMessage);
      return;
    }
    const entry = allScenarioIndex.find((s) => s.id === scenarioId);
    if (!entry) return;
    const raw: unknown = CAMPAIGN_SCENARIOS[scenarioId] ?? BUILTIN_SCENARIOS[scenarioId] ?? (await fetchJson(`./${entry.file}`));
    if (!isScenarioDef(raw)) return;
    activeScenario = raw;
    startOverlay.syncSelections(raw.mapId, activeScenarioId, activeDifficulty, activeMatchSettings);
    if (currentMap?.id !== raw.mapId) {
      const targetMap = rawMapIndex.find((m) => m.id === raw.mapId);
      if (targetMap) {
        hud.setSelectedMap(targetMap.id);
        await openMap(targetMap);
        return;
      }
    }
    worker.postMessage({ type: 'SET_SCENARIO', scenario: raw } satisfies MainToSimMessage);
  };

  const startCampaignChapter = async (chapter: CampaignChapterMeta): Promise<void> => {
    audio.unlock();
    audio.playUiSfx('flippage');
    activeDifficulty = chapter.difficulty;
    activeMatchSettings = { ...chapter.matchSettings };
    activeScenarioId = chapter.id;
    activeScenario = chapter.scenario;
    startOverlay.syncSelections(chapter.mapId, chapter.id, activeDifficulty, activeMatchSettings);
    const targetMap = rawMapIndex.find((m) => m.id === chapter.mapId) ?? initialEntry;
    hud.setSelectedMap(targetMap.id);
    await openMap(targetMap);
    advisorBanner.push({
      role: chapter.chapterNumber === 3 ? 'admiral' : chapter.chapterNumber === 2 ? 'treasurer' : 'governor',
      title: `${chapter.speakerIcon} Kapitel ${chapter.romanNumeral}: ${chapter.title}`,
      text: chapter.storyBlurb,
      severity: 'info',
    });
  };

  const initialSlots = await listSaveSlots().catch(() => []);
  const hasQuickSave = initialSlots.length > 0;

  minimap.bind({
    onNavigateGrid: (gx, gy) => {
      camera.centerOnGrid(gx, gy);
    },
  });

  startOverlay.bind(rawMapIndex, allScenarioIndex, initialEntry.id, hasQuickSave, {
    onStartCampaignChapter: (chapter) => {
      void startCampaignChapter(chapter).catch((err: unknown) => console.error(err));
    },
    onStartOrResume: async (mapId, scenarioId, difficulty, matchSettings) => {
      audio.unlock();
      audio.playUiSfx('click');
      const settingsChanged =
        difficulty !== activeDifficulty ||
        JSON.stringify(matchSettings) !== JSON.stringify(activeMatchSettings);
      activeDifficulty = difficulty;
      activeMatchSettings = matchSettings;
      const prevMapId = currentMap?.id;

      if (scenarioId !== activeScenarioId) {
        await selectScenarioById(scenarioId);
      }
      if (scenarioId === 'freeplay' && mapId === RANDOM_MAP_ID) {
        openRandomMap(matchSettings);
        return;
      }
      if (scenarioId === 'freeplay' && mapId !== currentMap?.id) {
        const target = rawMapIndex.find((m) => m.id === mapId);
        if (target) {
          hud.setSelectedMap(target.id);
          await openMap(target);
          return;
        }
      }
      if (settingsChanged && currentMap?.id === prevMapId) {
        if (mapId === RANDOM_MAP_ID || currentMap?.id.startsWith('random-')) {
          openRandomMap(matchSettings);
        } else {
          const target = rawMapIndex.find((m) => m.id === (currentMap?.id ?? mapId)) ?? initialEntry;
          await openMap(target);
        }
      }
    },
    onLoadSaved: (slotId) => {
      audio.unlock();
      const loadPromise = slotId
        ? loadFromIndexedDb(slotId)
        : listSaveSlots().then((slots) => (slots[0] ? loadFromIndexedDb(slots[0].slotId) : loadFromIndexedDb()));
      loadPromise
        .then((snap) => {
          if (!snap) {
            resourceBar.showMessage('Kein Spielstand gefunden.', true);
            return;
          }
          return importSnapshotIntoWorker(snap, slotId ? `Spielstand "${slotId}"` : 'Letzter Spielstand');
        })
        .catch((err: unknown) => {
          resourceBar.showMessage(err instanceof Error ? err.message : 'Fehler beim Laden.', true);
        });
    },
    onSaveNamed: (name) => {
      if (!currentMap) return;
      const requestId = nextSaveReqId++;
      pendingSaveModes.set(requestId, { kind: 'named', name });
      worker.postMessage({ type: 'EXPORT_SAVE', requestId, mapId: currentMap.id } satisfies MainToSimMessage);
    },
    onDeleteSave: (slotId) => {
      deleteSaveSlot(slotId)
        .then(() => {
          resourceBar.showMessage('Spielstand gelöscht.');
          return refreshSaveSlotsUI();
        })
        .catch((err: unknown) => {
          resourceBar.showMessage(err instanceof Error ? err.message : 'Löschen fehlgeschlagen.', true);
        });
    },
    onExportSaveSlot: (slotId) => {
      loadFromIndexedDb(slotId)
        .then((snap) => {
          if (!snap) return;
          downloadSnapshotJson(snap, slotId);
          resourceBar.showMessage(`Spielstand "${slotId}" als JSON exportiert.`);
        })
        .catch(() => {});
    },
    onOpenMenu: () => {
      void refreshSaveSlotsUI();
    },
  });
  startOverlay.renderSaveSlots(initialSlots);

  const applyInviteRoomFromUrl = (): void => {
    const inviteCode = parseInviteRoomCodeFromHash();
    if (!inviteCode) return;
    multiplayerOverlay.prefillRoomCode(inviteCode);
    startOverlay.show('mp');
  };
  applyInviteRoomFromUrl();
  window.addEventListener('hashchange', applyInviteRoomFromUrl);

  hud.bind(sortedMaps, initialEntry.id, {
    onSelectMap: (mapId) => {
      const target = rawMapIndex.find((m) => m.id === mapId);
      if (target) openMap(target).catch((err: unknown) => console.error(err));
    },
    onRotateLeft: () => camera.rotateBy(-1),
    onRotateRight: () => camera.rotateBy(1),
    onZoomIn: () => {
      camera.zoomBy(1.25);
      audio.playUiSfx('click');
    },
    onZoomOut: () => {
      camera.zoomBy(0.8);
      audio.playUiSfx('click');
    },
    onTouchUiPrefChange: (pref) => {
      touchUiPref = pref;
      syncTouchUiMode();
    },
    onSpeedChange: (speed) => applySpeed(speed),
    onQualityChange: (quality) => {
      waterLayer.setQuality(quality);
      atmosphereLayer.setQuality(quality);
      livingWorld.setQuality(quality);
    },
    onToggleAudio: () => audio.toggleMuted(),
    onSaveIndexedDb: () => {
      if (!currentMap) return;
      const requestId = nextSaveReqId++;
      pendingSaveModes.set(requestId, { kind: 'idb' });
      worker.postMessage({ type: 'EXPORT_SAVE', requestId, mapId: currentMap.id } satisfies MainToSimMessage);
    },
    onLoadIndexedDb: () => {
      loadFromIndexedDb()
        .then((snap) => {
          if (!snap) {
            resourceBar.showMessage('Kein gespeicherter Spielstand in IndexedDB gefunden.', true);
            return;
          }
          startOverlay.hide();
          return importSnapshotIntoWorker(snap, 'Schnellspeicherung');
        })
        .catch((err: unknown) => {
          resourceBar.showMessage(err instanceof Error ? err.message : 'Fehler beim Laden.', true);
        });
    },
    onExportJson: () => {
      if (!currentMap) return;
      const requestId = nextSaveReqId++;
      pendingSaveModes.set(requestId, { kind: 'download' });
      worker.postMessage({ type: 'EXPORT_SAVE', requestId, mapId: currentMap.id } satisfies MainToSimMessage);
    },
    onImportJson: (jsonText) => {
      try {
        const snap = parseImportedSnapshot(jsonText);
        startOverlay.hide();
        importSnapshotIntoWorker(snap, 'JSON-Spielstand').catch((err: unknown) => {
          resourceBar.showMessage(err instanceof Error ? err.message : 'Import fehlgeschlagen.', true);
        });
      } catch (err: unknown) {
        resourceBar.showMessage(err instanceof Error ? err.message : 'Ungültiges JSON.', true);
      }
    },
  });

  const getIdlePlayerShips = (): ShipSummary[] =>
    currentShips.filter(
      (s) =>
        s.ownerId === localPlayerId &&
        !s.onExpedition &&
        s.state === 'IDLE' &&
        !s.tradeRoute?.enabled,
    );

  const refreshQuickJumpCounts = (): void => {
    const idleCount = getIdlePlayerShips().length;
    const bnCount = lastEconomyStats?.bottlenecks?.length ?? 0;
    hud.setQuickJumpCounts(idleCount, bnCount);
  };

  const cycleIdleShip = (): void => {
    const idle = getIdlePlayerShips();
    if (idle.length === 0) {
      resourceBar.showMessage('Alle Schiffe sind beschäftigt oder auf Handelsroute.');
      return;
    }
    const target = idle[idleShipCycleIdx % idle.length]!;
    idleShipCycleIdx = (idleShipCycleIdx + 1) % idle.length;
    shipPanel.setSelectedShipId(target.id);
    shipPanel.setVisible(true);
    refreshShipPanel(true);
    camera.centerOnGrid(target.x, target.y);
    audio.playUiSfx('click');
    resourceBar.showMessage(`⛵ Untätiges Schiff: ${target.name} (${idle.length} verfügbar)`);
  };

  const cycleBottleneck = (): void => {
    const bns = lastEconomyStats?.bottlenecks ?? [];
    if (bns.length === 0) {
      resourceBar.showMessage('✓ Keine Produktionsengpässe — alle Betriebe laufen rund!');
      return;
    }
    const bn = bns[bottleneckCycleIdx % bns.length]!;
    bottleneckCycleIdx = (bottleneckCycleIdx + 1) % bns.length;
    camera.centerOnGrid(bn.x, bn.y);
    inspectedBuildingId = bn.buildingId;
    worker.postMessage({ type: 'INSPECT_BUILDING', buildingInstanceId: bn.buildingId } satisfies MainToSimMessage);
    audio.playUiSfx('click');
    const reasonDe =
      bn.reason === 'NO_ROAD'
        ? 'Keine Straßenanbindung'
        : bn.reason === 'STORAGE_FULL'
          ? 'Lager voll'
          : 'Fehlender Rohstoff';
    resourceBar.showMessage(`⚠ Engpass: ${bn.label} — ${reasonDe}`);
  };

  hud.bindQuickJumps(cycleIdleShip, cycleBottleneck);

  syncTouchUiMode();
  window.addEventListener('resize', () => {
    shipPanel.setCollapsible(isTouchUiActive || window.innerWidth <= 1180);
  });

  touchActionBar.bind({
    onConfirmBuild: () => {
      audio.unlock();
      confirmTouchBuild();
    },
    onRotateBuild: () => {
      audio.playUiSfx('click');
      buildRotation = stepCameraRotation(buildRotation, 1);
      refreshHoverPreview();
    },
    onToggleRoadMode: () => {
      audio.playUiSfx('click');
      touchRoadDrawMode = !touchRoadDrawMode;
      roadDragStart = null;
      updateCameraDragPolicy();
      refreshHoverPreview();
    },
    onConfirmDemolish: () => {
      audio.unlock();
      confirmTouchDemolish();
    },
    onCancelTool: () => {
      audio.playUiSfx('click');
      setTool({ kind: 'none' });
    },
    onFocusSelectedUnit: () => {
      if (armyCommandMode) {
        const soldier = currentGroundUnits.find((u) => u.ownerId === localPlayerId);
        if (soldier) camera.centerOnGrid(soldier.x, soldier.y);
        return;
      }
      if (selectedGroundUnitId !== null) {
        const soldier = currentGroundUnits.find((u) => u.id === selectedGroundUnitId);
        if (soldier) camera.centerOnGrid(soldier.x, soldier.y);
        return;
      }
      const sid = touchShipCommandId ?? shipPanel.getSelectedShipId();
      if (sid !== null) {
        const s = currentShips.find((item) => item.id === sid);
        if (s) camera.centerOnGrid(s.x, s.y);
      }
    },
    onDeselectUnit: () => {
      audio.playUiSfx('click');
      selectedGroundUnitId = null;
      armyCommandMode = false;
      touchShipCommandId = null;
      syncTouchActionBar();
    },
  });

  buildMenu.bind(
    {
      onSelectTool: (tool) => {
        audio.unlock();
        audio.playUiSfx('click');
        setTool(tool);
      },
      onRotateBuilding: () => {
        audio.playUiSfx('click');
        buildRotation = stepCameraRotation(buildRotation, 1);
        refreshHoverPreview();
      },
      onLockedBuildingClick: (buildingId, requiredTier) => {
        audio.unlock();
        audio.playUiSfx('invalid');
        const bName = getGermanBuildingName(buildingId, rawGameData);
        const hint = TIER_UNLOCK_HINTS_DE[requiredTier] ?? '';
        resourceBar.showMessage(
          `🔒 ${bName} benötigt ${getTierNameDe(requiredTier)} (Stufe ${requiredTier}). ${hint}`,
          true,
        );
      },
      onToggleBlueprintMode: (enabled) => {
        audio.unlock();
        audio.playUiSfx('click');
        resourceBar.showMessage(
          enabled
            ? '📐 Blaupausen-Modus aktiv: kostenlos vorplanen, später per Klick oder 🔨 bauen.'
            : '📐 Blaupausen-Modus deaktiviert.',
        );
        refreshHoverPreview();
      },
      onBuildAllBlueprints: () => {
        audio.unlock();
        buildAllBlueprints();
      },
    },
    rawGameData,
  );

  // On compact smartphone screens (e.g. iPhone portrait/landscape), start with slim HUD + collapsed
  // build menu & minimap so ~88% of the screen stays open; 1 tap expands any bar or hides all HUD.
  if (isCompactPhoneViewport()) {
    hud.setCompact(true);
    buildMenu.setVisible(false);
    minimap.setCollapsed(true);
  }

  const startShipCommand = (shipId: number): void => {
    audio.unlock();
    audio.playUiSfx('ships_bell');
    selectedGroundUnitId = null;
    armyCommandMode = false;
    inspectedBuildingId = null;
    selectedShipInspectorId = shipId;
    touchShipCommandId = shipId;
    shipPanel.setSelectedShipId(shipId);
    setTool({ kind: 'none' });
    const s = currentShips.find((item) => item.id === shipId);
    if (s) {
      camera.centerOnGrid(s.x, s.y);
      resourceBar.showMessage(`${s.name} bereit — tippe auf Wasser zum Segeln oder auf Feinde zum Angreifen.`);
    }
    refreshUnitInspector();
    syncTouchActionBar();
  };

  const startArmyCommand = (): void => {
    audio.unlock();
    audio.playUiSfx('click');
    const count = currentGroundUnits.filter((u) => u.ownerId === localPlayerId).length;
    if (count <= 0) {
      resourceBar.showMessage('Keine Soldaten an Land verfügbar.', true);
      return;
    }
    setTool({ kind: 'none' });
    selectedGroundUnitId = null;
    selectedShipInspectorId = null;
    inspectedBuildingId = null;
    touchShipCommandId = null;
    armyCommandMode = true;
    resourceBar.showMessage(
      isTouchUiActive
        ? `⚔ Alle ${count} Soldaten bereit — tippe auf Land oder Feind zum Befehlen.`
        : `⚔ Alle ${count} Soldaten bereit — Links- oder Rechtsklick auf Land/Feind zum Marschieren/Angreifen.`,
    );
    refreshUnitInspector();
    refreshRangeOverlays();
    syncTouchActionBar();
  };

  shipPanel.bind({
    onSelectShip: (shipId) => {
      selectedGroundUnitId = null;
      armyCommandMode = false;
      if (shipId !== null) {
        inspectedBuildingId = null;
        selectedShipInspectorId = shipId;
        refreshRangeOverlays();
        refreshUnitInspector();
      }
    },
    onFocusShip: (shipId) => {
      const s = currentShips.find((item) => item.id === shipId);
      if (s) camera.centerOnGrid(s.x, s.y);
    },
    onCommandShip: (shipId) => startShipCommand(shipId),
    onSetShipEscort: (shipId, targetShipId) => {
      audio.unlock();
      audio.playUiSfx('click');
      worker.postMessage({ type: 'SET_SHIP_ESCORT', shipId, targetShipId } satisfies MainToSimMessage);
    },
    onStartShipPatrol: (shipId, cancel) => {
      audio.unlock();
      audio.playUiSfx('click');
      if (cancel) {
        patrolCommandShipId = null;
        worker.postMessage({ type: 'SET_SHIP_PATROL', shipId } satisfies MainToSimMessage);
      } else {
        patrolCommandShipId = shipId;
        buildMenu.setActiveTool({ kind: 'none' });
        resourceBar.showMessage('🔁 Klicke/Tippe auf eine Wasserstelle für den Patrouillen-Endpunkt (ESC zum Abbrechen).');
      }
    },
    onEmbarkSoldiers: (shipId) => {
      audio.unlock();
      audio.playUiSfx('click');
      worker.postMessage({ type: 'EMBARK_SOLDIERS', shipId } satisfies MainToSimMessage);
    },
    onDisembarkSoldiers: (shipId) => {
      audio.unlock();
      audio.playUiSfx('click');
      worker.postMessage({ type: 'DISEMBARK_SOLDIERS', shipId } satisfies MainToSimMessage);
    },
    onCommandArmy: () => startArmyCommand(),
    onSetArmyStance: (stance) => {
      audio.unlock();
      audio.playUiSfx('click');
      worker.postMessage({ type: 'SET_ARMY_STANCE', stance } satisfies MainToSimMessage);
    },
    onSelectSettlement: (islandId) => {
      worker.postMessage({ type: 'SELECT_SETTLEMENT', islandId } satisfies MainToSimMessage);
    },
    onBuildShip: (unitTypeId) => {
      if (!worldMirror) return;
      for (const b of worldMirror.buildings.values()) {
        if (b.buildingId === BUILDINGS.BOAT_BUILDER && worldMirror.grid.getIslandId(b.x, b.y) === activeIslandId) {
          worker.postMessage({ type: 'BUILD_SHIP', boatBuilderId: b.id, unitTypeId } satisfies MainToSimMessage);
          return;
        }
      }
    },
    onRepairShip: (shipId) => {
      worker.postMessage({ type: 'REPAIR_SHIP', shipId } satisfies MainToSimMessage);
    },
    onSetTradeRoute: (shipId, route) => {
      worker.postMessage({ type: 'SET_TRADE_ROUTE', shipId, route } satisfies MainToSimMessage);
    },
    onTransferShipCargo: (shipId, warehouseId, resourceId, amount) => {
      audio.unlock();
      worker.postMessage({
        type: 'TRANSFER_SHIP_CARGO',
        shipId,
        warehouseId,
        resourceId,
        amount,
      } satisfies MainToSimMessage);
    },
    onTradeShipWithPartner: (shipId, partnerKind, partnerId, resourceId, amount) => {
      audio.unlock();
      worker.postMessage({
        type: 'TRADE_SHIP_WITH_PARTNER',
        shipId,
        partnerKind,
        partnerId,
        resourceId,
        amount,
      } satisfies MainToSimMessage);
    },
    onSetWarehouseTrade: (warehouseId, resourceId, mode, limit) => {
      audio.playUiSfx('click');
      worker.postMessage({
        type: 'SET_WAREHOUSE_TRADE',
        warehouseId,
        resourceId,
        mode,
        limit,
      } satisfies MainToSimMessage);
    },
    onRenameWarehouse: (warehouseId, name) => {
      audio.unlock();
      audio.playUiSfx('click');
      worker.postMessage({ type: 'RENAME_WAREHOUSE', warehouseId, name } satisfies MainToSimMessage);
    },
  });

  diplomacyPanel.bind({
    onAction: (factionId, action) => {
      audio.playUiSfx('click');
      worker.postMessage({ type: 'SET_DIPLOMACY', factionId, action } satisfies MainToSimMessage);
    },
    onRespondProposal: (proposalId, accept) => {
      audio.playUiSfx('click');
      worker.postMessage({
        type: 'RESPOND_DIPLOMACY_PROPOSAL',
        proposalId,
        accept,
      } satisfies MainToSimMessage);
    },
  });

  statsPanel.bind(
    {
      onFocusLocation: (x, y) => {
        camera.centerOnGrid(x, y);
        audio.playUiSfx('click');
      },
      onCloseInspector: () => {
        inspectedBuildingId = null;
        inspectedIslandId = null;
        warehouseHoverIslandId = null;
        selectedShipInspectorId = null;
        selectedGroundUnitId = null;
        armyCommandMode = false;
        touchShipCommandId = null;
        patrolCommandShipId = null;
        statsPanel.showInspector(null);
        refreshRangeOverlays();
        syncTouchActionBar();
      },
      onRepairBuilding: (buildingInstanceId) => {
        audio.playUiSfx('build');
        worker.postMessage({ type: 'REPAIR_BUILDING', buildingInstanceId } satisfies MainToSimMessage);
      },
      onUpgradeBuilding: (buildingInstanceId) => {
        audio.playUiSfx('build');
        worker.postMessage({ type: 'UPGRADE_BUILDING', buildingInstanceId } satisfies MainToSimMessage);
      },
      onUpgradeAllHouses: () => {
        audio.unlock();
        audio.playUiSfx('build');
        worker.postMessage({ type: 'UPGRADE_ALL_HOUSES', islandId: activeIslandId } satisfies MainToSimMessage);
      },
      onRecruitSoldier: (barracksId, unitTypeId) => {
        audio.playUiSfx('click');
        worker.postMessage({ type: 'RECRUIT_SOLDIER', barracksId, unitTypeId } satisfies MainToSimMessage);
      },
      onTogglePauseBuilding: (buildingInstanceId) => {
        audio.playUiSfx('click');
        worker.postMessage({ type: 'TOGGLE_BUILDING_PAUSE', buildingInstanceId } satisfies MainToSimMessage);
      },
      onSetTaxRate: (taxRate) => {
        audio.playUiSfx('click');
        worker.postMessage({ type: 'SET_TAX_RATE', taxRate } satisfies MainToSimMessage);
      },
      onSetUpgradeLock: (locked) => {
        audio.playUiSfx('click');
        worker.postMessage({ type: 'SET_UPGRADE_LOCK', locked } satisfies MainToSimMessage);
      },
      onCommandShip: (shipId) => startShipCommand(shipId),
      onSetShipEscort: (shipId, targetShipId) => {
        audio.unlock();
        audio.playUiSfx('click');
        worker.postMessage({ type: 'SET_SHIP_ESCORT', shipId, targetShipId } satisfies MainToSimMessage);
      },
      onStartShipPatrol: (shipId, cancel) => {
        audio.unlock();
        audio.playUiSfx('click');
        if (cancel) {
          patrolCommandShipId = null;
          worker.postMessage({ type: 'SET_SHIP_PATROL', shipId } satisfies MainToSimMessage);
        } else {
          patrolCommandShipId = shipId;
          buildMenu.setActiveTool({ kind: 'none' });
          resourceBar.showMessage('🔁 Klicke/Tippe auf eine Wasserstelle für den Patrouillen-Endpunkt (ESC zum Abbrechen).');
        }
      },
      onEmbarkSoldiers: (shipId) => {
        audio.unlock();
        audio.playUiSfx('click');
        worker.postMessage({ type: 'EMBARK_SOLDIERS', shipId } satisfies MainToSimMessage);
      },
      onDisembarkSoldiers: (shipId) => {
        audio.unlock();
        audio.playUiSfx('click');
        worker.postMessage({ type: 'DISEMBARK_SOLDIERS', shipId } satisfies MainToSimMessage);
      },
      onRepairShip: (shipId) => {
        audio.playUiSfx('build');
        worker.postMessage({ type: 'REPAIR_SHIP', shipId } satisfies MainToSimMessage);
      },
      onTransferShipCargo: (shipId, warehouseId, resourceId, amount) => {
        audio.unlock();
        worker.postMessage({
          type: 'TRANSFER_SHIP_CARGO',
          shipId,
          warehouseId,
          resourceId,
          amount,
        } satisfies MainToSimMessage);
      },
      onTradeShipWithPartner: (shipId, partnerKind, partnerId, resourceId, amount) => {
        audio.unlock();
        worker.postMessage({
          type: 'TRADE_SHIP_WITH_PARTNER',
          shipId,
          partnerKind,
          partnerId,
          resourceId,
          amount,
        } satisfies MainToSimMessage);
      },
      onCommandArmy: () => startArmyCommand(),
      onSetArmyStance: (stance) => {
        audio.unlock();
        audio.playUiSfx('click');
        worker.postMessage({ type: 'SET_ARMY_STANCE', stance } satisfies MainToSimMessage);
      },
      onCopyBuilding: (buildingId) => {
        audio.unlock();
        const inst = inspectedBuildingId !== null ? worldMirror?.buildings.get(inspectedBuildingId) : undefined;
        copyBuildingToTool(buildingId, inst?.rotation);
      },
      onRenameIsland: (islandId, name) => {
        audio.unlock();
        audio.playUiSfx('click');
        worker.postMessage({ type: 'RENAME_ISLAND', islandId, name } satisfies MainToSimMessage);
      },
      onRenameWarehouse: (warehouseId, name) => {
        audio.unlock();
        audio.playUiSfx('click');
        worker.postMessage({ type: 'RENAME_WAREHOUSE', warehouseId, name } satisfies MainToSimMessage);
      },
      onSetIslandSpecialization: (islandId, specialization) => {
        audio.unlock();
        audio.playUiSfx('build');
        worker.postMessage({
          type: 'SET_ISLAND_SPECIALIZATION',
          islandId,
          specialization,
        } satisfies MainToSimMessage);
      },
      onEquipIslandItem: (islandId, itemId) => {
        audio.unlock();
        audio.playUiSfx('click');
        worker.postMessage({ type: 'EQUIP_ISLAND_ITEM', islandId, itemId } satisfies MainToSimMessage);
      },
      onStartExpedition: (shipId, kind) => {
        audio.unlock();
        audio.playUiSfx('build');
        worker.postMessage({ type: 'START_EXPEDITION', shipId, kind } satisfies MainToSimMessage);
      },
      onResolveExpeditionChoice: (expeditionId, choiceIndex) => {
        audio.unlock();
        audio.playUiSfx('click');
        worker.postMessage({
          type: 'RESOLVE_EXPEDITION_CHOICE',
          expeditionId,
          choiceIndex,
        } satisfies MainToSimMessage);
      },
      onEquipShipItem: (shipId, itemId) => {
        audio.unlock();
        audio.playUiSfx('click');
        worker.postMessage({ type: 'EQUIP_SHIP_ITEM', shipId, itemId } satisfies MainToSimMessage);
      },
    },
    rawGameData,
  );

  const assignControlGroup = (slot: ControlGroupSlot): void => {
    audio.unlock();
    audio.playUiSfx('click');
    if (selectedShipInspectorId !== null) {
      const ship = currentShips.find((s) => s.id === selectedShipInspectorId && s.ownerId === localPlayerId);
      if (ship) {
        controlGroups.assign(slot, { kind: 'ship', shipId: ship.id, label: ship.name });
        activeControlGroupSlot = slot;
        controlGroupBar.render(controlGroups, activeControlGroupSlot);
        resourceBar.showMessage(`Kontrollgruppe ${slot} → ⛵ ${ship.name}`);
        return;
      }
    }
    if (selectedGroundUnitId !== null) {
      const unit = currentGroundUnits.find((u) => u.id === selectedGroundUnitId && u.ownerId === localPlayerId);
      if (unit) {
        controlGroups.assign(slot, { kind: 'groundUnit', unitId: unit.id, label: unit.name });
        activeControlGroupSlot = slot;
        controlGroupBar.render(controlGroups, activeControlGroupSlot);
        resourceBar.showMessage(`Kontrollgruppe ${slot} → ⚔ ${unit.name}`);
        return;
      }
    }
    if (inspectedBuildingId !== null && worldMirror) {
      const inst = worldMirror.buildings.get(inspectedBuildingId);
      if (inst) {
        const label = getGermanBuildingName(inst.buildingId, rawGameData, inst.level);
        controlGroups.assign(slot, { kind: 'building', buildingId: inst.id, label });
        activeControlGroupSlot = slot;
        controlGroupBar.render(controlGroups, activeControlGroupSlot);
        resourceBar.showMessage(`Kontrollgruppe ${slot} → 🏛 ${label}`);
        return;
      }
    }
    // Fallback: bookmark current camera / island view
    camera.getCenterGrid(camCenterGrid);
    const gx = Math.round(camCenterGrid.x);
    const gy = Math.round(camCenterGrid.y);
    const islId = worldMirror ? worldMirror.grid.getIslandId(gx, gy) : -1;
    const label = islId >= 0 ? (currentIslandNames[islId] ?? `Insel #${islId + 1}`) : `See (${gx},${gy})`;
    controlGroups.assign(slot, { kind: 'camera', x: gx, y: gy, label });
    activeControlGroupSlot = slot;
    controlGroupBar.render(controlGroups, activeControlGroupSlot);
    resourceBar.showMessage(`Kontrollgruppe ${slot} → 📍 ${label}`);
  };

  const recallControlGroup = (slot: ControlGroupSlot, forceCenter = false): void => {
    const target = controlGroups.get(slot);
    if (!target) {
      resourceBar.showMessage(`Gruppe ${slot} ist leer — mit Strg+${slot} zuweisen.`);
      return;
    }
    audio.unlock();
    audio.playUiSfx('click');
    const shouldCenter = forceCenter || controlGroups.recordRecall(slot, performance.now());
    activeControlGroupSlot = slot;
    controlGroupBar.render(controlGroups, activeControlGroupSlot);

    if (target.kind === 'ship') {
      const ship = currentShips.find((s) => s.id === target.shipId);
      if (!ship) {
        controlGroups.clear(slot);
        controlGroupBar.render(controlGroups, null);
        return;
      }
      inspectedBuildingId = null;
      inspectedIslandId = null;
      selectedGroundUnitId = null;
      armyCommandMode = false;
      selectedShipInspectorId = ship.id;
      shipPanel.setSelectedShipId(ship.id);
      refreshUnitInspector();
      if (shouldCenter) camera.centerOnGrid(ship.x, ship.y);
      return;
    }

    if (target.kind === 'groundUnit') {
      const unit = currentGroundUnits.find((u) => u.id === target.unitId);
      if (!unit) {
        controlGroups.clear(slot);
        controlGroupBar.render(controlGroups, null);
        return;
      }
      inspectedBuildingId = null;
      inspectedIslandId = null;
      selectedShipInspectorId = null;
      armyCommandMode = false;
      selectedGroundUnitId = unit.id;
      refreshUnitInspector();
      if (shouldCenter) camera.centerOnGrid(unit.x, unit.y);
      return;
    }

    if (target.kind === 'building' && worldMirror) {
      const inst = worldMirror.buildings.get(target.buildingId);
      if (!inst) {
        controlGroups.clear(slot);
        controlGroupBar.render(controlGroups, null);
        return;
      }
      selectedShipInspectorId = null;
      selectedGroundUnitId = null;
      inspectedIslandId = null;
      inspectedBuildingId = inst.id;
      worker.postMessage({ type: 'INSPECT_BUILDING', buildingInstanceId: inst.id } satisfies MainToSimMessage);
      if (shouldCenter) camera.centerOnGrid(inst.x + inst.sizeX * 0.5, inst.y + inst.sizeY * 0.5);
      return;
    }

    if (target.kind === 'camera') {
      camera.centerOnGrid(target.x, target.y);
    }
  };

  controlGroupBar.bind({
    onRecall: (slot, forceCenter) => recallControlGroup(slot, forceCenter),
    onAssign: (slot) => assignControlGroup(slot),
    onClear: (slot) => {
      if (controlGroups.clear(slot)) {
        if (activeControlGroupSlot === slot) activeControlGroupSlot = null;
        controlGroupBar.render(controlGroups, activeControlGroupSlot);
        resourceBar.showMessage(`Kontrollgruppe ${slot} geleert.`);
      }
    },
  });
  controlGroupBar.render(controlGroups, null);

  // Register lightweight PWA Service Worker & handle beforeinstallprompt
  interface BeforeInstallPromptEvent extends Event {
    prompt(): Promise<void>;
    readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  }
  let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  const btnPwaInstall = document.getElementById('btn-pwa-install') as HTMLButtonElement | null;
  const pwaInstallHint = document.getElementById('pwa-install-hint');
  const isStandalonePwa =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;

  if (btnPwaInstall) {
    if (isStandalonePwa) {
      btnPwaInstall.textContent = '✓ Als App installiert';
      btnPwaInstall.disabled = true;
    }
    btnPwaInstall.onclick = async () => {
      if (deferredInstallPrompt) {
        await deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        if (choice.outcome === 'accepted') {
          btnPwaInstall.textContent = '✓ Installiert';
          btnPwaInstall.disabled = true;
          resourceBar.showMessage('📲 Unknown Horizons Web wurde als App installiert!');
        }
      } else {
        resourceBar.showMessage(
          '📲 Tipp: Browser-Menü → „App installieren“ oder auf iPad/iPhone: Safari → Teilen → „Zum Home-Bildschirm“.',
        );
      }
    };
  }
  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    deferredInstallPrompt = ev as BeforeInstallPromptEvent;
    if (btnPwaInstall) {
      btnPwaInstall.disabled = false;
      btnPwaInstall.classList.add('active');
      btnPwaInstall.textContent = '📲 Jetzt als App installieren';
    }
    if (pwaInstallHint) {
      pwaInstallHint.textContent = 'Dein Browser unterstützt die direkte 1-Klick-Installation als eigenständige App!';
    }
  });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    void navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  resourceBar.bindFireFocus((x, y) => {
    camera.centerOnGrid(x, y);
    audio.playUiSfx('click');
  });
  resourceBar.bindPlagueFocus((x, y) => {
    camera.centerOnGrid(x, y);
    audio.playUiSfx('click');
  });

  eventLogPanel.bind({
    onFocusLocation: (x, y) => {
      camera.centerOnGrid(x, y);
      audio.playUiSfx('click');
    },
  });
  helpOverlay.bind();

  victoryOverlay.bind({
    onContinueEndless: () => {
      audio.playUiSfx('click');
      worker.postMessage({ type: 'ACKNOWLEDGE_VICTORY' } satisfies MainToSimMessage);
    },
    onNewGame: () => {
      audio.playUiSfx('flippage');
      worker.postMessage({ type: 'ACKNOWLEDGE_VICTORY' } satisfies MainToSimMessage);
      startOverlay.refreshCampaignUI();
      startOverlay.show();
    },
    onNextCampaignChapter: (nextChapter) => {
      worker.postMessage({ type: 'ACKNOWLEDGE_VICTORY' } satisfies MainToSimMessage);
      void startCampaignChapter(nextChapter).catch((err: unknown) => console.error(err));
    },
  });

  scenarioPanel.bind(
    allScenarioIndex,
    {
      onSelectScenario: async (scenarioId) => {
        audio.playUiSfx('flippage');
        await selectScenarioById(scenarioId);
      },
      onAcceptQuest: (questId) => {
        audio.playUiSfx('click');
        worker.postMessage({ type: 'ACCEPT_QUEST', questId } satisfies MainToSimMessage);
      },
      onDeclineQuest: (questId) => {
        audio.playUiSfx('click');
        worker.postMessage({ type: 'DECLINE_QUEST', questId } satisfies MainToSimMessage);
      },
      onDeliverQuest: (questId) => {
        audio.playUiSfx('build');
        worker.postMessage({ type: 'DELIVER_QUEST', questId } satisfies MainToSimMessage);
      },
      onShowVictoryScreen: () => {
        if (lastVictoryState) {
          audio.playUiSfx('flippage');
          victoryOverlay.show(lastVictoryState);
        }
      },
    },
    rawGameData,
  );

  const btnDiploEl = document.getElementById('btn-diplomacy');
  if (btnDiploEl) btnDiploEl.onclick = () => toggleLeftPanel('diplomacy');
  const btnStatsEl = document.getElementById('btn-stats');
  if (btnStatsEl) btnStatsEl.onclick = () => toggleLeftPanel('stats');
  const btnScenarioEl = document.getElementById('btn-scenario');
  if (btnScenarioEl) btnScenarioEl.onclick = () => toggleLeftPanel('scenario');
  const btnEventLogEl = document.getElementById('btn-eventlog');
  if (btnEventLogEl) btnEventLogEl.onclick = () => toggleLeftPanel('eventlog');
  const btnShipsEl = document.getElementById('btn-ships');
  if (btnShipsEl) {
    btnShipsEl.onclick = () => {
      const opened = shipPanel.toggleVisible();
      if (opened) {
        if (shipPanelDirty) {
          shipPanelDirty = false;
          refreshShipPanel(true);
        }
        if (isTouchUiActive || window.innerWidth <= 1180) {
          closeAllLeftPanels();
        }
        if (isCompactPhoneViewport()) {
          buildMenu.setVisible(false);
          minimap.setCollapsed(true);
        }
      }
      audio.playUiSfx('flippage');
    };
  }
  for (const closeId of ['btn-close-stats', 'btn-close-eventlog', 'btn-close-scenario', 'btn-close-diplomacy']) {
    const el = document.getElementById(closeId);
    if (el) {
      el.onclick = () => {
        closeAllLeftPanels();
        audio.playUiSfx('click');
      };
    }
  }
  const btnTerritoryEl = document.getElementById('btn-territory');
  const toggleTerritoryBorders = (): void => {
    const next = !territoryOverlay.isVisible();
    territoryOverlay.setVisible(next);
    btnTerritoryEl?.classList.toggle('active', next);
    audio.playUiSfx('click');
  };
  if (btnTerritoryEl) btnTerritoryEl.onclick = toggleTerritoryBorders;

  const WEATHER_MODES: readonly WeatherMoodMode[] = ['auto', 'day', 'sunset', 'dusk', 'rain', 'storm'];
  const btnWeatherEl = document.getElementById('btn-weather');
  if (btnWeatherEl) {
    btnWeatherEl.textContent = atmosphereLayer.getWeatherLabelDe();
    btnWeatherEl.onclick = () => {
      const cur = atmosphereLayer.getWeatherMode();
      const idx = WEATHER_MODES.indexOf(cur);
      const next = WEATHER_MODES[(idx + 1) % WEATHER_MODES.length] ?? 'auto';
      atmosphereLayer.setWeatherMode(next);
      btnWeatherEl.textContent = atmosphereLayer.getWeatherLabelDe();
      btnWeatherEl.classList.toggle('active', next !== 'auto');
      audio.playUiSfx('click');
      resourceBar.showMessage(`Wetter & Stimmung: ${atmosphereLayer.getWeatherLabelDe()}`);
    };
  }

  camera.setOnRotate((rotation) => {
    mapRenderer.setRotation(rotation);
    if (worldMirror) territoryOverlay.rebuild(worldMirror.grid, rotation);
    fogOverlay.setRotation(rotation);
    statusBadgeOverlay.setRotation(rotation);
    blueprintOverlay.setRotation(rotation);
    if (currentMap) atmosphereLayer.setMapBounds(currentMap, rotation);
    atmosphereLayer.syncLightSources(worldMirror?.buildings ?? null, activeFires, rotation);
    livingWorld.setRotation(rotation);
    hud.setWind(currentWind, rotation);
    hud.setCamera(rotation, camera.getZoom());
    buildPreview.showRoadPath(lastPathResult, rotation);
    refreshHoverPreview();
  });

  const executeSecondaryCommandAt = (
    gx: number,
    gy: number,
    clientX: number,
    clientY: number,
    showVisualRipple: boolean,
  ): void => {
    const tool = buildMenu.getActiveTool();
    if (tool.kind !== 'none') {
      setTool({ kind: 'none' });
      if (showVisualRipple) touchActionBar.showRipple(clientX, clientY, 'cancel');
      return;
    }
    if (armyCommandMode) {
      const enemyUnit = currentGroundUnits.find(
        (u) => u.ownerId !== localPlayerId && Math.hypot(u.x - gx, u.y - gy) <= 2.3,
      );
      if (enemyUnit) {
        worker.postMessage({
          type: 'COMMAND_ALL_SOLDIERS',
          targetX: gx,
          targetY: gy,
          targetUnitId: enemyUnit.id,
        } satisfies MainToSimMessage);
      } else {
        const bid = worldMirror ? worldMirror.grid.getBuildingIdAt(gx, gy) : 0;
        const b = bid > 0 ? worldMirror?.buildings.get(bid) : undefined;
        const hostileBuilding =
          b &&
          b.ownerId > 0 &&
          b.ownerId !== localPlayerId &&
          (b.maxHp ?? 0) > 0 &&
          (b.ownerId === FACTIONS.PIRATES ||
            currentDiplomacy.some((d) => d.factionId === b.ownerId && d.stanceWithPlayer === 'war'));
        if (hostileBuilding && b) {
          worker.postMessage({
            type: 'COMMAND_ALL_SOLDIERS',
            targetX: gx,
            targetY: gy,
            targetBuildingId: b.id,
          } satisfies MainToSimMessage);
        } else {
          worker.postMessage({
            type: 'COMMAND_ALL_SOLDIERS',
            targetX: gx,
            targetY: gy,
          } satisfies MainToSimMessage);
        }
      }
      if (showVisualRipple) touchActionBar.showRipple(clientX, clientY, 'command');
      return;
    }
    if (selectedGroundUnitId !== null) {
      const enemyUnit = currentGroundUnits.find(
        (u) => u.ownerId !== localPlayerId && Math.hypot(u.x - gx, u.y - gy) <= 2.1,
      );
      if (enemyUnit) {
        worker.postMessage({
          type: 'ATTACK_GROUND_TARGET',
          attackerUnitId: selectedGroundUnitId,
          targetUnitId: enemyUnit.id,
        } satisfies MainToSimMessage);
        if (showVisualRipple) touchActionBar.showRipple(clientX, clientY, 'command');
        return;
      }
      const bid = worldMirror ? worldMirror.grid.getBuildingIdAt(gx, gy) : 0;
      const b = bid > 0 ? worldMirror?.buildings.get(bid) : undefined;
      const hostileBuilding =
        b &&
        b.ownerId > 0 &&
        b.ownerId !== localPlayerId &&
        (b.maxHp ?? 0) > 0 &&
        currentDiplomacy.some((d) => d.factionId === b.ownerId && d.stanceWithPlayer === 'war');
      if (hostileBuilding && b) {
        worker.postMessage({
          type: 'ATTACK_GROUND_TARGET',
          attackerUnitId: selectedGroundUnitId,
          targetBuildingId: b.id,
        } satisfies MainToSimMessage);
      } else {
        worker.postMessage({
          type: 'MOVE_GROUND_UNIT',
          unitId: selectedGroundUnitId,
          targetX: gx,
          targetY: gy,
        } satisfies MainToSimMessage);
      }
      if (showVisualRipple) touchActionBar.showRipple(clientX, clientY, 'command');
      return;
    }
    const shipId = touchShipCommandId ?? shipPanel.getSelectedShipId();
    if (shipId !== null) {
      const enemyTarget = currentShips.find(
        (s) => s.ownerId !== localPlayerId && Math.hypot(s.x - gx, s.y - gy) <= 2.8,
      );
      if (enemyTarget) {
        worker.postMessage({ type: 'ATTACK_SHIP', attackerShipId: shipId, targetShipId: enemyTarget.id } satisfies MainToSimMessage);
      } else {
        const bid = worldMirror ? worldMirror.grid.getBuildingIdAt(gx, gy) : 0;
        const b = bid > 0 ? worldMirror?.buildings.get(bid) : undefined;
        const isHostile =
          b &&
          b.ownerId > 0 &&
          b.ownerId !== localPlayerId &&
          (b.maxHp ?? 0) > 0 &&
          (b.ownerId === FACTIONS.PIRATES ||
            currentDiplomacy.some((d) => d.factionId === b.ownerId && d.stanceWithPlayer === 'war'));
        if (isHostile && b) {
          worker.postMessage({ type: 'ATTACK_BUILDING', attackerShipId: shipId, targetBuildingId: b.id } satisfies MainToSimMessage);
        } else {
          worker.postMessage({ type: 'MOVE_SHIP', shipId, targetX: gx, targetY: gy } satisfies MainToSimMessage);
        }
      }
      if (showVisualRipple) touchActionBar.showRipple(clientX, clientY, 'command');
    }
  };

  const handlePrimaryMapTap = (
    gx: number,
    gy: number,
    clientX: number,
    clientY: number,
    isTouchInteraction: boolean,
  ): void => {
    if (!worldMirror) return;
    if (mpPingMode && multiplayerActive) {
      mpPingMode = false;
      multiplayerOverlay.setPingModeActive(false);
      mpClient?.sendMapPing(gx, gy);
      touchActionBar.showRipple(clientX, clientY, 'command');
      return;
    }
    if (patrolCommandShipId !== null) {
      const shipId = patrolCommandShipId;
      patrolCommandShipId = null;
      audio.playUiSfx('ships_bell');
      worker.postMessage({
        type: 'SET_SHIP_PATROL',
        shipId,
        targetX: gx,
        targetY: gy,
      } satisfies MainToSimMessage);
      touchActionBar.showRipple(clientX, clientY, 'command');
      return;
    }
    const tool = buildMenu.getActiveTool();

    if (tool.kind === 'none') {
      const soldierHitRadius = isTouchInteraction ? 2.0 : 1.25;
      const shipHitRadius = isTouchInteraction ? 2.8 : 2.2;

      const clickedSoldier = currentGroundUnits.find(
        (u) => u.ownerId === localPlayerId && Math.hypot(u.x - gx, u.y - gy) <= soldierHitRadius,
      );
      if (clickedSoldier) {
        selectedGroundUnitId = clickedSoldier.id;
        selectedShipInspectorId = null;
        armyCommandMode = false;
        touchShipCommandId = null;
        shipPanel.setSelectedShipId(null);
        inspectedBuildingId = null;
        inspectedIslandId = null;
        audio.playUiSfx('click');
        refreshRangeOverlays();
        refreshUnitInspector();
        resourceBar.showMessage(
          isTouchInteraction
            ? `${clickedSoldier.name} (${clickedSoldier.hp}/${clickedSoldier.maxHp} TP) — tippe auf Land/Feind zum Befehlen.`
            : `${clickedSoldier.name} (${clickedSoldier.hp}/${clickedSoldier.maxHp} TP) — Rechtsklick zum Marschieren/Angreifen.`,
        );
        syncTouchActionBar();
        return;
      }

      const clickedShip = currentShips.find(
        (s) => s.ownerId === localPlayerId && Math.hypot(s.x - gx, s.y - gy) <= shipHitRadius,
      );
      if (clickedShip) {
        selectedGroundUnitId = null;
        armyCommandMode = false;
        selectedShipInspectorId = clickedShip.id;
        shipPanel.setSelectedShipId(clickedShip.id);
        touchShipCommandId = isTouchInteraction ? clickedShip.id : null;
        inspectedBuildingId = null;
        inspectedIslandId = null;
        audio.playUiSfx('ships_bell');
        refreshRangeOverlays();
        refreshUnitInspector();
        resourceBar.showMessage(
          isTouchInteraction
            ? `${clickedShip.name} gewählt — tippe auf Wasser zum Segeln oder auf Feinde zum Angreifen.`
            : `${clickedShip.name} ausgewählt (Rechtsklick auf Wasser: Segeln).`,
        );
        syncTouchActionBar();
        return;
      }

      const bId = worldMirror.grid.getBuildingIdAt(gx, gy);
      const b = bId > 0 ? worldMirror.buildings.get(bId) : undefined;
      const isHostileBuilding =
        b &&
        b.ownerId > 0 &&
        b.ownerId !== localPlayerId &&
        (b.maxHp ?? 0) > 0 &&
        (b.ownerId === FACTIONS.PIRATES ||
          currentDiplomacy.some((d) => d.factionId === b.ownerId && d.stanceWithPlayer === 'war'));

      if (armyCommandMode) {
        const enemyUnit = currentGroundUnits.find(
          (u) => u.ownerId !== localPlayerId && Math.hypot(u.x - gx, u.y - gy) <= 2.3,
        );
        if (enemyUnit || isHostileBuilding || !b || b.buildingId === BUILDINGS.TRAIL) {
          executeSecondaryCommandAt(gx, gy, clientX, clientY, isTouchInteraction);
          return;
        }
        armyCommandMode = false;
        syncTouchActionBar();
      }

      // On touch, tapping a valid target while a soldier or ship is actively selected issues a direct command
      if (isTouchInteraction && selectedGroundUnitId !== null) {
        const enemyUnit = currentGroundUnits.find(
          (u) => u.ownerId !== localPlayerId && Math.hypot(u.x - gx, u.y - gy) <= 2.2,
        );
        if (enemyUnit || isHostileBuilding || !b || b.buildingId === BUILDINGS.TRAIL) {
          executeSecondaryCommandAt(gx, gy, clientX, clientY, true);
          return;
        }
        selectedGroundUnitId = null;
        syncTouchActionBar();
      }

      if (isTouchInteraction && touchShipCommandId !== null) {
        const enemyShip = currentShips.find(
          (s) => s.ownerId !== localPlayerId && Math.hypot(s.x - gx, s.y - gy) <= 2.8,
        );
        const isWaterTile = !worldMirror.grid.isConstructible(gx, gy) || worldMirror.grid.isCoastline(gx, gy);
        if (enemyShip || isHostileBuilding || (isWaterTile && !b)) {
          executeSecondaryCommandAt(gx, gy, clientX, clientY, true);
          return;
        }
        touchShipCommandId = null;
        syncTouchActionBar();
      }

      const tileExplored = !clientFog || clientFog.isExplored(gx, gy);
      if (!tileExplored) {
        inspectedBuildingId = null;
        inspectedIslandId = null;
        selectedShipInspectorId = null;
        selectedGroundUnitId = null;
        armyCommandMode = false;
        statsPanel.showInspector(null);
        refreshRangeOverlays();
        resourceBar.showMessage('🌫 Unbekanntes Gebiet — erkunde es zuerst mit einem Schiff!');
        return;
      }

      if (b && (!isRoadBuildingId(b.buildingId) || (b.buildingId === BUILDINGS.TRAIL && b.ownerId === localPlayerId))) {
        inspectedBuildingId = b.id;
        inspectedIslandId = null;
        selectedShipInspectorId = null;
        selectedGroundUnitId = null;
        armyCommandMode = false;
        refreshRangeOverlays();
        worker.postMessage({ type: 'INSPECT_BUILDING', buildingInstanceId: b.id } satisfies MainToSimMessage);
        if (b.buildingId === BUILDINGS.WAREHOUSE && b.ownerId === localPlayerId) {
          const iid = worldMirror.grid.getIslandId(b.x, b.y);
          if (iid >= 0) worker.postMessage({ type: 'SELECT_SETTLEMENT', islandId: iid } satisfies MainToSimMessage);
        }
      } else {
        const clickedBp = findBlueprintAt(gx, gy);
        if (clickedBp) {
          audio.playUiSfx('build');
          worker.postMessage({
            type: 'PLACE_BUILDING',
            buildingId: clickedBp.buildingId,
            x: clickedBp.x,
            y: clickedBp.y,
            rotation: clickedBp.rotation,
          } satisfies MainToSimMessage);
          return;
        }
        inspectedBuildingId = null;
        selectedShipInspectorId = null;
        selectedGroundUnitId = null;
        armyCommandMode = false;
        const clickedIslandId = worldMirror.grid.getIslandId(gx, gy);
        const islData = clickedIslandId >= 0 ? buildIslandInspectorData(clickedIslandId, false) : null;
        if (islData) {
          inspectedIslandId = clickedIslandId;
          statsPanel.showIslandInspector(islData);
          audio.playUiSfx('click');
        } else {
          inspectedIslandId = null;
          statsPanel.showInspector(null);
        }
        refreshRangeOverlays();
      }
      return;
    }

    if (tool.kind === 'build') {
      if (isRoadBuildingId(tool.buildingId)) return;
      const isBlueprint = buildMenu.isBlueprintMode();
      if (isTouchInteraction) {
        const sameTile = hoverGrid !== null && hoverGrid.x === gx && hoverGrid.y === gy;
        hoverGrid = { x: gx, y: gy };
        const check = worldMirror.validatePreview(tool.buildingId, gx, gy, buildRotation, isBlueprint);
        const validHere = check.valid && (!isBlueprint || !blueprintsOverlap(gx, gy, check.sizeX, check.sizeY));
        if (sameTile && validHere) {
          confirmTouchBuild();
          touchActionBar.showRipple(clientX, clientY, 'build');
        } else {
          refreshHoverPreview();
          audio.playUiSfx('click');
        }
      } else if (isBlueprint) {
        const check = worldMirror.validatePreview(tool.buildingId, gx, gy, buildRotation, true);
        if (!check.valid || blueprintsOverlap(gx, gy, check.sizeX, check.sizeY)) {
          audio.playUiSfx('invalid');
          resourceBar.showMessage('Blaupause kann hier nicht platziert werden.', true);
          return;
        }
        blueprints.push({
          id: nextBlueprintId++,
          buildingId: tool.buildingId,
          x: gx,
          y: gy,
          sizeX: check.sizeX,
          sizeY: check.sizeY,
          rotation: check.rotation,
        });
        syncBlueprints();
        audio.playUiSfx('click');
        resourceBar.showMessage(`📐 Blaupause platziert (${blueprints.length}) — Klick oder 🔨 zum Bauen.`);
      } else {
        worker.postMessage({ type: 'PLACE_BUILDING', buildingId: tool.buildingId, x: gx, y: gy, rotation: buildRotation } satisfies MainToSimMessage);
      }
    } else if (tool.kind === 'move') {
      if (movingBuildingId === null) {
        const bid = worldMirror.grid.getBuildingIdAt(gx, gy);
        const b = bid > 0 ? worldMirror.buildings.get(bid) : undefined;
        if (!isBuildingMovable(b) || !b) {
          audio.playUiSfx('invalid');
          resourceBar.showMessage('Wähle ein eigenes verschiebbares Gebäude (Kontor & Minen sind fest).', true);
          return;
        }
        movingBuildingId = b.id;
        buildRotation = (b.rotation === 45 || b.rotation === 135 || b.rotation === 225 || b.rotation === 315
          ? b.rotation
          : 45) as CameraRotation;
        audio.playUiSfx('click');
        const label = getGermanBuildingName(b.buildingId, rawGameData, b.level);
        resourceBar.showMessage(`✥ ${label} gewählt — klicke Zielplatz auf derselben Insel (R dreht).`);
        refreshHoverPreview();
      } else {
        const idToMove = movingBuildingId;
        movingBuildingId = null;
        worker.postMessage({
          type: 'MOVE_BUILDING',
          buildingInstanceId: idToMove,
          targetX: gx,
          targetY: gy,
          rotation: buildRotation,
        } satisfies MainToSimMessage);
        refreshHoverPreview();
      }
    } else if (tool.kind === 'demolish') {
      const bid = worldMirror.grid.getBuildingIdAt(gx, gy);
      const bp = bid <= 0 ? findBlueprintAt(gx, gy) : undefined;
      if (bp) {
        blueprints = blueprints.filter((p) => p.id !== bp.id);
        syncBlueprints();
        audio.playUiSfx('click');
        resourceBar.showMessage('📐 Blaupause entfernt.');
        refreshHoverPreview();
        return;
      }
      if (isTouchInteraction) {
        const sameTile = hoverGrid !== null && hoverGrid.x === gx && hoverGrid.y === gy;
        if (sameTile && bid > 0) {
          confirmTouchDemolish();
          touchActionBar.showRipple(clientX, clientY, 'cancel');
        } else {
          hoverGrid = { x: gx, y: gy };
          refreshHoverPreview();
          audio.playUiSfx('click');
        }
      } else {
        worker.postMessage({ type: 'DEMOLISH', x: gx, y: gy } satisfies MainToSimMessage);
      }
    } else if (tool.kind === 'eyedropper') {
      const bid = worldMirror.grid.getBuildingIdAt(gx, gy);
      const b = bid > 0 ? worldMirror.buildings.get(bid) : undefined;
      if (b) {
        copyBuildingToTool(b.buildingId, b.rotation);
        if (isTouchInteraction) touchActionBar.showRipple(clientX, clientY, 'build');
      } else {
        audio.playUiSfx('invalid');
        resourceBar.showMessage('Tippe oder klicke auf ein bestehendes Gebäude, um es zu kopieren.', true);
      }
    } else if (tool.kind === 'pathTest') {
      if (!pathTestStart) {
        pathTestStart = { x: gx, y: gy };
        resourceBar.showMessage(`Startpunkt (${gx}, ${gy}) gewählt — Zielstraße antippen.`);
      } else {
        worker.postMessage({ type: 'FIND_ROAD_PATH', startX: pathTestStart.x, startY: pathTestStart.y, endX: gx, endY: gy } satisfies MainToSimMessage);
        pathTestStart = null;
      }
      syncTouchActionBar();
    }
  };

  app.canvas.addEventListener('pointermove', (e: PointerEvent) => {
    const isTouch = e.pointerType !== 'mouse';
    const moveInfo = gestureTracker.onPointerMove(e.pointerId, e.clientX, e.clientY);
    if (moveInfo.movedBeyondTap || moveInfo.activeCount > 1) {
      clearLongPressTimer();
    }
    if (isTouch && moveInfo.activeCount > 1) {
      if (roadDragStart) {
        roadDragStart = null;
        refreshHoverPreview();
      }
      return;
    }
    // On touch, only live-track hoverGrid while actively drawing a road line (otherwise preserve tapped 2-step preview)
    const tool = buildMenu.getActiveTool();
    if (isTouch && !(tool.kind === 'build' && isRoadBuildingId(tool.buildingId) && roadDragStart)) {
      return;
    }
    const rect = app.canvas.getBoundingClientRect();
    camera.screenClientToGrid(e.clientX - rect.left, e.clientY - rect.top, tempGrid);
    if (!hoverGrid || hoverGrid.x !== tempGrid.x || hoverGrid.y !== tempGrid.y) {
      hoverGrid = { x: tempGrid.x, y: tempGrid.y };
      refreshHoverPreview();
    }
  });

  app.canvas.addEventListener('pointerdown', (e: PointerEvent) => {
    audio.unlock();
    const isTouch = e.pointerType !== 'mouse';
    if (isTouch !== lastPointerWasTouch) {
      lastPointerWasTouch = isTouch;
      syncTouchUiMode();
    }

    const rect = app.canvas.getBoundingClientRect();
    camera.screenClientToGrid(e.clientX - rect.left, e.clientY - rect.top, tempGrid);
    const gx = tempGrid.x;
    const gy = tempGrid.y;
    const tool = buildMenu.getActiveTool();

    if (!isTouch && e.button === 1) {
      e.preventDefault();
      if (worldMirror) {
        const bid = worldMirror.grid.getBuildingIdAt(gx, gy);
        const b = bid > 0 ? worldMirror.buildings.get(bid) : undefined;
        if (b) {
          copyBuildingToTool(b.buildingId, b.rotation);
        }
      }
      return;
    }

    if (!isTouch && e.button === 2) {
      executeSecondaryCommandAt(gx, gy, e.clientX, e.clientY, false);
      return;
    }
    if (!isTouch && e.button !== 0) return;

    const downState = gestureTracker.onPointerDown(e.pointerId, e.clientX, e.clientY, e.pointerType);

    if (downState.isMultiTouch) {
      clearLongPressTimer();
      if (roadDragStart) {
        roadDragStart = null;
        refreshHoverPreview();
      }
      return;
    }

    // Start road drag immediately on primary down when in draw mode
    if (tool.kind === 'build' && isRoadBuildingId(tool.buildingId) && (!isTouch || touchRoadDrawMode)) {
      roadDragStart = { x: gx, y: gy };
      hoverGrid = { x: gx, y: gy };
      refreshHoverPreview();
      return;
    }

    // On touch, arm a 450ms long-press as secondary (right-click) command
    if (isTouch && downState.isFirstPointer) {
      clearLongPressTimer();
      const pressClientX = e.clientX;
      const pressClientY = e.clientY;
      const pressGx = gx;
      const pressGy = gy;
      longPressTimer = window.setTimeout(() => {
        longPressTimer = null;
        if (gestureTracker.activeCount !== 1 || gestureTracker.isMultiTouch) return;
        gestureTracker.markLongPressConsumed();
        executeSecondaryCommandAt(pressGx, pressGy, pressClientX, pressClientY, true);
      }, TOUCH_LONG_PRESS_MS);
    }

    // Preserve instant desktop mouse click for non-panning tools (build/demolish/pathTest/eyedropper)
    if (!isTouch && tool.kind !== 'none') {
      handlePrimaryMapTap(gx, gy, e.clientX, e.clientY, false);
    }
  });

  app.canvas.addEventListener('pointerup', (e: PointerEvent) => {
    const isTouch = e.pointerType !== 'mouse';
    if (!isTouch && e.button !== 0) return;
    clearLongPressTimer();

    const gesture = gestureTracker.onPointerUp(e.pointerId, e.clientX, e.clientY);
    const tool = buildMenu.getActiveTool();
    const rect = app.canvas.getBoundingClientRect();
    camera.screenClientToGrid(e.clientX - rect.left, e.clientY - rect.top, tempGrid);

    if (tool.kind === 'build' && isRoadBuildingId(tool.buildingId) && roadDragStart) {
      if (gesture !== 'pinch') {
        const camRot = camera.getRotation();
        worker.postMessage({
          type: 'PLACE_ROAD_LINE',
          startX: roadDragStart.x,
          startY: roadDragStart.y,
          endX: tempGrid.x,
          endY: tempGrid.y,
          clockwise: camRot === 45 || camRot === 225,
          roadBuildingId: tool.buildingId,
        } satisfies MainToSimMessage);
      }
      roadDragStart = null;
      refreshHoverPreview();
      return;
    }

    if (gesture !== 'tap') return;

    // On desktop, non-'none' tools already triggered on pointerdown; 'none' fires on clean tap (no accidental inspect on drag)
    if (!isTouch && tool.kind !== 'none') return;

    handlePrimaryMapTap(tempGrid.x, tempGrid.y, e.clientX, e.clientY, isTouch || isTouchUiActive);
  });

  app.canvas.addEventListener('pointercancel', (e: PointerEvent) => {
    clearLongPressTimer();
    gestureTracker.onPointerCancel(e.pointerId);
    if (roadDragStart) {
      roadDragStart = null;
      refreshHoverPreview();
    }
  });

  let isPausedState = false;
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT')) return;
    audio.unlock();

    if (e.code === 'F1' && !e.repeat) {
      e.preventDefault();
      helpOverlay.toggle();
      return;
    }

    if (e.code === 'Escape') {
      if (victoryOverlay.isVisible()) {
        victoryOverlay.hide();
        worker.postMessage({ type: 'ACKNOWLEDGE_VICTORY' } satisfies MainToSimMessage);
        return;
      }
      if (helpOverlay.isVisible()) {
        helpOverlay.hide();
        return;
      }
      if (hud.isHudHidden()) {
        hud.setHudHidden(false);
        return;
      }
      if (startOverlay.isVisible()) {
        startOverlay.hide();
        return;
      }
      setTool({ kind: 'none' });
      selectedGroundUnitId = null;
      selectedShipInspectorId = null;
      armyCommandMode = false;
      touchShipCommandId = null;
      patrolCommandShipId = null;
      closeAllLeftPanels();
      if (isTouchUiActive || window.innerWidth <= 1180) shipPanel.setVisible(false);
      inspectedBuildingId = null;
      inspectedIslandId = null;
      warehouseHoverIslandId = null;
      statsPanel.showInspector(null);
      refreshRangeOverlays();
      syncTouchActionBar();
    } else if (e.code === 'KeyV' && !e.repeat) {
      hud.toggleHudHidden();
    } else if (e.code === 'KeyC' && !e.repeat) {
      if (inspectedBuildingId !== null && worldMirror) {
        const inst = worldMirror.buildings.get(inspectedBuildingId);
        if (inst && isPlayerBuildableId(inst.buildingId)) {
          copyBuildingToTool(inst.buildingId, inst.rotation);
          return;
        }
      }
      if (hoverGrid && worldMirror) {
        const hoverBid = worldMirror.grid.getBuildingIdAt(Math.round(hoverGrid.x), Math.round(hoverGrid.y));
        const hoverInst = hoverBid > 0 ? worldMirror.buildings.get(hoverBid) : undefined;
        if (hoverInst && isPlayerBuildableId(hoverInst.buildingId)) {
          copyBuildingToTool(hoverInst.buildingId, hoverInst.rotation);
          return;
        }
      }
      const cur = buildMenu.getActiveTool();
      setTool(cur.kind === 'eyedropper' ? { kind: 'none' } : { kind: 'eyedropper' });
    } else if (e.code === 'KeyR' && !e.repeat) {
      buildRotation = stepCameraRotation(buildRotation, 1);
      refreshHoverPreview();
    } else if (e.code === 'KeyB' && !e.repeat) {
      buildMenu.toggleVisible();
    } else if (e.code === 'KeyG' && !e.repeat) {
      toggleTerritoryBorders();
    } else if (e.code === 'KeyT' && !e.repeat) {
      setTool({ kind: 'build', buildingId: BUILDINGS.TRAIL });
    } else if (e.code === 'KeyH' && !e.repeat) {
      setTool({ kind: 'build', buildingId: BUILDINGS.RESIDENTIAL });
    } else if ((e.code === 'KeyX' || e.code === 'Delete') && !e.repeat) {
      setTool({ kind: 'demolish' });
    } else if (e.code === 'KeyK' && !e.repeat) {
      toggleLeftPanel('stats');
    } else if (e.code === 'KeyL' && !e.repeat) {
      toggleLeftPanel('eventlog');
    } else if (e.code === 'KeyJ' && !e.repeat) {
      toggleLeftPanel('scenario');
    } else if (e.code === 'KeyU' && !e.repeat) {
      toggleLeftPanel('diplomacy');
    } else if (e.code === 'KeyN' && !e.repeat) {
      cycleIdleShip();
    } else if (e.code === 'KeyF' && !e.repeat) {
      cycleBottleneck();
    } else if (e.code === 'KeyM' && !e.repeat) {
      hud.setAudioMuted(audio.toggleMuted());
    } else if (e.code === 'Space' && !e.repeat) {
      e.preventDefault();
      isPausedState = !isPausedState;
      applySpeed(isPausedState ? 0 : currentSpeedMultiplier);
    } else if ((e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+') && !e.repeat) {
      isPausedState = false;
      const next = currentSpeedMultiplier < 2 ? 2 : 4;
      applySpeed(next);
    } else if ((e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-') && !e.repeat) {
      isPausedState = false;
      const next = currentSpeedMultiplier > 2 ? 2 : 1;
      applySpeed(next);
    } else if (
      (e.code === 'Digit1' ||
        e.code === 'Digit2' ||
        e.code === 'Digit3' ||
        e.code === 'Digit4' ||
        e.code === 'Digit5') &&
      !e.repeat
    ) {
      const slot = Number.parseInt(e.code.slice(5), 10) as ControlGroupSlot;
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        assignControlGroup(slot);
      } else {
        recallControlGroup(slot, false);
      }
    }
  });

  worker.onmessage = (event: MessageEvent<SimToMainMessage>): void => {
    const msg = event.data;
    if (msg.type === 'READY') {
      lastSimTick = msg.tick;
      buildingCount = msg.buildings.length;
      currentShips = msg.ships;
      currentGroundUnits = msg.groundUnits ?? [];
      currentWarehouses = msg.warehouses;
      activeFires = msg.activeFires;
      activePlagues = msg.activePlagues ?? [];
      if (msg.statusBadges) statusBadgeOverlay.setBadges(msg.statusBadges, camera.getRotation());
      if (currentMap && msg.fogOfWar) {
        clientFog = new FogOfWarGrid(currentMap.bounds, msg.fogOfWar.enabled);
        clientFog.applyRevealedIndices(msg.fogOfWar.exploredCells);
        fogOverlay.setGrid(clientFog, camera.getRotation());
        mapRenderer.setFogGrid(clientFog);
        minimap.setFogGrid(clientFog);
      }
      currentProjectiles = msg.projectiles;
      viewSync.onProjectileSnapshot(msg.projectiles, performance.now());
      currentFlotsam = msg.flotsam;
      activeIslandId = msg.activeIslandId;
      unlockedTier = msg.unlockedTier ?? TIER.SAILORS;
      lastEconomyStats = msg.economyStats;
      if (msg.economyStats.difficulty) activeDifficulty = msg.economyStats.difficulty;
      buildMenu.setUnlockedTier(unlockedTier);
      const unlockedCats = AssetLoader.getCategoriesForTier(unlockedTier);
      if (unlockedCats.length > 0) {
        void assets.ensureCategories(unlockedCats);
      }
      if (msg.islandFertilities) currentIslandFertilities = msg.islandFertilities;
      if (msg.islandNames) currentIslandNames = msg.islandNames;
      else currentIslandNames = {};
      currentIslandSpecializations = msg.islandSpecializations ?? {};
      currentIslandItems = msg.islandItems ?? {};
      currentExpeditions = msg.expeditions ?? [];
      currentOwnedItems = msg.ownedItems ?? [];
      if (msg.wind) {
        currentWind = msg.wind;
        hud.setWind(currentWind, camera.getRotation());
        livingWorld.setWind(currentWind.angleDeg, currentWind.strength);
      }
      currentWorldEvent = msg.worldEvent ?? null;
      lastAnnouncedWorldEventKey = currentWorldEvent ? `${currentWorldEvent.id}:${currentWorldEvent.titleDe}` : '';
      hud.setWorldEvent(currentWorldEvent);
      prevProjectilePos.clear();
      for (const p of msg.projectiles) prevProjectilePos.set(p.id, { x: p.x, y: p.y });
      prevShipHp.clear();
      for (const s of msg.ships) prevShipHp.set(s.id, s.hp);
      refreshQuickJumpCounts();
      rebuildFogVisibleCaches();
      buildPreview.invalidateCombatBuildings();
      lastLightSyncFireCount = activeFires.length;
      prevShipCountForPrune = currentShips.length;
      prevUnitCountForPrune = currentGroundUnits.length;
      statsPanel.setExpansionState(currentExpeditions, currentOwnedItems);
      controlGroups.clearAll();
      activeControlGroupSlot = null;
      controlGroupBar.render(controlGroups, null);
      if (currentMap && worldMirror) {
        worldMirror.applyReady(msg.buildings, msg.resources, msg.ships, msg.islandFertilities);
        mapRenderer.setMap(currentMap, msg.buildings, camera.getRotation());
        mapRenderer.setFogGrid(clientFog);
        livingWorld.clear();
        livingWorld.setFogGrid(clientFog);
        livingWorld.setRotation(camera.getRotation());
        livingWorld.syncTownRoads(worldMirror.buildings);
        territoryOverlay.rebuild(worldMirror.grid, camera.getRotation());
        blueprintOverlay.setRotation(camera.getRotation());
        clearBlueprints();
        movingBuildingId = null;
        atmosphereLayer.syncLightSources(worldMirror.buildings, activeFires, camera.getRotation());
      }
      resourceBar.update(
        msg.resources,
        msg.inhabitants,
        msg.tierCounts,
        msg.activeFires,
        activePlagues,
        msg.economyStats.storageLimit,
      );
      currentDiplomacy = msg.diplomacy;
      diplomacyPanel.update(msg.diplomacy, msg.diplomaticEvents, msg.diplomaticProposals ?? []);
      eventLogPanel.update(msg.diplomaticEvents);
      seedAdvisorSeen(msg.diplomaticEvents, msg.diplomaticProposals ?? [], msg.quests ?? []);
      statsPanel.update(msg.economyStats, msg.tierCounts);
      evaluateAndNotifyAchievements(
        msg.resources,
        msg.inhabitants,
        msg.completedQuestsCount ?? 0,
        msg.economyStats,
      );
      lastVictoryState = msg.victoryState ?? null;
      if (lastVictoryState && !lastVictoryState.acknowledged) {
        victoryOverlay.show(lastVictoryState);
      } else {
        victoryOverlay.hide();
      }
      scenarioPanel.update(
        msg.scenarioProgress,
        msg.quests ?? [],
        msg.completedQuestsCount ?? 0,
        lastVictoryState,
        msg.victoryGoals ?? [],
      );
      activeScenarioId = msg.scenarioProgress.scenarioId;
      startOverlay.syncSelections(currentMap?.id ?? initialEntry.id, activeScenarioId, activeDifficulty, activeMatchSettings);
      if (worldMirror) minimap.updateWorld(worldMirror.buildings, currentShips, activeFires);
      refreshShipPanel();
      refreshRangeOverlays();
      updateHudStatus();
      if (!initialBootCompleted) {
        initialBootCompleted = true;
        loadingOverlay.setStage('sim', 'done');
        loadingOverlay.setProgress(100, 'Bereit zum Auslaufen!', 'Alle Assets erfolgreich geladen');
        loadingOverlay.pushLog('✓ Spielwelt & Simulation bereit');
        loadingOverlay.hide();
        // On desktop with ample RAM, warm higher-tier building atlases quietly in the background.
        // On mobile/iOS, keep them strictly on-demand to preserve WebKit memory headroom.
        if (!memoryProfile.lowMemory) {
          setTimeout(() => {
            void assets.ensureCategories(DEFERRED_TIER_CATEGORIES);
          }, 1500);
        }
      }
    } else if (msg.type === 'UNIT_SNAPSHOT') {
      lastSimTick = msg.tick;
      viewSync.onUnitSnapshot(msg.tick, msg.units, performance.now());
      unitsDirty = true;
    } else if (msg.type === 'TICK_ACK') {
      lastSimTick = msg.tick;
      viewSync.onTickAck(msg.tick);
      if (inspectedBuildingId !== null && msg.tick % 16 === 0) {
        worker.postMessage({ type: 'INSPECT_BUILDING', buildingInstanceId: inspectedBuildingId } satisfies MainToSimMessage);
      }
      // Periodic 3-minute Auto-Save once the player has founded a settlement
      if (
        !isPausedState &&
        currentMap &&
        msg.tick - lastAutoSaveTick >= AUTO_SAVE_INTERVAL_TICKS &&
        currentWarehouses.some((w) => w.ownerId === localPlayerId)
      ) {
        lastAutoSaveTick = msg.tick;
        const requestId = nextSaveReqId++;
        pendingSaveModes.set(requestId, { kind: 'auto' });
        worker.postMessage({ type: 'EXPORT_SAVE', requestId, mapId: currentMap.id } satisfies MainToSimMessage);
      }
      updateHudStatus();
    } else if (msg.type === 'STATE_DIFF') {
      lastSimTick = msg.tick;
      currentShips = msg.ships;
      currentGroundUnits = msg.groundUnits ?? [];
      currentWarehouses = msg.warehouses;
      activeFires = msg.activeFires;
      activePlagues = msg.activePlagues ?? [];
      if (msg.statusBadges) statusBadgeOverlay.setBadges(msg.statusBadges, camera.getRotation());
      if (msg.revealedFogCells && msg.revealedFogCells.length > 0 && clientFog) {
        fogOverlay.applyRevealed(msg.revealedFogCells);
        mapRenderer.refreshFogVisibility();
        minimap.setFogGrid(clientFog);
      }
      currentProjectiles = msg.projectiles;
      viewSync.onProjectileSnapshot(msg.projectiles, performance.now());
      currentFlotsam = msg.flotsam;
      activeIslandId = msg.activeIslandId;
      lastEconomyStats = msg.economyStats;
      if (msg.islandFertilities) {
        currentIslandFertilities = msg.islandFertilities;
        worldMirror?.setIslandFertilities(msg.islandFertilities);
      }
      if (msg.islandNames) {
        currentIslandNames = msg.islandNames;
        if (inspectedIslandId !== null) {
          const islData = buildIslandInspectorData(inspectedIslandId, false);
          if (islData) statsPanel.showIslandInspector(islData);
        }
      }
      if (msg.economyStats.difficulty) activeDifficulty = msg.economyStats.difficulty;
      const nextUnlockedTier = msg.unlockedTier ?? unlockedTier;
      if (nextUnlockedTier !== unlockedTier) {
        const improved = nextUnlockedTier > unlockedTier;
        unlockedTier = nextUnlockedTier;
        buildMenu.setUnlockedTier(unlockedTier);
        const tierCats = AssetLoader.getCategoriesForTier(unlockedTier);
        if (tierCats.length > 0) {
          void assets.ensureCategories(tierCats);
        }
        if (improved) {
          resourceBar.showMessage(
            `🎉 Neue Stufe freigeschaltet: ${getTierNameDe(unlockedTier)}! Neue Gebäude im Baumenü verfügbar.`,
          );
          if (unlockedTier >= TIER.ARISTOCRATS) {
            advisorBanner.push({
              role: 'governor',
              title: 'Krönung: Aristokraten erreicht!',
              text: 'Deine Siedlung hat die höchste Stufe erreicht! Das Kontor kann nun zur Handelsmetropole ausgebaut werden.',
              severity: 'good',
            });
          } else if (unlockedTier === TIER.MERCHANTS) {
            advisorBanner.push({
              role: 'governor',
              title: 'Neue Stufe: Kaufleute!',
              text: 'Weinbau, Süßwaren-Ketten und der Prachtplatz-Ausbau am Marktplatz stehen jetzt bereit.',
              severity: 'good',
            });
          } else {
            advisorBanner.push({
              role: 'governor',
              title: `Aufstieg: ${getTierNameDe(unlockedTier)}`,
              text: `Neue Gebäude für ${getTierNameDe(unlockedTier)} wurden im Baumenü freigeschaltet!`,
              severity: 'good',
            });
          }
          // Launch celebratory settlement fireworks on tier unlock!
          const wh = currentWarehouses.find((w) => w.ownerId === localPlayerId);
          if (wh) {
            livingWorld.triggerFireworks(wh.x, wh.y, 4);
            livingWorld.spawnFloatingText(wh.x, wh.y, `★ ${getTierNameDe(unlockedTier)}!`, '#fde047');
          }
        }
      }
      if (msg.islandSpecializations) currentIslandSpecializations = msg.islandSpecializations;
      if (msg.islandItems) currentIslandItems = msg.islandItems;
      if (msg.expeditions) currentExpeditions = msg.expeditions;
      if (msg.ownedItems) currentOwnedItems = msg.ownedItems;
      if (msg.wind) {
        currentWind = msg.wind;
        hud.setWind(currentWind, camera.getRotation());
        livingWorld.setWind(currentWind.angleDeg, currentWind.strength);
      }
      const nextWorldEvent = msg.worldEvent ?? null;
      const nextWorldEventKey = nextWorldEvent ? `${nextWorldEvent.id}:${nextWorldEvent.titleDe}` : '';
      if (nextWorldEvent && nextWorldEventKey !== lastAnnouncedWorldEventKey) {
        lastAnnouncedWorldEventKey = nextWorldEventKey;
        advisorBanner.push({
          role: 'treasurer',
          title: `${nextWorldEvent.icon} ${nextWorldEvent.titleDe}`,
          text: `${nextWorldEvent.descriptionDe} (${nextWorldEvent.shortEffectDe})`,
          severity: nextWorldEvent.severity === 'warn' ? 'warn' : 'good',
        });
      } else if (!nextWorldEvent) {
        lastAnnouncedWorldEventKey = '';
      }
      currentWorldEvent = nextWorldEvent;
      hud.setWorldEvent(currentWorldEvent);

      // Combat VFX: cannon muzzle smoke on newly spawned projectiles & water/hit splash on impact
      const currentProjIds = new Set<number>();
      for (const p of msg.projectiles) {
        currentProjIds.add(p.id);
        if (!prevProjectilePos.has(p.id)) {
          livingWorld.spawnMuzzleSmoke(p.x, p.y);
        }
        prevProjectilePos.set(p.id, { x: p.x, y: p.y });
      }
      for (const [pid, pos] of prevProjectilePos) {
        if (!currentProjIds.has(pid)) {
          livingWorld.spawnImpactSplash(pos.x, pos.y);
          prevProjectilePos.delete(pid);
        }
      }

      // Floating HP damage text on visible ships
      const seenShipIds = new Set<number>();
      for (const s of msg.ships) {
        seenShipIds.add(s.id);
        const prevHp = prevShipHp.get(s.id);
        if (prevHp !== undefined && s.hp < prevHp) {
          const dmg = Math.round(prevHp - s.hp);
          if (dmg >= 2 && (!clientFog || !clientFog.enabled || s.ownerId === localPlayerId || clientFog.isExplored(Math.round(s.x), Math.round(s.y)))) {
            livingWorld.spawnFloatingText(s.x, s.y, `−${dmg} TP`, '#f87171');
          }
        }
        prevShipHp.set(s.id, s.hp);
      }
      for (const sid of prevShipHp.keys()) {
        if (!seenShipIds.has(sid)) prevShipHp.delete(sid);
      }

      refreshQuickJumpCounts();
      statsPanel.setExpansionState(currentExpeditions, currentOwnedItems);

      // Trigger fireworks when a Cathedral Monument completes an upgrade phase
      for (const ub of msg.updatedBuildings) {
        if (ub.ownerId === localPlayerId && ub.buildingId === BUILDINGS.MONUMENT && !ub.underConstruction && ub.level >= 1) {
          const prev = worldMirror?.buildings.get(ub.id);
          if (prev && (prev.underConstruction || prev.level < ub.level)) {
            livingWorld.triggerFireworks(ub.x + ub.sizeX * 0.5, ub.y + ub.sizeY * 0.5, 5);
          }
        }
      }

      const hadBuildingChange =
        msg.addedBuildings.length > 0 ||
        msg.updatedBuildings.length > 0 ||
        msg.removedBuildingIds.length > 0;
      const hadStructuralBuildingChange =
        msg.addedBuildings.length > 0 || msg.removedBuildingIds.length > 0;

      if (worldMirror) {
        worldMirror.applyDiff(
          msg.resources,
          msg.addedBuildings,
          msg.updatedBuildings,
          msg.removedBuildingIds,
          msg.claimedTiles,
          msg.ships,
        );
        buildingCount = worldMirror.buildings.size;
        if (msg.claimedTiles.length > 0 || msg.removedBuildingIds.length > 0) {
          territoryOverlay.rebuild(worldMirror.grid, camera.getRotation());
        }
        if (hadStructuralBuildingChange) {
          livingWorld.syncTownRoads(worldMirror.buildings);
        }
        if (
          msg.removedBuildingIds.length > 0 ||
          currentShips.length < prevShipCountForPrune ||
          currentGroundUnits.length < prevUnitCountForPrune
        ) {
          const shipIds = new Set(currentShips.map((s) => s.id));
          const unitIds = new Set(currentGroundUnits.map((u) => u.id));
          const bIds = new Set(worldMirror.buildings.keys());
          if (controlGroups.prune(shipIds, unitIds, bIds)) {
            controlGroupBar.render(controlGroups, activeControlGroupSlot);
          }
        }
        prevShipCountForPrune = currentShips.length;
        prevUnitCountForPrune = currentGroundUnits.length;
      }
      if (hadBuildingChange) {
        buildPreview.invalidateCombatBuildings();
      }
      rebuildFogVisibleCaches();
      mapRenderer.applyBuildingDiff(msg.addedBuildings, msg.updatedBuildings, msg.removedBuildingIds);
      pruneFulfilledBlueprints(msg.addedBuildings);
      if (hadStructuralBuildingChange || activeFires.length !== lastLightSyncFireCount) {
        lastLightSyncFireCount = activeFires.length;
        atmosphereLayer.syncLightSources(worldMirror?.buildings ?? null, activeFires, camera.getRotation());
      }
      resourceBar.update(
        msg.resources,
        msg.inhabitants,
        msg.tierCounts,
        msg.activeFires,
        activePlagues,
        msg.economyStats.storageLimit,
      );
      currentDiplomacy = msg.diplomacy;
      latestDiploEvents = msg.diplomaticEvents;
      latestDiploProposals = msg.diplomaticProposals ?? [];
      latestTierCounts = msg.tierCounts;
      if (diplomacyPanel.isVisible()) {
        diplomacyPanelDirty = false;
        diplomacyPanel.update(msg.diplomacy, latestDiploEvents, latestDiploProposals);
      } else {
        diplomacyPanelDirty = true;
      }
      const newDangers = eventLogPanel.update(msg.diplomaticEvents);
      if (newDangers.length > 0) {
        const latestDanger = newDangers[newDangers.length - 1];
        if (latestDanger) resourceBar.showMessage(latestDanger.text, true);
      }
      announceAdvisorUpdates(msg.diplomaticEvents, latestDiploProposals, msg.quests ?? []);
      if (statsPanel.isVisible()) {
        statsPanelDirty = false;
        statsPanel.update(msg.economyStats, msg.tierCounts);
      } else {
        statsPanelDirty = true;
      }
      evaluateAndNotifyAchievements(
        msg.resources,
        msg.inhabitants,
        msg.completedQuestsCount ?? 0,
        msg.economyStats,
      );
      const nextVictory = msg.victoryState ?? null;
      const shouldShowVictory =
        nextVictory !== null &&
        !nextVictory.acknowledged &&
        !victoryOverlay.isVisible() &&
        (lastVictoryState === null || lastVictoryState.achievedTick !== nextVictory.achievedTick);
      lastVictoryState = nextVictory;
      if (shouldShowVictory && nextVictory) {
        const chapter =
          nextVictory.isVictory && nextVictory.kind === 'scenario_win'
            ? getCampaignChapter(msg.scenarioProgress.scenarioId)
            : undefined;
        if (chapter) {
          const medal = computeCampaignMedal(chapter.id, nextVictory.stats.elapsedSeconds);
          recordCampaignCompletion(chapter.id, nextVictory.stats.elapsedSeconds);
          startOverlay.refreshCampaignUI();
          const nextChapter = getNextCampaignChapter(chapter.id);
          victoryOverlay.show(nextVictory, {
            chapter,
            medal,
            ...(nextChapter ? { nextChapter } : {}),
          });
        } else {
          victoryOverlay.show(nextVictory);
        }
      }
      scenarioPanel.update(
        msg.scenarioProgress,
        msg.quests ?? [],
        msg.completedQuestsCount ?? 0,
        lastVictoryState,
        msg.victoryGoals ?? [],
      );
      activeScenarioId = msg.scenarioProgress.scenarioId;
      const diffNowMs = performance.now();
      if (worldMirror && (hadStructuralBuildingChange || diffNowMs - lastMinimapUpdateMs >= 400)) {
        lastMinimapUpdateMs = diffNowMs;
        minimap.updateWorld(worldMirror.buildings, currentShips, activeFires);
      }
      audio.setMusicMood(
        msg.projectiles.length > 0 || msg.activeFires.length > 0
          ? 'combat'
          : msg.inhabitants >= 18
            ? 'city'
            : 'calm',
      );

      if (msg.soundCues && msg.soundCues.length > 0) {
        camera.getCenterGrid(camCenterGrid);
        const zoom = camera.getZoom();
        const rot = camera.getRotation();
        for (const cue of msg.soundCues) {
          if (cue.key.startsWith('events_')) audio.playUiSfx(cue.key);
          else audio.playSpatialSfx(cue.key, cue.x, cue.y, camCenterGrid.x, camCenterGrid.y, zoom, rot);
        }
      }
      if (inspectedBuildingId !== null) {
        const changedThisTick =
          msg.updatedBuildings.some((b) => b.id === inspectedBuildingId) ||
          msg.removedBuildingIds.includes(inspectedBuildingId);
        if (changedThisTick || msg.tick % 4 === 0) {
          worker.postMessage({ type: 'INSPECT_BUILDING', buildingInstanceId: inspectedBuildingId } satisfies MainToSimMessage);
        }
      } else {
        refreshUnitInspector();
      }

      refreshShipPanel();
      if (buildMenu.getActiveTool().kind !== 'none') {
        refreshHoverPreview();
      }
      updateHudStatus();
    } else if (msg.type === 'BUILDING_INSPECTED') {
      if (msg.building && inspectedBuildingId !== null && msg.building.id !== inspectedBuildingId) {
        inspectedBuildingId = msg.building.id;
      }
      statsPanel.showInspector(msg.building);
    } else if (msg.type === 'ACTION_NOTICE') {
      if (msg.isError) audio.playUiSfx('invalid');
      resourceBar.showMessage(msg.text, Boolean(msg.isError));
      if (!msg.isError) {
        const goldMatch = /\+([\d.,]+)\s*G\b/.exec(msg.text);
        if (goldMatch?.[1]) {
          const selShipId = shipPanel.getSelectedShipId();
          const anchorShip = selShipId !== null ? currentShips.find((s) => s.id === selShipId) : undefined;
          const anchorWh = currentWarehouses.find((w) => w.ownerId === localPlayerId && w.islandId === activeIslandId)
            ?? currentWarehouses.find((w) => w.ownerId === localPlayerId);
          const fx = anchorShip?.x ?? anchorWh?.x;
          const fy = anchorShip?.y ?? anchorWh?.y;
          if (fx !== undefined && fy !== undefined) {
            livingWorld.spawnFloatingText(fx, fy, `+${goldMatch[1]} G`, '#fde047');
          }
        }
      }
    } else if (msg.type === 'BUILD_REJECTED') {
      audio.playUiSfx('invalid');
      resourceBar.showRejection(msg.reason);
    } else if (msg.type === 'PATH_RESULT') {
      lastPathResult = msg.path;
      buildPreview.showRoadPath(msg.path, camera.getRotation());
      resourceBar.showMessage(
        msg.path ? `A*-Pfad gefunden: ${msg.path.length} Wegkacheln.` : 'Kein gültiger Straßenpfad zwischen Start und Ziel.',
        !msg.path,
      );
    } else if (msg.type === 'SAVE_EXPORTED') {
      const saveReq = pendingSaveModes.get(msg.requestId);
      pendingSaveModes.delete(msg.requestId);
      const mapName = currentMap
        ? getGermanMapName(currentMap.id, currentMap.name)
        : getGermanMapName(msg.snapshot.mapId);
      const inhabitants = lastEconomyStats?.population?.totalInhabitants ?? 0;
      if (saveReq?.kind === 'download') {
        downloadSnapshotJson(msg.snapshot);
        resourceBar.showMessage(`Spielstand als JSON exportiert (Tick ${msg.snapshot.tick}).`);
      } else if (saveReq?.kind === 'idb') {
        saveToIndexedDb(msg.snapshot, 'quicksave', { name: 'Schnellspeicherung', mapName, inhabitants })
          .then(() => {
            resourceBar.showMessage(`⚡ Schnellspeicherung aktualisiert (Tick ${msg.snapshot.tick}).`);
            return refreshSaveSlotsUI();
          })
          .catch((err: unknown) => {
            resourceBar.showMessage(err instanceof Error ? err.message : 'Speichern fehlgeschlagen.', true);
          });
      } else if (saveReq?.kind === 'named') {
        saveNamedSlot(saveReq.name ?? '', msg.snapshot, { mapName, inhabitants })
          .then((meta) => {
            resourceBar.showMessage(`💾 Spielstand "${meta.name}" gespeichert.`);
            return refreshSaveSlotsUI();
          })
          .catch((err: unknown) => {
            resourceBar.showMessage(err instanceof Error ? err.message : 'Speichern fehlgeschlagen.', true);
          });
      } else if (saveReq?.kind === 'auto') {
        saveAutoSlot(msg.snapshot, { mapName, inhabitants })
          .then((meta) => {
            resourceBar.showMessage(`🔄 ${meta.name} automatisch gesichert.`);
            if (startOverlay.isVisible()) return refreshSaveSlotsUI();
          })
          .catch(() => {});
      }
    } else if (msg.type === 'LOAD_FAILED') {
      resourceBar.showMessage(`Laden fehlgeschlagen: ${msg.reason}`, true);
    } else if (msg.type === 'TURN_DONE') {
      mpLockstep?.onTurnExecuted(msg.turn, msg.stateHash);
    } else if (msg.type === 'MP_SNAPSHOT_READY') {
      mpClient?.provideSnapshot(msg.targetPeerId, msg.turn, msg.snapshot);
    }
  };

  await openMap(initialEntry);
  hud.setCamera(camera.getRotation(), camera.getZoom());

  app.ticker.add((ticker) => {
    elapsedMs += ticker.deltaMS;
    const nowMs = performance.now();
    camera.update(ticker.deltaMS * 0.001);
    const interpolatedUnits = viewSync.updateAtTime(nowMs);
    lastUnitSlots = interpolatedUnits;
    if (interpolatedUnits.length > 0 || unitsDirty) {
      mapRenderer.renderUnits(interpolatedUnits, elapsedMs, unitsDirty);
      unitsDirty = false;
    }
    const vp = camera.viewport;
    const zoom = camera.getZoom();
    const rot = camera.getRotation();
    waterLayer.update(elapsedMs, rot, vp, app.screen.width, app.screen.height);
    atmosphereLayer.update(elapsedMs);
    mapRenderer.updateAmbientAnimations(elapsedMs, vp.left, vp.right, vp.top, vp.bottom, zoom);
    const interpolatedProjectiles = viewSync.updateProjectilesAtTime(nowMs);
    const highlightUnitId = selectedGroundUnitId ?? shipPanel.getSelectedShipId();
    let selSlot = undefined;
    if (highlightUnitId !== null) {
      for (let i = 0; i < interpolatedUnits.length; i++) {
        if (interpolatedUnits[i]?.id === highlightUnitId) {
          selSlot = interpolatedUnits[i];
          break;
        }
      }
    }
    buildPreview.updateSelectedShipRing(
      selSlot ? selSlot.interpX : null,
      selSlot ? selSlot.interpY : null,
      rot,
    );
    buildPreview.updateDisasterOverlays(visibleFiresCache, visiblePlaguesCache, rot, elapsedMs);
    statusBadgeOverlay.animate(elapsedMs, zoom);
    const rawProjectiles = interpolatedProjectiles.length > 0 ? interpolatedProjectiles : currentProjectiles;
    let visibleProjectiles: readonly (ProjectileView | ReturnType<typeof viewSync.updateProjectilesAtTime>[number])[] =
      rawProjectiles;
    if (clientFog && clientFog.enabled && rawProjectiles.length > 0) {
      visibleProjectilesScratch.length = 0;
      for (let i = 0; i < rawProjectiles.length; i++) {
        const p = rawProjectiles[i]!;
        const px = 'interpX' in p ? p.interpX : p.x;
        const py = 'interpY' in p ? p.interpY : p.y;
        if (clientFog.isExplored(Math.round(px), Math.round(py))) {
          visibleProjectilesScratch.push(p);
        }
      }
      visibleProjectiles = visibleProjectilesScratch;
    }
    buildPreview.updateCombatVisuals(
      visibleProjectiles,
      visibleFlotsamCache,
      visibleShipsCache,
      lastUnitSlots,
      worldMirror?.buildings ?? null,
      rot,
      elapsedMs,
      visibleGroundUnitsCache,
    );
    livingWorld.update(elapsedMs, visibleShipsCache, rot);

    camera.getCenterGrid(camCenterGrid);
    minimap.updateCameraCenter(camCenterGrid.x, camCenterGrid.y);

    if (Math.abs(zoom - lastZoomShown) > 0.005) {
      lastZoomShown = zoom;
      hud.setCamera(rot, zoom);
      audio.setCameraZoom(zoom);
    }
  });
}

bootstrap().catch((err: unknown) => {
  const hud = new Hud();
  const loadingOverlay = new LoadingOverlay();
  const msg = err instanceof Error ? err.message : String(err);
  hud.setStatus(`Initialisierungsfehler: ${msg}`);
  loadingOverlay.showError(msg);
  console.error(err);
});
