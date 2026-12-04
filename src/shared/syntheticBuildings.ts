import { BUILDINGS, DEFAULT_ACTION_SET_WEIGHT, RES, TIER, UNITS } from './constants';
import type { ActionSetMap, BuildingDef, GameData, UnitDef } from './types';

/**
 * Builds the `BUILDINGS.GRAVEL_PATH` (`id = 43`, Pflasterstraße) definition.
 *
 * Unknown Horizons stores gravel/stone road graphics (`as_gravel_path`, `as_stone_path`)
 * as higher-tier actionsets on `trail.yaml` (`BUILDINGS.TRAIL`) rather than in a separate
 * YAML file, so `game-data.json` needs this explicit building entry for build validation,
 * road-line dragging over existing trails, and preview rendering.
 */
export function createGravelPathBuildingDef(
  trailDef?: BuildingDef,
  actionSetIndex?: ActionSetMap,
): BuildingDef {
  const pioneerTrailSet = trailDef?.actionsets[TIER.PIONEERS]?.[0]?.setId;
  const preferredSet =
    actionSetIndex && actionSetIndex['as_gravel_path']
      ? 'as_gravel_path'
      : pioneerTrailSet ||
        (actionSetIndex && actionSetIndex['as_stone_path'] ? 'as_stone_path' : 'as_gravel_path');

  const choice = [{ setId: preferredSet, weight: DEFAULT_ACTION_SET_WEIGHT }];

  return {
    id: BUILDINGS.GRAVEL_PATH,
    key: 'gravel_path',
    name: 'Gravel Path',
    baseclass: trailDef?.baseclass || 'path.Road',
    radius: 0,
    cost: 0,
    costInactive: 0,
    sizeX: 1,
    sizeY: 1,
    inhabitants: 0,
    tooltipText: 'Paved road for faster goods transport.',
    tier: TIER.SETTLERS,
    buildingCosts: { [RES.GOLD]: 15, [RES.BRICKS]: 1 },
    showStatusIcons: false,
    translucent: false,
    health: 20,
    storage: null,
    productionLines: [],
    collectors: {},
    fieldBuilder: null,
    depositResources: {},
    actionsets: {
      [TIER.SAILORS]: choice,
      [TIER.PIONEERS]: choice,
      [TIER.SETTLERS]: choice,
    },
  };
}

/**
 * Builds the `BUILDINGS.FORESTER` (`id = 78`, Förster) definition.
 * Uses Unknown Horizons' pioneer wooden lodge (`as_lumberjack_barrack0`) as a distinct
 * forest lodge sprite and dispatches a `UNITS.FORESTER_COLLECTOR` to plant new tree saplings.
 */
export function createForesterBuildingDef(
  lumberjackDef?: BuildingDef,
  actionSetIndex?: ActionSetMap,
): BuildingDef {
  const preferredSet =
    actionSetIndex && actionSetIndex['as_lumberjack_barrack0']
      ? 'as_lumberjack_barrack0'
      : lumberjackDef?.actionsets[TIER.PIONEERS]?.[0]?.setId ||
        lumberjackDef?.actionsets[TIER.SAILORS]?.[0]?.setId ||
        'as_lumberjack_barrack0';

  const choice = [{ setId: preferredSet, weight: DEFAULT_ACTION_SET_WEIGHT }];

  return {
    id: BUILDINGS.FORESTER,
    key: 'forester',
    name: 'Forester',
    baseclass: 'production.ProductionBuilding',
    radius: 7,
    cost: 3,
    costInactive: 0,
    sizeX: 2,
    sizeY: 2,
    inhabitants: 1,
    tooltipText: 'Plants new trees nearby to sustain lumberjacks.',
    tier: TIER.SAILORS,
    buildingCosts: { [RES.GOLD]: 150, [RES.BOARDS]: 2, [RES.TOOLS]: 1 },
    showStatusIcons: true,
    translucent: false,
    health: 500,
    storage: null,
    productionLines: [],
    collectors: { [UNITS.FORESTER_COLLECTOR]: 1 },
    fieldBuilder: BUILDINGS.TREE,
    depositResources: {},
    actionsets: {
      [TIER.SAILORS]: choice,
      [TIER.PIONEERS]: choice,
    },
  };
}

/**
 * Builds the `UNITS.FORESTER_COLLECTOR` (`id = 1000018`) unit definition using the core
 * `as_farmer0` sprite set so foresters visibly walk out and plant saplings on open grass.
 */
export function createForesterUnitDef(
  farmerDef?: UnitDef,
  actionSetIndex?: ActionSetMap,
): UnitDef {
  const preferredSet =
    actionSetIndex && actionSetIndex['as_farmer0']
      ? 'as_farmer0'
      : farmerDef?.actionsets[TIER.SAILORS]?.[0]?.setId || 'as_farmer0';

  return {
    id: UNITS.FORESTER_COLLECTOR,
    key: 'forester_collector',
    name: 'Forester',
    baseclass: farmerDef?.baseclass || 'collectors.BuildingCollector',
    radius: 7,
    velocity: farmerDef?.velocity ?? 12,
    health: 50,
    storage: null,
    actionsets: {
      [TIER.SAILORS]: [{ setId: preferredSet, weight: DEFAULT_ACTION_SET_WEIGHT }],
    },
  };
}

/**
 * Ensures synthetic building & unit definitions (`GRAVEL_PATH`, `FORESTER`, `FORESTER_COLLECTOR`)
 * exist on a loaded `GameData` object, even when reading an older cached `game-data.json`.
 */
export function ensureSyntheticBuildingDefs(gameData: GameData): GameData {
  const needsGravel = !gameData.buildings[BUILDINGS.GRAVEL_PATH];
  const needsForester = !gameData.buildings[BUILDINGS.FORESTER];
  const needsForesterUnit = !gameData.units[UNITS.FORESTER_COLLECTOR];
  if (!needsGravel && !needsForester && !needsForesterUnit) {
    return gameData;
  }

  const nextBuildings: Record<number, BuildingDef> = needsGravel || needsForester
    ? { ...gameData.buildings }
    : gameData.buildings;
  if (needsGravel) {
    nextBuildings[BUILDINGS.GRAVEL_PATH] = createGravelPathBuildingDef(
      gameData.buildings[BUILDINGS.TRAIL],
      gameData.actionSetIndex,
    );
  }
  if (needsForester) {
    nextBuildings[BUILDINGS.FORESTER] = createForesterBuildingDef(
      gameData.buildings[BUILDINGS.LUMBERJACK],
      gameData.actionSetIndex,
    );
  }

  const nextUnits: Record<number, UnitDef> = needsForesterUnit
    ? { ...gameData.units }
    : gameData.units;
  if (needsForesterUnit) {
    nextUnits[UNITS.FORESTER_COLLECTOR] = createForesterUnitDef(
      gameData.units[UNITS.FIELD_COLLECTOR],
      gameData.actionSetIndex,
    );
  }

  return {
    ...gameData,
    buildings: nextBuildings,
    units: nextUnits,
  };
}
