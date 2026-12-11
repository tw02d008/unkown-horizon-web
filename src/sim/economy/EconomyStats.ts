import { BUILDINGS, FACTIONS, RES, TICK_RATE, TIER } from '../../shared/constants';
import { getGermanBuildingName, getGermanResourceName } from '../../shared/deNames';
import {
  FERTILITY_LABELS_DE,
  getBuildingRadiusInfo,
  getBuildingUpgradeSpec,
  getHubExtraMarketCarts,
  type FertilityKey,
} from '../../shared/progression';
import type {
  ArmyStance,
  BottleneckWarning,
  BuildingInspectorInfo,
  BuildingInstanceData,
  BuildingSlotEntry,
  BuildingUpgradeInfo,
  DifficultyLevel,
  DiplomaticStance,
  EconomyStats,
  GameData,
  LogisticsOverview,
  PopulationOverview,
  ProductionInspectorDetails,
  ProductionLineDef,
  ResourceFlowEntry,
  ServiceInspectorDetails,
  WaitingProducerInfo,
} from '../../shared/types';
import { hasResourcesForCosts } from '../world/BuildValidator';
import type { WorldGrid } from '../world/Grid';
import { distanceBetweenBuildings, findAvailableOutputResource } from './CollectorHelpers';
import type { CollectorManager } from './CollectorManager';
import { canPauseBuilding, getTaxHappinessModifier, type EconomyBuilding } from './Production';

const SKIP_BOTTLENECK_IDS = new Set<number>([
  BUILDINGS.TREE,
  BUILDINGS.RESIDENTIAL,
  BUILDINGS.WAREHOUSE,
  BUILDINGS.STORAGE,
  BUILDINGS.MAIN_SQUARE,
  BUILDINGS.PAVILION,
  BUILDINGS.VILLAGE_SCHOOL,
  BUILDINGS.PUBLIC_BATH,
  BUILDINGS.FIRE_STATION,
  BUILDINGS.DOCTOR,
  BUILDINGS.BARRACKS,
  BUILDINGS.WOODEN_TOWER,
  BUILDINGS.COASTAL_BATTERY,
  BUILDINGS.LOOKOUT,
  BUILDINGS.SIGNAL_FIRE,
  BUILDINGS.BOAT_BUILDER,
  BUILDINGS.FORESTER,
  BUILDINGS.TRAIL,
  BUILDINGS.GRAVEL_PATH,
  BUILDINGS.SETTLER_RUIN,
  BUILDINGS.MOUNTAIN,
  BUILDINGS.CLAY_DEPOSIT,
  BUILDINGS.STONE_DEPOSIT,
  BUILDINGS.FISH_DEPOSIT,
  BUILDINGS.AMBIENT,
  BUILDINGS.PASTURE,
  BUILDINGS.POTATO_FIELD,
  BUILDINGS.SUGARCANE_FIELD,
  BUILDINGS.TOBACCO_FIELD,
  BUILDINGS.CATTLE_RUN,
  BUILDINGS.PIGSTY,
  BUILDINGS.HERBARY,
  BUILDINGS.CORN_FIELD,
  BUILDINGS.SPICE_FIELD,
  BUILDINGS.COCOA_FIELD,
  BUILDINGS.VINEYARD,
  BUILDINGS.ALVEARIES,
  BUILDINGS.HOP_FIELD,
]);

const TRACKED_FLOW_ORDER: readonly number[] = [
  RES.FOOD,
  RES.BOARDS,
  RES.BRICKS,
  RES.TOOLS,
  RES.TEXTILE,
  RES.LIQUOR,
  RES.SALT,
  RES.TOBACCO_PRODUCTS,
  RES.CONDIMENTS,
  RES.CONFECTIONERY,
  RES.MEDICAL_HERBS,
  RES.SWORD,
  RES.CANNON,
  RES.CLAY,
  RES.WOOL,
  RES.CHARCOAL,
  RES.IRON_ORE,
  RES.IRON_INGOTS,
  RES.FLOUR,
  RES.SUGAR,
  RES.TOBACCO_LEAVES,
  RES.SPICES,
  RES.COCOA,
  RES.HONEYCOMBS,
  RES.HOPS,
  RES.BEER,
  RES.GRAPES,
  RES.STONE_TOPS,
];

const TRACKED_FLOW_SET = new Set<number>(TRACKED_FLOW_ORDER);
const ALWAYS_SHOWN_FLOWS = new Set<number>([RES.FOOD, RES.BOARDS]);

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function hasRoadContact(grid: WorldGrid, b: BuildingInstanceData): boolean {
  for (let x = b.x; x < b.x + b.sizeX; x++) {
    if (grid.isRoad(x, b.y - 1) || grid.isRoad(x, b.y + b.sizeY)) return true;
  }
  for (let y = b.y; y < b.y + b.sizeY; y++) {
    if (grid.isRoad(b.x - 1, y) || grid.isRoad(b.x + b.sizeX, y)) return true;
  }
  return false;
}

export function resolveBuildingLabel(def: { name: string | Record<number, string> } | undefined, level: number): string {
  if (!def) return 'Gebäude';
  if (typeof def.name === 'string') return def.name;
  return def.name[level] ?? Object.values(def.name)[0] ?? 'Gebäude';
}

function selectRepresentativeLine(eb: EconomyBuilding): ProductionLineDef | undefined {
  const lines = eb.def.productionLines;
  if (lines.length === 0) return undefined;
  if (eb.producing) return lines[eb.activeLineIndex] ?? lines[0];
  if (lines.length === 1) return lines[0];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const hasSomeInput =
      line.consumes.length > 0 &&
      line.consumes.every((c) => c[0] === RES.GOLD || eb.storage.get(c[0]) > 0);
    if (hasSomeInput) return line;
  }
  return undefined;
}

export interface EconomyStatsOptions {
  readonly difficulty?: DifficultyLevel;
  readonly taxRate?: number;
  readonly upgradesLocked?: boolean;
  readonly upkeepMultiplier?: number;
  readonly consumptionMultiplier?: number;
  readonly storageLimit?: number;
  readonly soldierCount?: number;
  readonly armyStance?: ArmyStance;
  readonly collectors?: CollectorManager;
}

