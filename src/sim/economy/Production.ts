import { BUILDINGS, RES, TICK_RATE, TIER } from '../../shared/constants';
import type { BuildingDef, BuildingInstanceData, GameData, ProductionLineDef } from '../../shared/types';
import type { SeededPRNG } from '../core/SeededPRNG';
import { SettlementInventory, SlotStorage } from './Storage';

export interface EconomyBuilding {
  readonly instance: BuildingInstanceData;
  readonly def: BuildingDef;
  readonly storage: SlotStorage;
  progressTicks: number;
  totalTicks: number;
  producing: boolean;
  activeLineIndex: number;
  // Residential & disaster fields
  happiness: number;
  inhabitants: number;
  foodTicksLeft: number;
  readonly needTicksLeft: Record<number, number>;
  communitySatisfied: boolean;
  taxTicks: number;
  onFire: boolean;
  fireTicksRemaining: number;
  diseaseTicksRemaining: number;
  repairing: boolean;
  repairTicksLeft: number;
  repairTotalTicks: number;
  repairStartHp: number;
  paused: boolean;
  underConstruction: boolean;
  buildTicksLeft: number;
  buildTotalTicks: number;
  // Live logistics & efficiency telemetry (transient, ticks @ 16/s)
  inputWaitTicks: number;
  avgInputWaitTicks: number;
  inputWaitSamples: number;
  outputWaitTicks: number;
  avgPickupWaitTicks: number;
  pickupSamples: number;
  recentActiveTicks: number;
  recentTotalTicks: number;
  // Finite resource deposit & tree regrowth fields
  depositRemaining?: number;
  depositMax?: number;
  woodRemaining?: number;
  regrowTicksLeft?: number;
}

export function getDefaultDepositCapacity(buildingId: number): number {
  if (buildingId === BUILDINGS.CLAY_PIT) return 120;
  if (buildingId === BUILDINGS.MINE) return 160;
  if (buildingId === BUILDINGS.STONE_PIT) return 120;
  return 0;
}

export interface EconomyStepOptions {
  readonly taxRate?: number;
  readonly upgradesLocked?: boolean;
  readonly consumptionMultiplier?: number;
  readonly onDepositDepleted?: (eb: EconomyBuilding) => void;
  readonly getProductionSpeedMultiplier?: (eb: EconomyBuilding) => number;
}

export function getTaxHappinessModifier(taxRate: number): number {
  if (taxRate <= 0.6) return 2;
  if (taxRate <= 0.85) return 1;
  if (taxRate >= 1.4) return -2;
  if (taxRate >= 1.15) return -1;
  return 0;
}

/** Returns realistic construction time in seconds for player-placed buildings. */
export function getConstructionDurationSeconds(buildingId: number, def?: BuildingDef): number {
  if (buildingId === BUILDINGS.TRAIL || buildingId === BUILDINGS.GRAVEL_PATH) return 0;
  if (
    buildingId === BUILDINGS.PASTURE ||
    buildingId === BUILDINGS.POTATO_FIELD ||
    buildingId === BUILDINGS.SUGARCANE_FIELD ||
    buildingId === BUILDINGS.TOBACCO_FIELD ||
    buildingId === BUILDINGS.CATTLE_RUN ||
    buildingId === BUILDINGS.HERBARY ||
    buildingId === BUILDINGS.SPICE_FIELD ||
    buildingId === BUILDINGS.CORN_FIELD ||
    buildingId === BUILDINGS.HOP_FIELD ||
    buildingId === BUILDINGS.VINEYARD ||
    buildingId === BUILDINGS.COCOA_FIELD ||
    buildingId === BUILDINGS.ALVEARIES ||
    buildingId === BUILDINGS.LOOKOUT ||
    buildingId === BUILDINGS.SIGNAL_FIRE
  ) {
    return 3;
  }
  if (
    buildingId === BUILDINGS.RESIDENTIAL ||
    buildingId === BUILDINGS.LUMBERJACK ||
    buildingId === BUILDINGS.FORESTER ||
    buildingId === BUILDINGS.FISHER ||
    buildingId === BUILDINGS.HUNTER
  ) {
    return 5;
  }
  if (buildingId === BUILDINGS.MONUMENT) return 12;
  if (buildingId === BUILDINGS.BARRIER) return 3;
  if (
    buildingId === BUILDINGS.WAREHOUSE ||
    buildingId === BUILDINGS.BARRACKS ||
    buildingId === BUILDINGS.BOAT_BUILDER ||
    buildingId === BUILDINGS.WOODEN_TOWER ||
    buildingId === BUILDINGS.SMELTERY ||
    buildingId === BUILDINGS.CANNON_FOUNDRY ||
    buildingId === BUILDINGS.PUBLIC_BATH
  ) {
    return 10;
  }
  const area = (def?.sizeX ?? 2) * (def?.sizeY ?? 2);
  if (area >= 9 || (def?.tier ?? 0) >= TIER.SETTLERS) return 8;
  return 6;
}

