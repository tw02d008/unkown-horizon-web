import { BUILDINGS, RES, TIER } from './constants';
import type { GameData } from './types';

export const TIER_NAMES_DE: readonly string[] = [
  'Matrosen',
  'Pioniere',
  'Siedler',
  'Bürger',
  'Kaufleute',
  'Aristokraten',
];

export const TIER_UNLOCK_HINTS_DE: Record<number, string> = {
  [TIER.PIONEERS]:
    'Erreiche Pioniere: Versorge Matrosen-Wohnhäuser mit Nahrung, Gemeinschaft (Kontor/Marktplatz) und 3 Brettern.',
  [TIER.SETTLERS]:
    'Erreiche Siedler: Versorge Pioniere mit Nahrung, Glaube/Schule/Textilien sowie 2 Brettern & 2 Ziegeln.',
  [TIER.CITIZENS]:
    'Erreiche Bürger: Versorge Siedler mit Dorfschule, Taverne/Salz/Tabakwaren sowie 2 Brettern & 2 Ziegeln.',
  [TIER.MERCHANTS]:
    'Erreiche Kaufleute: Versorge Bürger mit Badehaus, Luxusgütern sowie 1 Brett & 2 Ziegeln.',
  [TIER.ARISTOCRATS]:
    'Erreiche Aristokraten: Versorge Kaufleute mit Schule, Badehaus, Arzt & Süßwaren/Speisewürze.',
};

/**
 * Canonical unlock tier per player-buildable building, aligned with `BuildMenu` tabs.
 * Tier 0 (Matrosen) is always available from the start.
 */
export const BUILDING_UNLOCK_TIER: Record<number, number> = {
  // Tier 0: Matrosen (Sailors)
  [BUILDINGS.WAREHOUSE]: TIER.SAILORS,
  [BUILDINGS.STORAGE]: TIER.SAILORS,
  [BUILDINGS.MAIN_SQUARE]: TIER.SAILORS,
  [BUILDINGS.TRAIL]: TIER.SAILORS,
  [BUILDINGS.RESIDENTIAL]: TIER.SAILORS,
  [BUILDINGS.LUMBERJACK]: TIER.SAILORS,
  [BUILDINGS.FORESTER]: TIER.SAILORS,
  [BUILDINGS.FISHER]: TIER.SAILORS,
  [BUILDINGS.HUNTER]: TIER.SAILORS,
  [BUILDINGS.PAVILION]: TIER.SAILORS,
  [BUILDINGS.LOOKOUT]: TIER.SAILORS,
  [BUILDINGS.SIGNAL_FIRE]: TIER.SAILORS,
  [BUILDINGS.BOAT_BUILDER]: TIER.SAILORS,

  // Tier 1: Pioniere (Pioneers)
  [BUILDINGS.VILLAGE_SCHOOL]: TIER.PIONEERS,
  [BUILDINGS.FIRE_STATION]: TIER.PIONEERS,
  [BUILDINGS.WOODEN_TOWER]: TIER.PIONEERS,
  [BUILDINGS.BARRIER]: TIER.PIONEERS,
  [BUILDINGS.CLAY_PIT]: TIER.PIONEERS,
  [BUILDINGS.BRICKYARD]: TIER.PIONEERS,
  [BUILDINGS.FARM]: TIER.PIONEERS,
  [BUILDINGS.PASTURE]: TIER.PIONEERS,
  [BUILDINGS.WEAVER]: TIER.PIONEERS,
  [BUILDINGS.POTATO_FIELD]: TIER.PIONEERS,
  [BUILDINGS.SUGARCANE_FIELD]: TIER.PIONEERS,
  [BUILDINGS.DISTILLERY]: TIER.PIONEERS,

  // Tier 2: Siedler (Settlers)
  [BUILDINGS.DOCTOR]: TIER.SETTLERS,
  [BUILDINGS.TAVERN]: TIER.SETTLERS,
  [BUILDINGS.MINE]: TIER.SETTLERS,
  [BUILDINGS.CHARCOAL_BURNER]: TIER.SETTLERS,
  [BUILDINGS.SMELTERY]: TIER.SETTLERS,
  [BUILDINGS.TOOLMAKER]: TIER.SETTLERS,
  [BUILDINGS.SALT_PONDS]: TIER.SETTLERS,
  [BUILDINGS.TOBACCO_FIELD]: TIER.SETTLERS,
  [BUILDINGS.TOBACCONIST]: TIER.SETTLERS,
  [BUILDINGS.CATTLE_RUN]: TIER.SETTLERS,
  [BUILDINGS.PIGSTY]: TIER.SETTLERS,
  [BUILDINGS.BUTCHERY]: TIER.SETTLERS,
  [BUILDINGS.HERBARY]: TIER.SETTLERS,
  [BUILDINGS.SPICE_FIELD]: TIER.SETTLERS,
  [BUILDINGS.BLENDER]: TIER.SETTLERS,
  [BUILDINGS.WEAPONSMITH]: TIER.SETTLERS,
  [BUILDINGS.BARRACKS]: TIER.SETTLERS,
  [BUILDINGS.GRAVEL_PATH]: TIER.SETTLERS,
  [BUILDINGS.COASTAL_BATTERY]: TIER.SETTLERS,

  // Tier 3: Bürger (Citizens)
  [BUILDINGS.STONE_PIT]: TIER.CITIZENS,
  [BUILDINGS.STONEMASON]: TIER.CITIZENS,
  [BUILDINGS.CANNON_FOUNDRY]: TIER.CITIZENS,
  [BUILDINGS.CORN_FIELD]: TIER.CITIZENS,
  [BUILDINGS.WINDMILL]: TIER.CITIZENS,
  [BUILDINGS.BAKERY]: TIER.CITIZENS,
  [BUILDINGS.HOP_FIELD]: TIER.CITIZENS,
  [BUILDINGS.BREWERY]: TIER.CITIZENS,
  [BUILDINGS.PUBLIC_BATH]: TIER.CITIZENS,
  [BUILDINGS.SALINE]: TIER.CITIZENS,
  [BUILDINGS.MONUMENT]: TIER.CITIZENS,

  // Tier 4: Kaufleute (Merchants)
  [BUILDINGS.VINEYARD]: TIER.MERCHANTS,
  [BUILDINGS.WINERY]: TIER.MERCHANTS,
  [BUILDINGS.COCOA_FIELD]: TIER.MERCHANTS,
  [BUILDINGS.ALVEARIES]: TIER.MERCHANTS,
  [BUILDINGS.PASTRY_SHOP]: TIER.MERCHANTS,
};

