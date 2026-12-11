import { FACTIONS, UNIT_ACTION_CODE, UNIT_STRIDE, UNITS } from '../../shared/constants';
import { computeWindShipSpeedMultiplier, type ExpansionItemId } from '../../shared/expansion';
import type { EmbarkedSoldierData, SavedShipState, ShipSummary, TradeRouteConfig } from '../../shared/types';
import { deltaToWorldFacingDeg } from './UnitEntity';

export type ShipState = 'IDLE' | 'SAILING' | 'TRADING';

export function defaultMaxHpForShip(unitTypeId: number): number {
  if (unitTypeId === UNITS.SHIP_OF_THE_LINE) return 380;
  if (unitTypeId === UNITS.FRIGATE) return 200;
  if (unitTypeId === UNITS.PIRATE_SHIP) return 250;
  if (unitTypeId === UNITS.TRADER_SHIP) return 100;
  return 150;
}

export function defaultTroopCapacityForShip(unitTypeId: number): number {
  if (unitTypeId === UNITS.SHIP_OF_THE_LINE) return 8;
  if (unitTypeId === UNITS.FRIGATE) return 6;
  if (unitTypeId === UNITS.HUKER_SHIP) return 4;
  return 0;
}

export class ShipEntity {
  readonly id: number;
  readonly ownerId: number;
  readonly unitTypeId: number;
  readonly name: string;
  readonly capacity = 120;
  readonly troopCapacity: number;
  readonly maxHp: number;
  hp: number;

  x: number;
  y: number;
  facingDeg = 225;
  state: ShipState = 'IDLE';
  actionCode: number = UNIT_ACTION_CODE.IDLE;

  readonly cargo = new Map<number, number>();
  readonly embarkedSoldiers: EmbarkedSoldierData[] = [];
  tradeRoute: TradeRouteConfig | null = null;
  routeStopIndex = 0;
  tradeWaitTicks = 0;
  tradeWaitRetries = 0;
  escortShipId: number | null = null;
  patrolOrigin: { x: number; y: number } | null = null;
  patrolTarget: { x: number; y: number } | null = null;
  patrolGoingToTarget = true;
  patrolWaypoints: Array<[number, number]> = [];
  patrolIndex = 0;
  raidCooldown = 0;
  attackCooldown = 0;
  isFiringTicks = 0;
  attackTargetShipId = 0;
  attackTargetBuildingId = 0;
  repairing = false;
  repairTicksLeft = 0;
  repairTotalTicks = 0;
  repairStartHp = 0;
  equippedItemId: ExpansionItemId | null = null;
  onExpedition = false;

  private path: Array<[number, number]> = [];
  private pathIndex = 0;
  private stepFromX = 0;
  private stepFromY = 0;
  private stepToX = 0;
  private stepToY = 0;
  private stepProgress = 0;
  private stepDuration = 8;

  constructor(
    id: number,
    name: string,
    startX: number,
    startY: number,
    ownerId: number = FACTIONS.PLAYER,
    unitTypeId: number = UNITS.HUKER_SHIP,
  ) {
    this.id = id;
    this.ownerId = ownerId;
    this.unitTypeId = unitTypeId;
    this.name = name;
    this.x = startX;
    this.y = startY;
    this.troopCapacity = defaultTroopCapacityForShip(unitTypeId);
    this.maxHp = defaultMaxHpForShip(unitTypeId);
    this.hp = this.maxHp;
  }

  getEffectiveCapacity(): number {
    return this.capacity + (this.equippedItemId === 'cargo_sails' ? 45 : 0);
  }

  getEffectiveMaxHp(): number {
    return this.equippedItemId === 'reinforced_hull' ? Math.round(this.maxHp * 1.35) : this.maxHp;
  }

  setPath(path: Array<[number, number]>, windAngleDeg?: number, windStrength?: number): void {
    if (path.length <= 1) {
      this.path.length = 0;
      this.pathIndex = 0;
      this.state = 'IDLE';
      this.actionCode = UNIT_ACTION_CODE.IDLE;
      return;
    }
    this.path = path;
    this.pathIndex = 0;
    this.state = 'SAILING';
    this.actionCode = UNIT_ACTION_CODE.MOVE;
    this.beginNextSegment(windAngleDeg, windStrength);
  }

  advanceMovement(windAngleDeg?: number, windStrength?: number): 'IDLE' | 'SAILING' | 'ARRIVED' {
    if (this.onExpedition || this.state !== 'SAILING' || this.path.length === 0 || this.pathIndex >= this.path.length) {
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
      this.beginNextSegment(windAngleDeg, windStrength);
    }
    return 'SAILING';
  }

