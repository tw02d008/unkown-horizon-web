/**
 * Shared deterministic definitions for Paket 2 (Spieltiefe & Langzeitmotivation):
 * - Dynamic Wind physics & compass helpers
 * - Island Specializations
 * - Overseas Expeditions & permanent Captain / Island Items
 */

export interface WindState {
  /** Direction the wind blows TOWARD in world degrees (0=E, 90=S, 180=W, 270=N). */
  readonly angleDeg: number;
  /** Normalized wind strength in [0.35, 1.0]. */
  readonly strength: number;
  /** Short German compass label, e.g. "NO". */
  readonly compassDe: string;
  /** German intensity label, e.g. "Frische Brise". */
  readonly labelDe: string;
}

export interface SavedWindState {
  angleDeg: number;
  strength: number;
  nextShiftTick: number;
}

const COMPASS_POINTS_DE = ['O', 'SO', 'S', 'SW', 'W', 'NW', 'N', 'NO'] as const;

export function windAngleToCompassDe(angleDeg: number): string {
  const norm = ((angleDeg % 360) + 360) % 360;
  const idx = Math.round(norm / 45) % 8;
  return COMPASS_POINTS_DE[idx] ?? 'O';
}

export function windStrengthLabelDe(strength: number): string {
  if (strength >= 0.82) return 'Starker Wind';
  if (strength >= 0.58) return 'Frische Brise';
  return 'Leichte Brise';
}

/**
 * Computes ship sailing speed multiplier from ship heading vs wind direction.
 * Tailwind (aligned with wind): up to +20%; broad reach: ~+8%; dead headwind: down to -15%.
 */
export function computeWindShipSpeedMultiplier(
  shipFacingDeg: number,
  windAngleDeg: number,
  windStrength: number,
): number {
  const s = Math.max(0, Math.min(1, windStrength));
  const diffRad = (((shipFacingDeg - windAngleDeg) % 360) * Math.PI) / 180;
  const cos = Math.cos(diffRad); // +1 = pure tailwind, -1 = pure headwind
  const delta = cos >= 0 ? cos * 0.2 * s : cos * 0.15 * s;
  return Math.max(0.82, Math.min(1.22, 1 + delta));
}

export type IslandSpecializationId = 'none' | 'granary' | 'trade_hub' | 'shipyard' | 'fortress';

export interface IslandSpecializationDef {
  readonly id: IslandSpecializationId;
  readonly icon: string;
  readonly nameDe: string;
  readonly shortEffectDe: string;
  readonly descriptionDe: string;
  readonly costGold: number;
}

export const ISLAND_SPECIALIZATIONS: readonly IslandSpecializationDef[] = [
  {
    id: 'none',
    icon: '🏝',
    nameDe: 'Standard',
    shortEffectDe: 'Ausgewogene Siedlung',
    descriptionDe: 'Keine spezielle Ausrichtung (kostenlos zurücksetzbar).',
    costGold: 0,
  },
  {
    id: 'granary',
    icon: '🌾',
    nameDe: 'Kornkammer',
    shortEffectDe: '+25% Nahrung & Farmen',
    descriptionDe: 'Farmen, Felder, Fischer, Jäger, Mühlen & Bäckereien produzieren 25% schneller.',
    costGold: 400,
  },
  {
    id: 'trade_hub',
    icon: '⚖',
    nameDe: 'Handelshafen',
    shortEffectDe: '+25% Handelsgold · +35% Lager',
    descriptionDe: 'Erhöht die Lagerkapazität um 35% und steigert Handelserlöse am Kontor um 25%.',
    costGold: 400,
  },
  {
    id: 'shipyard',
    icon: '⚓',
    nameDe: 'Werftinsel',
    shortEffectDe: '-25% Schiffskosten · +60% Reparatur',
    descriptionDe: 'Schiffe kosten 25% weniger Gold & Bretter und reparieren an dieser Küste 60% schneller.',
    costGold: 400,
  },
  {
    id: 'fortress',
    icon: '🏰',
    nameDe: 'Festungsinsel',
    shortEffectDe: '+30% Gebäude-TP · +25% Turmschaden',
    descriptionDe: 'Neue Gebäude erhalten +30% Strukturpunkte und Kanonentürme/Küstenbatterien verursachen +25% Schaden.',
    costGold: 400,
  },
];