export interface ServiceCoverage {
  community: boolean;
  faith: boolean;
  education: boolean;
  getTogether: boolean;
  hygiene: boolean;
  doctor: boolean;
  monumentBonus?: number;
}

const MONTH_TICKS = 30 * TICK_RATE;
const FOOD_DURATION_TICKS = 60 * TICK_RATE;
const GOOD_DURATION_TICKS = 120 * TICK_RATE;
const HAPPINESS_CHECK_TICKS = TICK_RATE * 2;
const IMMIGRATION_CHECK_TICKS = TICK_RATE * 6;
const UPGRADE_RESET_HAPPINESS = 52;
const EMIGRATION_HAPPINESS_THRESHOLD = 25;

export const SERVICE_BUILDINGS = new Set<number>([
  BUILDINGS.MAIN_SQUARE,
  BUILDINGS.PAVILION,
  BUILDINGS.VILLAGE_SCHOOL,
  BUILDINGS.PUBLIC_BATH,
  BUILDINGS.FIRE_STATION,
  BUILDINGS.DOCTOR,
  BUILDINGS.WAREHOUSE,
  BUILDINGS.MONUMENT,
  BUILDINGS.STORAGE,
  BUILDINGS.BOAT_BUILDER,
  BUILDINGS.RESIDENTIAL,
  BUILDINGS.SETTLER_RUIN,
  BUILDINGS.LOOKOUT,
  BUILDINGS.SIGNAL_FIRE,
  BUILDINGS.MOUNTAIN,
  BUILDINGS.CLAY_DEPOSIT,
  BUILDINGS.STONE_DEPOSIT,
  BUILDINGS.FISH_DEPOSIT,
  BUILDINGS.AMBIENT,
  BUILDINGS.TRAIL,
  BUILDINGS.GRAVEL_PATH,
  BUILDINGS.WOODEN_TOWER,
  BUILDINGS.BARRACKS,
  BUILDINGS.BARRIER,
]);

export function canPauseBuilding(buildingId: number): boolean {
  return !SERVICE_BUILDINGS.has(buildingId);
}

function pickActionSetForTier(def: BuildingDef, tier: number, prng: SeededPRNG): string | null {
  const choices = def.actionsets[tier];
  if (!choices || choices.length === 0) return null;
  let total = 0;
  for (let i = 0; i < choices.length; i++) total += choices[i]?.weight ?? 1;
  let roll = prng.next() * total;
  for (let i = 0; i < choices.length; i++) {
    const c = choices[i];
    if (!c) continue;
    roll -= c.weight;
    if (roll <= 0) return c.setId;
  }
  return choices[0]?.setId ?? null;
}

