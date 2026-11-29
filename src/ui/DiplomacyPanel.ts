import type { DiplomacyEntry, DiplomaticEvent, DiplomaticStance } from '../shared/types';

export interface DiplomacyPanelCallbacks {
  onAction: (factionId: number, action: 'war' | 'neutral' | 'trade' | 'alliance' | 'tribute') => void;
}

const STANCE_LABELS: Record<DiplomaticStance, string> = {
  war: 'Krieg',
  neutral: 'Neutralität',
  trade: 'Handelsvertrag',
  alliance: 'Allianz',
};

export class DiplomacyPanel {
  private readonly panelEl = document.getElementById('diplomacy-panel');
  private readonly listEl = document.getElementById('diplomacy-list');
  private readonly eventsEl = document.getElementById('diplomacy-events');
  private readonly toggleBtn = document.getElementById('btn-diplomacy') as HTMLButtonElement | null;
  private visible = false;
  private callbacks: DiplomacyPanelCallbacks | null = null;
  private lastEntries: DiplomacyEntry[] = [];
  private lastEvents: DiplomaticEvent[] = [];

  bind(callbacks: DiplomacyPanelCallbacks): void {
    this.callbacks = callbacks;
    if (this.toggleBtn) {
      this.toggleBtn.onclick = () => {
        this.setVisible(!this.visible);
      };
    }
  }

  setVisible(next: boolean): void {
    this.visible = next;
    if (this.panelEl) {
      this.panelEl.style.display = next ? 'flex' : 'none';
    }
    this.toggleBtn?.classList.toggle('active', next);
    if (next) this.render();
  }

  isVisible(): boolean {
    return this.visible;
  }

  update(entries: readonly DiplomacyEntry[], events: readonly DiplomaticEvent[]): void {
    this.lastEntries = [...entries];
    this.lastEvents = [...events];
    if (this.visible) {
      this.render();
    }
  }

  private render(): void {
    if (this.listEl) {
      this.listEl.replaceChildren();
      for (const f of this.lastEntries) {
        const card = document.createElement('div');
        card.className = 'diplo-card';

        const header = document.createElement('div');
        header.className = 'ship-row';

        const name = document.createElement('strong');
        name.textContent = f.name;

        const badge = document.createElement('span');
        badge.className = `diplo-badge diplo-${f.stanceWithPlayer}`;
        badge.textContent = STANCE_LABELS[f.stanceWithPlayer];

        header.append(name, badge);

        const stats = document.createElement('div');
        stats.className = 'diplo-meta';
        if (f.kind === 'ai') {
          stats.textContent = `Ruf: ${f.reputation} · Inseln: ${f.islands} · Einw: ${f.inhabitants} · Gold: ${f.gold}`;
        } else {
          stats.textContent = `Ruf: ${f.reputation}`;
        }

        const actions = document.createElement('div');
        actions.className = 'diplo-actions';

        const addActionBtn = (
          label: string,
          action: 'war' | 'neutral' | 'trade' | 'alliance' | 'tribute',
          disabled = false,
        ): void => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = label;
          btn.disabled = disabled;
          btn.id = `diplo-btn-${f.factionId}-${action}`;
          btn.onclick = () => this.callbacks?.onAction(f.factionId, action);
          actions.appendChild(btn);
        };

        addActionBtn('Tribut (250G)', 'tribute', false);
        addActionBtn('Frieden', 'neutral', f.stanceWithPlayer === 'neutral');
        if (f.kind !== 'pirate') {
          addActionBtn('Handel', 'trade', f.stanceWithPlayer === 'trade');
          addActionBtn('Allianz', 'alliance', f.stanceWithPlayer === 'alliance' || f.stanceWithPlayer === 'war');
        }
        addActionBtn('Krieg', 'war', f.stanceWithPlayer === 'war');

        card.append(header, stats, actions);
        this.listEl.appendChild(card);
      }
    }

    if (this.eventsEl) {
      this.eventsEl.replaceChildren();
      const recent = this.lastEvents.slice(-5).reverse();
      if (recent.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'diplo-meta';
        empty.textContent = 'Keine aktuellen Ereignisse.';
        this.eventsEl.appendChild(empty);
      } else {
        for (const ev of recent) {
          const line = document.createElement('div');
          line.className = 'diplo-meta';
          line.textContent = `[T${ev.tick}] ${ev.text}`;
          this.eventsEl.appendChild(line);
        }
      }
    }
  }
}