export const ISLAND_SPEC_BY_ID: Record<IslandSpecializationId, IslandSpecializationDef> = {
  none: ISLAND_SPECIALIZATIONS[0]!,
  granary: ISLAND_SPECIALIZATIONS[1]!,
  trade_hub: ISLAND_SPECIALIZATIONS[2]!,
  shipyard: ISLAND_SPECIALIZATIONS[3]!,
  fortress: ISLAND_SPECIALIZATIONS[4]!,
};

export type ExpansionItemScope = 'ship' | 'island';

export type ShipItemId = 'copper_sheathing' | 'reinforced_hull' | 'cannon_master' | 'cargo_sails';
export type IslandItemId = 'master_baker' | 'guild_tools' | 'fertile_compost' | 'trade_charter';
export type ExpansionItemId = ShipItemId | IslandItemId;

export interface ExpansionItemDef {
  readonly id: ExpansionItemId;
  readonly scope: ExpansionItemScope;
  readonly icon: string;
  readonly nameDe: string;
  readonly shortBonusDe: string;
  readonly descriptionDe: string;
  readonly rarity: 'rare' | 'epic';
}

export const EXPANSION_ITEMS: readonly ExpansionItemDef[] = [
  {
    id: 'copper_sheathing',
    scope: 'ship',
    icon: '🧭',
    nameDe: 'Kupferbeschlag',
    shortBonusDe: '+22% Segeltempo',
    descriptionDe: 'Glättet den Schiffsrumpf und erhöht die Reisegeschwindigkeit dauerhaft um 22%.',
    rarity: 'rare',
  },
  {
    id: 'reinforced_hull',
    scope: 'ship',
    icon: '🛡',
    nameDe: 'Eichen-Panzerung',
    shortBonusDe: '+35% max. TP',
    descriptionDe: 'Verstärkt die Planken des Schiffs und erhöht seine maximalen Trefferpunkte um 35%.',
    rarity: 'rare',
  },
  {
    id: 'cannon_master',
    scope: 'ship',
    icon: '💣',
    nameDe: 'Kanonenmeister',
    shortBonusDe: '+25% Kanonenschaden',
    descriptionDe: 'Erfahrener Geschützmeister an Bord: +25% Schaden bei allen Breitseiten.',
    rarity: 'epic',
  },
  {
    id: 'cargo_sails',
    scope: 'ship',
    icon: '📦',
    nameDe: 'Handelssegel & Stauraum',
    shortBonusDe: '+45 t Laderaum',
    descriptionDe: 'Optimiert den Frachtraum des Schiffs für +45 t zusätzliche Ladekapazität.',
    rarity: 'rare',
  },
  {
    id: 'master_baker',
    scope: 'island',
    icon: '⚙',
    nameDe: 'Meistergilde-Brief',
    shortBonusDe: '+25% Produktion',
    descriptionDe: 'Steigert die Produktionsgeschwindigkeit aller Werkstätten und Betriebe auf dieser Insel um 25%.',
    rarity: 'epic',
  },
  {
    id: 'guild_tools',
    scope: 'island',
    icon: '🪙',
    nameDe: 'Schatzmeister-Siegel',
    shortBonusDe: '-20% Gebäudeunterhalt',
    descriptionDe: 'Reduziert die laufenden Unterhaltskosten aller Gebäude auf dieser Insel um 20%.',
    rarity: 'rare',
  },
  {
    id: 'fertile_compost',
    scope: 'island',
    icon: '🌱',
    nameDe: 'Königlicher Saatgut-Segen',
    shortBonusDe: '+25% Farm- & Feldertrag',
    descriptionDe: 'Beschleunigt Farmen, Felder, Fischer und Holzfäller auf dieser Insel um 25%.',
    rarity: 'rare',
  },
  {
    id: 'trade_charter',
    scope: 'island',
    icon: '📜',
    nameDe: 'Hanse-Handelsprivileg',
    shortBonusDe: '+20% Handel · +20% Lager',
    descriptionDe: 'Erhöht die Insel-Lagerkapazität um 20% und die Verkaufserlöse um 20%.',
    rarity: 'epic',
  },
];

