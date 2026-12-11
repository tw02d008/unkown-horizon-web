import {
  CAMPAIGN_CHAPTERS,
  formatCampaignDuration,
  formatMedalDe,
  loadCampaignProgress,
  type CampaignChapterMeta,
} from '../shared/campaign';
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

/** Preferred multi-island maps for default freeplay so AI rivals always have islands to settle. */
const PREFERRED_DEFAULT_MAP_IDS: readonly string[] = [
  'quattro',
  'full-house',
  'fight-for-res',
  'triple',
  'rouver',
  'mp-dev',
];

const DEV_OR_TINY_MAP_IDS = new Set(['development', 'test-map-tiny', 'singularity40']);

/** Picks a proper multi-island map as default instead of the single/dev test map. */
export function pickDefaultMapEntry(maps: readonly MapIndexEntry[]): MapIndexEntry | undefined {
  if (maps.length === 0) return undefined;
  for (const preferredId of PREFERRED_DEFAULT_MAP_IDS) {
    const found = maps.find((m) => m.id === preferredId && m.islandCount >= 3);
    if (found) return found;
  }
  const multiIsland = maps
    .filter((m) => m.islandCount >= 3 && !DEV_OR_TINY_MAP_IDS.has(m.id))
    .sort((a, b) => b.islandCount - a.islandCount || b.tileCount - a.tileCount);
  if (multiIsland[0]) return multiIsland[0];
  const nonDev = maps.find((m) => !DEV_OR_TINY_MAP_IDS.has(m.id));
  return nonDev ?? maps[0];
}

/** Sorts maps with proper multi-island worlds first and dev/tiny maps at the end. */
export function sortMapsForMenu(maps: readonly MapIndexEntry[]): MapIndexEntry[] {
  const rank = (m: MapIndexEntry): number => {
    const prefIdx = PREFERRED_DEFAULT_MAP_IDS.indexOf(m.id);
    if (prefIdx >= 0) return prefIdx;
    if (DEV_OR_TINY_MAP_IDS.has(m.id)) return 100 + (m.id === 'development' ? 0 : 1);
    return 50 - Math.min(20, m.islandCount);
  };
  return [...maps].sort((a, b) => rank(a) - rank(b) || b.islandCount - a.islandCount);
}

export type StartMenuTab = 'play' | 'campaign' | 'mp' | 'saves' | 'settings';

export interface StartOverlayCallbacks {
  onStartOrResume: (
    mapId: string,
    scenarioId: string,
    difficulty: DifficultyLevel,
    matchSettings: MatchSettings,
  ) => void;
  onStartCampaignChapter?: (chapter: CampaignChapterMeta) => void;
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
 * Clean, tabbed start & pause modal overlay keeping the initial play screen uncluttered:
 * - Tab 1 ("Spielen"): Map, Difficulty, collapsible advanced options, Start & Quick-Resume.
 * - Tab 2 ("Kampagne"): 4-chapter German Story Campaign with Bronze/Silver/Gold medals.
 * - Tab 3 ("Multiplayer"): Online 2-4 player lobby, room code & invite link.
 * - Tab 4 ("Spielstände"): Named saves, auto-saves, quick save/load, JSON import/export.
 * - Tab 5 ("Einstellungen"): Touch/Desktop mode, graphics quality, audio & controls reference.
 */
export class StartOverlay {
  private readonly root = document.getElementById('start-overlay');
  private readonly tabPlayBtn = document.getElementById('start-tab-play') as HTMLButtonElement | null;
  private readonly tabCampaignBtn = document.getElementById('start-tab-campaign') as HTMLButtonElement | null;
  private readonly tabMpBtn = document.getElementById('start-tab-mp') as HTMLButtonElement | null;
  private readonly tabSavesBtn = document.getElementById('start-tab-saves') as HTMLButtonElement | null;
  private readonly tabSettingsBtn = document.getElementById('start-tab-settings') as HTMLButtonElement | null;
  private readonly panePlay = document.getElementById('start-pane-play');
  private readonly paneCampaign = document.getElementById('start-pane-campaign');
  private readonly paneMp = document.getElementById('start-pane-mp');
  private readonly paneSaves = document.getElementById('start-pane-saves');
  private readonly paneSettings = document.getElementById('start-pane-settings');
  private readonly campaignListEl = document.getElementById('campaign-chapters-list');
  private readonly campaignSummaryEl = document.getElementById('campaign-progress-summary');
  private readonly advSummaryEl = document.getElementById('start-advanced-summary');

