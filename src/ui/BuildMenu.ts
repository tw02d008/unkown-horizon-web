import { BUILDINGS, TIER } from '../shared/constants';
import { getGermanBuildingTooltip } from '../shared/deNames';
import {
  getBuildingTransportHint,
  getRequiredBuildingTier,
  getTierNameDe,
  TIER_UNLOCK_HINTS_DE,
} from '../shared/progression';
import type { GameData } from '../shared/types';

export type ActiveTool =
  | { kind: 'none' }
  | { kind: 'build'; buildingId: number }
  | { kind: 'move' }
  | { kind: 'demolish' }
  | { kind: 'eyedropper' }
  | { kind: 'pathTest' };

export interface BuildMenuCallbacks {
  onSelectTool: (tool: ActiveTool) => void;
  onRotateBuilding: () => void;
  onLockedBuildingClick?: (buildingId: number, requiredTier: number) => void;
  onToggleBlueprintMode?: (enabled: boolean) => void;
  onBuildAllBlueprints?: () => void;
}

interface ToolButtonDef {
  id: string;
  label: string;
  costHint: string;
  tool: ActiveTool;
}

interface MenuTabDef {
  id: string;
  label: string;
  requiredTier: number;
  items: readonly ToolButtonDef[];
}

const MENU_TABS: readonly MenuTabDef[] = [
  {
    id: 'sailors',
    label: 'Matrosen',
    requiredTier: TIER.SAILORS,
    items: [
      { id: 'tool-warehouse', label: 'Kontor', costHint: '1000 G · 12 B', tool: { kind: 'build', buildingId: BUILDINGS.WAREHOUSE } },
      { id: 'tool-storage', label: 'Lagerzelt', costHint: '350 G · 4 B · 1 W', tool: { kind: 'build', buildingId: BUILDINGS.STORAGE } },
      { id: 'tool-mainsquare', label: 'Marktplatz', costHint: '1000 G · 5 B', tool: { kind: 'build', buildingId: BUILDINGS.MAIN_SQUARE } },
      { id: 'tool-trail', label: 'Weg', costHint: '5 G / Feld', tool: { kind: 'build', buildingId: BUILDINGS.TRAIL } },
      { id: 'tool-residential', label: 'Wohnhaus', costHint: '100 G · 2 B', tool: { kind: 'build', buildingId: BUILDINGS.RESIDENTIAL } },
      { id: 'tool-lumberjack', label: 'Holzfäller', costHint: '250 G · 2 W', tool: { kind: 'build', buildingId: BUILDINGS.LUMBERJACK } },
      { id: 'tool-forester', label: 'Förster', costHint: '150 G · 2 B · 1 W', tool: { kind: 'build', buildingId: BUILDINGS.FORESTER } },
      { id: 'tool-fisher', label: 'Fischer', costHint: '250 G · 3 B · 1 W', tool: { kind: 'build', buildingId: BUILDINGS.FISHER } },
      { id: 'tool-hunter', label: 'Jäger', costHint: '250 G · 3 B · 2 W', tool: { kind: 'build', buildingId: BUILDINGS.HUNTER } },
      { id: 'tool-pavilion', label: 'Pavillon', costHint: '500 G · 5 B · 2 W', tool: { kind: 'build', buildingId: BUILDINGS.PAVILION } },
      { id: 'tool-lookout', label: 'Spähposten', costHint: '50 G · 2 B', tool: { kind: 'build', buildingId: BUILDINGS.LOOKOUT } },
      { id: 'tool-signalfire', label: 'Signalfeuer', costHint: '50 G · 5 B', tool: { kind: 'build', buildingId: BUILDINGS.SIGNAL_FIRE } },
      { id: 'tool-boatbuilder', label: 'Bootsbauer', costHint: '500 G · 4 B · 3 W', tool: { kind: 'build', buildingId: BUILDINGS.BOAT_BUILDER } },
    ],
  },
  {
    id: 'pioneers',
    label: 'Pioniere',
    requiredTier: TIER.PIONEERS,
    items: [
      { id: 'tool-school', label: 'Dorfschule', costHint: '500 G · 4 B · 4 Z', tool: { kind: 'build', buildingId: BUILDINGS.VILLAGE_SCHOOL } },
      { id: 'tool-firestation', label: 'Feuerwehr', costHint: '750 G · 3 B · 2 W · 4 Z', tool: { kind: 'build', buildingId: BUILDINGS.FIRE_STATION } },
      { id: 'tool-woodentower', label: 'Kanonenturm', costHint: '500 G · 12 B · 3 W · 2 K', tool: { kind: 'build', buildingId: BUILDINGS.WOODEN_TOWER } },
      { id: 'tool-barrier', label: 'Stadtmauer', costHint: '40 G · 2 Z (450 TP)', tool: { kind: 'build', buildingId: BUILDINGS.BARRIER } },
      { id: 'tool-claypit', label: 'Lehmgrube', costHint: '500 G · 10 B · 2 W (Vork.)', tool: { kind: 'build', buildingId: BUILDINGS.CLAY_PIT } },
      { id: 'tool-brickyard', label: 'Ziegelei', costHint: '500 G · 6 B · 1 W', tool: { kind: 'build', buildingId: BUILDINGS.BRICKYARD } },
      { id: 'tool-farm', label: 'Farm', costHint: '500 G · 4 B · 2 W', tool: { kind: 'build', buildingId: BUILDINGS.FARM } },
      { id: 'tool-pasture', label: 'Schafsweide', costHint: '100 G · 1 B', tool: { kind: 'build', buildingId: BUILDINGS.PASTURE } },
      { id: 'tool-weaver', label: 'Weber', costHint: '250 G · 3 B · 2 W', tool: { kind: 'build', buildingId: BUILDINGS.WEAVER } },
      { id: 'tool-potato', label: 'Kartoffelfeld', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.POTATO_FIELD } },
      { id: 'tool-sugarcane', label: 'Zuckerrohr', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.SUGARCANE_FIELD } },
      { id: 'tool-distillery', label: 'Brennerei', costHint: '250 G · 2 B · 2 W · 4 Z', tool: { kind: 'build', buildingId: BUILDINGS.DISTILLERY } },
    ],
  },
  {
    id: 'settlers',
    label: 'Siedler',
    requiredTier: TIER.SETTLERS,
    items: [
      { id: 'tool-gravel', label: 'Pflasterstraße', costHint: '15 G · 1 Z (+40% Tempo)', tool: { kind: 'build', buildingId: BUILDINGS.GRAVEL_PATH } },
      { id: 'tool-doctor', label: 'Arzt', costHint: '500 G · 3 B · 3 W · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.DOCTOR } },
      { id: 'tool-tavern', label: 'Taverne', costHint: '250 G · 4 B · 4 Z', tool: { kind: 'build', buildingId: BUILDINGS.TAVERN } },
      { id: 'tool-mine', label: 'Eisenmine', costHint: '500 G · 10 B · 2 W (Berg)', tool: { kind: 'build', buildingId: BUILDINGS.MINE } },
      { id: 'tool-charcoal', label: 'Köhlerei', costHint: '250 G · 2 B · 1 W · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.CHARCOAL_BURNER } },
      { id: 'tool-smeltery', label: 'Schmelze', costHint: '1250 G · 8 B · 4 W · 6 Z', tool: { kind: 'build', buildingId: BUILDINGS.SMELTERY } },
      { id: 'tool-toolmaker', label: 'Werkzeugschm.', costHint: '500 G · 2 B · 2 W · 2 Z', tool: { kind: 'build', buildingId: BUILDINGS.TOOLMAKER } },
      { id: 'tool-saltponds', label: 'Salzgarten', costHint: '350 G · 4 B · 2 W (Küste)', tool: { kind: 'build', buildingId: BUILDINGS.SALT_PONDS } },
      { id: 'tool-tobaccofield', label: 'Tabakfeld', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.TOBACCO_FIELD } },
      { id: 'tool-tobacconist', label: 'Tabakdreher', costHint: '250 G · 1 B · 2 W · 4 Z', tool: { kind: 'build', buildingId: BUILDINGS.TOBACCONIST } },
      { id: 'tool-cattle', label: 'Rinderweide', costHint: '100 G · 1 B', tool: { kind: 'build', buildingId: BUILDINGS.CATTLE_RUN } },
      { id: 'tool-butchery', label: 'Fleischerei', costHint: '500 G · 3 W · 4 Z', tool: { kind: 'build', buildingId: BUILDINGS.BUTCHERY } },
      { id: 'tool-herbary', label: 'Kräutergarten', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.HERBARY } },
      { id: 'tool-spicefield', label: 'Gewürzfeld', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.SPICE_FIELD } },
      { id: 'tool-blender', label: 'Gewürzmischer', costHint: '500 G · 3 B · 2 W · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.BLENDER } },
      { id: 'tool-weaponsmith', label: 'Waffenschm.', costHint: '500 G · 2 B · 2 W · 2 Z', tool: { kind: 'build', buildingId: BUILDINGS.WEAPONSMITH } },
      { id: 'tool-barracks', label: 'Kaserne', costHint: '1000 G · 6 B · 4 W · 8 Z', tool: { kind: 'build', buildingId: BUILDINGS.BARRACKS } },
      { id: 'tool-coastalbattery', label: '⚓ Küstenbatterie', costHint: '850 G · 10 B · 8 Z · 3 W · 4 K (Küste)', tool: { kind: 'build', buildingId: BUILDINGS.COASTAL_BATTERY } },
    ],
  },
  {
    id: 'citizens',
    label: 'Bürger',
    requiredTier: TIER.CITIZENS,
    items: [
      { id: 'tool-monument', label: '⛪ Kathedrale', costHint: '1200 G · 16 B · 12 Z · 8 W', tool: { kind: 'build', buildingId: BUILDINGS.MONUMENT } },
      { id: 'tool-stonepit', label: 'Steinbruch', costHint: '500 G · 10 B · 2 W (Vork.)', tool: { kind: 'build', buildingId: BUILDINGS.STONE_PIT } },
      { id: 'tool-stonemason', label: 'Steinmetz', costHint: '500 G · 2 B · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.STONEMASON } },
      { id: 'tool-cannonfoundry', label: 'Kanonengieß.', costHint: '500 G · 2 B · 2 W · 2 Z', tool: { kind: 'build', buildingId: BUILDINGS.CANNON_FOUNDRY } },
      { id: 'tool-cornfield', label: 'Kornfeld', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.CORN_FIELD } },
      { id: 'tool-windmill', label: 'Windmühle', costHint: '400 G · 4 B · 5 Z', tool: { kind: 'build', buildingId: BUILDINGS.WINDMILL } },
      { id: 'tool-bakery', label: 'Bäckerei', costHint: '500 G · 2 B · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.BAKERY } },
      { id: 'tool-hopfield', label: 'Hopfenfeld', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.HOP_FIELD } },
      { id: 'tool-brewery', label: 'Brauerei', costHint: '250 G · 2 B · 2 W · 4 Z', tool: { kind: 'build', buildingId: BUILDINGS.BREWERY } },
      { id: 'tool-publicbath', label: 'Badehaus', costHint: '350 G · 4 B · 2 W', tool: { kind: 'build', buildingId: BUILDINGS.PUBLIC_BATH } },
      { id: 'tool-saline', label: 'Saline', costHint: '350 G · 4 B · 2 W', tool: { kind: 'build', buildingId: BUILDINGS.SALINE } },
    ],
  },
  {
    id: 'merchants',
    label: 'Kaufleute',
    requiredTier: TIER.MERCHANTS,
    items: [
      { id: 'tool-vineyard', label: 'Weinberg', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.VINEYARD } },
      { id: 'tool-winery', label: 'Kelterei', costHint: '500 G · 2 B · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.WINERY } },
      { id: 'tool-cocoafield', label: 'Kakaofeld', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.COCOA_FIELD } },
      { id: 'tool-alvearies', label: 'Imkerei', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.ALVEARIES } },
      { id: 'tool-pastryshop', label: 'Konditorei', costHint: '500 G · 2 B · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.PASTRY_SHOP } },
    ],
  },
  {
    id: 'tools',
    label: 'Werkzeuge',
    requiredTier: TIER.SAILORS,
    items: [
      { id: 'tool-move', label: '✥ Verschieben', costHint: 'Versetzen (25 G)', tool: { kind: 'move' } },
      { id: 'tool-eyedropper', label: '📋 Pipette', costHint: 'Kopieren (C)', tool: { kind: 'eyedropper' } },
      { id: 'tool-demolish', label: 'Abriss', costHint: 'Entfernen', tool: { kind: 'demolish' } },
      { id: 'tool-path-test', label: 'A*-Pfadtest', costHint: '2 Wegpunkte', tool: { kind: 'pathTest' } },
    ],
  },
];

