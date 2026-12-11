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
 * Builds the `BUILDINGS.MONUMENT` (`id = 88`, Grand Cathedral) 4-phase endgame monument.
 * Uses existing original Unknown Horizons sprites across its 4 phases (`as_clinker_church0`,
 * `as_estate1`, `as_bath`) so it visibly evolves with each upgrade phase.
 */
export function createMonumentBuildingDef(actionSetIndex?: ActionSetMap): BuildingDef {
  const phase0 = actionSetIndex && actionSetIndex['as_clinker_church0'] ? 'as_clinker_church0' : 'as_pavilion0';
  const phase2 = actionSetIndex && actionSetIndex['as_estate1'] ? 'as_estate1' : phase0;
  const phase3 = actionSetIndex && actionSetIndex['as_bath'] ? 'as_bath' : phase2;

  return {
    id: BUILDINGS.MONUMENT,
    key: 'monument',
    name: 'Grand Cathedral',
    baseclass: 'production.ProductionBuilding',
    radius: 18,
    cost: 12,
    costInactive: 0,
    sizeX: 4,
    sizeY: 4,
    inhabitants: 0,
    tooltipText: 'Multi-stage prestige monument granting island-wide happiness and Metropolis victory.',
    tier: TIER.CITIZENS,
    buildingCosts: { [RES.GOLD]: 1200, [RES.BOARDS]: 16, [RES.BRICKS]: 12, [RES.TOOLS]: 8 },
    showStatusIcons: false,
    translucent: false,
    health: 2500,
    storage: null,
    productionLines: [],
    collectors: {},
    fieldBuilder: null,
    depositResources: {},
    actionsets: {
      [TIER.SAILORS]: [{ setId: phase0, weight: DEFAULT_ACTION_SET_WEIGHT }],
      [TIER.PIONEERS]: [{ setId: phase0, weight: DEFAULT_ACTION_SET_WEIGHT }],
      [TIER.SETTLERS]: [{ setId: phase2, weight: DEFAULT_ACTION_SET_WEIGHT }],
      [TIER.CITIZENS]: [{ setId: phase3, weight: DEFAULT_ACTION_SET_WEIGHT }],
    },
  };
}

/**
 * Fallback builder for `BUILDINGS.BARRIER` (`id = 71`, Defensive Wall) if not already in game-data.json.
 */