export function computeEconomyStats(
  buildings: ReadonlyMap<number, BuildingInstanceData>,
  econBuildings: ReadonlyMap<number, EconomyBuilding>,
  gameData: GameData,
  grid: WorldGrid,
  ownerId: number = FACTIONS.PLAYER,
  settlementStock: Record<number, number> = {},
  unlockedTier = 0,
  options?: EconomyStatsOptions,
): EconomyStats {
  const taxRate = options?.taxRate ?? 1.0;
  const upkeepMultiplier = options?.upkeepMultiplier ?? 1.0;
  const consumptionMultiplier = options?.consumptionMultiplier ?? 1.0;
  const soldierCount = options?.soldierCount ?? 0;
  const soldierUpkeepPerMin = Math.round(soldierCount * 10 * upkeepMultiplier);

  let incomePerMin = 0;
  let upkeepPerMin = soldierUpkeepPerMin;
  let buildingCount = 0;
  let activeProducers = 0;
  let houseCount = 0;
  let totalInhabitants = 0;
  let maxInhabitants = 0;
  let happinessSum = 0;
  let housesWithFood = 0;
  let housesWithCommunity = 0;

  const bottlenecks: BottleneckWarning[] = [];
  const buildingCounts: Record<number, number> = {};
  const prodByRes = new Map<number, number>();
  const resDemandByRes = new Map<number, number>();
  const indDemandByRes = new Map<number, number>();
  const producerCountByRes = new Map<number, number>();
  const activeProducerCountByRes = new Map<number, number>();

  for (const inst of buildings.values()) {
    if (inst.ownerId !== ownerId) continue;
    buildingCount++;
    buildingCounts[inst.buildingId] = (buildingCounts[inst.buildingId] ?? 0) + 1;
    const def = gameData.buildings[inst.buildingId];
    const eb = econBuildings.get(inst.id);
    if (!def) continue;
    if (eb?.underConstruction || inst.underConstruction) continue;

    if (inst.buildingId === BUILDINGS.RESIDENTIAL && eb) {
      houseCount++;
      totalInhabitants += eb.inhabitants;
      const tierDef = gameData.tiers[inst.level];
      maxInhabitants += tierDef?.inhabitantsMax ?? eb.inhabitants;
      happinessSum += eb.happiness;
      if (eb.foodTicksLeft > 0 || eb.storage.get(RES.FOOD) > 0) housesWithFood++;
      if (eb.communitySatisfied) housesWithCommunity++;

      if (tierDef && !eb.onFire) {
        incomePerMin += Math.round(tierDef.taxIncome * eb.inhabitants * taxRate) * 2;
      }

      if (!eb.onFire) {
        const popFactor = consumptionMultiplier > 1.01 ? 1 + Math.max(0, eb.inhabitants - 3) * 0.08 : 1;
        resDemandByRes.set(
          RES.FOOD,
          (resDemandByRes.get(RES.FOOD) ?? 0) + 1.0 * consumptionMultiplier * popFactor,
        );
        if (inst.level >= TIER.PIONEERS) {
          resDemandByRes.set(RES.TEXTILE, (resDemandByRes.get(RES.TEXTILE) ?? 0) + 0.5 * consumptionMultiplier);
        }
        if (inst.level >= TIER.SETTLERS) {
          resDemandByRes.set(RES.SALT, (resDemandByRes.get(RES.SALT) ?? 0) + 0.5 * consumptionMultiplier);
          resDemandByRes.set(RES.TOBACCO_PRODUCTS, (resDemandByRes.get(RES.TOBACCO_PRODUCTS) ?? 0) + 0.5 * consumptionMultiplier);
        }
        if (inst.level >= TIER.CITIZENS) {
          resDemandByRes.set(RES.CONDIMENTS, (resDemandByRes.get(RES.CONDIMENTS) ?? 0) + 0.5 * consumptionMultiplier);
        }
        if (inst.level >= TIER.MERCHANTS) {
          resDemandByRes.set(RES.CONFECTIONERY, (resDemandByRes.get(RES.CONFECTIONERY) ?? 0) + 0.5 * consumptionMultiplier);
        }
      }
    } else if (def.cost > 0 || def.costInactive > 0) {
      const isPaused = Boolean(eb?.paused);
      const active =
        !isPaused &&
        (eb?.producing ||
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
          inst.buildingId === BUILDINGS.PUBLIC_BATH ||
          inst.buildingId === BUILDINGS.FORESTER);
      const rawHalfMin = active ? def.cost : def.costInactive;
      upkeepPerMin += Math.round(rawHalfMin * 2 * upkeepMultiplier);
    }

    if (eb && eb.producing && !eb.paused) activeProducers++;

    if (eb && !eb.onFire && !eb.paused && def.productionLines.length > 0 && !SKIP_BOTTLENECK_IDS.has(inst.buildingId)) {
      const repLine = selectRepresentativeLine(eb);
      if (repLine && repLine.time > 0) {
        const cyclesPerMin = 60 / repLine.time;
        for (let i = 0; i < repLine.produces.length; i++) {
          const pair = repLine.produces[i];
          if (!pair || !TRACKED_FLOW_SET.has(pair[0])) continue;
          prodByRes.set(pair[0], (prodByRes.get(pair[0]) ?? 0) + pair[1] * cyclesPerMin);
          producerCountByRes.set(pair[0], (producerCountByRes.get(pair[0]) ?? 0) + 1);
          if (eb.producing) {
            activeProducerCountByRes.set(pair[0], (activeProducerCountByRes.get(pair[0]) ?? 0) + 1);
          }
        }
        for (let i = 0; i < repLine.consumes.length; i++) {
          const pair = repLine.consumes[i];
          if (!pair || !TRACKED_FLOW_SET.has(pair[0])) continue;
          indDemandByRes.set(pair[0], (indDemandByRes.get(pair[0]) ?? 0) + Math.abs(pair[1]) * cyclesPerMin);
        }
      }
    }

    if (
      eb &&
      !eb.paused &&
      !SKIP_BOTTLENECK_IDS.has(inst.buildingId) &&
      def.productionLines.length > 0 &&
      bottlenecks.length < 8
    ) {
      const label = getGermanBuildingName(inst.buildingId, gameData, inst.level);
      const needsRoad =
        inst.buildingId !== BUILDINGS.LUMBERJACK &&
        inst.buildingId !== BUILDINGS.FISHER &&
        inst.buildingId !== BUILDINGS.HUNTER &&
        inst.buildingId !== BUILDINGS.SALT_PONDS;

      if (needsRoad && !hasRoadContact(grid, inst)) {
        bottlenecks.push({ buildingId: inst.id, x: inst.x, y: inst.y, label, reason: 'NO_ROAD' });
      } else if (!eb.producing) {
        const line = def.productionLines[eb.activeLineIndex] ?? def.productionLines[0];
        if (line) {
          const outPair = line.produces[0];
          if (outPair && eb.storage.getFree(outPair[0]) < outPair[1]) {
            bottlenecks.push({ buildingId: inst.id, x: inst.x, y: inst.y, label, reason: 'STORAGE_FULL' });
          } else {
            for (const cPair of line.consumes) {
              if (cPair[0] !== RES.GOLD && !eb.storage.has(cPair[0], Math.abs(cPair[1]))) {
                bottlenecks.push({
                  buildingId: inst.id,
                  x: inst.x,
                  y: inst.y,
                  label,
                  reason: 'MISSING_INPUT',
                  missingResId: cPair[0],
                });
                break;
              }
            }
          }
        }
      }
    }
  }

  const resourceFlows: ResourceFlowEntry[] = [];
  for (let i = 0; i < TRACKED_FLOW_ORDER.length; i++) {
    const resId = TRACKED_FLOW_ORDER[i]!;
    const stock = settlementStock[resId] ?? 0;
    const prod = prodByRes.get(resId) ?? 0;
    const resDem = resDemandByRes.get(resId) ?? 0;
    const indDem = indDemandByRes.get(resId) ?? 0;
    const totalDem = resDem + indDem;
    if (!ALWAYS_SHOWN_FLOWS.has(resId) && stock <= 0 && prod <= 0 && totalDem <= 0) continue;

    const pRounded = round1(prod);
    const rdRounded = round1(resDem);
    const idRounded = round1(indDem);
    const tdRounded = round1(totalDem);
    resourceFlows.push({
      resId,
      stock,
      productionPerMin: pRounded,
      residentDemandPerMin: rdRounded,
      industryDemandPerMin: idRounded,
      totalDemandPerMin: tdRounded,
      netPerMin: round1(prod - totalDem),
      producerCount: producerCountByRes.get(resId) ?? 0,
      activeProducerCount: activeProducerCountByRes.get(resId) ?? 0,
    });
  }

  const population: PopulationOverview = {
    totalInhabitants,
    maxInhabitants,
    houseCount,
    avgHappiness: houseCount > 0 ? Math.round(happinessSum / houseCount) : 0,
    housesWithFood,
    housesWithCommunity,
    foodDemandPerMin: round1(resDemandByRes.get(RES.FOOD) ?? 0),
    foodProductionPerMin: round1(prodByRes.get(RES.FOOD) ?? 0),
    unlockedTier,
  };

  let logistics: LogisticsOverview | undefined;
  if (options?.collectors) {
    const cartStats = options.collectors.getLogisticsStats(econBuildings, ownerId);
    const waitingList: WaitingProducerInfo[] = [];
    let currentMaxWaitSec = 0;

    for (const eb of econBuildings.values()) {
      const inst = eb.instance;
      if (inst.ownerId !== ownerId || eb.underConstruction) continue;
      const avail = findAvailableOutputResource(eb);
      if (!avail) continue;
      const waitSec = round1(eb.outputWaitTicks / TICK_RATE);
      if (waitSec > currentMaxWaitSec) currentMaxWaitSec = waitSec;
      waitingList.push({
        buildingId: inst.id,
        x: inst.x,
        y: inst.y,
        label: getGermanBuildingName(inst.buildingId, gameData, inst.level),
        resId: avail.resId,
        amount: avail.amount,
        waitSeconds: waitSec,
        cartEnRoute: cartStats.enRouteTargets.has(inst.id),
      });
    }
    waitingList.sort((a, b) => b.waitSeconds - a.waitSeconds || b.amount - a.amount);

    const utilizationPct =
      cartStats.totalCarts > 0 ? Math.round((cartStats.busyCarts / cartStats.totalCarts) * 100) : 0;
    const status: LogisticsOverview['status'] =
      currentMaxWaitSec >= 25 ||
      cartStats.avgPickupWaitSec >= 22 ||
      (cartStats.totalCarts > 0 && waitingList.length >= cartStats.totalCarts + 2)
        ? 'congested'
        : currentMaxWaitSec >= 12 ||
            cartStats.avgPickupWaitSec >= 12 ||
            (cartStats.totalCarts > 0 && cartStats.busyCarts >= cartStats.totalCarts && waitingList.length > 0)
          ? 'busy'
          : 'ok';

    logistics = {
      totalCarts: cartStats.totalCarts,
      busyCarts: cartStats.busyCarts,
      utilizationPct,
      waitingProducers: waitingList.length,
      currentMaxWaitSec,
      avgPickupWaitSec: cartStats.avgPickupWaitSec,
      completedPickups: cartStats.completedPickups,
      status,
      topWaiting: waitingList.slice(0, 5),
    };
  }

  return {
    incomePerMin,
    upkeepPerMin,
    netBalancePerMin: incomePerMin - upkeepPerMin,
    buildingCount,
    activeProducers,
    bottlenecks,
    resourceFlows,
    population,
    ...(logistics ? { logistics } : {}),
    buildingCounts,
    ...(options?.difficulty ? { difficulty: options.difficulty } : {}),
    taxRate,
    upgradesLocked: options?.upgradesLocked ?? false,
    ...(options?.storageLimit !== undefined && Number.isFinite(options.storageLimit)
      ? { storageLimit: options.storageLimit }
      : {}),
    soldierUpkeepPerMin,
    ...(options?.armyStance ? { armyStance: options.armyStance } : {}),
  };
}

