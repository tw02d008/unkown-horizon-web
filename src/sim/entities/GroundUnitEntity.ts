import { FACTIONS, UNIT_ACTION_CODE, UNIT_STRIDE, UNITS } from '../../shared/constants';
import type { GroundUnitSummary, SavedGroundUnitState } from '../../shared/types';
import { deltaToWorldFacingDeg } from './UnitEntity';

export type GroundUnitState = 'IDLE' | 'MARCHING' | 'FIGHTING';

export class GroundUnitEntity {
  readonly id: number;
  readonly ownerId: number;
  readonly unitTypeId: number;
  readonly name: string;
  readonly maxHp: number;
  readonly attackRange: number;
  readonly attackDamage: number;
  readonly buildingDamage: number;
  readonly attackCooldownTicks: number;
  hp: number;

  x: number;
  y: number;
  facingDeg = 225;
  state: GroundUnitState = 'IDLE';
  actionCode: number = UNIT_ACTION_CODE.IDLE;

  attackCooldown = 0;
  isAttackingTicks = 0;
  targetUnitId = 0;
  targetBuildingId = 0;

  private path: Array<[number, number]> = [];
  private pathIndex = 0;
  private stepFromX = 0;
  private stepFromY = 0;
  private stepToX = 0;
  private stepToY = 0;
  private stepProgress = 0;
  private stepDuration = 6;

  constructor(
    id: number,
    name: string,
    startX: number,
    startY: number,
    ownerId: number = FACTIONS.PLAYER,
    unitTypeId: number = UNITS.SWORDSMAN,
  ) {
    this.id = id;
    this.ownerId = ownerId;
    this.unitTypeId = unitTypeId;
    this.name = name;
    this.x = startX;
    this.y = startY;
    if (unitTypeId === UNITS.SIEGE_CANNON) {
      this.maxHp = 110;
      this.attackRange = 7.5;
      this.attackDamage = 14;
      this.buildingDamage = 38;
      this.attackCooldownTicks = 30;
    } else if (unitTypeId === UNITS.MUSKETEER) {
      this.maxHp = 75;
      this.attackRange = 6.5;
      this.attackDamage = 16;
      this.buildingDamage = 12;
      this.attackCooldownTicks = 22;
    } else {
      this.maxHp = 120;
      this.attackRange = 1.85;
      this.attackDamage = 18;
      this.buildingDamage = 14;
      this.attackCooldownTicks = 18;
    }
    this.hp = this.maxHp;
  }

  setPath(path: Array<[number, number]>): void {
    if (path.length <= 1) {
      this.path.length = 0;
      this.pathIndex = 0;
      this.state = 'IDLE';
      this.actionCode = UNIT_ACTION_CODE.IDLE;
      return;
    }
    this.path = path;
    this.pathIndex = 0;
    this.state = 'MARCHING';
    this.actionCode = UNIT_ACTION_CODE.MOVE;
    this.beginNextSegment();
  }

  advanceMovement(): 'IDLE' | 'MARCHING' | 'ARRIVED' {
    if (this.state !== 'MARCHING' || this.path.length === 0 || this.pathIndex >= this.path.length) {
      return 'IDLE';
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
        this.state = 'IDLE';
        this.actionCode = UNIT_ACTION_CODE.IDLE;
        this.path.length = 0;
        return 'ARRIVED';
      }
      this.beginNextSegment();
    }
    return 'MARCHING';
  }

  writeToBuffer(out: Float32Array, offset: number): void {
    out[offset] = this.id;
    out[offset + 1] = this.unitTypeId;
    out[offset + 2] = this.x;
    out[offset + 3] = this.y;
    out[offset + 4] = this.facingDeg;
    out[offset + 5] = this.actionCode;
    out[offset + 6] = 0;
  }

  toSummary(): GroundUnitSummary {
    return {
      id: this.id,
      ownerId: this.ownerId,
      unitTypeId: this.unitTypeId,
      name: this.name,
      x: this.x,
      y: this.y,
      hp: this.hp,
      maxHp: this.maxHp,
      state: this.state,
    };
  }

  toSavedState(): SavedGroundUnitState {
    return {
      id: this.id,
      ownerId: this.ownerId,
      unitTypeId: this.unitTypeId,
      name: this.name,
      x: this.x,
      y: this.y,
      facingDeg: this.facingDeg,
      state: this.state,
      actionCode: this.actionCode,
      hp: this.hp,
      maxHp: this.maxHp,
      attackCooldown: this.attackCooldown,
      isAttackingTicks: this.isAttackingTicks,
      targetUnitId: this.targetUnitId,
      targetBuildingId: this.targetBuildingId,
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

  static fromSavedState(saved: SavedGroundUnitState): GroundUnitEntity {
    const unit = new GroundUnitEntity(
      saved.id,
      saved.name,
      saved.x,
      saved.y,
      saved.ownerId,
      saved.unitTypeId,
    );
    unit.facingDeg = saved.facingDeg;
    unit.state = saved.state;
    unit.actionCode = saved.actionCode;
    unit.hp = saved.hp;
    unit.attackCooldown = saved.attackCooldown;
    unit.isAttackingTicks = saved.isAttackingTicks;
    unit.targetUnitId = saved.targetUnitId;
    unit.targetBuildingId = saved.targetBuildingId;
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

  private beginNextSegment(): void {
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
    const diag = dx !== 0 && dy !== 0;
    this.stepDuration =
      this.unitTypeId === UNITS.SIEGE_CANNON ? (diag ? 13 : 9) : diag ? 9 : 6;
    this.stepProgress = 0;
  }
}

export const GROUND_UNIT_STRIDE = UNIT_STRIDE;
