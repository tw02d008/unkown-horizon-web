export type HelpTabId = 'start' | 'population' | 'economy' | 'disasters' | 'controls';

/**
 * Interactive in-game Online Help / Manual modal explaining all Unknown Horizons Web mechanics:
 * getting started, happiness & tiers, radii & production chains, disasters & shipping, and controls.
 */
export class HelpOverlay {
  private readonly root = document.getElementById('help-overlay');
  private readonly tabsEl = document.getElementById('help-tabs');
  private readonly closeBtn = document.getElementById('btn-help-close');
  private readonly hudBtn = document.getElementById('btn-help');
  private readonly menuBtn = document.getElementById('btn-menu-help');
  private visible = false;
  private activeTab: HelpTabId = 'start';

  bind(): void {
    if (this.closeBtn) {
      this.closeBtn.onclick = () => this.hide();
    }
    if (this.hudBtn) {
      this.hudBtn.onclick = () => this.toggle();
    }
    if (this.menuBtn) {
      this.menuBtn.onclick = () => this.show();
    }
    if (this.root) {
      this.root.onclick = (e) => {
        if (e.target === this.root) this.hide();
      };
    }
    if (this.tabsEl) {
      const buttons = this.tabsEl.querySelectorAll<HTMLButtonElement>('button[data-help-tab]');
      for (const btn of buttons) {
        btn.onclick = () => {
          const next = btn.dataset['helpTab'];
          if (
            next === 'start' ||
            next === 'population' ||
            next === 'economy' ||
            next === 'disasters' ||
            next === 'controls'
          ) {
            this.activeTab = next;
            this.syncTabs();
          }
        };
      }
      this.syncTabs();
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  show(tab?: HelpTabId): void {
    if (tab) this.activeTab = tab;
    this.visible = true;
    if (this.root) this.root.style.display = 'flex';
    this.hudBtn?.classList.add('active');
    this.syncTabs();
  }

  hide(): void {
    this.visible = false;
    if (this.root) this.root.style.display = 'none';
    this.hudBtn?.classList.remove('active');
  }

  toggle(): void {
    if (this.visible) this.hide();
    else this.show();
  }

  private syncTabs(): void {
    if (this.tabsEl) {
      const buttons = this.tabsEl.querySelectorAll<HTMLButtonElement>('button[data-help-tab]');
      for (const btn of buttons) {
        btn.classList.toggle('active', btn.dataset['helpTab'] === this.activeTab);
      }
    }
    const panes = document.querySelectorAll<HTMLElement>('[data-help-pane]');
    for (const pane of panes) {
      pane.style.display = pane.dataset['helpPane'] === this.activeTab ? 'flex' : 'none';
    }
  }
}
