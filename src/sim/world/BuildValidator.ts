import { BUILDINGS } from '../../shared/constants';
import { getRequiredFertilityForBuilding, type FertilityKey } from '../../shared/progression';
import type { BuildRejectionReason, BuildingDef, BuildingInstanceData, GameData } from '../../shared/types';
import type { WorldGrid } from './Grid';

export interface PlacementValidationResult {
  valid: boolean;
  reason?: BuildRejectionReason;
  rotation: number;
  sizeX: number;
  sizeY: number;
  islandId: number;
  tearIds: number[];
  alreadyRoad?: boolean;
}

export function getRotatedFootprintSize(
  def: BuildingDef,
  rotation: number,
): { sizeX: number; sizeY: number } {
  if (rotation === 135 || rotation === 315) {
    return { sizeX: def.sizeY, sizeY: def.sizeX };
  }
  return { sizeX: def.sizeX, sizeY: def.sizeY };
}

function chooseCoastRotation(
  grid: WorldGrid,
  gx: number,
  gy: number,
  sizeX: number,
  sizeY: number,
  requestedRotation?: number,
): number {
  let northCoast = 0;
  let westCoast = 0;
  let southCoast = 0;
  let eastCoast = 0;
  for (let x = 0; x < sizeX; x++) {
    if (grid.isCoastline(gx + x, gy)) northCoast++;
    if (grid.isCoastline(gx + x, gy + sizeY - 1)) southCoast++;
  }
  for (let y = 0; y < sizeY; y++) {
    if (grid.isCoastline(gx, gy + y)) westCoast++;
    if (grid.isCoastline(gx + sizeX - 1, gy + y)) eastCoast++;
  }

  // For non-square coastal structures, preserve the footprint axis parity (45/225 vs 135/315)
  if (sizeX !== sizeY && requestedRotation !== undefined) {
    if (requestedRotation === 135 || requestedRotation === 315) {
      return eastCoast > westCoast ? 315 : 135;
    }
    return southCoast > northCoast ? 225 : 45;
  }

  let bestRot = 45;
  let bestScore = northCoast;
  if (westCoast > bestScore) {
    bestScore = westCoast;
    bestRot = 135;
  }
  if (southCoast > bestScore) {
    bestScore = southCoast;
    bestRot = 225;
  }
  if (eastCoast > bestScore) {
    bestRot = 315;
  }
  return bestRot;
}

export function hasResourcesForCosts(
  resources: Record<number, number>,
  costs: Record<number, number>,
  multiplier = 1,
): boolean {
  for (const [resKey, amount] of Object.entries(costs)) {
    const resId = Number.parseInt(resKey, 10);
    if (!Number.isFinite(resId) || amount <= 0) continue;
    if ((resources[resId] ?? 0) < amount * multiplier) {
      return false;
    }
  }
  return true;
}