const PLAYER_BUILDABLE_IDS = new Set<number>(
  MENU_TABS.flatMap((tab) =>
    tab.items.filter((it) => it.tool.kind === 'build').map((it) => (it.tool as { kind: 'build'; buildingId: number }).buildingId),
  ),
);

export function isPlayerBuildableId(buildingId: number): boolean {
  return PLAYER_BUILDABLE_IDS.has(buildingId);
}

export class BuildMenu {
  private readonly root = document.getElementById('build-menu');
  private readonly tooltipEl = document.getElementById('context-tooltip');
  private readonly reopenBtn = document.getElementById('btn-build-reopen') as HTMLButtonElement | null;
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly tabButtons = new Map<string, HTMLButtonElement>();
  private blueprintBtn: HTMLButtonElement | null = null;
  private buildBlueprintsBtn: HTMLButtonElement | null = null;
  private blueprintMode = false;
  private blueprintCount = 0;
  private itemsRow: HTMLDivElement | null = null;
  private activeTabId = 'sailors';
  private activeTool: ActiveTool = { kind: 'none' };
  private unlockedTier: number = TIER.SAILORS;
  private callbacks: BuildMenuCallbacks | null = null;
  private gameData: GameData | null = null;
  private visible = true;

  bind(callbacks: BuildMenuCallbacks, gameData?: GameData): void {
    this.callbacks = callbacks;
    this.gameData = gameData ?? null;
    if (this.reopenBtn) {
      this.reopenBtn.onclick = () => this.setVisible(true);
    }
    if (!this.root) return;
    this.root.replaceChildren();
    this.buttons.clear();
    this.tabButtons.clear();

    const tabsHeader = document.createElement('div');
    tabsHeader.className = 'build-tabs-header';

    const tabsRow = document.createElement('div');
    tabsRow.className = 'build-tabs-row';

    for (const tab of MENU_TABS) {
      const tBtn = document.createElement('button');
      tBtn.id = `tab-${tab.id}`;
      tBtn.type = 'button';
      tBtn.className = 'build-tab-btn';
      tBtn.onclick = () => {
        this.activeTabId = tab.id;
        this.renderTabItems();
      };
      this.tabButtons.set(tab.id, tBtn);
      tabsRow.appendChild(tBtn);
    }

    const tabsPin = document.createElement('div');
    tabsPin.className = 'build-tabs-pin';

    const bpBtn = document.createElement('button');
    bpBtn.id = 'tool-blueprint';
    bpBtn.type = 'button';
    bpBtn.className = 'build-tab-btn';
    bpBtn.textContent = '📐';
    bpBtn.title = 'Blaupausen-Modus: Kostenlos vorplanen, später per Klick bauen';
    bpBtn.onclick = () => {
      this.setBlueprintMode(!this.blueprintMode);
      this.callbacks?.onToggleBlueprintMode?.(this.blueprintMode);
    };
    this.blueprintBtn = bpBtn;
    tabsPin.appendChild(bpBtn);

    const buildBpBtn = document.createElement('button');
    buildBpBtn.id = 'tool-build-blueprints';
    buildBpBtn.type = 'button';
    buildBpBtn.className = 'build-tab-btn';
    buildBpBtn.style.display = 'none';
    buildBpBtn.title = 'Alle platzierten Blaupausen jetzt bauen';
    buildBpBtn.onclick = () => this.callbacks?.onBuildAllBlueprints?.();
    this.buildBlueprintsBtn = buildBpBtn;
    tabsPin.appendChild(buildBpBtn);

    const pipetteBtn = document.createElement('button');
    pipetteBtn.id = 'tool-pipette-pin';
    pipetteBtn.type = 'button';
    pipetteBtn.className = 'build-tab-btn';
    pipetteBtn.textContent = '📋';
    pipetteBtn.title = 'Gebäude-Pipette (C): Bestehendes Gebäude direkt kopieren';
    pipetteBtn.onclick = () => {
      const next: ActiveTool =
        this.activeTool.kind === 'eyedropper' ? { kind: 'none' } : { kind: 'eyedropper' };
      this.callbacks?.onSelectTool(next);
    };
    tabsPin.appendChild(pipetteBtn);

    const rotBtn = document.createElement('button');
    rotBtn.id = 'tool-rotate';
    rotBtn.type = 'button';
    rotBtn.className = 'build-tab-btn';
    rotBtn.textContent = '↻';
    rotBtn.title = 'Gebäude drehen (R)';
    rotBtn.onclick = () => this.callbacks?.onRotateBuilding();
    tabsPin.appendChild(rotBtn);

    const collapseBtn = document.createElement('button');
    collapseBtn.id = 'btn-build-collapse';
    collapseBtn.type = 'button';
    collapseBtn.className = 'build-tab-btn';
    collapseBtn.textContent = '▾';
    collapseBtn.title = 'Baumenü ein-/ausblenden (B)';
    collapseBtn.onclick = () => this.setVisible(false);
    tabsPin.appendChild(collapseBtn);

    tabsHeader.append(tabsRow, tabsPin);

    this.itemsRow = document.createElement('div');
    this.itemsRow.className = 'build-items-row';
    this.root.append(tabsHeader, this.itemsRow);
    this.syncTabLockLabels();
    this.syncBlueprintUi();
    this.renderTabItems();
    this.setVisible(this.visible);
  }

