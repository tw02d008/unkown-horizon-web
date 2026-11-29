import { RES } from '../../shared/constants';
import type { StorageDef } from '../../shared/types';

/** Per-building finite slot inventory (e.g. Lumberjack trees/boards, House food). */
export class SlotStorage {
  private readonly amounts = new Map<number, number>();
  private readonly limits = new Map<number, number>();

  constructor(def: StorageDef | null) {
    if (def?.slotSizes) {
      for (const [key, limit] of Object.entries(def.slotSizes)) {
        const resId = Number.parseInt(key, 10);
        if (Number.isFinite(resId) && limit > 0) {
          this.limits.set(resId, limit);
        }
      }
    }
  }

  get(resId: number): number {
    return this.amounts.get(resId) ?? 0;
  }

  getLimit(resId: number): number {
    return this.limits.get(resId) ?? 0;
  }

  getFree(resId: number): number {
    return Math.max(0, this.getLimit(resId) - this.get(resId));
  }

  add(resId: number, amount: number): number {
    if (amount <= 0) return 0;
    const free = this.getFree(resId);
    const added = Math.min(amount, free);
    if (added > 0) {
      this.amounts.set(resId, this.get(resId) + added);
    }
    return added;
  }

  remove(resId: number, amount: number): number {
    if (amount <= 0) return 0;
    const cur = this.get(resId);
    const removed = Math.min(amount, cur);
    if (removed > 0) {
      this.amounts.set(resId, cur - removed);
    }
    return removed;
  }

  has(resId: number, amount: number): boolean {
    return this.get(resId) >= amount;
  }

  toSnapshot(): Record<number, number> {
    const out: Record<number, number> = {};
    for (const [k, v] of this.amounts) {
      if (v > 0) out[k] = v;
    }
    return out;
  }

  restoreSnapshot(snapshot: Record<number, number>): void {
    this.amounts.clear();
    for (const [key, amt] of Object.entries(snapshot)) {
      const resId = Number.parseInt(key, 10);
      if (Number.isFinite(resId) && amt > 0) {
        const cap = this.limits.get(resId);
        this.amounts.set(resId, cap !== undefined ? Math.min(amt, cap) : amt);
      }
    }
  }
}

export interface PlayerWallet {
  gold: number;
}

/** Per-settlement resource pool sharing a global player Gold wallet. */
export class SettlementInventory {
  readonly resources: Record<number, number>;
  private readonly wallet: PlayerWallet;

  constructor(wallet: PlayerWallet, initialGoods: Record<number, number> = {}) {
    this.wallet = wallet;
    this.resources = { ...initialGoods, [RES.GOLD]: wallet.gold };
  }

  get(resId: number): number {
    if (resId === RES.GOLD) return this.wallet.gold;
    return this.resources[resId] ?? 0;
  }

  add(resId: number, amount: number): void {
    if (amount <= 0) return;
    if (resId === RES.GOLD) {
      this.wallet.gold += amount;
      this.resources[RES.GOLD] = this.wallet.gold;
      return;
    }
    this.resources[resId] = this.get(resId) + amount;
  }

  consume(resId: number, amount: number): boolean {
    if (amount <= 0) return true;
    if (resId === RES.GOLD) {
      if (this.wallet.gold < amount) return false;
      this.wallet.gold -= amount;
      this.resources[RES.GOLD] = this.wallet.gold;
      return true;
    }
    const cur = this.get(resId);
    if (cur < amount) return false;
    this.resources[resId] = cur - amount;
    return true;
  }

  toSnapshot(): Record<number, number> {
    return { ...this.resources, [RES.GOLD]: this.wallet.gold };
  }
}
