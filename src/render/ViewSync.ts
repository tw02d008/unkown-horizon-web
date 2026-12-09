import { TICK_DURATION_MS, UNIT_STRIDE, UNITS } from '../shared/constants';
import type { ProjectileView } from '../shared/types';

export interface InterpolatedUnitSlot {
  readonly id: number;
  unitTypeId: number;
  prevX: number;
  prevY: number;
  currX: number;
  currY: number;
  interpX: number;
  interpY: number;
  facingDeg: number;
  visualHeading: number;
  turnTilt: number;
  actionCode: number;
  carryFlag: number;
  stamp: number;
}

export interface InterpolatedProjectileSlot {
  readonly id: number;
  prevX: number;
  prevY: number;
  prevArc: number;
  currX: number;
  currY: number;
  currArc: number;
  interpX: number;
  interpY: number;
  interpArc: number;
  stamp: number;
}

/** Signed shortest angular difference `(toDeg - fromDeg)` in `[-180, 180)`. */
export function shortestAngleDiffDeg(fromDeg: number, toDeg: number): number {
  return ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
}

/** Circular linear interpolation between two degree headings along the shortest arc. */
export function lerpAngleDeg(fromDeg: number, toDeg: number, t: number): number {
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  const raw = fromDeg + shortestAngleDiffDeg(fromDeg, toDeg) * clamped;
  return ((raw % 360) + 360) % 360;
}

function isShipUnitType(unitTypeId: number): boolean {
  return (
    unitTypeId === UNITS.HUKER_SHIP ||
    unitTypeId === UNITS.FISHER_BOAT ||
    unitTypeId === UNITS.PIRATE_SHIP ||
    unitTypeId === UNITS.TRADER_SHIP ||
    unitTypeId === UNITS.USABLE_FISHER_BOAT ||
    unitTypeId === UNITS.FRIGATE ||
    unitTypeId === UNITS.SHIP_OF_THE_LINE
  );
}

/**
 * Synchronizes compact `Float32Array` unit snapshots from the 16-TPS Web Worker
 * and interpolates unit positions (`prev -> curr`) and smooth ship headings at 60/120 FPS
 * with zero per-frame allocations.
 */
export class ViewSync {
  private lastTick = 0;
  private lastSnapshotTimeMs = 0;
  private lastUpdateTimeMs = 0;
  private speedMultiplier = 1;
  private snapshotIntervalTicks = 1;
  private snapshotStamp = 0;
  private readonly slots = new Map<number, InterpolatedUnitSlot>();
  private readonly activeList: InterpolatedUnitSlot[] = [];
  private readonly staleIds: number[] = [];
  private readonly projSlots = new Map<number, InterpolatedProjectileSlot>();
  private readonly activeProjList: InterpolatedProjectileSlot[] = [];
  private readonly staleProjIds: number[] = [];
  private lastProjSnapshotTimeMs = 0;
  private projStamp = 0;

  setSpeedMultiplier(multiplier: number): void {
    this.speedMultiplier = Math.max(0.25, multiplier);
  }

  /** Sets how many simulation ticks each snapshot covers (1 in singleplayer, MP_TURN_TICKS in multiplayer). */
  setSnapshotIntervalTicks(ticks: number): void {
    this.snapshotIntervalTicks = Math.max(1, Math.round(ticks));
  }

  onTickAck(tick: number): void {
    this.lastTick = tick;
  }

  getLastTick(): number {
    return this.lastTick;
  }

  clear(): void {
    this.slots.clear();
    this.activeList.length = 0;
    this.projSlots.clear();
    this.activeProjList.length = 0;
    this.lastTick = 0;
    this.lastSnapshotTimeMs = 0;
    this.lastProjSnapshotTimeMs = 0;
    this.lastUpdateTimeMs = 0;
    this.snapshotStamp = 0;
    this.projStamp = 0;
  }

