/**
 * Prevents live 16–48 Hz simulation tick updates from tearing down and recreating
 * interactive DOM controls (`<button>`, `<select>`) between `pointerdown` and `click`.
 *
 * When a user presses down inside a guarded container, DOM rebuilds are deferred until
 * after the pointer is released and the browser's `click` event has fired.
 */
export class PanelRenderGuard {
  private pointerDown = false;
  private pendingFn: (() => void) | null = null;
  private releaseTimer: ReturnType<typeof setTimeout> | null = null;
  private safetyTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly root: HTMLElement | null;

  constructor(root: HTMLElement | null) {
    this.root = root;
    if (!root || typeof window === 'undefined') return;

    const markDown = (): void => {
      this.pointerDown = true;
      if (this.releaseTimer !== null) {
        clearTimeout(this.releaseTimer);
        this.releaseTimer = null;
      }
      if (this.safetyTimer !== null) {
        clearTimeout(this.safetyTimer);
      }
      // Safety fallback in case pointerup fires outside the browser window and gets missed.
      this.safetyTimer = setTimeout(() => {
        this.safetyTimer = null;
        this.finishInteraction();
      }, 1500);
    };

    const scheduleRelease = (): void => {
      if (!this.pointerDown) return;
      if (this.safetyTimer !== null) {
        clearTimeout(this.safetyTimer);
        this.safetyTimer = null;
      }
      if (this.releaseTimer !== null) {
        clearTimeout(this.releaseTimer);
      }
      // Defer past the synchronous `pointerup -> mouseup -> click` dispatch turn.
      this.releaseTimer = setTimeout(() => {
        this.releaseTimer = null;
        this.finishInteraction();
      }, 0);
    };

    root.addEventListener('pointerdown', markDown, true);
    root.addEventListener('mousedown', markDown, true);
    window.addEventListener('pointerup', scheduleRelease, true);
    window.addEventListener('pointercancel', scheduleRelease, true);
    window.addEventListener('mouseup', scheduleRelease, true);
    window.addEventListener('blur', scheduleRelease);
  }

  /** Returns true while a pointer press is active inside this container. */
  isInteracting(): boolean {
    return this.pointerDown;
  }

  /** Returns true if a `<select>` or `<input>` inside this container currently holds focus. */
  hasFocusedInput(): boolean {
    if (!this.root || typeof document === 'undefined') return false;
    const active = document.activeElement;
    if (!active || !this.root.contains(active)) return false;
    const tag = active.tagName;
    return tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA';
  }

  /**
   * Executes `fn` immediately when idle, or defers the latest `fn` until the active
   * pointer click completes so buttons are never detached mid-click.
   */
  runOrDefer(fn: () => void): void {
    if (this.pointerDown) {
      this.pendingFn = fn;
      return;
    }
    this.pendingFn = null;
    fn();
  }

  /** Clears any queued render (e.g., when a panel is hidden). */
  clearPending(): void {
    this.pendingFn = null;
  }

  private finishInteraction(): void {
    this.pointerDown = false;
    const fn = this.pendingFn;
    this.pendingFn = null;
    if (fn) fn();
  }
}
