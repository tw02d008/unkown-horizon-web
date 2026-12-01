import { getGermanDifficultyLabel } from '../shared/deNames';
import type { ScenarioIndexEntry, ScenarioProgressView } from '../shared/types';

export interface ScenarioPanelCallbacks {
  onSelectScenario: (scenarioId: string) => void;
}

export class ScenarioPanel {
  private readonly panelEl = document.getElementById('scenario-panel');
  private readonly selectEl = document.getElementById('scenario-select') as HTMLSelectElement | null;
  private readonly statusEl = document.getElementById('scenario-status');
  private readonly taskEl = document.getElementById('scenario-task');
  private readonly logEl = document.getElementById('scenario-log');
  private readonly toggleBtn = document.getElementById('btn-scenario') as HTMLButtonElement | null;
  private visible = false;
  private lastProgress: ScenarioProgressView | null = null;

  bind(entries: readonly ScenarioIndexEntry[], callbacks: ScenarioPanelCallbacks): void {
    if (this.selectEl) {
      this.selectEl.replaceChildren();
      const free = document.createElement('option');
      free.value = 'freeplay';
      free.textContent = 'Freies Spiel';
      this.selectEl.appendChild(free);

      for (const sc of entries) {
        const opt = document.createElement('option');
        opt.value = sc.id;
        opt.textContent = `${sc.name} (${getGermanDifficultyLabel(sc.difficulty)})`;
        this.selectEl.appendChild(opt);
      }

      this.selectEl.onchange = () => {
        if (this.selectEl) callbacks.onSelectScenario(this.selectEl.value);
      };
    }

    if (this.toggleBtn) {
      this.toggleBtn.onclick = () => this.setVisible(!this.visible);
    }
  }

  setVisible(next: boolean): void {
    this.visible = next;
    if (this.panelEl) this.panelEl.style.display = next ? 'flex' : 'none';
    this.toggleBtn?.classList.toggle('active', next);
    if (next) this.render();
  }

  isVisible(): boolean {
    return this.visible;
  }

  update(progress: ScenarioProgressView): void {
    this.lastProgress = progress;
    if (this.selectEl && this.selectEl.value !== progress.scenarioId) {
      this.selectEl.value = progress.scenarioId;
    }
    if (this.toggleBtn) {
      const badge =
        progress.status === 'won'
          ? ' 🏆'
          : progress.status === 'lost'
            ? ' 💀'
            : progress.status === 'active'
              ? ' •'
              : '';
      this.toggleBtn.textContent = `📜 Szenario${badge}`;
    }
    if (this.visible) this.render();
  }

  private render(): void {
    const p = this.lastProgress;
    if (!p) return;

    if (this.statusEl) {
      const stateBadge =
        p.status === 'won'
          ? '🏆 Szenario gewonnen!'
          : p.status === 'lost'
            ? '💀 Szenario verloren'
            : p.status === 'active'
              ? `Aktiv: ${p.currentHeadline}`
              : 'Freies Spiel';
      this.statusEl.textContent = stateBadge;
      this.statusEl.dataset['status'] = p.status;
    }

    if (this.taskEl) {
      this.taskEl.textContent = p.currentTask;
    }

    if (this.logEl) {
      this.logEl.replaceChildren();
      const recent = p.logEntries.slice(-5).reverse();
      if (recent.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'diplo-meta';
        empty.textContent = 'Wähle oben ein Tutorial- oder Kampagnen-Szenario.';
        this.logEl.appendChild(empty);
      } else {
        for (const item of recent) {
          const row = document.createElement('div');
          row.className = 'diplo-card';
          const h = document.createElement('strong');
          h.textContent = `[T${item.tick}] ${item.headline}`;
          const m = document.createElement('div');
          m.className = 'diplo-meta';
          m.textContent = item.task || item.message;
          row.append(h, m);
          this.logEl.appendChild(row);
        }
      }
    }
  }
}
