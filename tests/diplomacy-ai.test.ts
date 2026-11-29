import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, FACTIONS, RES, UNITS } from '../src/shared/constants';
import { isGameData, isMapData, isSaveGameSnapshot } from '../src/shared/guards';
import type { GameData, IslandInfo, MapData } from '../src/shared/types';
import { validateBuildingPlacement } from '../src/sim/world/BuildValidator';
import { SimWorld } from '../src/sim/world/SimWorld';

function loadFixtures(mapName: 'development' | 'mp-dev'): { gameData: GameData; mapData: MapData } {
  const root = process.cwd();
  const gameRaw: unknown = JSON.parse(
    fs.readFileSync(path.join(root, 'public/assets/game-data.json'), 'utf8'),
  );
  const mapRaw: unknown = JSON.parse(
    fs.readFileSync(path.join(root, `public/assets/maps/${mapName}.json`), 'utf8'),
  );
  if (!isGameData(gameRaw) || !isMapData(mapRaw)) {
    throw new Error(`Failed to load ${mapName} fixtures`);
  }
  return { gameData: gameRaw, mapData: mapRaw };
}

function findWarehouseOnIsland(world: SimWorld, island: IslandInfo): [number, number] {
  for (let y = island.minY; y <= island.maxY; y++) {
    for (let x = island.minX; x <= island.maxX; x++) {
      const check = validateBuildingPlacement(
        world.grid,
        world.gameData,
        world.buildings,
        world.getSnapshotResources(),
        world.settledIslands,
        FACTIONS.PLAYER,
        BUILDINGS.WAREHOUSE,
        x,
        y,
        45,
        true,
      );
      if (check.valid) return [x, y];
    }
  }
  throw new Error(`No valid warehouse coast tile on island ${island.id}`);
}

