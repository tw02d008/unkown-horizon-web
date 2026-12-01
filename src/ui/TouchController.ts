export type TouchUiPreference = 'auto' | 'touch' | 'desktop';

export const TOUCH_PREF_STORAGE_KEY = 'uh_touch_ui_pref';
export const TOUCH_TAP_SLOP_PX = 14;
export const MOUSE_TAP_SLOP_PX = 8;
export const TOUCH_LONG_PRESS_MS = 450;

export function parseTouchPreference(raw: string | null | undefined): TouchUiPreference {
  if (raw === 'touch' || raw === 'desktop' || raw === 'auto') return raw;
  return 'auto';
}

/**
 * Detects touch-first devices including iPadOS Safari (which reports a macOS UA
 * string, so `navigator.maxTouchPoints > 1` and `(pointer: coarse)` are checked).
 */
export function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const maxTouch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
  return coarse || maxTouch > 0;
}

export interface TrackedPointer {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly startX: number;
  readonly startY: number;
  lastX: number;
  lastY: number;
  maxDistPx: number;
}

export type GestureUpResult = 'tap' | 'drag' | 'pinch' | 'longpress-consumed' | 'ignore';

/**
 * Pure multi-touch gesture classifier separating single-finger taps from camera
 * drags, two-finger pinch-zooms, and long-press secondary commands.
 */
export class TouchGestureTracker {
  private readonly pointers = new Map<number, TrackedPointer>();
  private wasMultiTouch = false;
  private longPressConsumed = false;

  get activeCount(): number {
    return this.pointers.size;
  }

  get isMultiTouch(): boolean {
    return this.wasMultiTouch || this.pointers.size > 1;
  }

  getPrimaryPointer(): TrackedPointer | null {
    for (const p of this.pointers.values()) return p;
    return null;
  }

  onPointerDown(
    pointerId: number,
    x: number,
    y: number,
    pointerType: string,
  ): { isMultiTouch: boolean; isFirstPointer: boolean } {
    const isFirstPointer = this.pointers.size === 0;
    if (isFirstPointer) {
      this.wasMultiTouch = false;
      this.longPressConsumed = false;
    }
    this.pointers.set(pointerId, {
      pointerId,
      pointerType,
      startX: x,
      startY: y,
      lastX: x,
      lastY: y,
      maxDistPx: 0,
    });
    if (this.pointers.size > 1) {
      this.wasMultiTouch = true;
    }
    return { isMultiTouch: this.wasMultiTouch, isFirstPointer };
  }

  onPointerMove(
    pointerId: number,
    x: number,
    y: number,
  ): { movedBeyondTap: boolean; activeCount: number } {
    const p = this.pointers.get(pointerId);
    if (!p) return { movedBeyondTap: false, activeCount: this.pointers.size };
    p.lastX = x;
    p.lastY = y;
    const dist = Math.hypot(x - p.startX, y - p.startY);
    if (dist > p.maxDistPx) p.maxDistPx = dist;
    const slop = p.pointerType === 'mouse' ? MOUSE_TAP_SLOP_PX : TOUCH_TAP_SLOP_PX;
    return { movedBeyondTap: p.maxDistPx > slop, activeCount: this.pointers.size };
  }

  markLongPressConsumed(): void {
    this.longPressConsumed = true;
  }

  onPointerUp(pointerId: number, x: number, y: number): GestureUpResult {
    const p = this.pointers.get(pointerId);
    if (!p) return 'ignore';
    const dist = Math.hypot(x - p.startX, y - p.startY);
    if (dist > p.maxDistPx) p.maxDistPx = dist;
    const slop = p.pointerType === 'mouse' ? MOUSE_TAP_SLOP_PX : TOUCH_TAP_SLOP_PX;
    this.pointers.delete(pointerId);

    const remaining = this.pointers.size;
    if (remaining > 0) {
      return 'pinch';
    }
    const wasMulti = this.wasMultiTouch;
    const wasLong = this.longPressConsumed;
    this.wasMultiTouch = false;
    this.longPressConsumed = false;

    if (wasMulti) return 'pinch';
    if (wasLong) return 'longpress-consumed';
    if (p.maxDistPx <= slop) return 'tap';
    return 'drag';
  }