export function createEconomyBuilding(
  instance: BuildingInstanceData,
  def: BuildingDef,
  gameData: GameData,
  enableFiniteDeposits = false,
): EconomyBuilding {
  const baseStorage = def.storage;
  const storageDef =
    instance.buildingId === BUILDINGS.RESIDENTIAL && baseStorage
      ? {
          ...baseStorage,
          slotSizes: {
            ...(baseStorage.slotSizes ?? {}),
            [RES.FOOD]: baseStorage.slotSizes?.[RES.FOOD] ?? 4,
            [RES.TEXTILE]: baseStorage.slotSizes?.[RES.TEXTILE] ?? 4,
            [RES.SALT]: baseStorage.slotSizes?.[RES.SALT] ?? 4,
            [RES.TOBACCO_PRODUCTS]: baseStorage.slotSizes?.[RES.TOBACCO_PRODUCTS] ?? 4,
            [RES.CONDIMENTS]: baseStorage.slotSizes?.[RES.CONDIMENTS] ?? 4,
            [RES.CONFECTIONERY]: baseStorage.slotSizes?.[RES.CONFECTIONERY] ?? 4,
          },
        }
      : baseStorage;
  const storage = new SlotStorage(storageDef);
  const bid = instance.buildingId;
  if (bid === BUILDINGS.TREE) {
    storage.add(RES.TREES, 1);
  } else if (bid === BUILDINGS.FISHER) {
    storage.add(RES.FISH, 4);
  } else if (bid === BUILDINGS.HUNTER) {
    storage.add(RES.DEER_MEAT, 2);
  } else if (bid === BUILDINGS.CLAY_PIT) {
    storage.add(RES.RAW_CLAY, 1000);
  } else if (bid === BUILDINGS.MINE) {
    storage.add(RES.RAW_IRON, 500);
  } else if (bid === BUILDINGS.STONE_PIT) {
    storage.add(RES.STONE_DEPOSIT, 1000);
  }
  const initHappiness = gameData.balance.values['happiness_init_value'] ?? 50;
  const depCap = enableFiniteDeposits ? getDefaultDepositCapacity(bid) : 0;
  return {
    instance,
    def,
    storage,
    progressTicks: 0,
    totalTicks: 0,
    producing: false,
    activeLineIndex: 0,
    happiness: initHappiness,
    inhabitants: def.inhabitants,
    foodTicksLeft: 0,
    needTicksLeft: {},
    communitySatisfied: false,
    taxTicks: 0,
    onFire: false,
    fireTicksRemaining: 0,
    diseaseTicksRemaining: 0,
    repairing: false,
    repairTicksLeft: 0,
    repairTotalTicks: 0,
    repairStartHp: instance.hp ?? instance.maxHp ?? 0,
    paused: Boolean(instance.paused),
    underConstruction: Boolean(instance.underConstruction),
    buildTicksLeft: 0,
    buildTotalTicks: 0,
    inputWaitTicks: 0,
    avgInputWaitTicks: 0,
    inputWaitSamples: 0,
    outputWaitTicks: 0,
    avgPickupWaitTicks: 0,
    pickupSamples: 0,
    recentActiveTicks: 0,
    recentTotalTicks: 0,
    ...(depCap > 0 ? { depositMax: depCap, depositRemaining: depCap } : {}),
    ...(bid === BUILDINGS.TREE ? { woodRemaining: 2, regrowTicksLeft: 0 } : {}),
  };
}

function hasAnyProducedOutputInStorage(eb: EconomyBuilding): boolean {
  const lines = eb.def.productionLines;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    for (let j = 0; j < line.produces.length; j++) {
      const pair = line.produces[j];
      if (pair && pair[0] !== RES.GOLD && eb.storage.get(pair[0]) > 0) return true;
    }
  }
  return false;
}

function isLineOutputFull(eb: EconomyBuilding, line: ProductionLineDef): boolean {
  for (let i = 0; i < line.produces.length; i++) {
    const pair = line.produces[i];
    if (pair && eb.storage.getFree(pair[0]) < pair[1]) return true;
  }
  return false;
}

function canRunProductionLine(
  eb: EconomyBuilding,
  line: ProductionLineDef,
  settlement: SettlementInventory,
): boolean {
  for (let i = 0; i < line.consumes.length; i++) {
    const pair = line.consumes[i];
    if (!pair) continue;
    const needed = Math.abs(pair[1]);
    if (pair[0] === RES.GOLD) {
      if (settlement.get(RES.GOLD) < needed) return false;
    } else if (!eb.storage.has(pair[0], needed)) {
      return false;
    }
  }
  for (let i = 0; i < line.produces.length; i++) {
    const pair = line.produces[i];
    if (!pair) continue;
    if (eb.storage.getFree(pair[0]) < pair[1]) return false;
  }
  return true;
}