  isBlueprintMode(): boolean {
    return this.blueprintMode;
  }

  setBlueprintMode(enabled: boolean): void {
    this.blueprintMode = enabled;
    this.syncBlueprintUi();
  }

  setBlueprintCount(count: number): void {
    this.blueprintCount = Math.max(0, count);
    this.syncBlueprintUi();
  }

  private syncBlueprintUi(): void {
    if (this.blueprintBtn) {
      this.blueprintBtn.classList.toggle('active', this.blueprintMode);
      this.blueprintBtn.textContent = this.blueprintMode ? '📐 Plan' : '📐';
    }
    if (this.buildBlueprintsBtn) {
      this.buildBlueprintsBtn.style.display = this.blueprintCount > 0 ? 'inline-flex' : 'none';
      this.buildBlueprintsBtn.textContent = `🔨 ${this.blueprintCount}`;
    }
  }

  setUnlockedTier(tier: number): void {
    if (this.unlockedTier === tier) return;
    this.unlockedTier = tier;
    this.syncTabLockLabels();
    this.renderTabItems();
  }

  getUnlockedTier(): number {
    return this.unlockedTier;
  }

  getActiveTool(): ActiveTool {
    return this.activeTool;
  }

  setActiveTool(tool: ActiveTool): void {
    this.activeTool = tool;
    this.syncButtonActiveStates();
  }