  private readonly mapSel = document.getElementById('start-map-select') as HTMLSelectElement | null;
  private readonly randomBox = document.getElementById('start-random-box');
  private readonly randomSeedInput = document.getElementById('start-random-seed') as HTMLInputElement | null;
  private readonly randomDiceBtn = document.getElementById('btn-random-seed-roll') as HTMLButtonElement | null;
  private readonly randomCopyBtn = document.getElementById('btn-random-seed-copy') as HTMLButtonElement | null;
  private readonly randomSizeSel = document.getElementById('start-random-size') as HTMLSelectElement | null;
  private readonly randomIslandsSel = document.getElementById('start-random-islands') as HTMLSelectElement | null;
  private readonly randomRichnessSel = document.getElementById('start-random-richness') as HTMLSelectElement | null;
  private readonly scenSel = document.getElementById('start-scenario-select') as HTMLSelectElement | null;
  private readonly diffSel = document.getElementById('start-difficulty-select') as HTMLSelectElement | null;
  private readonly matchOptsBox = document.getElementById('start-match-options');
  private readonly aiCountSel = document.getElementById('start-ai-count') as HTMLSelectElement | null;
  private readonly piratesChk = document.getElementById('start-pirates-chk') as HTMLInputElement | null;
  private readonly disastersChk = document.getElementById('start-disasters-chk') as HTMLInputElement | null;
  private readonly fogChk = document.getElementById('start-fog-chk') as HTMLInputElement | null;
  private readonly startResSel = document.getElementById('start-resources-select') as HTMLSelectElement | null;
  private readonly startBtn = document.getElementById('btn-start-play') as HTMLButtonElement | null;
  private readonly loadBtn = document.getElementById('btn-start-load') as HTMLButtonElement | null;
  private readonly closeBtn = document.getElementById('btn-menu-close') as HTMLButtonElement | null;
  private readonly openMenuBtn = document.getElementById('btn-main-menu') as HTMLButtonElement | null;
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
    const sortedMaps = sortMapsForMenu(maps);

    if (this.tabPlayBtn) this.tabPlayBtn.onclick = () => this.setActiveTab('play');
    if (this.tabCampaignBtn) {
      this.tabCampaignBtn.onclick = () => {
        this.refreshCampaignUI();
        this.setActiveTab('campaign');
      };
    }
    if (this.tabMpBtn) this.tabMpBtn.onclick = () => this.setActiveTab('mp');
    if (this.tabSavesBtn) this.tabSavesBtn.onclick = () => this.setActiveTab('saves');
    if (this.tabSettingsBtn) this.tabSettingsBtn.onclick = () => this.setActiveTab('settings');

    this.refreshCampaignUI();

    if (this.mapSel) {
      this.mapSel.replaceChildren();
      for (const m of sortedMaps) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = `${getGermanMapName(m.id, m.name)} (${m.islandCount} Inseln)`;
        if (m.id === defaultMapId) opt.selected = true;
        this.mapSel.appendChild(opt);
      }

      const randOpt = document.createElement('option');
      randOpt.value = RANDOM_MAP_ID;
      randOpt.textContent = '🎲 Zufallskarte (Archipel-Generator)';
      this.mapSel.appendChild(randOpt);
      this.mapSel.onchange = () => this.syncConditionalFields();
    }