  onPointerCancel(pointerId: number): void {
    this.pointers.delete(pointerId);
    if (this.pointers.size === 0) {
      this.wasMultiTouch = false;
      this.longPressConsumed = false;
    }
  }

  reset(): void {
    this.pointers.clear();
    this.wasMultiTouch = false;
    this.longPressConsumed = false;
  }
}

export type TouchActionBarState =
  | { kind: 'hidden' }
  | {
      kind: 'build';
      title: string;
      subtitle: string;
      hasTarget: boolean;
      valid: boolean;
    }
  | {
      kind: 'road';
      drawMode: boolean;
    }
  | {
      kind: 'demolish';
      hasTarget: boolean;
      targetLabel: string;
    }
  | {
      kind: 'eyedropper';
    }
  | {
      kind: 'pathTest';
      hasStart: boolean;
    }
  | {
      kind: 'unit';
      unitKind: 'ship' | 'soldier';
      name: string;
      hint: string;
    };

export interface TouchActionBarCallbacks {
  onConfirmBuild: () => void;
  onRotateBuild: () => void;
  onToggleRoadMode: () => void;
  onConfirmDemolish: () => void;
  onCancelTool: () => void;
  onFocusSelectedUnit: () => void;
  onDeselectUnit: () => void;
}

/**
 * Floating iPad/touch context bar above the build dock for 2-step building
 * confirmation, road draw/pan switching, demolish confirmation, and unit commands.
 */
export class TouchActionBar {
  private readonly root = document.getElementById('touch-action-bar');
  private readonly rippleEl = document.getElementById('touch-ripple');
  private callbacks: TouchActionBarCallbacks | null = null;
  private rippleTimer: number | null = null;
  private lastRenderKey = '';

  bind(callbacks: TouchActionBarCallbacks): void {
    this.callbacks = callbacks;
  }

  showRipple(clientX: number, clientY: number, kind: 'command' | 'build' | 'cancel' = 'command'): void {
    if (!this.rippleEl) return;
    this.rippleEl.style.left = `${Math.round(clientX)}px`;
    this.rippleEl.style.top = `${Math.round(clientY)}px`;
    this.rippleEl.dataset['kind'] = kind;
    this.rippleEl.classList.remove('active');
    // Force reflow so rapid taps replay the animation cleanly
    void this.rippleEl.offsetWidth;
    this.rippleEl.classList.add('active');
    if (this.rippleTimer !== null) window.clearTimeout(this.rippleTimer);
    this.rippleTimer = window.setTimeout(() => {
      this.rippleEl?.classList.remove('active');
      this.rippleTimer = null;
    }, 460);
  }

  render(state: TouchActionBarState): void {
    if (!this.root) return;
    const key = JSON.stringify(state);
    if (key === this.lastRenderKey) return;
    this.lastRenderKey = key;

    if (state.kind === 'hidden') {
      this.root.style.display = 'none';
      this.root.replaceChildren();
      return;
    }

    this.root.style.display = 'flex';
    this.root.replaceChildren();

    const info = document.createElement('div');
    info.className = 'touch-bar-info';

    const actions = document.createElement('div');
    actions.className = 'touch-bar-actions';

    const makeBtn = (
      label: string,
      cls: string,
      onClick: () => void,
      disabled = false,
    ): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `touch-bar-btn ${cls}`;
      b.textContent = label;
      b.disabled = disabled;
      b.onclick = onClick;
      return b;
    };