  getTotalCargo(): number {
    let sum = 0;
    for (const v of this.cargo.values()) sum += v;
    return sum;
  }

  getCargo(resId: number): number {
    return this.cargo.get(resId) ?? 0;
  }

  getFreeCargoSpace(): number {
    return Math.max(0, this.getEffectiveCapacity() - this.getTotalCargo());
  }

  addCargo(resId: number, amount: number): number {
    if (amount <= 0) return 0;
    const free = Math.max(0, this.getEffectiveCapacity() - this.getTotalCargo());
    const added = Math.min(amount, free);
    if (added > 0) {
      this.cargo.set(resId, (this.cargo.get(resId) ?? 0) + added);
    }
    return added;
  }

  removeCargo(resId: number, amount: number): number {
    if (amount <= 0) return 0;
    const cur = this.cargo.get(resId) ?? 0;
    const removed = Math.min(amount, cur);
    if (removed > 0) {
      const next = cur - removed;
      if (next === 0) this.cargo.delete(resId);
      else this.cargo.set(resId, next);
    }
    return removed;
  }

  toSummary(): ShipSummary {
    const cargoObj: Record<number, number> = {};
    for (const [k, v] of this.cargo) cargoObj[k] = v;
    const repairProgress =
      this.repairing && this.repairTotalTicks > 0
        ? Math.max(0, Math.min(1, 1 - this.repairTicksLeft / this.repairTotalTicks))
        : 0;
    return {
      id: this.id,
      ownerId: this.ownerId,
      unitTypeId: this.unitTypeId,
      name: this.name,
      x: this.x,
      y: this.y,
      hp: this.hp,
      maxHp: this.getEffectiveMaxHp(),
      state: this.onExpedition ? 'EXPEDITION' : this.state,
      capacity: this.getEffectiveCapacity(),
      cargo: cargoObj,
      tradeRoute: this.tradeRoute
        ? {
            enabled: this.tradeRoute.enabled,
            stops: this.tradeRoute.stops.map((s) => ({
              ...s,
              ...(s.orders ? { orders: s.orders.map((o) => ({ ...o })) } : {}),
            })),
          }
        : null,
      ...(this.escortShipId !== null ? { escortShipId: this.escortShipId } : {}),
      ...(this.patrolOrigin && this.patrolTarget ? { patrolActive: true } : {}),
      ...(this.repairing ? { repairing: true, repairProgress } : {}),
      ...(this.troopCapacity > 0
        ? { embarkedCount: this.embarkedSoldiers.length, troopCapacity: this.troopCapacity }
        : {}),
      ...(this.equippedItemId ? { equippedItemId: this.equippedItemId } : {}),
      ...(this.onExpedition ? { onExpedition: true } : {}),
    };
  }

  writeToBuffer(out: Float32Array, offset: number): void {
    out[offset] = this.id;
    out[offset + 1] = this.unitTypeId;
    out[offset + 2] = this.x;
    out[offset + 3] = this.y;
    out[offset + 4] = this.facingDeg;
    out[offset + 5] = this.actionCode;
    out[offset + 6] = this.getTotalCargo() > 0 || this.embarkedSoldiers.length > 0 ? 1 : 0;
  }

  private beginNextSegment(windAngleDeg?: number, windStrength?: number): void {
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
    const baseDuration = dx !== 0 && dy !== 0 ? 11 : 8;
    let speedMult = this.equippedItemId === 'copper_sheathing' ? 1.22 : 1.0;
    if (windAngleDeg !== undefined && windStrength !== undefined) {
      speedMult *= computeWindShipSpeedMultiplier(this.facingDeg, windAngleDeg, windStrength);
    }
    this.stepDuration = Math.max(4, Math.round(baseDuration / speedMult));
    this.stepProgress = 0;
  }

