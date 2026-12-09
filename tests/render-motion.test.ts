import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GROUND_ID, TICK_DURATION_MS, UNIT_STRIDE, UNITS } from '../src/shared/constants';
import { isMapData } from '../src/shared/guards';
import type { MapData } from '../src/shared/types';
import { resolveClosestAngleKey } from '../src/render/AssetLoader';
import { getViewSpriteRotation } from '../src/render/iso/IsoMath';
import { buildCoastalDistanceField } from '../src/render/layers/WaterLayer';
import { lerpAngleDeg, shortestAngleDiffDeg, ViewSync } from '../src/render/ViewSync';

describe('Arbeitspaket 2: Smooth Motion & Dynamic Direction Resolution', () => {
  it('interpolates angles along the shortest circular arc across 0/360 boundary', () => {
    expect(shortestAngleDiffDeg(350, 10)).toBe(20);
    expect(shortestAngleDiffDeg(10, 350)).toBe(-20);
    expect(lerpAngleDeg(350, 10, 0.5)).toBeCloseTo(0, 6);
    expect(lerpAngleDeg(10, 350, 0.25)).toBeCloseTo(5, 6);
    expect(lerpAngleDeg(270, 90, 0.5)).toBeCloseTo(180, 6);
  });

  it('smoothly damps ship visualHeading and interpolates sub-tick positions and projectiles', () => {
    const sync = new ViewSync();

    const snap1 = new Float32Array(UNIT_STRIDE);
    snap1[0] = 101;
    snap1[1] = UNITS.HUKER_SHIP;
    snap1[2] = 10;
    snap1[3] = 20;
    snap1[4] = 350;
    snap1[5] = 1;
    snap1[6] = 0;

    sync.onUnitSnapshot(1, snap1, 1000);

    const snap2 = new Float32Array(UNIT_STRIDE);
    snap2[0] = 101;
    snap2[1] = UNITS.HUKER_SHIP;
    snap2[2] = 11;
    snap2[3] = 21;
    snap2[4] = 35; // 45 deg clockwise across 0
    snap2[5] = 1;
    snap2[6] = 0;

    const t2 = 1000 + TICK_DURATION_MS;
    sync.onUnitSnapshot(2, snap2, t2);

    const mid = sync.updateAtTime(t2 + TICK_DURATION_MS * 0.5);
    expect(mid.length).toBe(1);
    const slot = mid[0]!;
    expect(slot.interpX).toBeCloseTo(10.5, 4);
    expect(slot.interpY).toBeCloseTo(20.5, 4);
    // Heading must advance smoothly along shortest arc (between 350..360 or 0..35), not snap immediately to 35
    const distFromStart = Math.abs(shortestAngleDiffDeg(350, slot.visualHeading));
    expect(distFromStart).toBeGreaterThan(2);
    expect(distFromStart).toBeLessThan(45);
    expect(slot.turnTilt).toBeGreaterThan(0);

    // After multiple ticks at constant heading, visualHeading converges cleanly
    for (let k = 1; k <= 20; k++) {
      sync.updateAtTime(t2 + TICK_DURATION_MS * 0.5 + k * 33);
    }
    expect(Math.abs(shortestAngleDiffDeg(slot.visualHeading, 35))).toBeLessThan(0.5);

    // Projectile interpolation
    sync.onProjectileSnapshot([{ id: 7, x: 4, y: 8, arcHeight: 2 }], 2000);
    sync.onProjectileSnapshot([{ id: 7, x: 5, y: 9, arcHeight: 6 }], 2000 + TICK_DURATION_MS);
    const projMid = sync.updateProjectilesAtTime(2000 + TICK_DURATION_MS * 1.5);
    expect(projMid.length).toBe(1);
    expect(projMid[0]!.interpX).toBeCloseTo(4.5, 4);
    expect(projMid[0]!.interpY).toBeCloseTo(8.5, 4);
    expect(projMid[0]!.interpArc).toBeCloseTo(4, 4);
  });

  it('interpolates smoothly over multi-tick lockstep intervals with C0 continuity under jitter', () => {
    const sync = new ViewSync();
    sync.setSnapshotIntervalTicks(2); // 2 ticks = 125 ms per multiplayer turn

    const s1 = new Float32Array([1, UNITS.SHIP_OF_THE_LINE, 10, 10, 45, 1, 0]);
    const s2 = new Float32Array([1, UNITS.SHIP_OF_THE_LINE, 12, 10, 45, 1, 0]);
    const s3 = new Float32Array([1, UNITS.SHIP_OF_THE_LINE, 14, 10, 45, 1, 0]);

    sync.onUnitSnapshot(2, s1, 1000);
    sync.onUnitSnapshot(4, s2, 1000 + TICK_DURATION_MS * 2);

    // Halfway through the 2-tick interval (1 tick = 62.5 ms elapsed) -> must be at 50% (x=11), NOT snapped to 12!
    const half = sync.updateAtTime(1000 + TICK_DURATION_MS * 3);
    expect(half[0]!.interpX).toBeCloseTo(11, 4);

    // Next snapshot arrives 25% early due to network jitter -> must hand off seamlessly from x=11.5 without teleporting
    const at75 = sync.updateAtTime(1000 + TICK_DURATION_MS * 3.5);
    expect(at75[0]!.interpX).toBeCloseTo(11.5, 4);
    sync.onUnitSnapshot(6, s3, 1000 + TICK_DURATION_MS * 3.5);
    const immediatelyAfter = sync.updateAtTime(1000 + TICK_DURATION_MS * 3.5);
    expect(immediatelyAfter[0]!.interpX).toBeCloseTo(11.5, 4);
  });

  it('resolves closest sprite angle dynamically for 8, 16, 32, and 64 direction sets', () => {
    for (const count of [8, 16, 32, 64]) {
      const step = 360 / count;
      const angles = Array.from({ length: count }, (_, idx) => Number((idx * step).toFixed(3)));
      const target = 359.2;
      const resolved = resolveClosestAngleKey(angles, target);
      expect(resolved).toBeDefined();
      const wrapDist = Math.abs(shortestAngleDiffDeg(resolved!, target));
      expect(wrapDist).toBeLessThanOrEqual(step * 0.5 + 1e-6);
    }
  });

  it('generates coastal distance field distinguishing open ocean beaches from enclosed inland lakes', () => {
    const sampleMap: MapData = {
      id: 'coastal-test',
      name: 'Coastal Test',
      bounds: { minX: 0, maxX: 8, minY: 0, maxY: 8, width: 9, height: 9 },
      islands: [{ id: 0, minX: 1, maxX: 6, minY: 1, maxY: 6, tileCount: 36 }],
      properties: {},
      tiles: [
        // Land ring enclosing a 1x1 inland pond at (3,3)
        [2, 2, GROUND_ID.GRASS, 'straight', 45, 0],
        [3, 2, GROUND_ID.GRASS, 'straight', 45, 0],
        [4, 2, GROUND_ID.GRASS, 'straight', 45, 0],
        [2, 3, GROUND_ID.GRASS, 'straight', 45, 0],
        [3, 3, GROUND_ID.SHALLOW_DEEP, 'straight', 45, 0], // inland pond
        [4, 3, GROUND_ID.GRASS, 'straight', 45, 0],
        [2, 4, GROUND_ID.GRASS, 'straight', 45, 0],
        [3, 4, GROUND_ID.GRASS, 'straight', 45, 0],
        [4, 4, GROUND_ID.GRASS, 'straight', 45, 0],
        // Outer ocean shore & open sea
        [6, 3, GROUND_ID.BEACH, 'straight', 45, 0],
        [7, 3, GROUND_ID.SHALLOW_WATER, 'straight', 45, 0],
        [8, 3, GROUND_ID.DEEP_WATER, 'straight', 45, 0],
      ],
    };

    const field = buildCoastalDistanceField(sampleMap, 2);
    expect(field.width).toBe(13);
    expect(field.height).toBe(13);

    const texelAt = (gx: number, gy: number): [number, number, number] => {
      const lx = gx - field.originX;
      const ly = gy - field.originY;
      const p = (ly * field.width + lx) * 4;
      return [field.rgba[p]!, field.rgba[p + 1]!, field.rgba[p + 2]!];
    };

    const [, pondOceanFactor, pondLand] = texelAt(3, 3);
    expect(pondOceanFactor).toBe(0);
    expect(pondLand).toBe(0);

    const [shoreDist, shoreOceanFactor, shoreLand] = texelAt(6, 3);
    expect(shoreDist).toBe(0);
    expect(shoreOceanFactor).toBe(255);
    expect(shoreLand).toBe(255);

    const [shallowDist, shallowOceanFactor] = texelAt(7, 3);
    const [deepDist, deepOceanFactor] = texelAt(8, 3);
    expect(shallowOceanFactor).toBe(255);
    expect(deepOceanFactor).toBe(255);
    expect(shallowDist).toBeGreaterThan(0);
    expect(deepDist).toBeGreaterThan(shallowDist);

    // Also verify real development map inland lake (48, 22) vs east ocean coast (69, 31)
    const rawDev: unknown = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/assets/maps/development.json'), 'utf8'),
    );
    if (isMapData(rawDev)) {
      const devField = buildCoastalDistanceField(rawDev, 20);
      const devTexel = (gx: number, gy: number): [number, number, number] => {
        const lx = gx - devField.originX;
        const ly = gy - devField.originY;
        const p = (ly * devField.width + lx) * 4;
        return [devField.rgba[p]!, devField.rgba[p + 1]!, devField.rgba[p + 2]!];
      };
      expect(devTexel(48, 22)[1]).toBe(0); // inland lake suppressed
      expect(devTexel(70, 31)[1]).toBe(255); // outer ocean enabled
    }

    // Verify FIFE ground tile rotation (-90 deg / +270 mod 360) aligns east coast (225 -> 135) & north shore (315 -> 225)
    expect(getViewSpriteRotation((225 + 270) % 360, 45)).toBe(135);
    expect(getViewSpriteRotation((315 + 270) % 360, 45)).toBe(225);
    expect(getViewSpriteRotation((135 + 270) % 360, 45)).toBe(45);
  });
});