function stepProductionBuilding(
  eb: EconomyBuilding,
  settlement: SettlementInventory,
  gameData: GameData,
  updatedOut: BuildingInstanceData[],
  onDepositDepleted?: (eb: EconomyBuilding) => void,
  speedMultiplier = 1,
): boolean {
  const bid = eb.instance.buildingId;
  const lines = eb.def.productionLines;
  if (lines.length === 0) return false;

  if (bid === BUILDINGS.FISHER && eb.storage.get(RES.FISH) < 1) {
    eb.storage.add(RES.FISH, 1);
  } else if (bid === BUILDINGS.HUNTER && eb.storage.get(RES.DEER_MEAT) < 1) {
    eb.storage.add(RES.DEER_MEAT, 1);
  }

  // Track output pickup wait time whenever finished goods sit in local storage
  if (hasAnyProducedOutputInStorage(eb)) {
    eb.outputWaitTicks++;
  } else {
    eb.outputWaitTicks = 0;
  }

  // Stop production when finite deposit is exhausted
  if (eb.depositMax !== undefined && (eb.depositRemaining ?? 0) <= 0) {
    if (eb.producing || eb.instance.action !== 'idle') {
      eb.producing = false;
      eb.progressTicks = 0;
      eb.instance.action = 'idle';
      updatedOut.push({ ...eb.instance });
      return true;
    }
    return false;
  }

  // Rolling 2-minute utilization interval
  eb.recentTotalTicks++;
  if (eb.recentTotalTicks > 1920) {
    eb.recentTotalTicks *= 0.5;
    eb.recentActiveTicks *= 0.5;
  }

  let changed = false;

  if (!eb.producing) {
    let chosenIdx = -1;
    for (let offset = 0; offset < lines.length; offset++) {
      const idx = (eb.activeLineIndex + offset) % lines.length;
      const candidate = lines[idx];
      if (!candidate) continue;
      if (canRunProductionLine(eb, candidate, settlement)) {
        chosenIdx = idx;
        break;
      }
    }
    if (chosenIdx >= 0) {
      const line = lines[chosenIdx];
      if (!line) return false;
      for (let i = 0; i < line.consumes.length; i++) {
        const pair = line.consumes[i];
        if (!pair) continue;
        const amt = Math.abs(pair[1]);
        if (pair[0] === RES.GOLD) settlement.consume(RES.GOLD, amt);
        else eb.storage.remove(pair[0], amt);
      }
      if (eb.inputWaitTicks > 0) {
        eb.avgInputWaitTicks =
          eb.inputWaitSamples === 0
            ? eb.inputWaitTicks
            : eb.avgInputWaitTicks * 0.7 + eb.inputWaitTicks * 0.3;
        eb.inputWaitSamples++;
        eb.inputWaitTicks = 0;
      }
      eb.activeLineIndex = chosenIdx;
      eb.producing = true;
      eb.recentActiveTicks++;
      eb.progressTicks = 0;
      const effSpeed = Math.max(0.25, speedMultiplier);
      eb.totalTicks = Math.max(1, Math.round((line.time * TICK_RATE) / effSpeed));
      if (eb.instance.action !== 'work' && gameData.actionSetIndex[eb.instance.actionSetId]?.['work']) {
        eb.instance.action = 'work';
        updatedOut.push({ ...eb.instance });
        changed = true;
      }
    } else {
      if (eb.instance.action !== 'idle') {
        eb.instance.action = 'idle';
        updatedOut.push({ ...eb.instance });
        changed = true;
      }
      const refLine = lines[eb.activeLineIndex] ?? lines[0];
      if (refLine && !isLineOutputFull(eb, refLine)) {
        eb.inputWaitTicks++;
      } else {
        eb.inputWaitTicks = 0;
      }
    }
    return changed;
  }

  eb.recentActiveTicks++;
  eb.progressTicks++;
  if (eb.progressTicks >= eb.totalTicks) {
    const line = lines[eb.activeLineIndex] ?? lines[0];
    if (line) {
      let totalProduced = 0;
      for (let i = 0; i < line.produces.length; i++) {
        const pair = line.produces[i];
        if (pair) {
          eb.storage.add(pair[0], pair[1]);
          totalProduced += pair[1];
        }
      }
      if (eb.depositMax !== undefined && eb.depositRemaining !== undefined && totalProduced > 0) {
        const prev = eb.depositRemaining;
        eb.depositRemaining = Math.max(0, prev - totalProduced);
        if (prev > 0 && eb.depositRemaining <= 0) {
          onDepositDepleted?.(eb);
        }
        changed = true;
      }
    }
    eb.activeLineIndex = (eb.activeLineIndex + 1) % lines.length;
    eb.producing = false;
    eb.progressTicks = 0;
  }
  return changed;
}

