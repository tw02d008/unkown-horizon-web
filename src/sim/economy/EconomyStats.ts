import { BUILDINGS, FACTIONS, RES } from '../../shared/constants';
import { getGermanBuildingName } from '../../shared/deNames';
import type {
  BottleneckWarning,
  BuildingInspectorInfo,
  BuildingInstanceData,
  EconomyStats,
  GameData,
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

export function computeEconomyStats(
  buildings: ReadonlyMap<number, BuildingInstanceData>,
  econBuildings: ReadonlyMap<number, EconomyBuilding>,
  gameData: GameData,
  grid: WorldGrid,
  ownerId: number = FACTIONS.PLAYER,
): EconomyStats {
  let incomePerMin = 0;
  let upkeepPerMin = 0;
  let buildingCount = 0;
  let activeProducers = 0;
  const bottlenecks: BottleneckWarning[] = [];

  for (const inst of buildings.values()) {
    if (inst.ownerId !== ownerId) continue;
    buildingCount++;
    const def = gameData.buildings[inst.buildingId];
    const eb = econBuildings.get(inst.id);
    if (!def) continue;

    if (inst.buildingId === BUILDINGS.RESIDENTIAL && eb) {
      const tierDef = gameData.tiers[inst.level];
      if (tierDef && !eb.onFire) {
        incomePerMin += tierDef.taxIncome * eb.inhabitants * 2;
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

  return {
    incomePerMin,
    upkeepPerMin,
    netBalancePerMin: incomePerMin - upkeepPerMin,
    buildingCount,
    activeProducers,
    bottlenecks,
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
  };
}