export interface InspectorOptions {
  readonly taxRate?: number;
  readonly upgradesLocked?: boolean;
  readonly storageLimit?: number;
  readonly upkeepMultiplier?: number;
  readonly collectors?: CollectorManager;
  readonly islandFertilities?: readonly FertilityKey[];
  readonly unlockedTier?: number;
  readonly enforceTierUnlocks?: boolean;
  readonly ownerName?: string;
  readonly diplomaticStance?: DiplomaticStance;
  readonly viewerOwnerId?: number;
}

function resolveInspectorOwnerMeta(
  ownerId: number,
  viewerOwnerId: number,
  customName?: string,
  diplomaticStance?: DiplomaticStance,
): {
  ownerName: string;
  ownerKind: 'player' | 'ai' | 'trader' | 'pirate' | 'nature';
  diplomaticStance?: DiplomaticStance;
  isForeign: boolean;
} {
  if (ownerId === viewerOwnerId) {
    return { ownerName: customName ?? 'Dein Reich', ownerKind: 'player', isForeign: false };
  }
  if (ownerId === FACTIONS.NATURE) {
    return { ownerName: customName ?? 'Natur', ownerKind: 'nature', isForeign: true };
  }
  if (ownerId === FACTIONS.FREE_TRADER) {
    return {
      ownerName: customName ?? 'Freihändler',
      ownerKind: 'trader',
      ...(diplomaticStance ? { diplomaticStance } : {}),
      isForeign: true,
    };
  }
  if (ownerId === FACTIONS.PIRATES) {
    return {
      ownerName: customName ?? 'Schwarze Korsaren',
      ownerKind: 'pirate',
      diplomaticStance: diplomaticStance ?? 'war',
      isForeign: true,
    };
  }
  if (ownerId === FACTIONS.AI_OPPONENT) {
    return {
      ownerName: customName ?? 'Vasco da Gama',
      ownerKind: 'ai',
      ...(diplomaticStance ? { diplomaticStance } : {}),
      isForeign: true,
    };
  }
  if (ownerId === FACTIONS.AI_OPPONENT_2) {
    return {
      ownerName: customName ?? 'Admiral Barbarossa',
      ownerKind: 'ai',
      ...(diplomaticStance ? { diplomaticStance } : {}),
      isForeign: true,
    };
  }
  return {
    ownerName: customName ?? `Mitspieler #${ownerId}`,
    ownerKind: 'ai',
    ...(diplomaticStance ? { diplomaticStance } : {}),
    isForeign: true,
  };
}