export function getRequiredBuildingTier(buildingId: number, gameData?: GameData): number {
  const mapped = BUILDING_UNLOCK_TIER[buildingId];
  if (mapped !== undefined) return mapped;
  return Math.max(0, Math.min(TIER.ARISTOCRATS, gameData?.buildings[buildingId]?.tier ?? 0));
}

export function getTierNameDe(tier: number): string {
  return TIER_NAMES_DE[tier] ?? `Stufe ${tier}`;
}

export interface ProductionChainStep {
  readonly buildingId?: number;
  readonly label: string;
}

export interface ProductionChainDef {
  readonly id: string;
  readonly tier: number;
  readonly outputResId: number;
  readonly outputLabel: string;
  readonly steps: readonly ProductionChainStep[];
  readonly note?: string;
}

export const PRODUCTION_CHAINS: readonly ProductionChainDef[] = [
  // Tier 0: Matrosen
  {
    id: 'boards',
    tier: TIER.SAILORS,
    outputResId: RES.BOARDS,
    outputLabel: 'Bretter',
    steps: [
      { buildingId: BUILDINGS.FORESTER, label: 'Förster (pflanzt Bäume)' },
      { buildingId: BUILDINGS.LUMBERJACK, label: 'Holzfäller' },
    ],
    note: 'Grundbaustoff für Häuser, Betriebe & Schiffe — Förster hält den Wald nachhaltig',
  },
  {
    id: 'food-fish',
    tier: TIER.SAILORS,
    outputResId: RES.FOOD,
    outputLabel: 'Nahrung (Fisch)',
    steps: [
      { label: 'Küste' },
      { buildingId: BUILDINGS.FISHER, label: 'Fischer' },
    ],
    note: 'Jedes Wohnhaus verbraucht 1,0 Nahrung/Min',
  },
  {
    id: 'food-hunt',
    tier: TIER.SAILORS,
    outputResId: RES.FOOD,
    outputLabel: 'Nahrung (Wild)',
    steps: [
      { label: 'Wald' },
      { buildingId: BUILDINGS.HUNTER, label: 'Jäger' },
    ],
  },
  // Tier 1: Pioniere
  {
    id: 'bricks',
    tier: TIER.PIONEERS,
    outputResId: RES.BRICKS,
    outputLabel: 'Ziegel',
    steps: [
      { buildingId: BUILDINGS.CLAY_PIT, label: 'Lehmgrube' },
      { buildingId: BUILDINGS.BRICKYARD, label: 'Ziegelei' },
    ],
    note: 'Lehmgrube direkt auf Lehmvorkommen bauen',
  },
  {
    id: 'textile',
    tier: TIER.PIONEERS,
    outputResId: RES.TEXTILE,
    outputLabel: 'Textilien',
    steps: [
      { buildingId: BUILDINGS.PASTURE, label: 'Schafsweide' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.WEAVER, label: 'Weber' },
    ],
    note: 'Bedarf: 0,5/Min je Pionier+ Haus',
  },
  {
    id: 'food-potato',
    tier: TIER.PIONEERS,
    outputResId: RES.FOOD,
    outputLabel: 'Nahrung (Kartoffeln)',
    steps: [
      { buildingId: BUILDINGS.POTATO_FIELD, label: 'Kartoffelfeld' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
    ],
  },
  {
    id: 'liquor',
    tier: TIER.PIONEERS,
    outputResId: RES.LIQUOR,
    outputLabel: 'Spirituosen',
    steps: [
      { buildingId: BUILDINGS.SUGARCANE_FIELD, label: 'Zuckerrohr' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.DISTILLERY, label: 'Brennerei' },
    ],
    note: 'Beliefert Tavernen für Geselligkeit',
  },
  // Tier 2: Siedler
  {
    id: 'tools',
    tier: TIER.SETTLERS,
    outputResId: RES.TOOLS,
    outputLabel: 'Werkzeug',
    steps: [
      { buildingId: BUILDINGS.MINE, label: 'Eisenmine' },
      { buildingId: BUILDINGS.CHARCOAL_BURNER, label: 'Köhlerei' },
      { buildingId: BUILDINGS.SMELTERY, label: 'Schmelze' },
      { buildingId: BUILDINGS.TOOLMAKER, label: 'Werkzeugschm.' },
    ],
    note: 'Mine auf Berg; Köhlerei braucht Bretter',
  },
  {
    id: 'salt',
    tier: TIER.SETTLERS,
    outputResId: RES.SALT,
    outputLabel: 'Salz',
    steps: [
      { label: 'Küste' },
      { buildingId: BUILDINGS.SALT_PONDS, label: 'Salzgarten' },
    ],
    note: 'Bedarf: 0,5/Min je Siedler+ Haus',
  },
  {
    id: 'tobacco',
    tier: TIER.SETTLERS,
    outputResId: RES.TOBACCO_PRODUCTS,
    outputLabel: 'Tabakwaren',
    steps: [
      { buildingId: BUILDINGS.TOBACCO_FIELD, label: 'Tabakfeld' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.TOBACCONIST, label: 'Tabakdreher' },
    ],
    note: 'Bedarf: 0,5/Min je Siedler+ Haus',
  },
  {
    id: 'food-meat',
    tier: TIER.SETTLERS,
    outputResId: RES.FOOD,
    outputLabel: 'Nahrung (Fleisch)',
    steps: [
      { buildingId: BUILDINGS.CATTLE_RUN, label: 'Rinderweide' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.BUTCHERY, label: 'Fleischerei' },
    ],
  },
  {
    id: 'herbs',
    tier: TIER.SETTLERS,
    outputResId: RES.MEDICAL_HERBS,
    outputLabel: 'Heilkräuter',
    steps: [
      { buildingId: BUILDINGS.HERBARY, label: 'Kräutergarten' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.DOCTOR, label: 'Arzt' },
    ],
    note: 'Heilt Pest-Ausbrüche in Wohnhäusern',
  },
  {
    id: 'condiments',
    tier: TIER.SETTLERS,
    outputResId: RES.CONDIMENTS,
    outputLabel: 'Speisewürze',
    steps: [
      { buildingId: BUILDINGS.SPICE_FIELD, label: 'Gewürzfeld' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.BLENDER, label: 'Gewürzmischer' },
    ],
    note: 'Bedarf: 0,5/Min je Bürger+ Haus',
  },
  {
    id: 'swords',
    tier: TIER.SETTLERS,
    outputResId: RES.SWORD,
    outputLabel: 'Schwerter',
    steps: [
      { buildingId: BUILDINGS.SMELTERY, label: 'Schmelze' },
      { buildingId: BUILDINGS.WEAPONSMITH, label: 'Waffenschm.' },
      { buildingId: BUILDINGS.BARRACKS, label: 'Kaserne' },
    ],
  },
  // Tier 3: Bürger & Kaufleute
  {
    id: 'food-bread',
    tier: TIER.CITIZENS,
    outputResId: RES.FOOD,
    outputLabel: 'Nahrung (Brot)',
    steps: [
      { buildingId: BUILDINGS.CORN_FIELD, label: 'Kornfeld' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.WINDMILL, label: 'Windmühle' },
      { buildingId: BUILDINGS.BAKERY, label: 'Bäckerei' },
    ],
  },
  {
    id: 'cannons',
    tier: TIER.CITIZENS,
    outputResId: RES.CANNON,
    outputLabel: 'Kanonen',
    steps: [
      { buildingId: BUILDINGS.SMELTERY, label: 'Schmelze' },
      { buildingId: BUILDINGS.CHARCOAL_BURNER, label: 'Köhlerei' },
      { buildingId: BUILDINGS.CANNON_FOUNDRY, label: 'Kanonengieß.' },
    ],
  },
  {
    id: 'beer',
    tier: TIER.CITIZENS,
    outputResId: RES.BEER,
    outputLabel: 'Bier',
    steps: [
      { buildingId: BUILDINGS.HOP_FIELD, label: 'Hopfenfeld' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.BREWERY, label: 'Brauerei' },
    ],
  },
  // Tier 4: Kaufleute (Merchants)
  {
    id: 'confectionery',
    tier: TIER.MERCHANTS,
    outputResId: RES.CONFECTIONERY,
    outputLabel: 'Süßwaren',
    steps: [
      { buildingId: BUILDINGS.COCOA_FIELD, label: 'Kakaofeld' },
      { buildingId: BUILDINGS.ALVEARIES, label: 'Imkerei' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.PASTRY_SHOP, label: 'Konditorei' },
    ],
    note: 'Bedarf: 0,5/Min je Kaufleute+ Haus · Voraussetzung für Aristokraten',
  },
  {
    id: 'wine',
    tier: TIER.MERCHANTS,
    outputResId: RES.GRAPES,
    outputLabel: 'Wein & Trauben',
    steps: [
      { buildingId: BUILDINGS.VINEYARD, label: 'Weinberg' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.WINERY, label: 'Kelterei' },
    ],
    note: 'Edle Luxusgüter für Kaufleute & Aristokraten',
  },
];

export type BuildingRadiusKind = 'territory' | 'harvest' | 'service' | 'combat';

export interface BuildingRadiusInfo {
  readonly radius: number;
  readonly kind: BuildingRadiusKind;
  readonly color: number;
  readonly label: string;
}

const TERRITORY_RADIUS_IDS = new Set<number>([
  BUILDINGS.WAREHOUSE,
  BUILDINGS.STORAGE,
  BUILDINGS.LOOKOUT,
]);

const HARVEST_RADIUS_IDS = new Set<number>([
  BUILDINGS.LUMBERJACK,
  BUILDINGS.FORESTER,
  BUILDINGS.FARM,
]);

const SERVICE_RADIUS_IDS = new Set<number>([
  BUILDINGS.MAIN_SQUARE,
  BUILDINGS.PAVILION,
  BUILDINGS.VILLAGE_SCHOOL,
  BUILDINGS.TAVERN,
  BUILDINGS.PUBLIC_BATH,
  BUILDINGS.FIRE_STATION,
  BUILDINGS.DOCTOR,
  BUILDINGS.MONUMENT,
]);

const ROAD_PROCESSOR_IDS = new Set<number>([
  BUILDINGS.WEAVER,
  BUILDINGS.BRICKYARD,
  BUILDINGS.DISTILLERY,
  BUILDINGS.CHARCOAL_BURNER,
  BUILDINGS.SMELTERY,
  BUILDINGS.TOOLMAKER,
  BUILDINGS.TOBACCONIST,
  BUILDINGS.BUTCHERY,
  BUILDINGS.BLENDER,
  BUILDINGS.WEAPONSMITH,
  BUILDINGS.CANNON_FOUNDRY,
  BUILDINGS.WINDMILL,
  BUILDINGS.BAKERY,
  BUILDINGS.BREWERY,
  BUILDINGS.WINERY,
  BUILDINGS.PASTRY_SHOP,
  BUILDINGS.STONEMASON,
  BUILDINGS.SALINE,
]);

/**
 * Returns the effective visual radius & meaning ONLY for buildings whose radius actively
 * governs territory claims, direct field/tree harvesting, residential coverage, or tower combat.
 * Road-fed processors (e.g. Weaver, Brickyard, Smeltery) return `null` so no misleading circle is drawn.
 */
export function getBuildingRadiusInfo(buildingId: number, gameData?: GameData): BuildingRadiusInfo | null {
  const rawRad = gameData?.buildings[buildingId]?.radius ?? 0;

  if (TERRITORY_RADIUS_IDS.has(buildingId)) {
    const r = rawRad > 0 ? rawRad : buildingId === BUILDINGS.WAREHOUSE ? 24 : 18;
    const label =
      buildingId === BUILDINGS.LOOKOUT
        ? 'Gebietsradius (erweitert Siedlungsbereich)'
        : 'Gebiets- & Abholradius (Siedlungsbereich + Marktkarren)';
    return { radius: r, kind: 'territory', color: 0xf4d35e, label };
  }

  if (HARVEST_RADIUS_IDS.has(buildingId)) {
    const r =
      buildingId === BUILDINGS.LUMBERJACK
        ? Math.max(5, rawRad)
        : buildingId === BUILDINGS.FORESTER
          ? Math.max(7, rawRad)
          : Math.max(6.5, rawRad + 4);
    const label =
      buildingId === BUILDINGS.LUMBERJACK
        ? 'Holzfäller-Radius (fällt Bäume direkt im Kreis)'
        : buildingId === BUILDINGS.FORESTER
          ? 'Forst-Radius (pflanzt neue Bäume im Kreis)'
          : 'Ernte-Radius (erntet Felder & Weiden im Kreis direkt ab)';
    return { radius: r, kind: 'harvest', color: buildingId === BUILDINGS.FORESTER ? 0x22c55e : 0x4ade80, label };
  }

  if (SERVICE_RADIUS_IDS.has(buildingId)) {
    const r =
      buildingId === BUILDINGS.MAIN_SQUARE || buildingId === BUILDINGS.MONUMENT
        ? 18
        : buildingId === BUILDINGS.PAVILION
          ? 15
          : buildingId === BUILDINGS.VILLAGE_SCHOOL ||
              buildingId === BUILDINGS.TAVERN ||
              buildingId === BUILDINGS.PUBLIC_BATH
            ? 16
            : (rawRad > 0 ? rawRad : 12) + 2;
    const label =
      buildingId === BUILDINGS.FIRE_STATION
        ? 'Einsatzradius (löscht Brände im Kreis)'
        : buildingId === BUILDINGS.DOCTOR
          ? 'Einsatzradius (heilt Pest mit Heilkräutern im Kreis)'
          : buildingId === BUILDINGS.MAIN_SQUARE
            ? 'Versorgungs- & Abholradius (Gemeinschaft + 2 Marktkarren)'
            : buildingId === BUILDINGS.MONUMENT
              ? 'Monument-Aura (+10 bis +25 Zufriedenheit inselweit & Metropol-Sieg)'
              : 'Versorgungsradius (deckt Bedürfnis der Wohnhäuser im Kreis)';
    return { radius: r, kind: 'service', color: buildingId === BUILDINGS.MONUMENT ? 0xf59e0b : 0x38bdf8, label };
  }

  if (buildingId === BUILDINGS.WOODEN_TOWER) {
    return {
      radius: 9,
      kind: 'combat',
      color: 0xf87171,
      label: 'Kanonen-Reichweite (beschießt feindliche Schiffe im Kreis)',
    };
  }

  if (buildingId === BUILDINGS.COASTAL_BATTERY) {
    return {
      radius: 11.5,
      kind: 'combat',
      color: 0xef4444,
      label: 'Schwere Küstenartillerie (11,5 Felder Reichweite · 36 Schaden gegen feindliche Schiffe)',
    };
  }

  return null;
}

export function getBuildingTransportHint(buildingId: number, gameData?: GameData): string | null {
  const radInfo = getBuildingRadiusInfo(buildingId, gameData);
  if (radInfo) return radInfo.label;
  if (ROAD_PROCESSOR_IDS.has(buildingId)) {
    return 'Straßenbetrieb: Holt Rohstoffe über die Straße vom Kontor/Lagerzelt/Marktplatz.';
  }
  if (buildingId === BUILDINGS.RESIDENTIAL) {
    return 'Benötigt Straße zum Kontor/Marktplatz (Nahrung & Güter) + Gemeinschaft im Umkreis.';
  }
  return null;
}

export type FertilityKey =
  | 'potatoes'
  | 'sugarcane'
  | 'tobacco'
  | 'spices'
  | 'herbs'
  | 'corn'
  | 'hops'
  | 'grapes'
  | 'cocoa';

export const ALL_FERTILITIES: readonly FertilityKey[] = [
  'potatoes',
  'sugarcane',
  'tobacco',
  'spices',
  'herbs',
  'corn',
  'hops',
  'grapes',
  'cocoa',
];

export const FERTILITY_LABELS_DE: Record<FertilityKey, string> = {
  potatoes: 'Kartoffeln',
  sugarcane: 'Zuckerrohr',
  tobacco: 'Tabak',
  spices: 'Gewürze',
  herbs: 'Heilkräuter',
  corn: 'Getreide',
  hops: 'Hopfen',
  grapes: 'Wein',
  cocoa: 'Kakao',
};

export const FERTILITY_ICONS: Record<FertilityKey, string> = {
  potatoes: '🥔',
  sugarcane: '🎋',
  tobacco: '🌿',
  spices: '🌶',
  herbs: '🌼',
  corn: '🌾',
  hops: '🍺',
  grapes: '🍇',
  cocoa: '🍫',
};

export const BUILDING_REQUIRED_FERTILITY: Record<number, FertilityKey> = {
  [BUILDINGS.POTATO_FIELD]: 'potatoes',
  [BUILDINGS.SUGARCANE_FIELD]: 'sugarcane',
  [BUILDINGS.TOBACCO_FIELD]: 'tobacco',
  [BUILDINGS.SPICE_FIELD]: 'spices',
  [BUILDINGS.HERBARY]: 'herbs',
  [BUILDINGS.CORN_FIELD]: 'corn',
  [BUILDINGS.HOP_FIELD]: 'hops',
  [BUILDINGS.VINEYARD]: 'grapes',
  [BUILDINGS.COCOA_FIELD]: 'cocoa',
};

export function getRequiredFertilityForBuilding(buildingId: number): FertilityKey | null {
  return BUILDING_REQUIRED_FERTILITY[buildingId] ?? null;
}

function deterministicHash(seed: number, salt: number): number {
  let h = (Math.imul(seed | 0, 1597334677) ^ Math.imul(salt | 0, 3812015801)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Deterministically assigns crop fertilities per island so multi-island maps encourage
 * colonization & inter-island trade while guaranteeing every crop exists on the map.
 * Single-island maps receive all fertilities so no scenario or map can soft-lock.
 */
export function computeIslandFertilities(
  islandIds: readonly number[],
  seed: number,
  grantAll = false,
): Record<number, FertilityKey[]> {
  const result: Record<number, FertilityKey[]> = {};
  if (islandIds.length === 0) return result;
  if (grantAll || islandIds.length <= 1) {
    for (const id of islandIds) {
      result[id] = [...ALL_FERTILITIES];
    }
    return result;
  }

  // Starting island always gets early staples (potatoes + sugarcane) + 2 rotating mid crops
  const midAndLate: FertilityKey[] = ['tobacco', 'spices', 'herbs', 'corn', 'hops', 'grapes', 'cocoa'];
  const startId = islandIds[0]!;
  const startSet = new Set<FertilityKey>(['potatoes', 'sugarcane']);
  const startPick1 = midAndLate[deterministicHash(seed, startId * 17 + 3) % 3]!; // tobacco/spices/herbs
  const startPick2 = midAndLate[3 + (deterministicHash(seed, startId * 31 + 7) % 4)]!; // corn/hops/grapes/cocoa
  startSet.add(startPick1);
  startSet.add(startPick2);
  result[startId] = [...startSet];

  // Remaining islands divide remaining fertilities cleanly while also getting staples
  const missing = ALL_FERTILITIES.filter((f) => !startSet.has(f));
  const otherIds = islandIds.slice(1);
  const perIslandSets = new Map<number, Set<FertilityKey>>();
  for (const id of otherIds) {
    const s = new Set<FertilityKey>();
    // Every expansion island gets 1 early staple + assigned unique fertilities
    const staple: FertilityKey = deterministicHash(seed, id * 13 + 5) % 2 === 0 ? 'potatoes' : 'sugarcane';
    s.add(staple);
    perIslandSets.set(id, s);
  }

  // Round-robin all missing fertilities across expansion islands so 100% of crops exist on the map
  for (let i = 0; i < missing.length; i++) {
    const fert = missing[i]!;
    const targetId = otherIds[i % otherIds.length]!;
    perIslandSets.get(targetId)!.add(fert);
  }

  // Top up each expansion island to 4 fertilities for rich variety
  for (const id of otherIds) {
    const s = perIslandSets.get(id)!;
    let attempt = 0;
    while (s.size < 4 && attempt < 16) {
      const idx = deterministicHash(seed, id * 43 + attempt * 11 + 19) % ALL_FERTILITIES.length;
      s.add(ALL_FERTILITIES[idx]!);
      attempt++;
    }
    result[id] = [...s];
  }

  return result;
}

export interface BuildingUpgradeSpec {
  readonly nextLevel: number;
  readonly label: string;
  readonly costs: Record<number, number>;
  readonly benefitText: string;
  readonly extraStorageLimit: number;
  readonly extraMarketCarts: number;
  readonly convertsToBuildingId?: number;
  readonly requiredTier?: number;
}

/**
 * Returns upgrade spec for upgradable infrastructure buildings (Kontor, Lagerzelt, Marktplatz, Trampelpfad).
 * Returns `null` if already at max level or not upgradable via button.
 */
export function getBuildingUpgradeSpec(buildingId: number, currentLevel: number): BuildingUpgradeSpec | null {
  if (buildingId === BUILDINGS.WAREHOUSE) {
    if (currentLevel < 1) {
      return {
        nextLevel: 1,
        label: 'Kontor Stufe II',
        costs: { [RES.GOLD]: 180, [RES.BOARDS]: 4, [RES.BRICKS]: 3 },
        benefitText: '+50 Lagerlimit · +1 Marktkarren',
        extraStorageLimit: 50,
        extraMarketCarts: 1,
      };
    }
    if (currentLevel < 2) {
      return {
        nextLevel: 2,
        label: 'Kontor Stufe III',
        costs: { [RES.GOLD]: 360, [RES.BOARDS]: 6, [RES.BRICKS]: 6, [RES.TOOLS]: 3 },
        benefitText: '+80 Lagerlimit · +1 Marktkarren',
        extraStorageLimit: 80,
        extraMarketCarts: 1,
      };
    }
    if (currentLevel < 3) {
      return {
        nextLevel: 3,
        label: 'Handelsmetropole (Stufe IV)',
        costs: { [RES.GOLD]: 750, [RES.BOARDS]: 10, [RES.BRICKS]: 10, [RES.TOOLS]: 5 },
        benefitText: '+120 Lagerlimit · +1 Marktkarren (Aristokraten)',
        extraStorageLimit: 120,
        extraMarketCarts: 1,
        requiredTier: TIER.ARISTOCRATS,
      };
    }
    return null;
  }

  if (buildingId === BUILDINGS.STORAGE) {
    if (currentLevel < 1) {
      return {
        nextLevel: 1,
        label: 'Lagerzelt Stufe II',
        costs: { [RES.GOLD]: 120, [RES.BOARDS]: 3, [RES.BRICKS]: 2 },
        benefitText: '+40 Lagerlimit · +1 Marktkarren',
        extraStorageLimit: 40,
        extraMarketCarts: 1,
      };
    }
    if (currentLevel < 2) {
      return {
        nextLevel: 2,
        label: 'Lagerzelt Stufe III',
        costs: { [RES.GOLD]: 260, [RES.BOARDS]: 5, [RES.BRICKS]: 4, [RES.TOOLS]: 2 },
        benefitText: '+60 Lagerlimit · +1 Marktkarren',
        extraStorageLimit: 60,
        extraMarketCarts: 1,
      };
    }
    return null;
  }

  if (buildingId === BUILDINGS.MAIN_SQUARE) {
    if (currentLevel < 1) {
      return {
        nextLevel: 1,
        label: 'Marktplatz Stufe II',
        costs: { [RES.GOLD]: 180, [RES.BOARDS]: 4, [RES.BRICKS]: 3 },
        benefitText: '+25 Lagerlimit · +1 Marktkarren',
        extraStorageLimit: 25,
        extraMarketCarts: 1,
      };
    }
    if (currentLevel < 2) {
      return {
        nextLevel: 2,
        label: 'Prachtplatz (Stufe III)',
        costs: { [RES.GOLD]: 450, [RES.BOARDS]: 6, [RES.BRICKS]: 6, [RES.TOOLS]: 2 },
        benefitText: '+45 Lagerlimit · +1 Marktkarren (Kaufleute)',
        extraStorageLimit: 45,
        extraMarketCarts: 1,
        requiredTier: TIER.MERCHANTS,
      };
    }
    return null;
  }

  if (buildingId === BUILDINGS.TRAIL) {
    return {
      nextLevel: 1,
      label: 'Pflasterstraße',
      costs: { [RES.GOLD]: 8, [RES.BRICKS]: 1 },
      benefitText: '+40% Tempo für Karren & Träger',
      extraStorageLimit: 0,
      extraMarketCarts: 0,
      convertsToBuildingId: BUILDINGS.GRAVEL_PATH,
    };
  }

  if (buildingId === BUILDINGS.MONUMENT) {
    if (currentLevel < 1) {
      return {
        nextLevel: 1,
        label: 'Phase II: Kirchenschiff',
        costs: { [RES.GOLD]: 2200, [RES.BOARDS]: 10, [RES.BRICKS]: 20, [RES.TOOLS]: 12 },
        benefitText: '+10 Zufriedenheit inselweit (Bauabschnitt 2/4)',
        extraStorageLimit: 0,
        extraMarketCarts: 0,
      };
    }
    if (currentLevel < 2) {
      return {
        nextLevel: 2,
        label: 'Phase III: Türme & Kuppel',
        costs: { [RES.GOLD]: 3600, [RES.BRICKS]: 26, [RES.TOOLS]: 16, [RES.TEXTILE]: 12 },
        benefitText: '+18 Zufriedenheit inselweit (Bauabschnitt 3/4 · Kaufleute)',
        extraStorageLimit: 0,
        extraMarketCarts: 0,
        requiredTier: TIER.MERCHANTS,
      };
    }
    if (currentLevel < 3) {
      return {
        nextLevel: 3,
        label: 'Phase IV: Vollendung der Kathedrale',
        costs: { [RES.GOLD]: 5500, [RES.BRICKS]: 35, [RES.TOOLS]: 20, [RES.LIQUOR]: 15 },
        benefitText: '+25 Zufriedenheit inselweit · Erfüllt den Metropol-Sieg!',
        extraStorageLimit: 0,
        extraMarketCarts: 0,
        requiredTier: TIER.MERCHANTS,
      };
    }
    return null;
  }

  return null;
}

export function getHubCumulativeExtraStorage(buildingId: number, level: number): number {
  let bonus = 0;
  if (buildingId === BUILDINGS.WAREHOUSE) {
    if (level >= 1) bonus += 50;
    if (level >= 2) bonus += 80;
    if (level >= 3) bonus += 120;
  } else if (buildingId === BUILDINGS.STORAGE) {
    if (level >= 1) bonus += 40;
    if (level >= 2) bonus += 60;
  } else if (buildingId === BUILDINGS.MAIN_SQUARE) {
    if (level >= 1) bonus += 25;
    if (level >= 2) bonus += 45;
  }
  return bonus;
}

export function getHubExtraMarketCarts(buildingId: number, level: number): number {
  if (buildingId === BUILDINGS.WAREHOUSE) {
    return Math.max(0, Math.min(3, level));
  }
  if (buildingId === BUILDINGS.STORAGE) {
    return Math.max(0, Math.min(2, level));
  }
  if (buildingId === BUILDINGS.MAIN_SQUARE) {
    return Math.max(0, Math.min(2, level));
  }
  return 0;
}