    if (this.randomDiceBtn && this.randomSeedInput) {
      this.randomDiceBtn.onclick = () => {
        if (!this.randomSeedInput) return;
        this.randomSeedInput.value = String(Math.floor(1000 + Math.random() * 98999));
      };
    }
    if (this.randomCopyBtn && this.randomSeedInput) {
      this.randomCopyBtn.onclick = () => {
        const seedText = this.randomSeedInput?.value ?? '4242';
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(seedText).catch(() => {});
        }
        const prev = this.randomCopyBtn!.textContent;
        this.randomCopyBtn!.textContent = '✓';
        setTimeout(() => {
          if (this.randomCopyBtn) this.randomCopyBtn.textContent = prev || '📋';
        }, 1200);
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

    for (const el of [this.aiCountSel, this.startResSel, this.piratesChk, this.disastersChk, this.fogChk]) {
      if (el) el.onchange = () => this.syncAdvancedSummary();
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

    this.setActiveTab('play');
    this.syncConditionalFields();
  }

  setActiveTab(tab: StartMenuTab): void {
    this.tabPlayBtn?.classList.toggle('active', tab === 'play');
    this.tabCampaignBtn?.classList.toggle('active', tab === 'campaign');
    this.tabMpBtn?.classList.toggle('active', tab === 'mp');
    this.tabSavesBtn?.classList.toggle('active', tab === 'saves');
    this.tabSettingsBtn?.classList.toggle('active', tab === 'settings');
    if (this.panePlay) this.panePlay.style.display = tab === 'play' ? 'flex' : 'none';
    if (this.paneCampaign) this.paneCampaign.style.display = tab === 'campaign' ? 'flex' : 'none';
    if (this.paneMp) this.paneMp.style.display = tab === 'mp' ? 'flex' : 'none';
    if (this.paneSaves) this.paneSaves.style.display = tab === 'saves' ? 'flex' : 'none';
    if (this.paneSettings) this.paneSettings.style.display = tab === 'settings' ? 'flex' : 'none';
  }

  refreshCampaignUI(): void {
    const progress = loadCampaignProgress();
    const completedCount = CAMPAIGN_CHAPTERS.filter((ch) => progress[ch.id]?.completed).length;
    if (this.campaignSummaryEl) {
      const golds = CAMPAIGN_CHAPTERS.filter((ch) => progress[ch.id]?.medal === 'gold').length;
      this.campaignSummaryEl.textContent =
        golds > 0
          ? `${completedCount} / ${CAMPAIGN_CHAPTERS.length} Kapitel · 🥇 ${golds}`
          : `${completedCount} / ${CAMPAIGN_CHAPTERS.length} Kapitel`;
    }
    if (!this.campaignListEl) return;
    this.campaignListEl.replaceChildren();

    const firstUnfinishedId = CAMPAIGN_CHAPTERS.find((ch) => !progress[ch.id]?.completed)?.id ?? null;

    for (const ch of CAMPAIGN_CHAPTERS) {
      const rec = progress[ch.id];
      const isRecommended = ch.id === firstUnfinishedId;
      const card = document.createElement('div');
      card.className = 'campaign-card' + (rec?.completed ? ' completed' : '') + (isRecommended ? ' recommended' : '');

      const head = document.createElement('div');
      head.className = 'campaign-card-head';
      const titleWrap = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'campaign-card-title';
      title.textContent = `${ch.speakerIcon} Kapitel ${ch.romanNumeral}: ${ch.title}${isRecommended ? ' ★' : ''}`;
      const sub = document.createElement('div');
      sub.className = 'campaign-card-sub';
      sub.textContent = `${ch.speakerName} · ${ch.subtitle}`;
      titleWrap.append(title, sub);

      const medal = document.createElement('span');
      medal.className = 'campaign-medal-badge';
      medal.dataset['medal'] = rec?.medal ?? 'none';
      medal.textContent = rec?.completed
        ? `${formatMedalDe(rec.medal)} · ${formatCampaignDuration(rec.bestTimeSec)}`
        : '○ Offen';
      head.append(titleWrap, medal);

      const blurb = document.createElement('div');
      blurb.className = 'campaign-card-blurb';
      blurb.textContent = ch.storyBlurb;

      const foot = document.createElement('div');
      foot.className = 'campaign-card-foot';
      const targets = document.createElement('span');
      targets.className = 'diplo-meta';
      targets.textContent = `🥇 ≤ ${Math.round(ch.goldTimeSec / 60)} Min. · 🥈 ≤ ${Math.round(ch.silverTimeSec / 60)} Min.`;

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'campaign-play-btn';
      playBtn.textContent = rec?.completed ? '↻ Erneut spielen' : '▶ Kapitel starten';
      playBtn.onclick = () => {
        this.hide();
        this.callbacks?.onStartCampaignChapter?.(ch);
      };

      foot.append(targets, playBtn);
      card.append(head, blurb, foot);
      this.campaignListEl.appendChild(card);
    }
  }

  private readMatchSettings(chosenMap: string): MatchSettings {
    const rawAi = Number.parseInt(this.aiCountSel?.value ?? '1', 10);
    const aiCount: 0 | 1 | 2 = rawAi === 0 ? 0 : rawAi >= 2 ? 2 : 1;
    const enablePirates = this.piratesChk ? this.piratesChk.checked : true;
    const enableDisasters = this.disastersChk ? this.disastersChk.checked : true;
    const enableFogOfWar = this.fogChk ? this.fogChk.checked : true;
    const startResources = parseStartResources(this.startResSel?.value);

    if (chosenMap === RANDOM_MAP_ID) {
      const seedVal = Number.parseInt(this.randomSeedInput?.value ?? '4242', 10);
      const seed = Number.isFinite(seedVal) && seedVal > 0 ? seedVal : 4242;
      const size = parseMapSize(this.randomSizeSel?.value);
      const rawIsl = this.randomIslandsSel?.value ?? 'auto';
      const parsedIsl = Number.parseInt(rawIsl, 10);
      const islandCount = Number.isFinite(parsedIsl) && parsedIsl >= 2 ? parsedIsl : undefined;
      const rawRich = this.randomRichnessSel?.value;
      const richness = rawRich === 'scarce' || rawRich === 'rich' ? rawRich : 'normal';
      return {
        aiCount,
        enablePirates,
        enableDisasters,
        enableFogOfWar,
        startResources,
        randomMapConfig: {
          seed,
          size,
          ...(islandCount !== undefined ? { islandCount } : {}),
          richness,
        },
      };
    }
    return { aiCount, enablePirates, enableDisasters, enableFogOfWar, startResources };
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
    this.syncAdvancedSummary();
  }

  private syncAdvancedSummary(): void {
    if (!this.advSummaryEl) return;
    const scenVal = this.scenSel?.value ?? 'freeplay';
    if (scenVal !== 'freeplay') {
      const scenLabel = this.scenSel?.selectedOptions[0]?.textContent ?? 'Szenario';
      this.advSummaryEl.textContent = `Szenario: ${scenLabel}`;
      return;
    }
    const ai = Number.parseInt(this.aiCountSel?.value ?? '1', 10);
    const parts = [`${ai} KI`];
    if (this.piratesChk?.checked) parts.push('Piraten');
    if (this.disastersChk?.checked) parts.push('Katastrophen');
    if (this.fogChk?.checked) parts.push('Nebel');
    const resPreset = this.startResSel?.value;
    if (resPreset === 'scarce') parts.push('Knappe Vorräte');
    else if (resPreset === 'abundant') parts.push('Reichlich Vorräte');
    this.advSummaryEl.textContent = parts.join(' · ');
  }

  setHasQuickSave(hasSave: boolean): void {
    if (this.loadBtn) this.loadBtn.style.display = hasSave ? 'inline-block' : 'none';
  }

  renderSaveSlots(slots: readonly SaveSlotMeta[]): void {
    this.setHasQuickSave(slots.length > 0);
    if (this.tabSavesBtn) {
      this.tabSavesBtn.textContent = slots.length > 0 ? `💾 Spielstände (${slots.length})` : '💾 Spielstände';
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
      if (this.fogChk) this.fogChk.checked = matchSettings.enableFogOfWar ?? true;
      if (this.startResSel) this.startResSel.value = matchSettings.startResources;
      if (matchSettings.randomMapConfig) {
        if (this.randomSeedInput) this.randomSeedInput.value = String(matchSettings.randomMapConfig.seed);
        if (this.randomSizeSel) this.randomSizeSel.value = matchSettings.randomMapConfig.size;
        if (this.randomIslandsSel) {
          this.randomIslandsSel.value =
            matchSettings.randomMapConfig.islandCount !== undefined
              ? String(matchSettings.randomMapConfig.islandCount)
              : 'auto';
        }
        if (this.randomRichnessSel) {
          this.randomRichnessSel.value = matchSettings.randomMapConfig.richness ?? 'normal';
        }
      }
    }
    this.syncConditionalFields();
  }

  isVisible(): boolean {
    return this.visible;
  }

  show(tab: StartMenuTab = 'play'): void {
    this.visible = true;
    this.setActiveTab(tab);
    if (this.root) this.root.style.display = 'flex';
    if (this.openMenuBtn) this.openMenuBtn.classList.add('active');
    if (this.closeBtn) this.closeBtn.style.display = this.hasPlayed ? 'inline-block' : 'none';
    if (this.startBtn) {
      this.startBtn.textContent = this.hasPlayed ? '▶ Neue Partie starten' : '▶ Spiel starten';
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
