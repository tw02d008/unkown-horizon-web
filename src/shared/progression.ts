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

  // Tier 3: Bürger & Kaufleute (Citizens & Merchants)
  [BUILDINGS.STONE_PIT]: TIER.CITIZENS,
  [BUILDINGS.STONEMASON]: TIER.CITIZENS,
  [BUILDINGS.CANNON_FOUNDRY]: TIER.CITIZENS,
  [BUILDINGS.CORN_FIELD]: TIER.CITIZENS,
  [BUILDINGS.WINDMILL]: TIER.CITIZENS,
  [BUILDINGS.BAKERY]: TIER.CITIZENS,
  [BUILDINGS.HOP_FIELD]: TIER.CITIZENS,
  [BUILDINGS.BREWERY]: TIER.CITIZENS,
  [BUILDINGS.VINEYARD]: TIER.CITIZENS,
  [BUILDINGS.WINERY]: TIER.CITIZENS,
  [BUILDINGS.COCOA_FIELD]: TIER.CITIZENS,
  [BUILDINGS.ALVEARIES]: TIER.CITIZENS,
  [BUILDINGS.PASTRY_SHOP]: TIER.CITIZENS,
  [BUILDINGS.PUBLIC_BATH]: TIER.CITIZENS,
  [BUILDINGS.SALINE]: TIER.CITIZENS,
};

export function getRequiredBuildingTier(buildingId: number, gameData?: GameData): number {
  const mapped = BUILDING_UNLOCK_TIER[buildingId];
  if (mapped !== undefined) return mapped;
  return Math.max(0, Math.min(TIER.CITIZENS, gameData?.buildings[buildingId]?.tier ?? 0));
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
      { label: 'Bäume' },
      { buildingId: BUILDINGS.LUMBERJACK, label: 'Holzfäller' },
    ],
    note: 'Grundbaustoff für Häuser, Betriebe & Schiffe',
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
    id: 'confectionery',
    tier: TIER.CITIZENS,
    outputResId: RES.CONFECTIONERY,
    outputLabel: 'Süßwaren',
    steps: [
      { buildingId: BUILDINGS.COCOA_FIELD, label: 'Kakaofeld' },
      { buildingId: BUILDINGS.ALVEARIES, label: 'Imkerei' },
      { buildingId: BUILDINGS.FARM, label: 'Farm' },
      { buildingId: BUILDINGS.PASTRY_SHOP, label: 'Konditorei' },
    ],
    note: 'Bedarf: 0,5/Min je Kaufleute+ Haus',
  },
];
