import type { DifficultyLevel, MapIndexEntry, ScenarioIndexEntry } from '../shared/types';

export interface StartOverlayCallbacks {
  onStartOrResume: (mapId: string, scenarioId: string, difficulty: DifficultyLevel) => void;
  onLoadSaved: () => void;
}

function parseDifficulty(raw: string | null | undefined): DifficultyLevel {
  if (raw === 'relaxed' || raw === 'normal' || raw === 'hard') return raw;
  return 'normal';
}

/**
 * Clean start & pause modal overlay allowing scenario/map/difficulty selection,
 * quick resume, IndexedDB savegame continuation, and control reference.
 */
export class StartOverlay {
  private readonly root = document.getElementById('start-overlay');
  private readonly mapSel = document.getElementById('start-map-select') as HTMLSelectElement | null;
  private readonly scenSel = document.getElementById('start-scenario-select') as HTMLSelectElement | null;
  private readonly diffSel = document.getElementById('start-difficulty-select') as HTMLSelectElement | null;
  private readonly startBtn = document.getElementById('btn-start-play') as HTMLButtonElement | null;
  private readonly loadBtn = document.getElementById('btn-start-load') as HTMLButtonElement | null;
  private readonly closeBtn = document.getElementById('btn-menu-close') as HTMLButtonElement | null;
  private readonly openMenuBtn = document.getElementById('btn-main-menu') as HTMLButtonElement | null;
  private visible = true;
  private hasPlayed = false;

  bind(
    maps: readonly MapIndexEntry[],
    scenarios: readonly ScenarioIndexEntry[],
    defaultMapId: string,
    hasQuickSave: boolean,
    callbacks: StartOverlayCallbacks,
  ): void {
    if (this.mapSel) {
      this.mapSel.replaceChildren();
      for (const m of maps) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = `${m.name} (${m.islandCount} Inseln · ${m.width}×${m.height})`;
        if (m.id === defaultMapId) opt.selected = true;
        this.mapSel.appendChild(opt);
      }
    }

    if (this.scenSel) {
      this.scenSel.replaceChildren();
      const free = document.createElement('option');
      free.value = 'freeplay';
      free.textContent = 'Freies Spiel (Endlos-Modus)';
      this.scenSel.appendChild(free);

      for (const sc of scenarios) {
        const opt = document.createElement('option');
        opt.value = sc.id;
        opt.textContent = `${sc.name} (${sc.difficulty})`;
        this.scenSel.appendChild(opt);
      }
    }

    if (this.loadBtn) {
      this.loadBtn.style.display = hasQuickSave ? 'inline-block' : 'none';
      this.loadBtn.onclick = () => {
        this.hide();
        callbacks.onLoadSaved();
      };
    }

    if (this.startBtn) {
      this.startBtn.onclick = () => {
        const chosenMap = this.mapSel?.value ?? defaultMapId;
        const chosenScen = this.scenSel?.value ?? 'freeplay';
        const chosenDiff = parseDifficulty(this.diffSel?.value);
        this.hide();
        callbacks.onStartOrResume(chosenMap, chosenScen, chosenDiff);
      };
    }

    if (this.closeBtn) {
      this.closeBtn.onclick = () => this.hide();
    }

    if (this.root) {
      this.root.onclick = (e) => {
        if (this.hasPlayed && e.target === this.root) {
          this.hide();
        }
      };
    }

    if (this.openMenuBtn) {
      this.openMenuBtn.onclick = () => {
        if (this.visible) this.hide();
        else this.show();
      };
    }
  }

  setHasQuickSave(hasSave: boolean): void {
    if (this.loadBtn) this.loadBtn.style.display = hasSave ? 'inline-block' : 'none';
  }

  syncSelections(mapId: string, scenarioId: string, difficulty?: DifficultyLevel): void {
    if (this.mapSel) this.mapSel.value = mapId;
    if (this.scenSel) this.scenSel.value = scenarioId;
    if (this.diffSel && difficulty) this.diffSel.value = difficulty;
  }

  isVisible(): boolean {
    return this.visible;
  }

  show(): void {
    this.visible = true;
    if (this.root) this.root.style.display = 'flex';
    if (this.openMenuBtn) this.openMenuBtn.classList.add('active');
    if (this.closeBtn) this.closeBtn.style.display = this.hasPlayed ? 'inline-block' : 'none';
    if (this.startBtn) {
      this.startBtn.textContent = this.hasPlayed ? '▶ Anwenden / Fortsetzen' : '▶ Spiel starten';
    }
  }

  hide(): void {
    this.visible = false;
    this.hasPlayed = true;
    if (this.root) this.root.style.display = 'none';
    if (this.openMenuBtn) this.openMenuBtn.classList.remove('active');
  }
}
