import { UNIT_ACTION_CODE, UNIT_STRIDE } from '../../shared/constants';
import type { SavedCollectorState } from '../../shared/types';

export type CollectorState = 'IDLE' | 'MOVE_TO_TARGET' | 'WORK_AT_TARGET' | 'MOVE_HOME';

const DIRECTIONS_8: readonly number[] = [0, 45, 90, 135, 180, 225, 270, 315];

/**
 * Converts a world-grid movement vector `(dx, dy)` into Unknown Horizons' 8-way sprite facing angle
 * (`0° = screen right (+x, -y)`, counter-clockwise every 45°).
 */
export function deltaToWorldFacingDeg(dx: number, dy: number, fallback = 225): number {
  if (dx === 0 && dy === 0) return fallback;
  const sx = dx - dy;
  const sy = dx + dy;
  const deg = (Math.atan2(-sy, sx) * 180) / Math.PI;
  const normalized = ((Math.round(deg / 45) * 45) % 360 + 360) % 360;
  return DIRECTIONS_8.includes(normalized) ? normalized : fallback;
}

export class CollectorUnit {
  readonly id: number;
  readonly unitTypeId: number;
  readonly homeBuildingId: number;
  readonly capacity: number;

  x: number;
  y: number;
  facingDeg = 225;
  state: CollectorState = 'IDLE';
  actionCode: number = UNIT_ACTION_CODE.IDLE;
  carryResource = 0;
  carryAmount = 0;
  requestedResId = 0;

  targetBuildingId = 0;
  targetTileX = 0;
  targetTileY = 0;
  workTicksLeft = 0;
  waitTicksLeft = 0;

  private path: Array<[number, number]> = [];
  private pathIndex = 0;
  private stepFromX = 0;
  private stepFromY = 0;
  private stepToX = 0;
  private stepToY = 0;
  private stepProgress = 0;
  private stepDuration = 12;

  constructor(
    id: number,
    unitTypeId: number,
    homeBuildingId: number,
    startX: number,
    startY: number,
    capacity = 8,
  ) {
    this.id = id;
    this.unitTypeId = unitTypeId;
    this.homeBuildingId = homeBuildingId;
    this.x = startX;
    this.y = startY;
    this.capacity = capacity;
  }

  assignOutboundPath(
    targetBuildingId: number,
    path: Array<[number, number]>,
    carryRes = 0,
    carryAmt = 0,
    getRoadTier?: (x: number, y: number) => number,
  ): void {
    this.targetBuildingId = targetBuildingId;
    this.path = path;
    this.pathIndex = 0;
    this.carryResource = carryRes;
    this.carryAmount = carryAmt;
    this.state = 'MOVE_TO_TARGET';
    this.actionCode = UNIT_ACTION_CODE.MOVE;
    this.beginNextSegment(getRoadTier);
  }

  startReturnHome(workTicks = 16): void {
    this.state = 'WORK_AT_TARGET';
    this.actionCode = UNIT_ACTION_CODE.WORK;
    this.workTicksLeft = workTicks;
  }

  advanceMovement(getRoadTier?: (x: number, y: number) => number): 'MOVING' | 'ARRIVED_TARGET' | 'ARRIVED_HOME' {
    if (this.path.length === 0 || this.pathIndex >= this.path.length) {
      return this.state === 'MOVE_TO_TARGET' ? 'ARRIVED_TARGET' : 'ARRIVED_HOME';
    }

    this.stepProgress++;
    const t = Math.min(1, this.stepProgress / this.stepDuration);
    this.x = this.stepFromX + (this.stepToX - this.stepFromX) * t;
    this.y = this.stepFromY + (this.stepToY - this.stepFromY) * t;

    if (this.stepProgress >= this.stepDuration) {
      this.x = this.stepToX;
      this.y = this.stepToY;
      this.pathIndex++;
      if (this.pathIndex >= this.path.length) {
        this.actionCode = UNIT_ACTION_CODE.IDLE;
        return this.state === 'MOVE_TO_TARGET' ? 'ARRIVED_TARGET' : 'ARRIVED_HOME';
      }
      this.beginNextSegment(getRoadTier);
    }
    return 'MOVING';
  }

  flipToReturnPath(getRoadTier?: (x: number, y: number) => number): void {
    this.path.reverse();
    this.pathIndex = 0;
    this.state = 'MOVE_HOME';
    this.actionCode = UNIT_ACTION_CODE.MOVE;
    this.beginNextSegment(getRoadTier);
  }

