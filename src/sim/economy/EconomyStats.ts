import { BUILDINGS, FACTIONS, RES, TIER } from '../../shared/constants';
import { getGermanBuildingName } from '../../shared/deNames';
import type {
  BottleneckWarning,
  BuildingInspectorInfo,
  BuildingInstanceData,
  EconomyStats,
  GameData,
  PopulationOverview,
  ProductionLineDef,
  ResourceFlowEntry,
} from '../../shared/types';
import type { WorldGrid } from '../world/Grid';
import type { EconomyBuilding } from './Production';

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
  BUILDINGS.LOOKOUT,
  BUILDINGS.SIGNAL_FIRE,
  BUILDINGS.BOAT_BUILDER,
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

export function computeEconomyStats(
  buildings: ReadonlyMap<number, BuildingInstanceData>,
  econBuildings: ReadonlyMap<number, EconomyBuilding>,
  gameData: GameData,
  grid: WorldGrid,
  ownerId: number = FACTIONS.PLAYER,
  settlementStock: Record<number, number> = {},
  unlockedTier = 0,
): EconomyStats {
  let incomePerMin = 0;
  let upkeepPerMin = 0;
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

    if (inst.buildingId === BUILDINGS.RESIDENTIAL && eb) {
      houseCount++;
      totalInhabitants += eb.inhabitants;
      const tierDef = gameData.tiers[inst.level];
      maxInhabitants += tierDef?.inhabitantsMax ?? eb.inhabitants;
      happinessSum += eb.happiness;
      if (eb.foodTicksLeft > 0 || eb.storage.get(RES.FOOD) > 0) housesWithFood++;
      if (eb.communitySatisfied) housesWithCommunity++;

      if (tierDef && !eb.onFire) {
        incomePerMin += tierDef.taxIncome * eb.inhabitants * 2;
      }

      if (!eb.onFire) {
        resDemandByRes.set(RES.FOOD, (resDemandByRes.get(RES.FOOD) ?? 0) + 1.0);
        if (inst.level >= TIER.PIONEERS) {
          resDemandByRes.set(RES.TEXTILE, (resDemandByRes.get(RES.TEXTILE) ?? 0) + 0.5);
        }
        if (inst.level >= TIER.SETTLERS) {
          resDemandByRes.set(RES.SALT, (resDemandByRes.get(RES.SALT) ?? 0) + 0.5);
          resDemandByRes.set(RES.TOBACCO_PRODUCTS, (resDemandByRes.get(RES.TOBACCO_PRODUCTS) ?? 0) + 0.5);
        }
        if (inst.level >= TIER.CITIZENS) {
          resDemandByRes.set(RES.CONDIMENTS, (resDemandByRes.get(RES.CONDIMENTS) ?? 0) + 0.5);
        }
        if (inst.level >= TIER.MERCHANTS) {
          resDemandByRes.set(RES.CONFECTIONERY, (resDemandByRes.get(RES.CONFECTIONERY) ?? 0) + 0.5);
        }
      }
    } else if (def.cost > 0 || def.costInactive > 0) {
      const active =
        eb?.producing ||
        inst.buildingId === BUILDINGS.WAREHOUSE ||
        inst.buildingId === BUILDINGS.FIRE_STATION ||
        inst.buildingId === BUILDINGS.DOCTOR ||
        inst.buildingId === BUILDINGS.BARRACKS ||
        inst.buildingId === BUILDINGS.WOODEN_TOWER ||
        inst.buildingId === BUILDINGS.BOAT_BUILDER;
      upkeepPerMin += (active ? def.cost : def.costInactive) * 2;
    }

    if (eb && eb.producing) activeProducers++;

    if (eb && !eb.onFire && def.productionLines.length > 0 && !SKIP_BOTTLENECK_IDS.has(inst.buildingId)) {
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

  return {
    incomePerMin,
    upkeepPerMin,
    netBalancePerMin: incomePerMin - upkeepPerMin,
    buildingCount,
    activeProducers,
    bottlenecks,
    resourceFlows,
    population,
    buildingCounts,
  };
}

export function buildInspectorInfo(
  id: number | null,
  buildings: ReadonlyMap<number, BuildingInstanceData>,
  econBuildings: ReadonlyMap<number, EconomyBuilding>,
  gameData: GameData,
): BuildingInspectorInfo | null {
  if (id === null || id <= 0) return null;
  const inst = buildings.get(id);
  if (!inst) return null;
  const eb = econBuildings.get(id);
  const progressRatio = eb && eb.totalTicks > 0 ? Math.min(1, eb.progressTicks / eb.totalTicks) : 0;
  const repairProgress =
    eb && eb.repairing && eb.repairTotalTicks > 0
      ? Math.max(0, Math.min(1, 1 - eb.repairTicksLeft / eb.repairTotalTicks))
      : 0;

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
    onFire: eb?.onFire ?? false,
    plagued: eb ? eb.diseaseTicksRemaining > 0 : false,
    hp: inst.hp ?? 0,
    maxHp: inst.maxHp ?? 0,
    ...(eb?.repairing ? { repairing: true, repairProgress } : {}),
  };
}
