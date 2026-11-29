import { BUILDINGS, TIER } from '../../shared/constants';
import type { ActiveFireInfo, BuildingInstanceData, GameData } from '../../shared/types';
import type { SeededPRNG } from '../core/SeededPRNG';
import type { EconomyBuilding } from './Production';

export const FIRE_CHECK_INTERVAL = 16 * 60; // 960 ticks (60s)
export const FIRE_SEED_CHANCE = 0.005;
export const FIRE_EXPANSION_RADIUS = 3;
export const FIRE_EXPANSION_INTERVAL = 239; // ~15s
export const FIRE_HAVOC_TICKS = 16 * 30; // 480 ticks (30s) before turning into ruin
export const MIN_INHABITANTS_FOR_FIRE = 7;

export const PLAGUE_CHECK_INTERVAL = 16 * 75; // 1200 ticks (75s)
export const PLAGUE_SEED_CHANCE = 0.008;
export const PLAGUE_EXPANSION_RADIUS = 3;
export const PLAGUE_EXPANSION_INTERVAL = 240; // 15s
export const PLAGUE_HAVOC_TICKS = 16 * 40; // 640 ticks (40s) before ruin
export const PLAGUE_DEATH_INTERVAL = 160; // 10s
export const MIN_INHABITANTS_FOR_PLAGUE = 12;

function distanceEdgeToEdge(a: BuildingInstanceData, b: BuildingInstanceData): number {
  const ax1 = a.x + a.sizeX - 1;
  const ay1 = a.y + a.sizeY - 1;
  const bx1 = b.x + b.sizeX - 1;
  const by1 = b.y + b.sizeY - 1;
  const dx = Math.max(0, b.x - ax1, a.x - bx1);
  const dy = Math.max(0, b.y - ay1, a.y - by1);
  return Math.hypot(dx, dy);
}

function isBurnableTarget(eb: EconomyBuilding): boolean {
  if (eb.onFire) return false;
  const bid = eb.instance.buildingId;
  if (bid === BUILDINGS.RESIDENTIAL) return eb.instance.level >= TIER.PIONEERS;
  return (
    bid !== BUILDINGS.WAREHOUSE &&
    bid !== BUILDINGS.TREE &&
    bid !== BUILDINGS.MOUNTAIN &&
    bid !== BUILDINGS.CLAY_DEPOSIT &&
    bid !== BUILDINGS.STONE_DEPOSIT &&
    bid !== BUILDINGS.FISH_DEPOSIT &&
    bid !== BUILDINGS.SETTLER_RUIN &&
    bid !== BUILDINGS.FIRE_STATION &&
    eb.instance.ownerId > 0
  );
}

function isPlagueTarget(eb: EconomyBuilding): boolean {
  return (
    !eb.onFire &&
    eb.diseaseTicksRemaining <= 0 &&
    eb.instance.buildingId === BUILDINGS.RESIDENTIAL &&
    eb.instance.level >= TIER.SETTLERS &&
    eb.instance.ownerId > 0 &&
    eb.inhabitants > 0
  );
}

/**
 * Deterministic disaster manager implementing FireDisaster and Plague epidemic breakouts,
 * spread, Fire Station / Doctor recovery support, and SettlerRuin devastation.
 */
export class DisasterManager {
  checkCounter = 0;
  plagueCheckCounter = 0;
  private readonly burningBuffer: EconomyBuilding[] = [];
  private readonly plaguedBuffer: EconomyBuilding[] = [];
  private readonly candidatesBuffer: EconomyBuilding[] = [];

