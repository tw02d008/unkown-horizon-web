import { BUILDINGS, RES, TICK_RATE } from './constants';
import type { SeededPRNG } from '../sim/core/SeededPRNG';

export type WorldEventId =
  | 'spice_boom'
  | 'trade_winds'
  | 'hanse_convoy'
  | 'drought'
  | 'building_boom';

export interface WorldEventDef {
  readonly id: WorldEventId;
  readonly icon: string;
  readonly titleDe: string;
  readonly shortEffectDe: string;
  readonly descriptionDe: string;
  readonly severity: 'good' | 'warn' | 'info';
  readonly durationSec: number;
}

export const WORLD_EVENT_DEFS: Record<WorldEventId, WorldEventDef> = {
  spice_boom: {
    id: 'spice_boom',
    icon: '🌶',
    titleDe: 'Gewürz- & Luxusboom',
    shortEffectDe: '+60 % Luxus-Verkaufspreise',
    descriptionDe:
      'Im Königreich herrscht große Nachfrage nach Luxusgütern: Tabak, Gewürze, Spirituosen & Süßwaren erzielen +60 % Verkaufserlös!',
    severity: 'good',
    durationSec: 70,
  },
  trade_winds: {
    id: 'trade_winds',
    icon: '💨',
    titleDe: 'Großer Passatwind',
    shortEffectDe: 'Starker Rückenwind · +20 % Segeltempo',
    descriptionDe:
      'Kräftige Passatwinde fegen über den Archipel: Alle Schiffe segeln spürbar schneller!',
    severity: 'info',
    durationSec: 65,
  },
  hanse_convoy: {
    id: 'hanse_convoy',
    icon: '⛵',
    titleDe: 'Hanse-Handelskonvoi',
    shortEffectDe: '+40 % Handelserlös auf alle Waren',
    descriptionDe:
      'Ein wohlhabender Handelskonvoi passiert die Inselwelt und zahlt +40 % Aufpreis auf alle verkauften Waren.',
    severity: 'good',
    durationSec: 65,
  },
  drought: {
    id: 'drought',
    icon: '☀',
    titleDe: 'Trockene Sommerdürre',
    shortEffectDe: '-25 % Farm- & Feldertrag',
    descriptionDe:
      'Anhaltende Hitze bremst Farmen und Felder um 25 %. Nutze Lagerreserven, Fischer oder Kornkammer-Spezialisierungen!',
    severity: 'warn',
    durationSec: 55,
  },
  building_boom: {
    id: 'building_boom',
    icon: '🔨',
    titleDe: 'Bau-Konjunktur',
    shortEffectDe: '+30 % Holz, Ziegel & Werkzeug',
    descriptionDe:
      'Eifrige Handwerker beschleunigen Holzfäller, Ziegeleien, Schmelzen und Werkzeugschmieden um +30 %!',
    severity: 'good',
    durationSec: 65,
  },
};

export const ALL_WORLD_EVENT_IDS: readonly WorldEventId[] = [
  'spice_boom',
  'trade_winds',
  'hanse_convoy',
  'drought',
  'building_boom',
];

export interface ActiveWorldEventView {
  readonly id: WorldEventId;
  readonly icon: string;
  readonly titleDe: string;
  readonly shortEffectDe: string;
  readonly descriptionDe: string;
  readonly severity: 'good' | 'warn' | 'info';
  readonly remainingSec: number;
}

export interface SavedWorldEventState {
  activeId: WorldEventId | null;
  startedTick: number;
  endsTick: number;
  nextCheckTick: number;
  lastEventId: WorldEventId | null;
}

const LUXURY_RES_IDS = new Set<number>([
  RES.LIQUOR,
  RES.TOBACCO_PRODUCTS,
  RES.SPICES,
  RES.CONDIMENTS,
  RES.CONFECTIONERY,
  RES.TEXTILE,
  RES.SALT,
]);

const CONSTRUCTION_BUILDINGS = new Set<number>([
  BUILDINGS.LUMBERJACK,
  BUILDINGS.CLAY_PIT,
  BUILDINGS.BRICKYARD,
  BUILDINGS.SMELTERY,
  BUILDINGS.TOOLMAKER,
  BUILDINGS.STONEMASON,
  BUILDINGS.STONE_PIT,
]);