function tickNeedTimer(eb: EconomyBuilding, resId: number, durationTicks: number): boolean {
  const left = eb.needTicksLeft[resId] ?? 0;
  if (left > 0) {
    eb.needTicksLeft[resId] = left - 1;
    return true;
  }
  if (eb.storage.remove(resId, 1) > 0) {
    eb.needTicksLeft[resId] = durationTicks;
    return true;
  }
  return false;
}

function stepResidentialBuilding(
  tick: number,
  eb: EconomyBuilding,
  settlement: SettlementInventory,
  gameData: GameData,
  prng: SeededPRNG,
  getCoverage: (house: EconomyBuilding) => ServiceCoverage,
  updatedOut: BuildingInstanceData[],
  happyGrow: number,
  _happyUpgrade: number,
  happyMax: number,
  happyMin: number,
  taxRate: number,
  upgradesLocked: boolean,
  consumptionMultiplier: number,
): boolean {
  let changed = false;

  const popFactor = consumptionMultiplier > 1.01 ? 1 + Math.max(0, eb.inhabitants - 3) * 0.08 : 1;
  const foodDuration = Math.max(
    TICK_RATE * 15,
    Math.round(FOOD_DURATION_TICKS / (consumptionMultiplier * popFactor)),
  );
  const goodDuration = Math.max(
    TICK_RATE * 30,
    Math.round(GOOD_DURATION_TICKS / consumptionMultiplier),
  );

  if (eb.foodTicksLeft > 0) {
    eb.foodTicksLeft--;
  } else if (eb.storage.remove(RES.FOOD, 1) > 0) {
    eb.foodTicksLeft = foodDuration;
  }

  const level = eb.instance.level;
  const hasTextile = level >= TIER.PIONEERS ? tickNeedTimer(eb, RES.TEXTILE, goodDuration) : false;
  const hasSalt = level >= TIER.SETTLERS ? tickNeedTimer(eb, RES.SALT, goodDuration) : false;
  const hasTobacco = level >= TIER.SETTLERS ? tickNeedTimer(eb, RES.TOBACCO_PRODUCTS, goodDuration) : false;
  const hasCondiments = level >= TIER.CITIZENS ? tickNeedTimer(eb, RES.CONDIMENTS, goodDuration) : false;
  const hasConfectionery = level >= TIER.MERCHANTS ? tickNeedTimer(eb, RES.CONFECTIONERY, goodDuration) : false;

  if (tick % HAPPINESS_CHECK_TICKS === 0) {
    const cov = getCoverage(eb);
    eb.communitySatisfied = cov.community;
    const hasFood = eb.foodTicksLeft > 0 || eb.storage.get(RES.FOOD) > 0;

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

    if (!eb.onFire && eb.diseaseTicksRemaining <= 0) {
      delta += getTaxHappinessModifier(taxRate);
      if (cov.monumentBonus && cov.monumentBonus > 0) {
        delta += Math.max(1, Math.round(cov.monumentBonus / 8));
      }
    }

    eb.happiness = Math.max(happyMin, Math.min(happyMax, eb.happiness + delta));

    const tierDef = gameData.tiers[level];
    if (
      tierDef &&
      !eb.onFire &&
      eb.diseaseTicksRemaining <= 0 &&
      eb.happiness >= happyGrow &&
      eb.inhabitants < tierDef.inhabitantsMax &&
      tick % IMMIGRATION_CHECK_TICKS === 0
    ) {
      eb.inhabitants++;
      changed = true;
    } else if (
      !eb.onFire &&
      eb.diseaseTicksRemaining <= 0 &&
      eb.happiness < EMIGRATION_HAPPINESS_THRESHOLD &&
      eb.inhabitants > 1 &&
      tick % (TICK_RATE * 10) === 0
    ) {
      eb.inhabitants--;
      changed = true;
    }

    if (
      !upgradesLocked &&
      tryUpgradeResidentialHouse(eb, settlement, cov, gameData, prng, updatedOut)
    ) {
      changed = true;
    }
  }

  eb.taxTicks++;
  if (eb.taxTicks >= MONTH_TICKS) {
    eb.taxTicks = 0;
    const tierDef = gameData.tiers[eb.instance.level];
    if (tierDef && !eb.onFire) {
      const income = Math.max(0, Math.round(tierDef.taxIncome * eb.inhabitants * taxRate));
      settlement.add(RES.GOLD, income);
      changed = true;
    }
  }

  return changed;
}

