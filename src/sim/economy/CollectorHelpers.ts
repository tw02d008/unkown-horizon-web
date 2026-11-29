import { BUILDINGS, RES, TIER } from '../../shared/constants';
import type { BuildingInstanceData } from '../../shared/types';
import type { EconomyBuilding } from './Production';
import type { SettlementInventory } from './Storage';
import type { RoadPathfinder } from '../pathfinding/AStar';
import type { WorldGrid } from '../world/Grid';

const FIELD_BUILDING_IDS = new Set<number>([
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

const SKIP_WAREHOUSE_PICKUP_IDS = new Set<number>([
  BUILDINGS.WAREHOUSE,
  BUILDINGS.STORAGE,
  BUILDINGS.MAIN_SQUARE,
  BUILDINGS.RESIDENTIAL,
  BUILDINGS.TREE,
  BUILDINGS.MOUNTAIN,
  BUILDINGS.CLAY_DEPOSIT,
  BUILDINGS.STONE_DEPOSIT,
  BUILDINGS.FISH_DEPOSIT,
  BUILDINGS.PAVILION,
  BUILDINGS.VILLAGE_SCHOOL,
  BUILDINGS.PUBLIC_BATH,
  BUILDINGS.FIRE_STATION,
  BUILDINGS.DOCTOR,
  BUILDINGS.TAVERN,
  BUILDINGS.SETTLER_RUIN,
  BUILDINGS.LOOKOUT,
  BUILDINGS.SIGNAL_FIRE,
  BUILDINGS.WOODEN_TOWER,
  BUILDINGS.BARRACKS,
  BUILDINGS.AMBIENT,
  BUILDINGS.TRAIL,
  BUILDINGS.GRAVEL_PATH,
  BUILDINGS.BOAT_BUILDER,
  ...FIELD_BUILDING_IDS,
]);

export function isFieldBuilding(buildingId: number): boolean {
  return FIELD_BUILDING_IDS.has(buildingId);
}

export function distanceBetweenBuildings(a: BuildingInstanceData, b: BuildingInstanceData): number {
  const ax = a.x + a.sizeX * 0.5 - 0.5;
  const ay = a.y + a.sizeY * 0.5 - 0.5;
  const bx = b.x + b.sizeX * 0.5 - 0.5;
  const by = b.y + b.sizeY * 0.5 - 0.5;
  return Math.hypot(ax - bx, ay - by);
}

export function buildStraightGridPath(
  sx: number,
  sy: number,
  ex: number,
  ey: number,
): Array<[number, number]> {
  const path: Array<[number, number]> = [[sx, sy]];
  let cx = sx;
  let cy = sy;
  while (cx !== ex || cy !== ey) {
    if (cx < ex) cx++;
    else if (cx > ex) cx--;
    if (cy < ey) cy++;
    else if (cy > ey) cy--;
    path.push([cx, cy]);
  }
  return path;
}

export function collectAdjacentRoadTiles(
  grid: WorldGrid,
  b: BuildingInstanceData,
): Array<[number, number]> {
  const roads: Array<[number, number]> = [];
  for (let x = b.x; x < b.x + b.sizeX; x++) {
    if (grid.isRoad(x, b.y - 1)) roads.push([x, b.y - 1]);
    if (grid.isRoad(x, b.y + b.sizeY)) roads.push([x, b.y + b.sizeY]);
  }
  for (let y = b.y; y < b.y + b.sizeY; y++) {
    if (grid.isRoad(b.x - 1, y)) roads.push([b.x - 1, y]);
    if (grid.isRoad(b.x + b.sizeX, y)) roads.push([b.x + b.sizeX, y]);
  }
  return roads;
}

export function findShortestBetweenRoadLists(
  grid: WorldGrid,
  pathfinder: RoadPathfinder,
  starts: readonly [number, number][],
  ends: readonly [number, number][],
): Array<[number, number]> | null {
  let shortest: Array<[number, number]> | null = null;
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i];
    if (!s) continue;
    for (let j = 0; j < ends.length; j++) {
      const e = ends[j];
      if (!e) continue;
      const p = pathfinder.findRoadPath(grid, s[0], s[1], e[0], e[1]);
      if (p && (!shortest || p.length < shortest.length)) {
        shortest = p;
      }
    }
  }
  return shortest;
}

/** Finds the best available finished output resource stored inside a production building. */
export function findAvailableOutputResource(
  eb: EconomyBuilding,
): { resId: number; amount: number } | null {
  if (SKIP_WAREHOUSE_PICKUP_IDS.has(eb.instance.buildingId)) return null;
  let bestRes = 0;
  let bestAmt = 0;
  const lines = eb.def.productionLines;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    for (let j = 0; j < line.produces.length; j++) {
      const pair = line.produces[j];
      if (!pair) continue;
      const resId = pair[0];
      if (resId === RES.GET_TOGETHER || resId === RES.FAITH || resId === RES.EDUCATION || resId === RES.HYGIENE) {
        continue;
      }
      const amt = eb.storage.get(resId);
      if (amt > bestAmt) {
        bestAmt = amt;
        bestRes = resId;
      }
    }
  }
  return bestAmt > 0 ? { resId: bestRes, amount: bestAmt } : null;
}

/** Finds an input resource a company building needs and that is available in `settlement`. */
export function findNeededCompanyInput(
  eb: EconomyBuilding,
  settlement: SettlementInventory,
): number {
  const lines = eb.def.productionLines;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    for (let j = 0; j < line.consumes.length; j++) {
      const pair = line.consumes[j];
      if (!pair) continue;
      const resId = pair[0];
      if (resId === RES.GOLD || resId === RES.FIRE || resId === RES.BLACKDEATH) continue;
      const minNeed = Math.abs(pair[1]);
      if (
        eb.storage.get(resId) < Math.max(2, minNeed) &&
        eb.storage.getFree(resId) >= 1 &&
        settlement.get(resId) >= 1
      ) {
        return resId;
      }
    }
  }
  return 0;
}

/** Finds the highest-priority good a residential house lacks for its tier. */
export function findNeededResidentialGood(
  house: EconomyBuilding,
  settlement: SettlementInventory,
): number {
  if (house.storage.get(RES.FOOD) < 1 && house.foodTicksLeft <= 160 && settlement.get(RES.FOOD) >= 1) {
    return RES.FOOD;
  }
  const lvl = house.instance.level;
  const checkNeed = (resId: number): boolean =>
    house.storage.get(resId) < 1 &&
    (house.needTicksLeft[resId] ?? 0) <= 160 &&
    settlement.get(resId) >= 1;

  if (lvl >= TIER.PIONEERS && checkNeed(RES.TEXTILE)) return RES.TEXTILE;
  if (lvl >= TIER.SETTLERS) {
    if (checkNeed(RES.SALT)) return RES.SALT;
    if (checkNeed(RES.TOBACCO_PRODUCTS)) return RES.TOBACCO_PRODUCTS;
  }
  if (lvl >= TIER.CITIZENS && checkNeed(RES.CONDIMENTS)) return RES.CONDIMENTS;
  if (lvl >= TIER.MERCHANTS && checkNeed(RES.CONFECTIONERY)) return RES.CONFECTIONERY;
  return 0;
}