const FARM_BUILDINGS = new Set<number>([
  BUILDINGS.FARM,
  BUILDINGS.POTATO_FIELD,
  BUILDINGS.CORN_FIELD,
  BUILDINGS.SUGARCANE_FIELD,
  BUILDINGS.TOBACCO_FIELD,
  BUILDINGS.SPICE_FIELD,
  BUILDINGS.HOP_FIELD,
  BUILDINGS.VINEYARD,
  BUILDINGS.COCOA_FIELD,
]);

/**
 * Deterministic archipelago-wide dynamic event & market-price coordinator.
 */
export class WorldEventManager {
  activeId: WorldEventId | null = null;
  startedTick = 0;
  endsTick = 0;
  nextCheckTick = 95 * TICK_RATE;
  lastEventId: WorldEventId | null = null;

  reset(): void {
    this.activeId = null;
    this.startedTick = 0;
    this.endsTick = 0;
    this.nextCheckTick = 95 * TICK_RATE;
    this.lastEventId = null;
  }

  step(tick: number, prng: SeededPRNG): { changed: boolean; started?: WorldEventDef; ended?: WorldEventDef } {
    if (this.activeId !== null) {
      if (tick >= this.endsTick) {
        const ended = WORLD_EVENT_DEFS[this.activeId];
        this.lastEventId = this.activeId;
        this.activeId = null;
        this.nextCheckTick = tick + (75 + Math.floor(prng.next() * 45)) * TICK_RATE;
        return { changed: true, ended };
      }
      return { changed: tick % 32 === 0 };
    }

    if (tick >= this.nextCheckTick) {
      const candidates = ALL_WORLD_EVENT_IDS.filter((id) => id !== this.lastEventId);
      const picked = candidates[Math.floor(prng.next() * candidates.length)] ?? 'spice_boom';
      const def = WORLD_EVENT_DEFS[picked];
      this.activeId = picked;
      this.startedTick = tick;
      this.endsTick = tick + def.durationSec * TICK_RATE;
      return { changed: true, started: def };
    }

    return { changed: false };
  }

  getActiveView(tick: number): ActiveWorldEventView | null {
    if (!this.activeId) return null;
    const def = WORLD_EVENT_DEFS[this.activeId];
    return {
      id: def.id,
      icon: def.icon,
      titleDe: def.titleDe,
      shortEffectDe: def.shortEffectDe,
      descriptionDe: def.descriptionDe,
      severity: def.severity,
      remainingSec: Math.max(0, Math.ceil((this.endsTick - tick) / TICK_RATE)),
    };
  }

  getSellPriceMultiplier(resId: number): number {
    if (this.activeId === 'hanse_convoy') return 1.4;
    if (this.activeId === 'spice_boom' && LUXURY_RES_IDS.has(resId)) return 1.6;
    return 1.0;
  }

  getProductionSpeedMultiplier(buildingId: number): number {
    if (this.activeId === 'building_boom' && CONSTRUCTION_BUILDINGS.has(buildingId)) return 1.3;
    if (this.activeId === 'drought' && FARM_BUILDINGS.has(buildingId)) return 0.75;
    return 1.0;
  }

  getShipSpeedBonus(): number {
    return this.activeId === 'trade_winds' ? 1.2 : 1.0;
  }

  exportState(): SavedWorldEventState {
    return {
      activeId: this.activeId,
      startedTick: this.startedTick,
      endsTick: this.endsTick,
      nextCheckTick: this.nextCheckTick,
      lastEventId: this.lastEventId,
    };
  }

  importState(saved?: SavedWorldEventState): void {
    this.reset();
    if (!saved) return;
    this.activeId = saved.activeId && saved.activeId in WORLD_EVENT_DEFS ? saved.activeId : null;
    this.startedTick = saved.startedTick ?? 0;
    this.endsTick = saved.endsTick ?? 0;
    this.nextCheckTick = saved.nextCheckTick ?? 95 * TICK_RATE;
    this.lastEventId = saved.lastEventId && saved.lastEventId in WORLD_EVENT_DEFS ? saved.lastEventId : null;
  }
}
