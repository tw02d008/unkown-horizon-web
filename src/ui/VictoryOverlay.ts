import { getTierNameDe } from '../shared/progression';
import type { VictoryInfo } from '../shared/types';

export interface VictoryOverlayCallbacks {
  onContinueEndless: () => void;
  onNewGame: () => void;
}

function formatDurationDe(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) return `${hrs} Std. ${mins} Min.`;
  if (mins > 0) return `${mins} Min. ${rem} Sek.`;
  return `${rem} Sek.`;
}

function iconForVictoryKind(info: VictoryInfo): string {
  if (!info.isVictory) return '💀';
  switch (info.kind) {
    case 'metropolis':
      return '👑';
    case 'domination':
      return '⚔';
    case 'trade_empire':
      return '💰';
    default:
      return '🏆';
  }
}

/**
 * Full-screen celebratory Victory / Defeat modal with match KPI summary,
 * Endless-mode continuation, and New-Game shortcut.
 */
export class VictoryOverlay {
  private readonly overlayEl = document.getElementById('victory-overlay');
  private readonly iconEl = document.getElementById('victory-icon');
  private readonly titleEl = document.getElementById('victory-title');
  private readonly subEl = document.getElementById('victory-subtitle');
  private readonly statsEl = document.getElementById('victory-stats');
  private readonly continueBtn = document.getElementById('btn-victory-continue') as HTMLButtonElement | null;
  private readonly newGameBtn = document.getElementById('btn-victory-newgame') as HTMLButtonElement | null;
  private visible = false;

  bind(callbacks: VictoryOverlayCallbacks): void {
    if (this.continueBtn) {
      this.continueBtn.onclick = () => {
        this.hide();
        callbacks.onContinueEndless();
      };
    }
    if (this.newGameBtn) {
      this.newGameBtn.onclick = () => {
        this.hide();
        callbacks.onNewGame();
      };
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  show(info: VictoryInfo): void {
    if (!this.overlayEl) return;
    this.visible = true;
    this.overlayEl.dataset['outcome'] = info.isVictory ? 'win' : 'loss';
    this.overlayEl.style.display = 'flex';

    if (this.iconEl) this.iconEl.textContent = iconForVictoryKind(info);
    if (this.titleEl) this.titleEl.textContent = info.title;
    if (this.subEl) this.subEl.textContent = info.subtitle;

    if (this.continueBtn) {
      this.continueBtn.textContent = info.isVictory ? '▶ Endlos weiterspielen' : '▶ Karte weiter ansehen';
    }

    if (this.statsEl) {
      this.statsEl.replaceChildren();
      const s = info.stats;
      const items: Array<{ label: string; value: string; sub: string }> = [
        { label: 'Spielzeit', value: formatDurationDe(s.elapsedSeconds), sub: `Tick ${info.achievedTick}` },
        {
          label: 'Bevölkerung',
          value: `${s.inhabitants} Einw.`,
          sub: `Höchste Stufe: ${getTierNameDe(s.highestTier)}`,
        },
        {
          label: 'Reich',
          value: `${s.islandsOwned} Insel${s.islandsOwned === 1 ? '' : 'n'}`,
          sub: `${s.buildingsCount} eigene Gebäude`,
        },
        {
          label: 'Schatzkammer',
          value: `${s.gold.toLocaleString('de-DE')} Gold`,
          sub: `${s.questsCompleted} Aufträge erfüllt`,
        },
        {
          label: 'See & Eroberung',
          value: `${s.piratesSunk} Piraten`,
          sub: `${s.islandsConquered} Insel${s.islandsConquered === 1 ? '' : 'n'} erobert`,
        },
        {
          label: 'Ausgang',
          value: info.isVictory ? 'Triumph' : 'Niederlage',
          sub:
            info.kind === 'metropolis'
              ? 'Metropolen-Sieg'
              : info.kind === 'domination'
                ? 'Vorherrschaft'
                : info.kind === 'trade_empire'
                  ? 'Handelsimperium'
                  : info.kind === 'scenario_win'
                    ? 'Szenario abgeschlossen'
                    : 'Partie beendet',
        },
      ];

      for (const item of items) {
        const card = document.createElement('div');
        card.className = 'victory-kpi';
        const lbl = document.createElement('span');
        lbl.className = 'victory-kpi-label';
        lbl.textContent = item.label;
        const val = document.createElement('strong');
        val.className = 'victory-kpi-val';
        val.textContent = item.value;
        const sub = document.createElement('span');
        sub.className = 'victory-kpi-sub';
        sub.textContent = item.sub;
        card.append(lbl, val, sub);
        this.statsEl.appendChild(card);
      }
    }
  }

  hide(): void {
    this.visible = false;
    if (this.overlayEl) this.overlayEl.style.display = 'none';
  }
}
