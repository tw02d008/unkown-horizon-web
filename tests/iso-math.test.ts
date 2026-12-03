import { describe, expect, it } from 'vitest';
import { CAMERA_ROTATIONS, TILE_HALF_HEIGHT, TILE_HALF_WIDTH } from '../src/shared/constants';
import {
  footprintScreenCenter,
  footprintToViewBounds,
  getBuildingViewSpriteRotation,
  getViewSpriteRotation,
  gridToScreen,
  screenToGrid,
  stepCameraRotation,
} from '../src/render/iso/IsoMath';

describe('IsoMath', () => {
  it('matches the 2:1 projection formula at 45 degrees', () => {
    const out = { x: 0, y: 0 };
    gridToScreen(3, 1, 45, out);
    expect(out.x).toBe((3 - 1) * TILE_HALF_WIDTH);
    expect(out.y).toBe((3 + 1) * TILE_HALF_HEIGHT);
  });

  it('round-trips gridToScreen and screenToGrid across all 4 rotations', () => {
    const screen = { x: 0, y: 0 };
    const back = { x: 0, y: 0 };
    for (const rot of CAMERA_ROTATIONS) {
      gridToScreen(12, -5, rot, screen);
      screenToGrid(screen.x, screen.y, rot, back);
      expect(back.x).toBeCloseTo(12, 8);
      expect(back.y).toBeCloseTo(-5, 8);
    }
  });

  it('cycles camera rotations and maps sprite rotations accurately', () => {
    expect(stepCameraRotation(45, 1)).toBe(135);
    expect(stepCameraRotation(45, -1)).toBe(315);
    expect(getViewSpriteRotation(315, 45)).toBe(315);
    expect(getViewSpriteRotation(315, 135)).toBe(225);
    expect(getViewSpriteRotation(45, 135)).toBe(315);
  });

  it('compensates FIFE +90deg offset for building sprites so non-square footprints (e.g. 4x2 brickyard) match their frame', () => {
    // At default camera (45deg), world rotation 45 (sizeX=4 along NW-SE) maps to FIFE view rotation 315
    expect(getBuildingViewSpriteRotation(45, 45)).toBe(315);
    // Rotating building 90deg via R (world rotation 135, sizeY=4 along SW-NE) maps to FIFE view rotation 45
    expect(getBuildingViewSpriteRotation(135, 45)).toBe(45);
    expect(getBuildingViewSpriteRotation(225, 45)).toBe(135);
    expect(getBuildingViewSpriteRotation(315, 45)).toBe(225);
    // Rotating camera 90deg (camRot=135) rotates the sprite view consistently by -90deg
    expect(getBuildingViewSpriteRotation(45, 135)).toBe(225);
    expect(getBuildingViewSpriteRotation(135, 135)).toBe(315);
  });

  it('keeps footprintScreenCenter aligned with rotated footprint bounds', () => {
    const bounds = { vx0: 0, vx1: 0, vy0: 0, vy1: 0 };
    const center = { x: 0, y: 0 };
    for (const rot of CAMERA_ROTATIONS) {
      footprintToViewBounds(10, 20, 3, 5, rot, bounds);
      footprintScreenCenter(10, 20, 3, 5, rot, center);
      const expectedVx = (bounds.vx0 + bounds.vx1 - 1) * 0.5;
      const expectedVy = (bounds.vy0 + bounds.vy1 - 1) * 0.5;
      expect(center.x).toBe((expectedVx - expectedVy) * TILE_HALF_WIDTH);
      expect(center.y).toBe((expectedVx + expectedVy) * TILE_HALF_HEIGHT);
    }
  });
});