  step(
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    prng: SeededPRNG,
    gameData: GameData,
    updatedOut: BuildingInstanceData[],
    ruinedOut: number[],
  ): boolean {
    let changed = false;

    this.checkCounter++;
    if (this.checkCounter >= FIRE_CHECK_INTERVAL) {
      this.checkCounter = 0;
      if (this.trySeedFireBreakout(econBuildings, prng, updatedOut)) changed = true;
    }

    this.plagueCheckCounter++;
    if (this.plagueCheckCounter >= PLAGUE_CHECK_INTERVAL) {
      this.plagueCheckCounter = 0;
      if (this.trySeedPlagueBreakout(econBuildings, prng, updatedOut)) changed = true;
    }

    this.burningBuffer.length = 0;
    this.plaguedBuffer.length = 0;
    for (const eb of econBuildings.values()) {
      if (eb.onFire) this.burningBuffer.push(eb);
      if (eb.diseaseTicksRemaining > 0) this.plaguedBuffer.push(eb);
    }

    for (let i = 0; i < this.burningBuffer.length; i++) {
      const eb = this.burningBuffer[i];
      if (!eb || !eb.onFire) continue;
      eb.fireTicksRemaining--;

      if (eb.fireTicksRemaining > 0 && eb.fireTicksRemaining % FIRE_EXPANSION_INTERVAL === 0) {
        if (this.spreadFireFrom(eb, econBuildings, prng, updatedOut)) changed = true;
      }

      if (eb.fireTicksRemaining <= 0) {
        eb.onFire = false;
        eb.fireTicksRemaining = 0;
        if (eb.instance.buildingId === BUILDINGS.RESIDENTIAL) {
          this.convertToRuin(eb, gameData);
          updatedOut.push({ ...eb.instance });
        } else {
          ruinedOut.push(eb.instance.id);
        }
        changed = true;
      }
    }

    for (let i = 0; i < this.plaguedBuffer.length; i++) {
      const eb = this.plaguedBuffer[i];
      if (!eb || eb.diseaseTicksRemaining <= 0) continue;
      eb.diseaseTicksRemaining--;

      if (eb.diseaseTicksRemaining > 0 && eb.diseaseTicksRemaining % PLAGUE_DEATH_INTERVAL === 0) {
        eb.inhabitants = Math.max(0, eb.inhabitants - 1);
        eb.happiness = Math.max(0, eb.happiness - 6);
        changed = true;
      }

      if (eb.diseaseTicksRemaining > 0 && eb.diseaseTicksRemaining % PLAGUE_EXPANSION_INTERVAL === 0) {
        if (this.spreadPlagueFrom(eb, econBuildings, prng, updatedOut)) changed = true;
      }

      if (eb.diseaseTicksRemaining <= 0) {
        eb.diseaseTicksRemaining = 0;
        this.convertToRuin(eb, gameData);
        updatedOut.push({ ...eb.instance });
        changed = true;
      }
    }

    return changed;
  }

  /** Starts a fire immediately on a specific building or first eligible Pioneer+ house. */
  igniteBuilding(
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    targetId?: number,
    updatedOut?: BuildingInstanceData[],
  ): number | null {
    let target: EconomyBuilding | undefined;
    if (targetId !== undefined) {
      const candidate = econBuildings.get(targetId);
      if (candidate && candidate.instance.buildingId !== BUILDINGS.SETTLER_RUIN) {
        target = candidate;
      }
    } else {
      for (const eb of econBuildings.values()) {
        if (isBurnableTarget(eb) && eb.instance.buildingId === BUILDINGS.RESIDENTIAL) {
          target = eb;
          break;
        }
      }
      if (!target) {
        for (const eb of econBuildings.values()) {
          if (isBurnableTarget(eb)) {
            target = eb;
            break;
          }
        }
      }
    }

    if (!target || target.onFire) return null;
    target.onFire = true;
    target.fireTicksRemaining = FIRE_HAVOC_TICKS;
    if (updatedOut) updatedOut.push({ ...target.instance });
    return target.instance.id;
  }

  /** Starts a plague outbreak on a specific house or first eligible residential building. */
  infectBuilding(
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    targetId?: number,
    updatedOut?: BuildingInstanceData[],
  ): number | null {
    let target: EconomyBuilding | undefined;
    if (targetId !== undefined) {
      const candidate = econBuildings.get(targetId);
      if (candidate && candidate.instance.buildingId === BUILDINGS.RESIDENTIAL) target = candidate;
    } else {
      for (const eb of econBuildings.values()) {
        if (isPlagueTarget(eb)) {
          target = eb;
          break;
        }
      }
      if (!target) {
        for (const eb of econBuildings.values()) {
          if (eb.instance.buildingId === BUILDINGS.RESIDENTIAL && eb.diseaseTicksRemaining <= 0 && !eb.onFire) {
            target = eb;
            break;
          }
        }
      }
    }

    if (!target || target.diseaseTicksRemaining > 0) return null;
    target.diseaseTicksRemaining = PLAGUE_HAVOC_TICKS;
    if (updatedOut) updatedOut.push({ ...target.instance });
    return target.instance.id;
  }

  /** Extinguishes a burning building safely (called by DISASTER_RECOVERY_COLLECTOR). */
  extinguishBuilding(eb: EconomyBuilding): boolean {
    if (!eb.onFire) return false;
    eb.onFire = false;
    eb.fireTicksRemaining = 0;
    return true;
  }

  /** Cures an active plague outbreak on a residential building. */
  cureBuilding(eb: EconomyBuilding): boolean {
    if (eb.diseaseTicksRemaining <= 0) return false;
    eb.diseaseTicksRemaining = 0;
    return true;
  }

  getActiveFires(econBuildings: ReadonlyMap<number, EconomyBuilding>): ActiveFireInfo[] {
    return this.collectDisasters(econBuildings, false);
  }

  getActivePlagues(econBuildings: ReadonlyMap<number, EconomyBuilding>): ActiveFireInfo[] {
    return this.collectDisasters(econBuildings, true);
  }

