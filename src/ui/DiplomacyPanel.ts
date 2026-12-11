import type {
  DiplomacyEntry,
  DiplomaticEvent,
  DiplomaticProposal,
  DiplomaticStance,
} from '../shared/types';

import { PanelRenderGuard } from './domStability';

export interface DiplomacyPanelCallbacks {
  onAction: (factionId: number, action: 'war' | 'neutral' | 'trade' | 'alliance' | 'tribute') => void;
  onRespondProposal?: (proposalId: number, accept: boolean) => void;
}

const STANCE_LABELS: Record<DiplomaticStance, string> = {
  war: 'Krieg',
  neutral: 'Neutralität',
  trade: 'Handelsvertrag',
  alliance: 'Allianz',
};

const PROPOSAL_TITLES: Record<DiplomaticProposal['kind'], string> = {
  trade: '🤝 Handelsvertrag-Angebot',
  alliance: '🛡️ Bündnis-Angebot',
  peace: '🕊️ Friedensangebot',
  tribute_demand: '⚠️ Tributforderung',
};

export class DiplomacyPanel {
  private readonly panelEl = document.getElementById('diplomacy-panel');
  private readonly proposalsEl = document.getElementById('diplomacy-proposals');
  private readonly listEl = document.getElementById('diplomacy-list');
  private readonly eventsEl = document.getElementById('diplomacy-events');
  private readonly toggleBtn = document.getElementById('btn-diplomacy') as HTMLButtonElement | null;
  private readonly renderGuard = new PanelRenderGuard(this.panelEl);
  private visible = false;
  private callbacks: DiplomacyPanelCallbacks | null = null;
  private lastEntries: DiplomacyEntry[] = [];
  private lastEvents: DiplomaticEvent[] = [];
  private lastProposals: DiplomaticProposal[] = [];
  private lastProposalsSig = '';
  private lastListSig = '';
  private lastEventsSig = '';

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
    if (next) {
      this.render();
    } else {
      this.renderGuard.clearPending();
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  update(
    entries: readonly DiplomacyEntry[],
    events: readonly DiplomaticEvent[],
    proposals: readonly DiplomaticProposal[] = [],
  ): void {
    this.lastEntries = [...entries];
    this.lastEvents = [...events];
    this.lastProposals = [...proposals];
    if (this.toggleBtn) {
      const nextLabel =
        proposals.length > 0 ? `⚖ Diplomatie (${proposals.length})` : '⚖ Diplomatie';
      if (this.toggleBtn.textContent !== nextLabel) {
        this.toggleBtn.textContent = nextLabel;
      }
      this.toggleBtn.classList.toggle('has-alert', proposals.length > 0);
    }
    if (this.visible) {
      this.renderGuard.runOrDefer(() => {
        if (this.visible) this.render();
      });
    }
  }

  private render(): void {
    if (this.proposalsEl) {
      const propSig = this.lastProposals
        .map((p) => `${p.id}:${p.kind}:${p.fromFactionId}:${p.goldAmount}:${p.message}`)
        .join('|');
      if (propSig !== this.lastProposalsSig || this.proposalsEl.childElementCount === 0 && this.lastProposals.length > 0) {
        this.lastProposalsSig = propSig;
        this.proposalsEl.replaceChildren();
        if (this.lastProposals.length > 0) {
          this.proposalsEl.style.display = 'flex';
          for (const p of this.lastProposals) {
            const card = document.createElement('div');
            card.className = `diplo-proposal-card ${p.kind === 'tribute_demand' ? 'is-demand' : ''}`;

            const hdr = document.createElement('div');
            hdr.className = 'ship-row';
            const title = document.createElement('strong');
            title.textContent = `${PROPOSAL_TITLES[p.kind]} · ${p.fromFactionName}`;
            hdr.appendChild(title);

            const msg = document.createElement('div');
            msg.className = 'diplo-meta';
            msg.textContent = p.message;

            const row = document.createElement('div');
            row.className = 'diplo-actions';

            const acceptBtn = document.createElement('button');
            acceptBtn.type = 'button';
            acceptBtn.className = 'diplo-accept-btn';
            acceptBtn.textContent = p.goldAmount > 0 ? `✓ Annehmen (-${p.goldAmount} G)` : '✓ Annehmen';
            acceptBtn.onclick = () => this.callbacks?.onRespondProposal?.(p.id, true);

            const rejectBtn = document.createElement('button');
            rejectBtn.type = 'button';
            rejectBtn.className = 'diplo-reject-btn';
            rejectBtn.textContent = '✕ Ablehnen';
            rejectBtn.onclick = () => this.callbacks?.onRespondProposal?.(p.id, false);

            row.append(acceptBtn, rejectBtn);
            card.append(hdr, msg, row);
            this.proposalsEl.appendChild(card);
          }
        } else {
          this.proposalsEl.style.display = 'none';
        }
      }
    }

    if (this.listEl) {
      const listSig = this.lastEntries
        .map(
          (f) =>
            `${f.factionId}:${f.name}:${f.kind}:${f.personality ?? ''}:${f.stanceWithPlayer}:${f.reputation}:${f.islands}:${f.inhabitants}:${f.gold}`,
        )
        .join('|');
      if (listSig !== this.lastListSig || (this.listEl.childElementCount === 0 && this.lastEntries.length > 0)) {
        this.lastListSig = listSig;
        this.listEl.replaceChildren();
        for (const f of this.lastEntries) {
          const card = document.createElement('div');
          card.className = 'diplo-card';

          const header = document.createElement('div');
          header.className = 'ship-row';

          const name = document.createElement('strong');
          const persTag =
            f.personality === 'martial'
              ? ' ⚔'
              : f.personality === 'mercantile'
                ? ' ⚖'
                : '';
          name.textContent = `${f.name}${persTag}`;

          const badge = document.createElement('span');
          badge.className = `diplo-badge diplo-${f.stanceWithPlayer}`;
          badge.textContent = STANCE_LABELS[f.stanceWithPlayer];

          header.append(name, badge);

          const stats = document.createElement('div');
          stats.className = 'diplo-meta';
          if (f.kind === 'ai') {
            const persLabel = f.personality === 'martial' ? 'Expansiv' : 'Händler';
            stats.textContent = `${persLabel} · Ruf: ${f.reputation} · Inseln: ${f.islands} · Einw: ${f.inhabitants} · Gold: ${f.gold}`;
          } else if (f.kind === 'human') {
            stats.textContent = `👤 Mitspieler · Inseln: ${f.islands} · Einw: ${f.inhabitants}`;
          } else if (f.kind === 'pirate') {
            const fortText = f.islands > 0 ? ` · 🏴‍☠️ Korsaren-Festung aktiv` : ' · Keine Festung';
            stats.textContent = `Ruf: ${f.reputation}${fortText}`;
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

          if (f.kind === 'pirate') {
            addActionBtn('🪙 Schutzgeld (350G)', 'neutral', f.stanceWithPlayer === 'neutral');
            addActionBtn('⚔ Kaperkrieg', 'war', f.stanceWithPlayer === 'war');
          } else {
            addActionBtn('Geschenk (250G)', 'tribute', false);
            addActionBtn('Frieden', 'neutral', f.stanceWithPlayer === 'neutral');
            addActionBtn('Handel', 'trade', f.stanceWithPlayer === 'trade');
            addActionBtn('Allianz', 'alliance', f.stanceWithPlayer === 'alliance' || f.stanceWithPlayer === 'war');
            addActionBtn('Krieg', 'war', f.stanceWithPlayer === 'war');
          }

          card.append(header, stats, actions);
          this.listEl.appendChild(card);
        }
      }
    }

    if (this.eventsEl) {
      const recent = this.lastEvents.slice(-5).reverse();
      const eventsSig = recent.map((ev) => `${ev.tick}:${ev.text}`).join('|');
      if (eventsSig !== this.lastEventsSig || this.eventsEl.childElementCount === 0) {
        this.lastEventsSig = eventsSig;
        this.eventsEl.replaceChildren();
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
}
