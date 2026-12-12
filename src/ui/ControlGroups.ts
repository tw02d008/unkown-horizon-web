export type ControlGroupSlot = 1 | 2 | 3 | 4 | 5;

export const CONTROL_GROUP_SLOTS: readonly ControlGroupSlot[] = [1, 2, 3, 4, 5];

export type ControlGroupTarget =
  | { readonly kind: 'ship'; readonly shipId: number; readonly label: string }
  | { readonly kind: 'groundUnit'; readonly unitId: number; readonly label: string }
  | { readonly kind: 'building'; readonly buildingId: number; readonly label: string }
  | { readonly kind: 'camera'; readonly x: number; readonly y: number; readonly label: string };

export function controlGroupIcon(target: ControlGroupTarget): string {
  switch (target.kind) {
    case 'ship':
      return '⛵';
    case 'groundUnit':
      return '⚔';
    case 'building':
      return '🏛';
    case 'camera':
      return '📍';
  }
}

/**
 * Pure, DOM-free manager for RTS-style Control Groups (Strg+1..5 assign, 1..5 recall, double-tap center).
 */
export class ControlGroupManager {
  private readonly slots = new Map<ControlGroupSlot, ControlGroupTarget>();
  private lastRecallSlot: ControlGroupSlot | null = null;
  private lastRecallMs = 0;

  assign(slot: ControlGroupSlot, target: ControlGroupTarget): void {
    this.slots.set(slot, target);
  }

  get(slot: ControlGroupSlot): ControlGroupTarget | null {
    return this.slots.get(slot) ?? null;
  }

  clear(slot: ControlGroupSlot): boolean {
    return this.slots.delete(slot);
  }

  clearAll(): void {
    this.slots.clear();
    this.lastRecallSlot = null;
    this.lastRecallMs = 0;
  }

  /**
   * Records a recall press and returns true if this press counts as a double-tap
   * (same slot within `windowMs`, default 420 ms) to center the camera.
   */
  recordRecall(slot: ControlGroupSlot, nowMs: number, windowMs = 420): boolean {
    const isDouble = this.lastRecallSlot === slot && nowMs - this.lastRecallMs <= windowMs;
    this.lastRecallSlot = slot;
    this.lastRecallMs = nowMs;
    return isDouble;
  }

  /** Removes stale entity references when ships, units, or buildings are destroyed/demolished. */
  prune(
    validShipIds: ReadonlySet<number>,
    validUnitIds: ReadonlySet<number>,
    validBuildingIds: ReadonlySet<number>,
  ): boolean {
    let changed = false;
    for (const [slot, target] of [...this.slots.entries()]) {
      if (target.kind === 'ship' && !validShipIds.has(target.shipId)) {
        this.slots.delete(slot);
        changed = true;
      } else if (target.kind === 'groundUnit' && !validUnitIds.has(target.unitId)) {
        this.slots.delete(slot);
        changed = true;
      } else if (target.kind === 'building' && !validBuildingIds.has(target.buildingId)) {
        this.slots.delete(slot);
        changed = true;
      }
    }
    return changed;
  }

  getAll(): ReadonlyArray<{ slot: ControlGroupSlot; target: ControlGroupTarget | null }> {
    return CONTROL_GROUP_SLOTS.map((slot) => ({ slot, target: this.slots.get(slot) ?? null }));
  }
}

export interface ControlGroupBarCallbacks {
  onRecall: (slot: ControlGroupSlot, forceCenter: boolean) => void;
  onAssign: (slot: ControlGroupSlot) => void;
  onClear: (slot: ControlGroupSlot) => void;
}

/**
 * Compact 5-slot HUD strip allowing mouse/touch users to assign, recall, double-click center,
 * or right-click clear Control Groups 1..5 alongside keyboard Strg+1..5 / 1..5.
 */
export class ControlGroupBar {
  private readonly root = document.getElementById('control-groups-bar');
  private readonly buttons = new Map<ControlGroupSlot, HTMLButtonElement>();
  private callbacks: ControlGroupBarCallbacks | null = null;
  private lastClickSlot: ControlGroupSlot | null = null;
  private lastClickMs = 0;

  bind(callbacks: ControlGroupBarCallbacks): void {
    this.callbacks = callbacks;
    if (!this.root) return;
    this.root.replaceChildren();
    this.buttons.clear();

    for (const slot of CONTROL_GROUP_SLOTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ctrl-group-chip empty';
      btn.dataset['slot'] = String(slot);
      btn.onclick = (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) {
          this.callbacks?.onAssign(slot);
          return;
        }
        const now = performance.now();
        const isDbl = this.lastClickSlot === slot && now - this.lastClickMs <= 420;
        this.lastClickSlot = slot;
        this.lastClickMs = now;
        this.callbacks?.onRecall(slot, isDbl);
      };
      btn.oncontextmenu = (e) => {
        e.preventDefault();
        this.callbacks?.onClear(slot);
      };
      this.buttons.set(slot, btn);
      this.root.appendChild(btn);
    }
  }

  render(manager: ControlGroupManager, activeSlot: ControlGroupSlot | null = null): void {
    const entries = manager.getAll();
    const hasAnyAssigned = entries.some((e) => e.target !== null);
    this.root?.classList.toggle('all-empty', !hasAnyAssigned);
    for (const { slot, target } of entries) {
      const btn = this.buttons.get(slot);
      if (!btn) continue;
      btn.classList.toggle('empty', target === null);
      btn.classList.toggle('active', target !== null && slot === activeSlot);
      if (!target) {
        btn.innerHTML = `<span class="cg-num">${slot}</span><span class="cg-lbl">·</span>`;
        btn.title = `Kontrollgruppe ${slot} (leer) — Strg+${slot} zum Zuweisen (Auswahl oder Kamera-Ort)`;
      } else {
        const icon = controlGroupIcon(target);
        const short = target.label.length > 12 ? `${target.label.slice(0, 11)}…` : target.label;
        btn.innerHTML = `<span class="cg-num">${slot}</span><span class="cg-lbl">${icon} ${short}</span>`;
        btn.title = `Gruppe ${slot}: ${target.label} · Klick/${slot} = Auswählen · Doppelklick = Zentrieren · Rechtsklick = Leeren`;
      }
    }
  }
}
