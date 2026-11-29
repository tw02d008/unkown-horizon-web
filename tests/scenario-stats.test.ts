import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, FACTIONS, RES } from '../src/shared/constants';
import { getGermanBuildingName, getGermanResourceName } from '../src/shared/deNames';
import {
  isAudioManifest,
  isGameData,
  isMapData,
  isSaveGameSnapshot,
  isScenarioDef,
  isScenarioIndex,
} from '../src/shared/guards';
import type { GameData, IslandInfo, MapData, ScenarioDef } from '../src/shared/types';
import { validateBuildingPlacement } from '../src/sim/world/BuildValidator';
import { SimWorld } from '../src/sim/world/SimWorld';

function loadM9Fixtures(): {
  gameData: GameData;
  mapData: MapData;
  campaign: ScenarioDef;
} {
  const root = process.cwd();
  const gameRaw: unknown = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/game-data.json'), 'utf8'));
  const mapRaw: unknown = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/maps/development.json'), 'utf8'));
  const campRaw: unknown = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/scenarios/the-unknown.json'), 'utf8'));
  if (!isGameData(gameRaw) || !isMapData(mapRaw) || !isScenarioDef(campRaw)) {
    throw new Error('Failed to load M9 fixtures');
  }
  return { gameData: gameRaw, mapData: mapRaw, campaign: campRaw };
}

function findSpot(world: SimWorld, island: IslandInfo, buildingId: number, nx?: number, ny?: number): [number, number] {
  let best: [number, number] | null = null;
  let bestDist = Infinity;
  for (let y = island.minY; y <= island.maxY; y++) {
    for (let x = island.minX; x <= island.maxX; x++) {
      const check = validateBuildingPlacement(
        world.grid,
        world.gameData,
        world.buildings,
        world.getSnapshotResources(),
        world.settledIslands,
        FACTIONS.PLAYER,
        buildingId,
        x,
        y,
        45,
        true,
      );
      if (!check.valid) continue;
      if (nx === undefined || ny === undefined) return [x, y];
      const d = Math.hypot(x - nx, y - ny);
      if (d < bestDist) {
        bestDist = d;
        best = [x, y];
      }
    }
  }
  if (!best) throw new Error(`No spot for ${buildingId}`);
  return best;
}