  toSavedState(): SavedShipState {
    const cargoObj: Record<number, number> = {};
    for (const [k, v] of this.cargo) cargoObj[k] = v;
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
      cargo: cargoObj,
      ...(this.embarkedSoldiers.length > 0
        ? { embarkedSoldiers: this.embarkedSoldiers.map((s) => ({ ...s })) }
        : {}),
      tradeRoute: this.tradeRoute
        ? { enabled: this.tradeRoute.enabled, stops: this.tradeRoute.stops.map((s) => ({ ...s })) }
        : null,
      routeStopIndex: this.routeStopIndex,
      tradeWaitTicks: this.tradeWaitTicks,
      ...(this.escortShipId !== null ? { escortShipId: this.escortShipId } : {}),
      ...(this.patrolOrigin && this.patrolTarget
        ? {
            patrolOrigin: { ...this.patrolOrigin },
            patrolTarget: { ...this.patrolTarget },
            patrolGoingToTarget: this.patrolGoingToTarget,
          }
        : {}),
      patrolWaypoints: this.patrolWaypoints.map((w) => [w[0], w[1]]),
      patrolIndex: this.patrolIndex,
      raidCooldown: this.raidCooldown,
      hp: this.hp,
      maxHp: this.maxHp,
      attackCooldown: this.attackCooldown,
      isFiringTicks: this.isFiringTicks,
      attackTargetShipId: this.attackTargetShipId,
      attackTargetBuildingId: this.attackTargetBuildingId,
      ...(this.repairing
        ? {
            repairing: true,
            repairTicksLeft: this.repairTicksLeft,
            repairTotalTicks: this.repairTotalTicks,
            repairStartHp: this.repairStartHp,
          }
        : {}),
      path: this.path.map((p) => [p[0], p[1]]),
      pathIndex: this.pathIndex,
      stepFromX: this.stepFromX,
      stepFromY: this.stepFromY,
      stepToX: this.stepToX,
      stepToY: this.stepToY,
      stepProgress: this.stepProgress,
      stepDuration: this.stepDuration,
      ...(this.equippedItemId ? { equippedItemId: this.equippedItemId } : {}),
      ...(this.onExpedition ? { onExpedition: true } : {}),
    };
  }

  static fromSavedState(saved: SavedShipState): ShipEntity {
    const ship = new ShipEntity(
      saved.id,
      saved.name,
      saved.x,
      saved.y,
      saved.ownerId ?? FACTIONS.PLAYER,
      saved.unitTypeId ?? UNITS.HUKER_SHIP,
    );
    ship.facingDeg = saved.facingDeg;
    ship.state = saved.state;
    ship.actionCode = saved.actionCode;
    for (const [key, amt] of Object.entries(saved.cargo)) {
      const resId = Number.parseInt(key, 10);
      if (Number.isFinite(resId) && amt > 0) ship.cargo.set(resId, amt);
    }
    if (saved.embarkedSoldiers) {
      for (const s of saved.embarkedSoldiers) ship.embarkedSoldiers.push({ ...s });
    }
    ship.tradeRoute = saved.tradeRoute
      ? { enabled: saved.tradeRoute.enabled, stops: saved.tradeRoute.stops.map((s) => ({ ...s })) }
      : null;
    ship.routeStopIndex = saved.routeStopIndex;
    ship.tradeWaitTicks = saved.tradeWaitTicks;
    ship.escortShipId = saved.escortShipId ?? null;
    ship.patrolOrigin = saved.patrolOrigin ? { ...saved.patrolOrigin } : null;
    ship.patrolTarget = saved.patrolTarget ? { ...saved.patrolTarget } : null;
    ship.patrolGoingToTarget = saved.patrolGoingToTarget ?? true;
    ship.patrolWaypoints = saved.patrolWaypoints ? saved.patrolWaypoints.map((w) => [w[0], w[1]]) : [];
    ship.patrolIndex = saved.patrolIndex ?? 0;
    ship.raidCooldown = saved.raidCooldown ?? 0;
    ship.equippedItemId = saved.equippedItemId ?? null;
    ship.onExpedition = saved.onExpedition ?? false;
    ship.hp = saved.hp ?? ship.getEffectiveMaxHp();
    ship.attackCooldown = saved.attackCooldown ?? 0;
    ship.isFiringTicks = saved.isFiringTicks ?? 0;
    ship.attackTargetShipId = saved.attackTargetShipId ?? 0;
    ship.attackTargetBuildingId = saved.attackTargetBuildingId ?? 0;
    ship.repairing = saved.repairing ?? false;
    ship.repairTicksLeft = saved.repairTicksLeft ?? 0;
    ship.repairTotalTicks = saved.repairTotalTicks ?? 0;
    ship.repairStartHp = saved.repairStartHp ?? ship.hp;
    ship.path = saved.path.map((p) => [p[0], p[1]]);
    ship.pathIndex = saved.pathIndex;
    ship.stepFromX = saved.stepFromX;
    ship.stepFromY = saved.stepFromY;
    ship.stepToX = saved.stepToX;
    ship.stepToY = saved.stepToY;
    ship.stepProgress = saved.stepProgress;
    ship.stepDuration = saved.stepDuration;
    return ship;
  }
}

export const SHIP_BUFFER_STRIDE = UNIT_STRIDE;
