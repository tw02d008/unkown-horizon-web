import { BUILDINGS } from '../shared/constants';
import { getGermanBuildingTooltip } from '../shared/deNames';
import type { GameData } from '../shared/types';

export type ActiveTool =
  | { kind: 'none' }
  | { kind: 'build'; buildingId: number }
  | { kind: 'demolish' }
  | { kind: 'pathTest' };

export interface BuildMenuCallbacks {
  onSelectTool: (tool: ActiveTool) => void;
  onRotateBuilding: () => void;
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
  items: readonly ToolButtonDef[];
}

const MENU_TABS: readonly MenuTabDef[] = [
  {
    id: 'sailors',
    label: 'Matrosen',
    items: [
      { id: 'tool-warehouse', label: 'Kontor', costHint: '1000 G · 12 B', tool: { kind: 'build', buildingId: BUILDINGS.WAREHOUSE } },
      { id: 'tool-storage', label: 'Lagerzelt', costHint: '350 G · 4 B · 1 W', tool: { kind: 'build', buildingId: BUILDINGS.STORAGE } },
      { id: 'tool-mainsquare', label: 'Marktplatz', costHint: '1000 G · 5 B', tool: { kind: 'build', buildingId: BUILDINGS.MAIN_SQUARE } },
      { id: 'tool-trail', label: 'Weg', costHint: '5 G / Feld', tool: { kind: 'build', buildingId: BUILDINGS.TRAIL } },
      { id: 'tool-residential', label: 'Wohnhaus', costHint: '100 G · 2 B', tool: { kind: 'build', buildingId: BUILDINGS.RESIDENTIAL } },
      { id: 'tool-lumberjack', label: 'Holzfäller', costHint: '250 G · 2 W', tool: { kind: 'build', buildingId: BUILDINGS.LUMBERJACK } },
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
    items: [
      { id: 'tool-school', label: 'Dorfschule', costHint: '500 G · 4 B · 4 Z', tool: { kind: 'build', buildingId: BUILDINGS.VILLAGE_SCHOOL } },
      { id: 'tool-firestation', label: 'Feuerwehr', costHint: '750 G · 3 B · 2 W · 4 Z', tool: { kind: 'build', buildingId: BUILDINGS.FIRE_STATION } },
      { id: 'tool-woodentower', label: 'Kanonenturm', costHint: '500 G · 12 B · 3 W · 2 K', tool: { kind: 'build', buildingId: BUILDINGS.WOODEN_TOWER } },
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
    items: [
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
    ],
  },
  {
    id: 'citizens',
    label: 'Bürger & Kaufl.',
    items: [
      { id: 'tool-stonepit', label: 'Steinbruch', costHint: '500 G · 10 B · 2 W (Vork.)', tool: { kind: 'build', buildingId: BUILDINGS.STONE_PIT } },
      { id: 'tool-stonemason', label: 'Steinmetz', costHint: '500 G · 2 B · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.STONEMASON } },
      { id: 'tool-cannonfoundry', label: 'Kanonengieß.', costHint: '500 G · 2 B · 2 W · 2 Z', tool: { kind: 'build', buildingId: BUILDINGS.CANNON_FOUNDRY } },
      { id: 'tool-cornfield', label: 'Kornfeld', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.CORN_FIELD } },
      { id: 'tool-windmill', label: 'Windmühle', costHint: '400 G · 4 B · 5 Z', tool: { kind: 'build', buildingId: BUILDINGS.WINDMILL } },
      { id: 'tool-bakery', label: 'Bäckerei', costHint: '500 G · 2 B · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.BAKERY } },
      { id: 'tool-hopfield', label: 'Hopfenfeld', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.HOP_FIELD } },
      { id: 'tool-brewery', label: 'Brauerei', costHint: '250 G · 2 B · 2 W · 4 Z', tool: { kind: 'build', buildingId: BUILDINGS.BREWERY } },
      { id: 'tool-vineyard', label: 'Weinberg', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.VINEYARD } },
      { id: 'tool-winery', label: 'Kelterei', costHint: '500 G · 2 B · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.WINERY } },
      { id: 'tool-cocoafield', label: 'Kakaofeld', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.COCOA_FIELD } },
      { id: 'tool-alvearies', label: 'Imkerei', costHint: '150 G', tool: { kind: 'build', buildingId: BUILDINGS.ALVEARIES } },
      { id: 'tool-pastryshop', label: 'Konditorei', costHint: '500 G · 2 B · 3 Z', tool: { kind: 'build', buildingId: BUILDINGS.PASTRY_SHOP } },
      { id: 'tool-publicbath', label: 'Badehaus', costHint: '350 G · 4 B · 2 W', tool: { kind: 'build', buildingId: BUILDINGS.PUBLIC_BATH } },
      { id: 'tool-saline', label: 'Saline', costHint: '350 G · 4 B · 2 W', tool: { kind: 'build', buildingId: BUILDINGS.SALINE } },
    ],
  },
  {
    id: 'tools',
    label: 'Werkzeuge',
    items: [
      { id: 'tool-demolish', label: 'Abriss', costHint: 'Entfernen', tool: { kind: 'demolish' } },
      { id: 'tool-path-test', label: 'A*-Pfadtest', costHint: '2 Wegpunkte', tool: { kind: 'pathTest' } },
    ],
  },
];

export class BuildMenu {
  private readonly root = document.getElementById('build-menu');
  private readonly tooltipEl = document.getElementById('context-tooltip');
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly tabButtons = new Map<string, HTMLButtonElement>();
  private itemsRow: HTMLDivElement | null = null;
  private activeTabId = 'sailors';
  private activeTool: ActiveTool = { kind: 'none' };
  private callbacks: BuildMenuCallbacks | null = null;
  private gameData: GameData | null = null;
  private visible = true;

  bind(callbacks: BuildMenuCallbacks, gameData?: GameData): void {
    this.callbacks = callbacks;
    this.gameData = gameData ?? null;
    if (!this.root) return;
    this.root.replaceChildren();
    this.buttons.clear();
    this.tabButtons.clear();

    const tabsRow = document.createElement('div');
    tabsRow.className = 'build-tabs-row';

    for (const tab of MENU_TABS) {
      const tBtn = document.createElement('button');
      tBtn.id = `tab-${tab.id}`;
      tBtn.type = 'button';
      tBtn.className = 'build-tab-btn';
      tBtn.textContent = tab.label;
      tBtn.onclick = () => {
        this.activeTabId = tab.id;
        this.renderTabItems();
      };
      this.tabButtons.set(tab.id, tBtn);
      tabsRow.appendChild(tBtn);
    }

    const rotBtn = document.createElement('button');
    rotBtn.id = 'tool-rotate';
    rotBtn.type = 'button';
    rotBtn.className = 'build-tab-btn';
    rotBtn.textContent = '↻ Drehen (R)';
    rotBtn.onclick = () => this.callbacks?.onRotateBuilding();
    tabsRow.appendChild(rotBtn);

    this.itemsRow = document.createElement('div');
    this.itemsRow.className = 'build-items-row';
    this.root.append(tabsRow, this.itemsRow);
    this.renderTabItems();
  }

  getActiveTool(): ActiveTool {
    return this.activeTool;
  }

  setActiveTool(tool: ActiveTool): void {
    this.activeTool = tool;
    this.syncButtonActiveStates();
  }

  toggleVisible(): boolean {
    this.visible = !this.visible;
    if (this.root) {
      this.root.style.display = this.visible ? 'flex' : 'none';
    }
    return this.visible;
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
      const btn = document.createElement('button');
      btn.id = def.id;
      btn.type = 'button';
      btn.className = 'build-btn';

      const title = document.createElement('span');
      title.className = 'build-title';
      title.textContent = def.label;

      const cost = document.createElement('span');
      cost.className = 'build-cost';
      cost.textContent = def.costHint;

      btn.append(title, cost);
      btn.title = `${def.label} (${def.costHint})`;
      btn.onpointerenter = () => {
        if (!this.tooltipEl) return;
        let detail = `${def.label} — ${def.costHint}`;
        if (def.tool.kind === 'build' && this.gameData) {
          const bDef = this.gameData.buildings[def.tool.buildingId];
          if (bDef) {
            const tooltipDe = getGermanBuildingTooltip(def.tool.buildingId, this.gameData);
            const desc = tooltipDe ? ` | ${tooltipDe}` : '';
            const upkeep = bDef.cost > 0 ? ` · Unterhalt: ${bDef.cost * 2} G/Min` : '';
            detail = `${def.label} (${bDef.sizeX}×${bDef.sizeY}) — ${def.costHint}${upkeep}${desc}`;
          }
        }
        this.tooltipEl.textContent = detail;
        this.tooltipEl.style.display = 'block';
      };
      btn.onpointerleave = () => {
        if (this.tooltipEl) this.tooltipEl.style.display = 'none';
      };
      btn.onclick = () => {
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
