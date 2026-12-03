import { BUILDINGS, DEFAULT_ACTION_SET_WEIGHT, RES, TIER } from './constants';
import type { ActionSetMap, BuildingDef, GameData } from './types';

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
    tooltipText: 'Befestigte Straße für schnellen Warentransport.',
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
 * Ensures synthetic building definitions (currently `BUILDINGS.GRAVEL_PATH`) exist on a
 * loaded `GameData` object, even when reading an older cached `game-data.json`.
 */
export function ensureSyntheticBuildingDefs(gameData: GameData): GameData {
  if (gameData.buildings[BUILDINGS.GRAVEL_PATH]) {
    return gameData;
  }
  const gravelDef = createGravelPathBuildingDef(
    gameData.buildings[BUILDINGS.TRAIL],
    gameData.actionSetIndex,
  );
  return {
    ...gameData,
    buildings: {
      ...gameData.buildings,
      [BUILDINGS.GRAVEL_PATH]: gravelDef,
    },
  };
}