export function validateBuildingPlacement(
  grid: WorldGrid,
  gameData: GameData,
  buildings: ReadonlyMap<number, BuildingInstanceData>,
  resources: Record<number, number>,
  settledIslands: ReadonlySet<number>,
  playerId: number,
  buildingId: number,
  gx: number,
  gy: number,
  requestedRotation: number,
  skipResourceCheck = false,
  hasShipNearTile?: (x: number, y: number, sizeX: number, sizeY: number) => boolean,
  islandFertilities?: ReadonlyMap<number, ReadonlySet<FertilityKey>>,
): PlacementValidationResult {
  const def = gameData.buildings[buildingId];
  if (!def) {
    return {
      valid: false,
      reason: 'UNKNOWN_BUILDING',
      rotation: requestedRotation,
      sizeX: 1,
      sizeY: 1,
      islandId: -1,
      tearIds: [],
    };
  }

  const { sizeX, sizeY } = getRotatedFootprintSize(def, requestedRotation);
  const isWarehouse = buildingId === BUILDINGS.WAREHOUSE;
  const isCoastBuilding =
    isWarehouse ||
    buildingId === BUILDINGS.FISHER ||
    buildingId === BUILDINGS.BOAT_BUILDER ||
    buildingId === BUILDINGS.SALT_PONDS ||
    buildingId === BUILDINGS.COASTAL_BATTERY;
  const requiredDepositId =
    buildingId === BUILDINGS.CLAY_PIT
      ? BUILDINGS.CLAY_DEPOSIT
      : buildingId === BUILDINGS.STONE_PIT
        ? BUILDINGS.STONE_DEPOSIT
        : buildingId === BUILDINGS.MINE
          ? BUILDINGS.MOUNTAIN
          : 0;
  let matchedDepositId = 0;
  let islandId = -1;
  let hasCoast = false;
  let hasLand = false;
  const tearSet = new Set<number>();
  const isRoadBuild = buildingId === BUILDINGS.TRAIL || buildingId === BUILDINGS.GRAVEL_PATH;
  let allSameRoad = isRoadBuild;

  for (let dy = 0; dy < sizeY; dy++) {
    for (let dx = 0; dx < sizeX; dx++) {
      const tx = gx + dx;
      const ty = gy + dy;
      const tileIsland = grid.getIslandId(tx, ty);
      if (tileIsland < 0) {
        return {
          valid: false,
          reason: 'NO_ISLAND',
          rotation: requestedRotation,
          sizeX,
          sizeY,
          islandId: -1,
          tearIds: [],
        };
      }
      if (islandId === -1) {
        islandId = tileIsland;
      } else if (islandId !== tileIsland) {
        return {
          valid: false,
          reason: 'UNFIT_TILE',
          rotation: requestedRotation,
          sizeX,
          sizeY,
          islandId,
          tearIds: [],
        };
      }

      const isCoast = grid.isCoastline(tx, ty);
      const isLand = grid.isConstructible(tx, ty);

      if (isCoastBuilding) {
        if (!isCoast && !isLand) {
          return {
            valid: false,
            reason: 'UNFIT_TILE',
            rotation: requestedRotation,
            sizeX,
            sizeY,
            islandId,
            tearIds: [],
          };
        }
        if (isCoast) hasCoast = true;
        if (isLand) hasLand = true;
      } else if (!isLand) {
        return {
          valid: false,
          reason: 'UNFIT_TILE',
          rotation: requestedRotation,
          sizeX,
          sizeY,
          islandId,
          tearIds: [],
        };
      }

      if (!isWarehouse && grid.getSettlementOwner(tx, ty) !== playerId) {
        return {
          valid: false,
          reason: 'NO_SETTLEMENT',
          rotation: requestedRotation,
          sizeX,
          sizeY,
          islandId,
          tearIds: [],
        };
      }

      const existingId = grid.getBuildingIdAt(tx, ty);
      if (existingId > 0) {
        const existing = buildings.get(existingId);
        if (requiredDepositId > 0 && existing && existing.buildingId === requiredDepositId) {
          matchedDepositId = existingId;
          tearSet.add(existingId);
          allSameRoad = false;
        } else if (
          existing &&
          (existing.buildingId === BUILDINGS.TREE ||
            existing.buildingId === BUILDINGS.AMBIENT ||
            existing.buildingId === BUILDINGS.SETTLER_RUIN)
        ) {
          tearSet.add(existingId);
          allSameRoad = false;
        } else if (
          isRoadBuild &&
          existing &&
          existing.ownerId === playerId &&
          (existing.buildingId === buildingId ||
            (buildingId === BUILDINGS.TRAIL && existing.buildingId === BUILDINGS.GRAVEL_PATH))
        ) {
          // Existing same-or-higher road tile can be traversed during road-line placement
        } else if (
          buildingId === BUILDINGS.GRAVEL_PATH &&
          existing &&
          existing.ownerId === playerId &&
          existing.buildingId === BUILDINGS.TRAIL
        ) {
          // Upgrade Trail -> Gravel Path in place
          tearSet.add(existingId);
          allSameRoad = false;
        } else {
          return {
            valid: false,
            reason: 'BLOCKED',
            rotation: requestedRotation,
            sizeX,
            sizeY,
            islandId,
            tearIds: [],
          };
        }
      } else if (requiredDepositId > 0) {
        return {
          valid: false,
          reason: 'NO_DEPOSIT',
          rotation: requestedRotation,
          sizeX,
          sizeY,
          islandId,
          tearIds: [],
        };
      } else {
        allSameRoad = false;
      }
    }
  }

  if (requiredDepositId > 0 && matchedDepositId <= 0) {
    return {
      valid: false,
      reason: 'NO_DEPOSIT',
      rotation: requestedRotation,
      sizeX,
      sizeY,
      islandId,
      tearIds: [],
    };
  }

  // Island fertility check for crop fields
  const reqFertility = getRequiredFertilityForBuilding(buildingId);
  if (reqFertility && islandFertilities && islandId >= 0) {
    const fertSet = islandFertilities.get(islandId);
    if (fertSet && !fertSet.has(reqFertility)) {
      return {
        valid: false,
        reason: 'INFERTILE_ISLAND',
        rotation: requestedRotation,
        sizeX,
        sizeY,
        islandId,
        tearIds: [],
      };
    }
  }

  if (isCoastBuilding) {
    if (!hasCoast || !hasLand) {
      return {
        valid: false,
        reason: 'NO_COAST',
        rotation: requestedRotation,
        sizeX,
        sizeY,
        islandId,
        tearIds: [],
      };
    }
    if (isWarehouse && settledIslands.has(islandId)) {
      return {
        valid: false,
        reason: 'ISLAND_ALREADY_SETTLED',
        rotation: requestedRotation,
        sizeX,
        sizeY,
        islandId,
        tearIds: [],
      };
    }
    if (
      isWarehouse &&
      settledIslands.size > 0 &&
      hasShipNearTile &&
      !hasShipNearTile(gx, gy, sizeX, sizeY)
    ) {
      return {
        valid: false,
        reason: 'ONLY_NEAR_SHIP',
        rotation: requestedRotation,
        sizeX,
        sizeY,
        islandId,
        tearIds: [],
      };
    }
  }

  if (!skipResourceCheck && !allSameRoad && !hasResourcesForCosts(resources, def.buildingCosts)) {
    return {
      valid: false,
      reason: 'INSUFFICIENT_RESOURCES',
      rotation: requestedRotation,
      sizeX,
      sizeY,
      islandId,
      tearIds: [],
    };
  }

  const isRoad = buildingId === BUILDINGS.TRAIL || buildingId === BUILDINGS.GRAVEL_PATH;
  const finalRotation = isCoastBuilding
    ? chooseCoastRotation(grid, gx, gy, sizeX, sizeY, requestedRotation)
    : isRoad
      ? 315
      : requestedRotation;

  return {
    valid: true,
    rotation: finalRotation,
    sizeX,
    sizeY,
    islandId,
    tearIds: [...tearSet],
    alreadyRoad: allSameRoad,
  };
}
