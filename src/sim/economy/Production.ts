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
}

export interface ServiceCoverage {
  community: boolean;
  faith: boolean;
  education: boolean;
  getTogether: boolean;
  hygiene: boolean;
  doctor: boolean;
}

const MONTH_TICKS = 30 * TICK_RATE;
const FOOD_DURATION_TICKS = 60 * TICK_RATE;
const GOOD_DURATION_TICKS = 120 * TICK_RATE;
const HAPPINESS_CHECK_TICKS = TICK_RATE;

const SERVICE_BUILDINGS = new Set<number>([
  BUILDINGS.MAIN_SQUARE,
  BUILDINGS.PAVILION,
  BUILDINGS.VILLAGE_SCHOOL,
  BUILDINGS.PUBLIC_BATH,
  BUILDINGS.FIRE_STATION,
  BUILDINGS.DOCTOR,
  BUILDINGS.WAREHOUSE,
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
): EconomyBuilding {
  const baseStorage = def.storage;
  const storageDef =
    instance.buildingId === BUILDINGS.RESIDENTIAL && baseStorage
      ? {
          ...baseStorage,
          slotSizes: {
            ...(baseStorage.slotSizes ?? {}),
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
  };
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
): boolean {
  const bid = eb.instance.buildingId;
  const lines = eb.def.productionLines;
  if (lines.length === 0) return false;

  if (bid === BUILDINGS.FISHER && eb.storage.get(RES.FISH) < 1) {
    eb.storage.add(RES.FISH, 1);
  } else if (bid === BUILDINGS.HUNTER && eb.storage.get(RES.DEER_MEAT) < 1) {
    eb.storage.add(RES.DEER_MEAT, 1);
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
      eb.activeLineIndex = chosenIdx;
      eb.producing = true;
      eb.progressTicks = 0;
      eb.totalTicks = Math.max(1, Math.round(line.time * TICK_RATE));
      if (eb.instance.action !== 'work' && gameData.actionSetIndex[eb.instance.actionSetId]?.['work']) {
        eb.instance.action = 'work';
        updatedOut.push({ ...eb.instance });
        changed = true;
      }
    }
    return changed;
  }

  eb.progressTicks++;
  if (eb.progressTicks >= eb.totalTicks) {
    const line = lines[eb.activeLineIndex] ?? lines[0];
    if (line) {
      for (let i = 0; i < line.produces.length; i++) {
        const pair = line.produces[i];
        if (pair) eb.storage.add(pair[0], pair[1]);
      }
    }
    eb.activeLineIndex = (eb.activeLineIndex + 1) % lines.length;
    eb.producing = false;
    eb.progressTicks = 0;
    if (eb.instance.action !== 'idle') {
      eb.instance.action = 'idle';
      updatedOut.push({ ...eb.instance });
      changed = true;
    }
  }
  return changed;
}

function tickNeedTimer(eb: EconomyBuilding, resId: number): boolean {
  const left = eb.needTicksLeft[resId] ?? 0;
  if (left > 0) {
    eb.needTicksLeft[resId] = left - 1;
    return true;
  }
  if (eb.storage.remove(resId, 1) > 0) {
    eb.needTicksLeft[resId] = GOOD_DURATION_TICKS;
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
  happyUpgrade: number,
  happyMax: number,
  happyMin: number,
): boolean {
  let changed = false;

  if (eb.foodTicksLeft > 0) {
    eb.foodTicksLeft--;
  } else if (eb.storage.remove(RES.FOOD, 1) > 0) {
    eb.foodTicksLeft = FOOD_DURATION_TICKS;
  }

  const level = eb.instance.level;
  const hasTextile = level >= TIER.PIONEERS ? tickNeedTimer(eb, RES.TEXTILE) : false;
  const hasSalt = level >= TIER.SETTLERS ? tickNeedTimer(eb, RES.SALT) : false;
  const hasTobacco = level >= TIER.SETTLERS ? tickNeedTimer(eb, RES.TOBACCO_PRODUCTS) : false;
  const hasCondiments = level >= TIER.CITIZENS ? tickNeedTimer(eb, RES.CONDIMENTS) : false;
  const hasConfectionery = level >= TIER.MERCHANTS ? tickNeedTimer(eb, RES.CONFECTIONERY) : false;

  if (tick % HAPPINESS_CHECK_TICKS === 0) {
    const cov = getCoverage(eb);
    eb.communitySatisfied = cov.community;
    const hasFood = eb.foodTicksLeft > 0 || eb.storage.get(RES.FOOD) > 0;

    let delta = 0;
    if (eb.onFire) {
      delta = -4;
    } else if (eb.diseaseTicksRemaining > 0) {
      delta = -3;
    } else if (level === TIER.SAILORS) {
      delta = hasFood && cov.community ? 4 : hasFood || cov.community ? 1 : -1;
      if (cov.faith) delta += 1;
    } else if (level === TIER.PIONEERS) {
      let score = (hasFood ? 1 : 0) + (cov.community ? 1 : 0);
      if (cov.faith) score++;
      if (cov.education) score++;
      if (hasTextile) score++;
      delta = hasFood && cov.community && score >= 3 ? 4 : score >= 2 ? 1 : -1;
    } else if (level === TIER.SETTLERS) {
      let score = (hasFood ? 1 : 0) + (cov.community ? 1 : 0) + (cov.faith ? 1 : 0);
      if (cov.education) score++;
      if (hasTextile) score++;
      if (cov.getTogether) score++;
      if (hasSalt) score++;
      if (hasTobacco) score++;
      if (cov.doctor) score++;
      delta = hasFood && cov.community && score >= 5 ? 4 : score >= 3 ? 1 : -1;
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
      const minFull = level >= TIER.ARISTOCRATS ? 7 : 6;
      delta = hasFood && cov.community && score >= minFull ? 4 : score >= 4 ? 1 : -1;
    }

    eb.happiness = Math.max(happyMin, Math.min(happyMax, eb.happiness + delta));

    const tierDef = gameData.tiers[level];
    if (
      tierDef &&
      !eb.onFire &&
      eb.diseaseTicksRemaining <= 0 &&
      eb.happiness >= happyGrow &&
      eb.inhabitants < tierDef.inhabitantsMax
    ) {
      eb.inhabitants++;
      changed = true;
    }

    if (!eb.onFire && eb.diseaseTicksRemaining <= 0 && eb.happiness >= happyUpgrade) {
      let upgraded = false;
      if (level === TIER.SAILORS && settlement.consume(RES.BOARDS, 3)) {
        upgraded = true;
      } else if (
        level === TIER.PIONEERS &&
        (cov.faith || cov.education || hasTextile) &&
        settlement.get(RES.BOARDS) >= 2 &&
        settlement.get(RES.BRICKS) >= 2
      ) {
        settlement.consume(RES.BOARDS, 2);
        settlement.consume(RES.BRICKS, 2);
        upgraded = true;
      } else if (
        level === TIER.SETTLERS &&
        cov.education &&
        (cov.getTogether || hasSalt || hasTobacco) &&
        settlement.get(RES.BOARDS) >= 2 &&
        settlement.get(RES.BRICKS) >= 2
      ) {
        settlement.consume(RES.BOARDS, 2);
        settlement.consume(RES.BRICKS, 2);
        upgraded = true;
      } else if (
        level === TIER.CITIZENS &&
        cov.hygiene &&
        (hasSalt || hasTobacco || hasTextile || cov.getTogether) &&
        settlement.get(RES.BOARDS) >= 1 &&
        settlement.get(RES.BRICKS) >= 2
      ) {
        settlement.consume(RES.BOARDS, 1);
        settlement.consume(RES.BRICKS, 2);
        upgraded = true;
      } else if (
        level === TIER.MERCHANTS &&
        cov.education &&
        cov.hygiene &&
        cov.doctor &&
        (hasCondiments || hasConfectionery) &&
        settlement.get(RES.BOARDS) >= 2 &&
        settlement.get(RES.BRICKS) >= 3
      ) {
        settlement.consume(RES.BOARDS, 2);
        settlement.consume(RES.BRICKS, 3);
        upgraded = true;
      }

      if (upgraded) {
        const nextLevel = level + 1;
        eb.instance.level = nextLevel;
        const nextSet = pickActionSetForTier(eb.def, nextLevel, prng);
        if (nextSet) eb.instance.actionSetId = nextSet;
        const nextTierDef = gameData.tiers[nextLevel];
        if (nextTierDef && eb.inhabitants < nextTierDef.inhabitantsMax) {
          eb.inhabitants = Math.min(nextTierDef.inhabitantsMax, eb.inhabitants + 1);
        }
        updatedOut.push({ ...eb.instance });
        changed = true;
      }
    }
  }

  eb.taxTicks++;
  if (eb.taxTicks >= MONTH_TICKS) {
    eb.taxTicks = 0;
    const tierDef = gameData.tiers[eb.instance.level];
    if (tierDef && !eb.onFire) {
      settlement.add(RES.GOLD, tierDef.taxIncome * eb.inhabitants);
      changed = true;
    }
  }

  return changed;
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
): boolean {
  let changed = false;
  const happyGrow = gameData.balance.values['happiness_inhabitants_increase_requirement'] ?? 70;
  const happyUpgrade = gameData.balance.values['happiness_level_up_requirement'] ?? 80;
  const happyMax = gameData.balance.values['happiness_max_value'] ?? 100;
  const happyMin = gameData.balance.values['happiness_min_value'] ?? 0;

  for (const eb of econBuildings.values()) {
    const bid = eb.instance.buildingId;

    if (bid === BUILDINGS.TREE) {
      if (eb.storage.get(RES.TREES) < 1) {
        eb.progressTicks++;
        if (eb.progressTicks >= 120 * TICK_RATE) {
          eb.storage.add(RES.TREES, 1);
          eb.progressTicks = 0;
        }
      }
      continue;
    }

    if (eb.onFire) continue;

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
        )
      ) {
        changed = true;
      }
      continue;
    }

    if (!SERVICE_BUILDINGS.has(bid)) {
      if (stepProductionBuilding(eb, settlement, gameData, updatedOut)) {
        changed = true;
      }
    }
  }

  return changed;
}