export const EXPANSION_ITEM_BY_ID: Record<ExpansionItemId, ExpansionItemDef> = Object.fromEntries(
  EXPANSION_ITEMS.map((item) => [item.id, item]),
) as Record<ExpansionItemId, ExpansionItemDef>;

export function isShipItemId(id: string | null | undefined): id is ShipItemId {
  return (
    id === 'copper_sheathing' ||
    id === 'reinforced_hull' ||
    id === 'cannon_master' ||
    id === 'cargo_sails'
  );
}

export function isIslandItemId(id: string | null | undefined): id is IslandItemId {
  return (
    id === 'master_baker' ||
    id === 'guild_tools' ||
    id === 'fertile_compost' ||
    id === 'trade_charter'
  );
}

export interface OwnedItemEntry {
  readonly itemId: ExpansionItemId;
  readonly count: number;
}

export type ExpeditionKind = 'treasure' | 'spice_route' | 'privateer';

export interface ExpeditionDef {
  readonly kind: ExpeditionKind;
  readonly icon: string;
  readonly nameDe: string;
  readonly shortDescDe: string;
  readonly costGold: number;
  readonly durationSec: number;
  readonly rewardGoldMin: number;
  readonly rewardGoldMax: number;
  readonly preferredScope: ExpansionItemScope | 'any';
}

export const EXPEDITION_DEFS: Record<ExpeditionKind, ExpeditionDef> = {
  treasure: {
    kind: 'treasure',
    icon: '🗺',
    nameDe: 'Schatzsuche',
    shortDescDe: 'Unbekannte Riffe erkunden · hohe Item-Chance',
    costGold: 250,
    durationSec: 55,
    rewardGoldMin: 420,
    rewardGoldMax: 740,
    preferredScope: 'any',
  },
  spice_route: {
    kind: 'spice_route',
    icon: '🌶',
    nameDe: 'Gewürzroute',
    shortDescDe: 'Fernhandel mit dem Orient · sichere Insel-Items',
    costGold: 200,
    durationSec: 45,
    rewardGoldMin: 440,
    rewardGoldMax: 660,
    preferredScope: 'island',
  },
  privateer: {
    kind: 'privateer',
    icon: '🏴‍☠️',
    nameDe: 'Kaperfahrt',
    shortDescDe: 'Piratenverstecke ausheben · Schiffs-Ausrüstung & viel Gold',
    costGold: 300,
    durationSec: 65,
    rewardGoldMin: 580,
    rewardGoldMax: 940,
    preferredScope: 'ship',
  },
};

export interface ExpeditionDilemmaView {
  readonly titleDe: string;
  readonly promptDe: string;
  readonly choice0Label: string;
  readonly choice1Label: string;
}

export interface ActiveExpeditionView {
  readonly id: number;
  readonly ownerId: number;
  readonly shipId: number;
  readonly shipName: string;
  readonly kind: ExpeditionKind;
  readonly progress: number;
  readonly remainingSec: number;
  readonly dilemma: ExpeditionDilemmaView | null;
  readonly bonusGoldAccum: number;
}

export interface SavedExpeditionRecord {
  id: number;
  ownerId: number;
  shipId: number;
  shipName: string;
  kind: ExpeditionKind;
  startedTick: number;
  durationTicks: number;
  dilemmaTriggered: boolean;
  dilemmaResolved: boolean;
  dilemmaIndex: number;
  bonusGoldAccum: number;
  hullDamageOnReturn: number;
  guaranteedItem: boolean;
}

export interface SavedExpeditionManagerState {
  nextExpeditionId: number;
  active: SavedExpeditionRecord[];
  ownedItemsByOwner: Record<number, Partial<Record<ExpansionItemId, number>>>;
  islandItems: Record<number, ExpansionItemId>;
}