describe('Milestone 9 Audio Manifest, Scenario Engine, Economy Balance & Bottlenecks', () => {
  it('validates exported ETL audio manifest (.ogg files exist) and scenario index', () => {
    const root = process.cwd();
    const audioRaw: unknown = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/audio/manifest.json'), 'utf8'));
    expect(isAudioManifest(audioRaw)).toBe(true);
    if (!isAudioManifest(audioRaw)) return;

    expect(audioRaw.music.calm.length).toBeGreaterThan(0);
    expect(audioRaw.music.combat.length).toBeGreaterThan(0);
    expect(audioRaw.sounds['build']).toBeDefined();
    expect(audioRaw.sounds['events_scenario_win']).toBeDefined();

    for (const rel of [...audioRaw.music.calm, ...audioRaw.music.combat, ...Object.values(audioRaw.sounds)]) {
      expect(fs.existsSync(path.join(root, 'public', rel))).toBe(true);
    }

    const scIdxRaw: unknown = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/scenarios/index.json'), 'utf8'));
    expect(isScenarioIndex(scIdxRaw)).toBe(true);
    if (!isScenarioIndex(scIdxRaw)) return;
    expect(scIdxRaw.length).toBe(2);
    for (const entry of scIdxRaw) {
      const sc: unknown = JSON.parse(fs.readFileSync(path.join(root, 'public', entry.file), 'utf8'));
      expect(isScenarioDef(sc)).toBe(true);
    }
  });

  it('progresses UH Campaign scenario triggers, computes EconomyStats & bottlenecks, and serializes cleanly', () => {
    const { gameData, mapData, campaign } = loadM9Fixtures();
    const world = new SimWorld(1602, mapData, gameData, false, campaign);
    const island = mapData.islands[0];
    expect(island).toBeDefined();
    if (!island) return;

    // Step 1: Game started milestone should already fire INTRO
    const initialView = world.getScenarioProgress();
    expect(initialView.status).toBe('active');
    expect(initialView.logEntries.length).toBe(1);
    expect(initialView.currentHeadline).toContain('1740');

    // Step 2: Build Kontor -> triggers 2nd milestone (FOOD_BOARDS)
    const [wx, wy] = findSpot(world, island, BUILDINGS.WAREHOUSE, island.minX + 10, island.minY + 10);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45).ok).toBe(true);
    expect(world.getScenarioProgress().logEntries.length).toBe(2);
    expect(world.getScenarioProgress().currentHeadline).toContain('22. November');

    // Give enough supplies & build Fisher + Hunter + Lumberjack -> triggers TENTS milestone
    const inv = world.getSettlement(island.id)!;
    inv.add(RES.GOLD, 10000);
    inv.add(RES.BOARDS, 40);
    inv.add(RES.TOOLS, 20);
    inv.add(RES.FOOD, 20);

    const [fx, fy] = findSpot(world, island, BUILDINGS.FISHER, wx, wy);
    expect(world.placeBuilding(BUILDINGS.FISHER, fx, fy, 45).ok).toBe(true);
    const [hx, hy] = findSpot(world, island, BUILDINGS.HUNTER, wx + 4, wy + 4);
    expect(world.placeBuilding(BUILDINGS.HUNTER, hx, hy, 45).ok).toBe(true);
    const [lx, ly] = findSpot(world, island, BUILDINGS.LUMBERJACK, wx + 6, wy + 6);
    expect(world.placeBuilding(BUILDINGS.LUMBERJACK, lx, ly, 45).ok).toBe(true);

    expect(world.getScenarioProgress().logEntries.length).toBe(3);
    expect(world.getScenarioProgress().currentHeadline).toContain('25. November');

    // Step 3: Build Brickyard isolated from roads -> bottleneck warning NO_ROAD detected!
    const [bx, by] = findSpot(world, island, BUILDINGS.BRICKYARD, wx + 8, wy + 8);
    const brickRes = world.placeBuilding(BUILDINGS.BRICKYARD, bx, by, 45);
    expect(brickRes.ok).toBe(true);
    if (!brickRes.ok) return;
    const brickId = brickRes.diff.addedBuildings[0]!.id;

    for (let t = 0; t < 16; t++) world.stepTick();
    const stats = world.getEconomyStats();
    expect(stats.upkeepPerMin).toBeGreaterThan(0);
    expect(stats.bottlenecks.some((b) => b.buildingId === brickId && b.reason === 'NO_ROAD' && b.label === 'Ziegelei')).toBe(true);

    // Inspector should return German building details cleanly
    const inspected = world.inspectBuilding(brickId);
    expect(inspected).not.toBeNull();
    expect(inspected?.buildingId).toBe(BUILDINGS.BRICKYARD);
    expect(inspected?.name).toBe('Ziegelei');
    expect(getGermanBuildingName(BUILDINGS.WAREHOUSE, gameData)).toBe('Kontor');
    expect(getGermanResourceName(RES.BRICKS, gameData)).toBe('Ziegel');
    expect(getGermanResourceName(RES.FOOD, gameData)).toBe('Nahrung');

    // Save/Load snapshot preserves scenario progress & log entries
    const snap = world.exportSnapshot('development');
    const copy: unknown = JSON.parse(JSON.stringify(snap));
    expect(isSaveGameSnapshot(copy)).toBe(true);
    if (!isSaveGameSnapshot(copy)) return;
    const restored = SimWorld.fromSnapshot(copy, mapData, gameData);
    expect(restored.getScenarioProgress().logEntries.length).toBe(3);
    expect(restored.getScenarioProgress().currentHeadline).toContain('25. November');
  });
});