    if (state.kind === 'build') {
      const titleRow = document.createElement('div');
      titleRow.className = 'touch-bar-title';
      const statusPill = state.hasTarget
        ? state.valid
          ? '✓ Bauplatz frei'
          : '✗ Blockiert'
        : 'Tippe auf Karte';
      const statusCls = state.hasTarget ? (state.valid ? 'ok' : 'bad') : 'neutral';
      const titleEl = document.createElement('strong');
      titleEl.textContent = state.title;
      const badge = document.createElement('span');
      badge.className = `touch-status-pill ${statusCls}`;
      badge.textContent = statusPill;
      titleRow.append(titleEl, badge);

      const sub = document.createElement('div');
      sub.className = 'touch-bar-sub';
      sub.textContent = state.subtitle;
      info.append(titleRow, sub);

      actions.append(
        makeBtn('✓ Bauen', 'primary', () => this.callbacks?.onConfirmBuild(), !state.hasTarget || !state.valid),
        makeBtn('↻ Drehen', 'secondary', () => this.callbacks?.onRotateBuild()),
        makeBtn('✕', 'danger', () => this.callbacks?.onCancelTool()),
      );
    } else if (state.kind === 'road') {
      const titleEl = document.createElement('strong');
      titleEl.textContent = 'Feldweg bauen';
      const sub = document.createElement('div');
      sub.className = 'touch-bar-sub';
      sub.textContent = state.drawMode
        ? '1 Finger: Weglinie ziehen · 2 Finger: Zoomen'
        : '1 Finger: Karte verschieben · Tippe „Zeichnen“ zum Bauen';
      info.append(titleEl, sub);

      actions.append(
        makeBtn(
          state.drawMode ? '✏ Zeichnen (Aktiv)' : '✋ Karte schieben',
          state.drawMode ? 'primary' : 'secondary',
          () => this.callbacks?.onToggleRoadMode(),
        ),
        makeBtn('✕ Fertig', 'danger', () => this.callbacks?.onCancelTool()),
      );
    } else if (state.kind === 'demolish') {
      const titleEl = document.createElement('strong');
      titleEl.textContent = 'Abriss-Werkzeug';
      const sub = document.createElement('div');
      sub.className = 'touch-bar-sub';
      sub.textContent = state.hasTarget
        ? `Ausgewählt: ${state.targetLabel} — tippe „Abreißen“ oder erneut aufs Gebäude`
        : 'Tippe ein eigenes Gebäude oder eine Ruine an';
      info.append(titleEl, sub);

      actions.append(
        makeBtn('🗑 Abreißen', 'danger-solid', () => this.callbacks?.onConfirmDemolish(), !state.hasTarget),
        makeBtn('✕ Fertig', 'secondary', () => this.callbacks?.onCancelTool()),
      );
    } else if (state.kind === 'eyedropper') {
      const titleEl = document.createElement('strong');
      titleEl.textContent = '📋 Pipette (Gebäude kopieren)';
      const sub = document.createElement('div');
      sub.className = 'touch-bar-sub';
      sub.textContent = 'Tippe ein Gebäude auf der Karte an, um es direkt neu zu bauen';
      info.append(titleEl, sub);
      actions.append(makeBtn('✕ Fertig', 'secondary', () => this.callbacks?.onCancelTool()));
    } else if (state.kind === 'pathTest') {
      const titleEl = document.createElement('strong');
      titleEl.textContent = 'A*-Pfadtest';
      const sub = document.createElement('div');
      sub.className = 'touch-bar-sub';
      sub.textContent = state.hasStart ? 'Zielstraße antippen' : 'Startstraße antippen';
      info.append(titleEl, sub);
      actions.append(makeBtn('✕ Fertig', 'secondary', () => this.callbacks?.onCancelTool()));
    } else if (state.kind === 'unit') {
      const icon = state.unitKind === 'ship' ? '⛵' : '⚔';
      const titleEl = document.createElement('strong');
      titleEl.textContent = `${icon} ${state.name}`;
      const sub = document.createElement('div');
      sub.className = 'touch-bar-sub';
      sub.textContent = state.hint;
      info.append(titleEl, sub);

      if (state.unitKind === 'ship') {
        actions.append(makeBtn('⌖', 'secondary', () => this.callbacks?.onFocusSelectedUnit()));
      }
      actions.append(makeBtn('✕ Abwählen', 'secondary', () => this.callbacks?.onDeselectUnit()));
    }

    this.root.append(info, actions);
  }
}
