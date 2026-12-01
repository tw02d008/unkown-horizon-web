import { getGermanDifficultyLabel, getGermanMapName } from '../shared/deNames';
import type {
  DifficultyLevel,
  MapIndexEntry,
  MatchSettings,
  RandomMapSize,
  ScenarioIndexEntry,
  StartResourcesPreset,
} from '../shared/types';
import type { SaveSlotMeta } from './SaveStorage';

export const RANDOM_MAP_ID = '__random__';

export interface StartOverlayCallbacks {
  onStartOrResume: (
    mapId: string,
    scenarioId: string,
    difficulty: DifficultyLevel,
    matchSettings: MatchSettings,
  ) => void;
  onLoadSaved: (slotId?: string) => void;
  onSaveNamed?: (name: string) => void;
  onDeleteSave?: (slotId: string) => void;
  onExportSaveSlot?: (slotId: string) => void;
  onOpenMenu?: () => void;
}

function parseDifficulty(raw: string | null | undefined): DifficultyLevel {
  if (raw === 'relaxed' || raw === 'normal' || raw === 'hard') return raw;
  return 'normal';
}

function parseMapSize(raw: string | null | undefined): RandomMapSize {
  if (raw === 'small' || raw === 'medium' || raw === 'large') return raw;
  return 'medium';
}

function parseStartResources(raw: string | null | undefined): StartResourcesPreset {
  if (raw === 'scarce' || raw === 'standard' || raw === 'abundant') return raw;
  return 'standard';
}

function formatSavedTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Clean start & pause modal overlay allowing scenario/map/random-map/match-settings selection,
 * multi-slot savegame management, quick resume, and control reference.
 */
export class StartOverlay {
  private readonly root = document.getElementById('start-overlay');
  private readonly mapSel = document.getElementById('start-map-select') as HTMLSelectElement | null;
  private readonly randomBox = document.getElementById('start-random-box');
  private readonly randomSeedInput = document.getElementById('start-random-seed') as HTMLInputElement | null;
  private readonly randomDiceBtn = document.getElementById('btn-random-seed-roll') as HTMLButtonElement | null;
  private readonly randomSizeSel = document.getElementById('start-random-size') as HTMLSelectElement | null;
  private readonly scenSel = document.getElementById('start-scenario-select') as HTMLSelectElement | null;
  private readonly diffSel = document.getElementById('start-difficulty-select') as HTMLSelectElement | null;
  private readonly matchOptsBox = document.getElementById('start-match-options');
  private readonly aiCountSel = document.getElementById('start-ai-count') as HTMLSelectElement | null;
  private readonly piratesChk = document.getElementById('start-pirates-chk') as HTMLInputElement | null;
  private readonly disastersChk = document.getElementById('start-disasters-chk') as HTMLInputElement | null;
  private readonly startResSel = document.getElementById('start-resources-select') as HTMLSelectElement | null;
  private readonly startBtn = document.getElementById('btn-start-play') as HTMLButtonElement | null;
  private readonly loadBtn = document.getElementById('btn-start-load') as HTMLButtonElement | null;
  private readonly closeBtn = document.getElementById('btn-menu-close') as HTMLButtonElement | null;
  private readonly openMenuBtn = document.getElementById('btn-main-menu') as HTMLButtonElement | null;
  private readonly savesBox = document.getElementById('start-saves-box');
  private readonly saveNameInput = document.getElementById('save-slot-name') as HTMLInputElement | null;
  private readonly saveNamedBtn = document.getElementById('btn-save-named') as HTMLButtonElement | null;
  private readonly saveSlotsList = document.getElementById('save-slots-list');

  private visible = true;
  private hasPlayed = false;
  private callbacks: StartOverlayCallbacks | null = null;