export function buildInspectorInfo(
  id: number | null,
  buildings: ReadonlyMap<number, BuildingInstanceData>,
  econBuildings: ReadonlyMap<number, EconomyBuilding>,
  gameData: GameData,
  grid?: WorldGrid,
  coverage?: {
    community: boolean;
    faith: boolean;
    education: boolean;
    getTogether: boolean;
    hygiene: boolean;
    doctor: boolean;
  },
  settlementStock?: Record<number, number>,
  inspectorOptions?: InspectorOptions,
): BuildingInspectorInfo | null {
  if (id === null || id <= 0) return null;
  const inst = buildings.get(id);
  if (!inst) return null;
  const eb = econBuildings.get(id);
  const viewerOwnerId = inspectorOptions?.viewerOwnerId ?? FACTIONS.PLAYER;
  const ownerMeta = resolveInspectorOwnerMeta(
    inst.ownerId,
    viewerOwnerId,
    inspectorOptions?.ownerName,
    inspectorOptions?.diplomaticStance,
  );
  const constructionProgress =
    eb && eb.underConstruction && eb.buildTotalTicks > 0
      ? Math.max(0, Math.min(1, 1 - eb.buildTicksLeft / eb.buildTotalTicks))
      : 0;

  if (ownerMeta.isForeign) {
    const rawRadius = getBuildingRadiusInfo(inst.buildingId, gameData);
    const foreignRadiusInfo: BuildingInspectorInfo['radiusInfo'] =
      inst.buildingId === BUILDINGS.WOODEN_TOWER && rawRadius
        ? {
            radius: rawRadius.radius,
            kind: rawRadius.kind,
            label: rawRadius.label,
            siblingCount: 0,
          }
        : undefined;

    let foreignServiceDetails: ServiceInspectorDetails | undefined;
    const stance = ownerMeta.diplomaticStance;
    const isHostile = stance === 'war' || ownerMeta.ownerKind === 'pirate';
    if (inst.buildingId === BUILDINGS.WAREHOUSE && inst.ownerId > 0) {
      const note = isHostile
        ? '⚔ Feindliches Kontor: Schwertkämpfer erobern Kontor & Insel bei ≤20 % TP intakt. Fregatten zerstören es.'
        : stance === 'trade' || stance === 'alliance'
          ? '🤝 Befreundetes Kontor: Handelsschiffe können hier Waren ankaufen und verkaufen.'
          : '⚓ Fremdes Kontor: Schließe im Diplomatie-Menü einen Handelsvertrag zum Handeln oder erkläre Krieg zur Eroberung.';
      foreignServiceDetails = {
        coveredHouses: 0,
        radius: rawRadius?.radius ?? 10,
        note,
      };
    } else if (inst.buildingId === BUILDINGS.WOODEN_TOWER && inst.ownerId > 0 && !eb?.underConstruction) {
      const rad = rawRadius?.radius ?? 8;
      foreignServiceDetails = {
        coveredHouses: 0,
        radius: rad,
        note: isHostile
          ? `🛡 Feindlicher Verteidigungsturm: Beschießt deine Schiffe im Radius ${rad} Felder.`
          : `🛡 Verteidigungsturm: Schützt die Küste im Radius ${rad} Felder.`,
      };
    } else if (ownerMeta.ownerKind === 'nature') {
      if (inst.buildingId === BUILDINGS.CLAY_DEPOSIT) {
        foreignServiceDetails = {
          coveredHouses: 0,
          radius: 0,
          note: '⛏ Lehmvorkommen: Errichte hier eine Lehmgrube, um Lehm für Ziegel abzubauen.',
        };
      } else if (inst.buildingId === BUILDINGS.STONE_DEPOSIT) {
        foreignServiceDetails = {
          coveredHouses: 0,
          radius: 0,
          note: '⛏ Steinvorkommen: Errichte hier einen Steinbruch, um Stein abzubauen.',
        };
      } else if (inst.buildingId === BUILDINGS.MOUNTAIN) {
        foreignServiceDetails = {
          coveredHouses: 0,
          radius: 0,
          note: '⛏ Eisenvorkommen: Errichte hier eine Erzmine (Bürger), um Eisenerz zu fördern.',
        };
      }
    }

    return {
      id: inst.id,
      buildingId: inst.buildingId,
      name: getGermanBuildingName(inst.buildingId, gameData, inst.level),
      level: inst.level,
      x: inst.x,
      y: inst.y,
      inhabitants: 0,
      happiness: 0,
      producing: false,
      progressRatio: 0,
      storage: {},
      ownerId: inst.ownerId,
      ownerName: ownerMeta.ownerName,
      ownerKind: ownerMeta.ownerKind,
      ...(ownerMeta.diplomaticStance ? { diplomaticStance: ownerMeta.diplomaticStance } : {}),
      isForeign: true,
      onFire: eb?.onFire ?? false,
      plagued: eb ? eb.diseaseTicksRemaining > 0 : false,
      hp: inst.hp ?? 0,
      maxHp: inst.maxHp ?? 0,
      ...(eb?.underConstruction ? { underConstruction: true, constructionProgress } : {}),
      ...(foreignRadiusInfo ? { radiusInfo: foreignRadiusInfo } : {}),
      ...(foreignServiceDetails ? { serviceDetails: foreignServiceDetails } : {}),
    };
  }

  const progressRatio = eb && eb.totalTicks > 0 ? Math.min(1, eb.progressTicks / eb.totalTicks) : 0;
  const repairProgress =
    eb && eb.repairing && eb.repairTotalTicks > 0
      ? Math.max(0, Math.min(1, 1 - eb.repairTicksLeft / eb.repairTotalTicks))
      : 0;
  const constructionSecondsLeft =
    eb && eb.underConstruction ? Math.max(1, Math.ceil(eb.buildTicksLeft / TICK_RATE)) : 0;

  let residentialDetails: BuildingInspectorInfo['residentialDetails'];
  if (inst.buildingId === BUILDINGS.RESIDENTIAL && eb) {
    const level = inst.level;
    const hasRoad = grid ? hasRoadContact(grid, inst) : true;
    const hasFood = eb.foodTicksLeft > 0 || eb.storage.get(RES.FOOD) > 0;
    const cov = coverage ?? {
      community: eb.communitySatisfied,
      faith: false,
      education: false,
      getTogether: false,
      hygiene: false,
      doctor: false,
    };
    const hasTextile = (eb.needTicksLeft[RES.TEXTILE] ?? 0) > 0 || eb.storage.get(RES.TEXTILE) > 0;
    const hasSalt = (eb.needTicksLeft[RES.SALT] ?? 0) > 0 || eb.storage.get(RES.SALT) > 0;
    const hasTobacco = (eb.needTicksLeft[RES.TOBACCO_PRODUCTS] ?? 0) > 0 || eb.storage.get(RES.TOBACCO_PRODUCTS) > 0;
    const hasCondiments = (eb.needTicksLeft[RES.CONDIMENTS] ?? 0) > 0 || eb.storage.get(RES.CONDIMENTS) > 0;
    const hasConfectionery = (eb.needTicksLeft[RES.CONFECTIONERY] ?? 0) > 0 || eb.storage.get(RES.CONFECTIONERY) > 0;

    let delta = 0;
    if (eb.onFire) {
      delta = -5;
    } else if (eb.diseaseTicksRemaining > 0) {
      delta = -4;
    } else if (level === TIER.SAILORS) {
      delta = hasFood && cov.community ? 2 : hasFood || cov.community ? 0 : -2;
      if (hasFood && cov.community && cov.faith) delta += 1;
    } else if (level === TIER.PIONEERS) {
      let score = (hasFood ? 1 : 0) + (cov.community ? 1 : 0);
      if (cov.faith) score++;
      if (cov.education) score++;
      if (hasTextile) score++;
      delta = hasFood && cov.community && cov.faith && hasTextile ? 3 : hasFood && cov.community && score >= 3 ? 2 : score >= 2 ? 0 : -2;
    } else if (level === TIER.SETTLERS) {
      let score = (hasFood ? 1 : 0) + (cov.community ? 1 : 0) + (cov.faith ? 1 : 0);
      if (cov.education) score++;
      if (hasTextile) score++;
      if (cov.getTogether) score++;
      if (hasSalt) score++;
      if (hasTobacco) score++;
      if (cov.doctor) score++;
      delta = hasFood && cov.community && score >= 6 ? 3 : hasFood && cov.community && score >= 4 ? 1 : -2;
    } else {
      let score =
        (hasFood ? 1 : 0) +
        (cov.community ? 1 : 0) +
        (cov.faith ? 1 : 0) +
        (cov.education ? 1 : 0);
      if (hasTextile) score++;
      if (cov.getTogether) score++;
      if (hasSalt) score++;
      if (hasTobacco) score++;
      if (hasCondiments) score++;
      if (cov.hygiene) score++;
      if (hasConfectionery) score++;
      if (level >= TIER.ARISTOCRATS && cov.doctor) score++;
      const minFull = level >= TIER.ARISTOCRATS ? 8 : 7;
      delta = hasFood && cov.community && score >= minFull ? 3 : hasFood && cov.community && score >= 5 ? 1 : -2;
    }

    const taxRate = inspectorOptions?.taxRate ?? 1.0;
    const taxMod = !eb.onFire && eb.diseaseTicksRemaining <= 0 ? getTaxHappinessModifier(taxRate) : 0;
    delta += taxMod;
    // Happiness ticks every 2 seconds -> convert to per-second rate for display
    const deltaPerSec = round1(delta / 2);

    const needs: Array<{ label: string; satisfied: boolean; detail?: string }> = [
      {
        label: 'Straße',
        satisfied: hasRoad,
        detail: hasRoad ? 'Angebunden' : 'Weg zu Kontor/Marktplatz fehlt',
      },
      {
        label: 'Nahrung',
        satisfied: hasFood,
        detail: hasFood ? 'Versorgt' : 'Keine Nahrung im Haus',
      },
      {
        label: 'Gemeinschaft',
        satisfied: cov.community,
        detail: cov.community ? 'Kontor/Marktplatz nah' : 'Marktplatz/Kontor zu weit',
      },
      {
        label: 'Glaube (Pavillon)',
        satisfied: cov.faith,
      },
    ];
    if (taxMod !== 0) {
      needs.push({
        label: taxMod > 0 ? `Steuern (+${round1(taxMod / 2)}%/s)` : `Steuern (${round1(taxMod / 2)}%/s)`,
        satisfied: taxMod > 0,
      });
    }
    if (level >= TIER.PIONEERS) {
      needs.push(
        { label: 'Bildung (Dorfschule)', satisfied: cov.education },
        { label: 'Textilien', satisfied: hasTextile },
      );
    }
    if (level >= TIER.SETTLERS) {
      needs.push(
        { label: 'Geselligkeit (Taverne)', satisfied: cov.getTogether },
        { label: 'Salz', satisfied: hasSalt },
        { label: 'Tabakwaren', satisfied: hasTobacco },
        { label: 'Arzt', satisfied: cov.doctor },
      );
    }
    if (level >= TIER.CITIZENS) {
      needs.push(
        { label: 'Hygiene (Badehaus)', satisfied: cov.hygiene },
        { label: 'Speisewürze', satisfied: hasCondiments },
      );
    }
    if (level >= TIER.MERCHANTS) {
      needs.push({ label: 'Süßwaren', satisfied: hasConfectionery });
    }

    const boards = settlementStock?.[RES.BOARDS] ?? 0;
    const bricks = settlementStock?.[RES.BRICKS] ?? 0;
    let upgradeHint = 'Maximale Stufe (Aristokraten) erreicht.';
    if (inspectorOptions?.upgradesLocked && level < TIER.ARISTOCRATS) {
      upgradeHint = '🔒 Aufstiege aktuell im Wirtschafts-Panel gesperrt.';
    } else if (level === TIER.SAILORS) {
      upgradeHint = `Aufstieg zu Pioniere: ab 80 % + Nahrung & Gemeinschaft + 3 Bretter (Lager: ${boards}).`;
    } else if (level === TIER.PIONEERS) {
      upgradeHint = `Aufstieg zu Siedler: ab 80 % + Glaube (Pavillon) & Textilien + 3 Bretter (${boards}), 3 Ziegel (${bricks}).`;
    } else if (level === TIER.SETTLERS) {
      upgradeHint = `Aufstieg zu Bürger: ab 80 % + Dorfschule, Textilien & Salz/Tabak + 3 Bretter (${boards}), 4 Ziegel (${bricks}).`;
    } else if (level === TIER.CITIZENS) {
      upgradeHint = `Aufstieg zu Kaufleute: ab 80 % + Badehaus, Dorfschule & Gewürz (od. Salz+Tabak) + 3 B (${boards}), 5 Z (${bricks}).`;
    } else if (level === TIER.MERCHANTS) {
      upgradeHint = `Aufstieg zu Aristokraten: ab 80 % + Schule, Badehaus, Arzt & Süßwaren + 4 B (${boards}), 6 Z (${bricks}).`;
    }

    const tierDef = gameData.tiers[level];
    const taxIncomePerMin =
      tierDef && !eb.onFire ? Math.round(tierDef.taxIncome * eb.inhabitants * taxRate) * 2 : 0;

    residentialDetails = {
      happinessDeltaPerSec: deltaPerSec,
      hasRoad,
      maxInhabitants: tierDef?.inhabitantsMax ?? eb.inhabitants,
      needs,
      upgradeHint,
      taxIncomePerMin,
    };
  }

  let hubInfo: BuildingInspectorInfo['hubInfo'];
  if (
    inst.buildingId === BUILDINGS.WAREHOUSE ||
    inst.buildingId === BUILDINGS.STORAGE ||
    inst.buildingId === BUILDINGS.MAIN_SQUARE
  ) {
    const sharedInventory: Record<number, number> = {};
    if (settlementStock) {
      for (const [k, v] of Object.entries(settlementStock)) {
        const resId = Number(k);
        if (resId !== RES.GOLD && v > 0) sharedInventory[resId] = v;
      }
    }
    const cartSummary = inspectorOptions?.collectors?.getHubCartSummary(inst.id, econBuildings, gameData);
    const islandLogistics = inspectorOptions?.collectors?.getLogisticsStats(econBuildings, inst.ownerId);
    let waitingProducers = 0;
    for (const other of econBuildings.values()) {
      if (other.instance.ownerId === inst.ownerId && !other.underConstruction && findAvailableOutputResource(other)) {
        waitingProducers++;
      }
    }
    const baseCarts =
      (inst.buildingId === BUILDINGS.WAREHOUSE ? 3 : 2) +
      getHubExtraMarketCarts(inst.buildingId, inst.level);
    const marketCarts = cartSummary?.total ?? baseCarts;
    const storageLimit = inspectorOptions?.storageLimit;
    const limitSuffix =
      storageLimit !== undefined && Number.isFinite(storageLimit)
        ? ` · Lagerlimit: ${storageLimit}/Ware`
        : '';
    const levelLabel = inst.level > 0 ? ` (Stufe ${inst.level + 1})` : '';
    const note =
      inst.buildingId === BUILDINGS.MAIN_SQUARE
        ? `Verteilzentrum${levelLabel} mit ${marketCarts} Marktkarren · Gemeinsames Insellager${limitSuffix}.`
        : inst.buildingId === BUILDINGS.WAREHOUSE
          ? `Insel-Kontor${levelLabel} mit ${marketCarts} Marktkarren · Gemeinsames Insellager & Seehandel${limitSuffix}.`
          : `Lagerzelt${levelLabel} mit ${marketCarts} Marktkarren · Gemeinsames Insellager${limitSuffix}.`;
    hubInfo = {
      marketCarts,
      ...(cartSummary ? { busyCarts: cartSummary.busy, cartTasks: cartSummary.tasks } : {}),
      ...(islandLogistics
        ? { avgPickupWaitSec: islandLogistics.avgPickupWaitSec, waitingProducers }
        : {}),
      sharedInventory,
      note,
      ...(storageLimit !== undefined && Number.isFinite(storageLimit) ? { storageLimit } : {}),
    };
  }

  const def = gameData.buildings[inst.buildingId];
  const upkeepMultiplier = inspectorOptions?.upkeepMultiplier ?? 1.0;
  const upkeepPerMin = def && def.cost > 0 ? Math.round(def.cost * 2 * upkeepMultiplier) : 0;
  const upkeepInactivePerMin =
    def && def.costInactive > 0 ? Math.round(def.costInactive * 2 * upkeepMultiplier) : 0;

  let productionDetails: ProductionInspectorDetails | undefined;
  if (
    eb &&
    def &&
    def.productionLines.length > 0 &&
    !SKIP_BOTTLENECK_IDS.has(inst.buildingId) &&
    !eb.underConstruction
  ) {
    const repLine = selectRepresentativeLine(eb) ?? def.productionLines[eb.activeLineIndex] ?? def.productionLines[0];
    const cycleSeconds = repLine && repLine.time > 0 ? round1(repLine.time) : 0;
    const remainingSeconds =
      eb.producing && eb.totalTicks > 0
        ? Math.max(0, Math.ceil((eb.totalTicks - eb.progressTicks) / TICK_RATE))
        : 0;
    const primaryOut = repLine?.produces[0];
    const ratePerMin =
      repLine && repLine.time > 0 && primaryOut ? round1((60 / repLine.time) * primaryOut[1]) : 0;
    const utilizationPct =
      eb.recentTotalTicks >= 16
        ? Math.max(0, Math.min(100, Math.round((eb.recentActiveTicks / eb.recentTotalTicks) * 100)))
        : eb.producing
          ? 100
          : 0;

    const needsRoad =
      inst.buildingId !== BUILDINGS.LUMBERJACK &&
      inst.buildingId !== BUILDINGS.FISHER &&
      inst.buildingId !== BUILDINGS.HUNTER &&
      inst.buildingId !== BUILDINGS.SALT_PONDS;
    const hasRoad = grid ? hasRoadContact(grid, inst) : true;
    const cartEnRoute = inspectorOptions?.collectors?.isMarketCartEnRouteTo(inst.id) ?? false;

    let status: ProductionInspectorDetails['status'] = 'idle';
    let statusLabel = 'Bereit';
    let missingResId: number | undefined;
    if (eb.depositMax !== undefined && (eb.depositRemaining ?? 0) <= 0) {
      status = 'depleted';
      statusLabel = '⛏ Vorkommen erschöpft — abreißen oder neue Lagerstätte erschließen!';
    } else if (eb.paused) {
      status = 'paused';
      statusLabel = 'Pausiert (spart Unterhalt)';
    } else if (needsRoad && !hasRoad) {
      status = 'no_road';
      statusLabel = 'Keine Straßenanbindung!';
    } else if (eb.producing) {
      status = 'producing';
      statusLabel = `Produziert (${Math.round(progressRatio * 100)}% · noch ~${remainingSeconds} s)`;
    } else if (repLine) {
      const outFull = repLine.produces.some((p) => eb.storage.getFree(p[0]) < p[1]);
      if (outFull) {
        status = 'storage_full';
        statusLabel = cartEnRoute
          ? 'Ausgangslager voll — Marktkarren unterwegs!'
          : 'Ausgangslager voll — wartet auf Abholung';
      } else {
        for (const c of repLine.consumes) {
          if (c[0] !== RES.GOLD && !eb.storage.has(c[0], Math.abs(c[1]))) {
            missingResId = c[0];
            break;
          }
        }
        if (missingResId !== undefined) {
          status = 'waiting_input';
          if (inst.buildingId === BUILDINGS.LUMBERJACK && missingResId === RES.TREES) {
            const ljRad = Math.max(5, def.radius);
            let matureTrees = 0;
            for (const other of buildings.values()) {
              if (
                other.buildingId === BUILDINGS.TREE &&
                !other.regrowing &&
                distanceBetweenBuildings(inst, other) <= ljRad + 1.5
              ) {
                matureTrees++;
              }
            }
            statusLabel =
              matureTrees === 0
                ? 'Keine ausgewachsenen Bäume im Radius — baue einen Förster!'
                : 'Wartet auf Baumstämme vom Holzfäller';
          } else {
            statusLabel = `Wartet auf ${getGermanResourceName(missingResId, gameData)}`;
          }
        }
      }
    }

    const seenSlots = new Set<string>();
    const slots: BuildingSlotEntry[] = [];
    if (repLine) {
      for (const c of repLine.consumes) {
        const resId = c[0];
        if (resId === RES.GOLD) continue;
        const limit = eb.storage.getLimit(resId);
        if (limit <= 0) continue;
        const key = `in:${resId}`;
        if (seenSlots.has(key)) continue;
        seenSlots.add(key);
        slots.push({ resId, amount: eb.storage.get(resId), limit, role: 'input' });
      }
      for (const p of repLine.produces) {
        const resId = p[0];
        if (resId === RES.GOLD) continue;
        const limit = eb.storage.getLimit(resId);
        if (limit <= 0) continue;
        const key = `out:${resId}`;
        if (seenSlots.has(key)) continue;
        seenSlots.add(key);
        slots.push({ resId, amount: eb.storage.get(resId), limit, role: 'output' });
      }
    }

    const inText = repLine
      ? repLine.consumes
          .filter((c) => c[0] !== RES.GOLD)
          .map((c) => `${Math.abs(c[1])}× ${getGermanResourceName(c[0], gameData)}`)
          .join(' + ')
      : '';
    const outText = repLine
      ? repLine.produces
          .map((p) => `${p[1]}× ${getGermanResourceName(p[0], gameData)}`)
          .join(' + ')
      : '';
    const recipeText =
      inText && outText
        ? `${inText} → ${outText} (${cycleSeconds} s)`
        : outText
          ? `Erzeugt ${outText} (${cycleSeconds} s)`
          : '';

    productionDetails = {
      status,
      statusLabel,
      cycleSeconds,
      remainingSeconds,
      ratePerMin,
      utilizationPct,
      inputWaitSeconds: round1(eb.inputWaitTicks / TICK_RATE),
      avgInputWaitSeconds: round1(eb.avgInputWaitTicks / TICK_RATE),
      outputWaitSeconds: round1(eb.outputWaitTicks / TICK_RATE),
      avgPickupWaitSeconds: round1(eb.avgPickupWaitTicks / TICK_RATE),
      pickupSamples: eb.pickupSamples,
      cartEnRoute,
      ...(missingResId !== undefined ? { missingResId } : {}),
      slots,
      recipeText,
      ...(eb.depositMax !== undefined
        ? { depositRemaining: eb.depositRemaining ?? 0, depositMax: eb.depositMax }
        : {}),
    };
  }

  const rawRadius = getBuildingRadiusInfo(inst.buildingId, gameData);
  let siblingCount = 0;
  if (rawRadius) {
    for (const other of buildings.values()) {
      if (other.id !== inst.id && other.ownerId === inst.ownerId && other.buildingId === inst.buildingId) {
        siblingCount++;
      }
    }
  }
  const radiusInfo: BuildingInspectorInfo['radiusInfo'] = rawRadius
    ? {
        radius: rawRadius.radius,
        kind: rawRadius.kind,
        label: rawRadius.label,
        siblingCount,
      }
    : undefined;

  let serviceDetails: ServiceInspectorDetails | undefined;
  if (inst.buildingId === BUILDINGS.FORESTER && !eb?.underConstruction) {
    const fRad = rawRadius?.radius ?? 7;
    let matureTrees = 0;
    let saplings = 0;
    for (const other of buildings.values()) {
      if (other.buildingId !== BUILDINGS.TREE) continue;
      if (distanceBetweenBuildings(inst, other) <= fRad + 0.5) {
        if (other.regrowing) saplings++;
        else matureTrees++;
      }
    }
    serviceDetails = {
      coveredHouses: matureTrees,
      radius: fRad,
      note: eb?.paused
        ? `⏸ Pausiert · Bestand im Radius ${fRad}: ${matureTrees} Bäume, ${saplings} Setzlinge.`
        : `🌲 Bestand im Radius ${fRad}: ${matureTrees} Bäume, ${saplings} Setzlinge · Pflanzt automatisch nach.`,
    };
  } else if (rawRadius && rawRadius.kind === 'service' && !eb?.underConstruction) {
    let coveredHouses = 0;
    for (const other of buildings.values()) {
      if (
        other.ownerId === inst.ownerId &&
        other.buildingId === BUILDINGS.RESIDENTIAL &&
        !other.underConstruction &&
        distanceBetweenBuildings(inst, other) <= rawRadius.radius
      ) {
        coveredHouses++;
      }
    }
    serviceDetails = {
      coveredHouses,
      radius: rawRadius.radius,
      note:
        coveredHouses === 1
          ? `Versorgt 1 Wohnhaus im Radius ${rawRadius.radius}.`
          : `Versorgt ${coveredHouses} Wohnhäuser im Radius ${rawRadius.radius}.`,
    };
  } else if (rawRadius && rawRadius.kind === 'combat' && !eb?.underConstruction) {
    serviceDetails = {
      coveredHouses: 0,
      radius: rawRadius.radius,
      note: `Beschießt feindliche Schiffe im Radius ${rawRadius.radius} Felder.`,
    };
  } else if (inst.buildingId === BUILDINGS.WAREHOUSE && inst.ownerId !== viewerOwnerId && inst.ownerId > 0) {
    serviceDetails = {
      coveredHouses: 0,
      radius: rawRadius?.radius ?? 10,
      note: '⚔ Feindliches Kontor: Greife mit Schwertkämpfern an (≤20% TP), um Kontor & Insel intakt zu erobern. Fregatten zerstören es.',
    };
  }

  let upgradeInfo: BuildingUpgradeInfo | undefined;
  if (inst.ownerId === viewerOwnerId && !eb?.underConstruction) {
    const spec = getBuildingUpgradeSpec(inst.buildingId, inst.level);
    if (spec) {
      const unlockedTier = inspectorOptions?.unlockedTier ?? TIER.ARISTOCRATS;
      const enforceUnlocks = inspectorOptions?.enforceTierUnlocks ?? false;
      const tierMet = !enforceUnlocks || !spec.requiredTier || unlockedTier >= spec.requiredTier;
      upgradeInfo = {
        nextLevel: spec.nextLevel,
        label: spec.label,
        costs: { ...spec.costs },
        benefitText: spec.benefitText,
        canAfford: tierMet && (settlementStock ? hasResourcesForCosts(settlementStock, spec.costs) : false),
        ...(spec.requiredTier !== undefined ? { requiredTier: spec.requiredTier } : {}),
      };
    }
  }

  const islandFertilities =
    hubInfo && inspectorOptions?.islandFertilities
      ? inspectorOptions.islandFertilities.map((k) => FERTILITY_LABELS_DE[k] ?? k)
      : undefined;

  const canPause =
    inst.ownerId === viewerOwnerId &&
    !eb?.underConstruction &&
    canPauseBuilding(inst.buildingId);

  return {
    id: inst.id,
    buildingId: inst.buildingId,
    name: getGermanBuildingName(inst.buildingId, gameData, inst.level),
    level: inst.level,
    x: inst.x,
    y: inst.y,
    inhabitants: eb?.inhabitants ?? 0,
    happiness: eb?.happiness ?? 0,
    producing: eb?.producing ?? false,
    progressRatio,
    storage: eb ? eb.storage.toSnapshot() : {},
    ownerId: inst.ownerId,
    ownerName: ownerMeta.ownerName,
    ownerKind: ownerMeta.ownerKind,
    isForeign: false,
    onFire: eb?.onFire ?? false,
    plagued: eb ? eb.diseaseTicksRemaining > 0 : false,
    hp: inst.hp ?? 0,
    maxHp: inst.maxHp ?? 0,
    ...(upkeepPerMin > 0 ? { upkeepPerMin } : {}),
    ...(upkeepInactivePerMin > 0 ? { upkeepInactivePerMin } : {}),
    ...(eb?.repairing ? { repairing: true, repairProgress } : {}),
    ...(eb?.paused ? { paused: true } : {}),
    ...(canPause ? { canPause: true } : {}),
    ...(eb?.underConstruction
      ? { underConstruction: true, constructionProgress, constructionSecondsLeft }
      : {}),
    ...(radiusInfo ? { radiusInfo } : {}),
    ...(residentialDetails ? { residentialDetails } : {}),
    ...(hubInfo ? { hubInfo } : {}),
    ...(productionDetails ? { productionDetails } : {}),
    ...(serviceDetails ? { serviceDetails } : {}),
    ...(upgradeInfo ? { upgradeInfo } : {}),
    ...(islandFertilities && islandFertilities.length > 0 ? { islandFertilities } : {}),
  };
}