  setVisible(next: boolean): void {
    this.visible = next;
    if (this.root) {
      this.root.style.display = this.visible ? 'flex' : 'none';
    }
    if (this.reopenBtn) {
      this.reopenBtn.style.display = this.visible ? 'none' : 'inline-flex';
    }
    if (!this.visible && this.tooltipEl) {
      this.tooltipEl.style.display = 'none';
    }
  }

  toggleVisible(): boolean {
    this.setVisible(!this.visible);
    return this.visible;
  }

  /** Returns compact title + detail subtitle for touch action bar display. */
  getBuildingInfoForTouch(buildingId: number): { title: string; subtitle: string } {
    let label = `Gebäude #${buildingId}`;
    let costHint = '';
    for (const tab of MENU_TABS) {
      for (const item of tab.items) {
        if (item.tool.kind === 'build' && item.tool.buildingId === buildingId) {
          label = item.label;
          costHint = item.costHint;
          break;
        }
      }
    }
    const parts: string[] = [];
    if (costHint) parts.push(costHint);
    if (this.gameData) {
      const bDef = this.gameData.buildings[buildingId];
      if (bDef && bDef.cost > 0) parts.push(`${bDef.cost * 2} G/Min`);
      const transport = getBuildingTransportHint(buildingId, this.gameData);
      if (transport) parts.push(transport);
      else {
        const desc = getGermanBuildingTooltip(buildingId, this.gameData);
        if (desc) parts.push(desc);
      }
    }
    return {
      title: label,
      subtitle: parts.join(' · ') || 'Tippe auf die Karte zum Positionieren',
    };
  }

