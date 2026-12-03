import {
  CAMERA_ROTATIONS,
  TILE_HALF_HEIGHT,
  TILE_HALF_WIDTH,
  type CameraRotation,
} from '../../shared/constants';

export interface IsoPoint {
  x: number;
  y: number;
}

export interface ViewBounds {
  vx0: number;
  vx1: number;
  vy0: number;
  vy1: number;
}

/** Cycles between the 4 camera orientations (45, 135, 225, 315). */
export function stepCameraRotation(current: CameraRotation, delta: 1 | -1): CameraRotation {
  const idx = CAMERA_ROTATIONS.indexOf(current);
  const nextIdx = (idx + delta + CAMERA_ROTATIONS.length) % CAMERA_ROTATIONS.length;
  return CAMERA_ROTATIONS[nextIdx] ?? 45;
}

/**
 * Converts a world-space sprite rotation (`0..359`) into the sprite rotation
 * required by the current camera orientation.
 */
export function getViewSpriteRotation(worldRotation: number, camRotation: CameraRotation): number {
  return (((worldRotation - (camRotation - 45)) % 360) + 360) % 360;
}

/**
 * Converts a building's world-space rotation (`45 | 135 | 225 | 315`) into the view-space
 * FIFE sprite rotation, compensating for the 90-degree axis offset between Unknown Horizons'
 * FIFE grid (+x = NE) and IsoMath (+x = SE) so non-square footprints (e.g. 4x2 brickyard)
 * align flush with their sprites in every building and camera orientation.
 */
export function getBuildingViewSpriteRotation(
  worldRotation: number,
  camRotation: CameraRotation,
): number {
  return getViewSpriteRotation((worldRotation + 270) % 360, camRotation);
}

/**
 * Rotates grid coordinates `(gx, gy)` around the origin according to camera orientation
 * and writes into `out` without allocating.
 */
export function rotateGridToView(
  gx: number,
  gy: number,
  rotation: CameraRotation,
  out: IsoPoint,
): IsoPoint {
  switch (rotation) {
    case 45:
      out.x = gx;
      out.y = gy;
      return out;
    case 135:
      out.x = -gy;
      out.y = gx;
      return out;
    case 225:
      out.x = -gx;
      out.y = -gy;
      return out;
    case 315:
      out.x = gy;
      out.y = -gx;
      return out;
  }
}

const tempRotated: IsoPoint = { x: 0, y: 0 };

/**
 * Projects grid coordinates `(gx, gy)` into 2:1 isometric screen coordinates (`64x32 * ASSET_SCALE` tile)
 * and writes into `out` without allocating.
 */
export function gridToScreen(
  gx: number,
  gy: number,
  rotation: CameraRotation,
  out: IsoPoint,
): IsoPoint {
  const r = rotateGridToView(gx, gy, rotation, tempRotated);
  out.x = (r.x - r.y) * TILE_HALF_WIDTH;
  out.y = (r.x + r.y) * TILE_HALF_HEIGHT;
  return out;
}

/** Inverse 2:1 isometric projection from screen `(sx, sy)` back into grid coordinates. */
export function screenToGrid(
  sx: number,
  sy: number,
  rotation: CameraRotation,
  out: IsoPoint,
): IsoPoint {
  const rx = (sx / TILE_HALF_WIDTH + sy / TILE_HALF_HEIGHT) * 0.5;
  const ry = (sy / TILE_HALF_HEIGHT - sx / TILE_HALF_WIDTH) * 0.5;
  switch (rotation) {
    case 45:
      out.x = rx;
      out.y = ry;
      return out;
    case 135:
      out.x = ry;
      out.y = -rx;
      return out;
    case 225:
      out.x = -rx;
      out.y = -ry;
      return out;
    case 315:
      out.x = -ry;
      out.y = rx;
      return out;
  }
}

/**
 * Transforms an axis-aligned world grid footprint `[gx, gx + w) x [gy, gy + h)`
 * into view-space grid bounds `[vx0, vx1) x [vy0, vy1)` without allocating.
 */
export function footprintToViewBounds(
  gx: number,
  gy: number,
  w: number,
  h: number,
  rotation: CameraRotation,
  out: ViewBounds,
): ViewBounds {
  switch (rotation) {
    case 45:
      out.vx0 = gx;
      out.vx1 = gx + w;
      out.vy0 = gy;
      out.vy1 = gy + h;
      return out;
    case 135:
      out.vx0 = -(gy + h - 1);
      out.vx1 = -gy + 1;
      out.vy0 = gx;
      out.vy1 = gx + w;
      return out;
    case 225:
      out.vx0 = -(gx + w - 1);
      out.vx1 = -gx + 1;
      out.vy0 = -(gy + h - 1);
      out.vy1 = -gy + 1;
      return out;
    case 315:
      out.vx0 = gy;
      out.vx1 = gy + h;
      out.vy0 = -(gx + w - 1);
      out.vy1 = -gx + 1;
      return out;
  }
}

/**
 * Computes the screen-space center of a multi-tile footprint `[gx, gx + w) x [gy, gy + h)`
 * matching Unknown Horizons' `-0.5` FIFE alignment (`x + w/2 - 0.5`).
 */
export function footprintScreenCenter(
  gx: number,
  gy: number,
  w: number,
  h: number,
  rotation: CameraRotation,
  out: IsoPoint,
): IsoPoint {
  const cx = gx + w * 0.5 - 0.5;
  const cy = gy + h * 0.5 - 0.5;
  return gridToScreen(cx, cy, rotation, out);
}
