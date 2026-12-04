import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import yaml from 'js-yaml';
import { BUILDINGS, DEFAULT_ACTION_SET_WEIGHT, UNITS } from '../src/shared/constants.ts';
import {
  createForesterBuildingDef,
  createForesterUnitDef,
  createGravelPathBuildingDef,
} from '../src/shared/syntheticBuildings.ts';
import type {
  ActionSetChoice,
  BalanceData,
  BuildMenuGroup,
  BuildMenuTab,
  BuildingDef,
  GameData,
  IslandInfo,
  MapData,
  MapIndexEntry,
  MapTileTuple,
  ProductionLineDef,
  ResourceDef,
  StorageDef,
  TierDef,
  UnitDef,
} from '../src/shared/types.ts';
import { isRecord } from '../src/shared/guards.ts';
import { scanGfxSets } from './uh-gfx-scanner.ts';
import { cleanLabel, resolveGameTokens } from './uh-token-resolver.ts';
import { exportAudioAndScenarios } from './build-scenarios-audio.ts';

const ROOT = process.cwd();
const CONTENT_DIR = path.join(ROOT, 'uh-original', 'content');
const OUT_DIR = path.join(ROOT, 'public', 'assets');
const MAPS_OUT_DIR = path.join(OUT_DIR, 'maps');

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function walkYamlFiles(dir: string): string[] {
  const results: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      results.push(...walkYamlFiles(fullPath));
    } else if (ent.name.endsWith('.yaml')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function asNumber(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function asNumberRecord(val: unknown): Record<number, number> {
  const out: Record<number, number> = {};
  if (!isRecord(val)) return out;
  for (const [k, v] of Object.entries(val)) {
    const numKey = Number.parseInt(k, 10);
    if (Number.isFinite(numKey) && typeof v === 'number' && Number.isFinite(v)) {
      out[numKey] = v;
    }
  }
  return out;
}

function parseActionSets(raw: unknown): Record<number, ActionSetChoice[]> {
  const out: Record<number, ActionSetChoice[]> = {};
  if (!isRecord(raw)) return out;
  for (const [tierKey, setMap] of Object.entries(raw)) {
    const tierId = Number.parseInt(tierKey, 10);
    if (!Number.isFinite(tierId) || !isRecord(setMap)) continue;
    const choices: ActionSetChoice[] = [];
    for (const [setId, weightRaw] of Object.entries(setMap)) {
      const weight = typeof weightRaw === 'number' && Number.isFinite(weightRaw)
        ? weightRaw
        : DEFAULT_ACTION_SET_WEIGHT;
      choices.push({ setId, weight });
    }
    out[tierId] = choices;
  }
  return out;
}

function findComponent(components: unknown, name: string): unknown {
  if (!Array.isArray(components)) return undefined;
  for (const entry of components) {
    if (entry === name) return {};
    if (isRecord(entry) && name in entry) return entry[name];
  }
  return undefined;
}

function parseStorage(components: unknown): StorageDef | null {
  const raw = findComponent(components, 'StorageComponent');
  if (!isRecord(raw)) return null;
  if ('SettlementStorage' in raw) {
    return { type: 'SettlementStorage' };
  }
  const slots = raw['SlotsStorage'];
  if (isRecord(slots)) {
    return {
      type: 'SlotsStorage',
      slotSizes: asNumberRecord(slots['slot_sizes']),
    };
  }
  const sized = raw['PositiveSizedSlotStorage'];
  if (isRecord(sized)) {
    return {
      type: 'PositiveSizedSlotStorage',
      limit: asNumber(sized['limit']),
    };
  }
  const totalSlots = raw['PositiveTotalNumSlotsStorage'];
  if (isRecord(totalSlots)) {
    return {
      type: 'PositiveTotalNumSlotsStorage',
      limit: asNumber(totalSlots['limit']),
      slotNum: asNumber(totalSlots['slotnum']),
    };
  }
  return null;
}

function parseProductionLines(components: unknown): ProductionLineDef[] {
  const raw = findComponent(components, 'ProducerComponent');
  if (!isRecord(raw) || !isRecord(raw['productionlines'])) return [];
  const lines: ProductionLineDef[] = [];
  for (const [lineId, body] of Object.entries(raw['productionlines'])) {
    if (!isRecord(body)) continue;
    const toPairs = (arr: unknown): Array<[number, number]> => {
      if (!Array.isArray(arr)) return [];
      const res: Array<[number, number]> = [];
      for (const pair of arr) {
        if (Array.isArray(pair) && typeof pair[0] === 'number' && typeof pair[1] === 'number') {
          res.push([pair[0], pair[1]]);
        }
      }
      return res;
    };
    const line: ProductionLineDef = {
      id: lineId,
      time: asNumber(body['time'], 1),
      produces: toPairs(body['produces']),
      consumes: toPairs(body['consumes']),
    };
    if (Array.isArray(body['level'])) {
      line.level = body['level'].filter((n): n is number => typeof n === 'number');
    }
    if (typeof body['enabled_by_default'] === 'boolean') {
      line.enabledByDefault = body['enabled_by_default'];
    }
    if (typeof body['changes_animation'] === 'boolean') {
      line.changesAnimation = body['changes_animation'];
    }
    lines.push(line);
  }
  return lines;
}

function parseBuildingDef(filePath: string): BuildingDef | null {
  const loaded = yaml.load(fs.readFileSync(filePath, 'utf8'));
  if (!loaded) return null;
  const data = resolveGameTokens(loaded);
  if (!isRecord(data) || typeof data['id'] !== 'number') return null;

  let name: string | Record<number, string> = '';
  if (typeof data['name'] === 'string') {
    name = cleanLabel(data['name']);
  } else if (isRecord(data['name'])) {
    const tiered: Record<number, string> = {};
    for (const [k, v] of Object.entries(data['name'])) {
      const tid = Number.parseInt(k, 10);
      if (Number.isFinite(tid)) tiered[tid] = cleanLabel(v);
    }
    name = tiered;
  }

  const healthComp = findComponent(data['components'], 'HealthComponent');
  const collectingComp = findComponent(data['components'], 'CollectingComponent');
  const fieldBuilderComp = findComponent(data['components'], 'FieldBuilder');
  const depositComp = findComponent(data['components'], 'DepositComponent');

  const depositResources: Record<number, { minAmount: number; maxAmount: number }> = {};
  if (isRecord(depositComp) && isRecord(depositComp['resources'])) {
    for (const [resKey, cfg] of Object.entries(depositComp['resources'])) {
      const resId = Number.parseInt(resKey, 10);
      if (Number.isFinite(resId) && isRecord(cfg)) {
        depositResources[resId] = {
          minAmount: asNumber(cfg['min_amount']),
          maxAmount: asNumber(cfg['max_amount']),
        };
      }
    }
  }

  return {
    id: data['id'],
    key: path.basename(filePath, '.yaml'),
    name,
    baseclass: typeof data['baseclass'] === 'string' ? data['baseclass'] : '',
    radius: asNumber(data['radius']),
    cost: asNumber(data['cost']),
    costInactive: asNumber(data['cost_inactive']),
    sizeX: asNumber(data['size_x'], 1),
    sizeY: asNumber(data['size_y'], 1),
    inhabitants: asNumber(data['inhabitants']),
    tooltipText: typeof data['tooltip_text'] === 'string' ? cleanLabel(data['tooltip_text']) : null,
    tier: asNumber(data['tier']),
    buildingCosts: asNumberRecord(data['buildingcosts']),
    showStatusIcons: typeof data['show_status_icons'] === 'boolean' ? data['show_status_icons'] : true,
    translucent: typeof data['translucent'] === 'boolean' ? data['translucent'] : false,
    health: isRecord(healthComp) ? asNumber(healthComp['maxhealth'], 100) : 100,
    storage: parseStorage(data['components']),
    productionLines: parseProductionLines(data['components']),
    collectors: isRecord(collectingComp) ? asNumberRecord(collectingComp['collectors']) : {},
    fieldBuilder: isRecord(fieldBuilderComp) && typeof fieldBuilderComp['field'] === 'number'
      ? fieldBuilderComp['field']
      : null,
    depositResources,
    actionsets: parseActionSets(data['actionsets']),
  };
}

function parseUnitDef(filePath: string): UnitDef | null {
  const loaded = yaml.load(fs.readFileSync(filePath, 'utf8'));
  if (!loaded) return null;
  const data = resolveGameTokens(loaded);
  if (!isRecord(data) || typeof data['id'] !== 'number') return null;
  const healthComp = findComponent(data['components'], 'HealthComponent');

  return {
    id: data['id'],
    key: path.basename(filePath, '.yaml'),
    name: cleanLabel(data['name']),
    baseclass: typeof data['baseclass'] === 'string' ? data['baseclass'] : '',
    radius: asNumber(data['radius']),
    velocity: asNumber(data['velocity'], 1),
    health: isRecord(healthComp) ? asNumber(healthComp['maxhealth'], 100) : 100,
    storage: parseStorage(data['components']),
    actionsets: parseActionSets(data['actionsets']),
  };
}

function parseBuildMenu(filePath: string): BuildMenuTab[] {
  const loaded = resolveGameTokens(yaml.load(fs.readFileSync(filePath, 'utf8')));
  if (!isRecord(loaded)) return [];
  const tabs: BuildMenuTab[] = [];
  for (const [tabId, entries] of Object.entries(loaded)) {
    if (!Array.isArray(entries)) continue;
    let icon = '';
    let headline: string | undefined;
    let helptext: string | undefined;
    const groups: BuildMenuGroup[] = [];

    for (const item of entries) {
      if (isRecord(item)) {
        if (typeof item['icon'] === 'string') icon = item['icon'];
        if (typeof item['headline'] === 'string') headline = cleanLabel(item['headline']);
        if (typeof item['helptext'] === 'string') helptext = cleanLabel(item['helptext']);
      } else if (Array.isArray(item) && item.length > 0) {
        const title = cleanLabel(item[0]);
        const buildings = item.slice(1).filter((n): n is number => typeof n === 'number');
        groups.push({ title, buildings });
      }
    }
    tabs.push({ id: tabId, icon, headline, helptext, groups });
  }
  return tabs;
}

function loadSqlSeedData(): Pick<
  GameData,
  'resources' | 'tiers' | 'tileSets' | 'groundClasses' | 'relatedBuildings' | 'balance'
> {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(CONTENT_DIR, 'game.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(CONTENT_DIR, 'balance.sql'), 'utf8'));

  const resources: Record<number, ResourceDef> = {};
  const resRows = db
    .prepare('SELECT id, name, value, tradeable, shown_in_inventory FROM resource')
    .all() as Array<{ id: number; name: string; value: number | null; tradeable: number; shown_in_inventory: number }>;
  for (const r of resRows) {
    resources[r.id] = {
      id: r.id,
      name: r.name,
      value: r.value,
      tradeable: r.tradeable !== 0,
      shownInInventory: r.shown_in_inventory !== 0,
    };
  }

  const tierRows = db
    .prepare('SELECT level, name, tax_income, inhabitants_max FROM tier ORDER BY level ASC')
    .all() as Array<{ level: number; name: string; tax_income: number; inhabitants_max: number }>;
  const tiers: TierDef[] = tierRows.map((t) => ({
    level: t.level,
    name: t.name,
    taxIncome: t.tax_income,
    inhabitantsMax: t.inhabitants_max,
  }));

  const tileSets: Record<number, string[]> = {};
  const tsRows = db.prepare('SELECT ground_id, set_id FROM tile_set').all() as Array<{ ground_id: number; set_id: string }>;
  for (const row of tsRows) {
    const list = (tileSets[row.ground_id] ??= []);
    list.push(row.set_id);
  }

  const groundClasses: Record<number, string[]> = {};
  const gcRows = db.prepare('SELECT ground, class FROM ground_class').all() as Array<{ ground: number; class: string }>;
  for (const row of gcRows) {
    const list = (groundClasses[row.ground] ??= []);
    list.push(row.class);
  }

  const relRows = db
    .prepare('SELECT building, related_building, show_in_menu FROM related_buildings')
    .all() as Array<{ building: number; related_building: number; show_in_menu: number }>;
  const relatedBuildings = relRows.map((r) => ({
    building: r.building,
    relatedBuilding: r.related_building,
    showInMenu: r.show_in_menu !== 0,
  }));

  const balance: BalanceData = {
    values: {},
    startResources: {},
    playerStartRes: {},
    storageBuildingCapacity: {},
  };
  for (const r of db.prepare('SELECT name, value FROM balance_values').all() as Array<{ name: string; value: number }>) {
    balance.values[r.name] = r.value;
  }
  for (const r of db.prepare('SELECT resource, amount FROM start_resources').all() as Array<{ resource: number; amount: number }>) {
    balance.startResources[r.resource] = r.amount;
  }
  for (const r of db.prepare('SELECT resource, amount FROM player_start_res').all() as Array<{ resource: number; amount: number }>) {
    balance.playerStartRes[r.resource] = r.amount;
  }
  for (const r of db.prepare('SELECT type, size FROM storage_building_capacity').all() as Array<{ type: number; size: number }>) {
    balance.storageBuildingCapacity[r.type] = r.size;
  }

  db.close();
  return { resources, tiers, tileSets, groundClasses, relatedBuildings, balance };
}

function convertMaps(): MapIndexEntry[] {
  ensureDir(MAPS_OUT_DIR);
  const mapsDir = path.join(CONTENT_DIR, 'maps');
  const mapFiles = fs.readdirSync(mapsDir).filter((f) => f.endsWith('.sqlite')).sort();
  const index: MapIndexEntry[] = [];

  for (const file of mapFiles) {
    const id = path.basename(file, '.sqlite');
    const db = new Database(path.join(mapsDir, file), { readonly: true });

    const properties: Record<string, string> = {};
    const propRows = db.prepare('SELECT name, value FROM properties').all() as Array<{ name: string; value: string }>;
    for (const p of propRows) {
      properties[p.name] = p.value;
    }

    const islandRows = db
      .prepare(
        'SELECT island_id, MIN(x) AS minX, MAX(x) AS maxX, MIN(y) AS minY, MAX(y) AS maxY, COUNT(*) AS tileCount FROM ground GROUP BY island_id ORDER BY island_id ASC',
      )
      .all() as Array<{ island_id: number; minX: number; maxX: number; minY: number; maxY: number; tileCount: number }>;

    const islands: IslandInfo[] = islandRows.map((r) => ({
      id: r.island_id,
      minX: r.minX,
      maxX: r.maxX,
      minY: r.minY,
      maxY: r.maxY,
      tileCount: r.tileCount,
    }));

    const groundRows = db
      .prepare('SELECT x, y, ground_id, action_id, rotation, island_id FROM ground ORDER BY y ASC, x ASC')
      .all() as Array<{ x: number; y: number; ground_id: number; action_id: string; rotation: number; island_id: number }>;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const tiles: MapTileTuple[] = groundRows.map((g) => {
      if (g.x < minX) minX = g.x;
      if (g.x > maxX) maxX = g.x;
      if (g.y < minY) minY = g.y;
      if (g.y > maxY) maxY = g.y;
      return [g.x, g.y, g.ground_id, g.action_id, g.rotation, g.island_id];
    });
    if (!Number.isFinite(minX)) {
      minX = maxX = minY = maxY = 0;
    }

    const mapData: MapData = {
      id,
      name: id.replace(/-/g, ' '),
      properties,
      bounds: {
        minX,
        maxX,
        minY,
        maxY,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
      },
      islands,
      tiles,
    };

    const outName = `${id}.json`;
    fs.writeFileSync(path.join(MAPS_OUT_DIR, outName), JSON.stringify(mapData));
    index.push({
      id,
      name: mapData.name,
      file: `assets/maps/${outName}`,
      width: mapData.bounds.width,
      height: mapData.bounds.height,
      tileCount: tiles.length,
      islandCount: islands.length,
      properties,
    });
    db.close();
  }

  fs.writeFileSync(path.join(MAPS_OUT_DIR, 'index.json'), JSON.stringify(index, null, 2));
  return index;
}

function main(): void {
  ensureDir(OUT_DIR);
  const sqlData = loadSqlSeedData();

  const buildings: Record<number, BuildingDef> = {};
  for (const file of walkYamlFiles(path.join(CONTENT_DIR, 'objects', 'buildings'))) {
    const def = parseBuildingDef(file);
    if (def) buildings[def.id] = def;
  }

  const units: Record<number, UnitDef> = {};
  for (const file of walkYamlFiles(path.join(CONTENT_DIR, 'objects', 'units'))) {
    const def = parseUnitDef(file);
    if (def) units[def.id] = def;
  }

  const buildMenuPerTier = parseBuildMenu(path.join(CONTENT_DIR, 'objects', 'gui_buildmenu', 'build_menu_per_tier.yaml'));
  const buildMenuPerType = parseBuildMenu(path.join(CONTENT_DIR, 'objects', 'gui_buildmenu', 'build_menu_per_type.yaml'));
  const gfxScan = scanGfxSets(path.join(CONTENT_DIR, 'gfx'));
  if (!buildings[BUILDINGS.GRAVEL_PATH]) {
    buildings[BUILDINGS.GRAVEL_PATH] = createGravelPathBuildingDef(
      buildings[BUILDINGS.TRAIL],
      gfxScan.actionSetIndex,
    );
  }
  if (!buildings[BUILDINGS.FORESTER]) {
    buildings[BUILDINGS.FORESTER] = createForesterBuildingDef(
      buildings[BUILDINGS.LUMBERJACK],
      gfxScan.actionSetIndex,
    );
  }
  if (!units[UNITS.FORESTER_COLLECTOR]) {
    units[UNITS.FORESTER_COLLECTOR] = createForesterUnitDef(
      units[UNITS.FIELD_COLLECTOR],
      gfxScan.actionSetIndex,
    );
  }

  const gameData: GameData = {
    version: '1.0.0',
    ...sqlData,
    buildings,
    units,
    buildMenuPerTier,
    buildMenuPerType,
    actionSetIndex: gfxScan.actionSetIndex,
    tileSetIndex: gfxScan.tileSetIndex,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'game-data.json'), JSON.stringify(gameData));
  const maps = convertMaps();
  const extra = exportAudioAndScenarios(CONTENT_DIR, OUT_DIR);

  console.log(
    `[build:data] Exported ${Object.keys(buildings).length} buildings, ${Object.keys(units).length} units, ` +
      `${Object.keys(gfxScan.actionSetIndex).length} actionsets, ${Object.keys(gfxScan.tileSetIndex).length} tilesets, ` +
      `${maps.length} maps, ${extra.audioFiles} audio files, ${extra.scenarios} scenarios.`,
  );
}

main();