export function createBarrierBuildingDef(actionSetIndex?: ActionSetMap): BuildingDef {
  const wallSet =
    actionSetIndex && actionSetIndex['as_claywall']
      ? 'as_claywall'
      : 'as_claywall';
  const choice = [{ setId: wallSet, weight: DEFAULT_ACTION_SET_WEIGHT }];
  return {
    id: BUILDINGS.BARRIER,
    key: 'barrier',
    name: 'Defensive Wall',
    baseclass: 'building.Building',
    radius: 0,
    cost: 0,
    costInactive: 0,
    sizeX: 1,
    sizeY: 1,
    inhabitants: 0,
    tooltipText: 'Sturdy defensive wall that blocks hostile ground troops.',
    tier: TIER.PIONEERS,
    buildingCosts: { [RES.GOLD]: 40, [RES.BRICKS]: 2 },
    showStatusIcons: false,
    translucent: false,
    health: 450,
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
 * Builds the `UNITS.MUSKETEER` (`id = 1000024`) ranged infantry unit definition.
 */
export function createMusketeerUnitDef(
  swordsmanDef?: UnitDef,
  actionSetIndex?: ActionSetMap,
): UnitDef {
  const preferredSet =
    actionSetIndex && actionSetIndex['as_groundunit0']
      ? 'as_groundunit0'
      : swordsmanDef?.actionsets[TIER.SAILORS]?.[0]?.setId || 'as_groundunit0';

  return {
    id: UNITS.MUSKETEER,
    key: 'musketeer',
    name: 'Musketeer',
    baseclass: swordsmanDef?.baseclass || 'units.fighting.GroundUnit',
    radius: 6,
    velocity: swordsmanDef?.velocity ?? 10,
    health: 75,
    storage: null,
    actionsets: {
      [TIER.SAILORS]: [{ setId: preferredSet, weight: DEFAULT_ACTION_SET_WEIGHT }],
    },
  };
}

/**
 * Builds the `UNITS.SHIP_OF_THE_LINE` (`id = 1000025`, Linienschiff) heavy endgame warship.
 */
export function createShipOfTheLineUnitDef(
  frigateDef?: UnitDef,
  actionSetIndex?: ActionSetMap,
): UnitDef {
  const preferredSet =
    actionSetIndex && actionSetIndex['as_frigate']
      ? 'as_frigate'
      : frigateDef?.actionsets[TIER.SAILORS]?.[0]?.setId || 'as_frigate';

  return {
    id: UNITS.SHIP_OF_THE_LINE,
    key: 'ship_of_the_line',
    name: 'Ship of the Line',
    baseclass: frigateDef?.baseclass || 'units.ship.FightingShip',
    radius: 9,
    velocity: frigateDef?.velocity ?? 12,
    health: 380,
    storage: null,
    actionsets: {
      [TIER.SAILORS]: [{ setId: preferredSet, weight: DEFAULT_ACTION_SET_WEIGHT }],
    },
  };
}

/**
 * Builds the `UNITS.SIEGE_CANNON` (`id = 1000026`, Belagerungskanone) heavy anti-wall/building artillery.
 */
export function createSiegeCannonUnitDef(
  swordsmanDef?: UnitDef,
  actionSetIndex?: ActionSetMap,
): UnitDef {
  const preferredSet =
    actionSetIndex && actionSetIndex['as_groundunit0']
      ? 'as_groundunit0'
      : swordsmanDef?.actionsets[TIER.SAILORS]?.[0]?.setId || 'as_groundunit0';

  return {
    id: UNITS.SIEGE_CANNON,
    key: 'siege_cannon',
    name: 'Siege Cannon',
    baseclass: swordsmanDef?.baseclass || 'units.fighting.GroundUnit',
    radius: 7,
    velocity: 7,
    health: 110,
    storage: null,
    actionsets: {
      [TIER.SAILORS]: [{ setId: preferredSet, weight: DEFAULT_ACTION_SET_WEIGHT }],
    },
  };
}

/**
 * Builds the `BUILDINGS.COASTAL_BATTERY` (`id = 89`, Küstenbatterie) heavy coastal defense bastion.
 * Placed directly on the shoreline (Settlers tier) with long naval range and high cannon damage.
 */
export function createCoastalBatteryBuildingDef(
  towerDef?: BuildingDef,
  actionSetIndex?: ActionSetMap,
): BuildingDef {
  const preferredSet =
    actionSetIndex && actionSetIndex['as_wooden_tower0']
      ? 'as_wooden_tower0'
      : towerDef?.actionsets[TIER.SAILORS]?.[0]?.setId ||
        (actionSetIndex && actionSetIndex['as_lookout0'] ? 'as_lookout0' : 'as_wooden_tower0');
  const choice = [{ setId: preferredSet, weight: DEFAULT_ACTION_SET_WEIGHT }];

  return {
    id: BUILDINGS.COASTAL_BATTERY,
    key: 'coastal_battery',
    name: 'Coastal Battery',
    baseclass: 'building.Building',
    radius: 12,
    cost: 8,
    costInactive: 2,
    sizeX: 2,
    sizeY: 2,
    inhabitants: 0,
    tooltipText: 'Heavy coastal artillery battery guarding harbors and sea lanes against enemy warships.',
    tier: TIER.SETTLERS,
    buildingCosts: {
      [RES.GOLD]: 850,
      [RES.BOARDS]: 10,
      [RES.BRICKS]: 8,
      [RES.TOOLS]: 3,
      [RES.CANNON]: 4,
    },
    showStatusIcons: false,
    translucent: false,
    health: 420,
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
 * Ensures synthetic building & unit definitions (`GRAVEL_PATH`, `FORESTER`, `MONUMENT`,
 * `BARRIER`, `COASTAL_BATTERY`, `FORESTER_COLLECTOR`, `MUSKETEER`, `SHIP_OF_THE_LINE`, `SIEGE_CANNON`)
 * exist on a loaded `GameData` object, even when reading an older cached `game-data.json`.
 */
export function ensureSyntheticBuildingDefs(gameData: GameData): GameData {
  const needsGravel = !gameData.buildings[BUILDINGS.GRAVEL_PATH];
  const needsForester = !gameData.buildings[BUILDINGS.FORESTER];
  const needsMonument = !gameData.buildings[BUILDINGS.MONUMENT];
  const needsBarrier = !gameData.buildings[BUILDINGS.BARRIER];
  const needsCoastalBattery = !gameData.buildings[BUILDINGS.COASTAL_BATTERY];
  const needsForesterUnit = !gameData.units[UNITS.FORESTER_COLLECTOR];
  const needsMusketeerUnit = !gameData.units[UNITS.MUSKETEER];
  const needsShipOfLine = !gameData.units[UNITS.SHIP_OF_THE_LINE];
  const needsSiegeCannon = !gameData.units[UNITS.SIEGE_CANNON];

  // Also ensure existing BARRIER definition uses affordable Pioneers wall costs & tier
  const existingBarrier = gameData.buildings[BUILDINGS.BARRIER];
  const patchBarrier =
    Boolean(existingBarrier) &&
    (existingBarrier!.tier > TIER.PIONEERS || (existingBarrier!.health ?? 0) < 450);

  if (
    !needsGravel &&
    !needsForester &&
    !needsMonument &&
    !needsBarrier &&
    !needsCoastalBattery &&
    !patchBarrier &&
    !needsForesterUnit &&
    !needsMusketeerUnit &&
    !needsShipOfLine &&
    !needsSiegeCannon
  ) {
    return gameData;
  }

  const nextBuildings: Record<number, BuildingDef> =
    needsGravel || needsForester || needsMonument || needsBarrier || needsCoastalBattery || patchBarrier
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
  if (needsMonument) {
    nextBuildings[BUILDINGS.MONUMENT] = createMonumentBuildingDef(gameData.actionSetIndex);
  }
  if (needsBarrier) {
    nextBuildings[BUILDINGS.BARRIER] = createBarrierBuildingDef(gameData.actionSetIndex);
  } else if (patchBarrier && existingBarrier) {
    nextBuildings[BUILDINGS.BARRIER] = {
      ...existingBarrier,
      tier: TIER.PIONEERS,
      health: 450,
      buildingCosts: { [RES.GOLD]: 40, [RES.BRICKS]: 2 },
    };
  }
  if (needsCoastalBattery) {
    nextBuildings[BUILDINGS.COASTAL_BATTERY] = createCoastalBatteryBuildingDef(
      gameData.buildings[BUILDINGS.WOODEN_TOWER],
      gameData.actionSetIndex,
    );
  }

  const nextUnits: Record<number, UnitDef> =
    needsForesterUnit || needsMusketeerUnit || needsShipOfLine || needsSiegeCannon
      ? { ...gameData.units }
      : gameData.units;
  if (needsForesterUnit) {
    nextUnits[UNITS.FORESTER_COLLECTOR] = createForesterUnitDef(
      gameData.units[UNITS.FIELD_COLLECTOR],
      gameData.actionSetIndex,
    );
  }
  if (needsMusketeerUnit) {
    nextUnits[UNITS.MUSKETEER] = createMusketeerUnitDef(
      gameData.units[UNITS.SWORDSMAN],
      gameData.actionSetIndex,
    );
  }
  if (needsShipOfLine) {
    nextUnits[UNITS.SHIP_OF_THE_LINE] = createShipOfTheLineUnitDef(
      gameData.units[UNITS.FRIGATE],
      gameData.actionSetIndex,
    );
  }
  if (needsSiegeCannon) {
    nextUnits[UNITS.SIEGE_CANNON] = createSiegeCannonUnitDef(
      gameData.units[UNITS.SWORDSMAN],
      gameData.actionSetIndex,
    );
  }

  return {
    ...gameData,
    buildings: nextBuildings,
    units: nextUnits,
  };
}