  onProjectileSnapshot(projectiles: readonly ProjectileView[], nowMs: number): void {
    this.lastProjSnapshotTimeMs = nowMs;
    this.projStamp++;

    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i];
      if (!p) continue;
      let slot = this.projSlots.get(p.id);
      if (!slot) {
        slot = {
          id: p.id,
          prevX: p.x,
          prevY: p.y,
          prevArc: p.arcHeight,
          currX: p.x,
          currY: p.y,
          currArc: p.arcHeight,
          interpX: p.x,
          interpY: p.y,
          interpArc: p.arcHeight,
          stamp: this.projStamp,
        };
        this.projSlots.set(p.id, slot);
      } else {
        slot.prevX = slot.currX;
        slot.prevY = slot.currY;
        slot.prevArc = slot.currArc;
        slot.currX = p.x;
        slot.currY = p.y;
        slot.currArc = p.arcHeight;
        slot.stamp = this.projStamp;
      }
    }

    this.staleProjIds.length = 0;
    for (const [id, slot] of this.projSlots) {
      if (slot.stamp !== this.projStamp) this.staleProjIds.push(id);
    }
    for (let i = 0; i < this.staleProjIds.length; i++) {
      const id = this.staleProjIds[i];
      if (id !== undefined) this.projSlots.delete(id);
    }

    this.activeProjList.length = 0;
    for (const slot of this.projSlots.values()) {
      this.activeProjList.push(slot);
    }
  }

  updateProjectilesAtTime(nowMs: number): readonly InterpolatedProjectileSlot[] {
    if (this.activeProjList.length === 0) return this.activeProjList;
    const tickMs = (TICK_DURATION_MS * this.snapshotIntervalTicks) / this.speedMultiplier;
    const rawAlpha = this.lastProjSnapshotTimeMs > 0 ? (nowMs - this.lastProjSnapshotTimeMs) / tickMs : 1;
    const alpha = rawAlpha < 0 ? 0 : rawAlpha > 1 ? 1 : rawAlpha;
    for (let i = 0; i < this.activeProjList.length; i++) {
      const slot = this.activeProjList[i];
      if (!slot) continue;
      slot.interpX = slot.prevX + (slot.currX - slot.prevX) * alpha;
      slot.interpY = slot.prevY + (slot.currY - slot.prevY) * alpha;
      slot.interpArc = slot.prevArc + (slot.currArc - slot.prevArc) * alpha;
    }
    return this.activeProjList;
  }

  onUnitSnapshot(tick: number, buffer: Float32Array, nowMs: number): void {
    const hadRenderedFrame = this.lastUpdateTimeMs > this.lastSnapshotTimeMs && this.lastSnapshotTimeMs > 0;
    this.lastTick = tick;
    this.lastSnapshotTimeMs = nowMs;
    this.snapshotStamp++;

    const count = Math.floor(buffer.length / UNIT_STRIDE);
    for (let i = 0; i < count; i++) {
      const base = i * UNIT_STRIDE;
      const id = buffer[base] ?? 0;
      const unitTypeId = buffer[base + 1] ?? 0;
      const x = buffer[base + 2] ?? 0;
      const y = buffer[base + 3] ?? 0;
      const facingDeg = buffer[base + 4] ?? 225;
      const actionCode = buffer[base + 5] ?? 0;
      const carryFlag = buffer[base + 6] ?? 0;

      let slot = this.slots.get(id);
      if (!slot) {
        slot = {
          id,
          unitTypeId,
          prevX: x,
          prevY: y,
          currX: x,
          currY: y,
          interpX: x,
          interpY: y,
          facingDeg,
          visualHeading: facingDeg,
          turnTilt: 0,
          actionCode,
          carryFlag,
          stamp: this.snapshotStamp,
        };
        this.slots.set(id, slot);
      } else {
        // C0-continuous handoff from current rendered position prevents micro-jumps under network jitter
        const useRenderedPos = hadRenderedFrame && this.snapshotIntervalTicks > 1;
        slot.prevX = useRenderedPos ? slot.interpX : slot.currX;
        slot.prevY = useRenderedPos ? slot.interpY : slot.currY;
        slot.currX = x;
        slot.currY = y;
        slot.unitTypeId = unitTypeId;
        slot.facingDeg = facingDeg;
        slot.actionCode = actionCode;
        slot.carryFlag = carryFlag;
        slot.stamp = this.snapshotStamp;
      }
    }

    this.staleIds.length = 0;
    for (const [id, slot] of this.slots) {
      if (slot.stamp !== this.snapshotStamp) {
        this.staleIds.push(id);
      }
    }
    for (let i = 0; i < this.staleIds.length; i++) {
      const id = this.staleIds[i];
      if (id !== undefined) this.slots.delete(id);
    }

    this.activeList.length = 0;
    for (const slot of this.slots.values()) {
      this.activeList.push(slot);
    }
  }

  /** Computes `alpha` in `[0, 1]` and updates all positions and smooth `visualHeading` in place without allocating. */
  updateAtTime(nowMs: number): readonly InterpolatedUnitSlot[] {
    const tickMs = (TICK_DURATION_MS * this.snapshotIntervalTicks) / this.speedMultiplier;
    const rawAlpha = this.lastSnapshotTimeMs > 0 ? (nowMs - this.lastSnapshotTimeMs) / tickMs : 1;
    const alpha = rawAlpha < 0 ? 0 : rawAlpha > 1 ? 1 : rawAlpha;
    const dtSec =
      this.lastUpdateTimeMs > 0 ? Math.min(0.1, Math.max(0, (nowMs - this.lastUpdateTimeMs) * 0.001)) : 1 / 60;
    this.lastUpdateTimeMs = nowMs;

    for (let i = 0; i < this.activeList.length; i++) {
      const slot = this.activeList[i];
      if (!slot) continue;
      slot.interpX = slot.prevX + (slot.currX - slot.prevX) * alpha;
      slot.interpY = slot.prevY + (slot.currY - slot.prevY) * alpha;

      const diff = shortestAngleDiffDeg(slot.visualHeading, slot.facingDeg);
      const turnSpeed = isShipUnitType(slot.unitTypeId) ? 8.5 * this.speedMultiplier : 18 * this.speedMultiplier;
      const blend = 1 - Math.exp(-turnSpeed * dtSec);
      slot.visualHeading = (((slot.visualHeading + diff * blend) % 360) + 360) % 360;

      const targetTilt = isShipUnitType(slot.unitTypeId) ? Math.max(-1, Math.min(1, diff / 45)) : 0;
      const tiltBlend = dtSec * 10 > 1 ? 1 : dtSec * 10;
      slot.turnTilt += (targetTilt - slot.turnTilt) * tiltBlend;
    }
    return this.activeList;
  }

  getActiveUnits(): readonly InterpolatedUnitSlot[] {
    return this.activeList;
  }
}