/**
 * Attempts to upgrade a single ready residential building by one tier, consuming
 * settlement upgrade materials and resetting happiness to `UPGRADE_RESET_HAPPINESS`.
 * Used by both automatic tier advancement and the manual mass-upgrade button.
 */
export function tryUpgradeResidentialHouse(
  eb: EconomyBuilding,
  settlement: SettlementInventory,
  cov: ServiceCoverage,
  gameData: GameData,
  prng: SeededPRNG,
  updatedOut: BuildingInstanceData[],
): boolean {
  if (eb.instance.buildingId !== BUILDINGS.RESIDENTIAL) return false;
  if (eb.onFire || eb.diseaseTicksRemaining > 0 || eb.underConstruction) return false;
  const happyUpgrade = gameData.balance.values['happiness_level_up_requirement'] ?? 80;
  if (eb.happiness < happyUpgrade) return false;

  const level = eb.instance.level;
  const hasFood = eb.foodTicksLeft > 0 || eb.storage.get(RES.FOOD) > 0;
  const hasTextile = (eb.needTicksLeft[RES.TEXTILE] ?? 0) > 0 || eb.storage.get(RES.TEXTILE) > 0;
  const hasSalt = (eb.needTicksLeft[RES.SALT] ?? 0) > 0 || eb.storage.get(RES.SALT) > 0;
  const hasTobacco =
    (eb.needTicksLeft[RES.TOBACCO_PRODUCTS] ?? 0) > 0 || eb.storage.get(RES.TOBACCO_PRODUCTS) > 0;
  const hasCondiments =
    (eb.needTicksLeft[RES.CONDIMENTS] ?? 0) > 0 || eb.storage.get(RES.CONDIMENTS) > 0;
  const hasConfectionery =
    (eb.needTicksLeft[RES.CONFECTIONERY] ?? 0) > 0 || eb.storage.get(RES.CONFECTIONERY) > 0;

  let upgraded = false;
  if (level === TIER.SAILORS && hasFood && cov.community && settlement.consume(RES.BOARDS, 3)) {
    upgraded = true;
  } else if (
    level === TIER.PIONEERS &&
    cov.faith &&
    hasTextile &&
    settlement.get(RES.BOARDS) >= 3 &&
    settlement.get(RES.BRICKS) >= 3
  ) {
    settlement.consume(RES.BOARDS, 3);
    settlement.consume(RES.BRICKS, 3);
    upgraded = true;
  } else if (
    level === TIER.SETTLERS &&
    cov.education &&
    hasTextile &&
    (hasSalt || hasTobacco) &&
    settlement.get(RES.BOARDS) >= 3 &&
    settlement.get(RES.BRICKS) >= 4
  ) {
    settlement.consume(RES.BOARDS, 3);
    settlement.consume(RES.BRICKS, 4);
    upgraded = true;
  } else if (
    level === TIER.CITIZENS &&
    cov.hygiene &&
    cov.education &&
    (hasCondiments || (hasSalt && hasTobacco)) &&
    settlement.get(RES.BOARDS) >= 3 &&
    settlement.get(RES.BRICKS) >= 5
  ) {
    settlement.consume(RES.BOARDS, 3);
    settlement.consume(RES.BRICKS, 5);
    upgraded = true;
  } else if (
    level === TIER.MERCHANTS &&
    cov.education &&
    cov.hygiene &&
    cov.doctor &&
    hasConfectionery &&
    settlement.get(RES.BOARDS) >= 4 &&
    settlement.get(RES.BRICKS) >= 6
  ) {
    settlement.consume(RES.BOARDS, 4);
    settlement.consume(RES.BRICKS, 6);
    upgraded = true;
  }

  if (!upgraded) return false;

  const nextLevel = level + 1;
  eb.instance.level = nextLevel;
  // Reset happiness after advancing so each tier requires establishing its own supply chains
  eb.happiness = UPGRADE_RESET_HAPPINESS;
  const nextSet = pickActionSetForTier(eb.def, nextLevel, prng);
  if (nextSet) eb.instance.actionSetId = nextSet;
  const nextTierDef = gameData.tiers[nextLevel];
  if (nextTierDef && eb.inhabitants < nextTierDef.inhabitantsMax) {
    eb.inhabitants = Math.min(nextTierDef.inhabitantsMax, eb.inhabitants + 1);
  }
  updatedOut.push({ ...eb.instance });
  return true;
}