  private collectDisasters(
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    plagues: boolean,
  ): ActiveFireInfo[] {
    const out: ActiveFireInfo[] = [];
    for (const eb of econBuildings.values()) {
      const remaining = plagues ? eb.diseaseTicksRemaining : eb.onFire ? eb.fireTicksRemaining : 0;
      if (remaining <= 0) continue;
      out.push({
        buildingId: eb.instance.id,
        x: eb.instance.x,
        y: eb.instance.y,
        sizeX: eb.instance.sizeX,
        sizeY: eb.instance.sizeY,
        ticksRemaining: remaining,
      });
    }
    return out;
  }

  private trySeedPlagueBreakout(
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    prng: SeededPRNG,
    updatedOut: BuildingInstanceData[],
  ): boolean {
    let settlerResidents = 0;
    let happinessSum = 0;
    this.candidatesBuffer.length = 0;

    for (const eb of econBuildings.values()) {
      if (isPlagueTarget(eb)) {
        settlerResidents += eb.inhabitants;
        happinessSum += eb.happiness;
        this.candidatesBuffer.push(eb);
      }
    }

    if (this.candidatesBuffer.length === 0 || settlerResidents < MIN_INHABITANTS_FOR_PLAGUE) return false;
    const avgHappiness = happinessSum / this.candidatesBuffer.length;
    const chance = avgHappiness < 50 ? 0.02 : PLAGUE_SEED_CHANCE;
    if (prng.next() >= chance) return false;

    const chosen = this.candidatesBuffer[prng.nextInt(0, this.candidatesBuffer.length - 1)];
    if (!chosen) return false;
    chosen.diseaseTicksRemaining = PLAGUE_HAVOC_TICKS;
    updatedOut.push({ ...chosen.instance });
    return true;
  }

  private spreadPlagueFrom(
    source: EconomyBuilding,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    prng: SeededPRNG,
    updatedOut: BuildingInstanceData[],
  ): boolean {
    let spread = false;
    for (const candidate of econBuildings.values()) {
      if (!isPlagueTarget(candidate)) continue;
      if (distanceEdgeToEdge(source.instance, candidate.instance) > PLAGUE_EXPANSION_RADIUS) continue;
      if (prng.next() < 0.45) {
        candidate.diseaseTicksRemaining = PLAGUE_HAVOC_TICKS;
        updatedOut.push({ ...candidate.instance });
        spread = true;
      }
    }
    return spread;
  }

  private trySeedFireBreakout(
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    prng: SeededPRNG,
    updatedOut: BuildingInstanceData[],
  ): boolean {
    let eligibleResidents = 0;
    this.candidatesBuffer.length = 0;

    for (const eb of econBuildings.values()) {
      if (eb.instance.buildingId === BUILDINGS.RESIDENTIAL) {
        eligibleResidents += eb.inhabitants;
      }
      if (isBurnableTarget(eb) && eb.instance.buildingId === BUILDINGS.RESIDENTIAL) {
        this.candidatesBuffer.push(eb);
      }
    }

    if (this.candidatesBuffer.length === 0 || eligibleResidents < MIN_INHABITANTS_FOR_FIRE) return false;
    if (prng.next() >= FIRE_SEED_CHANCE) return false;

    const chosen = this.candidatesBuffer[prng.nextInt(0, this.candidatesBuffer.length - 1)];
    if (!chosen) return false;
    chosen.onFire = true;
    chosen.fireTicksRemaining = FIRE_HAVOC_TICKS;
    updatedOut.push({ ...chosen.instance });
    return true;
  }

  private spreadFireFrom(
    source: EconomyBuilding,
    econBuildings: ReadonlyMap<number, EconomyBuilding>,
    prng: SeededPRNG,
    updatedOut: BuildingInstanceData[],
  ): boolean {
    let spread = false;
    for (const candidate of econBuildings.values()) {
      if (!isBurnableTarget(candidate)) continue;
      if (distanceEdgeToEdge(source.instance, candidate.instance) > FIRE_EXPANSION_RADIUS) continue;
      if (prng.next() < 0.6) {
        candidate.onFire = true;
        candidate.fireTicksRemaining = FIRE_HAVOC_TICKS;
        updatedOut.push({ ...candidate.instance });
        spread = true;
      }
    }
    return spread;
  }

  private convertToRuin(eb: EconomyBuilding, gameData: GameData): void {
    const ruinDef = gameData.buildings[BUILDINGS.SETTLER_RUIN];
    const inst = eb.instance as {
      buildingId: number;
      actionSetId: string;
      action: string;
      level: number;
    };
    inst.buildingId = BUILDINGS.SETTLER_RUIN;
    inst.level = TIER.SAILORS;
    inst.action = 'idle';
    const ruinSet = ruinDef?.actionsets[TIER.SAILORS]?.[0]?.setId ?? 'as_ruined_tent0';
    inst.actionSetId = ruinSet;
    eb.inhabitants = 0;
    eb.happiness = 0;
    eb.producing = false;
  }
}