  bind(
    maps: readonly MapIndexEntry[],
    scenarios: readonly ScenarioIndexEntry[],
    defaultMapId: string,
    hasQuickSave: boolean,
    callbacks: StartOverlayCallbacks,
  ): void {
    this.callbacks = callbacks;

    if (this.mapSel) {
      this.mapSel.replaceChildren();
      const randOpt = document.createElement('option');
      randOpt.value = RANDOM_MAP_ID;
      randOpt.textContent = '🎲 Zufallskarte (Archipel-Generator)';
      this.mapSel.appendChild(randOpt);

      for (const m of maps) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = `${getGermanMapName(m.id, m.name)} (${m.islandCount} Inseln · ${m.width}×${m.height})`;
        if (m.id === defaultMapId) opt.selected = true;
        this.mapSel.appendChild(opt);
      }
      this.mapSel.onchange = () => this.syncConditionalFields();
    }

    if (this.randomDiceBtn && this.randomSeedInput) {
      this.randomDiceBtn.onclick = () => {
        if (!this.randomSeedInput) return;
        this.randomSeedInput.value = String(Math.floor(1000 + Math.random() * 98999));
      };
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
        opt.textContent = `${sc.name} (${getGermanDifficultyLabel(sc.difficulty)})`;
        this.scenSel.appendChild(opt);
      }
      this.scenSel.onchange = () => this.syncConditionalFields();
    }

    if (this.loadBtn) {
      this.loadBtn.style.display = hasQuickSave ? 'inline-block' : 'none';
      this.loadBtn.onclick = () => {
        this.hide();
        callbacks.onLoadSaved();
      };
    }

    if (this.saveNamedBtn) {
      this.saveNamedBtn.onclick = () => {
        const name = this.saveNameInput?.value ?? '';
        callbacks.onSaveNamed?.(name);
        if (this.saveNameInput) this.saveNameInput.value = '';
      };
    }

    if (this.startBtn) {
      this.startBtn.onclick = () => {
        const chosenMap = this.mapSel?.value ?? defaultMapId;
        const chosenScen = this.scenSel?.value ?? 'freeplay';
        const chosenDiff = parseDifficulty(this.diffSel?.value);
        const matchSettings = this.readMatchSettings(chosenMap);
        this.hide();
        callbacks.onStartOrResume(chosenMap, chosenScen, chosenDiff, matchSettings);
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

    this.syncConditionalFields();
  }

  private readMatchSettings(chosenMap: string): MatchSettings {
    const rawAi = Number.parseInt(this.aiCountSel?.value ?? '1', 10);
    const aiCount: 0 | 1 | 2 = rawAi === 0 ? 0 : rawAi >= 2 ? 2 : 1;
    const enablePirates = this.piratesChk ? this.piratesChk.checked : true;
    const enableDisasters = this.disastersChk ? this.disastersChk.checked : true;
    const startResources = parseStartResources(this.startResSel?.value);

    if (chosenMap === RANDOM_MAP_ID) {
      const seedVal = Number.parseInt(this.randomSeedInput?.value ?? '4242', 10);
      const seed = Number.isFinite(seedVal) && seedVal > 0 ? seedVal : 4242;
      const size = parseMapSize(this.randomSizeSel?.value);
      return {
        aiCount,
        enablePirates,
        enableDisasters,
        startResources,
        randomMapConfig: { seed, size },
      };
    }
    return { aiCount, enablePirates, enableDisasters, startResources };
  }

  private syncConditionalFields(): void {
    const isRandom = this.mapSel?.value === RANDOM_MAP_ID;
    if (this.randomBox) {
      this.randomBox.style.display = isRandom ? 'grid' : 'none';
    }
    const isFreeplay = (this.scenSel?.value ?? 'freeplay') === 'freeplay';
    if (this.matchOptsBox) {
      this.matchOptsBox.style.display = isFreeplay ? 'grid' : 'none';
    }
  }

  setHasQuickSave(hasSave: boolean): void {
    if (this.loadBtn) this.loadBtn.style.display = hasSave ? 'inline-block' : 'none';
  }

  renderSaveSlots(slots: readonly SaveSlotMeta[]): void {
    this.setHasQuickSave(slots.length > 0);
    if (this.savesBox) {
      this.savesBox.style.display = this.hasPlayed || slots.length > 0 ? 'flex' : 'none';
    }
    if (this.saveNameInput && this.saveNamedBtn) {
      this.saveNameInput.disabled = !this.hasPlayed;
      this.saveNamedBtn.disabled = !this.hasPlayed;
    }
    if (!this.saveSlotsList) return;
    this.saveSlotsList.replaceChildren();

    if (slots.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'diplo-meta';
      empty.textContent = 'Noch keine Spielstände gespeichert. Auto-Save speichert alle 3 Minuten.';
      this.saveSlotsList.appendChild(empty);
      return;
    }

    for (const slot of slots) {
      const row = document.createElement('div');
      row.className = 'save-slot-row';

      const info = document.createElement('div');
      info.className = 'save-slot-info';

      const title = document.createElement('strong');
      title.textContent = slot.isAutoSave ? `🔄 ${slot.name}` : `💾 ${slot.name}`;

      const meta = document.createElement('span');
      meta.className = 'diplo-meta';
      const timeStr = formatSavedTime(slot.savedAtIso);
      meta.textContent = `${slot.mapName} · 👥 ${slot.inhabitants} · 🪙 ${slot.gold}${timeStr ? ` · ${timeStr}` : ''}`;

      info.append(title, meta);

      const btns = document.createElement('div');
      btns.className = 'save-slot-actions';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.textContent = 'Laden';
      loadBtn.onclick = () => {
        this.hide();
        this.callbacks?.onLoadSaved(slot.slotId);
      };

      const expBtn = document.createElement('button');
      expBtn.type = 'button';
      expBtn.textContent = '⬇';
      expBtn.title = 'Als JSON-Datei exportieren';
      expBtn.onclick = () => this.callbacks?.onExportSaveSlot?.(slot.slotId);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.textContent = '🗑';
      delBtn.title = 'Spielstand löschen';
      delBtn.onclick = () => this.callbacks?.onDeleteSave?.(slot.slotId);

      btns.append(loadBtn, expBtn, delBtn);
      row.append(info, btns);
      this.saveSlotsList.appendChild(row);
    }
  }

  syncSelections(
    mapId: string,
    scenarioId: string,
    difficulty?: DifficultyLevel,
    matchSettings?: MatchSettings,
  ): void {
    if (this.mapSel) {
      this.mapSel.value = mapId.startsWith('random-') ? RANDOM_MAP_ID : mapId;
    }
    if (this.scenSel) this.scenSel.value = scenarioId;
    if (this.diffSel && difficulty) this.diffSel.value = difficulty;
    if (matchSettings) {
      if (this.aiCountSel) this.aiCountSel.value = String(matchSettings.aiCount);
      if (this.piratesChk) this.piratesChk.checked = matchSettings.enablePirates;
      if (this.disastersChk) this.disastersChk.checked = matchSettings.enableDisasters;
      if (this.startResSel) this.startResSel.value = matchSettings.startResources;
      if (matchSettings.randomMapConfig) {
        if (this.randomSeedInput) this.randomSeedInput.value = String(matchSettings.randomMapConfig.seed);
        if (this.randomSizeSel) this.randomSizeSel.value = matchSettings.randomMapConfig.size;
      }
    }
    this.syncConditionalFields();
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
      this.startBtn.textContent = this.hasPlayed ? '▶ Neue Partie / Anwenden' : '▶ Spiel starten';
    }
    if (this.savesBox) {
      this.savesBox.style.display = 'flex';
    }
    if (this.saveNameInput && this.saveNamedBtn) {
      this.saveNameInput.disabled = !this.hasPlayed;
      this.saveNamedBtn.disabled = !this.hasPlayed;
    }
    this.callbacks?.onOpenMenu?.();
  }

  hide(): void {
    this.visible = false;
    this.hasPlayed = true;
    if (this.root) this.root.style.display = 'none';
    if (this.openMenuBtn) this.openMenuBtn.classList.remove('active');
  }
}