/**
 * Steps all production buildings, farms/fields, mines, and residential tiers `0..5`.
 */
export function stepEconomyBuildings(
  tick: number,
  econBuildings: ReadonlyMap<number, EconomyBuilding>,
  settlement: SettlementInventory,
  gameData: GameData,
  prng: SeededPRNG,
  getCoverage: (b: EconomyBuilding) => ServiceCoverage,
  updatedOut: BuildingInstanceData[],
  options?: EconomyStepOptions,
): boolean {
  let changed = false;
  const happyGrow = gameData.balance.values['happiness_inhabitants_increase_requirement'] ?? 70;
  const happyUpgrade = gameData.balance.values['happiness_level_up_requirement'] ?? 80;
  const happyMax = gameData.balance.values['happiness_max_value'] ?? 100;
  const happyMin = gameData.balance.values['happiness_min_value'] ?? 0;
  const taxRate = options?.taxRate ?? 1.0;
  const upgradesLocked = options?.upgradesLocked ?? false;
  const consumptionMultiplier = options?.consumptionMultiplier ?? 1.0;

  for (const eb of econBuildings.values()) {
    const bid = eb.instance.buildingId;

    if (bid === BUILDINGS.TREE) {
      if (eb.regrowTicksLeft !== undefined && eb.regrowTicksLeft > 0) {
        eb.regrowTicksLeft--;
        if (eb.regrowTicksLeft <= 0) {
          eb.regrowTicksLeft = 0;
          eb.woodRemaining = 2;
          eb.instance.regrowing = false;
          if (eb.storage.get(RES.TREES) < 1) {
            eb.storage.add(RES.TREES, 1);
          }
          updatedOut.push({ ...eb.instance });
          changed = true;
        }
      } else if (eb.storage.get(RES.TREES) < 1) {
        eb.progressTicks++;
        if (eb.progressTicks >= 120 * TICK_RATE) {
          eb.storage.add(RES.TREES, 1);
          eb.progressTicks = 0;
        }
      }
      continue;
    }

    if (eb.underConstruction || eb.onFire) continue;

    if (bid === BUILDINGS.RESIDENTIAL) {
      if (
        stepResidentialBuilding(
          tick,
          eb,
          settlement,
          gameData,
          prng,
          getCoverage,
          updatedOut,
          happyGrow,
          happyUpgrade,
          happyMax,
          happyMin,
          taxRate,
          upgradesLocked,
          consumptionMultiplier,
        )
      ) {
        changed = true;
      }
      continue;
    }

    if (eb.paused) {
      if (eb.instance.action !== 'idle') {
        eb.instance.action = 'idle';
        updatedOut.push({ ...eb.instance });
        changed = true;
      }
      continue;
    }

    if (!SERVICE_BUILDINGS.has(bid)) {
      const speedMult = options?.getProductionSpeedMultiplier?.(eb) ?? 1;
      if (stepProductionBuilding(eb, settlement, gameData, updatedOut, options?.onDepositDepleted, speedMult)) {
        changed = true;
      }
    }
  }

  return changed;
}