  private syncTabLockLabels(): void {
    for (const tab of MENU_TABS) {
      const btn = this.tabButtons.get(tab.id);
      if (!btn) continue;
      const locked = tab.requiredTier > this.unlockedTier;
      btn.textContent = locked ? `🔒 ${tab.label}` : tab.label;
      btn.classList.toggle('locked', locked);
      btn.title = locked
        ? `Gesperrt — benötigt ${getTierNameDe(tab.requiredTier)} (Stufe ${tab.requiredTier}). Klicke für Vorschau.`
        : tab.label;
    }
  }

  private renderTabItems(): void {
    if (!this.itemsRow) return;
    this.itemsRow.replaceChildren();
    this.buttons.clear();

    for (const [id, btn] of this.tabButtons) {
      btn.classList.toggle('active', id === this.activeTabId);
    }

    const activeTab = MENU_TABS.find((t) => t.id === this.activeTabId) ?? MENU_TABS[0];
    if (!activeTab) return;

    for (const def of activeTab.items) {
      const reqTier =
        def.tool.kind === 'build'
          ? getRequiredBuildingTier(def.tool.buildingId, this.gameData ?? undefined)
          : TIER.SAILORS;
      const isLocked = reqTier > this.unlockedTier;

      const btn = document.createElement('button');
      btn.id = def.id;
      btn.type = 'button';
      btn.className = isLocked ? 'build-btn locked' : 'build-btn';

      const title = document.createElement('span');
      title.className = 'build-title';
      title.textContent = isLocked ? `🔒 ${def.label}` : def.label;

      const cost = document.createElement('span');
      cost.className = 'build-cost';
      cost.textContent = isLocked ? `Ab ${getTierNameDe(reqTier)}` : def.costHint;

      btn.append(title, cost);
      btn.title = isLocked
        ? `Gesperrt: benötigt ${getTierNameDe(reqTier)} (Stufe ${reqTier})`
        : `${def.label} (${def.costHint})`;
      btn.onpointerenter = (ev: PointerEvent) => {
        if (ev.pointerType !== 'mouse' || !this.tooltipEl) return;
        let detail = `${def.label} — ${def.costHint}`;
        if (def.tool.kind === 'build' && this.gameData) {
          const bDef = this.gameData.buildings[def.tool.buildingId];
          if (bDef) {
            const tooltipDe = getGermanBuildingTooltip(def.tool.buildingId, this.gameData);
            const desc = tooltipDe ? ` | ${tooltipDe}` : '';
            const transport = getBuildingTransportHint(def.tool.buildingId, this.gameData);
            const transportText = transport ? ` · ⓘ ${transport}` : '';
            const upkeep = bDef.cost > 0 ? ` · Unterhalt: ${bDef.cost * 2} G/Min` : '';
            detail = `${def.label} (${bDef.sizeX}×${bDef.sizeY}) — ${def.costHint}${upkeep}${desc}${transportText}`;
          }
          if (isLocked) {
            const hint = TIER_UNLOCK_HINTS_DE[reqTier] ?? '';
            detail = `🔒 Gesperrt (ab ${getTierNameDe(reqTier)}): ${detail}${hint ? ` · ${hint}` : ''}`;
          }
        }
        this.tooltipEl.textContent = detail;
        this.tooltipEl.style.display = 'block';
      };
      btn.onpointerleave = () => {
        if (this.tooltipEl) this.tooltipEl.style.display = 'none';
      };
      btn.onclick = () => {
        if (isLocked && def.tool.kind === 'build') {
          this.callbacks?.onLockedBuildingClick?.(def.tool.buildingId, reqTier);
          return;
        }
        const same = this.isToolActive(def.tool);
        const next: ActiveTool = same ? { kind: 'none' } : def.tool;
        this.setActiveTool(next);
        this.callbacks?.onSelectTool(next);
      };
      this.buttons.set(def.id, btn);
      this.itemsRow.appendChild(btn);
    }
    this.syncButtonActiveStates();
  }

  private syncButtonActiveStates(): void {
    for (const tab of MENU_TABS) {
      for (const def of tab.items) {
        this.buttons.get(def.id)?.classList.toggle('active', this.isToolActive(def.tool));
      }
    }
  }

  private isToolActive(candidate: ActiveTool): boolean {
    if (this.activeTool.kind !== candidate.kind) return false;
    if (this.activeTool.kind === 'build' && candidate.kind === 'build') {
      return this.activeTool.buildingId === candidate.buildingId;
    }
    return true;
  }
}