describe('Milestone 7 Free Trader, Pirate Patrols, Diplomacy Matrix & Utility-AI Opponent', () => {
  it('runs Free Trader dynamic buy/sell deals and respects DiplomaticStance transitions', () => {
    const { gameData, mapData } = loadFixtures('development');
    const world = new SimWorld(1602, mapData, gameData);
    const island = mapData.islands[0];
    expect(island).toBeDefined();
    if (!island) return;

    // Verify neutral actors spawned (Free Trader + Pirate)
    const trader = [...world.ships.values()].find((s) => s.unitTypeId === UNITS.TRADER_SHIP);
    const pirate = [...world.ships.values()].find((s) => s.unitTypeId === UNITS.PIRATE_SHIP);
    expect(trader).toBeDefined();
    expect(pirate).toBeDefined();

    const [wx, wy] = findWarehouseOnIsland(world, island);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45).ok).toBe(true);
    const inv = world.getSettlement(island.id);
    expect(inv).toBeDefined();
    if (!inv) return;

    // Create surplus Boards (>18) and scarce Tools (0) to trigger dynamic Trader deal
    inv.add(RES.BOARDS, 30);
    inv.consume(RES.TOOLS, inv.get(RES.TOOLS));
    const goldBefore = inv.get(RES.GOLD);

    let tradeEventOccurred = false;
    for (let t = 0; t < 2400; t++) {
      world.stepTick();
      if (world.getDiplomaticEvents().some((e) => e.text.includes('Freihändler'))) {
        tradeEventOccurred = true;
        break;
      }
    }

    expect(tradeEventOccurred).toBe(true);
    expect(inv.get(RES.TOOLS)).toBeGreaterThan(0);
    expect(inv.get(RES.GOLD)).not.toBe(goldBefore);

    // Diplomacy transitions: declare war on Free Trader -> blocks trading; make peace -> alliance
    expect(world.setDiplomacyAction(FACTIONS.FREE_TRADER, 'war')).toBe(true);
    expect(world.diplomacy.canTrade(FACTIONS.PLAYER, FACTIONS.FREE_TRADER)).toBe(false);
    expect(world.setDiplomacyAction(FACTIONS.FREE_TRADER, 'neutral')).toBe(true);
    expect(world.setDiplomacyAction(FACTIONS.FREE_TRADER, 'alliance')).toBe(true);
    expect(world.diplomacy.canTrade(FACTIONS.PLAYER, FACTIONS.FREE_TRADER)).toBe(true);

    // Pirate ceasefire via tribute
    expect(world.diplomacy.areEnemies(FACTIONS.PLAYER, FACTIONS.PIRATES)).toBe(true);
    expect(world.setDiplomacyAction(FACTIONS.PIRATES, 'tribute')).toBe(true);
    expect(world.diplomacy.getStance(FACTIONS.PLAYER, FACTIONS.PIRATES)).toBe('neutral');
  });

  it('runs Utility-AI Opponent on mp-dev to colonize island 2, expand economy, and serialize cleanly', () => {
    const { gameData, mapData } = loadFixtures('mp-dev');
    expect(mapData.islands.length).toBeGreaterThanOrEqual(2);
    const world = new SimWorld(1602, mapData, gameData);
    const playerIsland = mapData.islands[0];
    if (!playerIsland) return;

    const [pwx, pwy] = findWarehouseOnIsland(world, playerIsland);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, pwx, pwy, 45).ok).toBe(true);

    // Step simulation so Utility-AI settles the 2nd island and builds lumberjacks/fishers/houses/roads
    for (let t = 0; t < 2000; t++) {
      world.stepTick();
    }

    const aiEntry = world.getDiplomacyEntries().find((e) => e.factionId === FACTIONS.AI_OPPONENT);
    expect(aiEntry).toBeDefined();
    expect(aiEntry?.islands).toBeGreaterThanOrEqual(1);
    expect(aiEntry?.inhabitants).toBeGreaterThanOrEqual(2);

    const aiBuildings = [...world.buildings.values()].filter((b) => b.ownerId === FACTIONS.AI_OPPONENT);
    expect(aiBuildings.some((b) => b.buildingId === BUILDINGS.WAREHOUSE)).toBe(true);
    expect(aiBuildings.length).toBeGreaterThanOrEqual(4);

    // Diplomacy with AI Opponent + full SaveGameSnapshot roundtrip
    expect(world.setDiplomacyAction(FACTIONS.AI_OPPONENT, 'trade')).toBe(true);
    expect(world.diplomacy.getStance(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT)).toBe('trade');

    const snapshot = world.exportSnapshot('mp-dev');
    const copy: unknown = JSON.parse(JSON.stringify(snapshot));
    expect(isSaveGameSnapshot(copy)).toBe(true);
    if (!isSaveGameSnapshot(copy)) return;

    const restored = SimWorld.fromSnapshot(copy, mapData, gameData);
    expect(restored.diplomacy.getStance(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT)).toBe('trade');
    for (let t = 0; t < 300; t++) {
      const a = world.stepTick();
      const b = restored.stepTick();
      expect(b.unitSnapshot).toEqual(a.unitSnapshot);
    }
    expect(restored.getDiplomacyEntries()).toEqual(world.getDiplomacyEntries());
  });

  it('Milestone 12: honors configurable Kontor buy/sell trade limits and persists them in SaveGameSnapshot', () => {
    const { gameData, mapData } = loadFixtures('development');
    const world = new SimWorld(1602, mapData, gameData);
    const island = mapData.islands[0]!;
    const [wx, wy] = findWarehouseOnIsland(world, island);
    const whRes = world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45);
    expect(whRes.ok).toBe(true);
    if (!whRes.ok) return;
    const whId = whRes.diff.addedBuildings[0]!.id;

    const inv = world.getSettlement(island.id)!;
    // Note: Warehouse starts with 18 BOARDS (after 12 deducted from 30); keep 18 and sell down to 10; buy SALT up to 8
    expect(inv.get(RES.BOARDS)).toBe(18);
    expect(inv.get(RES.SALT)).toBe(0);

    expect(world.setWarehouseTrade(whId, RES.BOARDS, 'sell', 10)).toBe(true);
    expect(world.setWarehouseTrade(whId, RES.SALT, 'buy', 8)).toBe(true);

    // Verify SaveGameSnapshot preserves tradeOffers cleanly
    const snap = world.exportSnapshot('development');
    const copy: unknown = JSON.parse(JSON.stringify(snap));
    expect(isSaveGameSnapshot(copy)).toBe(true);
    if (!isSaveGameSnapshot(copy)) return;
    const restored = SimWorld.fromSnapshot(copy, mapData, gameData);
    const rWh = restored.getWarehouseSummaries().find((w) => w.id === whId);
    expect(rWh?.tradeOffers?.[RES.BOARDS]).toEqual({ mode: 'sell', limit: 10 });
    expect(rWh?.tradeOffers?.[RES.SALT]).toEqual({ mode: 'buy', limit: 8 });

    // Step simulation so Free Trader docks and executes both buy & sell limits
    for (let t = 0; t < 2000; t++) {
      world.stepTick();
      if (inv.get(RES.BOARDS) < 18 && inv.get(RES.SALT) > 0) break;
    }

    expect(inv.get(RES.BOARDS)).toBeLessThan(18);
    expect(inv.get(RES.BOARDS)).toBeGreaterThanOrEqual(10);
    expect(inv.get(RES.SALT)).toBeGreaterThan(0);
    expect(inv.get(RES.SALT)).toBeLessThanOrEqual(8);
  });
});
