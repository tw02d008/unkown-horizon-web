import { TICK_DURATION_MS, UNIT_STRIDE } from '../shared/constants';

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
  actionCode: number;
  carryFlag: number;
  stamp: number;
}

/**
 * Synchronizes compact `Float32Array` unit snapshots from the 16-TPS Web Worker
 * and interpolates unit positions (`prev -> curr`) at 60/120 FPS with zero per-frame allocations.
 */
export class ViewSync {
  private lastTick = 0;
  private lastSnapshotTimeMs = 0;
  private speedMultiplier = 1;
  private snapshotStamp = 0;
  private readonly slots = new Map<number, InterpolatedUnitSlot>();
  private readonly activeList: InterpolatedUnitSlot[] = [];
  private readonly staleIds: number[] = [];

  setSpeedMultiplier(multiplier: number): void {
    this.speedMultiplier = Math.max(0.25, multiplier);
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
    this.lastTick = 0;
    this.snapshotStamp = 0;
  }

  onUnitSnapshot(tick: number, buffer: Float32Array, nowMs: number): void {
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
          actionCode,
          carryFlag,
          stamp: this.snapshotStamp,
        };
        this.slots.set(id, slot);
      } else {
        slot.prevX = slot.currX;
        slot.prevY = slot.currY;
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

  /** Computes `alpha` in `[0, 1]` and updates all `interpX / interpY` in place without allocating. */
  updateAtTime(nowMs: number): readonly InterpolatedUnitSlot[] {
    const tickMs = TICK_DURATION_MS / this.speedMultiplier;
    const rawAlpha = this.lastSnapshotTimeMs > 0 ? (nowMs - this.lastSnapshotTimeMs) / tickMs : 1;
    const alpha = rawAlpha < 0 ? 0 : rawAlpha > 1 ? 1 : rawAlpha;

    for (let i = 0; i < this.activeList.length; i++) {
      const slot = this.activeList[i];
      if (!slot) continue;
      slot.interpX = slot.prevX + (slot.currX - slot.prevX) * alpha;
      slot.interpY = slot.prevY + (slot.currY - slot.prevY) * alpha;
    }
    return this.activeList;
  }

  getActiveUnits(): readonly InterpolatedUnitSlot[] {
    return this.activeList;
  }
}