  resetIdle(homeX: number, homeY: number, waitTicks = 16): void {
    this.x = homeX;
    this.y = homeY;
    this.state = 'IDLE';
    this.actionCode = UNIT_ACTION_CODE.IDLE;
    this.targetBuildingId = 0;
    this.targetTileX = 0;
    this.targetTileY = 0;
    this.carryResource = 0;
    this.carryAmount = 0;
    this.requestedResId = 0;
    this.path.length = 0;
    this.pathIndex = 0;
    this.waitTicksLeft = waitTicks;
  }

  isVisible(): boolean {
    return this.state !== 'IDLE';
  }

  writeToBuffer(out: Float32Array, offset: number): void {
    out[offset] = this.id;
    out[offset + 1] = this.unitTypeId;
    out[offset + 2] = this.x;
    out[offset + 3] = this.y;
    out[offset + 4] = this.facingDeg;
    out[offset + 5] = this.actionCode;
    out[offset + 6] = this.carryAmount > 0 ? 1 : 0;
  }

  private beginNextSegment(getRoadTier?: (x: number, y: number) => number): void {
    if (this.pathIndex === 0 && this.path.length > 0) {
      const first = this.path[0];
      if (first) {
        this.x = first[0];
        this.y = first[1];
      }
      this.pathIndex = 1;
    }
    const nextPt = this.path[this.pathIndex];
    if (!nextPt) return;

    this.stepFromX = this.x;
    this.stepFromY = this.y;
    this.stepToX = nextPt[0];
    this.stepToY = nextPt[1];
    const dx = this.stepToX - this.stepFromX;
    const dy = this.stepToY - this.stepFromY;
    this.facingDeg = deltaToWorldFacingDeg(dx, dy, this.facingDeg);
    const onGravel =
      getRoadTier !== undefined &&
      (getRoadTier(Math.round(this.stepToX), Math.round(this.stepToY)) >= 2 ||
        getRoadTier(Math.round(this.stepFromX), Math.round(this.stepFromY)) >= 2);
    const isDiag = dx !== 0 && dy !== 0;
    this.stepDuration = onGravel ? (isDiag ? 11 : 8) : isDiag ? 17 : 12;
    this.stepProgress = 0;
  }

  toSavedState(): SavedCollectorState {
    return {
      id: this.id,
      unitTypeId: this.unitTypeId,
      homeBuildingId: this.homeBuildingId,
      x: this.x,
      y: this.y,
      capacity: this.capacity,
      state: this.state,
      waitTicksLeft: this.waitTicksLeft,
      workTicksLeft: this.workTicksLeft,
      targetBuildingId: this.targetBuildingId,
      ...(this.targetTileX !== 0 || this.targetTileY !== 0
        ? { targetTileX: this.targetTileX, targetTileY: this.targetTileY }
        : {}),
      carryResource: this.carryResource,
      carryAmount: this.carryAmount,
      requestedResId: this.requestedResId,
      facingDeg: this.facingDeg,
      actionCode: this.actionCode,
      path: this.path.map((p) => [p[0], p[1]]),
      pathIndex: this.pathIndex,
      stepFromX: this.stepFromX,
      stepFromY: this.stepFromY,
      stepToX: this.stepToX,
      stepToY: this.stepToY,
      stepProgress: this.stepProgress,
      stepDuration: this.stepDuration,
    };
  }

  static fromSavedState(saved: SavedCollectorState): CollectorUnit {
    const unit = new CollectorUnit(
      saved.id,
      saved.unitTypeId,
      saved.homeBuildingId,
      saved.x,
      saved.y,
      saved.capacity,
    );
    unit.state = saved.state;
    unit.waitTicksLeft = saved.waitTicksLeft;
    unit.workTicksLeft = saved.workTicksLeft;
    unit.targetBuildingId = saved.targetBuildingId;
    unit.targetTileX = saved.targetTileX ?? 0;
    unit.targetTileY = saved.targetTileY ?? 0;
    unit.carryResource = saved.carryResource;
    unit.carryAmount = saved.carryAmount;
    unit.requestedResId = saved.requestedResId;
    unit.facingDeg = saved.facingDeg;
    unit.actionCode = saved.actionCode;
    unit.path = saved.path.map((p) => [p[0], p[1]]);
    unit.pathIndex = saved.pathIndex;
    unit.stepFromX = saved.stepFromX;
    unit.stepFromY = saved.stepFromY;
    unit.stepToX = saved.stepToX;
    unit.stepToY = saved.stepToY;
    unit.stepProgress = saved.stepProgress;
    unit.stepDuration = saved.stepDuration;
    return unit;
  }
}

export const UNIT_BUFFER_STRIDE = UNIT_STRIDE;
